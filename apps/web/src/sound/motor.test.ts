import { bikes } from "@racer/sim/bikes";
import type { BikeId } from "@racer/sim/bikes";
import { createRace, defaultSetup } from "@racer/sim/race";
import { riderOf, rosterOf } from "@racer/sim/state";
import { trackFor } from "@racer/track/roads";
import { describe, expect, it } from "vitest";

import { motorControls } from "./motor-controls.ts";
import { createMotorMix } from "./motor.ts";
import type { MotorInput, MotorMix } from "./motor.ts";

const rate = 48_000;
const voice = (bike: BikeId): MotorInput => ({
  bike,
  gear: 1,
  level: 1,
  pan: 0,
  revs: 0.8,
  throttle: 1,
});
const solo = (bike: BikeId): MotorMix => {
  const player = voice(bike);
  return {
    left: { ...player, level: 0 },
    player,
    right: { ...player, level: 0 },
  };
};

const rms = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);

const levelAt = (samples: Float32Array, hz: number) => {
  let x = 0;
  let y = 0;
  const step = (2 * Math.PI * hz) / rate;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i] ?? 0;
    x += value * Math.cos(step * i);
    y += value * Math.sin(step * i);
  }
  return Math.hypot(x, y) / samples.length;
};

const voices = [
  ["halden-wren-400", 229],
  ["halden-kite-500", 229],
  ["gutter-pup-250", 229],
  ["ostra-sette-750", 413],
  ["ostra-sesta-600", 413],
  ["halden-meridian-900", 413],
  ["ostra-nera-1000", 413],
  ["brack-stoker-800", 106],
  ["brack-anvil-1100", 106],
] as const;

describe("engine audio at the speakers", () => {
  it.each(voices)(
    "gives %s its firing signature at 80 percent revs",
    (bike, peak) => {
      const output = new Float32Array(rate);
      createMotorMix(rate)(solo(bike), output, new Float32Array(rate));
      const steady = output.subarray(rate / 2);
      expect(rms(steady)).toBeGreaterThan(0.05);
      const loudest = [106, 229, 413].toSorted(
        (a, b) => levelAt(steady, b) - levelAt(steady, a)
      );
      expect(loudest[0]).toBe(peak);
    }
  );

  it("cuts power briefly on an upshift and falls silent on pause", () => {
    const mix = solo("ostra-sette-750");
    const render = createMotorMix(rate);
    const second = () => {
      const channel = new Float32Array(rate);
      render(mix, channel, new Float32Array(rate));
      return channel;
    };
    second();
    mix.player.gear = 2;
    mix.player.revs = 0.65;
    const shift = second();
    const recovered = rms(shift.subarray(12_000));
    expect(recovered).toBeGreaterThan(0.05);
    expect(rms(shift.subarray(800, 2800))).toBeLessThan(recovered / 2);
    mix.player.level = 0;
    second();
    expect(rms(second())).toBe(0);
  });

  it("pans a passing rider and drops distant bikes from the mix", () => {
    const setup = defaultSetup(trackFor("slag-row"), 1);
    const { riders } = createRace(setup);
    const { player, rivals } = rosterOf(setup);
    const me = riderOf(riders, player);
    const other = riderOf(riders, rivals[0] ?? null);
    if (!me || !other) {
      throw new Error("The starting grid needs two riders.");
    }
    const controls = motorControls();
    other.s = me.s - 3;
    other.x = me.x - 3;
    const mix = controls(me, [me, other], true);
    expect(mix.left.level).toBeGreaterThan(0.1);
    mix.player.level = 0;
    const left = new Float32Array(rate);
    const right = new Float32Array(rate);
    createMotorMix(rate)(mix, left, right);
    expect(rms(left)).toBeGreaterThan(3 * rms(right));
    other.s = me.s + 40;
    expect(controls(me, [me, other], true).left.level).toBe(0);
    expect(controls(null, riders, false).player.level).toBe(0);
  });

  it("winds the engine up through the first gear clutch plateau", () => {
    const setup = defaultSetup(trackFor("slag-row"), 1);
    const { riders } = createRace({
      ...setup,
      player: { ...setup.player, bike: bikes["ostra-sette-750"] },
    });
    const me = riderOf(riders, rosterOf(setup).player);
    if (!me) {
      throw new Error("No player on grid.");
    }
    const controls = motorControls();
    me.revs = 0.5;
    me.input.throttle = 1;
    expect(controls(me, [], true).player.revs).toBe(0.25);
    me.speed = me.bike.gears[0] / 2;
    expect(controls(me, [], true).player.revs).toBe(0.5);
  });
});
