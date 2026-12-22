import { crossHalfWidthOf } from "@racer/track/crossings";
import type { CrossingRule } from "@racer/track/crossings";
import { roadHalfWidthAt } from "@racer/track/districts";
import { roadIds } from "@racer/track/road";
import { roads, trackFor } from "@racer/track/roads";
import { compileTrack, placeOnTrack } from "@racer/track/track";
import type { Track, TrackPoint } from "@racer/track/track";
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { createChaseCamera } from "../src/game/chase-camera.ts";
import { KERB_HEIGHT } from "../src/game/city.ts";
import { placeOnGround } from "../src/game/ground.ts";
import { isInstancedMesh, isMesh } from "../src/game/meshes.ts";
import { createWorld } from "../src/game/world.ts";
import type { World } from "../src/game/world.ts";
import { stubCanvases } from "./canvas-stub.ts";
import { fakeWorldAssets } from "./walker-asset.ts";

interface Instance {
  readonly mesh: THREE.InstancedMesh;
  readonly index: number;
  readonly pose: THREE.Matrix4;
}

const point: TrackPoint = { heading: 0, slope: 0, x: 0, y: 0, z: 0 };
const matrix = new THREE.Matrix4();
const spot = new THREE.Vector3();

const footOf = (track: Track, s: number, x: number): THREE.Vector3 => {
  placeOnGround(track, s, x, point);
  return new THREE.Vector3(point.x, point.y, point.z);
};

const instancesAt = (world: World, foot: THREE.Vector3): Instance[] => {
  const found: Instance[] = [];
  world.scene.traverse((node) => {
    if (!isInstancedMesh(node)) {
      return;
    }
    for (let index = 0; index < node.count; index += 1) {
      node.getMatrixAt(index, matrix);
      if (spot.setFromMatrixPosition(matrix).distanceTo(foot) < 0.001) {
        found.push({ index, mesh: node, pose: matrix.clone() });
      }
    }
  });
  return found;
};

const poseNow = (instance: Instance): THREE.Matrix4 => {
  instance.mesh.getMatrixAt(instance.index, matrix);
  return matrix.clone();
};

const hidden = (instances: readonly Instance[]): boolean[] =>
  instances.map((instance) => poseNow(instance).getMaxScaleOnAxis() === 0);

const intact = (instances: readonly Instance[]): boolean[] =>
  instances.map((instance) => poseNow(instance).equals(instance.pose));

const drawn = (object: THREE.Object3D): boolean =>
  object.visible && (object.parent === null || drawn(object.parent));

const rideTo = (
  world: World,
  track: Track,
  subject: {
    readonly s: number;
    readonly x: number;
    readonly air?: number;
    readonly seated?: boolean;
  }
): THREE.Vector3 => {
  const chase = createChaseCamera();
  chase.update(
    track,
    {
      air: subject.air ?? 0,
      s: subject.s,
      seated: subject.seated ?? true,
      speed: 20,
      tuck: 0,
      x: subject.x,
    },
    1 / 60
  );
  world.follow(chase.camera, subject.s, subject.seated);
  return chase.camera.position.clone();
};

const horizontal = (a: THREE.Vector3, b: THREE.Vector3): number =>
  Math.hypot(a.x - b.x, a.z - b.z);

interface Post {
  readonly mesh: THREE.Mesh;
  readonly vertices: readonly number[];
}

const postsAt = (world: World, track: Track, s: number, x: number): Post[] => {
  placeOnTrack(track, s, x, point);
  const posts: Post[] = [];
  world.scene.traverse((node) => {
    if (
      !isMesh(node) ||
      isInstancedMesh(node) ||
      !node.castShadow ||
      !node.geometry.getIndex()
    ) {
      return;
    }
    const position = node.geometry.getAttribute("position");
    const vertices: number[] = [];
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      spot.fromBufferAttribute(position, vertex).applyMatrix4(node.matrixWorld);
      if (Math.hypot(spot.x - point.x, spot.z - point.z) < 0.2) {
        vertices.push(vertex);
        low = Math.min(low, spot.y);
        high = Math.max(high, spot.y);
      }
    }
    if (high - low > 3) {
      posts.push({ mesh: node, vertices });
    }
  });
  return posts;
};

const standing = ({ mesh, vertices }: Post): boolean => {
  const index = mesh.geometry.getIndex();
  return (
    drawn(mesh) &&
    vertices.every((vertex) => vertex === 0 || index?.getX(vertex) === vertex)
  );
};

describe("the roadside clears the chase camera", () => {
  stubCanvases();

  it("frames a full-height rider above the speedometer at rest and at speed", () => {
    const track = trackFor("breakwater-run");
    for (const speed of [0, 40, 75]) {
      const chase = createChaseCamera();
      chase.resize(1512, 773);
      chase.update(
        track,
        { air: 0, s: 20, seated: true, speed, tuck: 0, x: 0 },
        1
      );
      chase.camera.updateMatrixWorld();
      const helmet = footOf(track, 20, 0);
      helmet.y += 1.85;
      const tyre = footOf(track, 19.25, 0);
      const top = (1 - helmet.project(chase.camera).y) / 2;
      const base = (1 - tyre.project(chase.camera).y) / 2;
      expect(base).toBeLessThan(0.73);
      expect(base - top).toBeGreaterThan(0.28);
      expect(top).toBeGreaterThan(0.34);
    }
  });

  it("hides the chevron, board and post together, on either side of the road, while a rider running wide puts the camera at it, and puts both back once the camera has passed", () => {
    const track = trackFor("slag-row");
    const world = createWorld(track, fakeWorldAssets());
    const right = instancesAt(world, footOf(track, 1700, 9.3));
    const left = instancesAt(world, footOf(track, 310, -9.3));
    const ahead = instancesAt(world, footOf(track, 1712, 9.3));
    expect([right.length, left.length, ahead.length]).toStrictEqual([2, 2, 2]);

    rideTo(world, track, { s: 1706.1012, x: 11.9203 });
    expect([...hidden(right), ...intact(ahead), ...intact(left)]).toStrictEqual(
      [true, true, true, true, true, true]
    );

    rideTo(world, track, { s: 318.4, x: -12.4 });
    expect([...intact(right), ...hidden(left)]).toStrictEqual([
      true,
      true,
      true,
      true,
    ]);

    rideTo(world, track, { s: 338, x: -12.4 });
    expect([...intact(right), ...intact(left)]).toStrictEqual([
      true,
      true,
      true,
      true,
    ]);
    world.dispose();
  });

  it("hides the whole scaled pine whose canopy covers the camera behind a crashed bike, though its foot is 4.6 m from the eye", () => {
    const track = trackFor("ridge-road");
    const world = createWorld(track, fakeWorldAssets());
    const foot = footOf(track, 700.3308, 8.5107);
    const pine = instancesAt(world, foot);
    const across = instancesAt(world, footOf(track, 701.0156, -10.1369));
    expect([pine.length, across.length]).toStrictEqual([3, 3]);

    const eye = rideTo(world, track, { s: 704.88, seated: false, x: 7.7559 });
    expect(horizontal(eye, foot)).toBeGreaterThan(4.5);
    expect([...hidden(pine), ...intact(across)]).toStrictEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);

    rideTo(world, track, { s: 730, x: 2 });
    expect(intact(pine)).toStrictEqual([true, true, true]);
    world.dispose();
  });

  it("clears the sightline to a fallen rider, then restores the pine when the camera closes in", () => {
    const track = trackFor("ridge-road");
    const world = createWorld(track, fakeWorldAssets());
    const foot = footOf(track, 700.3308, 8.5107);
    const pine = instancesAt(world, foot);
    const chase = createChaseCamera();
    const s = 702.5;
    chase.update(
      track,
      { air: 0, s, seated: false, speed: 0, tuck: 0, x: 7.7559 },
      1
    );
    expect(horizontal(chase.camera.position, foot)).toBeGreaterThan(6);
    world.follow(chase.camera, s, false);
    expect(hidden(pine)).toStrictEqual([true, true, true]);
    world.follow(chase.camera, s, true);
    expect(intact(pine)).toStrictEqual([true, true, true]);
    world.dispose();
  });

  it("keeps every signal across the junction drawn while a rider rides the right lane through Harbour Cross", () => {
    const track = trackFor("breakwater-run");
    const world = createWorld(track, fakeWorldAssets());
    const harbour = track.crossings.find(({ id }) => id === "harbour-cross");
    if (!harbour) {
      throw new Error("Breakwater Run has Harbour Cross.");
    }
    const half = roadHalfWidthAt(track, 0);
    const far = [
      ...postsAt(world, track, harbour.s + harbour.stopGap + 0.3, -half - 0.9),
      ...postsAt(
        world,
        track,
        harbour.s - harbour.boxHalfLength - 0.9,
        -half - 1.4
      ),
      ...postsAt(
        world,
        track,
        harbour.s + harbour.boxHalfLength + 0.9,
        half + 1.4
      ),
    ];
    expect(far).toHaveLength(3);
    const lost: number[] = [];
    for (let s = harbour.s - 80; s < harbour.s + 20; s += 2) {
      rideTo(world, track, { s, x: half - 2 });
      if (!far.every(standing)) {
        lost.push(s);
      }
    }
    expect(lost).toStrictEqual([]);
    world.dispose();
  });

  it("runs Harbour Cross's pavement right up to each arm and leaves no gap beside it", () => {
    const track = trackFor("breakwater-run");
    const world = createWorld(track, fakeWorldAssets());
    const harbour = track.crossings.find(({ id }) => id === "harbour-cross");
    if (!harbour) {
      throw new Error("Breakwater Run has Harbour Cross.");
    }
    const ground: THREE.Mesh[] = [];
    world.scene.traverse((node) => {
      if (isMesh(node) && !isInstancedMesh(node)) {
        ground.push(node);
      }
    });
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const surface = (s: number, x: number): string => {
      placeOnTrack(track, s, x, point);
      ray.set(new THREE.Vector3(point.x, point.y + 50, point.z), down);
      const [first] = ray.intersectObjects(ground, false);
      return first && first.point.y > point.y + KERB_HEIGHT / 2
        ? "pavement"
        : "arm";
    };
    const edge = harbour.boxHalfLength;
    const rows = [-1, 1].map((side) => {
      const x = side * (roadHalfWidthAt(track, 0) + 1.5);
      return [
        surface(harbour.s - edge - 0.2, x),
        surface(harbour.s - edge + 0.2, x),
        surface(harbour.s + edge - 0.2, x),
        surface(harbour.s + edge + 0.2, x),
      ];
    });
    expect(rows).toStrictEqual([
      ["pavement", "arm", "arm", "pavement"],
      ["pavement", "arm", "arm", "pavement"],
    ]);
    world.dispose();
  });

  it("lays an open-country junction's arms on the ground rather than under a hillside", () => {
    const rule: CrossingRule = {
      id: "woods-cross",
      lights: null,
      road: {
        arms: "both",
        carsPerMinute: 10,
        laneWidth: 3.4,
        lanesEachWay: 1,
      },
      s: 2100,
      walk: "unmarked",
    };
    const track = compileTrack({
      ...roads["breakwater-run"],
      carriers: [],
      chevrons: [],
      crossings: [rule],
      crowds: [],
      region: "stonepeak",
    });
    const world = createWorld(track, fakeWorldAssets());
    const ground: THREE.Mesh[] = [];
    world.scene.traverse((node) => {
      if (isMesh(node) && !isInstancedMesh(node)) {
        ground.push(node);
      }
    });
    const down = new THREE.Vector3(0, -1, 0);
    const ray = new THREE.Raycaster();
    const buried: string[] = [];
    const [crossing] = track.crossings;
    if (!crossing?.road) {
      throw new Error("The woods junction has a cross road.");
    }
    const width = crossHalfWidthOf(crossing.road);
    for (const side of [-1, 1]) {
      for (let out = 2; out <= 58; out += 4) {
        for (const along of [-width + 0.3, 0, width - 0.3]) {
          placeOnTrack(
            track,
            crossing.s + along,
            side * (roadHalfWidthAt(track, crossing.s) + out),
            point
          );
          ray.set(new THREE.Vector3(point.x, point.y + 200, point.z), down);
          const [first] = ray.intersectObjects(ground, false);
          if (!first || first.point.y > point.y + 0.05) {
            buried.push(`side=${side} out=${out} along=${along}`);
          }
        }
      }
    }
    expect(buried).toStrictEqual([]);
    world.dispose();
  });

  it("hides no planted prop the camera can see while a rider rides a metre inside either edge of any road", () => {
    const seen: string[] = [];
    const view = new THREE.Frustum();
    const viewProjection = new THREE.Matrix4();
    const box = new THREE.Box3();
    for (const roadId of roadIds) {
      const track = trackFor(roadId);
      const world = createWorld(track, fakeWorldAssets());
      const batches: {
        bounds: THREE.Box3;
        mesh: THREE.InstancedMesh;
        poses: Float32Array;
      }[] = [];
      world.scene.traverse((node) => {
        if (!isInstancedMesh(node)) {
          return;
        }
        node.geometry.computeBoundingBox();
        if (node.geometry.boundingBox) {
          batches.push({
            bounds: node.geometry.boundingBox,
            mesh: node,
            poses: Float32Array.from(node.instanceMatrix.array),
          });
        }
      });
      for (const side of [1, -1]) {
        const chase = createChaseCamera();
        chase.camera.aspect = 1512 / 860;
        chase.camera.updateProjectionMatrix();
        for (let s = 30; s < track.length - 30; s += 2) {
          const x = side * (roadHalfWidthAt(track, s) - 1);
          chase.update(
            track,
            { air: 0, s, seated: true, speed: 40, tuck: 0, x },
            1 / 60
          );
          world.follow(chase.camera, s);
          chase.camera.updateMatrixWorld();
          view.setFromProjectionMatrix(
            viewProjection.multiplyMatrices(
              chase.camera.projectionMatrix,
              chase.camera.matrixWorldInverse
            )
          );
          for (const { bounds, mesh, poses } of batches) {
            const now = mesh.instanceMatrix.array;
            for (let index = 0; index < mesh.count; index += 1) {
              if (now[index * 16] === 0 && now[index * 16 + 5] === 0) {
                box
                  .copy(bounds)
                  .applyMatrix4(matrix.fromArray(poses, index * 16));
                if (view.intersectsBox(box)) {
                  seen.push(`${roadId} s=${s} x=${x}`);
                }
              }
            }
          }
        }
      }
      world.dispose();
    }
    expect(seen).toStrictEqual([]);
  });
});
