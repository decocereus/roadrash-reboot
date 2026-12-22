import type { RaceView, RiderView } from "@racer/sim/race-view";
import type { RiderId } from "@racer/sim/state";

import { gainGlide, pitchGlide } from "./glide.ts";
import type { Glide, Param } from "./glide.ts";
import { motorControls } from "./motor-controls.ts";
import type { MotorMix } from "./motor.ts";
import { hearPassing, NOBODY, passingVoices } from "./passing.ts";
import type { Passing } from "./passing.ts";

const RUSH_SPEED = 75;
const HANDOFF_SECONDS = 0.06;

export interface BandParams {
  readonly gain: Param;
  readonly tone: Param;
}

export interface Band {
  readonly gain: Glide;
  readonly tone: Glide;
}

export const bandControl = (params: BandParams, seconds: number): Band => ({
  gain: gainGlide(params.gain, seconds),
  tone: pitchGlide(params.tone, seconds),
});

export interface PassingParams {
  readonly gate: Param;
  readonly level: Param;
  readonly high: Param;
  readonly low: Param;
  readonly tone: Param;
  readonly pan: Param;
}

export interface PassingOut {
  readonly gate: Param;
  readonly high: Glide;
  readonly low: Glide;
  readonly tone: Glide;
  readonly level: Glide;
  readonly pan: Glide;
  key: number;
  openAt: number;
}

export const passingOut = (params: PassingParams): PassingOut => ({
  gate: params.gate,
  high: pitchGlide(params.high, 0.06),
  key: NOBODY,
  level: gainGlide(params.level, 0.08),
  low: pitchGlide(params.low, 0.06),
  openAt: 0,
  pan: gainGlide(params.pan, 0.05),
  tone: pitchGlide(params.tone, 0.08),
});

export interface RaceMix {
  readonly controls: ReturnType<typeof motorControls>;
  motors: ((mix: MotorMix) => void) | null;
  tyres: Band | null;
  wind: Band | null;
  readonly outs: PassingOut[];
  readonly passing: readonly Passing[];
}

export const createRaceMix = (): RaceMix => ({
  controls: motorControls(),
  motors: null,
  outs: [],
  passing: passingVoices(),
  tyres: null,
  wind: null,
});

export const rideMix = (
  mix: RaceMix,
  me: RiderView | null,
  riders: readonly RiderView[],
  open: boolean,
  now: number
): void => {
  const { controls, motors, tyres, wind } = mix;
  motors?.(controls(me, riders, open));
  const rush = Math.min(1, (me?.speed ?? 0) / RUSH_SPEED);
  const offRoad = me?.offRoad === true;
  const slip = me && !me.airborne && !offRoad ? me.slip : 0;
  tyres?.gain.to(slip * Math.min(1, rush * 4) * 1.1, now);
  tyres?.tone.to(880 + rush * 510 + slip * 240, now);
  wind?.gain.to(rush * rush * 0.15 + (offRoad ? 0.12 : 0), now);
  wind?.tone.to(offRoad ? 240 : 500 + rush * 1100, now);
};

const handOff = (voice: Passing, out: PassingOut, now: number): void => {
  const quiet = now + HANDOFF_SECONDS;
  out.gate.cancelScheduledValues(now);
  out.gate.setValueAtTime(1, now);
  out.gate.linearRampToValueAtTime(0, quiet);
  out.high.set(voice.hertz, quiet);
  out.low.set(voice.hertz / 2, quiet);
  out.tone.set(voice.cutoff, quiet);
  out.level.set(voice.gain, quiet);
  out.pan.set(voice.pan, quiet);
  out.gate.linearRampToValueAtTime(1, quiet + HANDOFF_SECONDS);
  out.key = voice.key;
  out.openAt = quiet + HANDOFF_SECONDS;
};

const tunePassing = (voice: Passing, out: PassingOut, now: number): void => {
  if (now < out.openAt) {
    return;
  }
  if (voice.key === NOBODY) {
    out.level.to(0, now);
    return;
  }
  if (voice.key !== out.key) {
    handOff(voice, out, now);
    return;
  }
  out.high.to(voice.hertz, now);
  out.low.to(voice.hertz / 2, now);
  out.tone.to(voice.cutoff, now);
  out.level.to(voice.gain, now);
  out.pan.to(voice.pan, now);
};

export const hearMix = (
  mix: RaceMix,
  view: RaceView,
  me: RiderId,
  now: number
): void => {
  const { outs, passing } = mix;
  if (outs.length === 0) {
    return;
  }
  hearPassing(view, me, passing);
  for (let index = 0; index < passing.length; index += 1) {
    const voice = passing[index];
    const out = outs[index];
    if (voice && out) {
      tunePassing(voice, out, now);
    }
  }
};

export const hushMix = (mix: RaceMix, now: number): void => {
  rideMix(mix, null, [], false, now);
  for (const out of mix.outs) {
    out.openAt = 0;
    out.level.to(0, now);
  }
};
