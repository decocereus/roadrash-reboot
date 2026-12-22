import { riderBlocks } from "@racer/content/palette";
import type { RiderBlocks } from "@racer/content/palette";
import { LOBBY_MAX_LEAN, LOBBY_TICK, SHOVE } from "@racer/sim/lobby";
import { lobbyPoses } from "@racer/sim/lobby-walk";
import type { LobbyPlaceKind, LobbyPose } from "@racer/sim/lobby-walk";
import * as THREE from "three";

import { poseOf } from "./assets.ts";
import type { Assets } from "./assets.ts";
import { breathTurns, poseTurns } from "./bar-poses.ts";
import { footfalls } from "./bar-sounds.ts";
import type { BarSounds } from "./bar-sounds.ts";
import type { Tag, TagLayer } from "./bar-tags.ts";
import type { BikeFit } from "./bike-fit.ts";
import type { Shading } from "./cel.ts";
import { bodyFor } from "./figure-rig.ts";
import { gaitOf } from "./gait.ts";
import { blockPaletteOf } from "./rider-blocks.ts";
import { createRiderFigure } from "./rider-figure.ts";
import type { RiderFigure, Stance } from "./rider-figure.ts";
import { createStrider, MOVING_PACE } from "./strider.ts";

const STOOL_SEAT = 1;
const TAG_LIFT = 1;
const SEATED_TAG_LIFT = 1.02;
const BIKE_TAG_LIFT = 0.9;
const BAR_RIDE_SPEED = 14;
const BREATH_RATE = 0.7;
const PUNCH = { back: 0.22, hold: 0.13, out: 0.07 } as const;
const SHOVE_SECONDS = SHOVE.ticks * LOBBY_TICK;

export interface WalkerView {
  x: number;
  z: number;
  heading: number;
  lean: number;
  pace: number;
  mounted: boolean;
}

export interface WalkerStance {
  readonly place: LobbyPlaceKind;
  readonly pose: LobbyPose | null;
  readonly shoving: number;
}

interface Held {
  readonly still: number[];
  readonly breath: number[];
}

const punchReach = (age: number): number => {
  if (age < PUNCH.out) {
    return age / PUNCH.out;
  }
  if (age < PUNCH.hold) {
    return 1;
  }
  return Math.max(0, 1 - (age - PUNCH.hold) / (PUNCH.back - PUNCH.hold));
};

export interface BarWalker {
  readonly head: THREE.Vector3;
  readonly rename: (label: string) => void;
  readonly show: (visible: boolean) => void;
  readonly update: (
    stance: WalkerStance,
    view: WalkerView,
    bike: THREE.Object3D,
    fit: BikeFit,
    time: number,
    seconds: number,
    camera: THREE.Camera,
    size: { readonly width: number; readonly height: number }
  ) => void;
  readonly dispose: () => void;
}

const createWalker = (
  assets: Assets,
  shading: Shading,
  tags: TagLayer,
  blocks: RiderBlocks,
  slot: number,
  parent: THREE.Object3D,
  sounds: Pick<BarSounds, "foot">
): BarWalker => {
  const body = bodyFor(assets, slot);
  const figure = createRiderFigure(body, shading, blockPaletteOf(blocks));
  const gait = gaitOf(body, assets.moves);
  const strider = createStrider(gait, body.bones.length);
  parent.add(figure.root);
  const heldFor = (
    base: readonly number[],
    turns: Parameters<RiderFigure["bakePose"]>[1]
  ): Held => ({
    breath: figure.bakePose(base, [...turns, ...breathTurns]),
    still: figure.bakePose(base, turns),
  });
  const stand = poseOf(body, "stand");
  const onStool = heldFor(gait.stool.upright, []);
  const shoving = figure.bakePose(stand, poseTurns.shove);
  const poses = new Map<LobbyPose, Held>(
    lobbyPoses.map((pose) => [pose, heldFor(stand, poseTurns[pose])])
  );
  const tag: Tag = tags.name(blocks.name);
  const head = new THREE.Vector3();
  const stance: Stance = {
    flinch: 0,
    flinchSide: 1,
    lean: 0,
    pose: "seated",
    reach: 0,
    rise: 0,
    side: 1,
    speed: BAR_RIDE_SPEED,
    time: 0,
    tuck: 0,
    weapon: "none",
  };

  const hold = (held: Held, time: number, seconds: number): void => {
    const blend = 0.5 + 0.5 * Math.sin(time * BREATH_RATE);
    figure.holdPose(held.still, held.breath, blend, seconds);
  };

  const onBike = (
    { shoving: shoveLeft }: WalkerStance,
    view: WalkerView,
    bike: THREE.Object3D,
    fit: BikeFit,
    seconds: number
  ): void => {
    figure.mount(bike, fit, 0);
    const age = SHOVE_SECONDS - shoveLeft * LOBBY_TICK;
    stance.pose = shoveLeft > 0 && age < PUNCH.back ? "punch" : "seated";
    stance.reach = stance.pose === "punch" ? punchReach(age) : 0;
    stance.lean = -view.lean / LOBBY_MAX_LEAN;
    stance.speed = BAR_RIDE_SPEED;
    figure.animate(stance, seconds);
    head.copy(figure.root.position);
    head.y += BIKE_TAG_LIFT;
  };

  const onFoot = (
    { pose, shoving: shoveLeft }: WalkerStance,
    view: WalkerView,
    time: number,
    seconds: number
  ): void => {
    figure.root.rotation.set(0, view.heading, 0);
    figure.root.position.set(view.x, figure.standHeight, view.z);
    const held = pose && view.pace <= MOVING_PACE ? poses.get(pose) : null;
    if (shoveLeft > 0) {
      figure.holdPose(shoving, shoving, 0, seconds);
    } else if (held) {
      hold(held, time, seconds);
    } else {
      const from = strider.phase();
      strider.step(view.pace, seconds);
      figure.onFoot(strider, "none", seconds);
      const steps = footfalls(from, strider.phase());
      sounds.foot(slot, view.x, view.z, steps, view.pace);
    }
    head.copy(figure.root.position);
    head.y += TAG_LIFT;
  };

  return {
    dispose() {
      figure.dispose();
    },
    head,
    rename: (label) => {
      tag.rename(label);
    },
    show(visible) {
      figure.root.visible = visible;
      tag.show(visible);
    },
    update(walking, view, bike, fit, time, seconds, camera, size) {
      switch (walking.place) {
        case "bike": {
          onBike(walking, view, bike, fit, seconds);
          break;
        }
        case "stool": {
          figure.root.rotation.set(0, view.heading, 0);
          figure.root.position.set(view.x, STOOL_SEAT, view.z);
          hold(onStool, time, seconds);
          head.copy(figure.root.position);
          head.y += SEATED_TAG_LIFT;
          break;
        }
        case "foot": {
          onFoot(walking, view, time, seconds);
          break;
        }
        default: {
          walking.place satisfies never;
        }
      }
      tag.set(head, camera, size);
    },
  };
};

export interface BarWalkers {
  readonly at: (slot: number) => BarWalker;
  readonly hide: (slot: number) => void;
  readonly dispose: () => void;
}

export const createWalkers = (
  assets: Assets,
  shading: Shading,
  tags: TagLayer,
  parent: THREE.Object3D,
  sounds: Pick<BarSounds, "foot">
): BarWalkers => {
  const made = new Map<number, BarWalker>();
  return {
    at(slot) {
      const known = made.get(slot);
      if (known) {
        return known;
      }
      const blocks = riderBlocks[slot];
      if (!blocks) {
        throw new Error(
          `The bar has no colour blocks for slot ${String(slot)}.`
        );
      }
      const walker = createWalker(
        assets,
        shading,
        tags,
        blocks,
        slot,
        parent,
        sounds
      );
      made.set(slot, walker);
      return walker;
    },
    dispose() {
      for (const walker of made.values()) {
        walker.dispose();
      }
    },
    hide(slot) {
      made.get(slot)?.show(false);
    },
  };
};
