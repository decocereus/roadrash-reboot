import type { RiderView } from "@racer/sim/race-view";

import type { MotorInput, MotorMix } from "./motor.ts";

const silent = (): MotorInput => ({
  bike: "halden-wren-400",
  gear: 1,
  level: 0,
  pan: 0,
  revs: 0,
  throttle: 0,
});

const range = 32;

const setMotor = (
  motor: MotorInput,
  rider: RiderView,
  throttle: number,
  level: number,
  pan: number
) => {
  motor.bike = rider.bike.id;
  motor.gear = rider.gear;
  motor.throttle = throttle;
  motor.revs =
    rider.gear === 1 && rider.revs === 0.5 && throttle > 0
      ? 0.25 +
        0.25 * Math.min(1, rider.speed / (rider.bike.gears[0] * 0.5)) ** 0.8
      : rider.revs;
  motor.level = level;
  motor.pan = pan;
};

const nearby = (
  motor: MotorInput,
  other: RiderView | undefined,
  me: RiderView,
  distance: number
) => {
  if (other) {
    const pan = Math.max(-0.94, Math.min(0.94, (other.x - me.x) / 4));
    setMotor(
      motor,
      other,
      other.throttle,
      0.34 * (1 - Math.sqrt(distance) / range) ** 2,
      pan
    );
  } else {
    motor.level = 0;
  }
};

export const motorControls = () => {
  const mix: MotorMix = { left: silent(), player: silent(), right: silent() };
  return (
    me: RiderView | null,
    riders: readonly RiderView[],
    open: boolean
  ) => {
    if (!me) {
      mix.player.level = 0;
      mix.left.level = 0;
      mix.right.level = 0;
      return mix;
    }
    setMotor(mix.player, me, open ? me.input.throttle : 0, 1, 0);
    let left: RiderView | undefined;
    let right: RiderView | undefined;
    let leftDistance = range * range;
    let rightDistance = leftDistance;
    for (const other of riders) {
      if (
        other.id === me.id ||
        other.mode !== "riding" ||
        other.parked ||
        other.finishTick >= 0
      ) {
        continue;
      }
      const distance = (other.s - me.s) ** 2 + (other.x - me.x) ** 2;
      if (other.x < me.x) {
        if (distance < leftDistance) {
          leftDistance = distance;
          left = other;
        }
      } else if (distance < rightDistance) {
        rightDistance = distance;
        right = other;
      }
    }
    nearby(mix.left, left, me, leftDistance);
    nearby(mix.right, right, me, rightDistance);
    return mix;
  };
};
