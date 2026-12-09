import { byId } from "@racer/content/rows";
import { bikeVisuals } from "@racer/content/visuals";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import type { AssetParsers, Assets, Decoded, Parse } from "../game/assets.ts";
import { FontReadinessFailed } from "./font-readiness-failed.ts";
import { ModelDecodeFailed } from "./model-decode-failed.ts";
import { ModelRequestFailed } from "./model-request-failed.ts";
import { ModelResponseRejected } from "./model-response-rejected.ts";
import type { ModelUrls } from "./model-urls.ts";

const DISPLAY_FONTS = [
  '800 40px "Saira Extra Condensed"',
  '700 40px "Saira Extra Condensed"',
] as const;

export interface Transport {
  readonly fetch: (
    url: string,
    init: RequestInit
  ) => ReturnType<typeof globalThis.fetch>;
}

export interface Fonts {
  readonly load: FontFaceSet["load"];
}

export const ModelTransport = Context.Service<Transport>(
  "@racer/web/ModelTransport"
);

export const AssetDecoder = Context.Service<AssetParsers>(
  "@racer/web/AssetDecoder"
);

export const FontReadiness = Context.Service<Fonts>("@racer/web/FontReadiness");

export type ByteCache = Map<string, ArrayBuffer>;

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const requestFailed = (url: string) => (cause: unknown) =>
  new ModelRequestFailed({ cause, message: messageOf(cause), url });

const download = Effect.fn("assets.download")(function* download(url: string) {
  const transport = yield* ModelTransport;
  const answer = yield* Effect.tryPromise({
    catch: requestFailed(url),
    try: async (signal) => {
      const response = await transport.fetch(url, { signal });
      return {
        bytes: response.ok ? await response.arrayBuffer() : null,
        status: response.status,
      };
    },
  });
  if (answer.bytes === null) {
    return yield* new ModelResponseRejected({
      message: `The model ${url} answered ${answer.status}.`,
      status: answer.status,
      url,
    });
  }
  return answer.bytes;
});

const retryable = (
  failure: ModelRequestFailed | ModelResponseRejected
): boolean => failure instanceof ModelRequestFailed || failure.status >= 500;

type DownloadError = ModelRequestFailed | ModelResponseRejected;

const inFlight = new WeakMap<
  ByteCache,
  Map<string, Deferred.Deferred<ArrayBuffer, DownloadError>>
>();

const flightFor = (
  cache: ByteCache
): Map<string, Deferred.Deferred<ArrayBuffer, DownloadError>> => {
  const existing = inFlight.get(cache);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<
    string,
    Deferred.Deferred<ArrayBuffer, DownloadError>
  >();
  inFlight.set(cache, created);
  return created;
};

const fetchShared = (
  cache: ByteCache,
  url: string
): Effect.Effect<ArrayBuffer, DownloadError, Transport> =>
  Effect.gen(function* fetchBytes() {
    const cached = cache.get(url);
    if (cached !== undefined) {
      return cached;
    }
    const flight = flightFor(cache);
    const active = flight.get(url);
    if (active !== undefined) {
      const joined = yield* Effect.exit(Deferred.await(active));
      if (Exit.isSuccess(joined)) {
        return joined.value;
      }
      const after = cache.get(url);
      if (after !== undefined) {
        return after;
      }
    }
    const pending = yield* Deferred.make<ArrayBuffer, DownloadError>();
    flight.set(url, pending);
    return yield* download(url).pipe(
      Effect.tap((bytes) =>
        Effect.sync(() => {
          cache.set(url, bytes);
        })
      ),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (flight.get(url) === pending) {
            flight.delete(url);
          }
          Deferred.doneUnsafe(pending, exit);
        })
      )
    );
  });

const modelBytes = (cache: ByteCache, url: string) =>
  fetchShared(cache, url).pipe(Effect.retry({ times: 1, while: retryable }));

const kept = <Value, Failure, Services>(
  decoding: Effect.Effect<Decoded<Value>, Failure, Services>
) =>
  Effect.acquireRelease(decoding, (decoded) =>
    Effect.sync(decoded.release)
  ).pipe(Effect.map((decoded) => decoded.value));

const model = <Value>(
  cache: ByteCache,
  url: string,
  parse: (parsers: AssetParsers) => Parse<Value>
) =>
  Effect.gen(function* decodeModel() {
    const bytes = yield* modelBytes(cache, url);
    const parsers = yield* AssetDecoder;
    return yield* kept(
      Effect.tryPromise({
        catch: (cause) =>
          new ModelDecodeFailed({ cause, message: messageOf(cause), url }),
        try: async () => await parse(parsers)(bytes, url),
      })
    );
  });

const modelParts = (parsers: AssetParsers) => parsers.parts;
const wholeModel = (parsers: AssetParsers) => parsers.whole;
const riderModel = (parsers: AssetParsers) => parsers.rider;
const walkerModel = (parsers: AssetParsers) => parsers.walkers;
const movesModel = (parsers: AssetParsers) => parsers.moves;

const displayFace = (font: (typeof DISPLAY_FONTS)[number]) =>
  Effect.gen(function* loadDisplayFace() {
    const fonts = yield* FontReadiness;
    yield* Effect.tryPromise({
      catch: (cause) =>
        new FontReadinessFailed({ cause, font, message: messageOf(cause) }),
      try: async () => await fonts.load(font),
    });
    return null;
  }).pipe(
    Effect.catchTag("FontReadinessFailed", (failure) => Effect.succeed(failure))
  );

const displayFonts = Effect.all(DISPLAY_FONTS.map(displayFace), {
  concurrency: "unbounded",
}).pipe(
  Effect.map((faces) =>
    faces.filter((face): face is FontReadinessFailed => face !== null)
  )
);

interface Loaded {
  readonly assets: Assets;
  readonly fontFallbacks: readonly FontReadinessFailed[];
}

const bikeModels = (cache: ByteCache, { bikes }: ModelUrls) =>
  Effect.all(
    byId(bikeVisuals, ({ id }) =>
      model(cache, bikes[id], (parsers) => parsers.bike(id))
    ),
    { concurrency: "unbounded" }
  );

export const loadCelebrity = Effect.fn("assets.loadCelebrity")(
  function* loadCelebrity(cache: ByteCache, url: string) {
    return yield* model(cache, url, riderModel);
  }
);

export const loadAssets = Effect.fn("assets.load")(function* loadAssets(
  cache: ByteCache,
  urls: ModelUrls
) {
  const [buildA, buildB, buildC] = urls.figures;
  const [
    bikes,
    car,
    truck,
    van,
    riderA,
    riderB,
    riderC,
    moves,
    stalls,
    walkers,
    fontFallbacks,
  ] = yield* Effect.all(
    [
      bikeModels(cache, urls),
      model(cache, urls.car, wholeModel),
      model(cache, urls.truck, wholeModel),
      model(cache, urls.van, wholeModel),
      model(cache, buildA, riderModel),
      model(cache, buildB, riderModel),
      model(cache, buildC, riderModel),
      model(cache, urls.moves, movesModel),
      model(cache, urls.stalls, modelParts),
      model(cache, urls.walkers, walkerModel),
      displayFonts,
    ],
    { concurrency: "unbounded" }
  );
  const loaded: Loaded = {
    assets: {
      bikes,
      car,
      figures: [riderA, riderB, riderC],
      moves,
      stalls,
      truck,
      van,
      walkers,
    },
    fontFallbacks,
  };
  return loaded;
});
