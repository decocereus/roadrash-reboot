import type { BikeId } from "@racer/sim/bikes";
import { firstRacers, roomSetup } from "@racer/sim/room";
import { rosterOf } from "@racer/sim/state";
import type { RiderId } from "@racer/sim/state";
import { trackFor } from "@racer/track/roads";

import { practiceSetup } from "./field.ts";
import type { CareerRaceSetup, PracticeRace } from "./field.ts";
import { launchRules } from "./rules.ts";
import type { RaceRules } from "./rules.ts";
import type { RacerId } from "./state.ts";
import type { RoadId, Tier } from "./tables.ts";

const roomRules: RaceRules = {
  ...launchRules,
  bikeMatches: [],
  celebrities: false,
};

export const trafficChoices = ["light", "normal", "heavy"] as const;
export const policeChoices = ["none", "normal", "many"] as const;

export type TrafficChoice = (typeof trafficChoices)[number];
export type PoliceChoice = (typeof policeChoices)[number];

export interface RoomChoice {
  readonly police: PoliceChoice;
  readonly roadId: RoadId;
  readonly tier: Tier;
  readonly traffic: TrafficChoice;
}

export interface RoomRule extends RoomChoice {
  readonly bikeId: BikeId;
}

const trafficScale = {
  heavy: 1.5,
  light: 0.5,
  normal: 1,
} as const satisfies Record<TrafficChoice, number>;

const policeScale = {
  many: 1.5,
  none: 0,
  normal: 1,
} as const satisfies Record<PoliceChoice, number>;

export const ROOM_FIELD_SIZE = roomRules.fieldSize;

export interface SeatedRace {
  readonly setup: CareerRaceSetup;
  readonly humans: readonly RiderId[];
  readonly road: RoadId;
}

const fairStartFor = (
  setup: CareerRaceSetup,
  humans: number
): CareerRaceSetup => {
  const { aggression, bike, skill, weapon } = setup.player;
  return {
    ...setup,
    gridOrder: "playerFirst",
    rivals: setup.rivals.map((rival, at) =>
      at < humans - 1
        ? { ...rival, aggression, bike, skill, weapon }
        : { ...rival, bike }
    ),
  };
};

export const seatedRace = (
  seed: number,
  seats: number,
  rule: RoomRule
): SeatedRace => {
  const race: PracticeRace = { ...rule, seed };
  const practice = practiceSetup(roomRules, race, trackFor(race.roadId));
  const field: CareerRaceSetup = {
    ...practice,
    conditions: {
      ...practice.conditions,
      trafficDensity:
        practice.conditions.trafficDensity * trafficScale[rule.traffic],
    },
    police: {
      ...practice.police,
      count: Math.ceil(practice.police.count * policeScale[rule.police]),
    },
  };
  const humans = firstRacers(field, seats);
  return {
    humans,
    road: race.roadId,
    setup: roomSetup(fairStartFor(field, humans.length), humans),
  };
};

export type GuestNames = ReadonlyMap<RacerId, string>;
export type GuestColours = ReadonlyMap<RacerId, number>;

export const byGuest = <Value>(
  setup: CareerRaceSetup,
  me: RiderId,
  values: readonly Value[]
): ReadonlyMap<RacerId, Value> => {
  const humans = firstRacers(setup, values.length);
  const { player, rivals } = rosterOf(setup);
  const map = new Map<RacerId, Value>();
  for (let slot = 0; slot < setup.field.length; slot += 1) {
    const rival = setup.field[slot];
    const seat = rivals[slot];
    if (rival !== undefined && seat !== undefined) {
      const rider = seat === me ? player : seat;
      const value = values[humans.indexOf(rider)];
      if (value !== undefined) {
        map.set(rival, value);
      }
    }
  }
  return map;
};
