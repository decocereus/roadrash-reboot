import { HASH_EVERY } from "@racer/sim/room";
import type { Room } from "@racer/sim/room";
import {
  MOST_REPAIRS,
  readInput,
  readRaceStats,
  readRepair,
  writeRaceSnapshot,
} from "@racer/sim/room-wire";
import type { InputBatch, RaceStats } from "@racer/sim/room-wire";
import { riderIdAt } from "@racer/sim/state";
import type { RiderId } from "@racer/sim/state";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { RaceManifest } from "./manifest.ts";
import { SEAT_LEFT, SEAT_QUIT } from "./messages.ts";
import type { RaceSeat, RoomNote, SeatTally } from "./notes.ts";
import type { SeatMemory } from "./room-memory.ts";
import {
  BrowserTraceSchema,
  MOST_TRACE_CHARS,
  MOST_TRACE_ROW_VALUES,
  riderTraceName,
  tapeKey,
  TRACE_VERSION,
} from "./tape.ts";
import type { SeatBrowser } from "./tape.ts";

export const REPAIR_EVERY_TICKS = 300;

const decodeBrowserTrace = Schema.decodeUnknownOption(
  Schema.fromJsonString(BrowserTraceSchema)
);

export interface SeatLink {
  readonly asn: number | null;
  readonly colo: string | null;
  readonly network: string | null;
  readonly tcpRttMs: number | null;
}

export interface SeatHold {
  readonly closeCode: number | null;
  readonly kind: "held";
  readonly since: number;
  readonly until: number;
}

export type SeatPresence =
  | { readonly kind: "here" }
  | SeatHold
  | { readonly kind: "left"; readonly tick: number };

export const HERE: SeatPresence = { kind: "here" };

export type Parting = "hold" | "leave";

export const partingOf = (closeCode: number | null): Parting =>
  closeCode === SEAT_LEFT || closeCode === SEAT_QUIT ? "leave" : "hold";

export interface Seat {
  readonly colour: number;
  readonly link: SeatLink;
  readonly memberId: string;
  readonly name: string;
  readonly raceId: string;
  readonly rider: RiderId;
  readonly traceRows: number[];
  readonly tracedConnections: number[][];
  accepted: number;
  ahead: number;
  browser: SeatBrowser | null;
  late: number;
  presence: SeatPresence;
  readyMs: number | null;
  repairedAtTick: number | null;
  repairs: number;
  reported: boolean;
  stats: RaceStats | null;
  tracedLate: number;
  tracedMissed: number;
}

export const rosterOf = (
  room: Room,
  racerIds: readonly RiderId[],
  seats: readonly Seat[]
): RaceManifest["roster"] => {
  const seatOfRider = new Map(seats.map((seat) => [seat.rider, seat]));
  return racerIds.flatMap((rider) => {
    const state = room.state.riders.find((each) => each.id === rider);
    const seat = seatOfRider.get(rider);
    const name = seat?.name ?? null;
    return state
      ? [
          {
            bikeId: state.bike.id,
            colour: seat?.colour ?? null,
            kind: name === null ? ("ai" as const) : ("human" as const),
            name,
            rider,
          },
        ]
      : [];
  });
};

export const seatFor = (
  { link, memberId, name }: Pick<Seat, "link" | "memberId" | "name">,
  colour: number,
  raceId: string,
  rider: RiderId
): Seat => ({
  accepted: 0,
  ahead: 0,
  browser: null,
  colour,
  late: 0,
  link,
  memberId,
  name,
  presence: HERE,
  raceId,
  readyMs: null,
  repairedAtTick: null,
  repairs: 0,
  reported: false,
  rider,
  stats: null,
  traceRows: [],
  tracedConnections: [],
  tracedLate: 0,
  tracedMissed: 0,
});

const leftAtTickOf = (presence: SeatPresence): number | null =>
  presence.kind === "left" ? presence.tick : null;

export const seatMemoryOf = ({
  accepted,
  ahead,
  colour,
  late,
  link,
  memberId,
  name,
  presence,
  readyMs,
  repairedAtTick,
  repairs,
  reported,
  rider,
}: Seat): SeatMemory => ({
  accepted,
  ahead,
  colour,
  late,
  leftAtTick: leftAtTickOf(presence),
  link,
  memberId,
  name,
  readyMs,
  repairedAtTick,
  repairs,
  reported,
  rider,
});

export const restoredSeat = (
  memory: SeatMemory,
  raceId: string,
  room?: Room
): Seat => {
  const rider = riderIdAt(memory.rider);
  return {
    ...seatFor(memory, memory.colour, raceId, rider),
    accepted: memory.accepted,
    ahead: memory.ahead,
    late: memory.late,
    presence:
      memory.leftAtTick === null
        ? HERE
        : { kind: "left", tick: memory.leftAtTick },
    readyMs: memory.readyMs,
    repairedAtTick: memory.repairedAtTick,
    repairs: memory.repairs,
    reported: memory.reported,
    tracedLate: memory.late,
    tracedMissed: room ? room.missedControls(rider) : 0,
  };
};

export const keepBrowserRows = (seat: Seat, text: string): void => {
  if (text.length > MOST_TRACE_CHARS) {
    return;
  }
  const decoded = decodeBrowserTrace(text);
  if (Option.isNone(decoded)) {
    return;
  }
  const { build, gpu, graphics, rows } = decoded.value;
  const kept = seat.tracedConnections.reduce(
    (sum, connection) => sum + connection.length,
    seat.traceRows.length
  );
  if (kept + rows.length <= MOST_TRACE_ROW_VALUES) {
    seat.browser = { build, gpu, graphics };
    seat.traceRows.push(...rows);
  }
};

interface ReportPorts {
  readonly note: (note: RoomNote) => void;
  readonly saveTape: (key: string, body: string) => void;
}

export const settleReport = (seat: Seat, ports: ReportPorts): void => {
  const { browser, raceId, rider, stats, traceRows, tracedConnections } = seat;
  if (stats) {
    ports.note({ kind: "stats", raceId, rider, stats });
  }
  if (traceRows.length > 0) {
    tracedConnections.push([...traceRows]);
    traceRows.length = 0;
  }
  if (browser) {
    ports.note({ ...browser, kind: "browser", raceId, rider });
    ports.saveTape(
      tapeKey(raceId, riderTraceName(rider)),
      JSON.stringify({
        ...browser,
        connections: tracedConnections,
        version: TRACE_VERSION,
      })
    );
  }
  seat.stats = null;
  seat.browser = null;
};

export const keepStats = (seat: Seat, view: DataView): void => {
  const stats = readRaceStats(view);
  if (stats) {
    seat.reported = true;
    seat.stats = stats;
  }
};

export const answerRepair = (
  seat: Seat,
  room: Room,
  view: DataView,
  ports: Pick<ReportPorts, "note"> & {
    readonly send: (packet: Uint8Array) => void;
  }
): boolean => {
  const desyncTick = readRepair(view);
  if (desyncTick === null) {
    return false;
  }
  const { tick } = room.state;
  if (
    desyncTick > 0 &&
    desyncTick % HASH_EVERY === 0 &&
    desyncTick <= tick &&
    seat.repairs < MOST_REPAIRS &&
    (seat.repairedAtTick === null ||
      tick - seat.repairedAtTick >= REPAIR_EVERY_TICKS)
  ) {
    seat.repairs += 1;
    seat.repairedAtTick = tick;
    ports.send(writeRaceSnapshot(room.snapshot()));
    ports.note({
      desyncTick,
      kind: "repaired",
      raceId: seat.raceId,
      repairs: seat.repairs,
      rider: seat.rider,
      tick,
    });
  }
  return true;
};

export const keepReport = (seat: Seat, data: string | ArrayBuffer): void => {
  if (data instanceof ArrayBuffer) {
    keepStats(seat, new DataView(data));
  } else {
    keepBrowserRows(seat, data);
  }
};

export const heldSeatOf = (
  riders: readonly Seat[],
  memberId: string
): { readonly hold: SeatHold; readonly seat: Seat } | null => {
  for (const seat of riders) {
    if (seat.memberId === memberId && seat.presence.kind === "held") {
      return { hold: seat.presence, seat };
    }
  }
  return null;
};

export const stillLoading = (riders: readonly Seat[]): readonly RiderId[] =>
  riders.flatMap(({ presence, readyMs, rider }) =>
    presence.kind === "here" && readyMs === null ? [rider] : []
  );

export const keepInput = (
  seat: Seat,
  room: Room,
  view: DataView,
  batch: InputBatch
): boolean => {
  if (!readInput(view, batch)) {
    return false;
  }
  const tally = room.accept(seat.rider, batch.firstTick, batch.controls);
  seat.accepted += tally.accepted;
  seat.ahead += tally.ahead;
  seat.late += tally.late;
  return true;
};

export const tallyOf = (seat: Seat, room: Room): SeatTally => ({
  accepted: seat.accepted,
  ahead: seat.ahead,
  late: seat.late,
  missed: room.missedControls(seat.rider),
  rider: seat.rider,
});

export const raceSeatsOf = (
  riders: readonly Seat[],
  room: Room
): readonly RaceSeat[] =>
  riders.flatMap((seat) => {
    const state = room.state.riders.find((rider) => rider.id === seat.rider);
    return state
      ? [
          {
            ...tallyOf(seat, room),
            asn: seat.link.asn,
            colo: seat.link.colo,
            crashes: state.crashes,
            finishTick: state.finishTick,
            leftAtTick: leftAtTickOf(seat.presence),
            mode: state.mode,
            network: seat.link.network,
            readyMs: seat.readyMs,
            reported: seat.reported,
            roadMetres: Math.round(state.s),
            tcpRttMs: seat.link.tcpRttMs,
          },
        ]
      : [];
  });

export const traceSeats = (
  riders: readonly Seat[],
  room: Room,
  trace: number[]
): void => {
  for (const seat of riders) {
    const missed = room.missedControls(seat.rider);
    if (missed !== seat.tracedMissed || seat.late !== seat.tracedLate) {
      trace.push(
        room.state.tick,
        seat.rider,
        missed - seat.tracedMissed,
        seat.late - seat.tracedLate
      );
      seat.tracedMissed = missed;
      seat.tracedLate = seat.late;
    }
  }
};
