import type { BikeId } from "@racer/sim/bikes";

import { cues } from "../src/sound/cues.ts";
import type { Cue } from "../src/sound/cues.ts";
import { createMotorMix } from "../src/sound/motor.ts";
import type { MotorInput } from "../src/sound/motor.ts";
import { recipes } from "../src/sound/recipes.ts";
import { cueJob, seeded, whiteNoise } from "../src/sound/render.ts";
import { scenes } from "./sound-scenes.ts";

const SAMPLE_RATE = 48_000;
const STEADY_SECONDS = 1.2;
const SWEEP_SECONDS = 4;
const BLOCK = 128;
const BYTES_PER_CHUNK = 0x80_00;

export interface Clip {
  readonly name: string;
  readonly group: "cue" | "engine" | "scene";
  readonly sampleRate: number;
  readonly samples: string;
  readonly problems: readonly string[];
}

const encoded = (samples: Float32Array): string => {
  const bytes = new Uint8Array(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength
  );
  let text = "";
  for (let start = 0; start < bytes.length; start += BYTES_PER_CHUNK) {
    text += String.fromCodePoint(
      ...bytes.subarray(start, start + BYTES_PER_CHUNK)
    );
  }
  return btoa(text);
};

const steady = [
  { label: "idle", revs: 0, throttle: 0 },
  { label: "mid", revs: 0.5, throttle: 0.6 },
  { label: "redline", revs: 1, throttle: 1 },
] as const;

const sweepAt = (seconds: number): number => {
  const half = SWEEP_SECONDS / 2;
  return seconds < half ? seconds / half : (SWEEP_SECONDS - seconds) / half;
};

const clipOf = (
  group: Clip["group"],
  name: string,
  samples: Float32Array
): Clip => ({
  group,
  name,
  problems: [],
  sampleRate: SAMPLE_RATE,
  samples: encoded(samples),
});

const offline = (seconds: number): OfflineAudioContext =>
  new OfflineAudioContext({
    length: Math.ceil(seconds * SAMPLE_RATE),
    numberOfChannels: 1,
    sampleRate: SAMPLE_RATE,
  });

const engines = [
  ["twin", "halden-wren-400"],
  ["four", "ostra-sesta-600"],
  ["big", "brack-anvil-1100"],
] as const satisfies readonly (readonly [string, BikeId])[];

const engineSamples = (
  bike: BikeId,
  seconds: number,
  ride: (voice: MotorInput, at: number) => void
): Float32Array => {
  const voice = (level: number): MotorInput => ({
    bike,
    gear: 3,
    level,
    pan: 0,
    revs: 0,
    throttle: 0,
  });
  const mix = { left: voice(0), player: voice(1), right: voice(0) };
  const render = createMotorMix(SAMPLE_RATE);
  const left = new Float32Array(Math.ceil(seconds * SAMPLE_RATE));
  const right = new Float32Array(left.length);
  for (let start = 0; start < left.length; start += BLOCK) {
    ride(mix.player, start / SAMPLE_RATE);
    render(
      mix,
      left.subarray(start, start + BLOCK),
      right.subarray(start, start + BLOCK)
    );
  }
  return left;
};

const engineClips = (): Clip[] =>
  engines.flatMap(([name, bike]) => [
    ...steady.map(({ label, revs, throttle }) =>
      clipOf(
        "engine",
        `${name}-${label}`,
        engineSamples(bike, STEADY_SECONDS, (voice) => {
          voice.revs = revs;
          voice.throttle = throttle;
        })
      )
    ),
    clipOf(
      "engine",
      `${name}-sweep`,
      engineSamples(bike, SWEEP_SECONDS, (voice, at) => {
        voice.revs = sweepAt(at);
        voice.throttle = voice.revs > 0.05 ? 1 : 0;
      })
    ),
  ]);

const cueClip = async (
  cue: Cue,
  index: number,
  noise: AudioBuffer
): Promise<Clip> => {
  const job = cueJob(recipes[cue], SAMPLE_RATE, noise, index + 1);
  for (const step of job.steps) {
    step();
  }
  const rendered = await job.context.startRendering();
  return clipOf("cue", cue, rendered.getChannelData(0));
};

const sceneClips = async (): Promise<Clip[]> => {
  const staged = await scenes();
  return staged.map(({ left, name, problems, right }) => {
    const mixed = left.map(
      (sample, index) => (sample + (right[index] ?? 0)) / 2
    );
    return { ...clipOf("scene", name, mixed), problems };
  });
};

export const renderClips = async (): Promise<string> => {
  const noise = whiteNoise(offline(1), seeded(7));
  const clips = await Promise.all(
    cues.map(async (cue, index) => await cueClip(cue, index, noise))
  );
  return JSON.stringify([...clips, ...engineClips(), ...(await sceneClips())]);
};
