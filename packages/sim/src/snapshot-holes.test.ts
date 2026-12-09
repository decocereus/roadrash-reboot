import { describe, expect, it } from "vitest";

import { track } from "./race-fixtures.ts";
import { createRace, defaultSetup, emptyFrame, stepRace } from "./race.ts";
import {
  floatAt,
  recordAt,
  samplesAt,
  schemaOf,
  textAt,
} from "./snapshot-members.ts";
import type { Fields } from "./snapshot-members.ts";
import { setupDigest } from "./snapshot-setup.ts";
import { restoreInto, snapshotCapacity, writeSnapshot } from "./snapshot.ts";
import { PLAYER_RIDER, riderIdAt, riderOf } from "./state.ts";

interface Seeded {
  seed: number;
}

interface Bordered {
  edge: number;
  seeded: Seeded;
}

interface Perhaps {
  seeded?: Seeded;
}

interface Sampled {
  readonly run: Float64Array;
}

type Tagged = { kind: "left"; left: number } | { kind: "right"; right: number };

const seededSchema = schemaOf<Seeded, Seeded>({ seed: floatAt("seed") });

describe("the snapshot schema", () => {
  it("refuses a codec that covers one variant of a union", () => {
    const covered = {
      kind: textAt("kind"),
      // @ts-expect-error -- a union needs one codec per variant, so Fields is never
    } satisfies Fields<Tagged, Tagged>;
    expect(covered.kind.bytes({ kind: "left" })).toBeGreaterThan(0);
  });

  it("refuses a record codec that leaves a field out", () => {
    const partial = {
      seeded: recordAt("seeded", seededSchema),
      // @ts-expect-error -- edge has no codec entry
    } satisfies Fields<Bordered, Bordered>;
    expect(Object.keys(partial)).toStrictEqual(["seeded"]);
  });

  it("refuses a codec that encodes another field of the same record", () => {
    const crossed = {
      edge: floatAt("edge"),
      // @ts-expect-error -- this slot must encode seeded, and this codec encodes edge
      seeded: floatAt("edge"),
    } satisfies Fields<Bordered, Bordered>;
    expect(crossed.seeded.at).toBe("edge");
  });

  it("refuses a codec that names a field the record does not hold", () => {
    const stray = {
      // @ts-expect-error -- Seeded holds no edge
      edge: floatAt("edge"),
      seed: floatAt("seed"),
    } satisfies Fields<Seeded, Seeded>;
    expect(Object.keys(stray)).toStrictEqual(["edge", "seed"]);
  });

  it("refuses an optional field without a codec that carries its presence", () => {
    const hopeful = {
      // @ts-expect-error -- an optional record is not a record the codec can read
      seeded: recordAt("seeded", seededSchema),
    } satisfies Fields<Perhaps, Perhaps>;
    expect(Object.keys(hopeful)).toStrictEqual(["seeded"]);
  });

  it("refuses a digest-only writer in a schema that must restore", () => {
    const written = {
      // @ts-expect-error -- samplesAt writes but never restores
      run: samplesAt("run"),
    } satisfies Fields<Sampled, Sampled>;
    expect(Object.keys(written)).toStrictEqual(["run"]);
  });

  it("leaves the destination race untouched when a snapshot holds an invalid flag or out-of-range rider ref", () => {
    const setup = defaultSetup(track, 5);
    const piloted = {
      ...setup,
      player: { ...setup.player, controller: "pilot" as const },
    };
    const source = createRace(piloted);
    const target = createRace(piloted);
    for (let tick = 0; tick < 30; tick += 1) {
      stepRace(source, track, emptyFrame);
    }
    const digest = setupDigest(source, track);
    const before = new DataView(new ArrayBuffer(snapshotCapacity(target)));
    writeSnapshot(target, digest, before);

    const quiet = createRace(piloted);
    const marked = createRace(piloted);
    const first = riderOf(marked.riders, PLAYER_RIDER);
    const second = riderOf(marked.riders, riderIdAt(1));
    if (!(first && second)) {
      throw new Error("The race has no riders.");
    }
    first.chase = second.id;
    first.airborne = true;

    const plainBuf = new DataView(new ArrayBuffer(snapshotCapacity(quiet)));
    writeSnapshot(quiet, digest, plainBuf);
    const markedBuf = new DataView(new ArrayBuffer(snapshotCapacity(marked)));
    writeSnapshot(marked, digest, markedBuf);
    const plainBytes = new Uint8Array(plainBuf.buffer);
    const markedBytes = new Uint8Array(markedBuf.buffer);
    const diffs = [...plainBytes].flatMap((byte, at) =>
      byte === markedBytes[at] ? [] : [at]
    );
    const flagOffset = diffs.find(
      (at) => markedBytes[at] === 1 && plainBytes[at] === 0
    );
    if (flagOffset === undefined) {
      throw new Error("Could not locate airborne flag byte.");
    }
    const badFlag = new Uint8Array(markedBytes);
    badFlag[flagOffset] = 2;
    expect(() => {
      restoreInto(target, digest, new DataView(badFlag.buffer), track);
    }).toThrow("flag must be 0 or 1");

    const badRef = new Uint8Array(plainBytes);
    const refAt = diffs.find((at) => at !== flagOffset);
    if (refAt === undefined) {
      throw new Error("Could not locate chase riderRef byte.");
    }
    new DataView(badRef.buffer).setFloat64(refAt - 7, 999, true);
    expect(() => {
      restoreInto(target, digest, new DataView(badRef.buffer), track);
    }).toThrow("slot 999");

    const after = new DataView(new ArrayBuffer(snapshotCapacity(target)));
    writeSnapshot(target, digest, after);
    expect([...new Uint8Array(after.buffer)]).toStrictEqual([
      ...new Uint8Array(before.buffer),
    ]);
  });
});
