import * as THREE from "three";

import { breathTurns } from "./bar-poses.ts";
import type { RiderFigure } from "./rider-figure.ts";
import type { StoolPose } from "./rider-moves.ts";

const STOOL_ROUND = [
  { atBar: false, pose: "upright", seconds: 11 },
  { atBar: true, pose: "counter", seconds: 14 },
  { atBar: false, pose: "hooked", seconds: 10 },
  { atBar: false, pose: "slouch", seconds: 12 },
] as const satisfies readonly {
  atBar: boolean;
  pose: StoolPose;
  seconds: number;
}[];
const SHIFT_SECONDS = 1.1;

type Step = (typeof STOOL_ROUND)[number];

interface Held {
  readonly still: number[];
  readonly breath: number[];
}

export interface StoolSitter {
  readonly still: number[];
  readonly breath: number[];
  readonly pose: () => StoolPose;
  readonly settle: (time: number, facingBar: boolean) => void;
}

const eased = (from: number, time: number): number =>
  THREE.MathUtils.smoothstep(time - from, 0, SHIFT_SECONDS);

const copyInto = (into: number[], from: readonly number[]): void => {
  for (let index = 0; index < into.length; index += 1) {
    into[index] = from[index] ?? 0;
  }
};

const blendInto = (
  into: number[],
  from: number[],
  to: number[],
  share: number
): void => {
  for (let offset = 0; offset < into.length; offset += 4) {
    THREE.Quaternion.slerpFlat(into, offset, from, offset, to, offset, share);
  }
};

export const createStoolSitter = (
  figure: Pick<RiderFigure, "bakePose">,
  poses: Readonly<Record<StoolPose, number[]>>
): StoolSitter => {
  const held = (pose: StoolPose): Held => ({
    breath: figure.bakePose(poses[pose], breathTurns),
    still: figure.bakePose(poses[pose], []),
  });
  const helds = new Map<StoolPose, Held>(
    STOOL_ROUND.map(({ pose }) => [pose, held(pose)])
  );
  const heldOf = ({ pose }: Step): Held => {
    const found = helds.get(pose);
    if (!found) {
      throw new Error(`The stool regular has no ${pose} pose.`);
    }
    return found;
  };
  const [first] = STOOL_ROUND;
  const target = { held: heldOf(first), since: Number.NEGATIVE_INFINITY };
  const still = [...target.held.still];
  const breath = [...target.held.breath];
  const fromStill = [...still];
  const fromBreath = [...breath];
  let step = 0;
  let until = Number.NaN;

  const shiftTo = (next: number, time: number): void => {
    step = next;
    const now = STOOL_ROUND[step] ?? first;
    copyInto(fromStill, still);
    copyInto(fromBreath, breath);
    target.held = heldOf(now);
    target.since = time;
    until = time + now.seconds;
  };

  const nextFrom = (facingBar: boolean): number => {
    for (let ahead = 1; ahead < STOOL_ROUND.length; ahead += 1) {
      const next = (step + ahead) % STOOL_ROUND.length;
      if (facingBar || STOOL_ROUND[next]?.atBar !== true) {
        return next;
      }
    }
    return 0;
  };

  return {
    breath,
    pose: () => (STOOL_ROUND[step] ?? first).pose,
    settle(time, facingBar) {
      if (Number.isNaN(until)) {
        until = time + first.seconds;
      }
      const leaveBar = !facingBar && STOOL_ROUND[step]?.atBar === true;
      if (time >= until || leaveBar) {
        shiftTo(nextFrom(facingBar), time);
      }
      const share = eased(target.since, time);
      blendInto(still, fromStill, target.held.still, share);
      blendInto(breath, fromBreath, target.held.breath, share);
    },
    still,
  };
};
