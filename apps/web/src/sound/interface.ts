import type { NavigationEvent } from "../navigation.ts";
import { sound } from "./sound.ts";
import { uiCueOf } from "./ui-cues.ts";
import type { UiCue } from "./ui-cues.ts";

const ONE_SOUND_MS = 80;
const MOVE_GAP_MS = 40;
const INTERACTIVE =
  "button, a[href], select, input, [role='button'], [role='tab'], [role='radio'], [role='switch'], [role='option']";

const navigationCues = {
  careerBegun: "welcome",
  doorOpened: null,
  entered: null,
  joined: null,
  left: "back",
  movedOn: null,
  nextRace: null,
  paused: "menuOpen",
  picked: null,
  raceBegun: null,
  raceOver: null,
  raceRefused: "refused",
  raceSettled: null,
  resumed: "menuClose",
  ridePicked: null,
  roomMoved: null,
  signalLost: null,
  tabbed: "tab",
  walkedUp: "tab",
  welcomed: "welcome",
} as const satisfies Record<NavigationEvent["kind"], UiCue | null>;

let lastCueAt = Number.NEGATIVE_INFINITY;
let lastMoveAt = Number.NEGATIVE_INFINITY;
let hovered: Element | null = null;

export const cue = (heard: UiCue): void => {
  const now = performance.now();
  if (now - lastCueAt < ONE_SOUND_MS) {
    return;
  }
  lastCueAt = now;
  sound().play(heard);
};

export const cueNavigation = (event: NavigationEvent): void => {
  const heard = navigationCues[event.kind];
  if (heard !== null) {
    cue(heard);
  }
};

const interactiveOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest(INTERACTIVE) : null;

const disabled = (element: Element): boolean =>
  element.matches(":disabled, [aria-disabled='true']");

const moveTo = (element: Element | null): void => {
  if (element === hovered) {
    return;
  }
  hovered = element;
  const now = performance.now();
  if (element === null || disabled(element) || now - lastMoveAt < MOVE_GAP_MS) {
    return;
  }
  lastMoveAt = now;
  sound().play("move");
};

const hovering = (event: PointerEvent): void => {
  if (event.pointerType === "mouse") {
    moveTo(interactiveOf(event.target));
  }
};

const focusing = (event: FocusEvent): void => {
  const element = interactiveOf(event.target);
  if (element?.matches(":focus-visible") === true) {
    moveTo(element);
  }
};

const pressing = (event: PointerEvent): void => {
  const element = interactiveOf(event.target);
  if (element !== null && disabled(element)) {
    cue("refused");
  }
};

const submits = (element: Element): boolean =>
  element instanceof HTMLButtonElement &&
  element.type === "submit" &&
  element.form !== null;

const clicking = (event: MouseEvent): void => {
  const element = interactiveOf(event.target);
  if (element === null || disabled(element) || submits(element)) {
    return;
  }
  const named = element.closest<HTMLElement>("[data-cue]")?.dataset.cue;
  cue(uiCueOf(named) ?? "press");
};

const submitting = (): void => {
  cue("press");
};

const refusing = (): void => {
  cue("refused");
};

export const bindInterfaceSounds = (root: Document): (() => void) => {
  const bound = new AbortController();
  const { signal } = bound;
  root.addEventListener("pointerover", hovering, { signal });
  root.addEventListener("focusin", focusing, { signal });
  root.addEventListener("pointerdown", pressing, { signal });
  root.addEventListener("click", clicking, { signal });
  root.addEventListener("submit", submitting, { signal });
  root.addEventListener("invalid", refusing, { capture: true, signal });
  return () => {
    bound.abort();
  };
};
