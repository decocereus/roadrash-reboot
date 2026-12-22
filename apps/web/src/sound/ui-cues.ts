export const uiCues = [
  "move",
  "press",
  "back",
  "tab",
  "refused",
  "buy",
  "welcome",
  "menuOpen",
  "menuClose",
] as const;

export type UiCue = (typeof uiCues)[number];

export const uiCueOf = (text: string | undefined): UiCue | null =>
  uiCues.find((cue) => cue === text) ?? null;
