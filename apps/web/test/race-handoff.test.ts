import { describe, expect, it } from "vitest";

import { preparedRace, preparedRaces } from "../src/prepare-outcome.ts";
import type { PrepareOutcome } from "../src/prepare-outcome.ts";
import { soloDoorSignals, stepSoloDoor } from "../src/race-handoff.ts";
import type {
  SoloDoorEvent,
  SoloDoorHandoff,
  Step,
} from "../src/race-handoff.ts";
import {
  roomSignals,
  seatChange,
  seatClosing,
  stepRoom,
} from "../src/room-handoff.ts";
import type { RoomEvent, RoomHandoff } from "../src/room-handoff.ts";

const RIDE = "the ride";
type Ride = typeof RIDE;

const failedAt = (
  stage: Extract<PrepareOutcome, { readonly kind: "failed" }>["stage"]
): PrepareOutcome => ({ cause: new Error(stage), kind: "failed", stage });

const FIRST_SOLO_DOOR: SoloDoorHandoff<Ride> = {
  kind: "waitingForGame",
  ride: RIDE,
};

const FIRST_ROOM: RoomHandoff<Ride> = { kind: "lobby" };

const BEGUN: RoomEvent<Ride> = { kind: "raceBegun", ride: RIDE };

const walk = <State extends { readonly kind: string }, Event>(
  step: (state: State, event: Event) => Step<State, { readonly kind: string }>,
  first: State,
  events: readonly Event[]
) => {
  let at = first;
  const effects: string[] = [];
  for (const event of events) {
    const { effect, state } = step(at, event);
    at = state;
    if (effect) {
      effects.push(effect.kind);
    }
  }
  return { effects, state: at.kind };
};

const soloDoor = (...kinds: readonly SoloDoorEvent["kind"][]) =>
  walk(
    stepSoloDoor<Ride>,
    FIRST_SOLO_DOOR,
    kinds.map((kind) => ({ kind }))
  );

const room = (...events: readonly RoomEvent<Ride>[]) =>
  walk(stepRoom<Ride>, FIRST_ROOM, events);

interface SoloProbe {
  readonly closed: boolean;
  readonly door: boolean;
  readonly ready: boolean;
  readonly built: boolean;
  readonly slack: number;
  readonly started: boolean;
  readonly state: SoloDoorHandoff<Ride>;
}

const soloProbeKey = (probe: SoloProbe): string =>
  `${probe.state.kind}:${Number(probe.ready)}${Number(probe.built)}${Number(probe.door)}${Number(probe.closed)}${Number(probe.started)}:${probe.slack}`;

const checkSoloEdge = (
  current: SoloProbe,
  kind: SoloDoorEvent["kind"],
  bad: string[]
): SoloProbe => {
  const { effect, state } = stepSoloDoor(current.state, { kind });
  const ready = current.ready || kind === "gameReady";
  const built = current.built || kind === "built";
  const door = current.door || kind === "doorElapsed";
  const closed = current.closed || kind === "closed";
  const slack =
    current.slack +
    (kind === "retry" ? 1 : 0) -
    (effect?.kind === "prepare" ? 1 : 0);
  if (slack < 0) {
    bad.push(`extra prepare from ${current.state.kind} on ${kind}`);
  }
  if (effect?.kind === "start") {
    if (current.started) {
      bad.push(`second start from ${current.state.kind} on ${kind}`);
    }
    if (!(ready && built && door && !closed)) {
      bad.push(`premature start from ${current.state.kind} on ${kind}`);
    }
  }
  return {
    built,
    closed,
    door,
    ready,
    slack: Math.min(2, Math.max(0, slack)),
    started: current.started || effect?.kind === "start",
    state,
  };
};

const soloDoorViolations = (): readonly string[] => {
  const kinds = [...soloDoorSignals, ...preparedRaces];
  const initial: SoloProbe = {
    built: false,
    closed: false,
    door: false,
    ready: false,
    slack: 1,
    started: false,
    state: FIRST_SOLO_DOOR,
  };
  const seen = new Set<string>([soloProbeKey(initial)]);
  const queue: SoloProbe[] = [initial];
  const bad: string[] = [];
  for (const current of queue) {
    for (const kind of kinds) {
      const next = checkSoloEdge(current, kind, bad);
      const key = soloProbeKey(next);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(next);
      }
    }
  }
  return bad;
};

interface RoomProbe {
  readonly begun: boolean;
  readonly built: boolean;
  readonly door: boolean;
  readonly left: boolean;
  readonly prepared: boolean;
  readonly reported: boolean;
  readonly started: boolean;
  readonly state: RoomHandoff<Ride>;
}

const roomProbeKey = (probe: RoomProbe): string =>
  `${probe.state.kind}:${Number(probe.begun)}${Number(probe.built)}${Number(probe.door)}${Number(probe.prepared)}${Number(probe.reported)}${Number(probe.started)}${Number(probe.left)}`;

const recordRoomErrors = (
  current: RoomProbe,
  next: RoomProbe,
  eventKind: RoomEvent<Ride>["kind"],
  effectKind: string | undefined,
  bad: string[]
): void => {
  if (effectKind === "prepare" && current.prepared) {
    bad.push(`second prepare from ${current.state.kind} on ${eventKind}`);
  }
  if (
    effectKind === "reportLoaded" &&
    (current.reported || !(next.begun && next.built && next.door))
  ) {
    bad.push(`bad reportLoaded from ${current.state.kind} on ${eventKind}`);
  }
  if (
    effectKind === "start" &&
    (current.started || !current.reported || eventKind !== "roomRacing")
  ) {
    bad.push(`bad start from ${current.state.kind} on ${eventKind}`);
  }
  if (next.left && (next.reported || next.started)) {
    bad.push(`left and reported/started on ${eventKind}`);
  }
};

const checkRoomEdge = (
  current: RoomProbe,
  event: RoomEvent<Ride>,
  bad: string[]
): RoomProbe => {
  const { effect, state } = stepRoom(current.state, event);
  const next: RoomProbe = {
    begun: current.begun || event.kind === "raceBegun",
    built: current.built || event.kind === "built",
    door: current.door || event.kind === "doorElapsed",
    left: current.left || effect?.kind === "leave",
    prepared: current.prepared || effect?.kind === "prepare",
    reported: current.reported || effect?.kind === "reportLoaded",
    started: current.started || effect?.kind === "start",
    state,
  };
  recordRoomErrors(current, next, event.kind, effect?.kind, bad);
  return next;
};

const roomViolations = (): readonly string[] => {
  const events: readonly RoomEvent<Ride>[] = [
    BEGUN,
    ...[...roomSignals, ...preparedRaces].map((kind) => ({ kind })),
  ];
  const initial: RoomProbe = {
    begun: false,
    built: false,
    door: false,
    left: false,
    prepared: false,
    reported: false,
    started: false,
    state: FIRST_ROOM,
  };
  const seen = new Set<string>([roomProbeKey(initial)]);
  const queue: RoomProbe[] = [initial];
  const bad: string[] = [];
  for (const current of queue) {
    for (const event of events) {
      const next = checkRoomEdge(current, event, bad);
      const key = roomProbeKey(next);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(next);
      }
    }
  }
  return bad;
};

describe("the race a preparation leaves", () => {
  it("keeps the race once built, drops it before build, and leaves cancelled undecided", () => {
    expect([
      preparedRace(failedAt("dress")),
      preparedRace(failedAt("build")),
      preparedRace(failedAt("compile")),
      preparedRace(failedAt("warm")),
      preparedRace({ kind: "ready" }),
      preparedRace({ kind: "timedOut" }),
      preparedRace({ kind: "lost" }),
      preparedRace({ kind: "cancelled" }),
    ]).toStrictEqual([
      "missing",
      "missing",
      "built",
      "built",
      "built",
      "built",
      "built",
      "cancelled",
    ]);
  });
});

describe("a solo race at the door", () => {
  it("waits for the game before it prepares", () => {
    expect(soloDoor("doorElapsed")).toStrictEqual({
      effects: [],
      state: "waitingForGamePastDoor",
    });
    expect(soloDoor("doorElapsed", "gameReady").effects).toStrictEqual([
      "prepare",
    ]);
    expect(soloDoor("gameReady").effects).toStrictEqual(["prepare"]);
  });

  it("prepares once however often the game says it is ready", () => {
    expect(soloDoor("gameReady", "gameReady").effects).toStrictEqual([
      "prepare",
    ]);
    expect(soloDoor("gameReady", "missing", "gameReady").effects).toStrictEqual(
      ["prepare"]
    );
  });

  it("starts once the race is built and the door moment is over, in either order", () => {
    expect(soloDoor("gameReady", "built")).toStrictEqual({
      effects: ["prepare"],
      state: "atDoor",
    });
    expect(soloDoor("gameReady", "built", "doorElapsed")).toStrictEqual({
      effects: ["prepare", "start"],
      state: "started",
    });
    expect(soloDoor("gameReady", "doorElapsed")).toStrictEqual({
      effects: ["prepare"],
      state: "preparingPastDoor",
    });
    expect(soloDoor("gameReady", "doorElapsed", "built")).toStrictEqual({
      effects: ["prepare", "start"],
      state: "started",
    });
  });

  it("offers Retry after a missing race and prepares again when pressed", () => {
    const race = preparedRace(failedAt("dress"));
    expect(soloDoor("gameReady", race)).toStrictEqual({
      effects: ["prepare"],
      state: "failed",
    });
    expect(soloDoor("gameReady", race, "retry")).toStrictEqual({
      effects: ["prepare", "prepare"],
      state: "preparing",
    });
  });

  it("does not wait out the door again after a Retry", () => {
    expect(
      soloDoor("gameReady", "missing", "doorElapsed", "retry", "built")
    ).toStrictEqual({
      effects: ["prepare", "prepare", "start"],
      state: "started",
    });
    expect(
      soloDoor("gameReady", "doorElapsed", "missing", "retry", "built").effects
    ).toStrictEqual(["prepare", "prepare", "start"]);
  });

  it("still waits out the door when a Retry comes before it ends", () => {
    expect(soloDoor("gameReady", "missing", "retry", "built")).toStrictEqual({
      effects: ["prepare", "prepare"],
      state: "atDoor",
    });
  });

  it("ignores Retry unless the load failed", () => {
    expect(soloDoor("retry").effects).toStrictEqual([]);
    expect(soloDoor("gameReady", "retry").effects).toStrictEqual(["prepare"]);
    expect(soloDoor("gameReady", "built", "retry").state).toBe("atDoor");
  });

  it("changes nothing when a preparation is cancelled", () => {
    expect(soloDoor("gameReady", "cancelled")).toStrictEqual(
      soloDoor("gameReady")
    );
    expect(soloDoor("gameReady", "doorElapsed", "cancelled")).toStrictEqual(
      soloDoor("gameReady", "doorElapsed")
    );
  });

  it("starts nothing for an outcome that arrives after the rider backed out", () => {
    expect(
      soloDoor("gameReady", "doorElapsed", "closed", "built")
    ).toStrictEqual({ effects: ["prepare"], state: "closed" });
    expect(
      soloDoor("gameReady", "built", "closed", "doorElapsed").effects
    ).toStrictEqual(["prepare"]);
    expect(soloDoor("closed", "gameReady").effects).toStrictEqual([]);
    expect(
      soloDoor("gameReady", "missing", "closed", "retry").effects
    ).toStrictEqual(["prepare"]);
  });

  it("keeps the rules in every reachable order of its events", () => {
    expect(soloDoorViolations()).toStrictEqual([]);
  });
});

describe("a room's handoff", () => {
  it("prepares once when the race begins", () => {
    expect(room(BEGUN)).toStrictEqual({
      effects: ["prepare"],
      state: "preparing",
    });
    expect(room(BEGUN, BEGUN).effects).toStrictEqual(["prepare"]);
    expect(room({ kind: "built" })).toStrictEqual({
      effects: [],
      state: "lobby",
    });
  });

  it("ignores a door moment that ends before the race begins", () => {
    expect(room({ kind: "doorElapsed" }, BEGUN)).toStrictEqual({
      effects: ["prepare"],
      state: "preparing",
    });
  });

  it("reports loaded only when the race is built and the door moment is over", () => {
    expect(room(BEGUN, { kind: "built" }).effects).toStrictEqual(["prepare"]);
    expect(room(BEGUN, { kind: "doorElapsed" }).effects).toStrictEqual([
      "prepare",
    ]);
    expect(
      room(BEGUN, { kind: "built" }, { kind: "doorElapsed" })
    ).toStrictEqual({
      effects: ["prepare", "reportLoaded"],
      state: "waitingForRoom",
    });
    expect(
      room(BEGUN, { kind: "doorElapsed" }, { kind: "built" })
    ).toStrictEqual({
      effects: ["prepare", "reportLoaded"],
      state: "waitingForRoom",
    });
  });

  it("starts after it reported loaded, once the room says racing", () => {
    expect(
      room(
        BEGUN,
        { kind: "built" },
        { kind: "doorElapsed" },
        { kind: "roomRacing" }
      )
    ).toStrictEqual({
      effects: ["prepare", "reportLoaded", "start"],
      state: "riding",
    });
  });

  it("waits for its own race when the room says racing first", () => {
    expect(room(BEGUN, { kind: "roomRacing" })).toStrictEqual({
      effects: ["prepare"],
      state: "preparing",
    });
    expect(
      room(
        BEGUN,
        { kind: "roomRacing" },
        { kind: "built" },
        { kind: "roomRacing" }
      ).effects
    ).toStrictEqual(["prepare"]);
  });

  it("leaves the seat and never reports loaded when no race was built", () => {
    const dressing = { kind: preparedRace(failedAt("dress")) };
    const building = { kind: preparedRace(failedAt("build")) };
    expect(room(BEGUN, dressing)).toStrictEqual({
      effects: ["prepare", "leave"],
      state: "left",
    });
    expect(room(BEGUN, { kind: "doorElapsed" }, building)).toStrictEqual({
      effects: ["prepare", "leave"],
      state: "left",
    });
    expect(
      room(
        BEGUN,
        dressing,
        { kind: "doorElapsed" },
        { kind: "built" },
        { kind: "doorElapsed" },
        { kind: "roomRacing" }
      )
    ).toStrictEqual({ effects: ["prepare", "leave"], state: "left" });
  });

  it("reports loaded for a race that was built but failed to warm", () => {
    expect(
      room(
        BEGUN,
        { kind: preparedRace(failedAt("compile")) },
        { kind: "doorElapsed" }
      ).effects
    ).toStrictEqual(["prepare", "reportLoaded"]);
  });

  it("reports nothing and starts nothing when a preparation is cancelled", () => {
    expect(
      room(
        BEGUN,
        { kind: "cancelled" },
        { kind: "doorElapsed" },
        { kind: "roomRacing" }
      ).effects
    ).toStrictEqual(["prepare"]);
  });

  it("keeps the rules in every reachable order of its events", () => {
    expect(roomViolations()).toStrictEqual([]);
  });
});

describe("a room seat that closes", () => {
  it("leaves the room, freeing the spot, when the game failed to boot", () => {
    expect(seatClosing(FIRST_ROOM, true)).toBe("leaveRoom");
  });

  it("keeps the away hold when the lobby closes for any other reason", () => {
    expect(seatClosing(FIRST_ROOM, false)).toBe("leave");
    expect(seatClosing({ kind: "preparing", ride: RIDE }, false)).toBe("leave");
  });

  it("stays open for the race while the rider is riding", () => {
    expect(seatClosing({ kind: "riding", ride: RIDE }, false)).toBe("keep");
  });
});

describe("a room seat that changes", () => {
  const RIDING: RoomHandoff<Ride> = { kind: "riding", ride: RIDE };
  const PREPARING: RoomHandoff<Ride> = { kind: "preparing", ride: RIDE };

  it("sends a rider whose race ended before they rode it back to the room's lobby", () => {
    expect(seatChange("ended", null, false, FIRST_ROOM)).toBe("backToLobby");
    expect(seatChange("ended", null, true, PREPARING)).toBe("backToLobby");
    expect(
      seatChange("ended", null, true, { kind: "preparingPastDoor", ride: RIDE })
    ).toBe("backToLobby");
  });

  it("leaves a rider who rode the race on its results", () => {
    expect(seatChange("ended", null, true, RIDING)).toBe("redraw");
  });

  it("reopens a seat lost in the lobby", () => {
    expect(seatChange("lost", null, false, FIRST_ROOM)).toBe("reopen");
  });

  it("keeps a rider who lost the link mid-race on the race to get back on", () => {
    expect(seatChange("lost", null, true, RIDING)).toBe("raceLost");
  });

  it("tries to put a rider who lost the link before riding back on their bike", () => {
    expect(seatChange("lost", null, true, PREPARING)).toBe("tryRejoin");
  });

  it("sends a seat another tab took to the taken screen, riding or not", () => {
    expect(seatChange("lost", "replaced", true, RIDING)).toBe("seatTaken");
    expect(seatChange("lost", "replaced", true, PREPARING)).toBe("seatTaken");
  });

  it("sends a seat the room cut for flooding to the flooded screen, never back to its bike", () => {
    expect(seatChange("lost", "flooded", true, RIDING)).toBe("seatFlooded");
    expect(seatChange("lost", "flooded", true, PREPARING)).toBe("seatFlooded");
  });

  it("redraws every other change", () => {
    expect(seatChange("lobby", null, false, FIRST_ROOM)).toBe("redraw");
    expect(seatChange("loading", null, true, FIRST_ROOM)).toBe("redraw");
    expect(seatChange("refused", "replaced", false, FIRST_ROOM)).toBe("redraw");
  });
});
