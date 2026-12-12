import type { Random } from "@racer/track/random";

import type { Look } from "./looks.ts";
import { pick, sheet, textureOf } from "./texture-canvas.ts";
import type { Lit } from "./texture-canvas.ts";

type Frame = readonly [number, number, number, number];

const SHADE = "rgba(40,10,60,";

const litWindow = (
  paint: CanvasRenderingContext2D,
  glow: CanvasRenderingContext2D,
  random: Random,
  look: Look,
  frame: Frame
): void => {
  const [x, y, width, height] = frame;
  const colour = pick(random, look.litWindows);
  const kind = random();
  paint.fillStyle = colour;
  paint.fillRect(x, y, width, height);
  glow.globalAlpha = 0.65 + kind * 0.35;
  glow.fillStyle = colour;
  glow.fillRect(x, y, width, height);
  glow.globalAlpha = 1;
  const dim = (
    left: number,
    top: number,
    wide: number,
    tall: number,
    alpha: number
  ) => {
    paint.fillStyle = `${SHADE}${alpha})`;
    paint.fillRect(left, top, wide, tall);
    glow.fillStyle = `rgba(0,0,0,${alpha + 0.15})`;
    glow.fillRect(left, top, wide, tall);
  };
  if (kind < 0.35) {
    dim(x, y, width, 6 + random() * 14, 0.4);
  } else if (kind < 0.6) {
    dim(x + (random() < 0.5 ? 0 : width * 0.55), y, width * 0.45, height, 0.35);
  } else if (kind < 0.8) {
    const person = x + 3 + random() * (width - 10);
    dim(person, y + height - 13, 6, 13, 0.6);
    dim(person + 0.5, y + height - 18, 5, 5, 0.6);
  }
};

const darkWindow = (
  paint: CanvasRenderingContext2D,
  look: Look,
  reflection: number,
  frame: Frame
): void => {
  const [x, y, width, height] = frame;
  paint.fillStyle = look.dark;
  paint.fillRect(x, y, width, height);
  paint.fillStyle = look.glassTop;
  paint.globalAlpha = 0.15 + 0.47 * reflection;
  const skyline = height * (0.12 + reflection * 0.45);
  paint.beginPath();
  paint.moveTo(x, y);
  paint.lineTo(x + width, y);
  paint.lineTo(x + width, y + skyline);
  paint.lineTo(x, y + skyline + height * 0.38);
  paint.fill();
  paint.globalAlpha = 1;
};

const windowFrame = (
  paint: CanvasRenderingContext2D,
  glow: CanvasRenderingContext2D,
  frame: Frame,
  ribbon: boolean,
  lit: boolean,
  shade: CanvasGradient
): void => {
  const [x, y, width, height] = frame;
  const bottom = y + height;
  for (const layer of [paint, glow]) {
    layer.fillStyle = shade;
    layer.fillRect(x, y, width, height);
    layer.fillStyle = layer === glow ? "#000" : "#24132f";
    layer.fillRect(x, y, width, 1.2);
    layer.fillRect(x, y, 1.4, height);
    layer.fillRect(x + width / 2 - 0.85, y, 1.7, height);
    if (!ribbon) {
      layer.fillRect(x, y + height * 0.36, width, 1.5);
    }
  }
  paint.fillStyle = lit ? "rgba(255,175,82,.74)" : "rgba(255,183,145,.26)";
  paint.fillRect(x + width, y, 1, height);
  paint.fillRect(x - 2, bottom + 1, width + 4, 1.3);
  paint.fillStyle = "rgba(22,9,38,.54)";
  paint.fillRect(x - 2, bottom + 2.3, width + 4, 1.5);
  if (lit) {
    glow.fillStyle = "rgba(255,133,47,.46)";
    glow.fillRect(x - 1, bottom + 1, width + 2, 1.2);
    glow.fillRect(x + width, y, 0.8, height);
  }
};

const cornice = (
  paint: CanvasRenderingContext2D,
  top: number,
  projecting: boolean
): void => {
  const depth = projecting ? 9 : 4;
  const shade = paint.createLinearGradient(0, top, 0, top + depth);
  shade.addColorStop(0, "rgba(25,9,41,.55)");
  shade.addColorStop(1, "rgba(25,9,41,0)");
  paint.fillStyle = shade;
  paint.fillRect(0, top, 256, depth);
  paint.fillStyle = "rgba(29,10,40,.65)";
  paint.fillRect(0, top + 49.5, 256, 1.7);
  paint.fillStyle = "rgba(255,181,129,.4)";
  paint.fillRect(0, top + 48, 256, 1.5);
  if (projecting) {
    paint.fillStyle = "rgba(34,13,45,.34)";
    paint.fillRect(0, top + 44, 256, 2);
    paint.fillStyle = "rgba(255,209,161,.27)";
    paint.fillRect(0, top + 46, 256, 2);
  }
};

export const facadeTexture = (
  random: Random,
  look: Look,
  wall: string,
  ribbon: boolean
): Lit => {
  const colour = sheet(512, 1024);
  const light = sheet(512, 1024);
  const paint = colour.context;
  const glow = light.context;
  paint.scale(2, 2);
  glow.scale(2, 2);
  paint.fillStyle = wall;
  paint.fillRect(0, 0, 256, 512);
  glow.fillStyle = "#000";
  glow.fillRect(0, 0, 256, 512);
  for (let patch = 0; patch < 26; patch += 1) {
    paint.fillStyle = random() < 0.5 ? `${SHADE}.06)` : "rgba(255,255,255,.05)";
    paint.fillRect(
      random() * 256,
      random() * 512,
      20 + random() * 80,
      3 + random() * 30
    );
  }
  for (let drip = 0; drip < 16; drip += 1) {
    const x = random() * 256;
    const y = random() * 512;
    const length = 30 + random() * 60;
    const fade = paint.createLinearGradient(0, y, 0, y + length);
    fade.addColorStop(0, `${SHADE}.2)`);
    fade.addColorStop(1, `${SHADE}0)`);
    paint.fillStyle = fade;
    paint.fillRect(x, y, 2 + random() * 5, length);
  }
  for (let floor = 0; floor < 10; floor += 1) {
    const top = floor * 51.2;
    cornice(paint, top, ribbon ? floor % 2 === 0 : floor % 3 === 0);
    const y = top + 10;
    const height = ribbon ? 27 : 31;
    const shade = paint.createLinearGradient(0, y, 0, y + height);
    shade.addColorStop(0, "rgba(28,9,35,.58)");
    shade.addColorStop(0.28, "rgba(28,9,35,.06)");
    shade.addColorStop(0.68, "rgba(28,9,35,0)");
    shade.addColorStop(1, "rgba(75,19,36,.31)");
    for (let bay = 0; bay < 8; bay += 1) {
      const x = ribbon ? bay * 32 + 2 : bay * 32 + 5;
      const width = ribbon ? 28 : 22;
      const frame: Frame = [x, y, width, height];
      paint.fillStyle = "rgba(28,10,38,.74)";
      paint.fillRect(x - 1.5, y - 1.5, width + 3, height + 3);
      const exposure = random();
      const lit = exposure < look.litShare;
      if (lit) {
        litWindow(paint, glow, random, look, frame);
      } else {
        darkWindow(paint, look, exposure, frame);
        if (!look.wet && exposure > 0.84) {
          glow.fillStyle = "rgba(255,121,42,.54)";
          glow.fillRect(
            exposure > 0.92 ? x : x + width / 2,
            y,
            width / 2,
            height
          );
        }
      }
      windowFrame(paint, glow, frame, ribbon, lit, shade);
    }
  }
  return {
    glow: textureOf(light.canvas, true),
    map: textureOf(colour.canvas, true),
  };
};
