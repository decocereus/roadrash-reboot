import { roadHalfWidthAt } from "@racer/track/districts";
import { hazardSizes } from "@racer/track/hazards";
import type { HazardKind } from "@racer/track/hazards";
import { curvatureAt, slopeAt } from "@racer/track/track";
import type { Track } from "@racer/track/track";

import { forwardRateAt } from "./rider-flight.ts";
import type { Flight } from "./rider-flight.ts";
import {
  BIKE_HALF_LENGTH,
  BIKE_HALF_WIDTH,
  clamp,
  lateralSpeedLimit,
} from "./state.ts";
import type {
  BikeSpec,
  CrashCause,
  Hazard,
  HazardEffect,
  HazardTag,
  RaceState,
  RiderState,
} from "./state.ts";

export const OIL_SLIP = 0.85;
const OIL_WOBBLE = 0.25;
const ROCK_JOLT_SPEED = 14;
const ROCK_KICK = 0.07;
const ROCK_LOSS = 0.06;
const ROCK_FAST_LOSS = 0.1;
const ROCK_FAST = 55.6;
const ROCK_UPSET = 0.5;
const ROCK_UPSET_SPEED = 55.6;
const ROCK_GLANCE = 0.2;
const ROCK_STAGGER_KEEP = 0.4;
const ROCK_GLANCE_KEEP = 0.8;
const ROCK_STAGGER_WOBBLE = 0.9;
const ROCK_GLANCE_WOBBLE = 0.6;
const ROCK_SHOVE = 2.5;
const ROCK_STUN = 10;
const ROCK_CLEARANCE = 0.02;
const POTHOLE_LOSS = 0.03;
const POTHOLE_FAST_LOSS = 0.03;
const POTHOLE_FAST = 60;
const POTHOLE_WOBBLE = 0.3;
const POTHOLE_WOBBLE_PER_LOCK = 0.6;
const POTHOLE_UNSETTLE_SPEED = 55;
const POTHOLE_CRASH_SPEED = 175 / 3.6;
const POTHOLE_CRASH_LOCK = 0.85;
const FLAT_CLEARANCE = 0.05;
const NEAR_MISS_GAP = 0.8;
const NEAR_MISS_SPEED = 20;

interface Footprint {
  readonly s: number;
  readonly x: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

interface HazardSpot {
  readonly id: string;
  readonly s: number;
  readonly x: number;
  readonly command: string | null;
}

export type SpawnHazard = (
  state: RaceState,
  track: Track,
  spot: HazardSpot
) => Hazard | undefined;

export type ThrowForHazard = (
  state: RaceState,
  rider: RiderState,
  cause: CrashCause,
  bikeKeep: number,
  bodyKeep: number,
  hazard: HazardTag
) => void;

const fitsOnRoad = (state: RaceState, track: Track, hazard: Hazard): boolean =>
  Number.isFinite(hazard.s) &&
  Number.isFinite(hazard.x) &&
  hazard.id !== "" &&
  hazard.s >= 0 &&
  hazard.s <= track.length &&
  Math.abs(hazard.x) + hazard.halfWidth <= roadHalfWidthAt(track, hazard.s) &&
  state.hazards.every((other) => other.id !== hazard.id);

const spawn = (
  state: RaceState,
  track: Track,
  kind: HazardKind,
  spot: HazardSpot
): Hazard | undefined => {
  const size = hazardSizes[kind];
  const hazard: Hazard = {
    command: spot.command,
    halfLength: size.halfLength,
    halfWidth: size.halfWidth,
    height: size.height,
    id: spot.id,
    kind,
    s: spot.s,
    spawnTick: state.tick,
    x: spot.x,
  };
  if (!fitsOnRoad(state, track, hazard)) {
    return undefined;
  }
  state.hazards.push(hazard);
  return hazard;
};

export const spawnOil: SpawnHazard = (state, track, spot) =>
  spawn(state, track, "oil", spot);

export const spawnRock: SpawnHazard = (state, track, spot) =>
  spawn(state, track, "rock", spot);

export const spawnPothole: SpawnHazard = (state, track, spot) =>
  spawn(state, track, "pothole", spot);

const hazardSpawners = {
  oil: spawnOil,
  pothole: spawnPothole,
  rock: spawnRock,
} as const satisfies Record<HazardKind, SpawnHazard>;

export const spawnScheduledHazards = (
  state: RaceState,
  track: Track,
  share: number
): void => {
  for (const placement of track.hazards) {
    if (placement.rarity < share) {
      hazardSpawners[placement.kind](state, track, {
        command: null,
        id: placement.id,
        s: placement.s,
        x: placement.x,
      });
    }
  }
};

const clearsHazard = (rider: RiderState, hazard: Hazard): boolean =>
  rider.airborne || rider.air >= Math.max(FLAT_CLEARANCE, hazard.height);

const slabEnter = (
  from: number,
  to: number,
  centre: number,
  half: number
): number => {
  const delta = to - from;
  if (delta === 0) {
    return Math.abs(from - centre) < half
      ? Number.NEGATIVE_INFINITY
      : Number.POSITIVE_INFINITY;
  }
  return (centre - Math.sign(delta) * half - from) / delta;
};

const slabLeave = (
  from: number,
  to: number,
  centre: number,
  half: number
): number => {
  const delta = to - from;
  if (delta === 0) {
    return Math.abs(from - centre) < half
      ? Number.POSITIVE_INFINITY
      : Number.NEGATIVE_INFINITY;
  }
  return (centre + Math.sign(delta) * half - from) / delta;
};

export const entryShare = (
  hazard: Footprint,
  fromS: number,
  fromX: number,
  rider: RiderState
): number => {
  const alongHalf = hazard.halfLength + BIKE_HALF_LENGTH;
  const acrossHalf = hazard.halfWidth + BIKE_HALF_WIDTH;
  const enter = Math.max(
    0,
    slabEnter(fromS, rider.s, hazard.s, alongHalf),
    slabEnter(fromX, rider.x, hazard.x, acrossHalf)
  );
  const leave = Math.min(
    1,
    slabLeave(fromS, rider.s, hazard.s, alongHalf),
    slabLeave(fromX, rider.x, hazard.x, acrossHalf)
  );
  return enter < leave ? enter : -1;
};

export const reportHazard = (
  state: RaceState,
  rider: RiderState,
  hazard: HazardTag,
  effect: HazardEffect
): void => {
  state.events.push({
    effect,
    hazard,
    kind: "hazard",
    rider: rider.id,
    speed: rider.speed,
  });
};

const slipOnOil = (
  state: RaceState,
  rider: RiderState,
  hazard: Hazard
): void => {
  rider.wobble = Math.max(rider.wobble, OIL_WOBBLE);
  reportHazard(state, rider, hazard, "slip");
};

export const shoveOff = (
  state: RaceState,
  rider: RiderState,
  hazard: HazardTag & Footprint,
  glancing: boolean
): void => {
  const side =
    Math.sign(rider.x - hazard.x) || Math.sign(rider.lateralSpeed) || 1;
  rider.speed *= glancing ? ROCK_GLANCE_KEEP : ROCK_STAGGER_KEEP;
  rider.wobble = Math.max(
    rider.wobble,
    glancing ? ROCK_GLANCE_WOBBLE : ROCK_STAGGER_WOBBLE
  );
  rider.x =
    hazard.x + side * (hazard.halfWidth + BIKE_HALF_WIDTH + ROCK_CLEARANCE);
  rider.lateralSpeed = side * ROCK_SHOVE;
  rider.hitStun = ROCK_STUN;
  reportHazard(state, rider, hazard, "stagger");
};

export interface BikeBump {
  readonly kick: number;
  readonly loss: number;
  readonly fastLoss: number;
  readonly upset: number;
}

export const ROCK_BUMP = {
  fastLoss: ROCK_FAST_LOSS,
  kick: ROCK_KICK,
  loss: ROCK_LOSS,
  upset: 1,
} as const satisfies BikeBump;

const rockUpsetShare = (speed: number): number => {
  const ratio = speed / ROCK_UPSET_SPEED;
  return ROCK_UPSET * (ratio * ratio * ratio);
};

export const keptAfterBump = (blow: BikeBump, pace: number): number =>
  1 - blow.loss - blow.fastLoss * Math.min(1, pace / ROCK_FAST);

export const upsetOf = (bike: BikeSpec, blow: BikeBump, pace: number): number =>
  blow.upset * lateralSpeedLimit(bike, pace) * rockUpsetShare(pace);

export const knockSideOf = (lateralSpeed: number, x: number, from: number) =>
  Math.sign(lateralSpeed) || Math.sign(x - from) || 1;

interface Bumped extends Flight {
  airborne: boolean;
  speed: number;
  lateralSpeed: number;
}

export const bumpBike = (
  track: Track,
  rider: Bumped,
  x: number,
  blow: BikeBump
): void => {
  const pace = rider.speed;
  const upset = upsetOf(rider.bike, blow, pace);
  const lean = knockSideOf(rider.lateralSpeed, rider.x, x);
  rider.speed *= keptAfterBump(blow, pace);
  rider.lateralSpeed += lean * upset;
  rider.airborne = true;
  rider.airTicks = 0;
  rider.verticalSpeed =
    blow.kick * pace +
    slopeAt(track, rider.s) *
      forwardRateAt(rider.speed, curvatureAt(track, rider.s), rider.x);
};

const bumpOver = (
  state: RaceState,
  track: Track,
  rider: RiderState,
  hazardIndex: number,
  hazard: Hazard
): void => {
  bumpBike(track, rider, hazard.x, ROCK_BUMP);
  rider.bumpedBy = hazardIndex;
  reportHazard(state, rider, hazard, "bump");
};

const hitRock = (
  state: RaceState,
  track: Track,
  rider: RiderState,
  hazardIndex: number,
  hazard: Hazard
): void => {
  const overlap =
    hazard.halfWidth + BIKE_HALF_WIDTH - Math.abs(rider.x - hazard.x);
  if (overlap < ROCK_GLANCE || rider.speed <= ROCK_JOLT_SPEED) {
    shoveOff(state, rider, hazard, overlap < ROCK_GLANCE);
    return;
  }
  bumpOver(state, track, rider, hazardIndex, hazard);
};

const dropIntoPothole = (
  state: RaceState,
  rider: RiderState,
  hazard: Hazard,
  throwFor: ThrowForHazard
): void => {
  const lock = clamp(
    Math.abs(rider.lateralSpeed) /
      Math.max(1, lateralSpeedLimit(rider.bike, rider.speed)),
    0,
    1
  );
  if (rider.speed > POTHOLE_CRASH_SPEED && lock > POTHOLE_CRASH_LOCK) {
    throwFor(state, rider, "hazard", 0.6, 0.65, hazard);
    return;
  }
  rider.speed *=
    1 -
    POTHOLE_LOSS -
    POTHOLE_FAST_LOSS * Math.min(1, rider.speed / POTHOLE_FAST);
  rider.wobble = Math.max(
    rider.wobble,
    clamp(
      POTHOLE_WOBBLE +
        POTHOLE_WOBBLE_PER_LOCK *
          lock *
          Math.min(1, rider.speed / POTHOLE_UNSETTLE_SPEED),
      0,
      1
    )
  );
  reportHazard(state, rider, hazard, "jolt");
};

export const passesClose = (
  state: RaceState,
  rider: RiderState,
  fromS: number,
  hazard: HazardTag & Footprint
): void => {
  const gap = Math.abs(rider.x - hazard.x) - hazard.halfWidth - BIKE_HALF_WIDTH;
  if (
    fromS < hazard.s &&
    rider.s >= hazard.s &&
    gap >= 0 &&
    gap < NEAR_MISS_GAP &&
    rider.speed > NEAR_MISS_SPEED
  ) {
    state.events.push({
      closingSpeed: rider.speed,
      hazard,
      kind: "nearMiss",
      rider: rider.id,
    });
  }
};

const touchedIndex: number[] = [];
const touchedShare: number[] = [];

const gatherTouched = (
  state: RaceState,
  rider: RiderState,
  fromS: number,
  fromX: number
): void => {
  touchedIndex.length = 0;
  touchedShare.length = 0;
  if (rider.airborne) {
    return;
  }
  const { hazards } = state;
  const lowS = (fromS < rider.s ? fromS : rider.s) - BIKE_HALF_LENGTH;
  const highS = (fromS > rider.s ? fromS : rider.s) + BIKE_HALF_LENGTH;
  for (let index = 0; index < hazards.length; index += 1) {
    const hazard = hazards[index];
    if (
      !hazard ||
      hazard.s + hazard.halfLength < lowS ||
      hazard.s - hazard.halfLength > highS
    ) {
      continue;
    }
    const share = clearsHazard(rider, hazard)
      ? -1
      : entryShare(hazard, fromS, fromX, rider);
    if (share < 0) {
      continue;
    }
    let slot = touchedShare.length;
    while (slot > 0 && (touchedShare[slot - 1] ?? 0) > share) {
      touchedShare[slot] = touchedShare[slot - 1] ?? 0;
      touchedIndex[slot] = touchedIndex[slot - 1] ?? 0;
      slot -= 1;
    }
    touchedShare[slot] = share;
    touchedIndex[slot] = index;
  }
};

const meet = (
  state: RaceState,
  track: Track,
  rider: RiderState,
  hazardIndex: number,
  hazard: Hazard,
  throwFor: ThrowForHazard
): void => {
  if (hazard.kind === "oil") {
    slipOnOil(state, rider, hazard);
  } else if (hazard.kind === "rock") {
    hitRock(state, track, rider, hazardIndex, hazard);
  } else {
    dropIntoPothole(state, rider, hazard, throwFor);
  }
};

export const meetHazards = (
  state: RaceState,
  track: Track,
  rider: RiderState,
  fromS: number,
  fromX: number,
  throwFor: ThrowForHazard
): void => {
  const contacts = rider.hazardContacts;
  if (rider.mode !== "riding") {
    contacts.length = 0;
    return;
  }
  gatherTouched(state, rider, fromS, fromX);
  let resolved = 0;
  for (const index of touchedIndex) {
    const hazard = state.hazards[index];
    if (!hazard || rider.mode !== "riding" || rider.airborne) {
      break;
    }
    resolved += 1;
    if (hazard.kind === "oil") {
      rider.slip = OIL_SLIP;
      rider.slipFrom = index;
    }
    if (!contacts.includes(index)) {
      meet(state, track, rider, index, hazard, throwFor);
    }
  }
  contacts.length = 0;
  for (let slot = 0; slot < resolved; slot += 1) {
    contacts.push(touchedIndex[slot] ?? -1);
  }
  if (rider.speed <= NEAR_MISS_SPEED || rider.s <= fromS) {
    return;
  }
  const { hazards } = state;
  for (let index = 0; index < hazards.length; index += 1) {
    const hazard = hazards[index];
    if (
      hazard &&
      fromS < hazard.s &&
      rider.s >= hazard.s &&
      !contacts.includes(index)
    ) {
      passesClose(state, rider, fromS, hazard);
    }
  }
};
