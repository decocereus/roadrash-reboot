import { riderPalette } from "@racer/content/palette";
import type { RiderBlocks } from "@racer/content/palette";
import type { RiderView } from "@racer/sim/race-view";
import * as THREE from "three";

import type { Assets, RiderAsset } from "./assets.ts";
import type { Dressing } from "./figure-wardrobe.ts";
import type { Palette, Primitive, Slot } from "./model-slots.ts";

const DEFAULT_JACKET = 0x34_3d_50;
const DEFAULT_HELMET = 0xf2_c2_30;
const SUIT_PANEL = "#3f394d";

export const suitOf = (
  rider: Pick<RiderView, "id" | "profile">,
  blocks: RiderBlocks | undefined,
  dressing: Dressing
): number =>
  dressing.get(rider.id)?.suit ??
  blocks?.suit ??
  riderPalette[rider.profile.jacket]?.jacket ??
  DEFAULT_JACKET;

export const paletteOf = (index: number): Palette => {
  const colours = riderPalette[index];
  return new Map<Slot, THREE.ColorRepresentation>([
    ["suit", colours?.jacket ?? DEFAULT_JACKET],
    ["suit2", SUIT_PANEL],
    ["helmet", colours?.helmet ?? DEFAULT_HELMET],
    ["helmet2", colours?.trim ?? colours?.bike ?? DEFAULT_HELMET],
  ]);
};

export interface Rig {
  readonly root: THREE.Object3D;
  readonly skeleton: THREE.Skeleton;
  readonly names: readonly string[];
  readonly bones: readonly (THREE.Bone | undefined)[];
}

export const boneNamed = (
  skeleton: THREE.Skeleton,
  name: string
): THREE.Bone => {
  const bone = skeleton.getBoneByName(name);
  if (!bone) {
    throw new Error(`The rider model has no ${name} bone.`);
  }
  return bone;
};

export const posed = ({ bones, root }: Rig, pose: readonly number[]) => {
  for (let index = 0; index < bones.length; index += 1) {
    bones[index]?.quaternion.fromArray(pose, index * 4);
  }
  root.updateMatrixWorld(true);
};

export const read = ({ bones }: Rig, into: number[]): number[] => {
  for (let index = 0; index < bones.length; index += 1) {
    bones[index]?.quaternion.toArray(into, index * 4);
  }
  return into;
};

export class PosedSkeleton extends THREE.Skeleton {
  stale = true;

  override update(): void {
    if (this.stale) {
      this.stale = false;
      super.update();
    }
  }
}

export const bodyFor = (assets: Assets, index: number): RiderAsset => {
  const asset = assets.figures[index % assets.figures.length];
  if (!asset) {
    throw new Error("No rider model is loaded.");
  }
  return asset;
};

const pearl = new THREE.Color("#e2e0ec");
const shell = new THREE.Color("#47465f");
const leather = new THREE.Color("#211e32");

const bright = (paint: THREE.Color) =>
  Math.max(paint.r, paint.g, paint.b) > 0.45;

const bindJoint = (skeleton: THREE.Skeleton, name: string): THREE.Vector3 => {
  const index = skeleton.bones.indexOf(boneNamed(skeleton, name));
  const inverse = skeleton.boneInverses[index];
  if (!inverse) {
    throw new Error(`The rider model has no bind matrix for ${name}.`);
  }
  return new THREE.Vector3().applyMatrix4(inverse.clone().invert());
};

export const paintGear = (
  geometry: THREE.BufferGeometry,
  skeleton: THREE.Skeleton,
  primitives: readonly Primitive[],
  palette: Palette
): void => {
  const shoulder = bindJoint(skeleton, "upperarm_l");
  const knee = bindJoint(skeleton, "calf_l");
  const ankle = bindJoint(skeleton, "foot_l");
  const suit = new THREE.Color(palette.get("suit"));
  const panel = new THREE.Color(palette.get("suit2"));
  const helmet = new THREE.Color(palette.get("helmet"));
  const accent = bright(suit) ? suit : pearl;
  const stripe = bright(helmet) ? helmet : accent;
  const yoke = bright(panel) ? shell : panel;
  const inlay = new THREE.Color();
  const bootPaint = (x: number, y: number, z: number) => {
    const height = (y - ankle.y) / (knee.y - ankle.y);
    if (height > 0.22 && height < 0.57 && z < ankle.z - 0.048) {
      return pearl;
    }
    if (height > 0.52 && x > ankle.x + 0.028) {
      return suit;
    }
    if (height > 0.57) {
      return panel;
    }
    return height > 0.05 && height < 0.16 ? shell : undefined;
  };

  const legPaint = (slot: Slot, x: number, y: number, z: number) => {
    const bend = Math.abs(y - knee.y);
    if (slot === "armour") {
      return bend < 0.035 ? shell : leather;
    }
    if (bend < 0.096 && (x > knee.x - 0.025 || z > knee.z)) {
      return x > knee.x + 0.05 && bend < 0.055 ? shell : leather;
    }
    return slot === "suit"
      ? inlay
          .copy(panel)
          .lerp(suit, THREE.MathUtils.smoothstep(z - knee.z, -0.022, 0.039))
      : undefined;
  };

  const jacketPaint = (slot: Slot, x: number, y: number, z: number) => {
    const drop = shoulder.y - y;
    if (x >= shoulder.x) {
      if (drop < 0.055) {
        return inlay
          .copy(panel)
          .lerp(pearl, THREE.MathUtils.smoothstep(0.055 - drop, 0, 0.047));
      }
      if (drop < 0.095 || drop > 0.24 || x > shoulder.x + 0.19) {
        return panel;
      }
      return inlay
        .copy(panel)
        .lerp(suit, THREE.MathUtils.smoothstep(z - shoulder.z, -0.058, -0.01));
    }
    if (drop <= -0.1) {
      return null;
    }
    if (z >= shoulder.z - 0.025) {
      return x > 0.13 ? panel : undefined;
    }
    if (drop > 0.235 && y > 0.04 && slot === "suit") {
      return inlay
        .copy(panel)
        .lerp(suit, THREE.MathUtils.smoothstep(x, 0.105, 0.16));
    }
    const chevron = Math.abs(drop + x * 0.81 - 0.138);
    const base = slot === "armour" && drop > 0.16 ? shell : yoke;
    return inlay
      .copy(base)
      .lerp(stripe, THREE.MathUtils.smoothstep(0.09 - chevron, 0, 0.075));
  };

  const position = geometry.getAttribute("position");
  const colour = geometry.getAttribute("color");
  const gloss = geometry.getAttribute("gloss");
  let end = 0;
  for (const { slot, geometry: part } of primitives) {
    const start = end;
    end += part.getAttribute("position").count;
    if (
      slot !== "suit" &&
      slot !== "suit2" &&
      slot !== "armour" &&
      slot !== "boot"
    ) {
      continue;
    }
    for (let i = start; i < end; i += 1) {
      const x = Math.abs(position.getX(i));
      const y = position.getY(i);
      const z = position.getZ(i);
      const drop = shoulder.y - y;
      const paintFor = y < knee.y * 0.15 ? legPaint : jacketPaint;
      const paint =
        slot === "boot" ? bootPaint(x, y, z) : paintFor(slot, x, y, z);
      if (paint) {
        colour.setXYZ(i, paint.r, paint.g, paint.b);
        if (
          paint === shell ||
          paint === pearl ||
          (x >= shoulder.x && drop < 0.055)
        ) {
          gloss.setX(i, 0.55);
        }
      }
    }
  }
};
