import { MOST_SEATS } from "@racer/sim/room";
import {
  createInputBatch,
  readReady,
  ROOM_PROTOCOL,
  tickCapacity,
  writeRaceSnapshot,
  writeTick,
} from "@racer/sim/room-wire";
import { HASH_WORDS } from "@racer/sim/snapshot-bytes";
import { TICK_SECONDS } from "@racer/sim/state";
import * as Option from "effect/Option";

import type { RoomStatus } from "./contract.ts";
import { createPongs, watchForSilence } from "./heartbeat.ts";
import { createMemory } from "./host-memory.ts";
import type { MemoryPorts } from "./host-memory.ts";
import { hostAfter, NEW_HOST, startMomentOf } from "./host-phase.ts";
import type { HostEvent, HostState } from "./host-phase.ts";
import { createLobby } from "./lobby.ts";
import {
  decodeLobbyCommand,
  encodeRoomMessage,
  SEAT_CLOSED,
  SEAT_FLOODED,
  SEAT_LEFT,
  SEAT_QUIT,
  SEAT_SILENT,
} from "./messages.ts";
import type { LobbyCommand } from "./messages.ts";
import { noteGap } from "./notes.ts";
import { createAudience, moveSocket, SEND_FAILED } from "./present.ts";
import type { HostSocket, Present } from "./present.ts";
import { buildRace, finishTape, restoreRace } from "./race-build.ts";
import type { RacePorts, Run } from "./race-build.ts";
import {
  answerRepair,
  HERE,
  heldSeatOf,
  keepBrowserRows,
  keepInput,
  keepReport,
  keepStats,
  partingOf,
  raceSeatsOf,
  settleReport,
  stillLoading,
  tallyOf,
  traceSeats,
} from "./race-seat.ts";
import type { Parting, Seat, SeatHold, SeatLink } from "./race-seat.ts";
import { msOf, publicRuleFor } from "./room-config.ts";
import type { RoomKind } from "./room-id.ts";
import { CHECKPOINT_TICKS } from "./room-memory.ts";
import type { RoomMemory } from "./room-memory.ts";
import { roomStatus } from "./room-status.ts";
import {
  createSocketBudget,
  CUT_AFTER_DROPS,
  spendForRole,
  spendSmallTrace,
} from "./socket-budget.ts";
import { IN_THE_LOBBY } from "./socket-role.ts";
import { ROOM_TRACE_EVERY_TICKS } from "./tape.ts";

const TICK_MS = TICK_SECONDS * 1000;
const MOST_CATCH_UP_TICKS = 4;
const START_DELAY_MS = 3000;
const REPORT_GRACE_MS = 5000;

export interface SeatClaim {
  readonly build: string;
  readonly key: string;
  readonly protocol: number;
  readonly skipRace: string | null;
}

export interface HostPorts extends Omit<RacePorts, "saveTape">, MemoryPorts {
  readonly after: (ms: number, wake: () => void) => void;
}

export interface Host {
  readonly seat: (
    socket: HostSocket,
    name: string,
    link: SeatLink,
    claim: SeatClaim
  ) => void;
  readonly message: (socket: HostSocket, data: string | ArrayBuffer) => void;
  readonly gone: (socket: HostSocket, closeCode: number | null) => void;
  readonly status: () => RoomStatus;
}

export const createHost = (
  given: HostPorts,
  kind: RoomKind = "custom",
  memory: RoomMemory | null = null,
  ended = 0
): Host => {
  const present = new Map<HostSocket, Present>();
  const audience = createAudience(present, given.note);
  const { refuse, sendTo, tell, tellWalkers } = audience;
  const batch = createInputBatch();
  const tickBuffer = new ArrayBuffer(tickCapacity(MOST_SEATS));
  const tickView = new DataView(tickBuffer);
  const readyDigest = new Uint32Array(HASH_WORDS);
  const bornAt = given.now();
  const { publicRace } = given.config;
  const lobby = createLobby(
    bornAt,
    kind,
    given.config,
    () => publicRuleFor(publicRace, kind === "public" ? given.seed() : 0),
    memory?.lobby ?? null
  );
  let state: HostState<Run> = NEW_HOST;
  let lostRace = memory?.lostRace ?? null;
  let roundTripsMoved = false;
  let wakes = 0;
  let catchUpWakes = 0;
  let worstBehindTicks = 0;
  let dropped = 0;
  const {
    checkpoint,
    endedThrough,
    markEnded,
    nextSequence,
    remember,
    saveTape,
  } = createMemory(given, {
    ended,
    lobby,
    lostRace: () => lostRace,
    races: memory?.races ?? 0,
    run: () => state.run,
  });
  const ports: RacePorts & Pick<HostPorts, "after" | "now"> = {
    ...given,
    saveTape,
  };

  const roomMs = (): number => ports.now() - bornAt;
  const pongFor = createPongs(roomMs);

  const move = (event: HostEvent<Run>): boolean => {
    const next = hostAfter(state, event);
    if (next === null) {
      return false;
    }
    state = next;
    return true;
  };

  const tellLobby = (): void => {
    roundTripsMoved = false;
    audience.tellLobby({
      ...lobby.view(ports.now()),
      atMs: roomMs(),
      kind: "lobby",
      lostRace,
      seatHoldSeconds: ports.config.seatHoldSeconds,
    });
  };

  const end = (run: Run): void => {
    const { room } = run;
    finishTape(run, ports.saveTape);
    ports.note({
      catchUpWakes,
      dropped,
      kind: "ended",
      raceId: run.raceId,
      seats: raceSeatsOf(run.riders, run.room),
      tick: room.state.tick,
      wakeGaps: [...run.wakeGaps],
      worstBehindTicks,
    });
    move({ kind: "raceOver" });
    markEnded(run.sequence);
    tell({ kind: "ended", tick: room.state.tick });
    for (const person of present.values()) {
      moveSocket(person, { kind: "raceOver" });
    }
    lobby.raceEnded(ports.now());
    remember();
    tellLobby();
    ports.after(REPORT_GRACE_MS, () => {
      for (const person of present.values()) {
        const { role } = person;
        if (role.kind === "reporting" && role.seat.raceId === run.raceId) {
          moveSocket(person, { kind: "graceOver" });
          settleReport(role.seat, ports);
          person.socket.close(SEAT_CLOSED, "The race is over.");
        }
      }
    });
  };

  const stepOnce = (run: Run): void => {
    const { room, tape } = run;
    room.step();
    if (room.state.tick % ROOM_TRACE_EVERY_TICKS === 0) {
      traceSeats(run.riders, room, run.trace);
    }
    const bytes = writeTick(
      tickView,
      room.frame,
      room.hashed ? room.hash : null
    );
    const packet = new Uint8Array(tickBuffer, 0, bytes);
    tape.add(packet);
    for (const { role, socket } of present.values()) {
      if (role.kind === "seated") {
        sendTo(socket, packet);
      }
    }
  };

  const ride = (run: Run, startedAt: number, wokeAt = startedAt): void => {
    const { room, wakeGaps } = run;
    let lastWakeAt = wokeAt;
    const wake = (): void => {
      wakes += 1;
      const now = ports.now();
      noteGap(wakeGaps, now - lastWakeAt);
      lastWakeAt = now;
      const behind = Math.floor((now - startedAt) / TICK_MS) - room.state.tick;
      worstBehindTicks = Math.max(worstBehindTicks, behind);
      if (behind > 1) {
        catchUpWakes += 1;
      }
      const steps = Math.min(behind, MOST_CATCH_UP_TICKS);
      for (let step = 0; step < steps; step += 1) {
        stepOnce(run);
        if (room.over()) {
          end(run);
          return;
        }
        if (room.state.tick % CHECKPOINT_TICKS === 0) {
          checkpoint(run);
        }
      }
      const nextAt = startedAt + (room.state.tick + 1) * TICK_MS;
      ports.after(
        behind > steps ? 0 : Math.max(1, Math.ceil(nextAt - ports.now())),
        wake
      );
    };
    wake();
  };

  const countDown = (run: Run): void => {
    const now = ports.now();
    const startsAt = now + START_DELAY_MS;
    if (!move({ kind: "loadingOver", run, startsAt })) {
      return;
    }
    ports.note({
      kind: "countdown",
      raceId: run.raceId,
      stillLoading: stillLoading(run.riders),
      waitedMs: now - run.since,
    });
    tell({ kind: "countdown", startAtMs: startsAt - bornAt });
    ports.after(START_DELAY_MS, () => {
      move({ kind: "startMoment" });
      checkpoint(run);
      ride(run, startsAt);
    });
  };

  const countDownOnceLoaded = (run: Run): void => {
    if (stillLoading(run.riders).length === 0) {
      countDown(run);
    }
  };

  const sendStarted = (
    socket: HostSocket,
    run: Run,
    seat: Seat,
    awayMs: number | null
  ): void => {
    sendTo(
      socket,
      encodeRoomMessage({
        awayMs,
        kind: "started",
        manifest: run.manifest,
        you: seat.rider,
      })
    );
  };

  const start = (): void => {
    const gathered = [...present.values()].filter(
      ({ role }) => role.kind === "lobby"
    );
    const lobbyMs = ports.now() - lobby.since();
    const rule = lobby.rule();
    lobby.raceStarted();
    lostRace = null;
    wakes = 0;
    catchUpWakes = 0;
    worstBehindTicks = 0;
    dropped = 0;
    const { run, seated } = buildRace(ports, {
      colourOf: lobby.colourOf,
      gathered,
      lobbyMs,
      now: ports.now(),
      rule,
      sequence: nextSequence(),
      tickBytes: tickBuffer.byteLength,
    });
    move({ kind: "raceBuilt", run });
    for (const { person, seat } of seated) {
      person.walk = null;
      moveSocket(person, { kind: "raceBuilt", run, seat });
    }
    for (const { person, seat } of seated) {
      sendStarted(person.socket, run, seat, null);
    }
    ports.after(msOf(ports.config.loadDeadlineSeconds), () => {
      countDown(run);
    });
    remember();
  };

  const leaveRace = (run: Run, seat: Seat, closeCode: number | null): void => {
    if (seat.presence.kind === "left") {
      return;
    }
    const { raceId, room } = run;
    room.leave(seat.rider);
    seat.presence = { kind: "left", tick: room.state.tick };
    ports.note({
      closeCode,
      kind: "left",
      raceId,
      seatsLeft: [...present.values()].filter(
        ({ role }) => role.kind === "seated"
      ).length,
      tally: tallyOf(seat, room),
      tick: room.state.tick,
    });
    settleReport(seat, ports);
    countDownOnceLoaded(run);
  };

  const holdRunsOut = (run: Run, seat: Seat, hold: SeatHold): void => {
    if (state.run === run && seat.presence === hold) {
      leaveRace(run, seat, hold.closeCode);
    }
  };

  const holdSeat = (run: Run, seat: Seat, closeCode: number | null): void => {
    if (seat.presence.kind !== "here") {
      return;
    }
    const since = ports.now();
    const hold: SeatHold = {
      closeCode,
      kind: "held",
      since,
      until: since + msOf(ports.config.seatHoldSeconds),
    };
    seat.presence = hold;
    ports.note({
      closeCode,
      kind: "held",
      raceId: run.raceId,
      rider: seat.rider,
      tick: run.room.state.tick,
    });
    settleReport(seat, ports);
    countDownOnceLoaded(run);
    ports.after(hold.until - since, () => {
      holdRunsOut(run, seat, hold);
    });
  };

  const retire = (
    { role, socket }: Present,
    closeCode: number | null,
    parting: Parting
  ): void => {
    present.delete(socket);
    switch (role.kind) {
      case "lobby": {
        return;
      }
      case "seated": {
        const part = parting === "hold" ? holdSeat : leaveRace;
        part(role.run, role.seat, closeCode);
        return;
      }
      case "reporting": {
        settleReport(role.seat, ports);
        return;
      }
      default: {
        role satisfies never;
      }
    }
  };

  const consider = (): void => {
    if (state.phase === "waiting" && lobby.due(ports.now())) {
      start();
    }
  };

  const claimHold = (memberId: string) => {
    const { run } = state;
    const held = run ? heldSeatOf(run.riders, memberId) : null;
    if (!(run && held)) {
      return null;
    }
    if (ports.now() < held.hold.until) {
      return { run, seat: held.seat, since: held.hold.since };
    }
    holdRunsOut(run, held.seat, held.hold);
    return null;
  };

  const rejoin = (person: Present, run: Run, seat: Seat, at: number): void => {
    const awayMs = ports.now() - at;
    seat.presence = HERE;
    if (state.phase === "loading") {
      seat.readyMs = null;
    }
    moveSocket(person, { kind: "rejoined", run, seat });
    sendStarted(person.socket, run, seat, awayMs);
    sendTo(person.socket, writeRaceSnapshot(run.room.snapshot()));
    const startAt = startMomentOf(state);
    if (startAt !== null) {
      sendTo(
        person.socket,
        encodeRoomMessage({ kind: "countdown", startAtMs: startAt - bornAt })
      );
    }
    ports.note({
      awayMs,
      catchUpTicks: run.room.state.tick,
      kind: "rejoined",
      raceId: run.raceId,
      rider: seat.rider,
    });
  };

  const drop = (
    person: Present,
    closeCode: number | null,
    parting: Parting = partingOf(closeCode)
  ): void => {
    retire(person, closeCode, parting);
    const part = closeCode === SEAT_LEFT ? lobby.leave : lobby.away;
    part(person.memberId, ports.now());
    remember();
    tellLobby();
    consider();
  };

  const watchSeats = watchForSilence(ports, {
    heard: () => present.values(),
    onSilent: (person) => {
      const heard = person.heardAt !== SEND_FAILED;
      if (heard) {
        person.socket.close(SEAT_SILENT, "The room stopped hearing this seat.");
      }
      drop(person, heard ? SEAT_SILENT : null);
    },
    onSwept: (now) => {
      const swept = lobby.sweep(now);
      if (swept) {
        remember();
      }
      if (swept || roundTripsMoved) {
        tellLobby();
      }
      consider();
      return present.size > 0 || lobby.size() > 0;
    },
  });

  const obey = (person: Present, command: LobbyCommand): void => {
    const { memberId, socket } = person;
    switch (command.kind) {
      case "walk": {
        const text = encodeRoomMessage({ ...command, member: memberId });
        person.walk = text;
        tellWalkers(socket, text);
        return;
      }
      case "act": {
        tellWalkers(socket, encodeRoomMessage({ ...command, from: memberId }));
        return;
      }
      case "ready": {
        lobby.ready(memberId, command.ready, command.edition, ports.now());
        break;
      }
      case "choose": {
        if (lobby.choose(memberId, command.choice)) {
          remember();
        }
        break;
      }
      default: {
        command satisfies never;
      }
    }
    tellLobby();
    consider();
  };

  const answerPing = (person: Present, view: DataView): boolean => {
    const answer = pongFor(view);
    if (answer === null) {
      return false;
    }
    if (lobby.roundTrip(person.memberId, answer.rttMs)) {
      roundTripsMoved = true;
    }
    sendTo(person.socket, answer.pong);
    return true;
  };

  const hearLobby = (person: Present, data: string | ArrayBuffer): void => {
    person.heardAt = ports.now();
    if (data instanceof ArrayBuffer) {
      answerPing(person, new DataView(data));
      return;
    }
    const command = decodeLobbyCommand(data);
    if (Option.isSome(command)) {
      obey(person, command.value);
    }
  };

  const dropFlooded = (person: Present): void => {
    dropped += 1;
    if (person.budget.dropped >= CUT_AFTER_DROPS) {
      refuse(person.socket, "flooded", SEAT_FLOODED);
      drop(person, SEAT_FLOODED, "leave");
    }
  };

  const hearRider = (
    person: Present,
    run: Run,
    seat: Seat,
    data: string | ArrayBuffer
  ): void => {
    person.heardAt = ports.now();
    if (!(data instanceof ArrayBuffer)) {
      const command = decodeLobbyCommand(data);
      if (Option.isSome(command)) {
        obey(person, command.value);
        return;
      }
      if (!spendSmallTrace(person.budget, data, ports.now())) {
        dropFlooded(person);
        return;
      }
      keepBrowserRows(seat, data);
      return;
    }
    const view = new DataView(data);
    if (keepInput(seat, run.room, view, batch) || answerPing(person, view)) {
      return;
    }
    if (
      answerRepair(seat, run.room, view, {
        note: ports.note,
        send: (packet) => {
          sendTo(person.socket, packet);
        },
      })
    ) {
      return;
    }
    if (!readReady(view, readyDigest)) {
      keepStats(seat, view);
      return;
    }
    if (!readyDigest.every((word, i) => word === run.room.digest[i])) {
      refuse(person.socket, "content");
      drop(person, SEAT_CLOSED, "leave");
      return;
    }
    seat.readyMs ??= ports.now() - run.since;
    countDownOnceLoaded(run);
  };

  const resume = (run: Run, now: number): void => {
    const startedAt = now - run.room.state.tick * TICK_MS;
    state = { phase: "racing", run, startedAt };
    lobby.raceStarted();
    for (const seat of run.riders) {
      holdSeat(run, seat, null);
    }
    ride(run, startedAt, now);
  };

  const restore = (remembered: RoomMemory): void => {
    const { at, build, race } = remembered;
    for (const { body, key } of remembered.unsaved) {
      ports.saveTape(key, body);
    }
    if (race === null) {
      return;
    }
    const now = ports.now();
    const afterMs = now - at;
    const { raceId } = race;
    const tick = race.checkpoint?.tick ?? 0;
    const restored = restoreRace(
      ports,
      remembered,
      race,
      endedThrough(),
      tickBuffer.byteLength,
      now
    );
    switch (restored.kind) {
      case "lost": {
        lostRace = raceId;
        ports.note({
          afterMs,
          build,
          detail: restored.detail,
          kind: "lost",
          raceId,
          reason: restored.reason,
          tick,
        });
        remember();
        return;
      }
      case "run": {
        if (restored.run.room.over()) {
          markEnded(restored.run.sequence);
          remember();
          return;
        }
        resume(restored.run, now);
        ports.note({ afterMs, build, kind: "restored", raceId, tick });
        return;
      }
      default: {
        restored satisfies never;
      }
    }
  };

  if (memory) {
    restore(memory);
    if (lobby.size() > 0) {
      watchSeats();
    }
  }

  return {
    gone: (socket, closeCode) => {
      const person = present.get(socket);
      if (person) {
        drop(person, closeCode);
      }
    },
    message: (socket, data) => {
      const person = present.get(socket);
      if (!person) {
        return;
      }
      if (!spendForRole(person.budget, person.role.kind, data, ports.now())) {
        dropFlooded(person);
        return;
      }
      if (!person.arrived) {
        person.arrived = true;
        lobby.arrive(person.memberId);
        remember();
      }
      const { role } = person;
      if (role.kind === "lobby") {
        hearLobby(person, data);
      } else if (role.kind === "seated") {
        hearRider(person, role.run, role.seat, data);
      } else {
        keepReport(role.seat, data);
      }
    },
    seat: (socket, name, link, claim) => {
      if (claim.build !== ports.build || claim.protocol !== ROOM_PROTOCOL) {
        refuse(socket, "build");
        return;
      }
      const memberId = lobby.join(claim.key, name, ports.now());
      if (memberId === null) {
        refuse(socket, "full");
        return;
      }
      const replaced = [...present.values()].find(
        (person) => person.memberId === memberId
      );
      if (replaced) {
        refuse(replaced.socket, "replaced");
        retire(replaced, SEAT_CLOSED, "hold");
      }
      const now = ports.now();
      const person: Present = {
        arrived: false,
        budget: createSocketBudget(now),
        heardAt: now,
        link,
        memberId,
        name,
        role: IN_THE_LOBBY,
        socket,
        walk: replaced?.walk ?? null,
      };
      present.set(socket, person);
      const held = claimHold(memberId);
      if (held && held.run.raceId === claim.skipRace) {
        leaveRace(held.run, held.seat, SEAT_QUIT);
      } else if (held) {
        rejoin(person, held.run, held.seat, held.since);
      }
      watchSeats();
      remember();
      tellLobby();
      if (person.role.kind === "lobby") {
        for (const other of present.values()) {
          if (other.socket !== socket && other.walk !== null) {
            sendTo(socket, other.walk);
          }
        }
      }
    },
    status: () =>
      roomStatus(
        ports.build,
        state,
        [...present.values()],
        lobby.rule(),
        { catchUpWakes, dropped, wakes, worstBehindTicks },
        ports.now()
      ),
  };
};
