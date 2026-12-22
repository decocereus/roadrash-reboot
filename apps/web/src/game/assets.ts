import type { CelebrityId } from "@racer/sim/cast";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

import { fitOf, isFitNode } from "./bike-fit.ts";
import type { BikeFit } from "./bike-fit.ts";
import type { BikeModelId } from "./bike-models.ts";
import { isMesh, isSkinnedMesh } from "./meshes.ts";
import { coloured, isSlot } from "./model-slots.ts";
import type { Primitive, Slot } from "./model-slots.ts";
import { movesOf } from "./rider-moves.ts";
import type { RiderMoves } from "./rider-moves.ts";
import { walkerBodies, walkerClipLoops } from "./walker-clips.ts";
import type {
  WalkerClip,
  WalkerClipName,
  WalkerClips,
} from "./walker-clips.ts";
import { POSE_TEXELS_PER_BONE } from "./walker-skin.ts";

export const POSE_FRAMES = [
  "rest",
  "seated",
  "punch_l",
  "punch_r",
  "kick_l",
  "kick_r",
  "windup_l",
  "windup_r",
  "swing_l",
  "swing_r",
  null,
  null,
  "lift",
  "lying",
  "tumble_a",
  "tumble_b",
  "surrender",
  "stand",
] as const;

export type PoseName = Exclude<(typeof POSE_FRAMES)[number], null>;

export const poseOf = (asset: RiderAsset, name: PoseName): number[] => {
  const pose = asset.poses.get(name);
  if (!pose) {
    throw new Error(`The rider model has no ${name} pose.`);
  }
  return pose;
};

export interface RiderAsset {
  readonly scene: THREE.Object3D;
  readonly primitives: readonly Primitive[];
  readonly atlas: THREE.Texture | null;
  readonly bones: readonly string[];
  readonly poses: ReadonlyMap<PoseName, number[]>;
  readonly standHeight: number;
  readonly url: string;
}

export interface WalkerAsset {
  readonly atlas: THREE.Texture;
  readonly clips: WalkerClips;
  readonly geometries: readonly THREE.BufferGeometry[];
  readonly poses: THREE.DataTexture;
}

export type ModelParts = ReadonlyMap<string, readonly Primitive[]>;

export interface BikeModel {
  readonly parts: ModelParts;
  readonly fit: BikeFit;
}

const ATLAS = "atlas" satisfies Slot;

export interface Assets {
  readonly bikes: Readonly<Record<BikeModelId, BikeModel>>;
  readonly car: readonly Primitive[];
  readonly truck: readonly Primitive[];
  readonly van: readonly Primitive[];
  readonly figures: readonly RiderAsset[];
  readonly moves: RiderMoves;
  readonly stalls: ModelParts;
  readonly walkers: WalkerAsset;
}

const atlasOf = (material: THREE.Material): THREE.Texture | null =>
  material instanceof THREE.MeshStandardMaterial ? material.map : null;

const slotOf = (mesh: THREE.Mesh): string => {
  if (Array.isArray(mesh.material)) {
    return "";
  }
  return atlasOf(mesh.material) ? ATLAS : mesh.material.name;
};

type Packed = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

const vector = new THREE.Vector3();

const placedVectors = (
  source: Packed,
  place: (each: THREE.Vector3) => THREE.Vector3
): THREE.BufferAttribute => {
  const values = new Float32Array(source.count * 3);
  for (let index = 0; index < source.count; index += 1) {
    place(vector.fromBufferAttribute(source, index)).toArray(values, index * 3);
  }
  return new THREE.BufferAttribute(values, 3);
};

const unpacked = (
  source: Packed,
  values: Float32Array | Uint16Array
): THREE.BufferAttribute => {
  for (let index = 0; index < source.count; index += 1) {
    for (let component = 0; component < source.itemSize; component += 1) {
      values[index * source.itemSize + component] = source.getComponent(
        index,
        component
      );
    }
  }
  return new THREE.BufferAttribute(values, source.itemSize);
};

const sharedBind = (
  mesh: THREE.SkinnedMesh,
  first: THREE.SkinnedMesh
): THREE.Matrix4 => {
  const [own] = mesh.skeleton.boneInverses;
  const [shared] = first.skeleton.boneInverses;
  if (!(own && shared)) {
    throw new Error("A skinned mesh in the rider model has no joints.");
  }
  return new THREE.Matrix4()
    .copy(first.bindMatrixInverse)
    .multiply(shared.clone().invert())
    .multiply(own)
    .multiply(mesh.bindMatrix);
};

const rgbOf = (source: Packed): THREE.BufferAttribute => {
  const values = new Float32Array(source.count * 3);
  for (let index = 0; index < source.count; index += 1) {
    values[index * 3] = source.getX(index);
    values[index * 3 + 1] = source.getY(index);
    values[index * 3 + 2] = source.getZ(index);
  }
  return new THREE.BufferAttribute(values, 3);
};

const fileSpaceGeometry = (
  source: THREE.BufferGeometry,
  placement: THREE.Matrix4
): THREE.BufferGeometry => {
  const turn = new THREE.Matrix3().getNormalMatrix(placement);
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.getIndex());
  geometry.setAttribute(
    "position",
    placedVectors(source.getAttribute("position"), (each) =>
      each.applyMatrix4(placement)
    )
  );
  if (source.hasAttribute("normal")) {
    geometry.setAttribute(
      "normal",
      placedVectors(source.getAttribute("normal"), (each) =>
        each.applyMatrix3(turn).normalize()
      )
    );
  }
  if (source.hasAttribute("uv")) {
    const uv = source.getAttribute("uv");
    geometry.setAttribute(
      "uv",
      unpacked(uv, new Float32Array(uv.count * uv.itemSize))
    );
  }
  if (source.hasAttribute("color")) {
    geometry.setAttribute("color", rgbOf(source.getAttribute("color")));
  }
  if (source.hasAttribute("skinIndex")) {
    const joints = source.getAttribute("skinIndex");
    geometry.setAttribute(
      "skinIndex",
      unpacked(joints, new Uint16Array(joints.count * joints.itemSize))
    );
  }
  if (source.hasAttribute("skinWeight")) {
    const weights = source.getAttribute("skinWeight");
    geometry.setAttribute(
      "skinWeight",
      unpacked(weights, new Float32Array(weights.count * weights.itemSize))
    );
  }
  return geometry;
};

type Refuse = (why: string, made?: readonly Primitive[]) => Error;

const primitivesOf = (root: THREE.Object3D, refused: Refuse): Primitive[] => {
  const primitives: Primitive[] = [];
  let first: THREE.SkinnedMesh | null = null;
  root.traverse((node) => {
    if (!isMesh(node)) {
      return;
    }
    const slot = slotOf(node);
    if (!isSlot(slot)) {
      throw refused(`paints a part "${slot}", which no slot policy covers.`);
    }
    node.updateWorldMatrix(true, false);
    let placement = node.matrixWorld.clone();
    if (isSkinnedMesh(node)) {
      first ??= node;
      placement =
        node === first ? new THREE.Matrix4() : sharedBind(node, first);
    }
    primitives.push({
      geometry: fileSpaceGeometry(node.geometry, placement),
      slot,
    });
  });
  return primitives;
};

const samplePoses = (clip: THREE.AnimationClip) => {
  const turns = clip.tracks.filter((track) =>
    track.name.endsWith(".quaternion")
  );
  const bones = turns.map((track) => track.name.replace(".quaternion", ""));
  const poses = new Map<PoseName, number[]>();
  const pelvis = new Map<PoseName, THREE.Vector3>();
  const moved = clip.tracks.find((track) => track.name === "pelvis.position");
  for (let frame = 0; frame < POSE_FRAMES.length; frame += 1) {
    const name = POSE_FRAMES[frame];
    if (!name) {
      continue;
    }
    const pose: number[] = [];
    for (const track of turns) {
      const key = Math.min(frame, track.times.length - 1);
      pose.push(...track.values.subarray(key * 4, key * 4 + 4));
    }
    poses.set(name, pose);
    pelvis.set(
      name,
      moved
        ? new THREE.Vector3().fromArray(
            moved.values,
            Math.min(frame, moved.times.length - 1) * 3
          )
        : new THREE.Vector3()
    );
  }
  return { bones, pelvis, poses };
};

const toGame = (root: THREE.Object3D, local: THREE.Vector3): THREE.Vector3 => {
  const placed = local
    .clone()
    .applyQuaternion(root.quaternion)
    .add(root.position);
  return placed.set(-placed.x, placed.y, -placed.z);
};

export interface Decoded<Value> {
  readonly value: Value;
  readonly release: () => void;
}

export type Parse<Value> = (
  bytes: ArrayBuffer,
  url: string
) => Promise<Decoded<Value>>;

export interface AssetParsers {
  readonly bike: (model: BikeModelId) => Parse<BikeModel>;
  readonly parts: Parse<ModelParts>;
  readonly whole: Parse<readonly Primitive[]>;
  readonly rider: Parse<RiderAsset>;
  readonly walkers: Parse<WalkerAsset>;
  readonly moves: Parse<RiderMoves>;
}

export type LoadCelebrity = (
  id: CelebrityId,
  signal: AbortSignal
) => Promise<Decoded<RiderAsset> | null>;

export interface AcquiredAssets {
  readonly assets: Assets;
  readonly release: () => void;
  readonly loadCelebrity: LoadCelebrity;
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

const atlasesOf = (root: THREE.Object3D): THREE.Texture[] => {
  const atlases = new Set<THREE.Texture>();
  root.traverse((node) => {
    if (isMesh(node)) {
      for (const material of [node.material].flat()) {
        const atlas = atlasOf(material);
        if (atlas) {
          atlases.add(atlas);
        }
      }
    }
  });
  return [...atlases];
};

const releaseOf =
  (root: THREE.Object3D, made: readonly Primitive[]) => (): void => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    root.traverse((node) => {
      if (isSkinnedMesh(node)) {
        node.skeleton.dispose();
      }
      if (isMesh(node)) {
        geometries.add(node.geometry);
        for (const material of [node.material].flat()) {
          materials.add(material);
        }
      }
    });
    for (const primitive of made) {
      geometries.add(primitive.geometry);
    }
    for (const geometry of geometries) {
      geometry.dispose();
    }
    for (const material of materials) {
      material.dispose();
    }
    for (const atlas of atlasesOf(root)) {
      const image: unknown = atlas.image;
      atlas.dispose();
      if (image instanceof ImageBitmap) {
        image.close();
      }
    }
  };

const refuser =
  (root: THREE.Object3D, model: string): Refuse =>
  (why, made = []) => {
    releaseOf(root, made)();
    return new Error(`The ${model} ${why}`);
  };

const decoded = <Value>(
  root: THREE.Object3D,
  made: readonly Primitive[],
  value: Value
): Decoded<Value> => ({ release: releaseOf(root, made), value });

const parsed = async (bytes: ArrayBuffer): Promise<GLTF> =>
  await loader.parseAsync(bytes, "");

const moves: Parse<RiderMoves> = async (bytes, url) =>
  movesOf(await parsed(bytes), url);

const rider: Parse<RiderAsset> = async (bytes, url) => {
  const [gltf] = await Promise.all([parsed(bytes), MeshoptSimplifier.ready]);
  const refused = refuser(gltf.scene, `rider model ${url}`);
  const [clip] = gltf.animations;
  const rootBone = gltf.scene.getObjectByName("Root");
  if (!(clip && rootBone)) {
    throw refused("has no poses.");
  }
  const { bones, pelvis, poses } = samplePoses(clip);
  const stand = toGame(rootBone, pelvis.get("rest") ?? new THREE.Vector3());
  const primitives = primitivesOf(gltf.scene, refused);
  const atlases = atlasesOf(gltf.scene);
  if (atlases.length > 1) {
    throw refused(
      `paints from ${atlases.length} atlases; a rider has one.`,
      primitives
    );
  }
  const [atlas = null] = atlases;
  if (atlas && primitives.some(({ slot }) => slot !== ATLAS)) {
    throw refused(
      "paints some parts from colour slots; a textured rider paints every part from its atlas.",
      primitives
    );
  }
  return decoded(gltf.scene, primitives, {
    atlas,
    bones,
    poses,
    primitives,
    scene: gltf.scene,
    standHeight: stand.y,
    url,
  });
};

const partsOf = (
  children: readonly THREE.Object3D[],
  refused: Refuse
): Map<string, readonly Primitive[]> => {
  const byName = new Map<string, readonly Primitive[]>();
  for (const child of children) {
    byName.set(child.name, primitivesOf(child, refused));
  }
  return byName;
};

const parts: Parse<ModelParts> = async (bytes, url) => {
  const gltf = await parsed(bytes);
  const byName = partsOf(
    gltf.scene.children,
    refuser(gltf.scene, `model ${url}`)
  );
  return decoded(gltf.scene, [...byName.values()].flat(), byName);
};

const bike =
  (model: BikeModelId): Parse<BikeModel> =>
  async (bytes, url) => {
    const gltf = await parsed(bytes);
    const refused = refuser(gltf.scene, `bike model ${url}`);
    const byName = partsOf(
      gltf.scene.children.filter((child) => !isFitNode(child)),
      refused
    );
    const primitives = [...byName.values()].flat();
    const fit = fitOf(gltf.scene, model, refused);
    return decoded(gltf.scene, primitives, {
      fit,
      parts: byName,
    });
  };

const whole: Parse<readonly Primitive[]> = async (bytes, url) => {
  const gltf = await parsed(bytes);
  const primitives = primitivesOf(
    gltf.scene,
    refuser(gltf.scene, `model ${url}`)
  );
  return decoded(gltf.scene, primitives, primitives);
};

const CLIP_FPS = 30;
const POSE_ROW_TEXELS = 4;
const WHITE = new THREE.Color("#ffffff");

const framesOf = (clip: THREE.AnimationClip, name: WalkerClipName): number => {
  const counted = Math.round(clip.duration * CLIP_FPS) + 1;
  return walkerClipLoops[name] ? counted - 1 : counted;
};

interface BakedClip {
  readonly clip: THREE.AnimationClip;
  readonly frames: number;
}

const clipsOf = (
  animations: readonly THREE.AnimationClip[],
  refused: (why: string) => Error
) => {
  const baked: BakedClip[] = [];
  let start = 0;
  const slot = (name: WalkerClipName): WalkerClip => {
    const clip = animations.find((each) => each.name === name);
    if (!clip) {
      throw refused(`is missing the ${name} clip.`);
    }
    const frames = framesOf(clip, name);
    const made = { frames, start };
    baked.push({ clip, frames });
    start += frames;
    return made;
  };
  const clips: WalkerClips = {
    browse: slot("browse"),
    fall: slot("fall"),
    flinch: slot("flinch"),
    get_up: slot("get_up"),
    haggle: slot("haggle"),
    lie: slot("lie"),
    run: slot("run"),
    serve: slot("serve"),
    wait: slot("wait"),
    walk: slot("walk"),
  };
  return { baked, clips };
};

const channelOf = (root: THREE.Object3D, track: THREE.KeyframeTrack) => {
  const target = THREE.PropertyBinding.parseTrackName(track.name);
  const Sampler =
    target.propertyName === "quaternion"
      ? THREE.QuaternionLinearInterpolant
      : THREE.LinearInterpolant;
  const size = track.getValueSize();
  const value = new Float32Array(size);
  return {
    node: root.getObjectByName(target.nodeName),
    property: target.propertyName,
    sampler: new Sampler(track.times, track.values, size, value),
    value,
  };
};

const posedBy = (
  root: THREE.Object3D,
  clip: THREE.AnimationClip
): ((time: number) => void) => {
  const channels = clip.tracks.map((track) => channelOf(root, track));
  return (time) => {
    for (const { node, property, sampler, value } of channels) {
      sampler.evaluate(time);
      if (property === "quaternion") {
        node?.quaternion.fromArray(value);
      } else {
        node?.position.fromArray(value);
      }
    }
  };
};

const bakePoses = (
  root: THREE.Object3D,
  skeleton: THREE.Skeleton,
  baked: readonly BakedClip[]
): THREE.DataTexture => {
  const { bones, boneInverses } = skeleton;
  const width = bones.length * POSE_TEXELS_PER_BONE;
  const height = baked.reduce((total, { frames }) => total + frames, 0);
  const values = new Float32Array(width * height * POSE_ROW_TEXELS);
  const matrix = new THREE.Matrix4();
  let write = 0;
  for (const { clip, frames } of baked) {
    const poseAt = posedBy(root, clip);
    for (let frame = 0; frame < frames; frame += 1) {
      poseAt(frame / CLIP_FPS);
      root.updateMatrixWorld(true);
      for (let bone = 0; bone < bones.length; bone += 1) {
        const joint = bones[bone];
        const inverse = boneInverses[bone];
        if (!(joint && inverse)) {
          throw new Error("A walker joint has no bind pose.");
        }
        const { elements } = matrix.multiplyMatrices(
          joint.matrixWorld,
          inverse
        );
        for (let row = 0; row < POSE_TEXELS_PER_BONE; row += 1) {
          for (let column = 0; column < POSE_ROW_TEXELS; column += 1) {
            values[write] = elements[column * POSE_ROW_TEXELS + row] ?? 0;
            write += 1;
          }
        }
      }
    }
  }
  const poses = new THREE.DataTexture(
    values,
    width,
    height,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  poses.minFilter = THREE.NearestFilter;
  poses.magFilter = THREE.NearestFilter;
  poses.needsUpdate = true;
  return poses;
};

const walkers: Parse<WalkerAsset> = async (bytes, url) => {
  const gltf = await parsed(bytes);
  const refused = refuser(gltf.scene, `walker model ${url}`);
  const meshes = walkerBodies.map(({ name }) => {
    const mesh = gltf.scene.getObjectByName(name);
    return mesh && isSkinnedMesh(mesh) ? mesh : null;
  });
  const [first] = meshes;
  const [atlas] = atlasesOf(gltf.scene);
  if (!first || meshes.includes(null)) {
    throw refused("is missing a body.");
  }
  if (!atlas) {
    throw refused("has no palette.");
  }
  atlas.minFilter = THREE.NearestFilter;
  atlas.magFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  const geometries = meshes.map((mesh) =>
    coloured(
      {
        geometry: mesh
          ? fileSpaceGeometry(mesh.geometry, sharedBind(mesh, first))
          : first.geometry,
        slot: ATLAS,
      },
      WHITE,
      0
    )
  );
  const { baked, clips } = clipsOf(gltf.animations, refused);
  const poses = bakePoses(gltf.scene, first.skeleton, baked);
  const release = releaseOf(
    gltf.scene,
    geometries.map((geometry) => ({ geometry, slot: ATLAS }))
  );
  return {
    release: () => {
      poses.dispose();
      release();
    },
    value: { atlas, clips, geometries, poses },
  };
};

export const assetParsers: AssetParsers = {
  bike,
  moves,
  parts,
  rider,
  walkers,
  whole,
};
