import { riderBlocks } from "@racer/content/palette";

import { graphicsCard } from "../diagnostics/player-events.ts";
import { presetFor, presets } from "./presets.ts";

const MIN_BLOOM_SCALE = 1;

interface Pins {
  readonly ratio: number | null;
  readonly riders: number;
  readonly samples: number;
  readonly bloom: number;
  readonly maxPixels: number | null;
  readonly shadow: number;
  readonly time: number | null;
}

export const pinsFrom = (search: string): Pins => {
  const flags = new URLSearchParams(search);
  const number = (name: string): number | null => {
    const value = flags.get(name);
    return value === null ? null : Number(value);
  };
  const preset = flags.has("lean") ? presets.lean : presetFor(graphicsCard());
  const named = flags.get("time");
  const fixed = named === "night" ? 1 : number("time");
  return {
    bloom: number("bloom") ?? Math.max(preset.bloomScale, MIN_BLOOM_SCALE),
    maxPixels: preset.maxPixels,
    ratio: number("ratio"),
    riders: number("riders") ?? riderBlocks.length,
    samples: number("samples") ?? preset.samples,
    shadow: number("shadow") ?? preset.shadowMap,
    time: named === "dusk" ? 0 : fixed,
  };
};
