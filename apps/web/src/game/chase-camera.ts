import { heightAt } from "@racer/track/track";
import type { Track, TrackPoint } from "@racer/track/track";
import * as THREE from "three";

import { placeOnGround } from "./ground.ts";

const FIELD_OF_VIEW = 48;
const FIELD_OF_VIEW_AT_SPEED = 57;
const FULL_SPEED = 75;
const SHAKE_FROM_SPEED = 38;
const SHAKE_FULL_SPEED = 78;
const SPEED_SHAKE = 0.035;
const TUCK_DROP = 0.24;
const TUCK_FOLLOW = 4;
const HORIZON_DOWN_FRAME = 0.34;
const RIDER_TOP = 1.85;
const REAR_WHEEL_BEHIND = 0.75;
const SIDEWAYS_FOLLOW = 0.75;
const AIR_FOLLOW = 0.25;
const HIGH_AIR_FROM = 1;
const HIGH_AIR_FULL = 3.5;
const GROUND_CLEARANCE = 0.6;
const BUMP_KICK = 2.2;
const BUMP_STIFFNESS = 90;
const BUMP_DAMPING = 11;
const BUMP_STEP = 1 / 240;

interface Rig {
  readonly pitch: number;
  readonly distance: number;
  readonly height: number;
}

const frameRig = (base: number, height: number): Rig => {
  const span = 2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW) / 2);
  const pitch = Math.atan(span * (0.5 - HORIZON_DOWN_FRAME));
  const toBase = pitch + Math.atan(span * (base - 0.5));
  const toTop = pitch + Math.atan(span * (base - height - 0.5));
  const distance =
    (RIDER_TOP + REAR_WHEEL_BEHIND * Math.tan(toBase)) /
    (Math.tan(toBase) - Math.tan(toTop));
  return {
    distance,
    height: (distance - REAR_WHEEL_BEHIND) * Math.tan(toBase),
    pitch,
  };
};

export interface Subject {
  seated: boolean;
  s: number;
  x: number;
  air: number;
  speed: number;
  tuck: number;
}

export interface ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  resize: (width: number, height: number) => void;
  jolt: (strength: number) => void;
  bump: (strength: number) => void;
  snap: () => void;
  update: (track: Track, subject: Subject, seconds: number) => void;
}

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = THREE.MathUtils.clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const createChaseCamera = (): ChaseCamera => {
  const riding = frameRig(0.715, 0.345);
  const dismounted = frameRig(0.685, 0.27);
  let { distance } = riding;
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.3, 6000);
  camera.rotation.order = "YXZ";
  const point: TrackPoint = { heading: 0, slope: 0, x: 0, y: 0, z: 0 };
  let sideways = 0;
  let height = 0;
  let shake = 0;
  let rush = 0;
  let tuck = 0;
  let settled = false;
  let dip = 0;
  let dipSpeed = 0;

  const settleDip = (seconds: number) => {
    for (let left = seconds; left > 0; left -= BUMP_STEP) {
      const step = Math.min(BUMP_STEP, left);
      dipSpeed -= (BUMP_STIFFNESS * dip + BUMP_DAMPING * dipSpeed) * step;
      dip += dipSpeed * step;
    }
  };

  return {
    bump(strength) {
      dipSpeed -= Math.min(1, strength) * BUMP_KICK;
    },
    camera,
    jolt(strength) {
      shake = Math.min(1.2, shake + strength);
    },
    resize(width, height_) {
      camera.aspect = Math.max(1, width) / Math.max(1, height_);
      camera.updateProjectionMatrix();
    },
    snap() {
      settled = false;
      tuck = 0;
      shake = 0;
      dip = 0;
      dipSpeed = 0;
    },
    update(track, subject, seconds) {
      const follow = settled ? Math.min(1, seconds * 12) : 1;
      const rig = subject.seated ? riding : dismounted;
      distance += (rig.distance - distance) * follow;
      sideways += (subject.x * SIDEWAYS_FOLLOW - sideways) * follow;
      tuck += (subject.tuck - tuck) * Math.min(1, seconds * TUCK_FOLLOW);
      const wantedHeight =
        heightAt(track, subject.s) +
        rig.height +
        subject.air *
          (AIR_FOLLOW +
            (1 - AIR_FOLLOW) *
              smoothstep(HIGH_AIR_FROM, HIGH_AIR_FULL, subject.air)) -
        TUCK_DROP * tuck;
      height += (wantedHeight - height) * follow;
      rush += (smoothstep(0, FULL_SPEED, subject.speed) - rush) * follow;
      const nextFov =
        FIELD_OF_VIEW + (FIELD_OF_VIEW_AT_SPEED - FIELD_OF_VIEW) * rush;
      if (nextFov !== camera.fov) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }

      placeOnGround(track, subject.s, sideways, point);
      const backX = point.x - Math.sin(point.heading) * distance;
      const backZ = point.z + Math.cos(point.heading) * distance;
      const floor = heightAt(track, subject.s - distance) + GROUND_CLEARANCE;
      shake = Math.max(0, shake - seconds * 2.4);
      settleDip(seconds);
      const buffet = smoothstep(
        SHAKE_FROM_SPEED,
        SHAKE_FULL_SPEED,
        subject.speed
      );
      const tremor = shake * 0.16 + buffet * buffet * SPEED_SHAKE;
      camera.position.set(
        backX + (Math.random() - 0.5) * tremor,
        Math.max(height + dip, floor) + (Math.random() - 0.5) * tremor,
        backZ
      );
      camera.rotation.set(-rig.pitch, -point.heading, 0);
      settled = true;
    },
  };
};
