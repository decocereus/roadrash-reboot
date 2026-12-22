import { roadHalfWidthAt } from "@racer/track/districts";
import type { Track } from "@racer/track/track";

import { PLANNED_BRAKING } from "./pilot-corners.ts";
import { between, carThreat, chooseLine } from "./pilot-lines.ts";
import type { Aim } from "./pilot-lines.ts";
import { isDown, onBeat, PATROL_SPEED, PULL_OVER } from "./police.ts";
import { BIKE_HALF_WIDTH, clamp, riderOf } from "./state.ts";
import type { RaceState, RiderState } from "./state.ts";

const CATCH_UP_RATE = 0.8;
const ALONGSIDE = 1.5;
const ENGAGE_RANGE = 20;
const BODY_CREEP_SPEED = 3;
const PATROL_END_MARGIN = 80;
const PULL_OVER_CRAWL = 6;

interface Pursuit {
  engaged: boolean;
  speed: number;
  within: number;
  x: number;
}

const scratchPursuit: Pursuit = {
  engaged: false,
  speed: 0,
  within: Number.POSITIVE_INFINITY,
  x: 0,
};

const scratchCopAim = { speed: 0, x: 0 };

const pursuitOf = (
  state: RaceState,
  cop: RiderState,
  target: RiderState
): Pursuit => {
  if (isDown(target)) {
    const within = target.bodyS - cop.s;
    scratchPursuit.engaged = true;
    scratchPursuit.speed =
      within < 0
        ? 0
        : Math.min(
            state.police.topSpeed,
            Math.max(
              BODY_CREEP_SPEED,
              Math.sqrt(2 * PLANNED_BRAKING * Math.max(0, within - 1))
            )
          );
    scratchPursuit.within = within;
    scratchPursuit.x = target.bodyX;
    return scratchPursuit;
  }
  const ahead = target.s - cop.s;
  const side = cop.x < target.x ? -1 : 1;
  scratchPursuit.engaged = Math.abs(ahead) < ENGAGE_RANGE;
  scratchPursuit.speed = Math.min(
    state.police.topSpeed,
    target.speed + clamp(ahead * CATCH_UP_RATE, -6, 14)
  );
  scratchPursuit.within = Number.POSITIVE_INFINITY;
  scratchPursuit.x = target.x + side * ALONGSIDE;
  return scratchPursuit;
};

const laneBlocked = (
  lanes: readonly number[],
  state: RaceState,
  cop: RiderState,
  toX: number,
  within: number
): boolean => {
  for (const lane of lanes) {
    if (
      between(cop.x, toX, lane) &&
      carThreat(state, cop, lane, within) !== undefined
    ) {
      return true;
    }
  }
  return false;
};

const carOnTheWay = (
  state: RaceState,
  track: Track,
  cop: RiderState,
  toX: number,
  within: number
): boolean =>
  carThreat(state, cop, toX, within) !== undefined ||
  laneBlocked(track.sameWayLanes, state, cop, toX, within) ||
  laneBlocked(track.oncomingLanes, state, cop, toX, within);

export const copAim = (
  state: RaceState,
  track: Track,
  cop: RiderState
): Aim => {
  if (cop.parked) {
    scratchCopAim.speed = 0;
    scratchCopAim.x = cop.x;
    return scratchCopAim;
  }
  const target = riderOf(state.riders, cop.chase);
  const offDuty = target === undefined && !onBeat(state, cop);
  if (offDuty || cop.s > track.length - PATROL_END_MARGIN) {
    const halfWidth = roadHalfWidthAt(track, cop.s);
    const offRoad = cop.x > halfWidth + BIKE_HALF_WIDTH;
    scratchCopAim.speed = offRoad ? 0 : PULL_OVER_CRAWL;
    scratchCopAim.x = halfWidth + PULL_OVER;
    return scratchCopAim;
  }
  if (!target) {
    return chooseLine(state, track, cop, PATROL_SPEED);
  }
  const pursuit = pursuitOf(state, cop, target);
  const open =
    pursuit.engaged &&
    !carOnTheWay(state, track, cop, pursuit.x, pursuit.within);
  return chooseLine(
    state,
    track,
    cop,
    pursuit.speed,
    open ? pursuit : undefined
  );
};
