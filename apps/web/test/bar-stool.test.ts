import { FURNITURE } from "@racer/sim/lobby-floor";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import { createCast as createBarCast } from "../src/game/bar-cast.ts";
import type { BarSounds } from "../src/game/bar-sounds.ts";
import type { BarSpeech } from "../src/game/bar-speech.ts";
import type { Tag, TagLayer } from "../src/game/bar-tags.ts";
import { createWalkers } from "../src/game/bar-walker.ts";
import { createShading } from "../src/game/cel.ts";
import { lookOf } from "../src/game/looks.ts";
import { stubCanvases } from "./canvas-stub.ts";
import { pinnedAssets } from "./pinned-assets.ts";

const FRAMES = 3;
const SETTLED = 1;
const SIZE = { height: 600, width: 800 };
const UPRIGHT_DEGREES = 15;
const HAND_ON_THIGH = 0.15;
const STOOL_SPOT = { x: -6.15, z: -2.65 };
const COUNTER_TOP = 1.21;
const COUNTER_EDGE_Z = FURNITURE.counterZ + 0.575;
const FOREARM_ON_TOP = 0.12;
const ON_COUNTER_AT = 13;
const GREET_SETTLED = 2;

const shading = createShading(lookOf("salt-coast"));
const camera = new THREE.PerspectiveCamera();

const silentTag: Tag = {
  rename: vi.fn<() => void>(),
  set: vi.fn<() => void>(),
  show: vi.fn<() => void>(),
};
const silentFeet: Pick<BarSounds, "foot"> = {
  foot: vi.fn<BarSounds["foot"]>(),
};

const silentTags: TagLayer = {
  bubble: () => silentTag,
  dispose: vi.fn<() => void>(),
  name: () => silentTag,
  prompt: () => silentTag,
};
const silentSpeech: BarSpeech = {
  ambient: vi.fn<() => void>(),
  say: vi.fn<() => void>(),
  update: vi.fn<() => void>(),
};

const placeOf = (root: THREE.Object3D, bone: string): THREE.Vector3 => {
  const node = root.getObjectByName(bone);
  if (!node) {
    throw new Error(`The sitter has no ${bone}.`);
  }
  return node.getWorldPosition(new THREE.Vector3());
};

const toSegment = (
  point: THREE.Vector3,
  from: THREE.Vector3,
  to: THREE.Vector3
): number =>
  new THREE.Line3(from, to)
    .closestPointToPoint(point, true, new THREE.Vector3())
    .distanceTo(point);

const onCounter = ({ y, z }: THREE.Vector3): boolean =>
  z < COUNTER_EDGE_Z && y > COUNTER_TOP && y < COUNTER_TOP + FOREARM_ON_TOP;

const sittingFaults = (root: THREE.Object3D, who: string): string[] => {
  root.updateMatrixWorld(true);
  const pelvis = placeOf(root, "pelvis");
  const spine = placeOf(root, "head").sub(pelvis);
  const tilt = THREE.MathUtils.radToDeg(
    spine.angleTo(new THREE.Vector3(0, 1, 0))
  );
  const faults =
    tilt > UPRIGHT_DEGREES
      ? [`${who} leans ${tilt.toFixed(1)} degrees off upright`]
      : [];
  for (const side of ["l", "r"] as const) {
    const off = toSegment(
      placeOf(root, `hand_${side}`),
      placeOf(root, `thigh_${side}`),
      placeOf(root, `calf_${side}`)
    );
    if (off > HAND_ON_THIGH) {
      faults.push(
        `${who} holds hand_${side} ${(off * 100).toFixed(1)} cm off the thigh`
      );
    }
  }
  return faults;
};

describe("a rider on a bar stool sits upright with their hands on their thighs", () => {
  stubCanvases();

  it("the bar walker sits every rider model on a stool, not in the riding crouch", async () => {
    const assets = await pinnedAssets();
    const parent = new THREE.Group();
    const walkers = createWalkers(
      assets,
      shading,
      silentTags,
      parent,
      silentFeet
    );
    const bike = new THREE.Object3D();
    const { fit } = assets.bikes.classic;
    const faults: string[] = [];
    for (let slot = 0; slot < assets.figures.length; slot += 1) {
      const walker = walkers.at(slot);
      const root = parent.children.at(-1);
      if (!root) {
        throw new Error(`The walker for slot ${String(slot)} drew nothing.`);
      }
      for (let frame = 0; frame < FRAMES; frame += 1) {
        walker.update(
          { place: "stool", pose: null, shoving: 0 },
          { heading: 1, lean: 0, mounted: false, pace: 0, ...STOOL_SPOT },
          bike,
          fit,
          frame,
          SETTLED,
          camera,
          SIZE
        );
      }
      faults.push(...sittingFaults(root, `slot ${String(slot)}`));
    }
    walkers.dispose();
    expect(faults).toStrictEqual([]);
  });

  it("the bar cast's stool regular sits on the stool, not in the riding crouch", async () => {
    const assets = await pinnedAssets();
    const parked = new THREE.Object3D();
    const cast = createBarCast(
      assets,
      shading,
      silentTags,
      silentSpeech,
      { bike: parked, fit: () => assets.bikes.ghost.fit },
      { bike: parked, fit: () => assets.bikes.classic.fit },
      Number.MAX_SAFE_INTEGER,
      true,
      silentFeet
    );
    for (let frame = 0; frame < FRAMES; frame += 1) {
      cast.update(SETTLED, frame, camera, 0, SIZE, 1);
    }
    const sitter = cast.group.children.find(
      ({ position }) =>
        Math.hypot(position.x - STOOL_SPOT.x, position.z - STOOL_SPOT.z) < 0.01
    );
    const faults = sitter ? sittingFaults(sitter, "the stool regular") : [];
    cast.dispose();
    expect(sitter).toBeDefined();
    expect(faults).toStrictEqual([]);
  });

  it("the stool regular leans with both hands on the counter, and sits up off it to greet someone", async () => {
    const assets = await pinnedAssets();
    const parked = new THREE.Object3D();
    const cast = createBarCast(
      assets,
      shading,
      silentTags,
      silentSpeech,
      { bike: parked, fit: () => assets.bikes.ghost.fit },
      { bike: parked, fit: () => assets.bikes.classic.fit },
      Number.MAX_SAFE_INTEGER,
      true,
      silentFeet
    );
    const regular = cast.group.children.findIndex(
      ({ position }) =>
        Math.hypot(position.x - STOOL_SPOT.x, position.z - STOOL_SPOT.z) < 0.01
    );
    const root = cast.group.children[regular];
    if (!root) {
      throw new Error("The bar has no stool regular.");
    }
    const hands = () => {
      root.updateMatrixWorld(true);
      return (["l", "r"] as const).map((side) => placeOf(root, `hand_${side}`));
    };
    for (let time = 0; time <= ON_COUNTER_AT; time += 0.5) {
      cast.update(SETTLED, time, camera, 0, SIZE, 1);
    }
    const leaning = hands();
    cast.greet(regular, STOOL_SPOT.x - 0.8, STOOL_SPOT.z + 1, ON_COUNTER_AT);
    for (let step = 1; step <= 8; step += 1) {
      cast.update(
        SETTLED,
        ON_COUNTER_AT + (step * GREET_SETTLED) / 8,
        camera,
        0,
        SIZE,
        1
      );
    }
    const greeting = hands();
    cast.dispose();
    expect(leaning.filter(onCounter)).toHaveLength(2);
    expect(greeting.filter(onCounter)).toHaveLength(0);
  });
});
