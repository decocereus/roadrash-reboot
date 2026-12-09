import type { RaceRules } from "@racer/career/rules";
import { parseCareer, serialiseCareer } from "@racer/career/save";
import type { SaveError } from "@racer/career/save-schema";
import { resumeCareer } from "@racer/career/settle";
import type { Ledger, Settlement } from "@racer/career/settle";
import { newCareer } from "@racer/career/state";
import type { CareerState } from "@racer/career/state";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import type { RaceReport } from "./flow.ts";
import {
  acquireStorage,
  backUpItem,
  holdLock,
  readItem,
  removeItem,
  writeItem,
} from "./save-storage.ts";
import type {
  SaveLocks,
  SaveStorage,
  SaveStorageFailed,
} from "./save-storage.ts";

export const SAVE_KEY = "rushline.career";
export const BACKUP_KEY = "rushline.career.backup";

const SEED_RANGE = 2 ** 32;
const LOCK_WAIT_MS = 2000;

const failedStatus = {
  acquire: "unavailable",
  backup: "writeFailed",
  lock: "unavailable",
  read: "readFailed",
  remove: "writeFailed",
  write: "writeFailed",
} as const;

export interface StorageFailure {
  readonly status: (typeof failedStatus)[SaveStorageFailed["operation"]];
  readonly failure: SaveStorageFailed;
}

type Persistence =
  | { readonly status: "unchanged" }
  | { readonly status: "saved" }
  | StorageFailure;

export type CareerLoad =
  | { readonly status: "absent" }
  | { readonly status: "corrupt"; readonly error: SaveError }
  | {
      readonly status: "ready";
      readonly career: CareerState;
      readonly leftRace: Ledger | null;
      readonly persistence: Persistence;
    }
  | StorageFailure;

type Hold =
  | { readonly status: "asking" }
  | { readonly status: "held"; readonly open: () => SaveStorage }
  | { readonly status: "elsewhere" }
  | { readonly status: "released" };

export type Stored = { readonly status: "saved" } | StorageFailure;

export type Reset = { readonly status: "reset" } | StorageFailure;

export interface ReadySave {
  readonly status: "ready";
  readonly career: CareerState;
  readonly leftRace: Ledger | null;
  readonly unsaved: boolean;
}

export type SaveState =
  | { readonly status: "empty" }
  | ReadySave
  | { readonly status: "corrupt"; readonly error: SaveError }
  | { readonly status: "unread" }
  | { readonly status: "elsewhere" }
  | { readonly status: "loading" };

const saved = { status: "saved" } as const;

const failureOf = (failure: SaveStorageFailed): StorageFailure => ({
  failure,
  status: failedStatus[failure.operation],
});

const outcomeOf = <Outcome>(
  effect: Effect.Effect<Outcome, SaveStorageFailed>
): Outcome | StorageFailure =>
  Result.match(Effect.runSync(Effect.result(effect)), {
    onFailure: failureOf,
    onSuccess: (outcome) => outcome,
  });

const writeCareer = (storage: SaveStorage, career: CareerState) =>
  writeItem(storage, SAVE_KEY, () => serialiseCareer(career));

const resumed = Effect.fn("career.save.resume")(function* resumed(
  rules: RaceRules,
  storage: SaveStorage,
  career: CareerState
) {
  const settlement = resumeCareer(rules, career);
  if (!settlement.settled) {
    return {
      career,
      leftRace: null,
      persistence: { status: "unchanged" },
      status: "ready",
    } satisfies CareerLoad;
  }
  const written = yield* Effect.result(writeCareer(storage, settlement.career));
  return {
    career: settlement.career,
    leftRace: settlement.ledger,
    persistence: Result.match(written, {
      onFailure: failureOf,
      onSuccess: (): Persistence => saved,
    }),
    status: "ready",
  } satisfies CareerLoad;
});

const loaded = Effect.fn("career.save.load")(function* loaded(
  rules: RaceRules,
  open: () => SaveStorage
) {
  const storage = yield* acquireStorage(open);
  const text = yield* readItem(storage, SAVE_KEY);
  if (text === null) {
    return { status: "absent" } satisfies CareerLoad;
  }
  const parsed = parseCareer(text);
  if (!parsed.ok) {
    return { error: parsed.error, status: "corrupt" } satisfies CareerLoad;
  }
  return yield* resumed(rules, storage, parsed.career);
});

const cleared = Effect.fn("career.save.clear")(function* cleared(
  open: () => SaveStorage
) {
  const storage = yield* acquireStorage(open);
  const text = yield* readItem(storage, SAVE_KEY);
  if (text !== null) {
    yield* backUpItem(storage, BACKUP_KEY, text);
  }
  yield* removeItem(storage, SAVE_KEY);
  return { status: "reset" } satisfies Reset;
});

export const loadCareer = (
  rules: RaceRules,
  open: () => SaveStorage
): CareerLoad => outcomeOf(loaded(rules, open));

export const storeCareer = (
  open: () => SaveStorage,
  career: CareerState
): Stored =>
  outcomeOf(
    Effect.as(
      Effect.flatMap(acquireStorage(open), (storage) =>
        writeCareer(storage, career)
      ),
      saved
    )
  );

export const startOver = (open: () => SaveStorage): Reset =>
  outcomeOf(cleared(open));

const isUnsaved = (persistence: Persistence): boolean => {
  switch (persistence.status) {
    case "saved":
    case "unchanged": {
      return false;
    }
    case "readFailed":
    case "unavailable":
    case "writeFailed": {
      return true;
    }
    default: {
      return persistence satisfies never;
    }
  }
};

const storedSave = (
  open: () => SaveStorage,
  career: CareerState
): ReadySave => ({
  career,
  leftRace: null,
  status: "ready",
  unsaved: isUnsaved(storeCareer(open, career)),
});

export const settledRace = (
  open: () => SaveStorage,
  settlement: Settlement
): { readonly save: ReadySave; readonly report: RaceReport } | null => {
  const last = settlement.career.lastResult;
  if (!(settlement.settled && last)) {
    return null;
  }
  const save = storedSave(open, settlement.career);
  return {
    report: {
      ledger: last.ledger,
      line: last.ledger.line,
      mode: "career",
      place: last.ledger.place,
      result: last.ledger.result,
      roadId: last.ledger.roadId,
      summary: last.summary,
      tier: last.ledger.tier,
      unsaved: save.unsaved,
    },
    save,
  };
};

export const saveStateOf = (load: CareerLoad): SaveState => {
  if (load.status === "ready") {
    return {
      career: load.career,
      leftRace: load.leftRace,
      status: "ready",
      unsaved: isUnsaved(load.persistence),
    };
  }
  if (load.status === "corrupt") {
    return load;
  }
  if (load.status === "readFailed") {
    return { status: "unread" };
  }
  return { status: "empty" };
};

export interface CareerPage {
  readonly addEventListener: (
    type: "pagehide" | "pageshow",
    listener: (event: Pick<PageTransitionEvent, "persisted">) => void
  ) => void;
  readonly removeEventListener?: (
    type: "pagehide" | "pageshow",
    listener: (event: Pick<PageTransitionEvent, "persisted">) => void
  ) => void;
  readonly location: Pick<Location, "reload">;
}

export interface CareerTab {
  readonly load: (rules: RaceRules) => void;
  readonly commit: (career: CareerState) => void;
  readonly settle: (settlement: Settlement) => RaceReport | null;
  readonly eraseSave: () => void;
  readonly release: () => void;
}

const elsewhere = { status: "elsewhere" } as const;

export const holdCareer = (
  locks: SaveLocks,
  page: CareerPage,
  open: () => SaveStorage,
  changed: (save: SaveState) => void
): CareerTab => {
  let hold: Hold = { status: "asking" };
  let rules: RaceRules | null = null;
  const read = () => {
    if (hold.status === "held" && rules !== null) {
      changed(saveStateOf(loadCareer(rules, hold.open)));
    }
  };
  const decide = (next: Hold) => {
    if (hold.status !== "asking") {
      return;
    }
    hold = next;
    if (next.status === "elsewhere") {
      changed(elsewhere);
    }
    read();
  };
  const fiber = Effect.runFork(
    holdLock(locks, SAVE_KEY, LOCK_WAIT_MS, (held) => {
      decide(held ? { open, status: "held" } : elsewhere);
    }).pipe(
      Effect.catchTag("SaveStorageFailed", (failure) =>
        Effect.sync(() => {
          decide({
            open: () => {
              throw failure;
            },
            status: "held",
          });
        })
      )
    )
  );
  const onPageShow = ({
    persisted,
  }: Pick<PageTransitionEvent, "persisted">) => {
    if (persisted) {
      page.location.reload();
    }
  };
  const release = () => {
    page.removeEventListener?.("pagehide", release);
    page.removeEventListener?.("pageshow", onPageShow);
    hold = { status: "released" };
    changed(elsewhere);
    fiber.interruptUnsafe();
  };
  page.addEventListener("pagehide", release);
  page.addEventListener("pageshow", onPageShow);
  return {
    commit(career) {
      if (hold.status === "held") {
        changed(storedSave(hold.open, career));
      }
    },
    eraseSave() {
      if (hold.status === "held" && startOver(hold.open).status === "reset") {
        changed({ status: "empty" });
      }
    },
    load(next) {
      rules = next;
      read();
    },
    release,
    settle(settlement) {
      if (hold.status !== "held") {
        return null;
      }
      const settled = settledRace(hold.open, settlement);
      if (settled === null) {
        return null;
      }
      changed(settled.save);
      return settled.report;
    },
  };
};

export const careerSeedFrom = (unit: number): number =>
  Math.floor(Math.min(Math.max(unit, 0), 1 - Number.EPSILON) * SEED_RANGE);

export const freshCareer = (unit: number): CareerState =>
  newCareer(careerSeedFrom(unit));

export const browserStorage = (): SaveStorage => globalThis.localStorage;

export const randomUnit = (): number => {
  const [word] = crypto.getRandomValues(new Uint32Array(1));
  return (word ?? 0) / SEED_RANGE;
};
