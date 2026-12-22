import type { RaceView, RiderView } from "@racer/sim/race-view";
import { riderOf } from "@racer/sim/state";
import type { RiderId } from "@racer/sim/state";

export const PASSING_VOICES = 4;
const RANGE = 70;
export const NOBODY = -1;
const SOUND_SPEED = 343;
const DOPPLER = 2.5;
const MOST_DOPPLER = 0.35;
const CAR_GAIN = 0.05;
const WIDEST_PAN = 0.85;
const NEAR_SIDE = 6;
const LONG_CAR = 3;
const HELD_SHARE = 0.8;

export interface Passing {
  key: number;
  hertz: number;
  cutoff: number;
  gain: number;
  pan: number;
}

export const passingVoices = (): readonly Passing[] =>
  Array.from({ length: PASSING_VOICES }, () => ({
    cutoff: 0,
    gain: 0,
    hertz: 0,
    key: NOBODY,
    pan: 0,
  }));

const chosenKeys = new Int32Array(PASSING_VOICES);
const chosenAway = new Float64Array(PASSING_VOICES);
const chosenTaken = new Uint8Array(PASSING_VOICES);
const heldKeys = new Int32Array(PASSING_VOICES);
let chosen = 0;

const held = (key: number): boolean => {
  for (const each of heldKeys) {
    if (each === key) {
      return true;
    }
  }
  return false;
};

const consider = (key: number, metres: number): void => {
  if (metres > RANGE) {
    return;
  }
  const away = held(key) ? metres * HELD_SHARE : metres;
  let at = chosen;
  if (chosen === PASSING_VOICES) {
    if (away >= (chosenAway[PASSING_VOICES - 1] ?? 0)) {
      return;
    }
    at = PASSING_VOICES - 1;
  } else {
    chosen += 1;
  }
  while (at > 0 && (chosenAway[at - 1] ?? 0) > away) {
    chosenKeys[at] = chosenKeys[at - 1] ?? NOBODY;
    chosenAway[at] = chosenAway[at - 1] ?? 0;
    at -= 1;
  }
  chosenKeys[at] = key;
  chosenAway[at] = away;
};

const chosenIndexOf = (key: number): number => {
  for (let index = 0; index < chosen; index += 1) {
    if (chosenKeys[index] === key) {
      return index;
    }
  }
  return NOBODY;
};

const tune = (voice: Passing, view: RaceView, listener: RiderView): void => {
  const car = view.cars[voice.key];
  if (!car) {
    voice.gain = 0;
    return;
  }
  const speed = Math.abs(car.speed);
  const ds = car.s - listener.s;
  const dx = car.x - listener.x;
  const fade = Math.max(0, 1 - Math.hypot(ds, dx) / RANGE);
  const closing = -Math.sign(ds) * (car.speed - listener.speed);
  const shift = Math.max(
    -MOST_DOPPLER,
    Math.min(MOST_DOPPLER, (closing / SOUND_SPEED) * DOPPLER)
  );
  voice.hertz =
    ((car.halfLength > LONG_CAR ? 30 : 42) + speed * 0.9) * (1 + shift);
  voice.cutoff = 260 + speed * 10;
  voice.gain = CAR_GAIN * fade * fade;
  voice.pan =
    Math.max(-1, Math.min(1, dx / (Math.abs(ds) + NEAR_SIDE))) * WIDEST_PAN;
};

export const hearPassing = (
  view: RaceView,
  me: RiderId,
  voices: readonly Passing[]
): void => {
  chosen = 0;
  for (let index = 0; index < PASSING_VOICES; index += 1) {
    heldKeys[index] = voices[index]?.key ?? NOBODY;
  }
  const listener = riderOf(view.riders, me);
  if (listener) {
    for (let index = 0; index < view.cars.length; index += 1) {
      const car = view.cars[index];
      if (car) {
        consider(index, Math.hypot(car.s - listener.s, car.x - listener.x));
      }
    }
  }
  chosenTaken.fill(0);
  for (const voice of voices) {
    const index = chosenIndexOf(voice.key);
    if (index === NOBODY) {
      voice.key = NOBODY;
    } else {
      chosenTaken[index] = 1;
    }
  }
  for (const voice of voices) {
    if (voice.key === NOBODY) {
      for (let index = 0; index < chosen; index += 1) {
        if (chosenTaken[index] === 0) {
          chosenTaken[index] = 1;
          voice.key = chosenKeys[index] ?? NOBODY;
          break;
        }
      }
    }
    if (voice.key === NOBODY || !listener) {
      voice.gain = 0;
    } else {
      tune(voice, view, listener);
    }
  }
};
