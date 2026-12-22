import { roadHalfOf } from "@racer/track/districts";
import type { LaneCount } from "@racer/track/districts";
import type { Random } from "@racer/track/random";
import type { Track } from "@racer/track/track";
import type * as THREE from "three";

import { CYAN, MAGENTA, YELLOW } from "./looks.ts";
import type { Look } from "./looks.ts";
import { FULL_TURN, pick, sheet, textureOf } from "./texture-canvas.ts";
import type { Lit } from "./texture-canvas.ts";

const ROAD_TILE = 1024;
export const ROAD_TILE_METRES = 24;
const ROAD_TEXELS = 512;
const ROAD_TEXELS_WIDE = 1024;
const ROAD_TEXELS_PER_METRE = ROAD_TILE / ROAD_TILE_METRES;
const DASH_METRES = 3;
const DASH_PERIOD_METRES = 8;

export interface RoadSurface extends Lit {
  readonly half: number;
}

const asphalt = (
  context: CanvasRenderingContext2D,
  random: Random,
  look: Look,
  width: number
): void => {
  context.fillStyle = look.road;
  context.fillRect(0, 0, width, ROAD_TILE);
  if (look.kit === "city" && !look.wet) {
    context.fillStyle = "rgba(20,15,39,.26)";
    context.fillRect(0, 0, width, ROAD_TILE);
  }
  const density = width / ROAD_TEXELS;
  for (let patch = 0; patch < 6 * density; patch += 1) {
    const wide = 32 + random() * 68;
    const long = 50 + random() * 170;
    const left = random() * (width - wide);
    const top = random() * (ROAD_TILE - long);
    context.fillStyle = "rgba(19,13,33,.12)";
    context.fillRect(left, top, wide, long);
    if (patch % 3 === 0) {
      context.strokeStyle = "rgba(18,10,28,.58)";
      context.lineWidth = 1.3;
      context.strokeRect(left, top, wide, long);
      context.fillStyle = "rgba(255,183,131,.23)";
      context.fillRect(left + 1, top + 1, wide * 0.7, 0.8);
    }
  }
  for (const [tone, count, size] of [
    ["rgba(21,11,28,.15)", 3000, 2.5],
    ["rgba(255,210,164,.15)", 6500, 1],
    ["rgba(14,9,29,.28)", 9000, 1],
  ] as const) {
    context.fillStyle = tone;
    for (let grain = 0; grain < count * density; grain += 1) {
      context.fillRect(
        Math.floor(random() * width),
        Math.floor(random() * ROAD_TILE),
        size,
        size
      );
    }
  }
};

const sealCracks = (
  context: CanvasRenderingContext2D,
  random: Random,
  width: number
): void => {
  for (let crack = 0; crack < (7 * width) / ROAD_TEXELS; crack += 1) {
    const across = crack % 3 === 0;
    let x = random() * width;
    let y = random() * (ROAD_TILE - 260) + 30;
    const drift = random() - 0.5;
    context.beginPath();
    context.moveTo(x, y);
    for (let step = 0; step < 18; step += 1) {
      const along = 4 + random() * 9;
      const jog = (random() - 0.5) * 7 + drift * along;
      x += across ? along : jog;
      y += across ? jog : along;
      context.lineTo(x, y);
    }
    context.strokeStyle = "rgba(23,10,30,.17)";
    context.lineWidth = 2.6;
    context.stroke();
    context.strokeStyle = "rgba(14,8,23,.54)";
    context.lineWidth = 0.85;
    context.stroke();
  }
};

const tyreWear = (
  context: CanvasRenderingContext2D,
  centre: number,
  scale: number
): void => {
  const edge = centre - 1.5 * scale;
  const wear = context.createLinearGradient(edge, 0, centre + 1.5 * scale, 0);
  wear.addColorStop(0, "rgba(20,10,30,0)");
  wear.addColorStop(0.23, "rgba(20,10,30,.17)");
  wear.addColorStop(0.5, "rgba(20,10,30,.03)");
  wear.addColorStop(0.77, "rgba(20,10,30,.14)");
  wear.addColorStop(1, "rgba(20,10,30,0)");
  context.fillStyle = wear;
  context.fillRect(edge, 0, 3 * scale, ROAD_TILE);
};

const skid = (
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  bend: number
): void => {
  const fade = context.createLinearGradient(0, y, 0, y + 330);
  fade.addColorStop(0, "rgba(15,9,29,0)");
  fade.addColorStop(0.35, "rgba(15,9,29,.48)");
  fade.addColorStop(1, "rgba(15,9,29,0)");
  context.strokeStyle = fade;
  for (const offset of [0, 2.4]) {
    context.lineWidth = offset === 0 ? 1.7 : 0.9;
    context.beginPath();
    context.moveTo(x + offset, y);
    context.bezierCurveTo(
      x + bend + offset,
      y + 100,
      x + offset,
      y + 160,
      x + bend * 0.3 + offset,
      y + 330
    );
    context.stroke();
  }
};

const stripe = (
  context: CanvasRenderingContext2D,
  random: Random,
  colour: string,
  [centre, top, width, length]: readonly [number, number, number, number]
): void => {
  const left = centre - width / 2;
  context.fillStyle = colour;
  context.fillRect(left, top, width, length);
  context.fillStyle = "rgba(60,33,49,.48)";
  for (let chip = 0; chip < length / 14; chip += 1) {
    const x = left + random() * width;
    const y = top + random() * length;
    context.fillRect(x, y, 0.7 + random() * 1.4, 1 + random() * 2);
    context.fillRect(x - 0.8, y + 3, 1, 1);
  }
};

const paintRoad = (
  random: Random,
  look: Look,
  track: Track,
  lanesEachWay: LaneCount,
  half: number
): RoadSurface => {
  const { laneWidth } = track.plan;
  const width = lanesEachWay > 1 ? ROAD_TEXELS_WIDE : ROAD_TEXELS;
  const { canvas, context } = sheet(width, ROAD_TILE);
  const light = sheet(width, ROAD_TILE);
  const across = (metres: number): number =>
    ((metres + half) / (half * 2)) * width;
  const scale = width / (half * 2);
  asphalt(context, random, look, width);
  sealCracks(context, random, width);
  for (let lane = 0; lane < lanesEachWay; lane += 1) {
    const centre = laneWidth * (lane + 0.5);
    tyreWear(context, across(centre), scale);
    tyreWear(context, across(-centre), scale);
  }
  skid(context, across(-laneWidth * 0.28), 70, -scale * 1.3);
  skid(context, across(laneWidth * 0.7), 548, scale * 0.85);
  const paved = lanesEachWay * laneWidth;
  for (const edge of [-paved, paved]) {
    stripe(context, random, look.line, [
      across(edge),
      0,
      0.15 * scale,
      ROAD_TILE,
    ]);
  }
  for (let inner = 1; inner < lanesEachWay; inner += 1) {
    for (const divider of [-inner * laneWidth, inner * laneWidth]) {
      for (
        let start = 0;
        start < ROAD_TILE_METRES;
        start += DASH_PERIOD_METRES
      ) {
        stripe(context, random, look.line, [
          across(divider),
          start * ROAD_TEXELS_PER_METRE,
          0.12 * scale,
          DASH_METRES * ROAD_TEXELS_PER_METRE,
        ]);
      }
    }
  }
  for (const offset of [-0.17, 0.17]) {
    stripe(context, random, look.centre, [
      across(offset),
      0,
      0.13 * scale,
      ROAD_TILE,
    ]);
  }
  light.context.fillStyle = "#000";
  light.context.fillRect(0, 0, width, ROAD_TILE);
  if (look.wet) {
    const bands = 16;
    for (let streak = 0; streak < 7; streak += 1) {
      const x = random() * width;
      const reach = (24 + random() * 40) * (width / ROAD_TEXELS);
      const phase = random() * FULL_TURN;
      const fade = light.context.createLinearGradient(
        x - reach,
        0,
        x + reach,
        0
      );
      const colour = pick(random, [MAGENTA, CYAN, YELLOW, look.lamp]);
      fade.addColorStop(0, "rgba(0,0,0,0)");
      fade.addColorStop(0.5, colour);
      fade.addColorStop(1, "rgba(0,0,0,0)");
      light.context.fillStyle = fade;
      for (let band = 0; band < bands; band += 1) {
        light.context.globalAlpha =
          0.16 + 0.14 * Math.sin((band / bands) * FULL_TURN + phase);
        light.context.fillRect(
          x - reach,
          (band / bands) * ROAD_TILE,
          reach * 2,
          ROAD_TILE / bands + 1
        );
      }
    }
    light.context.globalAlpha = 1;
  }
  const map = textureOf(canvas, true);
  map.anisotropy = 16;
  return { glow: textureOf(light.canvas, true), half, map };
};

export const roadSurfacesOf = (
  random: Random,
  look: Look,
  track: Track
): ReadonlyMap<LaneCount, RoadSurface> => {
  const { districts, laneWidth } = track.plan;
  const halves = new Map<LaneCount, number>();
  for (const district of districts) {
    halves.set(
      district.lanesEachWay,
      Math.max(
        halves.get(district.lanesEachWay) ?? 0,
        roadHalfOf(district, laneWidth)
      )
    );
  }
  return new Map(
    [...halves].map(([lanes, half]) => [
      lanes,
      paintRoad(random, look, track, lanes, half),
    ])
  );
};

export const paveTexture = (look: Look): THREE.CanvasTexture => {
  const { canvas, context } = sheet(128, 128);
  context.fillStyle = look.walk;
  context.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 4; row += 1) {
    const top = row * 32;
    for (let x = -32 * (row % 2); x < 128; x += 64) {
      context.fillStyle = "rgba(38,17,56,.32)";
      context.fillRect(x, top, 64, 1.5);
      context.fillRect(x, top, 1.5, 32);
      context.fillStyle = "rgba(255,199,153,.38)";
      context.fillRect(x + 2, top + 1.5, 62, 1);
      context.fillStyle = "rgba(49,21,64,.09)";
      if ((row * 32 + x) % 96 === 0) {
        context.fillRect(x + 2, top + 3, 62, 29);
      }
    }
  }
  return textureOf(canvas, true);
};
