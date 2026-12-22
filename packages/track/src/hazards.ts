import { pieceSpans, sampleAlong } from "./alignment.ts";
import { crossingReservationOf } from "./crossings.ts";
import { openLanesAt, vergeHalfWidthAt } from "./districts.ts";
import { cos, sin } from "./math.ts";
import { createRandom, nextSeed } from "./random.ts";
import type { Random } from "./random.ts";
import { regions } from "./regions.ts";
import type { HazardSetting, Region } from "./regions.ts";
import type { Track } from "./track.ts";

export const hazardKinds = ["oil", "rock", "pothole"] as const;

export type HazardKind = (typeof hazardKinds)[number];

export interface HazardSize {
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly height: number;
}

export const hazardSizes = {
  oil: { halfLength: 2.6, halfWidth: 1.1, height: 0 },
  pothole: { halfLength: 0.5, halfWidth: 0.6, height: 0 },
  rock: { halfLength: 0.3, halfWidth: 0.3, height: 0.3 },
} as const satisfies Record<HazardKind, HazardSize>;

export interface HazardPlacement {
  readonly id: string;
  readonly kind: HazardKind;
  readonly rarity: number;
  readonly setting: HazardSetting;
  readonly s: number;
  readonly x: number;
}

const HAZARD_SIGHT = 25;
export const HAZARD_START_CLEARANCE = 450;
export const HAZARD_FINISH_CLEARANCE = 150;
const HAZARD_LEAST_GAP = 60;
const BEND_TURN = (20 * Math.PI) / 180;
const SIGHT_STEP = 5;
const EYE_HEIGHT = 1.2;
const TARGET_HEIGHT = 0.1;
const SIGHT_GROUND_CLEARANCE = 0.05;
const HAZARD_SEED_SALT = 0x4b_c2;
const SHORTEST_GAP_SHARE = 0.6;
const GAP_SPREAD_SHARE = 0.8;
const SAME_WAY_SHARE = 0.7;
const SEAM_SHARE = 0.5;
const EDGE_MARGIN = 0.05;
const TURN_IN_SHARE = 0.15;
const EXIT_RUN = 20;
const CREST_CLIMB = 6;
const CREST_RUN = 30;
const SNAP_REACH = 250;
const APEX_REACH = 0.7;
const SEAM_SPREAD = 0.9;
export const HAZARD_TIGHT_CURVATURE = 0.0015;
export const HAZARD_GENTLE_CURVATURE = 0.0003;
export const ONLY_LANE_OIL_CURVATURE = 0.008;
const BEND_LEAD = 10;
const BEND_RUNOUT = 40;
const LANE_SPREAD = {
  oil: 0.5,
  pothole: 0.9,
  rock: 1.2,
} as const satisfies Record<HazardKind, number>;

type Road = Omit<Track, "hazards" | "walkSites">;

type Bend = "straight" | "gentle" | "tight";

interface Ground {
  readonly bend: Bend;
  readonly takesOil: boolean;
  readonly takesRock: boolean;
}

interface Place {
  readonly s: number;
  readonly setting: HazardSetting;
  readonly inside: number;
}

const kindOf = (
  { hazardHabit, hazardMix: mix }: Region,
  roll: number,
  setting: HazardSetting,
  ground: Ground
): HazardKind => {
  const weight = hazardHabit[setting];
  const oil = ground.takesOil ? mix.oil * weight.oil : 0;
  const rock = ground.takesRock ? mix.rock * weight.rock : 0;
  const total = oil + rock + mix.pothole * weight.pothole;
  if (roll * total < oil) {
    return "oil";
  }
  return roll * total < oil + rock ? "rock" : "pothole";
};

const laneOf = (road: Road, open: number, roll: number): number => {
  const sameWay = roll < SAME_WAY_SHARE;
  const lanes = sameWay ? road.sameWayLanes : road.oncomingLanes;
  const share = sameWay
    ? roll / SAME_WAY_SHARE
    : (roll - SAME_WAY_SHARE) / (1 - SAME_WAY_SHARE);
  return lanes[Math.min(open - 1, Math.floor(share * open))] ?? lanes[0];
};

const seamOf = (road: Road, open: number, roll: number): number =>
  Math.min(open - 1, Math.floor(roll * open)) * road.plan.laneWidth;

const sameWayLaneToward = (road: Road, open: number, side: number): number =>
  road.sameWayLanes
    .slice(0, open)
    .toSorted((left, right) => (right - left) * side)[0] ??
  road.sameWayLanes[0];

const centreOf = (
  road: Road,
  place: Place,
  kind: HazardKind,
  laneRoll: number,
  offsetRoll: number
): number => {
  const open = openLanesAt(road, place.s);
  const spread = (offsetRoll * 2 - 1) * LANE_SPREAD[kind];
  if (place.setting === "apex") {
    return (
      sameWayLaneToward(road, open, place.inside) +
      place.inside * offsetRoll * APEX_REACH * road.plan.laneWidth
    );
  }
  if (place.setting === "turnIn" || place.setting === "exit") {
    return (
      sameWayLaneToward(road, open, -place.inside) -
      place.inside * offsetRoll * LANE_SPREAD[kind]
    );
  }
  if (place.setting === "crest") {
    return laneOf(road, open, laneRoll) + spread;
  }
  if (laneRoll < SEAM_SHARE) {
    return (
      seamOf(road, open, laneRoll / SEAM_SHARE) +
      (offsetRoll * 2 - 1) * SEAM_SPREAD
    );
  }
  return (
    laneOf(road, open, (laneRoll - SEAM_SHARE) / (1 - SEAM_SHARE)) + spread
  );
};

const laneEdgeOf = (
  road: Road,
  open: number,
  kind: HazardKind,
  x: number,
  offsetRoll: number
): number => {
  const lane =
    [
      ...road.sameWayLanes.slice(0, open),
      ...road.oncomingLanes.slice(0, open),
    ].toSorted((left, right) => Math.abs(left - x) - Math.abs(right - x))[0] ??
    road.sameWayLanes[0];
  const side = Math.sign(x - lane) || (offsetRoll < SEAM_SHARE ? -1 : 1);
  return (
    lane +
    side * (road.plan.laneWidth / 2 - hazardSizes[kind].halfWidth - EDGE_MARGIN)
  );
};

const acrossOf = (
  road: Road,
  place: Place,
  kind: HazardKind,
  bend: Bend,
  laneRoll: number,
  offsetRoll: number
): number => {
  const open = openLanesAt(road, place.s);
  const reach =
    open * road.plan.laneWidth - hazardSizes[kind].halfWidth - EDGE_MARGIN;
  const centre = centreOf(road, place, kind, laneRoll, offsetRoll);
  const x =
    kind === "rock" && bend === "gentle"
      ? laneEdgeOf(road, open, kind, centre, offsetRoll)
      : centre;
  return Math.min(reach, Math.max(-reach, x));
};

interface Spot {
  x: number;
  y: number;
  z: number;
}

const spotOf = (road: Road, s: number, x: number, lift: number, out: Spot) => {
  const heading = sampleAlong(road, road.heading, s);
  out.x = sampleAlong(road, road.worldX, s) + cos(heading) * x;
  out.y = sampleAlong(road, road.worldY, s) + lift;
  out.z = sampleAlong(road, road.worldZ, s) + sin(heading) * x;
};

const eye: Spot = { x: 0, y: 0, z: 0 };
const target: Spot = { x: 0, y: 0, z: 0 };

const seenFrom = (road: Road, s: number, x: number, distance: number) => {
  const from = s - distance;
  spotOf(road, from, x, EYE_HEIGHT, eye);
  spotOf(road, s, x, TARGET_HEIGHT, target);
  const steps = Math.ceil(distance / SIGHT_STEP);
  for (let step = 1; step < steps; step += 1) {
    const share = step / steps;
    const along = from + distance * share;
    const heading = sampleAlong(road, road.heading, along);
    const chordX = eye.x + (target.x - eye.x) * share;
    const chordY = eye.y + (target.y - eye.y) * share;
    const chordZ = eye.z + (target.z - eye.z) * share;
    const across =
      (chordX - sampleAlong(road, road.worldX, along)) * cos(heading) +
      (chordZ - sampleAlong(road, road.worldZ, along)) * sin(heading);
    const ground =
      sampleAlong(road, road.worldY, along) + SIGHT_GROUND_CLEARANCE;
    if (Math.abs(across) > vergeHalfWidthAt(road, along) || chordY < ground) {
      return false;
    }
  }
  return true;
};

export const inSight = (road: Road, s: number, x: number): boolean =>
  seenFrom(road, s, x, HAZARD_SIGHT);

const bendOf = (sharpest: number): Bend => {
  if (sharpest >= HAZARD_TIGHT_CURVATURE) {
    return "tight";
  }
  return sharpest >= HAZARD_GENTLE_CURVATURE ? "gentle" : "straight";
};

const groundAt = (road: Road, s: number): Ground => {
  let sharpest = 0;
  for (
    let along = s - BEND_LEAD;
    along <= s + BEND_RUNOUT;
    along += SIGHT_STEP
  ) {
    sharpest = Math.max(
      sharpest,
      Math.abs(sampleAlong(road, road.curvature, along))
    );
  }
  const bend = bendOf(sharpest);
  const onlyLane = openLanesAt(road, s) === 1;
  return {
    bend,
    takesOil: !onlyLane || sharpest < ONLY_LANE_OIL_CURVATURE,
    takesRock: !onlyLane && bend !== "tight",
  };
};

const clearOfCrossings = (road: Road, s: number, halfLength: number): boolean =>
  road.plan.crossings.every((rule) => {
    const [from, to] = crossingReservationOf(rule);
    return s + halfLength < from || s - halfLength > to;
  });

const placeable = (
  road: Road,
  kind: HazardKind,
  s: number,
  x: number
): boolean =>
  s >= HAZARD_START_CLEARANCE &&
  clearOfCrossings(road, s, hazardSizes[kind].halfLength) &&
  inSight(road, s, x);

const placesOf = (road: Road): Place[] => {
  const places: Place[] = [];
  const spans = pieceSpans(road.plan.pieces);
  for (const [index, span] of spans.entries()) {
    const { from, piece, to } = span;
    if (Math.abs(span.turn) >= BEND_TURN) {
      const middle = from + piece.length / 2;
      const inside = Math.sign(sampleAlong(road, road.curvature, middle)) || 1;
      places.push(
        { inside, s: from + piece.length * TURN_IN_SHARE, setting: "turnIn" },
        { inside, s: middle, setting: "apex" },
        { inside, s: to + EXIT_RUN, setting: "exit" }
      );
    }
    const next = spans[index + 1];
    if (span.climb >= CREST_CLIMB && next && next.climb <= 0) {
      places.push({ inside: 0, s: to + CREST_RUN, setting: "crest" });
    }
  }
  return places.toSorted((left, right) => left.s - right.s);
};

const gapOf = (rate: number, random: Random): number =>
  (1000 / rate) * (SHORTEST_GAP_SHARE + GAP_SPREAD_SHARE * random());

const snapTo = (
  places: readonly Place[],
  claimed: Set<Place>,
  s: number,
  after: number,
  roll: number
): Place | undefined => {
  const reachable = places.filter(
    (place) =>
      !claimed.has(place) &&
      place.s <= s &&
      place.s >= s - SNAP_REACH &&
      place.s >= after
  );
  return reachable[Math.floor(roll * reachable.length)];
};

export const placeHazards = (road: Road): HazardPlacement[] => {
  const rate = road.plan.hazardsPerKilometre;
  if (!Number.isFinite(rate) || rate <= 0) {
    return [];
  }
  const region = regions[road.plan.region];
  const random = createRandom(nextSeed(road.plan.seed + HAZARD_SEED_SALT));
  const places = placesOf(road);
  const claimed = new Set<Place>();
  const placed: HazardPlacement[] = [];
  let candidate = 0;
  let last = Number.NEGATIVE_INFINITY;
  for (
    let s = HAZARD_START_CLEARANCE + gapOf(rate, random) / 2;
    s < road.length;
    s += gapOf(rate, random)
  ) {
    candidate += 1;
    const kindRoll = random();
    const laneRoll = random();
    const offsetRoll = random();
    const placedRoll = random();
    const placeRoll = random();
    const after = last + HAZARD_LEAST_GAP;
    const snapped = snapTo(places, claimed, s, after, placeRoll);
    const options: Place[] = [
      ...(snapped ? [snapped] : []),
      ...(s >= after ? [{ inside: 0, s, setting: "traffic" } as const] : []),
    ];
    const chosen = options
      .map((place) => {
        const ground = groundAt(road, place.s);
        const kind = kindOf(region, kindRoll, place.setting, ground);
        return {
          kind,
          place,
          x: acrossOf(road, place, kind, ground.bend, laneRoll, offsetRoll),
        };
      })
      .find(({ kind, place, x }) => placeable(road, kind, place.s, x));
    if (!chosen) {
      continue;
    }
    claimed.add(chosen.place);
    last = chosen.place.s;
    if (chosen.place.s <= road.length - HAZARD_FINISH_CLEARANCE) {
      placed.push({
        id: `hazard-${candidate}`,
        kind: chosen.kind,
        rarity: placedRoll,
        s: chosen.place.s,
        setting: chosen.place.setting,
        x: chosen.x,
      });
    }
  }
  const byRoll = placed.toSorted((one, other) => one.rarity - other.rarity);
  const picks = road.plan.hazardFloors.flatMap(({ from, to }) =>
    byRoll.filter(({ s }) => s >= from && s <= to).slice(0, 1)
  );
  const ranked = [...byRoll];
  for (const pick of picks) {
    const first = ranked.findIndex(
      (hazard) => hazard.kind === pick.kind && !picks.includes(hazard)
    );
    const own = ranked.indexOf(pick);
    if (first !== -1 && first < own) {
      ranked[own] = ranked[first] ?? pick;
      ranked[first] = pick;
    }
  }
  return placed.map((hazard) => ({
    ...hazard,
    rarity: ranked.indexOf(hazard) / placed.length,
  }));
};
