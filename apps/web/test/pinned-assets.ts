import { celebrityIds } from "@racer/sim/cast";

import { modelUrls } from "../src/assets/model-urls.ts";
import { assetParsers } from "../src/game/assets.ts";
import type { Assets, BikeModel, RiderAsset } from "../src/game/assets.ts";
import type { BikeModelId } from "../src/game/bike-models.ts";
import type { RiderMoves } from "../src/game/rider-moves.ts";
import { artFile } from "./art-files.ts";

const bikeCache = new Map<BikeModelId, Promise<BikeModel>>();
const riderCache = new Map<string, Promise<RiderAsset>>();
let movesCache: Promise<RiderMoves> | null = null;
let assetsCache: Promise<Assets> | null = null;
let celebritiesCache: Promise<RiderAsset[]> | null = null;

const loadBike = async (model: BikeModelId): Promise<BikeModel> => {
  const url = modelUrls.bikes[model];
  const { value } = await assetParsers.bike(model)(artFile(url), url);
  return value;
};

const loadRider = async (url: string): Promise<RiderAsset> => {
  const { value } = await assetParsers.rider(artFile(url), url);
  return value;
};

const loadMoves = async (): Promise<RiderMoves> => {
  const { value } = await assetParsers.moves(
    artFile(modelUrls.moves),
    modelUrls.moves
  );
  return value;
};

export const pinnedBike = async (model: BikeModelId): Promise<BikeModel> => {
  let loading = bikeCache.get(model);
  if (!loading) {
    loading = loadBike(model);
    bikeCache.set(model, loading);
  }
  return await loading;
};

export const pinnedRider = async (url: string): Promise<RiderAsset> => {
  let loading = riderCache.get(url);
  if (!loading) {
    loading = loadRider(url);
    riderCache.set(url, loading);
  }
  return await loading;
};

export const pinnedMoves = async (): Promise<RiderMoves> => {
  movesCache ??= loadMoves();
  return await movesCache;
};

const loadAssets = async (): Promise<Assets> => {
  const [riderA, riderB, riderC] = modelUrls.figures;
  const { car, stalls, truck, van, walkers } = modelUrls;
  const [
    classic,
    ghost,
    oni,
    seraph,
    cars,
    trucks,
    vans,
    a,
    b,
    c,
    people,
    kit,
    moves,
  ] = await Promise.all([
    pinnedBike("classic"),
    pinnedBike("ghost"),
    pinnedBike("oni"),
    pinnedBike("seraph"),
    assetParsers.whole(artFile(car), car),
    assetParsers.whole(artFile(truck), truck),
    assetParsers.whole(artFile(van), van),
    pinnedRider(riderA),
    pinnedRider(riderB),
    pinnedRider(riderC),
    assetParsers.walkers(artFile(walkers), walkers),
    assetParsers.parts(artFile(stalls), stalls),
    pinnedMoves(),
  ]);
  return {
    bikes: { classic, ghost, oni, seraph },
    car: cars.value,
    figures: [a, b, c],
    moves,
    stalls: kit.value,
    truck: trucks.value,
    van: vans.value,
    walkers: people.value,
  };
};

export const pinnedAssets = async (): Promise<Assets> => {
  assetsCache ??= loadAssets();
  return await assetsCache;
};

export const pinnedCelebrities = async (): Promise<RiderAsset[]> => {
  celebritiesCache ??= Promise.all(
    celebrityIds.map(async (id) => await pinnedRider(modelUrls.celebrities[id]))
  );
  return await celebritiesCache;
};
