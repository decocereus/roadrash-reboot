import { createRace, defaultSetup } from "@racer/sim/race";
import { PLAYER_RIDER, riderOf } from "@racer/sim/state";
import type { BikeSpec, RaceState } from "@racer/sim/state";
import { trackFor } from "@racer/track/roads";

const AT = 400;
const OUT_OF_EARSHOT = 2000;

const setup = defaultSetup(trackFor("ridge-road"), 7);

export const passingField = (bike: BikeSpec = setup.player.bike): RaceState => {
  const race = createRace({ ...setup, player: { ...setup.player, bike } });
  for (const rider of race.riders) {
    rider.s = AT + OUT_OF_EARSHOT;
    rider.x = 0;
  }
  for (const car of race.cars) {
    car.s = AT + OUT_OF_EARSHOT;
  }
  const me = riderOf(race.riders, PLAYER_RIDER);
  if (me) {
    me.s = AT;
  }
  return race;
};

export const placeCar = (
  race: RaceState,
  index: number,
  gap: number,
  speed = 0
): void => {
  const car = race.cars[index];
  if (!car) {
    throw new Error(`The race has no car ${String(index)}.`);
  }
  car.s = AT + gap;
  car.x = 0;
  car.speed = speed;
};
