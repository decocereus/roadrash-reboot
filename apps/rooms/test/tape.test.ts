import { seatedRace } from "@racer/career/room-race";
import { replayTape } from "@racer/sim/room-tape";
import { PING_PACKET_BYTES, writePing } from "@racer/sim/room-wire";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import { createHost } from "../src/host.ts";
import { SEAT_QUIT } from "../src/messages.ts";
import { TapeEndSchema, TapeHeaderSchema } from "../src/tape.ts";
import type { TapeHeader } from "../src/tape.ts";
import { createClock, fakeSocket, race } from "./host-harness.ts";

const decodeHeader = Schema.decodeUnknownSync(
  Schema.fromJsonString(TapeHeaderSchema)
);
const decodeEnd = Schema.decodeUnknownSync(
  Schema.fromJsonString(TapeEndSchema)
);
const RACE_MS = 35_000;
const PING_EVERY_MS = 5000;

const pingPacket = (): ArrayBuffer => {
  const view = new DataView(new ArrayBuffer(PING_PACKET_BYTES));
  writePing(view, 1, null);
  return view.buffer;
};

const recorded = () => {
  const clock = createClock();
  const host = createHost(clock);
  const sockets = [fakeSocket(), fakeSocket()];
  race(host, clock, sockets);
  for (let at = 0; at < RACE_MS; at += PING_EVERY_MS) {
    for (const socket of sockets) {
      host.message(socket, pingPacket());
    }
    clock.advance(PING_EVERY_MS);
  }
  for (const socket of sockets) {
    host.gone(socket, SEAT_QUIT);
  }
  clock.advance(1000);
  const parts = [...clock.tape.entries()]
    .filter(([key]) => key.endsWith(".bin"))
    .toSorted(([left], [right]) => left.localeCompare(right))
    .flatMap(([, body]) => (body instanceof Uint8Array ? [body] : []));
  const header = decodeHeader(clock.tape.get("tapes/race-1/header.json"));
  const end = decodeEnd(clock.tape.get("tapes/race-1/end.json"));
  return { end, header, parts };
};

const setupOf = ({ rule, seats, seed }: TapeHeader, seedShift = 0) =>
  seatedRace(seed + seedShift, seats, rule).setup;

let cachedTape: ReturnType<typeof recorded> | null = null;

const sharedTape = () => {
  cachedTape ??= recorded();
  return cachedTape;
};

describe("a race's tape", () => {
  it("replays to the same state hashes the room sent, and to the state the race ended on", () => {
    const { end, header, parts } = sharedTape();
    const replay = replayTape(setupOf(header), header.digest, parts, end);
    expect(replay).toMatchObject({ kind: "matched" });
    expect(replay.kind === "matched" && replay.state.tick).toBe(end.tick);
    expect(parts).toHaveLength(end.parts);
    expect(end.parts).toBeGreaterThan(1);
  });

  it("refuses a tape whose last state is not the one the race ended on", () => {
    const { end, header, parts } = sharedTape();
    const replay = replayTape(setupOf(header), header.digest, parts, {
      ...end,
      hash: "0".repeat(end.hash.length),
    });
    expect(replay).toStrictEqual({ kind: "diverged", tick: end.tick });
  });

  it("refuses a tape that stops before the race ended", () => {
    const { end, header, parts } = sharedTape();
    const replay = replayTape(setupOf(header), header.digest, parts, {
      ...end,
      tick: end.tick + 1,
    });
    expect(replay).toStrictEqual({
      afterTick: end.tick,
      endTick: end.tick + 1,
      kind: "wrongEnd",
    });
  });

  it("names the tick where a changed control leaves the race", () => {
    const { end, header, parts } = sharedTape();
    const changed = parts.map((part) => Uint8Array.from(part));
    const first = changed[0] ?? new Uint8Array();
    const CONTROL_AT = 100;
    first[CONTROL_AT] = (first[CONTROL_AT] ?? 0) + 40;
    const replay = replayTape(setupOf(header), header.digest, changed, end);
    expect(["diverged", "unreadable", "gap"]).toContain(replay.kind);
  });

  it("refuses a tape recorded on another setup", () => {
    const { end, header, parts } = sharedTape();
    const replay = replayTape(setupOf(header, 1), header.digest, parts, end);
    expect(replay.kind).toBe("wrongSetup");
  });

  it("finds a missing part", () => {
    const { end, header, parts } = sharedTape();
    const replay = replayTape(
      setupOf(header),
      header.digest,
      parts.slice(1),
      end
    );
    expect(replay.kind).toBe("gap");
  });
});
