import {
  BAR_STOOL_ROW,
  FURNITURE,
  GARAGE_PLINTH,
  PLINTH,
  ROOM,
  TABLE_STOOLS,
} from "@racer/sim/lobby-floor";
import type { Plinth } from "@racer/sim/lobby-floor";

import type { Kit } from "./bar-kit.ts";
import { CYAN, MAGENTA, ORANGE, RED, YELLOW } from "./looks.ts";

const WOOD = "#5c3142";
const WOOD_DARK = "#3f2234";
const LEATHER = "#b22844";
const LEATHER_DARK = "#7c1b38";
const SHELF = "#2b1a3a";
const STEEL = "#4d3f63";
const METAL = "#8a86a8";
const AMBER = "#ffc66b";
const BOTTLES = [
  YELLOW,
  CYAN,
  MAGENTA,
  ORANGE,
  "#7bff9e",
  RED,
  "#ffe9c7",
] as const;

const pickOf = <Item>(items: readonly Item[], index: number, fallback: Item) =>
  items[index % items.length] ?? fallback;

const bottleShelves = (glow: Kit): void => {
  const z = ROOM.backZ + 0.32;
  let index = 0;
  for (const y of [1.2, 1.95, 2.7, 3.45]) {
    for (let x = -11.4; x < -0.9; x += 0.34) {
      if ((index * 7) % 11 !== 3) {
        const colour = pickOf(BOTTLES, index * 3 + (index % 4), YELLOW);
        glow.pole([x, y + 0.2, z], [0.05, 0.08], 0.36, colour, {
          open: true,
          sides: 6,
          strength: 0.85,
        });
        glow.pole([x, y + 0.45, z], [0.025, 0.03], 0.14, colour, {
          open: true,
          sides: 5,
          strength: 0.85,
        });
      }
      index += 1;
    }
  }
};

const backBar = (kit: Kit, glow: Kit): void => {
  const z = ROOM.backZ + 0.32;
  kit.box([-6.2, 2.4, ROOM.backZ + 0.08], [11.4, 4.8, 0.16], "#1d1029");
  for (const y of [1.2, 1.95, 2.7, 3.45]) {
    kit.box([-6.2, y, z], [11, 0.06, 0.5], SHELF);
    glow.box([-6.2, y - 0.05, z + 0.26], [10.8, 0.03, 0.03], YELLOW, {
      strength: 1.7,
    });
  }
  kit.box([-6.2, 0.45, z + 0.05], [11.4, 0.9, 0.7], WOOD_DARK);
  kit.box([-6.2, 4.75, -8.1], [11.8, 0.7, 2.1], "#2f1c3f");
  glow.box([-6.2, 4.36, -7.06], [11.7, 0.07, 0.05], MAGENTA, { strength: 2.8 });
  glow.box([-6.2, 5.12, -7.06], [11.7, 0.05, 0.05], YELLOW, { strength: 2 });
  bottleShelves(glow);
};

const counter = (kit: Kit, glow: Kit): void => {
  const front = FURNITURE.counterZ;
  kit.box([-5, 0.55, front], [11, 1.1, 0.9], WOOD);
  for (let bay = 0; bay < 10; bay += 1) {
    const x = -9.95 + bay * 1.1;
    kit.panel([x, 0.58, front + 0.451], [1.078, 0.84], "#292332");
    kit.facet(
      [x - 0.51, 0.19, front + 0.454, "#43363a", 0.85],
      [x + 0.51, 0.19, front + 0.454, "#43363a", 0.95],
      [x + 0.51, 0.96, front + 0.454, "#966444", 1.05],
      [x - 0.51, 0.96, front + 0.454, "#966444", 1.2]
    );
    for (const dx of [-0.45, 0.45]) {
      for (const y of [0.25, 0.9]) {
        kit.panel([x + dx, y, front + 0.458], [0.032, 0.032], "#f6cd90");
      }
    }
  }
  kit.box([-5, 1.16, front], [11.3, 0.1, 1.15], "#b0623f");
  kit.box([0.25, 0.55, -6.2], [0.9, 1.1, 3.8], WOOD);
  kit.box([0.25, 1.16, -6.2], [1.15, 0.1, 4.1], "#b0623f");
  glow.box([-5, 1.09, front + 0.58], [11.3, 0.05, 0.03], AMBER, {
    strength: 3,
  });
  glow.box([-5, 0.1, front + 0.47], [11, 0.05, 0.03], ORANGE, {
    strength: 2.2,
  });
  glow.box([0.84, 1.09, -6.2], [0.03, 0.05, 4.1], YELLOW, { strength: 3 });
  for (const x of [
    FURNITURE.taps.x - 0.25,
    FURNITURE.taps.x,
    FURNITURE.taps.x + 0.25,
  ]) {
    kit.pole([x, 1.5, front], [0.03, 0.04], 0.6, METAL);
    glow.pole([x, 1.86, front], [0.05, 0.03], 0.14, AMBER, { strength: 1.3 });
  }
  kit.box([FURNITURE.taps.x, 1.3, front], [0.9, 0.14, 0.2], METAL);
  const { count, firstX, spacing, z } = BAR_STOOL_ROW;
  for (let seat = 0; seat < count; seat += 1) {
    const x = firstX + seat * spacing;
    kit.pole([x, 0.4, z], [0.065, 0.082], 0.8, METAL, { open: true, sides: 8 });
    kit.pole([x, 0.107, z], [0.087, 0.12], 0.096, STEEL, {
      open: true,
      sides: 8,
    });
    kit.pole([x, 0.765, z], [0.22, 0.13], 0.055, STEEL, {
      open: true,
      sides: 12,
    });
    kit.pole([x, 0.91, z], [0.21, 0.25], 0.026, "#fa5750", { sides: 14 });
    kit.pole([x, 0.84, z], [0.25, 0.23], 0.13, "#c62538", {
      sides: 14,
    });
    kit.pole([x, 0.03, z], [0.2, 0.22], 0.06, METAL, { sides: 10 });
  }
};

const booth = (kit: Kit, glow: Kit, z: number): void => {
  const x = ROOM.leftX + 1.3;
  for (const offset of [-1.25, 1.25]) {
    kit.box([x, 0.25, z + offset], [2, 0.5, 0.8], LEATHER_DARK);
    kit.box([x, 0.55, z + offset], [2, 0.14, 0.82], LEATHER);
    kit.box(
      [x, 0.95, z + offset + (offset > 0 ? 0.42 : -0.42)],
      [2, 1.1, 0.28],
      LEATHER
    );
  }
  kit.box([x, 0.76, z], [1.5, 0.08, 1.1], "#3a2838");
  kit.pole([x, 0.38, z], [0.08, 0.1], 0.72, WOOD_DARK);
  glow.box([x, 0.92, z], [0.2, 0.24, 0.2], AMBER, { strength: 2 });
};

const roundTable = (kit: Kit, glow: Kit, x: number, z: number): void => {
  kit.pole([x, 0.55, z], [0.05, 0.06], 1.1, STEEL, { sides: 8 });
  kit.pole([x, 1.12, z], [0.62, 0.62], 0.06, "#3a2838", { sides: 18 });
  kit.pole([x, 0.03, z], [0.3, 0.32], 0.06, STEEL);
  glow.box([x, 1.3, z], [0.2, 0.3, 0.2], AMBER, { strength: 2 });
  for (const [dx, dz] of TABLE_STOOLS) {
    kit.pole([x + dx, 0.38, z + dz], [0.04, 0.05], 0.76, STEEL, { sides: 6 });
    kit.pole([x + dx, 0.8, z + dz], [0.23, 0.21], 0.12, "#c62538", {
      sides: 12,
    });
  }
};

const poolTable = (kit: Kit, glow: Kit): void => {
  const { x, z } = FURNITURE.pool;
  kit.box([x, 0.02, z], [6.2, 0.04, 4.8], "#632039");
  for (const side of [-1, 1]) {
    kit.panel([x, 0.044, z + side * 2.33], [6.06, 0.026], "#dc8940", {
      tilt: -Math.PI / 2,
    });
    kit.panel([x + side * 3.03, 0.044, z], [0.026, 4.66], "#dc8940", {
      tilt: -Math.PI / 2,
    });
    for (const dx of [-1.83, 0, 1.83]) {
      kit.pole(
        [x + dx, 0.897, z + side * 1.015],
        [0.113, 0.115],
        0.114,
        "#1b1420",
        { sides: 10 }
      );
    }
    for (const dx of [-1.38, -0.92, -0.46, 0.46, 0.92, 1.38]) {
      kit.panel([x + dx, 0.954, z + side * 1.1], [0.033, 0.033], "#ffdc91", {
        tilt: -Math.PI / 2,
        yaw: Math.PI / 4,
      });
    }
    kit.box([x, 0.882, z + side * 0.981], [3.6, 0.085, 0.046], "#0f716c");
  }
  kit.box([x, 0.62, z], [4.1, 0.34, 2.4], "#3c2230");
  kit.box([x, 0.82, z], [3.7, 0.04, 2], "#1aa59a");
  for (const [dx, dz, w, d] of [
    [0, -1.1, 3.7, 0.2],
    [0, 1.1, 3.7, 0.2],
    [-1.95, 0, 0.2, 2.4],
    [1.95, 0, 0.2, 2.4],
  ] as const) {
    kit.box([x + dx, 0.88, z + dz], [w, 0.14, d], "#9a4b34");
  }
  for (const [dx, dz] of [
    [-1.7, -0.9],
    [1.7, -0.9],
    [-1.7, 0.9],
    [1.7, 0.9],
  ] as const) {
    kit.box([x + dx, 0.24, z + dz], [0.34, 0.5, 0.34], "#2d1824");
  }
  for (const [dx, dz, colour] of [
    [0.4, 0.2, MAGENTA],
    [0.9, -0.3, YELLOW],
    [-0.9, 0.1, "#ffffff"],
    [1.05, 0.25, ORANGE],
  ] as const) {
    kit.ball([x + dx, 0.91, z + dz], 0.07, colour);
  }
  kit.box([x - 0.2, 0.92, z + 0.5], [1.5, 0.03, 0.03], "#e0c090", {
    yaw: 0.25,
  });
  glow.box([x, 0.47, z + 1.22], [4, 0.04, 0.03], YELLOW, { strength: 2.4 });
  glow.box([x, 0.47, z - 1.22], [4, 0.04, 0.03], YELLOW, { strength: 2.4 });
};

const reflection = (u: number): number => {
  const streak = (centre: number, width: number): number =>
    Math.max(0, 1 - Math.abs(u - centre) / width) ** 2;
  return (
    0.76 +
    0.4 * streak(-0.5, 1.4) +
    1.7 * streak(-0.74, 0.2) +
    1.06 * streak(-0.19, 0.12) +
    0.86 * streak(0.56, 0.21) +
    0.5 * streak(0.91, 0.08)
  );
};

const deck = (kit: Kit, stand: Plinth, radius: number): void => {
  const { x, z, height } = stand;
  const garage = stand === GARAGE_PLINTH;
  const colour = garage ? "#716b73" : "#e29740";
  const angle = garage ? 0.68 : 0.24;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const edge = (i: number, side: number) => {
    const u = -Math.cos((i * Math.PI) / 64);
    const v = side * Math.sin((i * Math.PI) / 64);
    return [
      x + radius * (c * u - s * v),
      height,
      z + radius * (s * u + c * v),
      colour,
      reflection(u) * (1 - 0.26 * v),
    ] as const;
  };
  kit.facet(edge(0, 1), edge(1, 1), edge(1, -1));
  for (let i = 1; i < 63; i += 1) {
    kit.facet(edge(i, -1), edge(i, 1), edge(i + 1, 1), edge(i + 1, -1));
  }
  kit.facet(edge(63, -1), edge(63, 1), edge(64, 1));
  if (!garage) {
    for (const offset of [-1.38, 0, 1.38]) {
      const half = Math.sqrt(radius * radius - offset * offset) - 0.015;
      kit.panel([x, height + 0.002, z + offset], [half * 2, 0.014], "#83471e", {
        tilt: -Math.PI / 2,
      });
      kit.panel(
        [x, height + 0.002, z + offset + 0.014],
        [half * 2, 0.012],
        "#ffcd67",
        { tilt: -Math.PI / 2 }
      );
    }
    return;
  }
  const pitch = 0.087;
  const count = Math.ceil(radius / pitch);
  for (let row = -count; row <= count; row += 1) {
    for (let column = -count; column <= count; column += 1) {
      const u = column * pitch;
      const v = row * pitch;
      if (Math.hypot(u, v) > radius - 0.05) {
        continue;
      }
      const cx = x + c * u - s * v;
      const cz = z + s * u + c * v;
      const light = reflection(u / radius) * (1 - (0.26 * v) / radius);
      const tooth = (along: number, across: number, tint: string) => {
        const direction = (column + row) % 2 === 0 ? 1 : -1;
        const dx = along - direction * across;
        const dz = along * direction + across;
        return [
          cx + c * dx - s * dz,
          height + 0.003,
          cz + s * dx + c * dz,
          tint,
          light,
        ] as const;
      };
      kit.facet(
        tooth(-0.033, 0, colour),
        tooth(0, 0.011, "#302b39"),
        tooth(0.033, 0, colour),
        tooth(0, -0.011, "#b0a59e")
      );
    }
  }
};

const rim = (kit: Kit, glow: Kit, stand: Plinth): void => {
  const { x, z, height, radius } = stand;
  const garage = stand === GARAGE_PLINTH;
  const segments = 64;
  for (let i = 0; i < segments; i += 1) {
    const angle = (i * 2 * Math.PI) / segments;
    const next = ((i + 1) * 2 * Math.PI) / segments;
    const joint = i % 4 === 3;
    const shine =
      0.7 + 0.65 * Math.cos(angle * 3) ** 4 + 0.22 * Math.sin(angle * 7) ** 2;
    const band = (
      batch: Kit,
      inner: number,
      y: number,
      outer: number,
      top: number,
      colour: string,
      strength: number,
      gap = 0
    ): void => {
      const point = (a: number, r: number, h: number) =>
        [
          x + (radius + r) * Math.sin(a),
          h,
          z + (radius + r) * Math.cos(a),
          colour,
          strength,
        ] as const;
      batch.facet(
        point(angle, inner, y),
        point(next - gap, inner, y),
        point(next - gap, outer, top),
        point(angle, outer, top)
      );
      if (gap > 0 && batch === kit) {
        const seam = (a: number, r: number, h: number) =>
          [
            x + (radius + r) * Math.sin(a),
            h,
            z + (radius + r) * Math.cos(a),
            "#331d20",
            1,
          ] as const;
        batch.facet(
          seam(next - gap, inner, y),
          seam(next, inner, y),
          seam(next, outer, top),
          seam(next - gap, outer, top)
        );
      }
    };
    band(kit, 0.19, 0, 0.19, 0.166, "#1e1b28", 1);
    band(kit, 0.19, 0.166, 0.155, 0.201, "#868697", shine);
    band(kit, 0.155, 0.201, -0.036, 0.201, "#383847", shine);
    band(kit, -0.036, 0.201, -0.036, 0.31, "#111320", 1);
    band(
      glow,
      -0.031,
      0.219,
      -0.031,
      0.275,
      CYAN,
      i % 4 === 0 ? 1.7 : 2.55,
      0.002
    );
    band(
      kit,
      0.005,
      0.299,
      -0.024,
      height - 0.012,
      garage ? "#ed6a1a" : "#393644",
      shine
    );
    band(kit, -0.024, height - 0.012, -0.038, height, "#ffb03d", shine);
    band(
      kit,
      -0.038,
      height,
      -0.21,
      height,
      garage ? "#fa821b" : "#eda343",
      shine,
      joint ? 0.007 : 0
    );
    band(kit, -0.21, height, -0.225, height, "#ffcc78", shine);
    band(kit, -0.225, height, -0.26, height - 0.004, "#201a27", 1);
    if (i % 8 < 6) {
      band(kit, 0.53, 0.006, 0.46, 0.006, "#db9031", 0.85);
    }
    if (i % 4 === 1) {
      const yaw = next;
      const radial = (r: number, h: number) =>
        [
          x + (radius + r) * Math.sin(yaw),
          h,
          z + (radius + r) * Math.cos(yaw),
        ] as const;
      kit.panel(radial(0.193, 0.094), [0.37, 0.074], "#090914", { yaw });
      kit.panel(
        radial(0.195, 0.098),
        [0.32, 0.036],
        i % 8 === 1 ? "#f57b14" : "#554e5f",
        { yaw }
      );
      for (const [r, y, colour] of [
        [0.054, 0.004, "#191724"],
        [0.037, 0.007, "#aea6a1"],
        [0.017, 0.01, "#211e29"],
      ] as const) {
        const [bx, by, bz] = radial(-0.35, height + y);
        const point = (a: number) =>
          [
            bx + Math.sin(a) * r,
            by,
            bz + Math.cos(a) * r,
            colour,
            shine,
          ] as const;
        for (let j = 0; j < 6; j += 1) {
          kit.facet(
            [bx, by, bz, colour, shine],
            point((j * Math.PI) / 3),
            point(((j + 1) * Math.PI) / 3)
          );
        }
      }
    }
  }
};

const plinth = (kit: Kit, glow: Kit, stand: Plinth): void => {
  deck(kit, stand, stand.radius - 0.25);
  rim(kit, glow, stand);
};

const railing = (kit: Kit, glow: Kit): void => {
  for (let x = -6.5; x < 0; x += 1.4) {
    kit.box([x, 0.55, 10.6], [0.07, 1.1, 0.07], "#1f132c");
  }
  kit.box([-3.2, 1.12, 10.6], [6.6, 0.09, 0.09], "#1f132c");
  glow.box([-3.2, 1.2, 10.6], [6.6, 0.04, 0.04], YELLOW, { strength: 2.2 });
};

const planter = (kit: Kit, x: number, z: number): void => {
  kit.box([x, 0.4, z], [0.9, 0.8, 0.9], "#34204a");
  for (let leaf = 0; leaf < 7; leaf += 1) {
    const yaw = leaf * 0.9;
    kit.box(
      [x + Math.sin(yaw) * 0.32, 1.25, z + Math.cos(yaw) * 0.32],
      [0.14, 1.1, 0.03],
      leaf % 2 === 0 ? "#2f6a5a" : "#3f8a6a",
      { tilt: 0.35, yaw }
    );
  }
};

export const buildProps = (kit: Kit, glow: Kit): void => {
  backBar(kit, glow);
  counter(kit, glow);
  for (const z of FURNITURE.booths) {
    booth(kit, glow, z);
  }
  for (const [x, z] of FURNITURE.tables) {
    roundTable(kit, glow, x, z);
  }
  poolTable(kit, glow);
  plinth(kit, glow, PLINTH);
  plinth(kit, glow, GARAGE_PLINTH);
  railing(kit, glow);
  for (const [x, z] of FURNITURE.planters) {
    planter(kit, x, z);
  }
};
