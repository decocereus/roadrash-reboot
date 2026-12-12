import { weaponKinds } from "@racer/sim/state";
import type { WeaponKind } from "@racer/sim/state";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import * as THREE from "three";
import { clone as cloneRig } from "three/addons/utils/SkeletonUtils.js";

import type { RiderAsset } from "./assets.ts";
import type { BikeDeck } from "./bike-deck.ts";
import type { BikeFit } from "./bike-fit.ts";
import { bikeModelIds } from "./bike-models.ts";
import type { BikeModelId } from "./bike-models.ts";
import { bikePostures } from "./bike-posture.ts";
import type { Shading } from "./cel.ts";
import { disposeTree } from "./dispose.ts";
import { reachOfPoses } from "./figure-bounds.ts";
import { chestBones, chestOf, clothOf, forearmBones } from "./figure-chest.ts";
import { contactsOf as measureContacts } from "./figure-contacts.ts";
import type { Contacts } from "./figure-contacts.ts";
import { cycleFor, strikeName, striking } from "./figure-cycle.ts";
import type { Cycle } from "./figure-cycle.ts";
import {
  kickedFrom,
  HANG_SHIFT,
  kneeOut,
  planterOf,
  restTurns,
  riseOffset,
  risenTurns,
  seatPlanterOf,
  sideOf,
  turnedFrom,
} from "./figure-pose.ts";
import type { RiderPose, Sided, Turn } from "./figure-pose.ts";
import { paintGear, posed, PosedSkeleton } from "./figure-rig.ts";
import type { Rig } from "./figure-rig.ts";
import { seatFitOn, seatingFrom, unpackSeat } from "./figure-seating.ts";
import type { Seated, SeatFit, Seating } from "./figure-seating.ts";
import { weaponMesh } from "./figure-weapons.ts";
import { createFootLock } from "./foot-lock.ts";
import { isSkinnedMesh } from "./meshes.ts";
import { paintPrimitives } from "./model-slots.ts";
import type { Palette } from "./model-slots.ts";
import seatJson from "./seat-table.json" with { type: "json" };
import type { Footing } from "./strider.ts";

export interface Stance {
  pose: RiderPose;
  time: number;
  side: number;
  weapon: WeaponKind;
  tuck: number;
  lean: number;
  speed: number;
  reach: number;
  rise: number;
  flinch: number;
  flinchSide: number;
}

const BLEND_RATE = 16;
const HOLD_RATE = 9;
const FOOT_FADE_SECONDS = 0.25;

export interface RiderFigure {
  readonly root: THREE.Group;
  readonly standHeight: number;
  mount: (bike: THREE.Object3D, fit: BikeFit, sag: number) => void;
  seatOn: (fit: BikeFit) => void;
  dispose: () => void;
  animate: (stance: Stance, seconds: number) => void;
  rest: () => void;
  readonly judgeFar: (pixelsTall: number) => void;
  holdEveryWeapon: () => () => void;
  bakePose: (base: readonly number[], turns: readonly Turn[]) => number[];
  holdPose: (
    from: number[],
    to: number[],
    blend: number,
    seconds: number
  ) => void;
  onFoot: (footing: Footing, weapon: WeaponKind, seconds: number) => void;
}

const FAR_TRIANGLES = 4000;
const FAR_ERROR = 0.4;
const FAR_BELOW_PIXELS = 80;
const NEAR_ABOVE_PIXELS = 92;

const staysFar = (wasFar: boolean, pixelsTall: number): boolean =>
  pixelsTall < (wasFar ? NEAR_ABOVE_PIXELS : FAR_BELOW_PIXELS);

const farIndexes = new WeakMap<RiderAsset, THREE.BufferAttribute>();

const farIndexOf = (
  asset: RiderAsset,
  near: THREE.BufferGeometry
): THREE.BufferAttribute => {
  const known = farIndexes.get(asset);
  if (known) {
    return known;
  }
  const { index } = near;
  if (!index) {
    throw new Error("The rider body has no index.");
  }
  const position = near.getAttribute("position");
  const positions = new Float32Array(position.count * 3);
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    positions[vertex * 3] = position.getX(vertex);
    positions[vertex * 3 + 1] = position.getY(vertex);
    positions[vertex * 3 + 2] = position.getZ(vertex);
  }
  const [simplified] = MeshoptSimplifier.simplify(
    new Uint32Array(index.array),
    positions,
    3,
    FAR_TRIANGLES * 3,
    FAR_ERROR
  );
  const attribute = new THREE.BufferAttribute(simplified, 1);
  farIndexes.set(asset, attribute);
  return attribute;
};

const farBodyOf = (
  asset: RiderAsset,
  near: THREE.BufferGeometry
): THREE.BufferGeometry => {
  const far = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(near.attributes)) {
    far.setAttribute(name, attribute);
  }
  far.setIndex(farIndexOf(asset, near));
  return far;
};

const reachByAsset = new WeakMap<RiderAsset, THREE.Sphere>();
const [firstModel] = bikeModelIds;
const contactsByAsset = new WeakMap<RiderAsset, Contacts>();
const seatingsByAsset = new WeakMap<
  RiderAsset,
  Readonly<Record<BikeModelId, Seating>>
>();

const seatTable: Readonly<
  Record<string, Readonly<Record<BikeModelId, readonly number[]>> | undefined>
> = seatJson;

const perModel = <Each>(of: (model: BikeModelId) => Each) =>
  ({
    classic: of("classic"),
    ghost: of("ghost"),
    oni: of("oni"),
    seraph: of("seraph"),
  }) satisfies Record<BikeModelId, Each>;

const tableFit = (url: string, model: BikeModelId): SeatFit => {
  const fit = seatTable[url]?.[model];
  if (!fit) {
    throw new Error(
      `The seat table has no fit for ${url} on the ${model}; run pnpm seating.`
    );
  }
  return unpackSeat(fit);
};

const slerpPose = (
  out: number[],
  from: number[],
  to: number[],
  weight: number
): void => {
  for (let offset = 0; offset < out.length; offset += 4) {
    THREE.Quaternion.slerpFlat(out, offset, from, offset, to, offset, weight);
  }
};

const copyPose = (into: number[], from: readonly number[]): void => {
  for (let index = 0; index < into.length; index += 1) {
    into[index] = from[index] ?? 0;
  }
};

const buildRig = (asset: RiderAsset, shading: Shading, palette: Palette) => {
  const root = new THREE.Group();
  const model = cloneRig(asset.scene);
  model.rotation.y = Math.PI;
  root.add(model);

  const skinned: THREE.SkinnedMesh[] = [];
  model.traverse((node) => {
    if (isSkinnedMesh(node)) {
      skinned.push(node);
    }
  });
  const [first] = skinned;
  const painted = paintPrimitives(asset.primitives, palette);
  if (!(first && painted.cel)) {
    throw new Error("The rider model has no skin.");
  }
  const skeleton = new PosedSkeleton(
    first.skeleton.bones,
    first.skeleton.boneInverses
  );
  const near = painted.cel;
  if (asset.atlas === null) {
    paintGear(near, skeleton, asset.primitives, palette);
  }
  const body = new THREE.SkinnedMesh(near, shading.figure(asset.atlas));
  body.castShadow = true;
  body.receiveShadow = true;
  first.parent?.add(body);
  body.bind(skeleton, first.bindMatrix);
  for (const mesh of skinned) {
    mesh.removeFromParent();
    mesh.skeleton.dispose();
  }

  const bones = asset.bones.map((name) => skeleton.getBoneByName(name));
  skeleton.getBoneByName("pelvis")?.position.set(0, 0, 0);
  const seated = asset.poses.get("seated");
  const kickLeft = asset.poses.get("kick_l");
  const kickRight = asset.poses.get("kick_r");
  if (!(seated && kickLeft && kickRight)) {
    throw new Error("The rider model has no seated or kick pose.");
  }
  const rig: Rig = { bones, names: asset.bones, root, skeleton };
  const bake = (base: readonly number[], turns: readonly Turn[]) =>
    turnedFrom(rig, base, turns);
  const risen = {
    left: bake(seated, risenTurns(-1)),
    right: bake(seated, risenTurns(1)),
  };
  const kicked = {
    left: kickedFrom(rig, risen.left, kickLeft, -1),
    right: kickedFrom(rig, risen.right, kickRight, 1),
  };
  const seatedRig: Seated = {
    bake,
    kicked,
    risen,
    seated,
    spine: asset.bones.indexOf("spine_01"),
  };
  const rests = perModel((bike) => bake(seated, restTurns(bikePostures[bike])));
  posed(rig, seated);
  const contacts = contactsByAsset.get(asset) ?? measureContacts(body, root);
  contactsByAsset.set(asset, contacts);
  return { body, contacts, model, near, rests, rig, root, seatedRig, skeleton };
};

export const fitSeat = (
  asset: RiderAsset,
  shading: Shading,
  palette: Palette,
  bikes: readonly {
    readonly deck: BikeDeck;
    readonly fit: BikeFit;
    readonly model: BikeModelId;
  }[]
): Record<string, SeatFit> => {
  const { body, contacts, model, rests, rig, seatedRig } = buildRig(
    asset,
    shading,
    palette
  );
  const { giveAt } = clothOf(body);
  const points = {
    chest: chestOf(rig, body, chestBones, giveAt),
    forearms: chestOf(rig, body, forearmBones, giveAt),
  };
  const planter = seatPlanterOf(rig, seatedRig.seated, () => points);
  const hip = new THREE.Vector3();
  const fitted = Object.fromEntries(
    bikes.map(({ deck, fit, model: name }) => {
      planter.seatOn(fit, contacts, rests[fit.model], hip);
      return [name, seatFitOn(fit, deck, planter, seatedRig)];
    })
  );
  disposeTree(model);
  rig.skeleton.dispose();
  return fitted;
};

export const createRiderFigure = (
  asset: RiderAsset,
  shading: Shading,
  palette: Palette
): RiderFigure => {
  const { body, contacts, model, near, rests, rig, root, seatedRig, skeleton } =
    buildRig(asset, shading, palette);
  const { bones } = rig;
  const { bake, seated } = seatedRig;
  let farBody: THREE.BufferGeometry | null = null;
  let far = false;
  const lifts = { left: riseOffset(-1), right: riseOffset(1) };
  const lift = new THREE.Vector3();
  const planter = planterOf(rig, seated);
  const seatings =
    seatingsByAsset.get(asset) ??
    perModel((bike) =>
      seatingFrom(tableFit(asset.url, bike), bikePostures[bike], seatedRig)
    );
  seatingsByAsset.set(asset, seatings);
  let { riding, tuckSlide } = seatings[firstModel];
  const current = [...seated];
  const wanted = [...current];
  const base = [...current];
  const upright = [...current];
  const bent = [...current];
  const written = current.map(() => Number.NaN);
  const fadeFrom = [...current];
  let footing = 0;
  let onFootLast = false;
  const lock = createFootLock(root, asset.bones, asset.standHeight);
  const turn = new THREE.Quaternion();
  const cycle: Cycle = { blend: 0, from: "seated", to: "seated" };
  let resting = false;
  let drawn = false;
  let seatedOn: BikeFit | null = null;
  const hip = new THREE.Vector3();

  const hands = [
    skeleton.getBoneByName("hand_l"),
    skeleton.getBoneByName("hand_r"),
  ];
  const reach =
    reachByAsset.get(asset) ??
    reachOfPoses(rig, body, hands, [
      ...asset.poses.values(),
      ...Object.values(seatings).flatMap(({ riding: set }) =>
        Object.values(set).flatMap((pose: number[] | Sided<number[]>) =>
          Array.isArray(pose) ? [pose] : [pose.left, pose.right]
        )
      ),
    ]);
  reachByAsset.set(asset, reach);
  body.boundingSphere = reach;
  const held: (THREE.Group | null)[][] = hands.map(() =>
    weaponKinds.map((kind) => {
      const mesh = weaponMesh(kind, shading);
      mesh?.position.set(0, 0.07, 0);
      mesh?.rotation.set(-Math.PI / 2, 0, 0);
      return mesh;
    })
  );
  let holding: THREE.Group | null = null;

  const showWeapon = (weapon: WeaponKind, weaponHand: number) => {
    const next = held[weaponHand]?.[weaponKinds.indexOf(weapon)] ?? null;
    if (next === holding) {
      return;
    }
    holding?.removeFromParent();
    if (next) {
      hands[weaponHand]?.add(next);
    }
    holding = next;
  };

  const composeBones = (automatic: boolean) => {
    for (const bone of bones) {
      if (bone) {
        bone.matrixAutoUpdate = automatic;
      }
    }
  };
  composeBones(false);
  const composed = <Result>(run: () => Result): Result => {
    composeBones(true);
    const result = run();
    posed(rig, written);
    composeBones(false);
    return result;
  };

  const apply = () => {
    let offset = -4;
    for (const bone of bones) {
      offset += 4;
      if (
        !bone ||
        (current[offset] === written[offset] &&
          current[offset + 1] === written[offset + 1] &&
          current[offset + 2] === written[offset + 2] &&
          current[offset + 3] === written[offset + 3])
      ) {
        continue;
      }
      turn.fromArray(current, offset);
      turn.toArray(written, offset);
      bone.matrix.compose(bone.position, turn, bone.scale);
      bone.matrixWorldNeedsUpdate = true;
    }
  };
  apply();

  const settleBase = ({
    flinch,
    flinchSide,
    lean,
    rise,
    side,
    tuck,
  }: Stance) => {
    const hang = Math.min(1, Math.abs(lean));
    const hangSide = lean < 0 ? -1 : 1;
    const seatedHang = sideOf(riding.hang, hangSide);
    const tuckedHang = sideOf(riding.tuckedHang, hangSide);
    const flinched = sideOf(riding.flinch, flinchSide);
    const risenPose = sideOf(riding.risen, side);
    const uprightSource = hang === 0 ? riding.seated : upright;
    const bentSource = hang === 0 ? riding.tucked : bent;
    if (hang > 0) {
      for (let offset = 0; offset < base.length; offset += 4) {
        THREE.Quaternion.slerpFlat(
          upright,
          offset,
          riding.seated,
          offset,
          seatedHang,
          offset,
          hang
        );
        if (tuck > 0) {
          THREE.Quaternion.slerpFlat(
            bent,
            offset,
            riding.tucked,
            offset,
            tuckedHang,
            offset,
            hang
          );
        }
      }
    }
    if (tuck === 0) {
      copyPose(base, uprightSource);
    } else if (tuck === 1) {
      copyPose(base, bentSource);
    } else {
      for (let offset = 0; offset < base.length; offset += 4) {
        THREE.Quaternion.slerpFlat(
          base,
          offset,
          uprightSource,
          offset,
          bentSource,
          offset,
          tuck
        );
      }
    }
    if (rise > 0 || flinch > 0) {
      for (let offset = 0; offset < base.length; offset += 4) {
        if (rise > 0) {
          THREE.Quaternion.slerpFlat(
            base,
            offset,
            base,
            offset,
            risenPose,
            offset,
            rise
          );
        }
        if (flinch > 0) {
          THREE.Quaternion.slerpFlat(
            base,
            offset,
            base,
            offset,
            flinched,
            offset,
            flinch
          );
        }
      }
    }
  };

  const between = (from: number[], to: number[], blend: number): number[] => {
    for (let offset = 0; offset < wanted.length; offset += 4) {
      THREE.Quaternion.slerpFlat(
        wanted,
        offset,
        from,
        offset,
        to,
        offset,
        blend
      );
    }
    return wanted;
  };

  const aim = (stance: Stance): number[] | null => {
    const { pose, reach: swing, side, time } = stance;
    if (pose === "seated") {
      settleBase(stance);
      return base;
    }
    if (striking(pose)) {
      settleBase(stance);
      planter.plant(base, lift, "seated", side, 0, 0);
      const to =
        pose === "kick"
          ? sideOf(riding.kicked, side)
          : asset.poses.get(strikeName(pose, side));
      const from =
        pose === "swing" ? asset.poses.get(strikeName("windup", side)) : base;
      return from && to ? between(from, to, swing) : null;
    }
    cycleFor(pose, time, cycle);
    const from = asset.poses.get(cycle.from);
    const to = asset.poses.get(cycle.to);
    return from && to ? between(from, to, cycle.blend) : null;
  };

  const plantOn = (fit: BikeFit) => {
    planter.seatOn(fit, contacts, rests[fit.model], hip);
  };

  const seatOn = (fit: BikeFit) => {
    if (fit === seatedOn) {
      return;
    }
    plantOn(fit);
    ({ riding, tuckSlide } = seatings[fit.model]);
    seatedOn = fit;
  };

  return {
    animate(stance, seconds) {
      skeleton.stale = true;
      lift.copy(sideOf(lifts, stance.side)).multiplyScalar(stance.rise);
      lift.x +=
        Math.sign(stance.lean) *
        HANG_SHIFT *
        kneeOut(stance.lean, stance.speed) *
        (1 - stance.rise);
      lift.addScaledVector(tuckSlide, stance.tuck * (1 - stance.rise));
      const target = aim(stance);
      if (!target) {
        return;
      }
      if (resting) {
        root.add(model);
      }
      const blend =
        resting || striking(stance.pose)
          ? 1
          : Math.min(1, BLEND_RATE * seconds);
      resting = false;
      drawn = true;
      if (blend >= 1) {
        copyPose(current, target);
      } else {
        slerpPose(current, current, target, blend);
      }
      planter.plant(
        current,
        lift,
        stance.pose,
        stance.side,
        stance.lean,
        stance.speed
      );
      apply();
      model.position.copy(lift);
      const { pose, side } = stance;
      const swinging =
        pose === "windup" || pose === "swing" || pose === "swung";
      showWeapon(
        pose === "surrender" ? "none" : stance.weapon,
        swinging && side < 0 ? 0 : 1
      );
      onFootLast = false;
    },
    bakePose(from, turns) {
      return composed(() => bake(from, turns));
    },
    dispose() {
      holding?.removeFromParent();
      holding = null;
      for (const meshes of held) {
        for (const mesh of meshes) {
          if (mesh) {
            disposeTree(mesh);
          }
        }
      }
      body.geometry = near;
      if (farBody) {
        farBody.setIndex(null);
        for (const name of Object.keys(farBody.attributes)) {
          farBody.deleteAttribute(name);
        }
        farBody.dispose();
        farBody = null;
      }
      disposeTree(model);
      skeleton.dispose();
    },
    holdEveryWeapon() {
      for (let hand = 0; hand < held.length; hand += 1) {
        const meshes = held[hand];
        if (!meshes) {
          continue;
        }
        for (const mesh of meshes) {
          if (mesh) {
            hands[hand]?.add(mesh);
          }
        }
      }
      return () => {
        for (const meshes of held) {
          for (const mesh of meshes) {
            if (mesh !== holding) {
              mesh?.removeFromParent();
            }
          }
        }
      };
    },
    holdPose(from, to, blend, seconds) {
      skeleton.stale = true;
      drawn = true;
      const follow = Math.min(1, HOLD_RATE * seconds);
      slerpPose(wanted, from, to, blend);
      slerpPose(current, current, wanted, follow);
      apply();
      model.position.set(0, 0, 0);
      onFootLast = false;
    },
    judgeFar(pixelsTall) {
      far = staysFar(far, pixelsTall);
      if (far) {
        farBody ??= farBodyOf(asset, near);
        body.geometry = farBody;
      } else {
        body.geometry = near;
      }
    },
    mount(bike, fit, sag) {
      seatOn(fit);
      root.quaternion.copy(bike.quaternion);
      root.position
        .set(hip.x, hip.y - sag, hip.z)
        .applyQuaternion(bike.quaternion)
        .add(bike.position);
    },
    onFoot({ lift: footLift, planted, pose }, weapon, seconds) {
      skeleton.stale = true;
      const fresh = resting || !drawn;
      if (resting) {
        root.add(model);
        resting = false;
      }
      drawn = true;
      if (!onFootLast) {
        onFootLast = true;
        footing = fresh ? 1 : 0;
        lock.free();
        copyPose(fadeFrom, current);
      }
      footing = Math.min(1, footing + seconds / FOOT_FADE_SECONDS);
      const eased = footing * footing * (3 - 2 * footing);
      if (eased >= 1) {
        copyPose(current, pose);
      } else {
        slerpPose(current, fadeFrom, pose, eased);
      }
      model.position.copy(footLift);
      apply();
      lock.hold(current, planted, seconds);
      apply();
      showWeapon(weapon, 1);
    },
    rest() {
      if (!resting) {
        model.removeFromParent();
        resting = true;
      }
    },
    root,
    seatOn,
    standHeight: asset.standHeight,
  };
};
