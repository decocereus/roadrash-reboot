import { nextSeed, unitOf } from "@racer/track/random";
import { curvatureAt } from "@racer/track/track";
import type { Track } from "@racer/track/track";

import { jumpClears } from "./carrier.ts";
import { OIL_SLIP, ROCK_BUMP } from "./hazards.ts";
import type { BikeBump } from "./hazards.ts";
import { WALKER_BUMP } from "./pedestrians.ts";
import {
  deceleration,
  LANE_CHANGE_RATE,
  MAX_LATERAL_SPEED,
  neededToSlow,
  OIL_RECOVERY_SECONDS,
  paced,
  plan,
  PLANNED_BRAKING,
  riding,
  sampleOf,
} from "./pilot-corners.ts";
import {
  crossCarInSight,
  crosserReach,
  HAZARD_MISS_SHARE,
  metresToCrosser,
  sightOf,
  walkerInSight,
} from "./pilot-crossers.ts";
import { bumpLandingSpeed } from "./pilot-landing.ts";
import { SLIP_PUSH, SLIP_RECOVERY } from "./rider-drive.ts";
import {
  BIKE_HALF_LENGTH,
  BIKE_HALF_WIDTH,
  clamp,
  curvePushOf,
  lateralSpeedLimit,
  sidewaysRate,
  slotOf,
  TICK_SECONDS,
} from "./state.ts";
import type {
  CarBox,
  CrossCar,
  Hazard,
  Pedestrian,
  RaceState,
  RiderState,
} from "./state.ts";
import { weapons } from "./weapons.ts";

const FORECAST_SECONDS = 3.5;
const FORECAST_TICKS = Math.ceil(FORECAST_SECONDS / TICK_SECONDS) + 1;
const courseLimit = new Float64Array(FORECAST_TICKS);
const coursePush = new Float64Array(FORECAST_TICKS);
const courseTravelled = new Float64Array(FORECAST_TICKS);

const DODGE_MARGIN = 0.45;
const ROCK_THROUGH_SPEED = 150 / 3.6;
const ROCK_FAST = 55.6;
const CONTACT_MARGIN = 0.1;
export const SLIPPING = 0.2;
export const SLIPPING_STEER = 0.45;
const OIL_BEND_PUSH = 1.2;
const OIL_SCAN_STEP = 5;
const GIVE_WAY_MARGIN = 0.3;

const forecastCosts = {
  crash: 10,
  giveWay: 2,
  giveWayPerShare: 3,
  oil: 1,
  pothole: 0.6,
  rock: 2,
  rockPerSpeed: 2,
  walkerShare: WALKER_BUMP.upset,
} as const;

const hazardRoll = (state: RaceState): number => {
  state.hazardDice = nextSeed(state.hazardDice);
  return unitOf(state.hazardDice);
};

const overlooks = (
  state: RaceState,
  rider: RiderState,
  hazardIndex: number
): boolean => {
  if (rider.hazardSeen !== hazardIndex) {
    rider.hazardSeen = hazardIndex;
    rider.hazardMissed =
      hazardRoll(state) < (1 - rider.profile.skill) * HAZARD_MISS_SHARE;
  }
  return rider.hazardMissed;
};

export const dodgeReach = (hazard: Hazard): number =>
  hazard.halfWidth + BIKE_HALF_WIDTH + DODGE_MARGIN;

const metresToContact = (rider: RiderState, hazard: Hazard): number =>
  hazard.s - hazard.halfLength - BIKE_HALF_LENGTH - rider.s;

interface Obstruction {
  start: number;
  end: number;
  ahead: number;
  along: number;
  speed: number;
  x: number;
  drift: number;
  reach: number;
  cost: number;
  crossing: boolean;
  through: number;
  bump: BikeBump | null;
  oil: boolean;
  curvature: number;
  metres: number;
  traffic: boolean;
  struck: boolean;
}

export interface Toll {
  cost: number;
  slickMetres: number;
  slickSpeed: number;
  speed: number;
  speedMetres: number;
  through: number;
}

export interface Outlook {
  readonly inSight: number[];
  sighted: number;
  readonly obstructions: Obstruction[];
  obstructed: number;
  hazardHorizon: number;
  touchedOil: boolean;
  carAhead: boolean;
  gaveWay: boolean;
  crosserMoving: boolean;
  readonly toll: Toll;
}

export const createOutlook = (): Outlook => ({
  carAhead: false,
  crosserMoving: false,
  gaveWay: false,
  hazardHorizon: 0,
  inSight: [],
  obstructed: 0,
  obstructions: [],
  sighted: 0,
  toll: {
    cost: 0,
    slickMetres: Number.POSITIVE_INFINITY,
    slickSpeed: Number.POSITIVE_INFINITY,
    speed: Number.POSITIVE_INFINITY,
    speedMetres: Number.POSITIVE_INFINITY,
    through: Number.POSITIVE_INFINITY,
  },
  touchedOil: false,
});

const createObstruction = (): Obstruction => ({
  ahead: 0,
  along: 0,
  bump: null,
  cost: 0,
  crossing: false,
  curvature: 0,
  drift: 0,
  end: 0,
  metres: 0,
  oil: false,
  reach: 0,
  speed: 0,
  start: 0,
  struck: false,
  through: Number.POSITIVE_INFINITY,
  traffic: false,
  x: 0,
});

const overlook = (outlook: Outlook, hazardIndex: number): void => {
  const { inSight } = outlook;
  let kept = 0;
  for (let place = 0; place < outlook.sighted; place += 1) {
    const index = inSight[place] ?? -1;
    if (index !== hazardIndex) {
      inSight[kept] = index;
      kept += 1;
    }
  }
  outlook.sighted = kept;
};

export const gatherInSight = (
  outlook: Outlook,
  state: RaceState,
  rider: RiderState
): void => {
  const { inSight } = outlook;
  outlook.sighted = 0;
  const sight = sightOf(rider);
  let nearest = -1;
  for (let index = 0; index < state.hazards.length; index += 1) {
    const hazard = state.hazards[index];
    if (!hazard) {
      continue;
    }
    const passed = hazard.s + hazard.halfLength + BIKE_HALF_LENGTH < rider.s;
    const ahead = metresToContact(rider, hazard);
    if (!passed && ahead <= sight) {
      inSight[outlook.sighted] = index;
      outlook.sighted += 1;
      const closest = state.hazards[nearest];
      if (!closest || ahead < metresToContact(rider, closest)) {
        nearest = index;
      }
    }
  }
  if (nearest >= 0 && overlooks(state, rider, nearest)) {
    overlook(outlook, nearest);
  }
};

const contactReach = (hazard: Hazard): number =>
  hazard.halfWidth + BIKE_HALF_WIDTH + CONTACT_MARGIN;

const rockCost = (speed: number): number => {
  const ratio = speed / ROCK_FAST;
  return forecastCosts.rock + forecastCosts.rockPerSpeed * (ratio * ratio);
};

const hazardCost = (hazard: Hazard, speed: number): number => {
  if (hazard.kind === "rock") {
    return rockCost(speed);
  }
  return hazard.kind === "oil" ? forecastCosts.oil : forecastCosts.pothole;
};

export const measureHorizons = (outlook: Outlook): void => {
  const { obstructions } = outlook;
  outlook.hazardHorizon = 0;
  for (let index = 0; index < outlook.obstructed; index += 1) {
    const obstruction = obstructions[index];
    if (obstruction && !obstruction.traffic) {
      outlook.hazardHorizon = Math.max(outlook.hazardHorizon, obstruction.end);
    }
  }
};

const gapTo = (
  obstruction: Obstruction,
  seconds: number,
  travelled: number
): number => obstruction.ahead + obstruction.speed * seconds - travelled;

const carsAhead = (
  outlook: Outlook,
  seconds: number,
  travelled: number
): boolean => {
  const { obstructions } = outlook;
  for (let index = 0; index < outlook.obstructed; index += 1) {
    const obstruction = obstructions[index];
    if (
      obstruction?.traffic === true &&
      gapTo(obstruction, seconds, travelled) > -obstruction.along
    ) {
      return true;
    }
  }
  return false;
};

const withinHorizon = (
  outlook: Outlook,
  tick: number,
  travelled: number,
  speed: number,
  carAhead: boolean
): boolean =>
  tick * TICK_SECONDS <= FORECAST_SECONDS &&
  (carAhead || travelled / Math.max(1, speed) <= outlook.hazardHorizon);

export const planCourse = (
  outlook: Outlook,
  track: Track,
  rider: RiderState
): void => {
  const { bike } = rider;
  let { speed } = rider;
  let travelled = 0;
  for (
    let tick = 1;
    tick < FORECAST_TICKS &&
    withinHorizon(
      outlook,
      tick,
      travelled,
      rider.speed,
      carsAhead(outlook, (tick - 1) * TICK_SECONDS, travelled)
    );
    tick += 1
  ) {
    speed = Math.min(speed, sampleOf(paced, plan.paced, travelled));
    travelled += speed * TICK_SECONDS;
    courseTravelled[tick] = travelled;
    coursePush[tick] = curvePushOf(
      bike,
      curvatureAt(track, rider.s + travelled),
      speed
    );
    courseLimit[tick] = lateralSpeedLimit(bike, speed);
  }
};

const oilBendOf = (track: Track, hazard: Hazard, speed: number): number => {
  const end = hazard.s + hazard.halfLength + speed * OIL_RECOVERY_SECONDS;
  let bend = 0;
  for (let s = hazard.s - hazard.halfLength; s <= end; s += OIL_SCAN_STEP) {
    bend = Math.max(bend, Math.abs(curvatureAt(track, s)));
  }
  return bend;
};

const nextObstruction = (outlook: Outlook): Obstruction => {
  const obstruction = slotOf(
    outlook.obstructions,
    outlook.obstructed,
    createObstruction
  );
  outlook.obstructed += 1;
  return obstruction;
};

const obstructWithCar = (
  outlook: Outlook,
  rider: RiderState,
  car: CarBox
): void => {
  const closing = rider.speed - car.speed;
  const start = (car.s - car.halfLength - BIKE_HALF_LENGTH - rider.s) / closing;
  const end = (car.s + car.halfLength + BIKE_HALF_LENGTH - rider.s) / closing;
  if (closing > 0 && end >= 0 && start <= FORECAST_SECONDS) {
    const obstruction = nextObstruction(outlook);
    obstruction.ahead = car.s - rider.s;
    obstruction.along = car.halfLength + BIKE_HALF_LENGTH;
    obstruction.cost = forecastCosts.crash;
    obstruction.crossing = false;
    obstruction.curvature = 0;
    obstruction.drift = 0;
    obstruction.end = end;
    obstruction.metres = 0;
    obstruction.oil = false;
    obstruction.reach = car.halfWidth + BIKE_HALF_WIDTH;
    obstruction.speed = car.speed;
    obstruction.start = start;
    obstruction.through = Number.POSITIVE_INFINITY;
    obstruction.traffic = true;
    obstruction.bump = null;
    obstruction.x = car.x;
  }
};

const obstructWithCrosser = (
  outlook: Outlook,
  rider: RiderState,
  crosser: CrossCar | Pedestrian
): Obstruction => {
  const pace = Math.max(1, rider.speed);
  const metres = metresToCrosser(rider, crosser);
  const obstruction = nextObstruction(outlook);
  outlook.crosserMoving = true;
  obstruction.ahead = 0;
  obstruction.along = 0;
  obstruction.cost = forecastCosts.crash;
  obstruction.crossing = true;
  obstruction.curvature = 0;
  obstruction.drift = crosser.drift;
  obstruction.end =
    (crosser.s + crosser.halfLength + BIKE_HALF_LENGTH - rider.s) / pace;
  obstruction.metres = Math.max(0, metres);
  obstruction.oil = false;
  obstruction.reach = crosserReach(crosser);
  obstruction.speed = 0;
  obstruction.start = metres / pace;
  obstruction.through = Number.POSITIVE_INFINITY;
  obstruction.traffic = false;
  obstruction.bump = null;
  obstruction.x = crosser.x;
  return obstruction;
};

export const gatherObstructions = (
  outlook: Outlook,
  state: RaceState,
  track: Track,
  rider: RiderState
): void => {
  const { inSight } = outlook;
  outlook.obstructed = 0;
  const pace = Math.max(1, rider.speed);
  for (let place = 0; place < outlook.sighted; place += 1) {
    const hazard = state.hazards[inSight[place] ?? -1];
    if (hazard) {
      const obstruction = nextObstruction(outlook);
      obstruction.ahead = 0;
      obstruction.along = 0;
      obstruction.cost = hazardCost(hazard, rider.speed);
      obstruction.crossing = false;
      obstruction.curvature =
        hazard.kind === "oil" ? oilBendOf(track, hazard, rider.speed) : 0;
      obstruction.drift = 0;
      obstruction.end =
        (hazard.s + hazard.halfLength + BIKE_HALF_LENGTH - rider.s) / pace;
      obstruction.metres = Math.max(0, metresToContact(rider, hazard));
      obstruction.oil = hazard.kind === "oil";
      obstruction.reach = contactReach(hazard);
      obstruction.speed = 0;
      obstruction.start = metresToContact(rider, hazard) / pace;
      obstruction.through =
        hazard.kind === "rock" ? ROCK_THROUGH_SPEED : Number.POSITIVE_INFINITY;
      obstruction.traffic = false;
      obstruction.bump = hazard.kind === "rock" ? ROCK_BUMP : null;
      obstruction.x = hazard.x;
    }
  }
  const { cars, crossCars, pedestrians } = state;
  for (let index = 0; index < cars.length; index += 1) {
    const car = cars[index];
    if (car && !jumpClears(cars, rider, index)) {
      obstructWithCar(outlook, rider, car);
    }
  }
  for (const car of crossCars) {
    if (crossCarInSight(track, rider, car)) {
      if (car.drift === 0) {
        obstructWithCar(outlook, rider, car);
      } else {
        obstructWithCrosser(outlook, rider, car);
      }
    }
  }
  for (const pedestrian of pedestrians) {
    if (walkerInSight(track, rider, pedestrian)) {
      const obstruction = obstructWithCrosser(outlook, rider, pedestrian);
      obstruction.cost = forecastCosts.walkerShare * rockCost(rider.speed);
      obstruction.reach += CONTACT_MARGIN;
      obstruction.bump = WALKER_BUMP;
    }
  }
};

const landOnBump = (
  toll: Toll,
  track: Track,
  rider: RiderState,
  obstruction: Obstruction,
  x: number,
  seconds: number,
  drift: number
): void => {
  if (!obstruction.bump) {
    return;
  }
  const landing = bumpLandingSpeed(
    track,
    rider,
    rider.s + obstruction.metres,
    x,
    drift,
    obstruction.bump,
    obstruction.x + obstruction.drift * seconds
  );
  if (
    rider.speed * rider.speed - landing * landing >
    2 * PLANNED_BRAKING * obstruction.metres
  ) {
    toll.cost += forecastCosts.crash;
  }
  toll.speed = Math.min(toll.speed, landing);
  toll.speedMetres = Math.min(toll.speedMetres, obstruction.metres);
};

const crossOil = (
  toll: Toll,
  rider: RiderState,
  obstruction: Obstruction
): void => {
  if (obstruction.curvature <= 0) {
    return;
  }
  const settled = Math.sqrt(
    (OIL_BEND_PUSH * rider.bike.curvePush) / obstruction.curvature
  );
  const need = neededToSlow(rider.speed, settled, obstruction.metres);
  if (need > deceleration.capacity) {
    toll.cost += forecastCosts.crash;
  }
  if (
    !Number.isFinite(toll.slickSpeed) ||
    need > neededToSlow(rider.speed, toll.slickSpeed, toll.slickMetres)
  ) {
    toll.slickMetres = obstruction.metres;
    toll.slickSpeed = settled;
  }
};

const giveWay = (
  outlook: Outlook,
  rider: RiderState,
  obstruction: Obstruction,
  x: number
): void => {
  const { toll } = outlook;
  const rate = riding.brakeShare * deceleration.capacity;
  const clears =
    ((x - obstruction.x) * Math.sign(obstruction.drift) + obstruction.reach) /
      Math.abs(obstruction.drift) +
    GIVE_WAY_MARGIN;
  const room =
    rate * rate * clears * clears -
    2 * rate * clears * rider.speed +
    2 * rate * obstruction.metres;
  if (room < 0) {
    return;
  }
  const arrival = rider.speed - rate * clears + Math.sqrt(room);
  if (arrival > 0 && arrival < rider.speed) {
    outlook.gaveWay = true;
    toll.speed = Math.min(toll.speed, arrival);
    toll.speedMetres = Math.min(
      toll.speedMetres,
      (rider.speed * rider.speed - arrival * arrival) / (2 * rate)
    );
  }
};

const tally = (
  outlook: Outlook,
  track: Track,
  rider: RiderState,
  x: number,
  seconds: number,
  travelled: number,
  lateralSpeed: number,
  braking: boolean
): void => {
  const { obstructions, toll } = outlook;
  const reached = travelled / Math.max(1, rider.speed);
  outlook.touchedOil = false;
  outlook.carAhead = false;
  for (let index = 0; index < outlook.obstructed; index += 1) {
    const obstruction = obstructions[index];
    if (!obstruction || obstruction.struck) {
      continue;
    }
    let meets = reached >= obstruction.start && reached <= obstruction.end;
    if (obstruction.traffic) {
      const gap = gapTo(obstruction, seconds, travelled);
      outlook.carAhead ||= gap > -obstruction.along;
      meets = !braking && Math.abs(gap) <= obstruction.along;
    }
    if (
      meets &&
      Math.abs(x - obstruction.x - obstruction.drift * seconds) <
        obstruction.reach
    ) {
      obstruction.struck = true;
      toll.cost += obstruction.cost;
      if (obstruction.crossing) {
        giveWay(outlook, rider, obstruction, x);
      }
      if (obstruction.bump) {
        toll.through = Math.min(toll.through, obstruction.through);
        landOnBump(toll, track, rider, obstruction, x, seconds, lateralSpeed);
      }
      if (obstruction.oil) {
        outlook.touchedOil = true;
        crossOil(toll, rider, obstruction);
      }
    }
  }
};

const forecast = (
  outlook: Outlook,
  track: Track,
  rider: RiderState,
  line: number,
  braking: boolean,
  slowTo: number,
  slowAt: number
): void => {
  const { bike } = rider;
  const { steerFactor } = weapons[rider.weapon];
  const slowingRate = riding.brakeShare * deceleration.capacity;
  const slowsDown = Number.isFinite(slowTo);
  let { lateralSpeed, slip, speed, x } = rider;
  let travelled = 0;
  for (let index = 0; index < outlook.obstructed; index += 1) {
    const obstruction = outlook.obstructions[index];
    if (obstruction) {
      obstruction.struck = false;
    }
  }
  tally(
    outlook,
    track,
    rider,
    x,
    0,
    0,
    lateralSpeed - curvePushOf(bike, curvatureAt(track, rider.s), speed),
    braking
  );
  if (outlook.touchedOil) {
    slip = OIL_SLIP;
  }
  for (
    let tick = 1;
    withinHorizon(outlook, tick, travelled, rider.speed, outlook.carAhead);
    tick += 1
  ) {
    let bendPush = coursePush[tick] ?? 0;
    let grip = courseLimit[tick] ?? 0;
    if (slowsDown) {
      speed = Math.min(
        speed,
        sampleOf(paced, plan.paced, travelled),
        Math.sqrt(
          Math.max(
            0,
            slowTo * slowTo + 2 * slowingRate * Math.max(0, slowAt - travelled)
          )
        )
      );
      travelled += speed * TICK_SECONDS;
      bendPush = curvePushOf(
        bike,
        curvatureAt(track, rider.s + travelled),
        speed
      );
      grip = lateralSpeedLimit(bike, speed);
    } else {
      travelled = courseTravelled[tick] ?? travelled;
    }
    const push = bendPush * (1 + SLIP_PUSH * slip);
    const limit = grip * (slip > SLIPPING ? SLIPPING_STEER : 1);
    const drift = lateralSpeed - push;
    const settling =
      (drift * Math.abs(drift)) /
      (2 * sidewaysRate(bike, lateralSpeed, push, push));
    const wanted = clamp(
      clamp(
        (line - x - settling) * LANE_CHANGE_RATE,
        -MAX_LATERAL_SPEED,
        MAX_LATERAL_SPEED
      ) + push,
      -limit,
      limit
    );
    const turn =
      sidewaysRate(bike, lateralSpeed, wanted, push) *
      steerFactor *
      (1 - slip) *
      TICK_SECONDS;
    lateralSpeed += clamp(wanted - lateralSpeed, -turn, turn);
    x += (lateralSpeed - push) * TICK_SECONDS;
    slip = Math.max(0, slip - SLIP_RECOVERY * TICK_SECONDS);
    tally(
      outlook,
      track,
      rider,
      x,
      tick * TICK_SECONDS,
      travelled,
      lateralSpeed - push,
      braking
    );
    if (outlook.touchedOil) {
      slip = OIL_SLIP;
    }
  }
};

export const weigh = (
  outlook: Outlook,
  track: Track,
  rider: RiderState,
  line: number,
  braking: boolean
): void => {
  const { toll } = outlook;
  toll.cost = 0;
  toll.slickMetres = Number.POSITIVE_INFINITY;
  toll.slickSpeed = Number.POSITIVE_INFINITY;
  toll.speed = Number.POSITIVE_INFINITY;
  toll.speedMetres = Number.POSITIVE_INFINITY;
  toll.through = Number.POSITIVE_INFINITY;
  outlook.gaveWay = false;
  forecast(
    outlook,
    track,
    rider,
    line,
    braking,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY
  );
  const slowTo = Math.min(toll.speed, toll.through, toll.slickSpeed);
  if (slowTo < rider.speed) {
    const slowAt =
      slowTo === toll.slickSpeed ? toll.slickMetres : toll.speedMetres;
    toll.cost = outlook.gaveWay
      ? forecastCosts.giveWay +
        forecastCosts.giveWayPerShare * (1 - slowTo / rider.speed)
      : 0;
    forecast(outlook, track, rider, line, braking, slowTo, slowAt);
  }
};
