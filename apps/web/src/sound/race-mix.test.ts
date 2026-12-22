import { PLAYER_RIDER, riderOf } from "@racer/sim/state";
import { describe, expect, it } from "vitest";

import { passingField, placeCar } from "../../test/passing-field.ts";
import type { Param } from "./glide.ts";
import type { MotorMix } from "./motor.ts";
import { PASSING_VOICES } from "./passing.ts";
import {
  bandControl,
  createRaceMix,
  hearMix,
  hushMix,
  passingOut,
  rideMix,
} from "./race-mix.ts";
import type { PassingParams } from "./race-mix.ts";

type Call = readonly [string, number, number];

const recorded = (calls: Call[]): Param => {
  const param: Param = {
    cancelScheduledValues: (at) => {
      calls.push(["cancel", Number.NaN, at]);
      return param;
    },
    linearRampToValueAtTime: (value, at) => {
      calls.push(["ramp", value, at]);
      return param;
    },
    setTargetAtTime: (value, at) => {
      calls.push(["target", value, at]);
      return param;
    },
    setValueAtTime: (value, at) => {
      calls.push(["set", value, at]);
      return param;
    },
  };
  return param;
};

const outParams = () => {
  const gate: Call[] = [];
  const high: Call[] = [];
  const level: Call[] = [];
  const calls = { gate, high, level };
  const params: PassingParams = {
    gate: recorded(calls.gate),
    high: recorded(calls.high),
    level: recorded(calls.level),
    low: recorded([]),
    pan: recorded([]),
    tone: recorded([]),
  };
  return { calls, params };
};

describe(hearMix, () => {
  it("fades a passing voice out before it takes another vehicle's pitch, then fades it in", () => {
    const race = passingField();
    for (const [index, gap] of [1, 2, 3].entries()) {
      placeCar(race, index, gap);
    }
    placeCar(race, 3, 4, 5);
    placeCar(race, 4, 9, 50);
    const mix = createRaceMix();
    const outs = Array.from({ length: PASSING_VOICES }, outParams);
    for (const { params } of outs) {
      mix.outs.push(passingOut(params));
    }
    hearMix(mix, race, PLAYER_RIDER, 0);
    hearMix(mix, race, PLAYER_RIDER, 0.5);
    const handed = mix.outs.findIndex((out) => out.key === 3);
    const { calls } = outs[handed] ?? outParams();
    const before = calls.high.length;
    const gateBefore = calls.gate.length;
    const oldPitch = calls.high.at(-1)?.[1];
    placeCar(race, 4, 2, 50);
    hearMix(mix, race, PLAYER_RIDER, 1);
    const quiet = calls.gate
      .slice(gateBefore)
      .find(([kind, value]) => kind === "ramp" && value === 0);
    const retuned = calls.high.slice(before);
    expect({
      fadedAfterNow: (quiet?.[2] ?? 0) > 1,
      key: mix.outs[handed]?.key,
      retuned: retuned.length > 0,
    }).toStrictEqual({ fadedAfterNow: true, key: 4, retuned: true });
    expect(
      retuned.every(
        ([kind, , at]) => kind === "cancel" || at >= (quiet?.[2] ?? 1)
      )
    ).toBeTruthy();
    expect(retuned.at(-1)?.[1]).not.toBe(oldPitch);
    expect(calls.gate.at(-1)).toStrictEqual([
      "ramp",
      1,
      (quiet?.[2] ?? 0) + 0.06,
    ]);
  });
});

describe(hushMix, () => {
  it("switches off a car too faint for its level to have been worth a glide", () => {
    const race = passingField();
    placeCar(race, 0, 1);
    const mix = createRaceMix();
    const { calls, params } = outParams();
    mix.outs.push(passingOut(params));
    hearMix(mix, race, PLAYER_RIDER, 0);
    placeCar(race, 0, 64);
    hearMix(mix, race, PLAYER_RIDER, 1);
    const faint = mix.passing[0]?.gain ?? 0;
    hushMix(mix, 2);
    expect(faint).toBeGreaterThan(0);
    expect(faint).toBeLessThan(0.002);
    expect(calls.level.at(-1)?.[1]).toBe(0);
  });
});

describe(rideMix, () => {
  it("sends the engines, squeals on tyre slip and falls silent on a hush", () => {
    const race = passingField();
    const me = riderOf(race.riders, PLAYER_RIDER);
    if (!me) {
      throw new Error("The race has no player.");
    }
    me.speed = 40;
    me.slip = 0.6;
    const levels: number[] = [];
    const tyres: Call[] = [];
    const wind: Call[] = [];
    const mix = createRaceMix();
    mix.motors = ({ player }: MotorMix) => {
      levels.push(player.level);
    };
    mix.tyres = bandControl({ gain: recorded(tyres), tone: recorded([]) }, 0.1);
    mix.wind = bandControl({ gain: recorded(wind), tone: recorded([]) }, 0.1);
    rideMix(mix, me, race.riders, true, 0);
    const squeal = tyres.at(-1)?.[1] ?? 0;
    hushMix(mix, 1);
    expect(squeal).toBeGreaterThan(0.1);
    expect(levels).toStrictEqual([1, 0]);
    expect(tyres.at(-1)?.[1]).toBe(0);
    expect(wind.at(-1)?.[1]).toBe(0);
  });
});
