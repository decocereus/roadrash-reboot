import {
  faultSources,
  HISTOGRAM_BUCKETS,
  histogramBucket,
  MAX_BATCH_BYTES,
  MAX_FAULT_TEXT,
  MAX_WORST_FRAMES,
  raceStages,
  reportIdOf,
  resizeSources,
  TELEMETRY_VERSION,
} from "@racer/telemetry/limits";
import type {
  BatchKind,
  FaultSource,
  FrameRate,
  PresetId,
  RaceStage,
  ResizeSource,
} from "@racer/telemetry/limits";
import type {
  Batch,
  Quality,
  Session,
  TelemetryEvent,
  WorstFrame,
} from "@racer/telemetry/schema";

import type { ProfileFrame } from "../game/profile.ts";
import { parts } from "../profile-parts.ts";

const EVENT_CAPACITY = 4096;
const SLOTS = 6;
const FAULT_CAPACITY = 64;
const FAULTS_PER_BATCH = 32;
const EVENTS_PER_BATCH = 256;

const eventKinds = [
  "canvas",
  "invalidated",
  "incomplete-pass",
  "context",
  "fault",
  "race",
  "marker",
  "visibility",
  "overlay",
] as const;
type EventKind = (typeof eventKinds)[number];

export interface QualityState {
  readonly bloomScale: number;
  readonly frameRate: FrameRate;
  readonly pace: number;
  readonly pixelRatio: number;
  readonly preset: PresetId;
  readonly samples: number;
  readonly shadowMap: number;
}

type FrameLookup = (frame: number) => ProfileFrame | null;

export interface Outgoing {
  readonly batch: Batch;
  readonly body: string;
}

export interface Recorder {
  recording: boolean;
  readonly beginFrame: (frame: number) => void;
  readonly frame: (
    frame: number,
    intervalMs: number,
    discardedMs: number
  ) => void;
  readonly canvas: (
    source: ResizeSource,
    epoch: number,
    cssWidth: number,
    cssHeight: number,
    bufferWidth: number,
    bufferHeight: number
  ) => void;
  readonly invalidated: (
    frame: number,
    drawnEpoch: number,
    sizeEpoch: number
  ) => void;
  readonly incompletePass: (frame: number) => void;
  readonly enterRace: () => number;
  readonly leaveRace: () => void;
  readonly raceId: () => number;
  readonly race: (stage: RaceStage, tick: number) => void;
  readonly marker: (tick: number) => boolean;
  readonly context: (lost: boolean) => void;
  readonly fault: (source: FaultSource, message: string, where: string) => void;
  readonly visibility: (hidden: boolean) => void;
  readonly overlay: (on: boolean) => void;
  readonly quiet: () => boolean;
  readonly flush: (
    kind: BatchKind,
    session: Session,
    quality: Quality | null,
    lookup: FrameLookup | null,
    droppedBatches: number
  ) => Outgoing;
  readonly events: (afterSeq: number, limit: number) => TelemetryEvent[];
  readonly droppedEvents: () => number;
}

interface Stamp {
  readonly at: number;
  readonly frame: number;
  readonly race: number;
  readonly seq: number;
}

interface FaultText {
  message: string;
  where: string;
  serial: number;
}

const overwritten: FaultText = {
  message: "(overwritten)",
  serial: -1,
  where: "",
};

interface Slots {
  readonly stamp: Stamp;
  readonly value: (slot: number) => number;
  readonly fault: (serial: number) => FaultText;
}

const decoders = {
  canvas: ({ stamp, value }) => ({
    ...stamp,
    bufferHeight: value(5),
    bufferWidth: value(4),
    cssHeight: value(3),
    cssWidth: value(2),
    epoch: value(1),
    kind: "canvas",
    source: resizeSources[value(0)] ?? "observer",
  }),
  context: ({ stamp, value }) => ({
    ...stamp,
    kind: "context",
    lost: value(0) === 1,
  }),
  fault: ({ stamp, value, fault }) => {
    const text = fault(value(1));
    return {
      ...stamp,
      kind: "fault",
      message: text.message,
      source: faultSources[value(0)] ?? "error",
      where: text.where,
    };
  },
  "incomplete-pass": ({ stamp }) => ({ ...stamp, kind: "incomplete-pass" }),
  invalidated: ({ stamp, value }) => ({
    ...stamp,
    drawnEpoch: value(0),
    kind: "invalidated",
    sizeEpoch: value(1),
  }),
  marker: ({ stamp, value }) => ({ ...stamp, kind: "marker", tick: value(0) }),
  overlay: ({ stamp, value }) => ({
    ...stamp,
    kind: "overlay",
    on: value(0) === 1,
  }),
  race: ({ stamp, value }) => ({
    ...stamp,
    kind: "race",
    stage: raceStages[value(0)] ?? "start",
    tick: value(1),
  }),
  visibility: ({ stamp, value }) => ({
    ...stamp,
    hidden: value(0) === 1,
    kind: "visibility",
  }),
} satisfies Record<EventKind, (slots: Slots) => TelemetryEvent>;

const thousandths = (value: number): number => Math.round(value * 1000) / 1000;

const worstFrameOf = (
  frame: number,
  intervalMs: number,
  seen: ProfileFrame | null
): WorstFrame => {
  if (!seen) {
    return {
      at: 0,
      calls: [],
      cpu: [],
      discardedMs: 0,
      drawnEpoch: 0,
      frame,
      intervalMs,
      pixelRatio: 0,
      race: 0,
      sizeEpoch: 0,
      tick: 0,
      ticks: 0,
    };
  }
  return {
    at: seen.start,
    calls: [...seen.calls],
    cpu: seen.cpu.map(thousandths),
    discardedMs: thousandths(seen.discarded),
    drawnEpoch: seen.drawnEpoch,
    frame,
    intervalMs,
    pixelRatio: seen.pixelRatio,
    race: seen.race,
    sizeEpoch: seen.sizeEpoch,
    tick: seen.tick,
    ticks: seen.ticks,
  };
};

const indexOf = <T>(list: readonly T[], value: T): number =>
  Math.max(0, list.indexOf(value));

const utf8 = new TextEncoder();

const byteLength = (text: string): number => utf8.encode(text).length;

const clip = (text: string): string => text.slice(0, MAX_FAULT_TEXT);

interface Buffers {
  readonly kinds: Uint8Array;
  readonly times: Float64Array;
  readonly frames: Int32Array;
  readonly races: Uint32Array;
  readonly values: Float64Array;
  readonly faultText: FaultText[];
  readonly histogram: Uint32Array;
  readonly worstFrames: Int32Array;
  readonly worstMs: Float64Array;
}

const allocateBuffers = (): Buffers => ({
  faultText: Array.from({ length: FAULT_CAPACITY }, () => ({
    message: "",
    serial: -1,
    where: "",
  })),
  frames: new Int32Array(EVENT_CAPACITY),
  histogram: new Uint32Array(HISTOGRAM_BUCKETS),
  kinds: new Uint8Array(EVENT_CAPACITY),
  races: new Uint32Array(EVENT_CAPACITY),
  times: new Float64Array(EVENT_CAPACITY),
  values: new Float64Array(EVENT_CAPACITY * SLOTS),
  worstFrames: new Int32Array(MAX_WORST_FRAMES),
  worstMs: new Float64Array(MAX_WORST_FRAMES),
});

export const createRecorder = (): Recorder => {
  let buffers: Buffers | null = null;
  const ensureBuffers = (): Buffers => {
    buffers ??= allocateBuffers();
    return buffers;
  };
  let worstCount = 0;
  let seq = 0;
  let sentSeq = 0;
  let lostEvents = 0;
  let faultSerial = 0;
  let faultsThisBatch = 0;
  let lostFaults = 0;
  let currentFrame = -1;
  let raceId = 0;
  let raceCount = 0;
  let frameCount = 0;
  let firstFrame = -1;
  let lastFrame = -1;
  let totalMs = 0;
  let discardedMs = 0;
  let skipNext = false;
  let nextBatch = 0;

  const push = (live: Buffers, kind: EventKind): number => {
    const at = seq % EVENT_CAPACITY;
    live.kinds[at] = eventKinds.indexOf(kind);
    live.times[at] = performance.now();
    live.frames[at] = currentFrame;
    live.races[at] = raceId;
    seq += 1;
    return at * SLOTS;
  };

  const faultOf = (live: Buffers, serial: number): FaultText => {
    const text = live.faultText[serial % FAULT_CAPACITY];
    return text?.serial === serial ? text : overwritten;
  };

  const eventAt = (live: Buffers, serial: number): TelemetryEvent => {
    const at = serial % EVENT_CAPACITY;
    const base = at * SLOTS;
    const stamp: Stamp = {
      at: live.times[at] ?? 0,
      frame: live.frames[at] ?? -1,
      race: live.races[at] ?? 0,
      seq: serial,
    };
    const kind = eventKinds[live.kinds[at] ?? 0] ?? "marker";
    return decoders[kind]({
      fault: (faultId) => faultOf(live, faultId),
      stamp,
      value: (slot) => live.values[base + slot] ?? 0,
    });
  };

  const oldestKept = (): number => Math.max(0, seq - EVENT_CAPACITY);

  const takeEvents = (): number[] => {
    if (sentSeq < oldestKept()) {
      lostEvents += oldestKept() - sentSeq;
      sentSeq = oldestKept();
    }
    const serials: number[] = [];
    for (
      let serial = sentSeq;
      serial < seq && serials.length < EVENTS_PER_BATCH;
      serial += 1
    ) {
      serials.push(serial);
    }
    return serials;
  };

  const worstOf = (
    live: Buffers | null,
    lookup: FrameLookup | null
  ): WorstFrame[] => {
    if (!live || worstCount === 0) {
      return [];
    }
    return Array.from({ length: worstCount }, (_, slot) => slot)
      .toSorted(
        (left, right) => (live.worstMs[right] ?? 0) - (live.worstMs[left] ?? 0)
      )
      .map((slot) => {
        const id = live.worstFrames[slot] ?? 0;
        return worstFrameOf(id, live.worstMs[slot] ?? 0, lookup?.(id) ?? null);
      });
  };

  const keepWorst = (
    live: Buffers,
    frame: number,
    intervalMs: number
  ): void => {
    if (worstCount < MAX_WORST_FRAMES) {
      live.worstFrames[worstCount] = frame;
      live.worstMs[worstCount] = intervalMs;
      worstCount += 1;
      return;
    }
    let least = 0;
    for (let slot = 1; slot < MAX_WORST_FRAMES; slot += 1) {
      if ((live.worstMs[slot] ?? 0) < (live.worstMs[least] ?? 0)) {
        least = slot;
      }
    }
    if (intervalMs > (live.worstMs[least] ?? 0)) {
      live.worstFrames[least] = frame;
      live.worstMs[least] = intervalMs;
    }
  };

  const resetPeriod = (): void => {
    buffers?.histogram.fill(0);
    worstCount = 0;
    frameCount = 0;
    firstFrame = -1;
    totalMs = 0;
    discardedMs = 0;
    faultsThisBatch = 0;
  };

  const recorder: Recorder = {
    beginFrame(frame) {
      currentFrame = frame;
    },
    canvas(source, epoch, cssWidth, cssHeight, bufferWidth, bufferHeight) {
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      const base = push(live, "canvas");
      live.values[base] = indexOf(resizeSources, source);
      live.values[base + 1] = epoch;
      live.values[base + 2] = cssWidth;
      live.values[base + 3] = cssHeight;
      live.values[base + 4] = bufferWidth;
      live.values[base + 5] = bufferHeight;
    },
    context(lost) {
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      live.values[push(live, "context")] = lost ? 1 : 0;
    },
    droppedEvents: () => lostEvents + lostFaults,
    enterRace() {
      raceCount += 1;
      raceId = raceCount;
      return raceId;
    },
    events(afterSeq, limit) {
      const live = buffers;
      if (!live) {
        return [];
      }
      const list: TelemetryEvent[] = [];
      for (
        let serial = Math.max(afterSeq + 1, oldestKept());
        serial < seq && list.length < limit;
        serial += 1
      ) {
        list.push(eventAt(live, serial));
      }
      return list;
    },
    fault(source, message, where) {
      if (!recorder.recording) {
        return;
      }
      if (faultsThisBatch >= FAULTS_PER_BATCH) {
        lostFaults += 1;
        return;
      }
      const live = ensureBuffers();
      faultsThisBatch += 1;
      const serial = faultSerial;
      faultSerial += 1;
      const text = live.faultText[serial % FAULT_CAPACITY];
      if (text) {
        text.message = clip(message);
        text.where = clip(where);
        text.serial = serial;
      }
      const base = push(live, "fault");
      live.values[base] = indexOf(faultSources, source);
      live.values[base + 1] = serial;
    },
    flush(kind, session, quality, lookup, droppedBatches) {
      const live = buffers;
      const batchId = nextBatch;
      nextBatch += 1;
      const serials = takeEvents();
      const worst = worstOf(live, lookup);
      const histogram = live
        ? [...live.histogram]
        : Array.from({ length: HISTOGRAM_BUCKETS }, () => 0);
      const build = (count: number): Batch => ({
        at: performance.now(),
        batchId,
        discardedMs: Math.round(discardedMs * 100) / 100,
        dropped: {
          batches: droppedBatches,
          events: lostEvents,
          faults: lostFaults,
        },
        events: live
          ? serials.slice(0, count).map((serial) => eventAt(live, serial))
          : [],
        frames: frameCount,
        fromFrame: Math.max(0, firstFrame),
        histogram,
        kind,
        parts: [...parts],
        quality,
        reportId:
          kind === "report" ? reportIdOf(session.sessionId, batchId) : null,
        sentAt: new Date().toISOString(),
        session,
        toFrame: Math.max(0, lastFrame),
        totalMs: Math.round(totalMs * 100) / 100,
        version: TELEMETRY_VERSION,
        worst,
      });
      let count = serials.length;
      let batch = build(count);
      let body = JSON.stringify(batch);
      while (byteLength(body) > MAX_BATCH_BYTES && count > 0) {
        count = Math.floor(count / 2);
        batch = build(count);
        body = JSON.stringify(batch);
      }
      sentSeq += count;
      resetPeriod();
      return { batch, body };
    },
    frame(frame, intervalMs, discarded) {
      if (!recorder.recording) {
        return;
      }
      lastFrame = frame;
      if (skipNext) {
        skipNext = false;
        return;
      }
      const live = ensureBuffers();
      if (firstFrame < 0) {
        firstFrame = frame;
      }
      frameCount += 1;
      totalMs += intervalMs;
      discardedMs += discarded;
      const bucket = histogramBucket(intervalMs);
      live.histogram[bucket] = (live.histogram[bucket] ?? 0) + 1;
      keepWorst(live, frame, intervalMs);
    },
    incompletePass(frame) {
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      push(live, "incomplete-pass");
      live.frames[(seq - 1) % EVENT_CAPACITY] = frame;
    },
    invalidated(frame, drawnEpoch, sizeEpoch) {
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      const base = push(live, "invalidated");
      live.frames[(seq - 1) % EVENT_CAPACITY] = frame;
      live.values[base] = drawnEpoch;
      live.values[base + 1] = sizeEpoch;
    },
    leaveRace() {
      raceId = 0;
    },
    marker(tick) {
      if (!recorder.recording) {
        return false;
      }
      const live = ensureBuffers();
      live.values[push(live, "marker")] = tick;
      return true;
    },
    overlay(on) {
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      live.values[push(live, "overlay")] = on ? 1 : 0;
    },
    quiet: () => frameCount === 0 && seq === sentSeq,
    race(stage, tick) {
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      const base = push(live, "race");
      live.values[base] = indexOf(raceStages, stage);
      live.values[base + 1] = tick;
    },
    raceId: () => raceId,
    recording: false,
    visibility(hidden) {
      if (!hidden) {
        skipNext = true;
      }
      if (!recorder.recording) {
        return;
      }
      const live = ensureBuffers();
      live.values[push(live, "visibility")] = hidden ? 1 : 0;
    },
  };
  return recorder;
};
