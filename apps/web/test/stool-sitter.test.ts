import { describe, expect, it } from "vitest";

import { createStoolSitter } from "../src/game/bar-stool.ts";
import { STOOL_FRAMES } from "../src/game/rider-moves.ts";
import type { StoolPose } from "../src/game/rider-moves.ts";

const STEP = 0.25;
const MINUTE = 60;

const poseOf = (pose: StoolPose): number[] => {
  const angle = (STOOL_FRAMES.indexOf(pose) + 1) * 0.3;
  return [Math.sin(angle), 0, 0, Math.cos(angle)];
};

const poses = {
  counter: poseOf("counter"),
  hooked: poseOf("hooked"),
  slouch: poseOf("slouch"),
  upright: poseOf("upright"),
};

const figure = { bakePose: (base: readonly number[]) => [...base] };

const watch = (
  facing: (time: number) => boolean,
  seconds: number
): StoolPose[] => {
  const sitter = createStoolSitter(figure, poses);
  const seen: StoolPose[] = [];
  for (let time = 0; time < seconds; time += STEP) {
    sitter.settle(time, facing(time));
    if (seen.at(-1) !== sitter.pose()) {
      seen.push(sitter.pose());
    }
  }
  return seen;
};

describe("the stool regular changes how they sit", () => {
  it("goes through every way of sitting while facing the bar", () => {
    expect(new Set(watch(() => true, MINUTE))).toStrictEqual(
      new Set(STOOL_FRAMES)
    );
  });

  it("never leans on the counter while turned away from it", () => {
    expect(watch(() => false, MINUTE * 3)).not.toContain("counter");
  });

  it("sits up off the counter as soon as they turn away", () => {
    const sitter = createStoolSitter(figure, poses);
    let time = 0;
    while (sitter.pose() !== "counter") {
      time += STEP;
      sitter.settle(time, true);
    }
    sitter.settle(time + STEP, false);
    expect(sitter.pose()).not.toBe("counter");
  });

  it("eases into a new pose instead of snapping", () => {
    const sitter = createStoolSitter(figure, poses);
    let time = 0;
    sitter.settle(time, true);
    while (sitter.pose() === "upright") {
      time += STEP;
      sitter.settle(time, true);
    }
    const [x = 0] = sitter.still;
    expect(x).toBeCloseTo(poses.upright[0] ?? 0, 6);
    sitter.settle(time + 0.55, true);
    const [mid = 0] = sitter.still;
    expect(mid).toBeGreaterThan(poses.upright[0] ?? 0);
    expect(mid).toBeLessThan(poses.counter[0] ?? 0);
  });
});
