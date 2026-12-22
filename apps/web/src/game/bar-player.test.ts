import { createLobbyRider, sendRiderTo } from "@racer/sim/lobby";
import type { LobbyRider } from "@racer/sim/lobby";
import { GARAGE_PLINTH } from "@racer/sim/lobby-floor";
import { lobbyPoses } from "@racer/sim/lobby-walk";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import { createBarPlayer } from "./bar-player.ts";
import type { BarPlayer, PlayerSlot } from "./bar-player.ts";
import type { BarSounds } from "./bar-sounds.ts";
import type { BarWalker } from "./bar-walker.ts";
import type { BikeFit } from "./bike-fit.ts";
import { bikePostures } from "./bike-posture.ts";

const FRAME = 1 / 60;
const noControl = { forward: 0, right: 0, sprint: false };

const walker = (): BarWalker => ({
  dispose: vi.fn<BarWalker["dispose"]>(),
  head: new THREE.Vector3(),
  rename: vi.fn<BarWalker["rename"]>(),
  show: vi.fn<BarWalker["show"]>(),
  update: vi.fn<BarWalker["update"]>(),
});

const seatedFit = (): BikeFit => ({
  foot_l: new THREE.Vector3(-0.2, 0.4, 0.2),
  foot_r: new THREE.Vector3(0.2, 0.4, 0.2),
  hand_l: new THREE.Vector3(-0.3, 0.95, -0.37),
  hand_r: new THREE.Vector3(0.3, 0.95, -0.37),
  model: "ghost",
  posture: bikePostures.ghost,
  seat: new THREE.Vector3(0, 0.9, 0.36),
});

const slotWith = (bikeIndex: number): PlayerSlot => ({
  bike: new THREE.Object3D(),
  bikeIndex,
  fit: seatedFit(),
  walker: walker(),
});

const playerOf = (
  rider: LobbyRider,
  slot: () => PlayerSlot,
  walkUp: (spot: "garage") => void = vi.fn<(spot: "garage") => void>(),
  mine: BarSounds["mine"] = vi.fn<BarSounds["mine"]>()
): BarPlayer =>
  createBarPlayer({
    bikes: {
      sag: vi.fn<(index: number, metres: number) => void>(),
      show: vi.fn<(index: number) => void>(),
      spin: vi.fn<(index: number, distance: number) => void>(),
    },
    company: {
      crowd: () => [],
      greet: vi.fn<() => void>(),
      nearest: () => null,
      shove: vi.fn<() => void>(),
      spotOf: () => null,
    },
    puffs: { burst: vi.fn<() => void>() },
    rider,
    slot,
    sounds: { mine },
    speech: { say: vi.fn<() => void>() },
    walkUp,
  });

const walkFor = (player: BarPlayer, seconds: number): void => {
  for (let time = 0; time < seconds; time += FRAME) {
    player.advance(FRAME, noControl, 0, time);
  }
};

describe("the garage stand", () => {
  it("opens the Garage when the rider walks up and presses E", () => {
    const rider = createLobbyRider();
    const walkUp = vi.fn<(spot: "garage") => void>();
    const player = playerOf(rider, () => slotWith(2), walkUp);
    sendRiderTo(
      rider,
      GARAGE_PLINTH.x - GARAGE_PLINTH.radius - 0.6,
      GARAGE_PLINTH.z
    );
    walkFor(player, 8);
    player.act("interact", 8);
    expect(walkUp.mock.calls).toStrictEqual([["garage"]]);
  });

  it("leaves E to greeting and sitting away from the stand", () => {
    const rider = createLobbyRider();
    const walkUp = vi.fn<(spot: "garage") => void>();
    const player = playerOf(rider, () => slotWith(2), walkUp);
    player.act("interact", 0);
    expect(walkUp).not.toHaveBeenCalled();
  });
});

describe("a walk the rider is on when the Garage opens", () => {
  it("stops where the rider is, so they are still there on the way back", () => {
    const rider = createLobbyRider();
    const player = playerOf(rider, () => slotWith(2));
    sendRiderTo(rider, GARAGE_PLINTH.x, GARAGE_PLINTH.z + 6);
    walkFor(player, 0.5);
    player.halt();
    const { x, z } = rider;
    walkFor(player, 4);
    expect({ x: rider.x, z: rider.z }).toStrictEqual({ x, z });
  });
});

describe("a parked bike when the member list shifts", () => {
  it("stays where the rider left it when they take another slot", () => {
    const first = slotWith(3);
    const second = slotWith(2);
    let current = first;
    const rider = createLobbyRider();
    rider.bikeFound = true;
    const player = playerOf(rider, () => current);
    player.act("bike", 0);
    player.advance(FRAME, noControl, 0, 0);
    player.act("bike", 0);
    const { x, z } = first.bike.position;
    const { y } = first.bike.rotation;
    expect(first.bike.position.lengthSq()).toBeGreaterThan(0);
    first.bike.position.set(8, 0, 8);
    second.bike.position.set(1, 0, 1);
    current = second;
    player.advance(FRAME, noControl, 0, 0);
    expect(second.bike.position.x).toBe(x);
    expect(second.bike.position.z).toBe(z);
    expect(second.bike.rotation.y).toBe(y);
  });
});

describe("the rider's own sounds in the bar", () => {
  it("plays a shove, a pose and a pose dropped, and nothing for a shove still going", () => {
    const rider = createLobbyRider();
    const mine = vi.fn<BarSounds["mine"]>();
    const player = playerOf(rider, () => slotWith(2), undefined, mine);
    const [pose] = lobbyPoses;
    player.act("shove", 0);
    player.act("shove", 0);
    player.pose(pose);
    player.pose(pose);
    expect(mine.mock.calls).toStrictEqual([["shove"], ["pose"], ["pose"]]);
  });
});
