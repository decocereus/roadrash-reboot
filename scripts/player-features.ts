import type { FeatureEntry } from "./feature-map.ts";
import { sceneCounts } from "./screen-features.ts";

export const simTick = [
  "sim.ticksPerSecond",
  "sim.tick.p95",
  "sim.tick.p99",
  "sim.allocatedBytesPerTick",
];

export const playerFeatures: readonly FeatureEntry[] = [
  {
    docs: [
      "docs/architecture/riding-model.md#riding-model",
      "docs/handling-matrix.md#fields",
      "docs/design/game-design.md#6-bike-catalogue",
    ],
    id: "riding",
    kind: "feature",
    owns: [
      "packages/sim/src/rider.ts",
      "packages/sim/src/rider-drive.ts",
      "packages/sim/src/engine.ts",
      "packages/sim/src/bikes.ts",
      "packages/sim/src/riding.test.ts",
      "packages/sim/src/braking-and-cornering.test.ts",
      "packages/sim/src/engine-and-tuck.test.ts",
      "apps/web/src/game/input.ts",
      "apps/web/src/game/held-keys.ts",
      "apps/web/src/key-target.ts",
      "apps/web/test/input.test.ts",
      "tools/handling/**",
    ],
    perf: simTick,
    start: [
      "packages/sim/src/rider-drive.ts",
      "apps/web/src/game/input.ts",
      "tools/handling/hands-off.ts",
    ],
    summary:
      "How the bike answers the keys and the gamepad: throttle, brakes, steering, the push of a bend, grass, gears and the tuck, with each bike's numbers in its `BikeSpec`.",
    title: "Riding, handling and controls",
    verify: ["riding-and-fighting.md"],
  },
  {
    docs: [
      "docs/architecture/riding-model.md#riding-model",
      "docs/design/game-design.md#condition-by-speed",
      "docs/design/game-design.md#the-fall-by-speed",
    ],
    id: "crashes",
    kind: "feature",
    owns: [
      "packages/sim/src/rider-crash.ts",
      "packages/sim/src/rider-collisions.ts",
      "packages/sim/src/rider-recovery.ts",
      "packages/sim/src/crash-and-recovery.test.ts",
      "packages/sim/src/on-foot.test.ts",
      "packages/sim/src/run-over.test.ts",
    ],
    perf: simTick,
    start: [
      "packages/sim/src/rider-collisions.ts",
      "packages/sim/src/rider-crash.ts",
      "packages/sim/src/rider-recovery.ts",
    ],
    summary:
      "Hitting a car, a prop or another rider, the throw and the slide, bike condition, and the run back to the bike on foot until the rider remounts.",
    title: "Crashes and getting back on",
    verify: ["riding-and-fighting.md"],
  },
  {
    docs: [
      "docs/architecture/riding-model.md#riding-model",
      "docs/design/tracks.md#the-crest-rule",
      "docs/design/tracks.md#carriers-and-humps",
    ],
    id: "jumps",
    kind: "feature",
    owns: [
      "packages/sim/src/rider-flight.ts",
      "packages/sim/src/jumps.test.ts",
      "apps/web/src/game/puffs.ts",
    ],
    perf: simTick,
    start: ["packages/sim/src/rider-flight.ts", "apps/web/src/game/puffs.ts"],
    summary:
      "Crests and truck ramps that launch the bike, flight, judged landings, and the landing dust and sparks drawn for them.",
    title: "Jumps and landings",
    verify: ["jumps.md"],
  },
  {
    docs: [
      "docs/architecture/riding-model.md#hazards-as-race-state",
      "docs/design/tracks.md#hazards",
      "docs/design/tracks.md#where-hazards-lie",
    ],
    id: "hazards",
    kind: "feature",
    owns: [
      "packages/track/src/hazards.ts",
      "packages/sim/src/hazard*.ts",
      "apps/web/src/game/hazards.ts",
    ],
    perf: simTick,
    start: [
      "packages/track/src/hazards.ts",
      "packages/sim/src/hazards.ts",
      "apps/web/src/game/hazards.ts",
    ],
    summary:
      "Oil slicks, rocks and potholes: where the track schedules them, what touching one does to a bike by speed and lean, and how each is drawn.",
    title: "Road hazards",
    verify: ["hazards.md"],
  },
  {
    docs: ["docs/architecture/tracks.md#tracks"],
    id: "traffic",
    kind: "feature",
    owns: [
      "packages/sim/src/carrier.ts",
      "packages/sim/src/carrier-roads.test.ts",
      "packages/sim/src/carrier.test.ts",
      "packages/sim/src/traffic.ts",
      "packages/sim/src/lane-seats.ts",
      "packages/sim/src/lanes.test.ts",
      "packages/sim/src/lanes-closing.test.ts",
    ],
    perf: simTick,
    start: ["packages/sim/src/traffic.ts"],
    summary:
      "Same-way and oncoming cars in every lane, spawned from each road's traffic density and kept clear of the start, merging into the open lanes where a district narrows and returning home after; the cars are drawn by `createFleet` in the riders-on-screen entry.",
    title: "Traffic",
    verify: [],
  },
  {
    docs: [
      "docs/architecture/tracks.md#junctions-and-crossings",
      "docs/design/tracks.md#junctions-and-crossings",
    ],
    id: "junctions",
    kind: "feature",
    owns: [
      "packages/track/src/crossings*.ts",
      "packages/sim/src/signals*.ts",
      "packages/sim/src/junction-traffic*.ts",
      "packages/sim/src/cross-traffic*.ts",
      "packages/track/src/walk-sites*.ts",
      "packages/sim/src/pedestrians*.ts",
      "apps/web/src/game/junctions.ts",
      "apps/web/src/game/road-sheet.ts",
      "apps/web/src/game/walker*.ts",
      "apps/web/test/walker-*.ts",
      "apps/web/test/junction-*.ts",
      "tools/perf/road-life.ts",
      "tools/perf/src/node-road-life.ts",
      "tools/perf/src/road-life.ts",
    ],
    perf: [...sceneCounts, "roadLife.tick.p95"],
    start: [
      "packages/track/src/crossings.ts",
      "packages/sim/src/signals.ts",
      "apps/web/src/game/junctions.ts",
    ],
    summary:
      "Junctions, cross roads and pedestrian crossings a road declares, their lights, the pedestrians on them, the cars on the cross roads, the main-road traffic that queues at a red, and how each is drawn: the arms, zebras, stop lines and signal heads.",
    title: "Junctions and crossings",
    verify: ["junctions.md"],
  },
  {
    docs: [
      "docs/architecture/riding-model.md#riding-model",
      "docs/design/game-design.md#7-weapons",
    ],
    id: "combat",
    kind: "feature",
    owns: [
      "packages/sim/src/combat.ts",
      "packages/sim/src/weapons.ts",
      "packages/sim/src/combat.test.ts",
      "packages/sim/src/weapons-and-grudges.test.ts",
    ],
    perf: simTick,
    start: ["packages/sim/src/combat.ts", "packages/sim/src/weapons.ts"],
    summary:
      "Punches, kicks and weapon swings: reach, timing, damage, shove and stun, stealing a weapon with a kick, and grudges between riders.",
    title: "Fighting and weapons",
    verify: ["riding-and-fighting.md"],
  },
  {
    docs: [
      "docs/architecture/riding-model.md#riding-model",
      "docs/design/game-design.md#8-police",
    ],
    id: "police",
    kind: "feature",
    owns: ["packages/sim/src/police*.ts", "packages/career/src/police*.ts"],
    perf: simTick,
    start: ["packages/sim/src/police.ts"],
    summary:
      "Parked cops along the road, the chase, the bust window and the arrest, with the measured bust rates that the career's police balance test holds.",
    title: "Police and busts",
    verify: ["riding-and-fighting.md"],
  },
  {
    docs: [
      "docs/architecture/riding-model.md#riding-model",
      "docs/design/game-design.md#pilot-rules-two-riders-need",
    ],
    id: "pilot",
    kind: "feature",
    owns: ["packages/sim/src/pilot*.ts", "apps/web/test/pilot-replay*.ts"],
    perf: simTick,
    start: [
      "packages/sim/src/pilot.ts",
      "packages/sim/src/pilot-corners.ts",
      "packages/sim/src/pilot-lines.ts",
    ],
    summary:
      "The AI rider behind every rival, every cop and `?autopilot`: corner speeds, line choice around traffic and hazards, truck jumps, fights and pursuit, planned inside the tick from the race's own state.",
    title: "AI riders (the pilot)",
    verify: [],
  },
  {
    docs: ["docs/architecture/race-setup.md#bike-and-rider-tables"],
    id: "content-tables",
    kind: "feature",
    owns: [
      "packages/content/**",
      "packages/sim/src/definitions.test.ts",
      "packages/sim/src/setup-ranges.ts",
    ],
    perf: [],
    start: [
      "packages/content/src/bikes.ts",
      "packages/content/src/riders.ts",
      "packages/content/src/visuals.ts",
    ],
    summary:
      "One table row per bike and per rider: riding numbers, shop details, lines, art and model. The sim, the career and the browser all read their part of a row, and a race refuses numbers outside their range.",
    title: "Bike and rider tables",
    verify: ["career.md"],
  },
  {
    docs: [
      "docs/architecture/race-setup.md#race-setup-and-cast",
      "docs/design/game-design.md#9-rival-cast",
      "docs/design/game-design.md#10-memory",
    ],
    id: "rivals",
    kind: "feature",
    owns: [
      "packages/sim/src/cast.ts",
      "packages/career/src/field.ts",
      "packages/career/src/memory.ts",
      "packages/career/src/lines.ts",
      "packages/career/src/field-and-rivals.test.ts",
    ],
    perf: [],
    start: [
      "packages/sim/src/cast.ts",
      "packages/career/src/field.ts",
      "packages/career/src/lines.ts",
    ],
    summary:
      "The sixteen ordinary rivals, the six celebrity rivals and two officers, their colours, who is drawn into a career race and on which bike, what each rival remembers, and every line the cast says.",
    title: "Rivals, the field and their lines",
    verify: ["career.md"],
  },
  {
    docs: [
      "docs/architecture/career.md#career",
      "docs/design/game-design.md#5-economy",
    ],
    id: "career-money",
    kind: "feature",
    owns: [
      "packages/career/src/tables.ts",
      "packages/career/src/shop.ts",
      "packages/career/src/settle.ts",
      "packages/career/src/outcome.ts",
      "packages/career/src/result.ts",
      "packages/career/src/economy-and-shop.test.ts",
      "packages/career/src/debt-and-repair.test.ts",
      "packages/career/src/settlement.test.ts",
      "packages/career/src/last-result.test.ts",
    ],
    perf: [],
    start: [
      "packages/career/src/settle.ts",
      "packages/career/src/tables.ts",
      "packages/career/src/shop.ts",
    ],
    summary:
      "Prizes, repair bills, fines, debt and the rewarded ad, buying and selling bikes, and how a finished, wrecked, busted or quit race is settled into the ledger.",
    title: "Career money and settlement",
    verify: ["career.md"],
  },
  {
    docs: [
      "docs/architecture/career.md#career",
      "docs/design/game-design.md#4-career-structure",
      "docs/design/game-design.md#11-story",
    ],
    id: "career-progression",
    kind: "feature",
    owns: [
      "packages/career/src/state.ts",
      "packages/career/src/season.ts",
      "packages/career/src/story.ts",
      "packages/career/src/career-fixtures.ts",
      "packages/career/src/progression-and-story.test.ts",
      "packages/career/src/season.test.ts",
    ],
    perf: [],
    start: [
      "packages/career/src/state.ts",
      "packages/career/src/story.ts",
      "packages/career/src/season.ts",
    ],
    summary:
      "The career state itself, tiers, qualification and promotion, the season board, the story beats and the endings.",
    title: "Career tiers, season and story",
    verify: ["career.md"],
  },
];
