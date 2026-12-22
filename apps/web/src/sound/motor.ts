import type { BikeId } from "@racer/sim/bikes";

const engines = {
  big: {
    body: [
      [81, 1.3, 2.2],
      [166, 1.6, 1.2],
      [286, 2, 0.66],
      [480, 2.45, 0.42],
      [1100, 2.4, 0.22],
      [2450, 3.5, 0.1],
    ],
    delay: 0.0074,
    drive: 2.8,
    fires: [
      [0, 1],
      [0.438, 0.78],
    ],
    gain: 1.244,
    grit: 0.35,
    idle: 1070,
    redline: 7700,
    whine: 0.022,
  },
  four: {
    body: [
      [161, 1.8, 1.6],
      [330, 1.5, 1.12],
      [590, 1.8, 0.93],
      [1000, 2.65, 0.74],
      [1680, 3.4, 0.43],
      [3400, 4, 0.15],
    ],
    delay: 0.0032,
    drive: 1.68,
    fires: [
      [0, 1],
      [0.244, 0.62],
      [0.493, 0.92],
      [0.754, 0.78],
    ],
    gain: 0.966,
    grit: 0.22,
    idle: 1460,
    redline: 15_100,
    whine: 0.045,
  },
  street: {
    body: [
      [100, 1.35, 1.6],
      [215, 1.65, 1.05],
      [420, 2.2, 0.64],
      [780, 2.7, 0.4],
      [1510, 2.9, 0.24],
      [3100, 3.6, 0.11],
    ],
    delay: 0.0062,
    drive: 1.75,
    fires: [
      [0, 1],
      [0.375, 0.92],
    ],
    gain: 1.43,
    grit: 0.19,
    idle: 1340,
    redline: 11_100,
    whine: 0.038,
  },
} as const;

const motorOf = {
  "brack-anvil-1100": "big",
  "brack-stoker-800": "big",
  "gutter-pup-250": "street",
  "halden-kite-500": "street",
  "halden-meridian-900": "four",
  "halden-wren-400": "street",
  "ostra-nera-1000": "four",
  "ostra-sesta-600": "four",
  "ostra-sette-750": "four",
} as const satisfies Record<BikeId, keyof typeof engines>;

export interface MotorInput {
  bike: BikeId;
  gear: number;
  revs: number;
  throttle: number;
  level: number;
  pan: number;
}

export interface MotorMix {
  player: MotorInput;
  left: MotorInput;
  right: MotorInput;
}

const turn = 2 * Math.PI;

const resonance = (rate: number, hz: number, q: number, gain: number) => {
  const angle = (turn * hz) / rate;
  const width = Math.sin(angle) / (2 * q);
  const input = (width * gain) / (1 + width);
  const first = (2 * Math.cos(angle)) / (1 + width);
  const second = (width - 1) / (1 + width);
  let previous = 0;
  let older = 0;
  return (pulse: number) => {
    const next = input * pulse + first * previous + second * older;
    older = previous;
    previous = next;
    return next;
  };
};

type Engine = (typeof engines)[keyof typeof engines];

const exhaust = (config: Engine, rate: number) => {
  const chambers = config.body.map(([hz, q, gain]) =>
    resonance(rate, hz, q, gain)
  );
  const pipe = new Float32Array(Math.floor(rate * config.delay));
  let cursor = 0;
  let last = 0;
  let previous = 0;
  return (pressure: number) => {
    const echo = pipe[cursor] ?? 0;
    pipe[cursor] = pressure - 0.29 * echo;
    cursor = (cursor + 1) % pipe.length;
    const pulse = pressure - 0.46 * echo;
    let note = 0;
    for (const chamber of chambers) {
      note += chamber(pulse - previous);
    }
    previous = last;
    last = pulse;
    return note;
  };
};

const harmonics = (phase: number) =>
  0.52 * Math.sin(phase) +
  Math.sin(2 * phase) +
  0.43 * Math.sin(4 * phase) +
  0.27 * Math.sin(6 * phase);

const lifting = (next: number, previous: number, load: number, revs: number) =>
  next < 0.25 && previous >= 0.25 && load > 0.39 && revs > 0.35;

const createMotor = (rate: number, seed: number) => {
  const pipes = {
    big: exhaust(engines.big, rate),
    four: exhaust(engines.four, rate),
    street: exhaust(engines.street, rate),
  };
  let state = seed;
  const noise = () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 1_073_741_824 - 1;
  };
  let cycle = 0.97;
  let firing = 0;
  let impulse = 0;
  let pressure = 0;
  let burst = 0;
  let rpm = 0;
  let load = 0;
  let cut = 1;
  let clack = 0;
  let release = 0;
  let crackle = 0;
  let air = 0;
  let hiss = 0;
  let tube = 0;
  let mechanical = 0;
  let idle = 0;
  let gate = 1;
  let blip = 0;
  let gear = 1;
  let throttle = 0;
  let volume = 0;
  let pan = 0;
  let current: keyof typeof engines = "street";

  return (input: MotorInput, left: Float32Array, right: Float32Array) => {
    if (input.level === 0 && volume < 0.0001) {
      volume = 0;
      return;
    }
    const kind = motorOf[input.bike];
    const config = engines[kind];
    const filter = pipes[kind];
    const {
      revs,
      gear: nextGear,
      throttle: nextThrottle,
      pan: nextPan,
    } = input;
    if (volume === 0 || current !== kind) {
      gear = nextGear;
      current = kind;
      rpm = config.idle + revs * (config.redline - config.idle);
      pan = nextPan;
      cut = 1;
      clack = 0;
      blip = 0;
      release = 0;
      crackle = 0;
      throttle = 0;
    }
    if (nextGear > gear) {
      cut = 0;
      clack = 1;
    } else if (nextGear < gear) {
      clack = 0.56;
      blip = 1;
    }
    gear = nextGear;
    if (lifting(nextThrottle, throttle, load, revs)) {
      release = 1;
    }
    throttle = nextThrottle;
    const target = config.idle + revs * (config.redline - config.idle);
    const ramp = 1 / (rate * (kind === "four" ? 0.033 : 0.052));
    const jitter = 0.088 + 0.64 * (1 - revs) ** 3;
    for (let i = 0; i < left.length; i += 1) {
      const random = noise();
      load += ((throttle - load) * 24) / rate;
      cut = Math.min(1, cut + 1 / (rate * 0.12));
      clack *= 1 - 105 / rate;
      blip *= 1 - 19 / rate;
      release *= 1 - 5 / rate;
      crackle *= 1 - 53 / rate;
      const power = load * (cut < 0.56 ? 0.045 : (cut - 0.56) / 0.44);
      idle += ((random - idle) * 65) / rate;
      rpm += (target * (1 + idle * jitter) - rpm) * ramp;
      cycle +=
        (Math.max(config.idle * 0.9, rpm) * (1 + 0.055 * blip)) / (120 * rate);
      if (cycle >= 1) {
        cycle -= 1;
        firing = 0;
      }
      const beat = config.fires[firing];
      if (beat && cycle >= beat[0]) {
        if (release > 0.08 && noise() > 0.42) {
          crackle = release * (0.9 + noise() * 0.25);
        }
        impulse +=
          (1 + noise() * (0.136 + 0.115 * (1 - revs))) *
          beat[1] *
          (0.48 + 0.53 * power + 0.16 * revs);
        burst = 0.58 + 0.45 * power;
        firing += 1;
      }
      impulse *= 1 - 2450 / rate;
      pressure += ((impulse - pressure) * (8800 + power * 4600)) / rate;
      burst *= 1 - 490 / rate;
      hiss += ((random - hiss) * 8600) / rate;
      const grit =
        config.grit * (burst + 0.045 + 0.096 * revs) +
        crackle * 0.65 +
        clack * 0.4;
      const note = filter(pressure + hiss * grit);
      mechanical +=
        (harmonics(turn * cycle * 2) * revs * config.whine * (0.3 + power) -
          mechanical) *
        0.55;
      const saturated = Math.tanh(
        note * config.drive * (1.15 - 0.51 * revs) +
          mechanical +
          crackle * hiss * 0.14
      );
      air += (saturated - air) * (0.22 + 0.26 * power + 0.08 * revs);
      tube += ((air - tube) * 224) / rate;
      gate +=
        (((0.77 + 0.23 * power) * (1 - 0.59 * (1 - cut)) - gate) * 130) / rate;
      const click = clack * (hiss * 0.23 + Math.sin(cut * 98) * 0.18);
      const sample = ((air - tube) * gate + click) * 0.39 * config.gain;
      volume += ((input.level - volume) * 55) / rate;
      pan += ((nextPan - pan) * 50) / rate;
      left[i] = (left[i] ?? 0) + sample * volume * (1 - Math.max(0, pan));
      right[i] = (right[i] ?? 0) + sample * volume * (1 + Math.min(0, pan));
    }
  };
};

export const createMotorMix = (rate: number) => {
  const player = createMotor(rate, 727);
  const left = createMotor(rate, 1999);
  const right = createMotor(rate, 3571);
  return (mix: MotorMix, l: Float32Array, r: Float32Array) => {
    player(mix.player, l, r);
    left(mix.left, l, r);
    right(mix.right, l, r);
  };
};
