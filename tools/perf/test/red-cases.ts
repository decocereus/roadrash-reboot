import { perfEnvironments } from "@racer/devtools/browser-host";

import {
  SIDE_A_METRIC,
  UNSCOPED_SIDE_A,
  limitUnit,
  recordedRule,
  requiredRows,
} from "../src/budgets.ts";
import type { Budgets, Limit, Observation } from "../src/budgets.ts";
import { glbNames } from "../src/build.ts";
import type { BuildRecord } from "../src/build.ts";
import { evaluateBaseline } from "../src/evaluate.ts";
import type { Samples } from "../src/evaluate.ts";
import { LOBBY_BENCH } from "../src/lobby-bench.ts";
import type { SideBLane } from "../src/node-lane-side-b.ts";
import type {
  NodeLane,
  NodeSample,
  RoomSample,
  SnapshotSample,
} from "../src/node-lane.ts";
import { CALIBRATION_ROUNDS, TIMED_WINDOWS } from "../src/node.ts";
import type { ChildRecord } from "../src/node.ts";
import { RACE_SOUND_BENCH } from "../src/race-sound-bench.ts";
import { median } from "../src/result.ts";
import { ROAD_LIFE } from "../src/road-life.ts";
import {
  roomPartSeeds,
  scenarioHash,
  scenarios,
  WINDOW_TICKS,
} from "../src/scenarios.ts";
import type { RoomPart, Scenario, WorkloadRows } from "../src/scenarios.ts";

const runtime = {
  arch: "x",
  cpu: "synthetic",
  cpus: 1,
  execArgv: [],
  memory: 1,
  node: "v0",
  platform: "test",
  v8: "0",
};

const CHECKSUM = 1;
const CALIBRATION_MS = 8;
const CALIBRATION_SAMPLES = 31;
const TICK_MS = 0.3;
export const COLD_TICK_MS = 1.2;
const SPREAD_STEP = 37;
const SPREAD_SPAN = 101;
export const ALLOCATED_PER_TICK = 1_000_000;

const hashes = new Map(
  scenarios.map((scenario) => [scenario.id, scenarioHash(scenario)])
);
const TIMING_PAIRS = 5;
const ALLOCATION_PAIRS = 3;
const SIDE_B_RUNS = 5;
const SNAPSHOT_WRITE_MS = 0.05;
const SNAPSHOT_RESTORE_MS = 0.04;
const SNAPSHOT_HASH_MS = 0.08;
const TIMING_STAMP_MS = 0.002;
const ROOM_TICK_MS = 0.1;
const ROOM_CONFIRM_MS = 0.1;
const ROOM_ROLLBACK_MS = 0.6;
const ROOM_CHECKPOINT_MS = 0.2;
const SNAPSHOT_BYTES = 12_000;
const CLOSURE_BYTES = 100_000;

export const validRows = (scenario: Scenario): WorkloadRows => {
  const { band, window } = scenario;
  const step = band.max - band.min;
  let extra = band.total - band.min * WINDOW_TICKS;
  const ahead = Array.from({ length: WINDOW_TICKS }, () => {
    const added = Math.min(step, extra);
    extra -= added;
    return band.min + added;
  });
  return {
    ahead,
    modes: ahead.map(() => "riding"),
    speeds: ahead.map(() => scenario.minSpeed),
    ticks: ahead.map((_, index) => window.from + index),
  };
};

const pairs = (count: number): number[] =>
  Array.from({ length: count }, (_, pair) => pair);

export interface Slowdown {
  readonly runner: number;
  readonly sim: number;
}

const warmWindows = (factor: number) => [
  {
    mean: TICK_MS * factor * 2,
    p95: TICK_MS * factor * 3,
    p99: COLD_TICK_MS * factor,
  },
  {
    mean: TICK_MS * factor,
    p95: TICK_MS * factor * 2,
    p99: TICK_MS * factor * 2,
  },
  {
    mean: TICK_MS * factor,
    p95: TICK_MS * factor * 2,
    p99: TICK_MS * factor * 2,
  },
];

const tickDurations = (factor: number): number[] =>
  Array.from(
    { length: WINDOW_TICKS },
    (_, index) =>
      TICK_MS *
      factor *
      (1 + ((index * SPREAD_STEP) % SPREAD_SPAN) / SPREAD_SPAN)
  );

const sampleOf = (
  scenario: Scenario,
  side: NodeSample["side"],
  task: ChildRecord["task"],
  file: string,
  measured: Partial<ChildRecord>
): NodeSample => ({
  file,
  record: {
    ...measured,
    runtime,
    scenario: scenario.id,
    scenarioHash: hashes.get(scenario.id) ?? scenarioHash(scenario),
    task,
  },
  side,
  startedAt: 0,
});

export const syntheticLane = (
  scenario: Scenario,
  slowdown: Slowdown,
  rowsB: WorkloadRows = validRows(scenario)
): NodeLane => {
  const rows = validRows(scenario);
  const workload = { police: scenario.police, racers: scenario.racers };
  const timed = (side: NodeSample["side"], pair: number) => {
    const factor = slowdown.runner * (side === "B" ? slowdown.sim : 1);
    return sampleOf(scenario, side, "time", `time-${pair}-${side}.json`, {
      ...workload,
      durations: Array.from({ length: TIMED_WINDOWS }, () =>
        tickDurations(factor)
      ).flat(),
      rows: side === "B" ? rowsB : rows,
      warmup: warmWindows(factor),
    });
  };
  const allocated = (side: NodeSample["side"], pair: number) =>
    sampleOf(scenario, side, "alloc", `alloc-${pair}-${side}.json`, {
      ...workload,
      allocation: {
        bytes: ALLOCATED_PER_TICK * WINDOW_TICKS,
        samplingInterval: 4096,
        tree: {},
      },
      rows: side === "B" ? rowsB : rows,
      warmup: warmWindows(slowdown.runner),
    });
  const snapshotted = (run: number): SnapshotSample => {
    const snapshot = {
      bytes: Array.from({ length: WINDOW_TICKS }, () => SNAPSHOT_BYTES),
      hash: tickDurations(SNAPSHOT_HASH_MS * slowdown.runner),
      restore: tickDurations(SNAPSHOT_RESTORE_MS * slowdown.runner),
      stamp: tickDurations(TIMING_STAMP_MS * slowdown.runner),
      write: tickDurations(SNAPSHOT_WRITE_MS * slowdown.runner),
    };
    const sample = sampleOf(
      scenario,
      "B",
      "snapshot",
      `snapshot-${run}-B.json`,
      { ...workload, rows: rowsB, snapshot }
    );
    return { ...sample, record: { ...sample.record, snapshot } };
  };
  const roomed = (part: RoomPart): RoomSample => {
    const room = {
      allocated: { client: 900, frame: 200, server: 900 },
      checkpoint: tickDurations(ROOM_CHECKPOINT_MS * slowdown.runner),
      checkpointBytes: [40_000],
      confirm: tickDurations(ROOM_CONFIRM_MS * slowdown.runner),
      part,
      resimulated: [5],
      rollback: tickDurations(ROOM_ROLLBACK_MS * slowdown.runner),
      seeds: roomPartSeeds(scenario.bench, part),
      tick: tickDurations(ROOM_TICK_MS * slowdown.runner),
    };
    const sample = sampleOf(scenario, "B", "room", `room-${part}-B.json`, {
      room,
    });
    return { ...sample, record: { ...sample.record, room } };
  };
  return {
    allocation: pairs(ALLOCATION_PAIRS).map((pair) => ({
      a: allocated("A", pair),
      b: allocated("B", pair),
      order: pair % 2 === 0 ? ["A", "B"] : ["B", "A"],
      pair,
    })),
    calibrations: pairs(TIMING_PAIRS + 1).map((index) =>
      sampleOf(scenario, "B", "calibrate", `calibrate-${index}.json`, {
        calibration: {
          checksums: [CHECKSUM],
          durations: Array.from(
            { length: CALIBRATION_SAMPLES },
            () => CALIBRATION_MS * slowdown.runner
          ),
          rounds: CALIBRATION_ROUNDS,
        },
      })
    ),
    rooms: [roomed(0), roomed(1), roomed(2)],
    scenario: scenario.id,
    snapshots: [snapshotted(0), snapshotted(1), snapshotted(2)],
    timing: pairs(TIMING_PAIRS).map((pair) => ({
      a: timed("A", pair),
      b: timed("B", pair),
      order: pair % 2 === 0 ? ["A", "B"] : ["B", "A"],
      pair,
    })),
    validation: [
      sampleOf(scenario, "A", "validate", "validate-A.json", {
        ...workload,
        rows,
      }),
      sampleOf(scenario, "B", "validate", "validate-B.json", {
        ...workload,
        rows: rowsB,
      }),
    ],
  };
};

const closure = (raw: number) => ({ files: [], gzip: raw / 4, raw });

export const syntheticBuild = (
  side: BuildRecord["side"],
  bikeBytes: number
): BuildRecord => ({
  artifactDigest: side,
  closures: {
    client: closure(CLOSURE_BYTES * 4),
    game: closure(CLOSURE_BYTES * 2),
    gameIncremental: closure(CLOSURE_BYTES),
    kit: closure(CLOSURE_BYTES),
    root: closure(CLOSURE_BYTES),
    uploaderIncremental: closure(CLOSURE_BYTES / 10),
    worker: closure(CLOSURE_BYTES),
  },
  durationMs: 0,
  glb: glbNames.map((name) => ({
    key: `${name}.glb`,
    name,
    raw: name === "bike" ? bikeBytes : CLOSURE_BYTES,
    sha256: name,
    textureBytes: 0,
  })),
  imageBytes: CLOSURE_BYTES,
  payloads: [],
  problems: [],
  side,
});

const identity = {
  dirty: false,
  harnessDigest: "harness",
  revision: "synthetic",
  sourceDigest: "source",
  sourceFiles: 1,
};

const sideBSample = (
  id: string,
  task: ChildRecord["task"],
  file: string,
  measured: Partial<ChildRecord>
): NodeSample => ({
  file,
  record: { ...measured, runtime, scenario: id, scenarioHash: id, task },
  side: "B",
  startedAt: 0,
});

const syntheticSideB = (
  id: string,
  slowdown: Slowdown,
  run: (durations: readonly number[]) => Partial<ChildRecord>,
  task: ChildRecord["task"]
): SideBLane => ({
  calibrations: pairs(SIDE_B_RUNS + 1).map((index) =>
    sideBSample(id, "calibrate", `${id}-calibrate-${index}.json`, {
      calibration: {
        checksums: [CHECKSUM],
        durations: Array.from(
          { length: CALIBRATION_SAMPLES },
          () => CALIBRATION_MS * slowdown.runner
        ),
        rounds: CALIBRATION_ROUNDS,
      },
    })
  ),
  runs: pairs(SIDE_B_RUNS).map((index) =>
    sideBSample(
      id,
      task,
      `${id}-run-${index}.json`,
      run(tickDurations(slowdown.runner * slowdown.sim))
    )
  ),
});

export const syntheticRoadLife = (
  slowdown: Slowdown,
  fewestCrossCars: number = ROAD_LIFE.leastCrossCars
): SideBLane =>
  syntheticSideB(
    ROAD_LIFE.id,
    slowdown,
    (durations) => ({
      durations,
      roadLife: {
        fewestCrossCars,
        fewestWalkers: ROAD_LIFE.leastWalkers,
        mostRacersAtCrossing: ROAD_LIFE.leastRacersAtCrossing,
      },
    }),
    "roadLife"
  );

export const syntheticLobby = (
  slowdown: Slowdown,
  routed: number = LOBBY_BENCH.leastRouted
): SideBLane =>
  syntheticSideB(
    LOBBY_BENCH.id,
    slowdown,
    (durations) => ({
      durations,
      lobby: { fewestMoving: LOBBY_BENCH.leastMoving, routed },
    }),
    "lobby"
  );

export const syntheticRaceSound = (
  slowdown: Slowdown,
  mostHeard: number = RACE_SOUND_BENCH.leastHeard
): SideBLane =>
  syntheticSideB(
    RACE_SOUND_BENCH.id,
    slowdown,
    (durations) => ({
      durations,
      raceSound: {
        fewestHeard: 0,
        mostHeard,
        posted: WINDOW_TICKS,
        scheduled: 1,
      },
    }),
    "raceSound"
  );

export const samplesOf = (
  comparisonId: string,
  node: readonly NodeLane[],
  build: { readonly A: BuildRecord; readonly B: BuildRecord },
  roadLife: SideBLane = syntheticRoadLife({ runner: 1, sim: 1 }),
  lobby: SideBLane = syntheticLobby({ runner: 1, sim: 1 }),
  raceSound: SideBLane = syntheticRaceSound({ runner: 1, sim: 1 })
): Samples => ({
  build,
  comparisonId,
  lanes: ["node", "build"],
  lobby,
  mode: "gate",
  node,
  raceSound,
  roadLife,
  sides: { A: identity, B: identity },
  version: 1,
});

export const BIKE_BYTES = 122_108;

export const steadyLanes = (slowdown: Slowdown): NodeLane[] =>
  scenarios.map((scenario) => syntheticLane(scenario, slowdown));

const unusedGpuLimits = (): Limit[] =>
  requiredRows(["gpu"], [], perfEnvironments).map(
    ({ environment, kind, scenario }) => ({
      baseline: 0,
      derivation: "synthetic",
      direction: kind.direction,
      environment,
      metric: kind.metric,
      paired: kind.paired,
      scenario,
      source: "synthetic",
      unit: kind.unit,
      value: 0,
    })
  );

const SYNTHETIC_P99_MARGIN = 1.2;

const recordedLimits = (
  observations: readonly Observation[],
  environments: readonly string[]
): Limit[] =>
  requiredRows(["node"], environments, [])
    .filter(({ kind }) => kind.rule === "normalised" || kind.rule === "paired")
    .map(({ environment, kind, scenario }) => {
      const of = (metric: string, at: string | null) =>
        observations.find(
          (each) =>
            each.metric === metric &&
            each.scenario === at &&
            each.environment === environment
        );
      const sideA = median(
        of(SIDE_A_METRIC, scenario ?? UNSCOPED_SIDE_A)?.runs.a ?? []
      );
      const normalised =
        (of(kind.metric, scenario)?.value ?? Number.NaN) / sideA;
      const value =
        kind.rule === "paired"
          ? (kind.paired ?? SYNTHETIC_P99_MARGIN)
          : normalised * recordedRule.headroom;
      return {
        baseline: kind.rule === "paired" ? 1 : normalised,
        derivation: "synthetic",
        direction: kind.direction,
        environment,
        metric: kind.metric,
        paired: kind.paired,
        scenario,
        source: "synthetic",
        unit: limitUnit(kind),
        value,
      };
    });

export const syntheticBudgets = (build: {
  readonly A: BuildRecord;
  readonly B: BuildRecord;
}): Budgets => {
  const { observations, proposal } = evaluateBaseline({
    ...samplesOf("baseline", steadyLanes({ runner: 1, sim: 1 }), build),
    mode: "baseline",
  });
  return {
    baseline: {
      raw: [],
      revision: "synthetic",
      summary: "summary.json",
      summarySha256: "0",
    },
    limits: [
      ...proposal.limits,
      ...recordedLimits(observations, Object.keys(proposal.nodeProfiles)),
      ...unusedGpuLimits(),
    ],
    nodeProfiles: proposal.nodeProfiles,
    version: 1,
  };
};
