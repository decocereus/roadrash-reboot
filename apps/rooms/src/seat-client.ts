import type { CareerRaceSetup } from "@racer/career/field";
import { byGuest, seatedRace } from "@racer/career/room-race";
import type {
  GuestColours,
  GuestNames,
  RoomChoice,
} from "@racer/career/room-race";
import type { LobbyAct, LobbyWalk } from "@racer/sim/lobby-walk";
import { firstRacers, isDone } from "@racer/sim/room";
import { createRoomClient } from "@racer/sim/room-client";
import type { RoomClient } from "@racer/sim/room-client";
import { createRoomClock } from "@racer/sim/room-clock";
import { createTickFrame } from "@racer/sim/room-frame";
import {
  createReadTick,
  inputBytes,
  MOST_BATCHED_CONTROLS,
  RACE_STATS_PACKET_BYTES,
  READY_PACKET_BYTES,
  readRaceSnapshot,
  readTick,
  ROOM_PROTOCOL,
  writeRaceStats,
  writeReady,
} from "@racer/sim/room-wire";
import { setupDigest } from "@racer/sim/snapshot-setup";
import { riderIdAt, TICK_SECONDS } from "@racer/sim/state";
import type { RiderId } from "@racer/sim/state";
import * as Option from "effect/Option";

import { createPings, DEAD_AFTER_MS, PINGS_PER_REPORT } from "./heartbeat.ts";
import { humanColours, humanNames, seatedCount } from "./manifest.ts";
import {
  decodeRoomMessage,
  encodeLobbyCommand,
  SEAT_CLOSED,
  SEAT_LEFT,
  SEAT_QUIT,
} from "./messages.ts";
import type {
  LobbyCommand,
  Refusal,
  RoomActed,
  RoomLobbyMessage,
  RoomMessage,
  RoomStarted,
  RoomWalked,
} from "./messages.ts";
import { createRaceTally } from "./race-tally.ts";
import { ticksOf } from "./room-config.ts";
import { TRACE_VERSION } from "./tape.ts";
import type { BrowserTrace, SeatBrowser } from "./tape.ts";

export const MOST_TICKS_PER_FRAME = 60;
export const MOST_CATCH_UP_MS_PER_FRAME = 4;
const REPLAY_CHUNK_TICKS = 4;
const TICK_MS = TICK_SECONDS * 1000;
const nowMs = (): number => performance.now();

export interface SeatRace {
  readonly awayMs: number | null;
  readonly client: RoomClient;
  readonly colours: GuestColours;
  readonly digest: Uint32Array;
  readonly holdSeconds: number;
  readonly me: RiderId;
  readonly names: GuestNames;
  readonly raceId: string;
  readonly riderColours: ReadonlyMap<RiderId, number>;
  readonly setup: CareerRaceSetup;
}

type LiveSeat =
  | {
      readonly phase: "connecting" | "lobby";
      readonly race: null;
      readonly refusal: null;
    }
  | {
      readonly phase: "loading" | "racing";
      readonly race: SeatRace;
      readonly refusal: null;
    };

type SeatState =
  | LiveSeat
  | {
      readonly phase: "ended";
      readonly race: SeatRace;
      readonly refusal: null;
    }
  | {
      readonly phase: "left" | "lost";
      readonly race: SeatRace | null;
      readonly refusal: null;
    }
  | {
      readonly phase: "lost";
      readonly race: SeatRace;
      readonly refusal: Refusal;
    }
  | {
      readonly phase: "refused";
      readonly race: null;
      readonly refusal: Refusal;
    };

export type SeatPhase = SeatState["phase"];

export type SeatEvent =
  | Exclude<RoomMessage, { readonly kind: "act" | "walk" }>
  | { readonly kind: "closed" | "silent" }
  | {
      readonly kind: "left";
      readonly code: typeof SEAT_LEFT | typeof SEAT_QUIT;
    };

export const NEW_SEAT: SeatState = {
  phase: "connecting",
  race: null,
  refusal: null,
};

const raceOf = ({ awayMs, manifest, you }: RoomStarted): SeatRace => {
  const { setup } = seatedRace(
    manifest.seed,
    seatedCount(manifest),
    manifest.rule
  );
  const me = riderIdAt(you);
  const client = createRoomClient(
    setup,
    me,
    ticksOf(manifest.raceLimitSeconds)
  );
  const colours = humanColours(manifest);
  return {
    awayMs,
    client,
    colours: byGuest(setup, me, colours),
    digest: setupDigest(client.confirmed, setup.track),
    holdSeconds: manifest.reconnect.holdSeconds,
    me,
    names: byGuest(setup, me, humanNames(manifest)),
    raceId: manifest.raceId,
    riderColours: new Map(
      firstRacers(setup, colours.length).flatMap((rider, at) => {
        const colour = colours[at];
        return colour === undefined ? [] : [[rider, colour] as const];
      })
    ),
    setup,
  };
};

const liveSeatAfter = (state: LiveSeat, event: SeatEvent): SeatState | null => {
  switch (event.kind) {
    case "lobby": {
      return state.race === null
        ? { phase: "lobby", race: null, refusal: null }
        : null;
    }
    case "started": {
      return state.race === null
        ? { phase: "loading", race: raceOf(event), refusal: null }
        : null;
    }
    case "countdown": {
      return state.phase === "loading"
        ? { phase: "racing", race: state.race, refusal: null }
        : null;
    }
    case "ended": {
      return state.phase === "racing"
        ? { phase: "ended", race: state.race, refusal: null }
        : null;
    }
    case "refused": {
      return state.race === null
        ? { phase: "refused", race: null, refusal: event.reason }
        : { phase: "lost", race: state.race, refusal: event.reason };
    }
    case "closed":
    case "silent": {
      return { phase: "lost", race: state.race, refusal: null };
    }
    case "left": {
      return { phase: "left", race: state.race, refusal: null };
    }
    default: {
      return event satisfies never;
    }
  }
};

export const seatAfter = (
  state: SeatState,
  event: SeatEvent
): SeatState | null => {
  switch (state.phase) {
    case "connecting":
    case "lobby":
    case "loading":
    case "racing": {
      return liveSeatAfter(state, event);
    }
    case "ended":
    case "left":
    case "lost":
    case "refused": {
      return null;
    }
    default: {
      return state satisfies never;
    }
  }
};

export interface SeatTrace {
  readonly browser: () => SeatBrowser;
  readonly sharing: () => boolean;
  readonly watch: (turned: (sharing: boolean) => void) => () => void;
}

export interface SeatListeners {
  readonly onChange?: () => void;
  readonly onOpen?: () => void;
  readonly onActed?: (acted: RoomActed) => void;
  readonly onConfirmed?: (client: RoomClient) => void;
  readonly onTickHeard?: (now: number, hashed: boolean) => void;
}

export interface RoomSeat {
  readonly closeCode: () => number | null;
  readonly flush: () => void;
  readonly frameDrawn: (ownOffMetres: number, rivalOffMetres: number) => void;
  readonly leave: () => void;
  readonly leaveRoom: () => void;
  readonly listen: (next: SeatListeners) => void;
  readonly phase: () => SeatPhase;
  readonly race: () => SeatRace | null;
  readonly lobby: () => RoomLobbyMessage | null;
  readonly loaded: () => void;
  readonly reportNow: () => void;
  readonly choose: (choice: Partial<RoomChoice>) => void;
  readonly setReady: (ready: boolean) => void;
  readonly walk: (walk: LobbyWalk) => void;
  readonly walkOf: (member: string) => RoomWalked | undefined;
  readonly act: (act: LobbyAct, target: string) => void;
  readonly refusal: () => Refusal | null;
  readonly inputDelay: () => number;
  readonly leadBloated: () => boolean;
  readonly silenced: () => boolean;
  readonly stallLeftMs: () => number | null;
  readonly rttMs: () => number;
  readonly worstRttMs: () => number;
  readonly pace: () => number;
  readonly startsInMs: () => number | null;
  readonly stepsDue: () => number;
  readonly stoppedDrawing: () => void;
  readonly target: () => number;
}

export const seatUrl = (
  roomsUrl: string,
  roomId: string,
  name: string,
  build: string,
  key: string,
  skipRace: string | null = null
): string =>
  `${roomsUrl.replace(/^http/u, "ws")}/rooms/${roomId}/seat?name=${encodeURIComponent(name)}&build=${encodeURIComponent(build)}&protocol=${ROOM_PROTOCOL}&key=${encodeURIComponent(key)}${skipRace === null ? "" : `&skip=${encodeURIComponent(skipRace)}`}`;

export const openRoomSeat = (
  roomsUrl: string,
  roomId: string,
  name: string,
  build: string,
  key: string,
  trace: SeatTrace | null,
  skipRace: string | null = null
): RoomSeat => {
  const socket = new WebSocket(
    seatUrl(roomsUrl, roomId, name, build, key, skipRace)
  );
  socket.binaryType = "arraybuffer";
  const read = createReadTick(createTickFrame());
  const backlog: ArrayBuffer[] = [];
  let head = 0;
  let drawing = false;
  let frameLeft = MOST_TICKS_PER_FRAME;
  let frameSpentMs = 0;
  let frameKeepsUp = 1;
  let lastDrawnAt = Number.POSITIVE_INFINITY;
  const input = new DataView(
    new ArrayBuffer(inputBytes(MOST_BATCHED_CONTROLS))
  );
  const pings = createPings(socket);
  const clock = createRoomClock();
  const tally = createRaceTally(trace?.sharing() ?? false);
  let reported = false;
  let raceOver = false;
  let pingsUntilReport = PINGS_PER_REPORT;
  let listeners: SeatListeners = {};
  let state: SeatState = NEW_SEAT;
  let lobby: RoomLobbyMessage | null = null;
  const walks = new Map<string, RoomWalked>();
  let lobbyHeardAt = 0;
  let closeCode: number | null = null;
  let rttMs = 0;
  let worstRttMs = 0;

  const sendOpen = (payload: string | ArrayBuffer): void => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payload);
    }
  };

  const sendTrace = (rows: readonly number[] | null): void => {
    if (trace && rows) {
      sendOpen(
        JSON.stringify({
          ...trace.browser(),
          rows,
          version: TRACE_VERSION,
        } satisfies BrowserTrace)
      );
    }
  };

  const sendReport = (
    { client }: SeatRace,
    rows: readonly number[] | null
  ): void => {
    const packet = new DataView(new ArrayBuffer(RACE_STATS_PACKET_BYTES));
    writeRaceStats(packet, tally.read(client, worstRttMs));
    sendOpen(packet.buffer);
    sendTrace(rows);
  };

  const stopWatching = trace?.watch((sharing) => {
    if (sharing) {
      tally.traceOn(nowMs());
      return;
    }
    const rows = tally.traceOff();
    if (state.phase === "racing" && !reported) {
      sendTrace(rows);
    }
  });

  const standDown = (): void => {
    stopWatching?.();
    pings.stop();
  };

  const hangUp = (reason: string, code = SEAT_CLOSED): void => {
    standDown();
    socket.close(code, reason);
  };

  const mayCatchUp = (): boolean =>
    frameLeft > 0 &&
    (MOST_TICKS_PER_FRAME - frameLeft < frameKeepsUp ||
      frameSpentMs < MOST_CATCH_UP_MS_PER_FRAME);

  const confirmRead = (race: SeatRace, now: number): void => {
    frameLeft -= 1;
    const lostBefore = race.client.lostControls();
    const plannedThrough = race.client.plannedThrough();
    race.client.confirm(read.frame, read.hashed ? read.hash : null);
    if (race.client.lostControls() > lostBefore) {
      clock.lostControl(read.frame.tick, plannedThrough, now);
    }
    listeners.onConfirmed?.(race.client);
    frameSpentMs += nowMs() - now;
  };

  const nextHeld = (all: boolean): ArrayBuffer | undefined => {
    if (!(all || mayCatchUp()) || head >= backlog.length) {
      return undefined;
    }
    const item = backlog[head];
    head += 1;
    if (head >= backlog.length) {
      backlog.length = 0;
      head = 0;
    } else if (head >= 64) {
      backlog.splice(0, head);
      head = 0;
    }
    return item;
  };

  const confirmHeld = (race: SeatRace, all: boolean): void => {
    for (let data = nextHeld(all); data; data = nextHeld(all)) {
      const view = new DataView(data);
      const snapshot = readRaceSnapshot(view);
      if (snapshot) {
        race.client.catchUpFrom(snapshot);
        listeners.onConfirmed?.(race.client);
      } else if (readTick(view, read)) {
        confirmRead(race, nowMs());
      }
    }
  };

  const catchUpWork = (race: SeatRace): void => {
    const all = !drawing;
    confirmHeld(race, all);
    if (all) {
      race.client.settle();
      return;
    }
    while (mayCatchUp()) {
      const t0 = nowMs();
      const replayed = race.client.settle(
        Math.min(REPLAY_CHUNK_TICKS, frameLeft)
      );
      frameLeft -= replayed;
      frameSpentMs += nowMs() - t0;
      if (replayed === 0) {
        break;
      }
    }
    race.client.settle(0);
  };

  const reportWhileRiding = (): void => {
    pingsUntilReport -= 1;
    if (pingsUntilReport > 0 || reported || state.phase !== "racing") {
      return;
    }
    pingsUntilReport = PINGS_PER_REPORT;
    sendReport(state.race, tally.closedTraceRows());
  };

  const caughtUp = (race: SeatRace): boolean =>
    head >= backlog.length && !race.client.correcting();

  const reportOnce = (): void => {
    const { race } = state;
    if (!race || reported || socket.readyState !== WebSocket.OPEN) {
      return;
    }
    reported = true;
    const { client } = race;
    tally.frameDrawn(
      nowMs(),
      client.mine.s,
      client.confirmed.tick,
      1,
      0,
      0,
      client.stats.resimulatedTicks,
      0
    );
    confirmHeld(race, true);
    client.settle();
    sendReport(race, tally.lastTraceRows());
  };

  const endOnceCaughtUp = (): void => {
    const { race } = state;
    if (!raceOver || (race && drawing && !caughtUp(race))) {
      return;
    }
    raceOver = false;
    reportOnce();
    hangUp("The race is over.");
  };

  const enter = (event: SeatEvent): void => {
    switch (event.kind) {
      case "lobby": {
        lobby = event;
        lobbyHeardAt = nowMs();
        clock.heardRoomTime(event.atMs, lobbyHeardAt);
        break;
      }
      case "started": {
        break;
      }
      case "countdown": {
        clock.start(event.startAtMs);
        pingsUntilReport = PINGS_PER_REPORT;
        break;
      }
      case "ended": {
        raceOver = true;
        endOnceCaughtUp();
        break;
      }
      case "refused": {
        hangUp("This seat was refused.");
        break;
      }
      case "silent": {
        hangUp("The room went silent.");
        break;
      }
      case "left": {
        reportOnce();
        hangUp("The rider left this seat.", event.code);
        break;
      }
      case "closed": {
        standDown();
        break;
      }
      default: {
        event satisfies never;
      }
    }
  };

  const move = (event: SeatEvent): void => {
    const next = seatAfter(state, event);
    if (next) {
      state = next;
      enter(event);
      listeners.onChange?.();
    }
  };

  const onBinary = (data: ArrayBuffer): void => {
    const view = new DataView(data);
    const pong = pings.hear(view);
    if (pong) {
      ({ rttMs } = pong);
      worstRttMs = Math.max(worstRttMs, rttMs);
      clock.heardRtt(rttMs, pong.at);
      clock.heardRoomTime(pong.roomMs, pong.at);
      tally.heardRtt(rttMs);
      return;
    }
    const { race } = state;
    if (race && readRaceSnapshot(view)) {
      backlog.push(data);
      confirmHeld(race, !drawing);
      return;
    }
    if (race && readTick(view, read)) {
      const now = nowMs();
      clock.heardTick(read.frame.tick, now);
      tally.heardTick(now);
      listeners.onTickHeard?.(now, read.hashed);
      if (head >= backlog.length && (mayCatchUp() || !drawing)) {
        confirmRead(race, now);
        return;
      }
      backlog.push(data);
    }
  };

  socket.addEventListener("open", () => {
    pings.start({
      onPinged: reportWhileRiding,
      onSilent: () => {
        move({ kind: "silent" });
      },
      silent: (pongsStopped) =>
        state.phase === "racing"
          ? clock.silentMs(nowMs()) > DEAD_AFTER_MS
          : pongsStopped,
    });
    listeners.onOpen?.();
  });

  socket.addEventListener("close", (event) => {
    closeCode = event.code;
    move({ kind: "closed" });
  });
  socket.addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (data instanceof ArrayBuffer) {
      onBinary(data);
      return;
    }
    const message = decodeRoomMessage(data);
    if (Option.isNone(message)) {
      return;
    }
    switch (message.value.kind) {
      case "walk": {
        walks.set(message.value.member, message.value);
        break;
      }
      case "act": {
        listeners.onActed?.(message.value);
        break;
      }
      case "lobby":
      case "started":
      case "countdown":
      case "ended":
      case "refused": {
        move(message.value);
        break;
      }
      default: {
        message.value satisfies never;
      }
    }
  });

  const sendCommand = (command: LobbyCommand): void => {
    sendOpen(encodeLobbyCommand(command));
  };

  return {
    act: (act, target) => {
      sendCommand({ act, kind: "act", target });
    },
    choose: (choice) => {
      sendCommand({ choice, kind: "choose" });
    },
    closeCode: () => closeCode,
    flush: () => {
      const { race } = state;
      if (!race || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      const { client } = race;
      for (
        let bytes = client.writeInputs(input);
        bytes > 0;
        bytes = client.writeInputs(input)
      ) {
        socket.send(new Uint8Array(input.buffer, 0, bytes));
      }
      const asked = client.writeRepair(input);
      if (asked > 0) {
        socket.send(new Uint8Array(input.buffer, 0, asked));
      }
      if (isDone(client.mine) && caughtUp(race)) {
        reportOnce();
      }
    },
    frameDrawn: (ownOffMetres, rivalOffMetres) => {
      const { race } = state;
      if (race) {
        catchUpWork(race);
      }
      drawing = true;
      const now = nowMs();
      frameLeft = MOST_TICKS_PER_FRAME;
      frameSpentMs = 0;
      frameKeepsUp = Math.min(
        MOST_TICKS_PER_FRAME,
        Math.max(1, Math.ceil((now - lastDrawnAt) / TICK_MS) + 1)
      );
      lastDrawnAt = now;
      if (race && race.client.predicted.tick > 0) {
        const { client } = race;
        tally.frameDrawn(
          now,
          client.mine.s,
          client.confirmed.tick,
          clock.pace(client.predicted.tick, now),
          ownOffMetres,
          rivalOffMetres,
          client.stats.resimulatedTicks,
          client.plannedThrough() - client.predicted.tick
        );
      }
      endOnceCaughtUp();
    },
    inputDelay: () =>
      state.race
        ? clock.inputDelay(state.race.client.predicted.tick, nowMs())
        : 0,
    leadBloated: () =>
      state.race !== null &&
      clock.leadBloated(state.race.client.predicted.tick, nowMs()),
    leave: () => {
      move({ code: SEAT_QUIT, kind: "left" });
    },
    leaveRoom: () => {
      move({ code: SEAT_LEFT, kind: "left" });
    },
    listen: (next) => {
      listeners = { ...listeners, ...next };
    },
    loaded: () => {
      if (state.race) {
        const packet = new DataView(new ArrayBuffer(READY_PACKET_BYTES));
        writeReady(packet, state.race.digest);
        sendOpen(packet.buffer);
      }
    },
    lobby: () => lobby,
    pace: () =>
      state.race ? clock.pace(state.race.client.predicted.tick, nowMs()) : 1,
    phase: () => state.phase,
    race: () => state.race,
    refusal: () => state.refusal,
    reportNow: reportOnce,
    rttMs: () => rttMs,
    setReady: (ready) => {
      if (lobby) {
        sendCommand({ edition: lobby.edition, kind: "ready", ready });
      }
    },
    silenced: () => clock.silenced(nowMs()),
    stallLeftMs: () => {
      const now = nowMs();
      return state.phase === "racing" && clock.stopped(now)
        ? Math.max(0, DEAD_AFTER_MS - clock.silentMs(now))
        : null;
    },
    startsInMs: () =>
      lobby?.startsInMs === null || lobby === null
        ? null
        : lobby.startsInMs - (nowMs() - lobbyHeardAt),
    stepsDue: () => {
      if (!state.race) {
        return 0;
      }
      catchUpWork(state.race);
      const { confirmed, predicted } = state.race.client;
      return clock.stepsDue(predicted.tick, confirmed.tick, nowMs());
    },
    stoppedDrawing: () => {
      drawing = false;
      lastDrawnAt = Number.POSITIVE_INFINITY;
      if (state.race) {
        confirmHeld(state.race, true);
      }
      endOnceCaughtUp();
    },
    target: () => clock.target(nowMs()),
    walk: (walk) => {
      sendCommand({ ...walk, kind: "walk" });
    },
    walkOf: (member) => walks.get(member),
    worstRttMs: () => worstRttMs,
  };
};
