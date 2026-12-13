import type { RiderView } from "@racer/sim/race-view";

import { motorControls } from "./motor-controls.ts";

const noTransfers: Transferable[] = [];
const SIREN_LOW = 660;
const SIREN_HIGH = 880;
const SIREN_STEP = 0.28;
const RUSH_SPEED = 75;
const PITCH_STEP = 0.005;
const GAIN_STEP = 0.002;

type Glide = (target: number, now: number) => void;

const glide = (
  param: AudioParam,
  seconds: number,
  heard: (from: number, to: number) => boolean
): Glide => {
  let last = Number.NaN;
  return (target, now) => {
    if (!Number.isNaN(last) && !heard(last, target)) {
      return;
    }
    last = target;
    param.setTargetAtTime(target, now, seconds);
  };
};

const pitchMoved = (from: number, to: number): boolean =>
  Math.abs(to - from) > Math.abs(from) * PITCH_STEP;

const gainMoved = (from: number, to: number): boolean =>
  Math.abs(to - from) > GAIN_STEP;

interface Glides {
  readonly tyreGain: Glide;
  readonly tyreTone: Glide;
  readonly windGain: Glide;
  readonly windTone: Glide;
}

export interface Sound {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  drive: (
    me: RiderView | null,
    riders: readonly RiderView[],
    open: boolean
  ) => void;
  thump: (strength: number) => void;
  crash: () => void;
  swing: () => void;
  hit: () => void;
  weaponHit: () => void;
  siren: () => void;
  whoosh: () => void;
  dispose: () => void;
}

export const createSound = (): Sound => {
  let context: AudioContext | undefined;
  let master: GainNode | undefined;
  let motors: AudioWorkletNode | undefined;
  let backup: OscillatorNode | undefined;
  let backupGain: GainNode | undefined;
  const controls = motorControls();
  let noise: AudioBuffer | undefined;
  let glides: Glides | undefined;
  let muted = false;

  const burst = (
    hertz: number,
    seconds: number,
    volume: number,
    sweepTo: number
  ) => {
    if (!context || !master || !noise) {
      return;
    }
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(hertz, context.currentTime);
    filter.frequency.exponentialRampToValueAtTime(
      sweepTo,
      context.currentTime + seconds
    );
    const gain = context.createGain();
    gain.gain.setValueAtTime(Math.max(0.001, volume), context.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      context.currentTime + Math.max(0.001, seconds)
    );
    source.connect(filter).connect(gain).connect(master);
    source.start();
    source.stop(context.currentTime + Math.max(0.001, seconds));
  };

  const settleQuietly = async (task: Promise<void>): Promise<void> => {
    try {
      await task;
    } catch {
      context = undefined;
    }
  };

  const shutDown = () => {
    if (context) {
      void settleQuietly(context.close());
    }
    context = undefined;
    master = undefined;
    noise = undefined;
    motors?.port.close();
    motors?.disconnect();
    motors = undefined;
    backup = undefined;
    backupGain = undefined;
    glides = undefined;
  };

  const startMotors = async (audio: AudioContext, output: GainNode) => {
    try {
      const { default: url } = await import("./motor-worklet.ts?worker&url");
      await audio.audioWorklet.addModule(url);
      if (audio === context) {
        motors = new AudioWorkletNode(audio, "motors", {
          numberOfInputs: 0,
          outputChannelCount: [2],
        });
        motors.connect(output);
      }
    } catch {
      if (audio !== context) {
        return;
      }
      backup = audio.createOscillator();
      backup.type = "triangle";
      backupGain = audio.createGain();
      backupGain.gain.value = 0;
      backup.connect(backupGain).connect(output);
      backup.start();
    }
  };

  const build = () => {
    const audio = new AudioContext();
    context = audio;
    master = audio.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(audio.destination);

    noise = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.random() * 2 - 1;
    }

    void startMotors(audio, master);

    const tyreTone = audio.createBiquadFilter();
    tyreTone.type = "bandpass";
    tyreTone.Q.value = 14;
    const tyreGain = audio.createGain();
    tyreGain.gain.value = 0;
    const wind = audio.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    const windTone = audio.createBiquadFilter();
    windTone.type = "bandpass";
    windTone.Q.value = 0.5;
    const windGain = audio.createGain();
    windGain.gain.value = 0;
    wind.connect(windTone).connect(windGain).connect(master);
    wind.connect(tyreTone).connect(tyreGain).connect(master);
    wind.start();
    glides = {
      tyreGain: glide(tyreGain.gain, 0.035, gainMoved),
      tyreTone: glide(tyreTone.frequency, 0.025, pitchMoved),
      windGain: glide(windGain.gain, 0.15, gainMoved),
      windTone: glide(windTone.frequency, 0.15, pitchMoved),
    };
  };

  return {
    crash() {
      burst(900, 0.7, 0.9, 90);
      burst(180, 0.45, 0.8, 50);
    },
    dispose() {
      shutDown();
    },
    drive(me, riders, open) {
      if (!context || !glides) {
        return;
      }
      motors?.port.postMessage(controls(me, riders, open), noTransfers);
      const now = context.currentTime;
      if (backup && backupGain) {
        backup.frequency.setTargetAtTime(52 + (me?.revs ?? 0) * 248, now, 0.03);
        backupGain.gain.setTargetAtTime(me ? 0.12 : 0, now, 0.05);
      }
      const rush = Math.min(1, (me?.speed ?? 0) / RUSH_SPEED);
      const slip = me && !me.airborne && !me.offRoad ? me.slip : 0;
      glides.tyreGain(slip * Math.min(1, rush * 4) * 1.1, now);
      glides.tyreTone(880 + rush * 510 + slip * 240, now);
      glides.windGain(
        rush * rush * 0.15 + (me?.offRoad === true ? 0.12 : 0),
        now
      );
      glides.windTone(me?.offRoad === true ? 240 : 500 + rush * 1100, now);
    },
    hit() {
      burst(260, 0.16, 0.7, 70);
      burst(1200, 0.08, 0.3, 300);
    },
    setMuted(next) {
      muted = next;
      master?.gain.setTargetAtTime(
        muted ? 0 : 0.8,
        context?.currentTime ?? 0,
        0.02
      );
    },
    siren() {
      if (!context || !master) {
        return;
      }
      const now = context.currentTime;
      const tone = context.createOscillator();
      tone.type = "square";
      for (let step = 0; step < 4; step += 1) {
        tone.frequency.setValueAtTime(
          step % 2 === 0 ? SIREN_LOW : SIREN_HIGH,
          now + step * SIREN_STEP
        );
      }
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 2200;
      const gain = context.createGain();
      const end = now + SIREN_STEP * 4;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.09, now + 0.05);
      gain.gain.setValueAtTime(0.09, end - 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      tone.connect(filter).connect(gain).connect(master);
      tone.start(now);
      tone.stop(end);
    },
    swing() {
      burst(1800, 0.12, 0.3, 500);
    },
    thump(strength) {
      burst(140, 0.22, Math.min(0.9, 0.25 + strength * 0.5), 60);
    },
    unlock() {
      if (context) {
        if (context.state === "suspended") {
          void settleQuietly(context.resume());
        }
        return;
      }
      try {
        build();
      } catch {
        shutDown();
      }
    },
    weaponHit() {
      burst(120, 0.34, 0.95, 40);
      burst(520, 0.14, 0.55, 140);
      burst(2600, 0.06, 0.25, 900);
    },
    whoosh() {
      burst(1400, 0.35, 0.5, 260);
    },
  };
};
