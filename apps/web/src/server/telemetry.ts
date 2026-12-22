import { MAX_REQUEST_BYTES } from "@racer/telemetry/limits";
import { decodeBatchEffect } from "@racer/telemetry/schema";
import type { Ack } from "@racer/telemetry/schema";
import { TelemetryStore } from "@racer/telemetry/store";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Invalid } from "./refusals/invalid.ts";
import { NoStore } from "./refusals/no-store.ts";
import { NotJson } from "./refusals/not-json.ts";
import { StoreFailed } from "./refusals/store-failed.ts";
import { TooLarge } from "./refusals/too-large.ts";

type Refusal = TooLarge | NotJson | Invalid | NoStore | StoreFailed;

const publicIssue = {
  Invalid: "Invalid telemetry batch.",
  StoreFailed: "Telemetry storage failed.",
} as const;

const statusOf = {
  Invalid: 400,
  NoStore: 503,
  NotJson: 400,
  StoreFailed: 500,
  TooLarge: 413,
} as const satisfies Record<Refusal["_tag"], number>;

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown)
);

const publicBody = Match.type<Refusal>().pipe(
  Match.tagsExhaustive({
    Invalid: (refusal) => ({ _tag: refusal._tag, issue: publicIssue.Invalid }),
    NoStore: (refusal) => ({ _tag: refusal._tag }),
    NotJson: (refusal) => ({ _tag: refusal._tag }),
    StoreFailed: (refusal) => ({
      _tag: refusal._tag,
      issue: publicIssue.StoreFailed,
    }),
    TooLarge: (refusal) => ({ _tag: refusal._tag, bytes: refusal.bytes }),
  })
);

const reply = (
  status: number,
  body: Ack | ReturnType<typeof publicBody>
): Response =>
  Response.json(body, {
    headers: { "cache-control": "no-store" },
    status,
  });

const utf8Decoder = new TextDecoder();

const declaredLength = (request: Request): number => {
  const raw = request.headers.get("content-length");
  if (raw === null) {
    return 0;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const readCappedStream = (
  request: Request,
  mostBytes: number
): Effect.Effect<string, NotJson | TooLarge> =>
  Effect.acquireUseRelease(
    Effect.try({
      catch: (cause) => new NotJson({ cause }),
      try: () => request.body?.getReader() ?? null,
    }),
    (reader) =>
      Effect.gen(function* readChunks() {
        if (reader === null) {
          return "";
        }
        const chunks: Uint8Array[] = [];
        let total = 0;
        let done = false;
        while (!done) {
          const next = yield* Effect.tryPromise({
            catch: (cause) => new NotJson({ cause }),
            try: async () => await reader.read(),
          });
          ({ done } = next);
          if (!done && next.value instanceof Uint8Array) {
            const chunk = next.value;
            total += chunk.byteLength;
            if (total > mostBytes) {
              yield* Effect.exit(
                Effect.tryPromise(async () => {
                  await reader.cancel();
                })
              );
              return yield* new TooLarge({ bytes: total });
            }
            chunks.push(chunk);
          }
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return utf8Decoder.decode(merged);
      }),
    (reader) =>
      Effect.sync(() => {
        reader?.releaseLock();
      })
  );

export const readBody = Effect.fn("telemetry.readBody")(function* readBody(
  request: Request,
  mostBytes: number
) {
  const declared = declaredLength(request);
  if (declared > mostBytes) {
    return yield* new TooLarge({ bytes: declared });
  }
  return yield* readCappedStream(request, mostBytes);
});

export const ingest = Effect.fn("telemetry.ingest")(function* ingest(
  request: Request
) {
  const store = yield* TelemetryStore;
  const text = yield* readBody(request, MAX_REQUEST_BYTES);
  const value = yield* decodeJson(text).pipe(
    Effect.mapError((cause) => new NotJson({ cause }))
  );
  const batch = yield* decodeBatchEffect(value).pipe(
    Effect.mapError((cause) => new Invalid({ cause }))
  );
  const receivedAt = DateTime.formatIso(
    DateTime.makeUnsafe(yield* Clock.currentTimeMillis)
  );
  const saved = yield* store
    .save(batch, JSON.stringify({ batch, receivedAt }))
    .pipe(Effect.mapError((cause) => new StoreFailed({ cause })));
  const ack: Ack = {
    batchId: batch.batchId,
    duplicate: saved === "duplicate",
    sessionId: batch.session.sessionId,
  };
  return ack;
});

export const collect = (
  request: Request,
  store: Option.Option<Layer.Layer<TelemetryStore>>
): Effect.Effect<Response> => {
  const outcome: Effect.Effect<Ack, Refusal> = Option.match(store, {
    onNone: () => Effect.fail(new NoStore()),
    onSome: (layer) => ingest(request).pipe(Effect.provide(layer)),
  });
  return outcome.pipe(
    Effect.tapErrorTag("StoreFailed", (refusal) =>
      Effect.logError("Telemetry storage failed", refusal.cause)
    ),
    Effect.match({
      onFailure: (refusal) =>
        reply(statusOf[refusal._tag], publicBody(refusal)),
      onSuccess: (ack) => reply(200, ack),
    })
  );
};
