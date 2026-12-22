import { bikeDefinitions } from "@racer/content/bikes";
import { idsOf } from "@racer/content/rows";
import { bikeVisuals } from "@racer/content/visuals";
import type { BikeVisual } from "@racer/content/visuals";

export const bikeModelIds = idsOf<BikeVisual>(bikeVisuals);

export type BikeModelId = (typeof bikeModelIds)[number];

interface BikeLook {
  readonly model: BikeModelId;
  readonly livery: { readonly bike: number; readonly trim: number };
}

const looksById: ReadonlyMap<string, BikeLook> = new Map(
  bikeDefinitions.map(({ id, looks }) => [id, looks])
);

export const bikeLookFor = (bikeId: string): BikeLook => {
  const look = looksById.get(bikeId);
  if (look === undefined) {
    throw new Error(`No bike model draws the bike ${bikeId}.`);
  }
  return look;
};
