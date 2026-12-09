import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { TaggedError as TaggedErrorClass } from "effect/Schema";

export class SaveStorageFailed extends TaggedErrorClass<SaveStorageFailed>()(
  "SaveStorageFailed",
  {
    cause: Schema.Defect(),
    operation: Schema.Literals([
      "lock",
      "acquire",
      "read",
      "write",
      "backup",
      "remove",
    ]),
  }
) {}

export interface SaveStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
}

const attempt = <Value>(
  operation: SaveStorageFailed["operation"],
  run: () => Value
) =>
  Effect.try({
    catch: (cause) => new SaveStorageFailed({ cause, operation }),
    try: run,
  });

export type SaveLocks = Pick<LockManager, "request">;

export const holdLock = (
  locks: SaveLocks,
  name: string,
  waitMs: number,
  granted: (held: boolean) => void
) =>
  Effect.tryPromise({
    catch: (cause) => new SaveStorageFailed({ cause, operation: "lock" }),
    try: async (signal) => {
      const waited = AbortSignal.timeout(waitMs);
      try {
        await locks.request(
          name,
          { signal: AbortSignal.any([signal, waited]) },
          async () => {
            if (signal.aborted) {
              return;
            }
            granted(true);
            const released = Promise.withResolvers<null>();
            signal.addEventListener(
              "abort",
              () => {
                released.resolve(null);
              },
              { once: true }
            );
            await released.promise;
          }
        );
      } catch (error) {
        if (!waited.aborted || signal.aborted) {
          throw error;
        }
        granted(false);
      }
    },
  });

export const acquireStorage = (open: () => SaveStorage) =>
  attempt("acquire", open);

export const readItem = (storage: SaveStorage, key: string) =>
  attempt("read", () => storage.getItem(key));

export const writeItem = (
  storage: SaveStorage,
  key: string,
  text: () => string
) =>
  attempt("write", () => {
    storage.setItem(key, text());
  });

export const backUpItem = (storage: SaveStorage, key: string, text: string) =>
  attempt("backup", () => {
    storage.setItem(key, text);
  });

export const removeItem = (storage: SaveStorage, key: string) =>
  attempt("remove", () => {
    storage.removeItem(key);
  });
