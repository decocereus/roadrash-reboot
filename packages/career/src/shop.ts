import { bikeIds, bikes } from "@racer/sim/bikes";
import type { BikeId } from "@racer/sim/bikes";
import type { BikeClass } from "@racer/sim/state";

import type { CareerState } from "./state.ts";
import {
  arrivalOf,
  repairBill,
  REPOSSESSION_BIKE,
  tradeInOf,
} from "./tables.ts";
import type { Tier } from "./tables.ts";

export type BuyRefusal = "closed" | "owned" | "locked" | "inDebt" | "short";

export interface ShopRow {
  readonly bikeId: BikeId;
  readonly name: string;
  readonly bikeClass: BikeClass;
  readonly price: number;
  readonly arrivesAt: Tier;
  readonly owned: boolean;
  readonly leftAfter: number;
  readonly repair: number;
  readonly refusal: BuyRefusal | null;
}

export const spendingPower = (career: CareerState): number =>
  career.cash + tradeInOf(career.bikeId);

const buyPriceOf = (bikeId: BikeId): number =>
  bikeId === REPOSSESSION_BIKE ? 0 : bikes[bikeId].price;

const shopClosed = (career: CareerState): boolean =>
  career.gameOver || career.activeRace !== null;

const refusalOf = (career: CareerState, bikeId: BikeId): BuyRefusal | null => {
  if (shopClosed(career)) {
    return "closed";
  }
  if (bikeId === career.bikeId) {
    return "owned";
  }
  if (arrivalOf(bikeId) > career.tier) {
    return "locked";
  }
  if (career.cash < 0) {
    return "inDebt";
  }
  return spendingPower(career) < buyPriceOf(bikeId) ? "short" : null;
};

export const shopStock = (career: CareerState): readonly ShopRow[] =>
  bikeIds.map((bikeId) => {
    const price = buyPriceOf(bikeId);
    return {
      arrivesAt: arrivalOf(bikeId),
      bikeClass: bikes[bikeId].bikeClass,
      bikeId,
      leftAfter: spendingPower(career) - price,
      name: bikes[bikeId].name,
      owned: bikeId === career.bikeId,
      price,
      refusal: refusalOf(career, bikeId),
      repair: repairBill(career.tier, bikeId),
    };
  });

export const canBuy = (career: CareerState, bikeId: BikeId): boolean =>
  refusalOf(career, bikeId) === null;

const riding = (career: CareerState, bikeId: BikeId): CareerState => ({
  ...career,
  bikeId,
  garage: career.garage.includes(bikeId)
    ? career.garage
    : [...career.garage, bikeId],
});

export const buyBike = (career: CareerState, bikeId: BikeId): CareerState =>
  canBuy(career, bikeId)
    ? riding(
        { ...career, cash: spendingPower(career) - buyPriceOf(bikeId) },
        bikeId
      )
    : career;

export const canSell = (career: CareerState): boolean =>
  !shopClosed(career) && career.bikeId !== REPOSSESSION_BIKE;

export const sellBike = (career: CareerState): CareerState =>
  canSell(career)
    ? riding({ ...career, cash: spendingPower(career) }, REPOSSESSION_BIKE)
    : career;
