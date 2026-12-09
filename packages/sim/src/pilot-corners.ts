import { roadHalfWidthAt } from "@racer/track/districts";
import { hypot2 } from "@racer/track/math";
import { curvatureAt, slopeAt, slopeRateAt } from "@racer/track/track";
import type { Track } from "@racer/track/track";

import { dragOf, strongestPull } from "./engine.ts";
import { landed, landsOverCrest } from "./pilot-landing.ts";
import { TAKEOFF_SPEED } from "./rider-drive.ts";
import {
  BIKE_HALF_WIDTH,
  brakeGrip,
  clamp,
  curvePushOf,
  GRAVITY,
  holdingSpeed,
  lateralSpeedLimit,
  sidewaysRate,
} from "./state.ts";
import type { BikeSpec, RiderState } from "./state.ts";
import { weapons } from "./weapons.ts";

export const CORNER_MARGIN = 0.99;
const CORNER_MARGIN_PER_LACK = 0.3;
const CORNER_SCAN_STEP = 5;
const SCAN_BRAKING_SHARE = 0.5;
const MIN_BEND = 1e-5;
export const BRAKE_SHARE = 0.9;
const BRAKE_LAG_SECONDS = 0.15;
const BRAKE_PER_EXCESS = 4;
const LEAD_STEPS = 12;
const LIFT_DROP = 0.05;
const RESERVE_SHARE = 0.3;
const FASTEST_LAUNCH = 85;
const CREST_MARGIN = 1.15;
export const PLANNED_BRAKING = 6.5;
const PLANNED_LIFT = 3.5;
const SCAN_STEP = 10;
export const LANE_CHANGE_RATE = 1.2;
export const MAX_LATERAL_SPEED = 5;
export const OIL_RECOVERY_SECONDS = 0.6;

export const riding = { brakeShare: BRAKE_SHARE, margin: 1 };

const lockOf = (bike: BikeSpec, lateralSpeed: number, speed: number): number =>
  clamp(
    Math.abs(lateralSpeed) / Math.max(1, lateralSpeedLimit(bike, speed)),
    0,
    1
  );

const brakingOn = (
  rider: RiderState,
  drop: number,
  speed: number,
  lateralSpeed: number
): number =>
  rider.bike.brakeDeceleration *
  brakeGrip(rider.bike, lateralSpeed) *
  clamp(1 + (drop * speed * speed) / GRAVITY, 0, 1);

const resistanceOn = (
  rider: RiderState,
  slope: number,
  speed: number,
  lock: number
): number => {
  const { bike } = rider;
  return (
    dragOf(bike, speed, rider.tuck) +
    bike.engineBraking * Math.min(1, rider.revs) +
    bike.leanScrub * lock * lock * speed +
    (GRAVITY * slope) / hypot2(1, slope)
  );
};

interface Deceleration {
  braking: number;
  capacity: number;
  lag: number;
  resisting: number;
}

export const deceleration: Deceleration = {
  braking: 0,
  capacity: 0,
  lag: 0,
  resisting: 0,
};

export const measureDeceleration = (
  track: Track,
  rider: RiderState
): Deceleration => {
  const { bike, speed } = rider;
  const lock = lockOf(bike, rider.lateralSpeed, speed);
  deceleration.braking = brakingOn(
    rider,
    slopeRateAt(track, rider.s),
    speed,
    rider.lateralSpeed
  );
  deceleration.resisting = resistanceOn(
    rider,
    slopeAt(track, rider.s),
    speed,
    lock
  );
  deceleration.capacity = deceleration.braking + deceleration.resisting;
  deceleration.lag = speed * BRAKE_LAG_SECONDS;
  return deceleration;
};

export const neededToSlow = (
  speed: number,
  target: number,
  metres: number
): number =>
  (speed * speed - target * target) /
  (2 * Math.max(metres - deceleration.lag, deceleration.lag));

export const cornerMargin = (skill: number): number =>
  CORNER_MARGIN - CORNER_MARGIN_PER_LACK * (1 - skill);

export const crestSpeedLimit = (track: Track, rider: RiderState): number => {
  const horizon = (rider.speed * rider.speed) / (2 * PLANNED_LIFT) + 40;
  let limit = Number.POSITIVE_INFINITY;
  for (let ahead = 0; ahead < horizon; ahead += SCAN_STEP) {
    const drop = slopeRateAt(track, rider.s + ahead);
    if (drop < 0) {
      const crest = Math.sqrt(-GRAVITY / drop) * CREST_MARGIN;
      limit = Math.min(
        limit,
        Math.sqrt(crest * crest + 2 * PLANNED_LIFT * ahead)
      );
    }
  }
  return limit;
};

const runsWide = (track: Track, rider: RiderState): boolean => {
  const { bike, speed } = rider;
  const push = curvePushOf(bike, curvatureAt(track, rider.s), speed);
  const outward = -Math.sign(push);
  const drift = (rider.lateralSpeed - push) * outward;
  if (drift <= 0) {
    return false;
  }
  const room = Math.max(
    0,
    roadHalfWidthAt(track, rider.s) - BIKE_HALF_WIDTH - rider.x * outward
  );
  return (
    Math.abs(push) > lateralSpeedLimit(bike, speed) ||
    drift * drift > 2 * bike.steerRate * room
  );
};

export const askedLateral = (
  track: Track,
  rider: RiderState,
  line: number
): number => {
  const push = curvePushOf(
    rider.bike,
    curvatureAt(track, rider.s),
    rider.speed
  );
  const drift = rider.lateralSpeed - push;
  const settling =
    (drift * Math.abs(drift)) /
    (2 * sidewaysRate(rider.bike, rider.lateralSpeed, push, push));
  return clamp(
    (line - rider.x - settling) * LANE_CHANGE_RATE,
    -MAX_LATERAL_SPEED,
    MAX_LATERAL_SPEED
  );
};

export interface Slick {
  metres: number;
  speed: number;
}

const noSlick: Slick = {
  metres: Number.POSITIVE_INFINITY,
  speed: Number.POSITIVE_INFINITY,
};

const CORNER_SCAN_POINTS = 121;
const braked = new Float64Array(CORNER_SCAN_POINTS);
const ceilings = new Float64Array(CORNER_SCAN_POINTS);
const coasted = new Float64Array(CORNER_SCAN_POINTS);
const bends = new Float64Array(CORNER_SCAN_POINTS);
const grades = new Float64Array(CORNER_SCAN_POINTS);
const drops = new Float64Array(CORNER_SCAN_POINTS);
export const paced = new Float64Array(CORNER_SCAN_POINTS);
export const plan = {
  count: 0,
  lowest: Number.POSITIVE_INFINITY,
  paced: 0,
  pull: 0,
};

const crestFlight = { ahead: 0, from: -1, lands: false, speed: 0 };

export const sampleOf = (
  values: Float64Array,
  count: number,
  ahead: number
): number => {
  if (count <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  const position = clamp(ahead / CORNER_SCAN_STEP, 0, count - 1);
  const index = Math.min(count - 1, Math.floor(position));
  const from = values[index] ?? Number.POSITIVE_INFINITY;
  const to = values[Math.min(count - 1, index + 1)] ?? from;
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return Math.min(from, to);
  }
  return from + (to - from) * (position - index);
};

const TUCK_DRAG_CUT = 0.14;
const CREST_DROP_THRESHOLD =
  -(GRAVITY / (FASTEST_LAUNCH * FASTEST_LAUNCH)) * (1 - 1e-6);
const dragScratch = new Float64Array(2);

const slowedFrom = (
  rider: RiderState,
  index: number,
  next: number,
  share: number
): number => {
  if (!Number.isFinite(next)) {
    return next;
  }
  const { bike } = rider;
  const limit = Math.max(1, lateralSpeedLimit(bike, next));
  const lateral = clamp(curvePushOf(bike, bends[index] ?? 0, next), 0, limit);
  const lock = lateral / limit;
  const resist =
    (dragScratch[0] ?? 0) * next * next +
    bike.rollingDeceleration +
    (dragScratch[1] ?? 0) +
    bike.leanScrub * lock * lock * next +
    (grades[index] ?? 0);
  const slowing =
    share > 0
      ? share * brakingOn(rider, drops[index] ?? 0, next, lateral) + resist
      : resist;
  return Math.sqrt(Math.max(0, next * next + 2 * slowing * CORNER_SCAN_STEP));
};

export const canBrakeAfterLanding = (
  track: Track,
  rider: RiderState,
  landing: number,
  speed: number,
  margin: number
): boolean => {
  const { bike } = rider;
  const braking = SCAN_BRAKING_SHARE * bike.brakeDeceleration;
  const reach = (speed * speed) / (2 * braking);
  for (let ahead = 0; ahead <= reach; ahead += CORNER_SCAN_STEP) {
    const bend = Math.abs(curvatureAt(track, landing + ahead));
    const holds =
      bend > MIN_BEND ? holdingSpeed(bike, bend, 1) * margin : speed;
    if (speed * speed - 2 * braking * ahead > holds * holds) {
      return false;
    }
  }
  return true;
};

const crestTakeoffSpeed = (drop: number): number =>
  drop < 0
    ? Math.max(TAKEOFF_SPEED, Math.sqrt(-GRAVITY / drop))
    : Number.POSITIVE_INFINITY;

const lowestAlong = (
  values: Float64Array,
  count: number,
  near: number,
  far: number
): number => {
  let lowest = Math.min(
    sampleOf(values, count, near),
    sampleOf(values, count, far)
  );
  for (
    let ahead = Math.ceil(near / CORNER_SCAN_STEP) * CORNER_SCAN_STEP;
    ahead < far;
    ahead += CORNER_SCAN_STEP
  ) {
    lowest = Math.min(lowest, sampleOf(values, count, ahead));
  }
  return lowest;
};

const reachableSquared = (rider: RiderState, index: number): number =>
  rider.speed * rider.speed + 2 * plan.pull * index * CORNER_SCAN_STEP;

const takesOffAt = (
  rider: RiderState,
  index: number,
  speed: number
): boolean => {
  const takeoff = crestTakeoffSpeed(drops[index] ?? 0);
  return speed > takeoff && reachableSquared(rider, index) > takeoff * takeoff;
};

const landsCrestFlight = (
  track: Track,
  rider: RiderState,
  index: number,
  line: number,
  speed: number,
  margin: number
): boolean => {
  const fastest = Math.min(speed, FASTEST_LAUNCH);
  let from = index;
  while (from > 0 && takesOffAt(rider, from - 1, fastest)) {
    from -= 1;
  }
  const flying = Math.min(fastest, Math.sqrt(reachableSquared(rider, from)));
  const settled = (index + 1) * CORNER_SCAN_STEP;
  if (flying > sampleOf(braked, plan.count, settled)) {
    return false;
  }
  if (crestFlight.from !== from || crestFlight.speed !== flying) {
    crestFlight.from = from;
    crestFlight.speed = flying;
    crestFlight.lands = landsOverCrest(
      track,
      rider,
      rider.s + from * CORNER_SCAN_STEP,
      line,
      flying,
      margin
    );
    crestFlight.ahead = landed.s - rider.s;
  }
  return (
    crestFlight.lands &&
    flying <=
      lowestAlong(
        braked,
        plan.count,
        settled,
        Math.max(settled, crestFlight.ahead)
      )
  );
};

const crestCeiling = (
  track: Track,
  rider: RiderState,
  index: number,
  line: number,
  speed: number,
  margin: number
): number => {
  const drop = drops[index] ?? 0;
  return drop < 0 &&
    takesOffAt(rider, index, Math.min(speed, FASTEST_LAUNCH)) &&
    !landsCrestFlight(track, rider, index, line, speed, margin)
    ? crestTakeoffSpeed(drop)
    : speed;
};

const sampleCorners = (
  track: Track,
  rider: RiderState,
  count: number,
  margin: number,
  line: number,
  slick: Slick
): number => {
  const { bike, speed } = rider;
  const asked = askedLateral(track, rider, line);
  const reserve = Math.min(
    RESERVE_SHARE,
    Math.abs(asked) / Math.max(1, lateralSpeedLimit(bike, speed))
  );
  const manoeuvre = speed / LANE_CHANGE_RATE;
  const recovery = slick.metres + speed * OIL_RECOVERY_SECONDS;
  const { curvature, sampleCount, slope, slopeRate, startS } = track;
  const maxPos = sampleCount - 1;
  const maxIdx = sampleCount - 2;
  const riderS = rider.s;
  let steepestFall = 0;
  let lowest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    const ahead = index * CORNER_SCAN_STEP;
    const position = Math.min(maxPos, Math.max(0, riderS + ahead - startS));
    const at = Math.min(maxIdx, Math.floor(position));
    const blend = position - at;
    const c0 = curvature[at] ?? 0;
    const curve = c0 + ((curvature[at + 1] ?? c0) - c0) * blend;
    const bend = Math.abs(curve);
    bends[index] = bend;
    const s0 = slope[at] ?? 0;
    const sl = s0 + ((slope[at + 1] ?? s0) - s0) * blend;
    grades[index] = sl === 0 ? 0 : (GRAVITY * sl) / hypot2(1, sl);
    steepestFall = Math.max(steepestFall, -sl);
    const d0 = slopeRate[at] ?? 0;
    drops[index] = d0 + ((slopeRate[at + 1] ?? d0) - d0) * blend;
    const grip = ahead <= manoeuvre && asked * curve > 0 ? 1 - reserve : 1;
    const onSlick = ahead + CORNER_SCAN_STEP > slick.metres && ahead < recovery;
    const ceiling = Math.min(
      bend > MIN_BEND
        ? holdingSpeed(bike, bend, grip) * margin
        : Number.POSITIVE_INFINITY,
      onSlick ? slick.speed : Number.POSITIVE_INFINITY
    );
    ceilings[index] = ceiling;
    if (ceiling < lowest) {
      lowest = ceiling;
    }
  }
  plan.lowest = lowest;
  return steepestFall;
};

const planCorners = (
  track: Track,
  rider: RiderState,
  margin: number,
  line: number,
  slick: Slick,
  needCoast: boolean
): void => {
  const { bike, speed } = rider;
  const stopping =
    (speed * speed) / (2 * SCAN_BRAKING_SHARE * bike.brakeDeceleration) +
    2 * CORNER_SCAN_STEP;
  const count = Math.min(
    CORNER_SCAN_POINTS,
    Math.ceil(stopping / CORNER_SCAN_STEP) + 1
  );
  plan.count = count;
  crestFlight.from = -1;
  const steepestFall = sampleCorners(track, rider, count, margin, line, slick);
  plan.pull = strongestPull(bike, speed) + GRAVITY * steepestFall;
  dragScratch[0] = bike.dragFactor * (1 - TUCK_DRAG_CUT * rider.tuck);
  dragScratch[1] = bike.engineBraking * Math.min(1, rider.revs);
  const last = count - 1;
  const lastCeiling = ceilings[last] ?? Number.POSITIVE_INFINITY;
  braked[last] = lastCeiling;
  if (needCoast) {
    coasted[last] = lastCeiling;
  }
  let prevBraked = lastCeiling;
  let prevCoasted = lastCeiling;
  for (let index = last - 1; index >= 0; index -= 1) {
    const ceiling = ceilings[index] ?? Number.POSITIVE_INFINITY;
    const grounded = Number.isFinite(prevBraked)
      ? Math.min(
          ceiling,
          slowedFrom(rider, index, prevBraked, riding.brakeShare)
        )
      : ceiling;
    const drop = drops[index] ?? 0;
    const landable =
      drop < CREST_DROP_THRESHOLD && grounded > TAKEOFF_SPEED
        ? crestCeiling(track, rider, index, line, grounded, margin)
        : grounded;
    braked[index] = landable;
    prevBraked = landable;
    if (needCoast) {
      const nextCoast = Number.isFinite(prevCoasted)
        ? Math.min(landable, slowedFrom(rider, index, prevCoasted, 0))
        : landable;
      coasted[index] = nextCoast;
      prevCoasted = nextCoast;
    }
  }
};

export const planForecast = (track: Track, rider: RiderState): void => {
  if (rider.airborne) {
    plan.paced = 0;
    return;
  }
  planCorners(track, rider, riding.margin, rider.x, noSlick, false);
  for (let index = 0; index < plan.count; index += 1) {
    paced[index] = braked[index] ?? 0;
  }
  plan.paced = plan.count;
};

export const steeringPush = (track: Track, rider: RiderState): number => {
  const { bike, speed } = rider;
  const rate = bike.steerRate * weapons[rider.weapon].steerFactor;
  const now = curvePushOf(bike, curvatureAt(track, rider.s), speed);
  const limit = lateralSpeedLimit(bike, speed);
  const horizon = limit / rate;
  let low = Number.NEGATIVE_INFINITY;
  let high = Number.POSITIVE_INFINITY;
  for (let step = 1; step <= LEAD_STEPS; step += 1) {
    const seconds = (horizon * step) / LEAD_STEPS;
    const ahead = speed * seconds;
    const planned = Math.min(speed, sampleOf(braked, plan.count, ahead));
    const push = clamp(
      curvePushOf(bike, curvatureAt(track, rider.s + ahead), planned),
      -limit,
      limit
    );
    low = Math.max(low, push - rate * seconds);
    high = Math.min(high, push + rate * seconds);
  }
  return low > high ? (low + high) / 2 : clamp(now, low, high);
};

interface CornerCall {
  brake: number;
  lift: boolean;
  speed: number;
}

const cornerCall: CornerCall = {
  brake: 0,
  lift: false,
  speed: Number.POSITIVE_INFINITY,
};

export const callCorners = (
  track: Track,
  rider: RiderState,
  margin: number,
  line: number,
  slick: Slick
): CornerCall => {
  if (rider.airborne) {
    plan.count = 0;
    cornerCall.brake = 0;
    cornerCall.lift = false;
    cornerCall.speed = Number.POSITIVE_INFINITY;
    return cornerCall;
  }
  const { speed } = rider;
  planCorners(track, rider, margin, line, slick, true);
  const { braking, resisting } = measureDeceleration(track, rider);
  const ahead = speed * BRAKE_LAG_SECONDS * (1 - rider.brake);
  const target = sampleOf(braked, plan.count, ahead);
  const further = sampleOf(braked, plan.count, ahead + CORNER_SCAN_STEP);
  const excess = speed - target;
  const slope = Number.isFinite(further)
    ? Math.max(
        0,
        (target * target - further * further) / (2 * CORNER_SCAN_STEP)
      )
    : 0;
  const pressing = excess > 0 || rider.brake > 0;
  const wanted =
    Math.min(slope, braking + resisting) +
    BRAKE_PER_EXCESS * excess -
    resisting;
  const brake = pressing ? clamp(wanted / Math.max(1, braking), 0, 1) : 0;
  cornerCall.brake = runsWide(track, rider) ? 1 : brake;
  cornerCall.speed = target;
  cornerCall.lift =
    cornerCall.brake > 0 ||
    (speed > (coasted[0] ?? Number.POSITIVE_INFINITY) &&
      plan.lowest >= speed * (1 - LIFT_DROP));
  return cornerCall;
};
