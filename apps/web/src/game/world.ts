import type { RaceView } from "@racer/sim/race-view";
import {
  roadHalfWidthAt,
  vergeHalfWidthAt,
  widestVergeAlong,
} from "@racer/track/districts";
import { createRandom } from "@racer/track/random";
import { placeOnTrack } from "@racer/track/track";
import type { Track, TrackPoint, TrackProp } from "@racer/track/track";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import type { Assets } from "./assets.ts";
import { buildBazaar } from "./bazaar.ts";
import { createShading, onFxLayer } from "./cel.ts";
import type { Shading } from "./cel.ts";
import { FRONT_GAP, LONGEST_BLOCK } from "./city-blocks.ts";
import { createCity, KERB_HEIGHT } from "./city.ts";
import type { City } from "./city.ts";
import { createClearance } from "./clearance.ts";
import type { Clearance } from "./clearance.ts";
import { disposeTree } from "./dispose.ts";
import { freeze, KERB_WIDTH, lifted, plant, showWithin } from "./ground.ts";
import type { Stretch } from "./ground.ts";
import { createHazardMarks } from "./hazards.ts";
import { buildJunctions } from "./junctions.ts";
import { lookOf } from "./looks.ts";
import type { Look } from "./looks.ts";
import type { Grade } from "./post.ts";
import {
  buildRibbon,
  districtPieces,
  buildTerrainChunk,
  piecesBesideArms,
} from "./road-strips.ts";
import type { Rail, RailsAt, Span } from "./road-strips.ts";
import {
  paveTexture,
  ROAD_TILE_METRES,
  roadSurfacesOf,
} from "./road-texture.ts";
import { boulderParts, buildRoadside, pineParts } from "./roadside.ts";
import { shadowReachOf } from "./shadow-reach.ts";
import type { ShadowReach } from "./shadow-reach.ts";
import { bannerTexture, chevronTexture } from "./sign-textures.ts";
import { hourOf, skyClock } from "./sky-clock.ts";
import type { SkyClock } from "./sky-clock.ts";
import { buildSky } from "./sky.ts";
import { owned } from "./texture-canvas.ts";
import { createWalkerMarks } from "./walkers.ts";

const CHUNK_LENGTH = 200;
const CHUNK_BEHIND = 260;
const CHUNK_MARGIN = 200;
const SHADOW_SPAN = 70;
export const SHADOW_MAP = 4096;
const SHADOW_AHEAD = 42;
const SHADOW_DISTANCE = 300;
const POLE = "#221a30";

const point: TrackPoint = { heading: 0, slope: 0, x: 0, y: 0, z: 0 };
const placer = new THREE.Object3D();

const joined = (
  geometries: readonly THREE.BufferGeometry[]
): THREE.BufferGeometry | null => {
  const [first, ...rest] = geometries;
  if (!first || rest.length === 0) {
    return first ?? null;
  }
  const merged = mergeGeometries([...geometries]);
  for (const geometry of geometries) {
    geometry.dispose();
  }
  return merged;
};

const walkEdgeAt = (track: Track, s: number): number =>
  widestVergeAlong(track, s - LONGEST_BLOCK, s + LONGEST_BLOCK) +
  FRONT_GAP +
  0.6;

const buildGate = (
  track: Track,
  s: number,
  label: string,
  shading: Shading,
  textures: Set<THREE.Texture>,
  clearance: Clearance
): THREE.Group => {
  const gate = new THREE.Group();
  const span = roadHalfWidthAt(track, s) * 2 + 3;
  const steel = shading.cel(POLE, { rim: 0.6 });
  const posts = [-1, 1].map((side) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7, 0.4), steel);
    post.position.set((side * span) / 2, 3.5, 0);
    post.castShadow = true;
    gate.add(post);
    return post;
  });
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(span, 1.3, 0.3),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color("#ffffff").multiplyScalar(1.4),
      map: owned(textures, bannerTexture(label)),
    })
  );
  banner.position.set(0, 6.4, 0);
  gate.add(banner);
  placeOnTrack(track, s, 0, point);
  gate.position.set(point.x, point.y, point.z);
  gate.rotation.set(0, -point.heading, 0);
  for (const post of posts) {
    clearance.addObject(post);
  }
  return gate;
};

const buildScenery = (
  track: Track,
  shading: Shading,
  textures: Set<THREE.Texture>,
  clearance: Clearance
): THREE.Group => {
  const { look } = shading;
  const scenery = new THREE.Group();
  const city = look.kit === "city";
  const ofKind = (kind: TrackProp["kind"]): TrackProp[] =>
    track.props.filter(
      (prop) =>
        prop.kind === kind &&
        (!city || Math.abs(prop.x) < vergeHalfWidthAt(track, prop.s) + 0.4)
    );

  plant(
    clearance,
    scenery,
    track,
    ofKind("tree"),
    city
      ? [
          {
            geometry: lifted(
              new THREE.CylinderGeometry(0.14, 0.2, 3, 6),
              [0, 1.5, 0]
            ),
            material: shading.cel(look.trunk),
          },
          {
            geometry: lifted(new THREE.IcosahedronGeometry(1.5, 1), [0, 4, 0]),
            material: shading.cel(look.foliage[0]),
          },
          {
            geometry: lifted(
              new THREE.IcosahedronGeometry(1.05, 1),
              [0.5, 5, 0.3]
            ),
            material: shading.cel(look.foliage[1]),
          },
        ]
      : pineParts(shading)
  );
  plant(clearance, scenery, track, ofKind("pole"), [
    {
      geometry: lifted(
        new THREE.CylinderGeometry(0.08, 0.13, 9.2, 8),
        [0, 4.6, 0]
      ),
      material: shading.cel(POLE, { rim: 0.6 }),
    },
    {
      geometry: lifted(new THREE.BoxGeometry(3, 0.12, 0.14), [-1.4, 9.1, 0]),
      material: shading.cel(POLE),
    },
    {
      geometry: lifted(new THREE.BoxGeometry(1.1, 0.09, 0.34), [-2.5, 9, 0]),
      material: shading.glow(look.lamp, 2.2),
    },
  ]);
  plant(
    clearance,
    scenery,
    track,
    ofKind("chevron"),
    [
      {
        geometry: lifted(
          new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6),
          [0, 0.7, 0]
        ),
        material: shading.cel(POLE),
      },
      {
        geometry: lifted(new THREE.PlaneGeometry(1.2, 0.9), [0, 1.6, 0]),
        material: new THREE.MeshBasicMaterial({
          map: owned(textures, chevronTexture()),
          side: THREE.DoubleSide,
        }),
      },
    ],
    true
  );
  plant(
    clearance,
    scenery,
    track,
    ofKind("rock"),
    city
      ? [
          {
            geometry: lifted(
              new THREE.BoxGeometry(1.3, 0.9, 1.3),
              [0, 0.45, 0]
            ),
            material: shading.cel(look.kerb),
          },
          {
            geometry: lifted(
              new THREE.BoxGeometry(1.34, 0.16, 1.34),
              [0, 0.62, 0]
            ),
            material: shading.cel(look.centre),
          },
        ]
      : boulderParts(shading)
  );
  scenery.add(
    buildGate(track, 0, "START", shading, textures, clearance),
    buildGate(track, track.length, "FINISH", shading, textures, clearance)
  );
  return scenery;
};

const buildMountains = (
  look: Look
): THREE.InstancedMesh<THREE.ConeGeometry, THREE.MeshBasicMaterial> => {
  const count = 44;
  const mountains = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1, 1, 5),
    new THREE.MeshBasicMaterial({ color: look.backdrop, fog: false }),
    count
  );
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    const height = 260 + 240 * Math.abs(Math.sin(index * 2.3 + 0.7));
    placer.position.set(
      Math.sin(angle) * 3000,
      height / 2 - 60,
      Math.cos(angle) * 3000
    );
    placer.rotation.set(0, index * 1.7, 0);
    placer.scale.set(420 + 260 * Math.abs(Math.cos(index * 1.1)), height, 420);
    placer.updateMatrix();
    mountains.setMatrixAt(index, placer.matrix);
  }
  mountains.frustumCulled = false;
  return onFxLayer(mountains);
};

interface SunRig {
  readonly light: THREE.DirectionalLight;
  follow: (camera: THREE.Camera) => void;
}

const createSunRig = (shading: Shading, mapSize: number): SunRig => {
  const light = new THREE.DirectionalLight(shading.sun, 1);
  light.castShadow = true;
  light.shadow.mapSize.set(mapSize, mapSize);
  light.shadow.camera.left = -SHADOW_SPAN;
  light.shadow.camera.right = SHADOW_SPAN;
  light.shadow.camera.top = SHADOW_SPAN;
  light.shadow.camera.bottom = -SHADOW_SPAN;
  light.shadow.camera.near = 1;
  light.shadow.camera.far = SHADOW_DISTANCE * 2;
  light.shadow.bias = -0.0008;
  light.shadow.normalBias = 0.04;
  const across = new THREE.Vector3();
  const upward = new THREE.Vector3();
  const texel = (SHADOW_SPAN * 2) / mapSize;
  const forward = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const snapped = new THREE.Vector3();
  return {
    follow(camera) {
      across.set(0, 1, 0).cross(shading.key).normalize();
      upward.copy(shading.key).cross(across).normalize();
      camera.getWorldDirection(forward);
      forward.setY(0).normalize();
      focus.copy(camera.position).addScaledVector(forward, SHADOW_AHEAD);
      focus.y -= 2;
      snapped
        .copy(across)
        .multiplyScalar(Math.round(focus.dot(across) / texel) * texel)
        .addScaledVector(upward, Math.round(focus.dot(upward) / texel) * texel)
        .addScaledVector(shading.key, focus.dot(shading.key));
      light.target.position.copy(snapped);
      light.position
        .copy(snapped)
        .addScaledVector(shading.key, SHADOW_DISTANCE);
      light.target.updateMatrixWorld();
      light.updateMatrixWorld();
      light.shadow.updateMatrices(light);
    },
    light,
  };
};

export interface World {
  readonly scene: THREE.Scene;
  readonly shading: Shading;
  readonly clock: SkyClock;
  readonly shadows: ShadowReach;
  light: (tick: number, pinned: number | null) => boolean;
  follow: (camera: THREE.Camera, s: number, seated?: boolean) => void;
  showRoadLife: (
    view: Pick<RaceView, "hazards" | "pedestrians" | "tick">,
    s: number
  ) => void;
  samples: () => THREE.Group;
  dispose: () => void;
}

export const lightRace = (
  world: Pick<World, "clock" | "light">,
  post: { readonly setLook: (grade: Grade) => void },
  view: Pick<RaceView, "tick">,
  pinned: number | null
): void => {
  if (world.light(view.tick, pinned)) {
    post.setLook(world.clock.hour);
  }
};

export const createWorld = (
  track: Track,
  assets: Pick<Assets, "stalls" | "walkers">,
  shadowMap = SHADOW_MAP
): World => {
  const look = lookOf(track.plan.region);
  const shading = createShading(look);
  const random = createRandom(track.plan.seed + 5);
  const scene = new THREE.Scene();
  const background = new THREE.Color(look.fog);
  scene.background = background;
  const fog = new THREE.Fog(look.fog, look.fogNear, look.fogFar);
  scene.fog = fog;
  const ambient = new THREE.AmbientLight(shading.ambient, 1);
  scene.add(ambient);
  const rig = createSunRig(shading, shadowMap);
  scene.add(rig.light, rig.light.target);
  const stretches: Stretch[] = [];
  const clearance = createClearance();
  const sight = new THREE.Vector3();

  const textures = new Set<THREE.Texture>();
  const roadLooks = new Map(
    [...roadSurfacesOf(random, look, track)].map(([lanes, surface]) => {
      textures.add(surface.map).add(surface.glow);
      const material = shading.cel("#ffffff", {
        emissiveIntensity: 0.9,
        emissiveMap: surface.glow,
        map: surface.map,
      });
      if (look.wet) {
        material.emissive.set("#ffffff");
      }
      const rails: RailsAt = (s) => {
        const half = roadHalfWidthAt(track, s);
        return [
          [-half, 0, (surface.half - half) / (2 * surface.half)],
          [half, 0, (surface.half + half) / (2 * surface.half)],
        ];
      };
      return [lanes, { material, rails }] as const;
    })
  );
  const city: City | null =
    look.kit === "city" ? createCity(track, shading) : null;
  const walkTexture = owned(textures, paveTexture(look));
  const walkMaterial = shading.cel("#ffffff", { map: walkTexture });
  const kerbMaterial = shading.cel(look.kerb);
  const terrainMaterial = shading.cel("#ffffff", { vertexColors: true });

  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    span: Span
  ): void => {
    const mesh = freeze(new THREE.Mesh(geometry, material));
    mesh.receiveShadow = true;
    scene.add(mesh);
    stretches.push({ from: span[0], object: mesh, to: span[1] });
  };

  for (let from = track.startS; from < track.endS; from += CHUNK_LENGTH) {
    const span = [from, Math.min(track.endS, from + CHUNK_LENGTH)] as const;
    for (const { lanes, span: piece } of districtPieces(track, span)) {
      const road = roadLooks.get(lanes);
      if (road) {
        add(
          buildRibbon(track, piece, road.rails, ROAD_TILE_METRES),
          road.material,
          span
        );
      }
    }
    for (const side of [-1, 1]) {
      if (city) {
        const kerb: RailsAt = (s) => {
          const half = roadHalfWidthAt(track, s);
          const rails: Rail[] = [
            [side * half, 0, 0],
            [side * half, KERB_HEIGHT, 0],
            [side * (half + KERB_WIDTH), KERB_HEIGHT, 0],
          ];
          return side > 0 ? rails : rails.toReversed();
        };
        const walk: RailsAt = (s) => {
          const half = roadHalfWidthAt(track, s);
          const edge = walkEdgeAt(track, s);
          const rails: Rail[] = [
            [side * (half + KERB_WIDTH), KERB_HEIGHT, 0],
            [side * edge, KERB_HEIGHT, (edge - half) / 2],
          ];
          return side > 0 ? rails : rails.toReversed();
        };
        const pieces = piecesBesideArms(track, span, side);
        for (const [rails, material] of [
          [kerb, kerbMaterial],
          [walk, walkMaterial],
        ] as const) {
          const ribbon = joined(
            pieces.map((piece) => buildRibbon(track, piece, rails, 2))
          );
          if (ribbon) {
            add(ribbon, material, span);
          }
        }
      } else {
        add(buildTerrainChunk(track, span, side, look), terrainMaterial, span);
      }
    }
  }
  scene.add(freeze(buildScenery(track, shading, textures, clearance)));
  if (track.stalls.length > 0) {
    const bazaar = buildBazaar(track, shading, assets.stalls, clearance);
    scene.add(freeze(bazaar.object));
    stretches.push(bazaar);
  }
  const hazards = createHazardMarks(track, shading);
  scene.add(hazards.group);
  const shadows = shadowReachOf(rig.light);
  const walkers = createWalkerMarks(track, shading, assets.walkers, shadows);
  scene.add(walkers.group);
  const junctions = buildJunctions(track, shading, clearance);
  scene.add(junctions.group);
  stretches.push(...junctions.stretches);
  if (city) {
    scene.add(freeze(city.group));
  } else {
    const dressing = buildRoadside(track, shading, textures, clearance);
    scene.add(freeze(dressing.group));
    stretches.push(...dressing.stretches);
  }

  let lowest = Number.POSITIVE_INFINITY;
  for (const height of track.worldY) {
    lowest = Math.min(lowest, height);
  }
  const plainMaterial = new THREE.MeshBasicMaterial({ color: look.ground });
  const plain = onFxLayer(
    new THREE.Mesh(new THREE.CircleGeometry(4200, 32), plainMaterial)
  );
  plain.rotation.x = -Math.PI / 2;
  plain.position.y = lowest - 24;
  const clock = skyClock(look);
  const sky = buildSky(createRandom(track.plan.seed + 3), clock.hour);
  textures.add(sky.texture);
  const backdrop = buildMountains(look);
  backdrop.visible = city === null;
  scene.add(plain, sky.mesh, backdrop);

  const light = (tick: number, pinned: number | null): boolean => {
    if (!clock.at(pinned ?? hourOf(look.nightTick, tick))) {
      return false;
    }
    const { hour } = clock;
    shading.relight(hour);
    ambient.color.copy(shading.ambient);
    rig.light.color.copy(shading.sun);
    fog.color.copy(hour.fog);
    background.copy(hour.fog);
    plainMaterial.color.copy(hour.ground);
    backdrop.material.color.copy(hour.backdrop);
    sky.setHour(shading.key);
    return true;
  };
  light(0, null);

  return {
    clock,
    dispose() {
      city?.group.removeFromParent();
      city?.dispose();
      hazards.dispose();
      walkers.dispose();
      junctions.dispose();
      disposeTree(scene);
      for (const texture of textures) {
        texture.dispose();
      }
      shading.dispose();
      rig.light.shadow.map?.dispose();
    },
    follow(camera, s, seated = true) {
      plain.position.x = camera.position.x;
      plain.position.z = camera.position.z;
      sky.mesh.position.copy(camera.position);
      backdrop.position.set(camera.position.x, 0, camera.position.z);
      const reach = look.fogFar + CHUNK_MARGIN;
      city?.follow(s, reach);
      showWithin(stretches, s - CHUNK_BEHIND, s + reach);
      if (!seated) {
        sight
          .set(0, 0, -4)
          .applyQuaternion(camera.quaternion)
          .add(camera.position);
      }
      clearance.follow(camera.position, seated ? undefined : sight);
      camera.updateMatrixWorld();
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      rig.follow(camera);
      shading.aim(camera);
    },
    light,
    samples() {
      return city?.samples() ?? new THREE.Group();
    },
    scene,
    shading,
    shadows,
    showRoadLife(view, s) {
      hazards.show(view.hazards, s);
      walkers.show(view.pedestrians, s, view.tick);
      junctions.show(view.tick);
    },
  };
};
