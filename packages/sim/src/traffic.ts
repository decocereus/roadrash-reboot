import { trafficPaints } from "@racer/content/palette";
import type { LaneCentres } from "@racer/track/districts";
import type { Random } from "@racer/track/random";
import type { Track } from "@racer/track/track";

import { carrierAt, inJumpZone, jumpZoneFrom, jumpZoneTo } from "./carrier.ts";
import {
  headingOf,
  laneAcross,
  narrows,
  queueOf,
  seatCar,
  seatCars,
  seatOf,
} from "./lane-seats.ts";
import { blocksCars } from "./pedestrians.ts";
import { isSignalled, mainLightOf, signalPhaseAt } from "./signals.ts";
import {
  approach,
  BIKE_HALF_LENGTH,
  TICK_SECONDS,
  WALKING_PACE,
} from "./state.ts";
import type {
  Pedestrian,
  RaceConditions,
  RaceState,
  RiderState,
  TrafficCar,
} from "./state.ts";

const CLEAR_START_FROM = -70;
const CLEAR_START_TO = 260;
const CLEAR_ONCOMING_START_TO = 300;
export const BRAKING = 7;
export const ACCELERATION = 2.5;
const FOLLOW_GAP = 10;
const FOLLOW_SECONDS = 0.9;
const LOOK_AHEAD = 70;
const CAR_GAP = 8;
export const PAINT_COUNT = trafficPaints.length;
const SLOW_CRUISE = 23;
const FAVOURED_LANE_SHARE = 0.8;
const FAVOURED_OF_THREE_SHARE = 0.6;
const MIDDLE_OF_THREE_SHARE = 0.3;
const MERGE_ROOM = 5;
const MERGE_EASE = 8;
export const STOP_SHORT = 1;
export const QUEUE_GAP = 2;
const STOP_SIGHT = 150;
const WALKER_MARGIN = 1.5;
const WALKER_HOLD_SECONDS = 1.5;
const LEAST_PATIENCE_TICKS = 90;
const MOST_PATIENCE_TICKS = 180;
const CONVOY_CARS = 6;
const CONVOY_GAP = 14;
export const CONVOY_CRUISE = 15;
const CONVOY_JITTER = 400;
const directions = [1, -1] as const;

export interface Body {
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly height: number;
}

const sedan: Body = { halfLength: 2.2, halfWidth: 0.92, height: 1.45 };
const van: Body = { halfLength: 2.6, halfWidth: 1, height: 2.1 };
const truck: Body = { halfLength: 4.2, halfWidth: 1.2, height: 3.1 };

export const pickBody = (roll: number): Body => {
  if (roll < 0.62) {
    return sedan;
  }
  if (roll < 0.86) {
    return van;
  }
  return truck;
};

const laneFor = (
  lanes: LaneCentres,
  cruiseSpeed: number,
  random: Random
): number => {
  const slow = Math.abs(cruiseSpeed) < SLOW_CRUISE;
  switch (lanes.length) {
    case 1: {
      return lanes[0];
    }
    case 2: {
      const [inner, outer] = lanes;
      const favoured = slow ? outer : inner;
      const other = favoured === outer ? inner : outer;
      return random() < FAVOURED_LANE_SHARE ? favoured : other;
    }
    case 3: {
      const [inner, middle, outer] = lanes;
      const [favoured, least] = slow ? [outer, inner] : [inner, outer];
      const roll = random();
      if (roll < FAVOURED_OF_THREE_SHARE) {
        return favoured;
      }
      return roll < FAVOURED_OF_THREE_SHARE + MIDDLE_OF_THREE_SHARE
        ? middle
        : least;
    }
    default: {
      return lanes satisfies never;
    }
  }
};

const patienceOf = (random: Random): number =>
  Math.round(
    LEAST_PATIENCE_TICKS +
      random() * (MOST_PATIENCE_TICKS - LEAST_PATIENCE_TICKS)
  );

const convoysOf = (
  track: Track,
  count: number,
  random: Random,
  patience: Random
): TrafficCar[] => {
  const span = track.endS - track.startS;
  return Array.from({ length: count }).flatMap((_, convoy) => {
    const lead =
      track.startS +
      (span * (convoy + 1)) / (count + 1) +
      (random() - 0.5) * CONVOY_JITTER;
    return Array.from({ length: CONVOY_CARS }, (__, place) => {
      const home = track.sameWayLanes[place % track.sameWayLanes.length] ?? 0;
      return {
        ...pickBody(random()),
        carrier: false,
        cruiseSpeed: CONVOY_CRUISE,
        home,
        paint: Math.floor(random() * PAINT_COUNT),
        patience: patienceOf(patience),
        s: lead - place * CONVOY_GAP,
        speed: CONVOY_CRUISE,
        waited: 0,
        x: home,
      };
    });
  });
};

const overlapOf = (
  convoy: readonly TrafficCar[],
  carriers: readonly TrafficCar[]
): number => {
  let worst = 0;
  for (const car of convoy) {
    for (const carrier of carriers) {
      if (inJumpZone(car, car.s, car.x, carrier)) {
        worst = Math.max(worst, car.s + car.halfLength - jumpZoneFrom(carrier));
      }
    }
  }
  return worst;
};

const blocksStart = (s: number, clearTo: number): boolean =>
  s > CLEAR_START_FROM && s < clearTo;

const clearOfConvoys = (
  car: TrafficCar,
  convoys: readonly TrafficCar[]
): boolean =>
  car.cruiseSpeed < 0 ||
  convoys.every((other) => Math.abs(car.s - other.s) > CONVOY_GAP);

const placeConvoys = (
  convoys: readonly TrafficCar[],
  carriers: readonly TrafficCar[],
  track: Track
): TrafficCar[] => {
  const groups = Array.from({ length: convoys.length / CONVOY_CARS }, (_, at) =>
    convoys.slice(at * CONVOY_CARS, (at + 1) * CONVOY_CARS)
  );
  const placed = groups
    .filter((convoy) => overlapOf(convoy, carriers) === 0)
    .flat();
  for (const convoy of groups) {
    const moved = overlapOf(convoy, carriers) > 0;
    for (
      let back = overlapOf(convoy, carriers);
      back > 0;
      back = overlapOf(convoy, carriers)
    ) {
      for (const car of convoy) {
        car.s -= back;
      }
      seatCars(convoy, track);
    }
    if (
      moved &&
      convoy.every(
        (car) =>
          !blocksStart(car.s, CLEAR_START_TO) && clearOfConvoys(car, placed)
      )
    ) {
      placed.push(...convoy);
    }
  }
  return convoys.filter((car) => placed.includes(car));
};

const freeFor = (
  car: TrafficCar,
  s: number,
  cars: readonly TrafficCar[],
  carriers: readonly TrafficCar[],
  convoys: readonly TrafficCar[],
  track: Track
): boolean => {
  const x = seatOf(car.home, track, s);
  return (
    carriers.every((carrier) => !inJumpZone(car, s, x, carrier)) &&
    clearOfConvoys({ ...car, s }, convoys) &&
    cars.every(
      (other) =>
        other === car ||
        Math.abs(other.x - x) > 1 ||
        Math.abs(other.s - s) > other.halfLength + car.halfLength + CAR_GAP
    )
  );
};

const moveOutOfCarriers = (
  cars: readonly TrafficCar[],
  carriers: readonly TrafficCar[],
  convoys: readonly TrafficCar[],
  track: Track
): void => {
  for (const car of cars) {
    const carrier = carriers.find((each) =>
      inJumpZone(car, car.s, car.x, each)
    );
    if (carrier) {
      const ahead = car.cruiseSpeed >= carrier.cruiseSpeed;
      const step = ahead ? CAR_GAP : -CAR_GAP;
      let s = ahead
        ? jumpZoneTo(carrier) + car.halfLength
        : jumpZoneFrom(carrier) - car.halfLength;
      while (!freeFor(car, s, cars, carriers, convoys, track)) {
        s += step;
      }
      car.s = s;
      seatCar(car, track);
    }
  }
};

export const createTraffic = (
  track: Track,
  random: Random,
  patience: Random,
  conditions: RaceConditions,
  convoyRandom: Random
): TrafficCar[] => {
  const cars: TrafficCar[] = [];
  const span = track.endS - track.startS;
  const perDirection = Math.round(
    (track.plan.trafficPerKilometre * conditions.trafficDensity * span) / 1000
  );
  const spacing = span / perDirection;
  for (const direction of directions) {
    const lanes = direction === 1 ? track.sameWayLanes : track.oncomingLanes;
    for (let index = 0; index < perDirection; index += 1) {
      const s = track.startS + (index + 0.15 + random() * 0.7) * spacing;
      const body = pickBody(random());
      const cruiseSpeed = direction * (19 + random() * 8);
      const clearTo =
        direction === 1 ? CLEAR_START_TO : CLEAR_ONCOMING_START_TO;
      if (!blocksStart(s, clearTo)) {
        const paint = Math.floor(random() * PAINT_COUNT);
        const home = laneFor(lanes, cruiseSpeed, random);
        cars.push({
          ...body,
          carrier: false,
          cruiseSpeed,
          home,
          paint,
          patience: patienceOf(patience),
          s,
          speed: cruiseSpeed,
          waited: 0,
          x: home,
        });
      }
    }
  }
  seatCars(cars, track);
  const [lane] = track.sameWayLanes;
  const carriers = track.carrierStarts.map((s) =>
    carrierAt(s, lane, Math.floor(random() * PAINT_COUNT), patienceOf(patience))
  );
  const drawn = convoysOf(
    track,
    conditions.slowConvoys,
    convoyRandom,
    patience
  );
  seatCars(drawn, track);
  const convoys = placeConvoys(drawn, carriers, track);
  const kept = cars.filter((car) => clearOfConvoys(car, convoys));
  moveOutOfCarriers(kept, carriers, convoys, track);
  return [...kept, ...convoys, ...carriers];
};

const gapToRider = (car: TrafficCar, rider: RiderState): number => {
  if (rider.mode === "busted" || (rider.mode === "wrecked" && rider.parked)) {
    return Number.POSITIVE_INFINITY;
  }
  const direction = Math.sign(car.cruiseSpeed);
  const riding = rider.mode === "riding" || rider.mode === "mounting";
  const reach = car.halfWidth + 0.9;
  const bikeGap = (rider.s - car.s) * direction;
  const bodyGap = (rider.bodyS - car.s) * direction;
  const nearest = Math.min(
    bikeGap > 0 && Math.abs(rider.x - car.x) < reach
      ? bikeGap
      : Number.POSITIVE_INFINITY,
    bodyGap > 0 && Math.abs((riding ? rider.x : rider.bodyX) - car.x) < reach
      ? bodyGap
      : Number.POSITIVE_INFINITY
  );
  return nearest - car.halfLength - BIKE_HALF_LENGTH;
};

const isDownOnTheRoad = ({ mode }: RiderState): boolean =>
  mode === "thrown" ||
  mode === "lying" ||
  mode === "running" ||
  mode === "wrecked";

const MAX_LANE_BUCKETS = 8;

const facingDown: boolean[] = [];
const merging: boolean[] = [];
const lastS: number[] = [];
const lastSpeed: number[] = [];
const target: number[] = [];
const bucketCars: readonly number[][] = Array.from(
  { length: MAX_LANE_BUCKETS },
  () => []
);
const bucketCounts = new Int32Array(MAX_LANE_BUCKETS);
const activeWalkers: number[] = [];
const redCrossings: number[] = [];
const laneAlong: number[] = [];
const laneOrder: number[] = [];
const lane = { count: 0, direction: 1, longest: 0 };
let activeWalkerCount = 0;
let redCrossingCount = 0;

const gatherLane = (
  cars: readonly TrafficCar[],
  direction: number,
  laneIndex: number
): void => {
  lane.direction = direction;
  lane.count = 0;
  lane.longest = 0;
  const key = (direction > 0 ? 0 : 4) + laneIndex;
  const bucket = bucketCars[key];
  const total = bucketCounts[key] ?? 0;
  if (!bucket || total === 0) {
    return;
  }
  let count = 0;
  let longest = 0;
  for (let slot = 0; slot < total; slot += 1) {
    const index = bucket[slot] ?? -1;
    const car = cars[index];
    if (car) {
      const carAlong = (lastS[index] ?? 0) * direction;
      let place = count;
      while (place > 0 && (laneAlong[place - 1] ?? 0) > carAlong) {
        laneOrder[place] = laneOrder[place - 1] ?? -1;
        laneAlong[place] = laneAlong[place - 1] ?? 0;
        place -= 1;
      }
      laneOrder[place] = index;
      laneAlong[place] = carAlong;
      count += 1;
      if (car.halfLength > longest) {
        longest = car.halfLength;
      }
    }
  }
  lane.count = count;
  lane.longest = longest;
};

const followLane = (cars: readonly TrafficCar[]): void => {
  const { count, direction, longest } = lane;
  for (let place = 0; place < count; place += 1) {
    const index = laneOrder[place] ?? -1;
    const car = cars[index];
    if (!car) {
      continue;
    }
    const s = lastS[index] ?? car.s;
    const speed = lastSpeed[index] ?? 0;
    const reach = FOLLOW_GAP + speed * FOLLOW_SECONDS;
    const stoppingRoom = (speed * speed) / (2 * BRAKING);
    const sight = Math.max(reach, stoppingRoom + QUEUE_GAP);
    let targetSpeed = Math.abs(car.cruiseSpeed);
    for (let ahead = place + 1; ahead < count; ahead += 1) {
      const otherIndex = laneOrder[ahead] ?? -1;
      const other = cars[otherIndex];
      if (!other) {
        continue;
      }
      const apart = ((lastS[otherIndex] ?? other.s) - s) * direction;
      if (apart - longest - car.halfLength >= sight) {
        break;
      }
      const gap = apart - other.halfLength - car.halfLength;
      const otherSpeed = lastSpeed[otherIndex] ?? 0;
      const closingRoom =
        stoppingRoom - (otherSpeed * otherSpeed) / (2 * BRAKING) + QUEUE_GAP;
      if (gap > 0 && gap < Math.max(reach, closingRoom)) {
        targetSpeed = Math.min(targetSpeed, otherSpeed);
      }
      if (
        gap < MERGE_ROOM &&
        (merging[index] === true || merging[otherIndex] === true)
      ) {
        targetSpeed = Math.min(
          targetSpeed,
          Math.max(0, otherSpeed - MERGE_EASE)
        );
      }
    }
    target[index] = Math.min(target[index] ?? targetSpeed, targetSpeed);
  }
};

const firstPast = (point: number): number => {
  let low = 0;
  let high = lane.count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((laneAlong[middle] ?? 0) <= point) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

const stopAtLights = (track: Track, cars: readonly TrafficCar[]): void => {
  if (redCrossingCount === 0) {
    return;
  }
  const { direction } = lane;
  for (let slot = 0; slot < redCrossingCount; slot += 1) {
    const crossing = track.crossings[redCrossings[slot] ?? -1];
    if (!crossing) {
      continue;
    }
    const line = direction * crossing.s - crossing.stopGap - STOP_SHORT;
    let limit = line;
    let queued = false;
    for (
      let place = firstPast(line) - 1;
      place >= 0 && (laneAlong[place] ?? line) > line - STOP_SIGHT;
      place -= 1
    ) {
      const index = laneOrder[place] ?? -1;
      const car = cars[index];
      if (car) {
        const carAlong = laneAlong[place] ?? line;
        const room = limit - carAlong - car.halfLength;
        const speed = lastSpeed[index] ?? 0;
        if (room + STOP_SHORT >= (speed * speed) / (2 * BRAKING)) {
          const stopping = Math.sqrt(2 * BRAKING * Math.max(0, room));
          target[index] = Math.min(
            queued ? Math.abs(car.cruiseSpeed) : (target[index] ?? 0),
            stopping
          );
          limit = Math.min(
            limit - 2 * car.halfLength - QUEUE_GAP,
            carAlong - car.halfLength - QUEUE_GAP
          );
          queued = true;
        } else {
          queued = false;
        }
      }
    }
  }
};

const yieldTo = (
  cars: readonly TrafficCar[],
  rider: RiderState,
  point: number
): void => {
  const { count, direction, longest } = lane;
  const down = isDownOnTheRoad(rider);
  const riderSpeed =
    rider.mode === "riding" ? Math.max(0, rider.speed * direction) : 0;
  const reach = point * direction;
  const sight = LOOK_AHEAD + longest + BIKE_HALF_LENGTH;
  for (
    let place = firstPast(reach - sight);
    place < count && (laneAlong[place] ?? reach) < reach;
    place += 1
  ) {
    const index = laneOrder[place] ?? -1;
    const car = cars[index];
    const speed = lastSpeed[index] ?? 0;
    if (car && riderSpeed <= speed) {
      const gap = gapToRider(car, rider);
      const stoppingRoom =
        (speed * speed - riderSpeed * riderSpeed) / (2 * BRAKING) + 8;
      if (gap < LOOK_AHEAD && gap < stoppingRoom) {
        facingDown[index] ||= down;
        if (!down || car.waited < car.patience) {
          target[index] = Math.min(target[index] ?? riderSpeed, riderSpeed);
        }
      }
    }
  }
};

export const walkerComesInto = (
  pedestrian: Pedestrian,
  pace: number,
  x: number,
  reach: number
): boolean => {
  const seconds = pace / BRAKING + WALKER_HOLD_SECONDS;
  const ahead = pedestrian.x + pedestrian.drift * seconds;
  return (
    x > Math.min(pedestrian.x, ahead) - reach &&
    x < Math.max(pedestrian.x, ahead) + reach
  );
};

const yieldToWalker = (
  cars: readonly TrafficCar[],
  pedestrian: Pedestrian
): void => {
  const { count, direction, longest } = lane;
  const reach = pedestrian.s * direction;
  for (
    let place = firstPast(reach - LOOK_AHEAD - longest);
    place < count;
    place += 1
  ) {
    const s = laneAlong[place] ?? reach;
    if (s >= reach + longest) {
      break;
    }
    const index = laneOrder[place] ?? -1;
    const car = cars[index];
    const speed = lastSpeed[index] ?? 0;
    if (
      car &&
      s - car.halfLength < reach &&
      walkerComesInto(pedestrian, speed, car.x, car.halfWidth + WALKER_MARGIN)
    ) {
      const gap = reach - s - car.halfLength;
      if (gap < LOOK_AHEAD && gap < (speed * speed) / (2 * BRAKING) + 8) {
        target[index] = 0;
      }
    }
  }
};

const readCars = (cars: readonly TrafficCar[], track: Track): void => {
  bucketCounts.fill(0);
  const offHomeCounts = narrows(track);
  const { laneWidth } = track.plan;
  for (let index = 0; index < cars.length; index += 1) {
    const car = cars[index];
    if (car) {
      const inLane = laneAcross(track, car.x);
      const lowLane = offHomeCounts ? queueOf(track, car, inLane) : inLane;
      const highLane = offHomeCounts ? headingOf(track, car, inLane) : inLane;
      merging[index] =
        offHomeCounts &&
        (car.x !== car.home ||
          lowLane < Math.floor(Math.abs(car.home) / laneWidth));
      lastS[index] = car.s;
      lastSpeed[index] = Math.abs(car.speed);
      target[index] = Math.abs(car.cruiseSpeed);
      facingDown[index] = false;
      const direction = Math.sign(car.cruiseSpeed);
      if (direction === 1 || direction === -1) {
        const base = direction > 0 ? 0 : 4;
        for (let slot = lowLane; slot <= highLane; slot += 1) {
          const key = base + slot;
          const bucket = bucketCars[key];
          if (bucket) {
            const count = bucketCounts[key] ?? 0;
            bucket[count] = index;
            bucketCounts[key] = count + 1;
          }
        }
      }
    }
  }
};

const collectRoadLife = (
  { pedestrians, tick }: RaceState,
  { crossings }: Track
): void => {
  let red = 0;
  for (let i = 0; i < crossings.length; i += 1) {
    const crossing = crossings[i];
    if (
      crossing &&
      isSignalled(crossing) &&
      mainLightOf(signalPhaseAt(crossing, tick)) !== "green"
    ) {
      redCrossings[red] = i;
      red += 1;
    }
  }
  redCrossingCount = red;
  let walkers = 0;
  for (let i = 0; i < pedestrians.length; i += 1) {
    const walker = pedestrians[i];
    if (walker && blocksCars(walker)) {
      activeWalkers[walkers] = i;
      walkers += 1;
    }
  }
  activeWalkerCount = walkers;
};

export const stepTraffic = (state: RaceState, track: Track): void => {
  const { cars, pedestrians, riders } = state;
  const moveAcross = narrows(track);
  readCars(cars, track);
  collectRoadLife(state, track);
  for (const direction of directions) {
    for (
      let laneIndex = 0;
      laneIndex < track.sameWayLanes.length;
      laneIndex += 1
    ) {
      gatherLane(cars, direction, laneIndex);
      if (lane.count === 0) {
        continue;
      }
      followLane(cars);
      stopAtLights(track, cars);
      for (let slot = 0; slot < activeWalkerCount; slot += 1) {
        const pedestrian = pedestrians[activeWalkers[slot] ?? -1];
        if (pedestrian) {
          yieldToWalker(cars, pedestrian);
        }
      }
      for (const rider of riders) {
        yieldTo(cars, rider, rider.s);
        if (rider.bodyS !== rider.s) {
          yieldTo(cars, rider, rider.bodyS);
        }
      }
    }
  }
  for (let index = 0; index < cars.length; index += 1) {
    const car = cars[index];
    if (!car) {
      continue;
    }
    const direction = Math.sign(car.cruiseSpeed);
    const speed = lastSpeed[index] ?? 0;
    const targetSpeed = target[index] ?? Math.abs(car.cruiseSpeed);
    if (facingDown[index] === true) {
      car.waited += speed < WALKING_PACE ? 1 : 0;
    } else {
      car.waited = 0;
    }
    const rate = targetSpeed < speed ? BRAKING : ACCELERATION;
    car.speed = direction * approach(speed, targetSpeed, rate * TICK_SECONDS);
    car.s += car.speed * TICK_SECONDS;
    if (car.s > track.endS) {
      car.s = track.startS;
    } else if (car.s < track.startS) {
      car.s = track.endS;
    }
    if (moveAcross) {
      seatCar(car, track);
    }
  }
};
