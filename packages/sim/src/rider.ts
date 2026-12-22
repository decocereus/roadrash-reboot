import { vergeHalfWidthAt } from "@racer/track/districts";
import type { Track } from "@racer/track/track";

import { comesDownOnCarrier, solidBoxOf, stepCarrierRamp } from "./carrier.ts";
import { onRoad } from "./cross-traffic.ts";
import { hitCar, hitCrossCar, hitProps } from "./rider-collisions.ts";
import { throwRider } from "./rider-crash.ts";
import { ride } from "./rider-drive.ts";
import { fly } from "./rider-flight.ts";
import { stepOffBike } from "./rider-recovery.ts";
import { hitStalls } from "./stalls.ts";
import { clamp } from "./state.ts";
import type { RaceState, RiderInput, RiderState, TrafficCar } from "./state.ts";

const FINISH_BRAKE = 0.35;
const CAR_BIN_METRES = 64;
const HIT_REACH_MARGIN = 8;

const coasting: RiderInput = {
  brake: FINISH_BRAKE,
  kick: false,
  punch: false,
  remount: false,
  steer: 0,
  throttle: 0,
};

const pastTheLine: RiderInput = {
  brake: 0,
  kick: false,
  punch: false,
  remount: true,
  steer: 0,
  throttle: 0,
};

let carBinHead = new Int32Array(256);
let carBinTail = new Int32Array(256);
let carNext = new Int32Array(512);
let hitCandidates = new Int32Array(64);
let carGridActive = false;
let carGridStart = 0;
let carGridBins = 0;
let carGridSpan = 1;

export const indexCars = (
  cars: readonly TrafficCar[],
  startS: number,
  endS: number
): void => {
  const count = cars.length;
  if (count === 0) {
    carGridActive = true;
    carGridBins = 0;
    return;
  }
  const bins = Math.max(1, Math.floor((endS - startS) / CAR_BIN_METRES) + 1);
  if (bins > carBinHead.length) {
    carBinHead = new Int32Array(bins);
    carBinTail = new Int32Array(bins);
  }
  if (count > carNext.length) {
    carNext = new Int32Array(count);
  }
  if (count > hitCandidates.length) {
    hitCandidates = new Int32Array(count);
  }
  carBinHead.fill(-1, 0, bins);
  let maxReach = 0;
  for (let index = 0; index < count; index += 1) {
    const car = cars[index];
    if (!car) {
      continue;
    }
    const { s } = car;
    if (s < startS || s > endS || !Number.isFinite(s)) {
      carGridActive = false;
      return;
    }
    const reach = car.halfLength + HIT_REACH_MARGIN;
    if (reach > maxReach) {
      maxReach = reach;
    }
    const bin = Math.min(
      bins - 1,
      Math.max(0, Math.floor((s - startS) / CAR_BIN_METRES))
    );
    carNext[index] = -1;
    const tail = carBinTail[bin] ?? -1;
    if ((carBinHead[bin] ?? -1) < 0) {
      carBinHead[bin] = index;
    } else {
      carNext[tail] = index;
    }
    carBinTail[bin] = index;
  }
  carGridStart = startS;
  carGridBins = bins;
  carGridSpan = Math.max(1, Math.ceil(maxReach / CAR_BIN_METRES));
  carGridActive = true;
};

export const clearCarIndex = (): void => {
  carGridActive = false;
};

const hitCarByIndex = (
  state: RaceState,
  rider: RiderState,
  car: TrafficCar
): boolean =>
  comesDownOnCarrier(state, rider, car) ||
  hitCar(state, rider, solidBoxOf(car));

const sortHitCandidates = (count: number): void => {
  for (let i = 1; i < count; i += 1) {
    const value = hitCandidates[i] ?? 0;
    let slot = i;
    while (slot > 0 && (hitCandidates[slot - 1] ?? 0) > value) {
      hitCandidates[slot] = hitCandidates[slot - 1] ?? 0;
      slot -= 1;
    }
    hitCandidates[slot] = value;
  }
};

const hitIndexedCars = (state: RaceState, rider: RiderState): boolean => {
  if (carGridBins === 0) {
    return false;
  }
  const { cars } = state;
  const riderS = rider.s;
  const center = Math.floor((riderS - carGridStart) / CAR_BIN_METRES);
  const low = Math.max(0, center - carGridSpan);
  const high = Math.min(carGridBins - 1, center + carGridSpan);
  if (low > high) {
    return false;
  }
  let found = 0;
  for (let bin = low; bin <= high; bin += 1) {
    let index = carBinHead[bin] ?? -1;
    while (index >= 0) {
      const car = cars[index];
      if (car && Math.abs(car.s - riderS) < car.halfLength + HIT_REACH_MARGIN) {
        hitCandidates[found] = index;
        found += 1;
      }
      index = carNext[index] ?? -1;
    }
  }
  if (found === 0) {
    return false;
  }
  if (found === 1) {
    const car = cars[hitCandidates[0] ?? -1];
    return car !== undefined && hitCarByIndex(state, rider, car);
  }
  sortHitCandidates(found);
  for (let i = 0; i < found; i += 1) {
    const car = cars[hitCandidates[i] ?? -1];
    if (car && hitCarByIndex(state, rider, car)) {
      return true;
    }
  }
  return false;
};

const hitTraffic = (state: RaceState, rider: RiderState): boolean => {
  if (carGridActive) {
    if (hitIndexedCars(state, rider)) {
      return true;
    }
  } else {
    const riderS = rider.s;
    for (const car of state.cars) {
      if (
        Math.abs(car.s - riderS) < car.halfLength + HIT_REACH_MARGIN &&
        hitCarByIndex(state, rider, car)
      ) {
        return true;
      }
    }
  }
  if (state.crossCars.length > 0) {
    const riderS = rider.s;
    for (const car of state.crossCars) {
      if (
        onRoad(car) &&
        Math.abs(car.s - riderS) < 12 &&
        hitCrossCar(state, rider, car)
      ) {
        return true;
      }
    }
  }
  return false;
};

export const stepRider = (
  state: RaceState,
  track: Track,
  rider: RiderState,
  input: RiderInput
): void => {
  if (rider.mode !== "riding") {
    stepOffBike(
      state,
      track,
      rider,
      rider.finishTick < 0 ? input : pastTheLine
    );
    return;
  }

  rider.modeTicks += 1;
  const fromS = rider.s;
  const fromX = rider.x;
  if (rider.airborne && rider.onCarrier < 0) {
    fly(state, track, rider);
  } else {
    ride(state, track, rider, rider.finishTick < 0 ? input : coasting);
  }
  if (rider.mode === "riding") {
    stepCarrierRamp(state, track, rider, fromS, fromX);
  }

  let thrown = rider.mode !== "riding";
  const vergeHalfWidth = vergeHalfWidthAt(track, rider.s);
  if (!thrown && Math.abs(rider.x) > vergeHalfWidth) {
    rider.x = clamp(rider.x, -vergeHalfWidth, vergeHalfWidth);
    throwRider(state, rider, "offTrack", 0.3, 0.5);
    thrown = true;
  }
  if (!thrown) {
    thrown = hitProps(state, track, rider) || hitStalls(state, track, rider);
  }
  thrown ||= hitTraffic(state, rider);
  if (thrown) {
    return;
  }

  if (rider.stamina <= 0) {
    throwRider(state, rider, "combat", 0.6, 0.65);
    return;
  }
  rider.bodyS = rider.s;
  rider.bodyX = rider.x;
  rider.bodyAir = rider.air;
  if (
    rider.finishTick < 0 &&
    rider.s >= track.length &&
    rider.profile.role === "racer"
  ) {
    rider.finishTick = state.tick;
    state.events.push({ kind: "finish", rider: rider.id, tick: state.tick });
  }
};
