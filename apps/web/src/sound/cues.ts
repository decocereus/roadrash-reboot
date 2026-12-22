import { uiCues } from "./ui-cues.ts";

export const cues = [
  ...uiCues,
  "swing",
  "hit",
  "clubHit",
  "chainHit",
  "crowbarHit",
  "batonHit",
  "cueHit",
  "signHit",
  "thump",
  "whoosh",
  "crash",
  "siren",
  "walkStep",
  "runStep",
  "greet",
  "shove",
  "sit",
  "pose",
  "door",
  "count",
  "go",
  "land",
  "gained",
  "lost",
  "finish",
] as const;

export type Cue = (typeof cues)[number];
