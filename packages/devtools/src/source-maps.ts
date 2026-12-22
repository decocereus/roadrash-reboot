import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";

const sourceMap = Schema.Struct({
  mappings: Schema.String,
  names: Schema.Array(Schema.String),
  sources: Schema.Array(Schema.String),
  sourcesContent: Schema.optionalKey(
    Schema.Array(Schema.NullOr(Schema.String))
  ),
});

type SourceMap = typeof sourceMap.Type;

const decodeSourceMap = Schema.decodeUnknownEffect(sourceMap);

const BASE64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LUT = new Int8Array(128).fill(-1);
for (let index = 0; index < BASE64.length; index += 1) {
  const code = BASE64.codePointAt(index);
  if (code !== undefined) {
    BASE64_LUT[code] = index;
  }
}
const VLQ_BASE = 32;

const decodeVlq = (text: string): number[] => {
  const values: number[] = [];
  let value = 0;
  let scale = 1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index) ?? -1;
    const digit = code >= 0 && code < 128 ? (BASE64_LUT[code] ?? -1) : -1;
    if (digit < 0) {
      continue;
    }
    value += (digit % VLQ_BASE) * scale;
    if (digit >= VLQ_BASE) {
      scale *= VLQ_BASE;
    } else {
      const magnitude = Math.floor(value / 2);
      values.push(value % 2 === 1 ? -magnitude : magnitude);
      value = 0;
      scale = 1;
    }
  }
  return values;
};

interface Segment {
  readonly column: number;
  readonly source: number;
  readonly line: number;
  readonly sourceColumn: number;
  readonly name: number;
}

const segmentsOf = (map: SourceMap): Segment[][] => {
  const state = { line: 0, name: 0, source: 0, sourceColumn: 0 };
  return map.mappings.split(";").map((line) => {
    let column = 0;
    return line
      .split(",")
      .filter((piece) => piece.length > 0)
      .map((piece) => {
        const fields = decodeVlq(piece);
        const [dColumn = 0, dSource = 0, dLine = 0, dSourceColumn = 0, dName] =
          fields;
        column += dColumn;
        if (fields.length < 4) {
          return {
            column,
            line: -1,
            name: -1,
            source: -1,
            sourceColumn: -1,
          };
        }
        state.source += dSource;
        state.line += dLine;
        state.sourceColumn += dSourceColumn;
        if (dName !== undefined) {
          state.name += dName;
        }
        return {
          column,
          line: state.line,
          name: dName === undefined ? -1 : state.name,
          source: state.source,
          sourceColumn: state.sourceColumn,
        };
      });
  });
};

interface LoadedMap {
  readonly map: SourceMap;
  readonly lines: Segment[][];
  readonly contentLines: Map<number, readonly string[]>;
}

export const loadMap = Effect.fn("sourceMap.loadMap")(
  function* loadMap(url: string) {
    const response = yield* HttpClient.get(`${url}.map`);
    if (response.status < 200 || response.status >= 300) {
      return null;
    }
    const map = yield* decodeSourceMap(yield* response.json);
    const loaded: LoadedMap = {
      contentLines: new Map(),
      lines: segmentsOf(map),
      map,
    };
    return loaded;
  },
  Effect.orElseSucceed((): LoadedMap | null => null)
);

const findSegment = (
  segments: readonly Segment[],
  column: number
): Segment | undefined => {
  let low = 0;
  let high = segments.length - 1;
  let found: Segment | undefined;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const segment = segments[middle];
    if (segment && segment.column <= column) {
      found = segment;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
};

const contentLinesOf = (
  loaded: LoadedMap,
  sourceIndex: number
): readonly string[] => {
  const cached = loaded.contentLines.get(sourceIndex);
  if (cached !== undefined) {
    return cached;
  }
  const split = loaded.map.sourcesContent?.[sourceIndex]?.split("\n") ?? [];
  loaded.contentLines.set(sourceIndex, split);
  return split;
};

export const originalOf = (
  loaded: LoadedMap,
  line: number,
  column: number
): string | null => {
  const segments = loaded.lines[line] ?? [];
  const found = findSegment(segments, column);
  if (!found || found.source < 0) {
    return null;
  }
  const source = (loaded.map.sources[found.source] ?? "?")
    .replace(/^(?:\.\.\/)+/u, "")
    .replace(/^node_modules\/\.pnpm\/[^/]+\/node_modules\//u, "");
  const text = contentLinesOf(loaded, found.source)[found.line]?.trim() ?? "";
  const name = loaded.map.names[found.name];
  return `${source}:${found.line + 1}${name !== undefined && name !== "" ? ` ${name}` : ""}  ${text.slice(0, 70)}`;
};
