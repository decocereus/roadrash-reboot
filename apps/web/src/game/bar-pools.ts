import {
  BAR_STOOL_ROW,
  FURNITURE,
  GARAGE_PLINTH,
  MEZZANINE,
  PLINTH,
  ROOM,
} from "@racer/sim/lobby-floor";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { GARAGE_LAMPS, LAMP_SPOTS } from "./bar-room.ts";
import { onFxLayer } from "./cel.ts";
import { CYAN, MAGENTA, ORANGE } from "./looks.ts";

const POOL_HEIGHT = 0.015;

type Quad = readonly [
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
];

const quad = (
  corners: Quad,
  colour: string,
  strength: number,
  y = POOL_HEIGHT
): THREE.BufferGeometry => {
  const positions = new Float32Array(corners.flatMap(([x, z]) => [x, y, z]));
  const tint = new THREE.Color(colour).multiplyScalar(strength);
  const colours = new Float32Array([
    ...tint.toArray(),
    ...tint.toArray(),
    ...tint.toArray(),
    ...tint.toArray(),
  ]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  geometry.setIndex([0, 2, 1, 0, 3, 2]);
  return geometry;
};

const rect = (
  x: number,
  z: number,
  width: number,
  depth: number,
  colour: string,
  strength: number
): THREE.BufferGeometry =>
  quad(
    [
      [x - width / 2, z - depth / 2],
      [x + width / 2, z - depth / 2],
      [x + width / 2, z + depth / 2],
      [x - width / 2, z + depth / 2],
    ],
    colour,
    strength
  );

const spill = (
  x: number,
  z: number,
  width: number,
  depth: number,
  colour: string,
  strength: number,
  skew = 0
): THREE.BufferGeometry => {
  const geometry = new THREE.PlaneGeometry(2, 2, 8, 6);
  geometry.deleteAttribute("uv");
  geometry.deleteAttribute("normal");
  const positions = geometry.getAttribute("position");
  const colours = new Float32Array(positions.count * 3);
  const tint = new THREE.Color(colour).multiplyScalar(strength);
  for (let vertex = 0; vertex < positions.count; vertex += 1) {
    const u = positions.getX(vertex);
    const v = -positions.getY(vertex);
    const weight = Math.max(0, 1 - u * u - v * v) ** 3;
    positions.setXYZ(
      vertex,
      x + (u * width) / 2 + skew * v,
      POOL_HEIGHT,
      z + (v * depth) / 2
    );
    colours[vertex * 3] = tint.r * weight;
    colours[vertex * 3 + 1] = tint.g * weight;
    colours[vertex * 3 + 2] = tint.b * weight;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  return geometry;
};

const lampPools = (): THREE.BufferGeometry[] => [
  ...LAMP_SPOTS.map(([x, z]) => spill(x, z, 8.2, 4.6, "#ffbb83", 0.057, 0.7)),
  ...FURNITURE.tables.map(([x, z]) => spill(x, z, 3.6, 3, "#ffa248", 0.125)),
];

const neonPools = (): THREE.BufferGeometry[] => {
  const { count, firstX, spacing, z } = BAR_STOOL_ROW;
  const pools = [
    spill(-5, FURNITURE.counterZ + 0.55, 18, 2.9, ORANGE, 0.21),
    spill(ROOM.doorCentre, -8.6, 10, 4.4, MAGENTA, 0.105),
    spill(1.14, -4.1, 1.6, 4.8, "#ff993c", 0.28, 0.18),
  ];
  for (let i = 0; i <= count; i += 1) {
    const x = firstX + (i - 0.5) * spacing;
    pools.push(
      spill(x, z - 0.19, 2.65, 2.7, "#ff8b33", 0.24, 0.36),
      spill(x, z - 0.33, 0.84, 2.1, "#ffbe54", 0.16, 0.23)
    );
  }
  for (const { x, z: centreZ, radius } of [PLINTH, GARAGE_PLINTH]) {
    const ring = new THREE.RingGeometry(radius + 0.17, radius + 0.78, 64, 2);
    ring.rotateX(-Math.PI / 2);
    ring.deleteAttribute("uv");
    ring.deleteAttribute("normal");
    const positions = ring.getAttribute("position");
    const colours = new Float32Array(positions.count * 3);
    const tint = new THREE.Color(CYAN);
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      const distance = Math.hypot(
        positions.getX(vertex),
        positions.getZ(vertex)
      );
      const strength =
        0.095 * Math.max(0, (radius + 0.78 - distance) / 0.61) ** 3;
      colours[vertex * 3] = tint.r * strength;
      colours[vertex * 3 + 1] = tint.g * strength;
      colours[vertex * 3 + 2] = tint.b * strength;
    }
    ring.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    ring.translate(x, POOL_HEIGHT, centreZ);
    pools.push(ring);
  }
  return pools;
};

const wallWash = (
  x: number,
  z: number,
  width: number,
  top: number,
  colour: string,
  strength: number
): THREE.BufferGeometry => {
  const geometry = quad(
    [
      [x, z - width / 2],
      [x, z + width / 2],
      [x, z + width / 2],
      [x, z - width / 2],
    ],
    colour,
    strength
  );
  const positions = geometry.getAttribute("position");
  const colours = geometry.getAttribute("color");
  for (const [vertex, y, share] of [
    [0, top, 1],
    [1, top, 1],
    [2, 0, 0.2],
    [3, 0, 0.2],
  ] as const) {
    positions.setY(vertex, y);
    colours.setXYZ(
      vertex,
      colours.getX(vertex) * share,
      colours.getY(vertex) * share,
      colours.getZ(vertex) * share
    );
  }
  return geometry;
};

const garagePools = (): THREE.BufferGeometry[] => [
  ...GARAGE_LAMPS.flatMap(([x, z]) => [
    spill(x, z, 7.6, 6.7, "#fa6262", 0.17, 0.9),
    spill(x - 0.3, z, 5.6, 2.4, "#ffab70", 0.17, 0.58),
    wallWash(ROOM.rightX - 0.13, z, 5, MEZZANINE.y - 0.3, ORANGE, 0.2),
  ]),
  spill(3.3, GARAGE_PLINTH.z, 5, 2.4, "#ff9544", 0.18),
  spill(10.4, GARAGE_PLINTH.z, 6.5, 5.6, "#c06cba", 0.14),
  spill(10.45, -3.8, 6.1, 1.4, "#ff9a52", 0.21),
  spill(10.35, -4.22, 6.2, 0.34, "#ffad71", 0.17),
  spill(10.35, -3.3, 6.2, 0.42, "#ff964d", 0.15),
];

const windowShafts = (): THREE.BufferGeometry[] => {
  const shafts: THREE.BufferGeometry[] = [];
  for (let z = -8; z < 10; z += 4) {
    const from = ROOM.leftX + 0.2;
    shafts.push(
      quad(
        [
          [from, z + 0.2],
          [from, z + 3.7],
          [from + 11, z + 7.1],
          [from + 11, z + 3.6],
        ],
        ORANGE,
        0.032
      )
    );
  }
  return shafts;
};

const nightSheen = (): THREE.BufferGeometry[] => {
  const shafts: THREE.BufferGeometry[] = [];
  for (let z = -8; z < 10; z += 4) {
    shafts.push(
      quad(
        [
          [ROOM.leftX + 0.2, z + 0.2],
          [ROOM.leftX + 0.2, z + 3.7],
          [ROOM.leftX + 5, z + 3.7],
          [ROOM.leftX + 5, z + 0.2],
        ],
        "#3a56d8",
        0.055
      )
    );
  }
  return shafts;
};

const additive = (): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    vertexColors: true,
  });

interface BarPool {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
}

const poolMesh = (parts: readonly THREE.BufferGeometry[]): BarPool => {
  const material = additive();
  const merged = mergeGeometries([...parts]);
  for (const part of parts) {
    part.dispose();
  }
  const mesh = onFxLayer(new THREE.Mesh(merged, material));
  mesh.renderOrder = 1;
  return { material, mesh };
};

export interface BarPools {
  readonly group: THREE.Group;
  readonly setTime: (time: number, neon: number) => void;
  readonly sweep: (x: number, z: number, strength: number) => void;
  readonly dispose: () => void;
}

export const createPools = (): BarPools => {
  const group = new THREE.Group();
  const steady = poolMesh([...lampPools(), ...neonPools(), ...garagePools()]);
  const dusk = poolMesh(windowShafts());
  const night = poolMesh(nightSheen());
  const lights = poolMesh([rect(0, 0, 8, 2.4, "#fff2c8", 0.24)]);
  group.add(steady.mesh, dusk.mesh, night.mesh, lights.mesh);
  lights.mesh.visible = false;
  return {
    dispose() {
      for (const each of [steady, dusk, night, lights]) {
        each.mesh.geometry.dispose();
        each.material.dispose();
      }
    },
    group,
    setTime(time, neon) {
      steady.material.color.setScalar(neon);
      dusk.material.color.setScalar(Math.max(0, 1 - time * 1.6));
      night.material.color.setScalar(time);
    },
    sweep(x, z, strength) {
      lights.mesh.visible = strength > 0;
      lights.mesh.position.set(x, 0, z);
      lights.material.color.setScalar(strength);
    },
  };
};
