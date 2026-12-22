import { roadLifeSetup } from "@racer/career/bench";
import { emptyFrame } from "@racer/sim/race";
import { createRaceRun } from "@racer/sim/race-run";
import { PLAYER_RIDER, riderOf } from "@racer/sim/state";
import { describe, expect, it } from "vitest";

import { passingField, placeCar } from "../../test/passing-field.ts";
import { hearPassing, PASSING_VOICES, passingVoices } from "./passing.ts";
import type { Passing } from "./passing.ts";

const BUSY_TICK = 900;
const NOBODY = -1;

const busyRoad = () => {
  const setup = roadLifeSetup();
  const run = createRaceRun({
    ...setup,
    player: { ...setup.player, controller: "pilot" },
  });
  while (run.view.tick < BUSY_TICK) {
    run.step(emptyFrame);
  }
  return run.view;
};

const heard = (voices: readonly Passing[]): Passing[] =>
  voices.filter((voice) => voice.key !== NOBODY);

const keysOf = (voices: readonly Passing[]): number[] =>
  voices.map((voice) => voice.key).toSorted((left, right) => left - right);

describe(hearPassing, () => {
  it("carries the four nearest cars, each on one voice, and leaves riders to the engines", () => {
    const race = passingField();
    const voices = passingVoices();
    for (const rider of race.riders) {
      rider.s = 401;
    }
    hearPassing(race, PLAYER_RIDER, voices);
    expect(heard(voices)).toStrictEqual([]);
    for (let index = 0; index < PASSING_VOICES + 2; index += 1) {
      placeCar(race, index, 10 + index * 5);
    }
    hearPassing(race, PLAYER_RIDER, voices);
    expect(keysOf(voices)).toStrictEqual([0, 1, 2, 3]);
  });

  it("keeps a car on the voice it had until a newcomer is clearly nearer, so two at one distance never swap each frame", () => {
    const race = passingField();
    for (const [index, gap] of [1, 2, 3, 4, 6].entries()) {
      placeCar(race, index, gap);
    }
    const voices = passingVoices();
    hearPassing(race, PLAYER_RIDER, voices);
    const first = voices.map((voice) => voice.key);
    expect(keysOf(voices)).toStrictEqual([0, 1, 2, 3]);
    placeCar(race, 4, 3.9);
    hearPassing(race, PLAYER_RIDER, voices);
    expect(voices.map((voice) => voice.key)).toStrictEqual(first);
    placeCar(race, 4, 2.5);
    hearPassing(race, PLAYER_RIDER, voices);
    expect(keysOf(voices)).toStrictEqual([0, 1, 2, 4]);
  });

  it("raises a car's pitch as it closes and drops it as it leaves", () => {
    const race = passingField();
    const pitchAt = (gap: number) => {
      const voices = passingVoices();
      placeCar(race, 0, gap, -20);
      hearPassing(race, PLAYER_RIDER, voices);
      return heard(voices)[0]?.hertz ?? 0;
    };
    expect(pitchAt(20)).toBeGreaterThan(pitchAt(-20));
  });

  it("pans each voice to its side of the road on a busy street", () => {
    const view = busyRoad();
    const voices = passingVoices();
    hearPassing(view, PLAYER_RIDER, voices);
    const me = riderOf(view.riders, PLAYER_RIDER);
    const clear = heard(voices)
      .map((voice) => ({
        side: (view.cars[voice.key]?.x ?? 0) - (me?.x ?? 0),
        voice,
      }))
      .filter(({ side }) => Math.abs(side) > 1);
    expect(clear.length).toBeGreaterThan(0);
    expect(clear.map(({ voice }) => Math.sign(voice.pan))).toStrictEqual(
      clear.map(({ side }) => Math.sign(side))
    );
  });
});
