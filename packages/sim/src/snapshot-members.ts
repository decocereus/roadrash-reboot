import {
  checkChoice,
  checkCount,
  checkFlag,
  checkFloat,
  checkRider,
  checkRiderRef,
  checkText,
  checkTextOrNone,
  CHOICE_BYTES,
  COUNT_BYTES,
  cursor,
  FLAG_BYTES,
  FLOAT_BYTES,
  needBytes,
  putChoice,
  putCount,
  putFlag,
  putFloat,
  putRiderRef,
  putText,
  putTextOrNone,
  refuse,
  takeChoice,
  takeCount,
  takeFlag,
  takeFloat,
  takeRiderRef,
  takeText,
  takeTextOrNone,
  textBytes,
  textOrNoneBytes,
} from "./snapshot-bytes.ts";
import type { RiderId } from "./state.ts";

export interface FloatRun {
  readonly length: number;
  readonly [index: number]: number;
}

export interface Writer<Read, Key extends PropertyKey> {
  readonly at: Key;
  readonly bytes: (value: Read) => number;
  readonly fixedBytes?: number | null;
  readonly put: (out: DataView, value: Read) => void;
}

interface Checkable {
  readonly check: (from: DataView, limit: number, riderCount: number) => void;
  readonly floatOnly?: true;
}

export interface Member<Read, Write, Key extends PropertyKey> extends Writer<
  Read,
  Key
> {
  readonly check: (
    from: DataView,
    limit: number,
    riderCount: number,
    value: Write
  ) => void;
  readonly copy: (source: Read, target: Write) => void;
  readonly floatOnly?: true;
  readonly take: (from: DataView, value: Write) => void;
}

export interface PlainMember<Read, Write, Key extends PropertyKey>
  extends Writer<Read, Key>, Checkable {
  readonly copy: (source: Read, target: Write) => void;
  readonly take: (from: DataView, value: Write) => void;
}

type Merged<Value> = (
  Value extends object ? (only: Value) => void : never
) extends (only: infer Single) => void
  ? Single
  : never;

type OneRecord<Value> = [Value] extends [Merged<Value>] ? object : never;

export type Fields<Read, Write> = OneRecord<Write> & {
  readonly [Key in keyof Write]-?: Member<Read, Write, Key>;
};

export type PlainFields<Read, Write> = OneRecord<Write> & {
  readonly [Key in keyof Write]-?: PlainMember<Read, Write, Key>;
};

export type WrittenFields<Read> = OneRecord<Read> & {
  readonly [Key in keyof Read]-?: Writer<Read, Key>;
};

export interface WrittenSchema<Read> {
  readonly fixedBytes: number | null;
  readonly writers: readonly Writer<Read, PropertyKey>[];
}

interface CheckStep<Write> {
  readonly check: (
    from: DataView,
    limit: number,
    riderCount: number,
    value: Write
  ) => void;
  readonly skip: number;
}

interface PlainCheckStep {
  readonly check: (from: DataView, limit: number, riderCount: number) => void;
  readonly skip: number;
}

export interface Schema<Read, Write> extends WrittenSchema<Read> {
  readonly checkSteps: readonly CheckStep<Write>[];
  readonly checkTailSkip: number;
  readonly members: readonly Member<Read, Write, PropertyKey>[];
}

export interface PlainSchema<Read, Write> extends Schema<Read, Write> {
  readonly plainCheckSteps: readonly PlainCheckStep[];
}

const sumFixedBytes = <Read>(
  writers: readonly Writer<Read, PropertyKey>[]
): number | null => {
  let total = 0;
  for (const writer of writers) {
    if (writer.fixedBytes === undefined || writer.fixedBytes === null) {
      return null;
    }
    total += writer.fixedBytes;
  }
  return total;
};

const compileChecks = <Read, Write>(
  members: readonly Member<Read, Write, PropertyKey>[]
) => {
  const checkSteps: CheckStep<Write>[] = [];
  let skip = 0;
  for (const member of members) {
    if (member.floatOnly) {
      skip += FLOAT_BYTES;
    } else {
      checkSteps.push({ check: member.check, skip });
      skip = 0;
    }
  }
  return { checkSteps, checkTailSkip: skip };
};

const compilePlainChecks = (members: readonly Checkable[]) => {
  const plainCheckSteps: PlainCheckStep[] = [];
  let skip = 0;
  for (const member of members) {
    if (member.floatOnly) {
      skip += FLOAT_BYTES;
    } else {
      plainCheckSteps.push({ check: member.check, skip });
      skip = 0;
    }
  }
  return { checkTailSkip: skip, plainCheckSteps };
};

export const schemaOf = <Read, Write>(
  fields: Fields<Read, Write>
): Schema<Read, Write> => {
  const members = Object.values<Member<Read, Write, PropertyKey>>(fields);
  return {
    ...compileChecks(members),
    fixedBytes: sumFixedBytes(members),
    members,
    writers: members,
  };
};

export const plainSchemaOf = <Read, Write>(
  fields: PlainFields<Read, Write>
): PlainSchema<Read, Write> => {
  const members = Object.values<PlainMember<Read, Write, PropertyKey>>(fields);
  const { checkTailSkip, plainCheckSteps } = compilePlainChecks(members);
  return {
    checkSteps: plainCheckSteps,
    checkTailSkip,
    fixedBytes: sumFixedBytes(members),
    members,
    plainCheckSteps,
    writers: members,
  };
};

export const writtenSchemaOf = <Read>(
  fields: WrittenFields<Read>
): WrittenSchema<Read> => {
  const writers = Object.values<Writer<Read, PropertyKey>>(fields);
  return { fixedBytes: sumFixedBytes(writers), writers };
};

export const bytesOf = <Read>(
  schema: WrittenSchema<Read>,
  value: Read
): number => {
  if (schema.fixedBytes !== null) {
    return schema.fixedBytes;
  }
  let total = 0;
  for (const writer of schema.writers) {
    total += writer.fixedBytes ?? writer.bytes(value);
  }
  return total;
};

export const putRecord = <Read>(
  out: DataView,
  schema: WrittenSchema<Read>,
  value: Read
): void => {
  for (const writer of schema.writers) {
    writer.put(out, value);
  }
};

export const checkRecord = <Read, Write>(
  from: DataView,
  schema: Schema<Read, Write>,
  limit: number,
  riderCount: number,
  value: Write
): void => {
  for (const step of schema.checkSteps) {
    cursor.byte += step.skip;
    step.check(from, limit, riderCount, value);
  }
  if (schema.checkTailSkip > 0) {
    needBytes(limit, schema.checkTailSkip);
    cursor.byte += schema.checkTailSkip;
  }
};

export const checkPlainRecord = (
  from: DataView,
  schema: {
    readonly checkTailSkip: number;
    readonly plainCheckSteps: readonly PlainCheckStep[];
  },
  limit: number,
  riderCount: number
): void => {
  for (const step of schema.plainCheckSteps) {
    cursor.byte += step.skip;
    step.check(from, limit, riderCount);
  }
  if (schema.checkTailSkip > 0) {
    needBytes(limit, schema.checkTailSkip);
    cursor.byte += schema.checkTailSkip;
  }
};

export const takeRecord = <Read, Write>(
  from: DataView,
  schema: Schema<Read, Write>,
  value: Write
): void => {
  for (const member of schema.members) {
    member.take(from, value);
  }
};

export const copyRecord = <Read, Write>(
  schema: Schema<Read, Write>,
  source: Read,
  target: Write
): void => {
  for (const member of schema.members) {
    member.copy(source, target);
  }
};

const sameCount = (from: DataView, live: number, what: string): void => {
  const count = takeCount(from);
  if (count !== live) {
    refuse(`This snapshot holds ${count} ${what} and the race has ${live}.`);
  }
};

const checkSameCount = (
  from: DataView,
  limit: number,
  live: number,
  what: string
): void => {
  const count = checkCount(from, limit);
  if (count !== live) {
    refuse(`This snapshot holds ${count} ${what} and the race has ${live}.`);
  }
};

export const floatAt = <Key extends string>(
  key: Key
): PlainMember<Readonly<Record<Key, number>>, Record<Key, number>, Key> => ({
  at: key,
  bytes: () => FLOAT_BYTES,
  check: (_from, limit) => {
    checkFloat(limit);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  fixedBytes: FLOAT_BYTES,
  floatOnly: true,
  put: (out, value) => {
    putFloat(out, value[key]);
  },
  take: (from, value) => {
    value[key] = takeFloat(from);
  },
});

export const flagAt = <Key extends string>(
  key: Key
): PlainMember<Readonly<Record<Key, boolean>>, Record<Key, boolean>, Key> => ({
  at: key,
  bytes: () => FLAG_BYTES,
  check: (from, limit) => {
    checkFlag(from, limit);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  fixedBytes: FLAG_BYTES,
  put: (out, value) => {
    putFlag(out, value[key]);
  },
  take: (from, value) => {
    value[key] = takeFlag(from);
  },
});

export const choiceAt = <Key extends string, Choice extends string>(
  key: Key,
  values: readonly [Choice, ...Choice[]]
): PlainMember<Readonly<Record<Key, Choice>>, Record<Key, Choice>, Key> => ({
  at: key,
  bytes: () => CHOICE_BYTES,
  check: (from, limit) => {
    checkChoice(from, values, limit);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  fixedBytes: CHOICE_BYTES,
  put: (out, value) => {
    putChoice(out, values, value[key]);
  },
  take: (from, value) => {
    value[key] = takeChoice(from, values);
  },
});

export const riderRefAt = <Key extends string>(
  key: Key
): PlainMember<
  Readonly<Record<Key, RiderId | null>>,
  Record<Key, RiderId | null>,
  Key
> => ({
  at: key,
  bytes: () => FLOAT_BYTES,
  check: (from, limit, riderCount) => {
    checkRiderRef(from, limit, riderCount);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  fixedBytes: FLOAT_BYTES,
  put: (out, value) => {
    putRiderRef(out, value[key]);
  },
  take: (from, value) => {
    value[key] = takeRiderRef(from);
  },
});

export const riderAt = <Key extends string>(
  key: Key
): PlainMember<Readonly<Record<Key, RiderId>>, Record<Key, RiderId>, Key> => ({
  at: key,
  bytes: () => FLOAT_BYTES,
  check: (from, limit, riderCount) => {
    checkRider(from, limit, riderCount);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  fixedBytes: FLOAT_BYTES,
  put: (out, value) => {
    putRiderRef(out, value[key]);
  },
  take: (from, value) => {
    const id = takeRiderRef(from);
    if (id === null) {
      refuse("A snapshot holds an event with no rider.");
      return;
    }
    value[key] = id;
  },
});

export const textAt = <Key extends string>(
  key: Key
): PlainMember<Readonly<Record<Key, string>>, Record<Key, string>, Key> => ({
  at: key,
  bytes: (value) => textBytes(value[key]),
  check: (from, limit) => {
    checkText(from, limit);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  put: (out, value) => {
    putText(out, value[key]);
  },
  take: (from, value) => {
    value[key] = takeText(from);
  },
});

export const textOrNoneAt = <Key extends string>(
  key: Key
): PlainMember<
  Readonly<Record<Key, string | null>>,
  Record<Key, string | null>,
  Key
> => ({
  at: key,
  bytes: (value) => textOrNoneBytes(value[key]),
  check: (from, limit) => {
    checkTextOrNone(from, limit);
  },
  copy: (source, target) => {
    target[key] = source[key];
  },
  put: (out, value) => {
    putTextOrNone(out, value[key]);
  },
  take: (from, value) => {
    value[key] = takeTextOrNone(from);
  },
});

export const floatsAt = <Key extends string>(
  key: Key
): PlainMember<
  Readonly<Record<Key, FloatRun>>,
  Record<Key, number[]>,
  Key
> => ({
  at: key,
  bytes: (value) => COUNT_BYTES + FLOAT_BYTES * value[key].length,
  check: (from, limit) => {
    const count = checkCount(from, limit);
    if (count > (limit - cursor.byte) / FLOAT_BYTES) {
      refuse(
        `This snapshot ends at ${limit} bytes and needs ${count} floats from ${cursor.byte}.`
      );
    }
    cursor.byte += count * FLOAT_BYTES;
  },
  copy: (source, target) => {
    const from = source[key];
    const into = target[key];
    const count = from.length;
    into.length = count;
    for (let index = 0; index < count; index += 1) {
      into[index] = from[index] ?? 0;
    }
  },
  put: (out, value) => {
    const list = value[key];
    const count = list.length;
    putCount(out, count);
    for (let index = 0; index < count; index += 1) {
      putFloat(out, list[index] ?? 0);
    }
  },
  take: (from, value) => {
    const count = takeCount(from);
    const list = value[key];
    list.length = count;
    for (let index = 0; index < count; index += 1) {
      list[index] = takeFloat(from);
    }
  },
});

export const samplesAt = <Key extends string>(
  key: Key
): Writer<Readonly<Record<Key, FloatRun>>, Key> => ({
  at: key,
  bytes: (value) => COUNT_BYTES + FLOAT_BYTES * value[key].length,
  put: (out, value) => {
    const block = value[key];
    const count = block.length;
    putCount(out, count);
    for (let index = 0; index < count; index += 1) {
      putFloat(out, block[index] ?? 0);
    }
  },
});

export const recordAt = <Key extends string, Read, Write>(
  key: Key,
  schema: Schema<Read, Write>
): Member<Readonly<Record<Key, Read>>, Readonly<Record<Key, Write>>, Key> => ({
  at: key,
  bytes: (value) => bytesOf(schema, value[key]),
  check: (from, limit, riderCount, value) => {
    checkRecord(from, schema, limit, riderCount, value[key]);
  },
  copy: (source, target) => {
    copyRecord(schema, source[key], target[key]);
  },
  fixedBytes: schema.fixedBytes,
  put: (out, value) => {
    putRecord(out, schema, value[key]);
  },
  take: (from, value) => {
    takeRecord(from, schema, value[key]);
  },
});

export const writtenRecordAt = <Key extends string, Read>(
  key: Key,
  schema: WrittenSchema<Read>
): Writer<Readonly<Record<Key, Read>>, Key> => ({
  at: key,
  bytes: (value) => bytesOf(schema, value[key]),
  fixedBytes: schema.fixedBytes,
  put: (out, value) => {
    putRecord(out, schema, value[key]);
  },
});

export const writtenRecordOrNoneAt = <Key extends string, Read>(
  key: Key,
  schema: WrittenSchema<Read>
): Writer<Readonly<Record<Key, Read | null>>, Key> => ({
  at: key,
  bytes: (value) => {
    const record = value[key];
    return FLAG_BYTES + (record === null ? 0 : bytesOf(schema, record));
  },
  put: (out, value) => {
    const record = value[key];
    putFlag(out, record !== null);
    if (record !== null) {
      putRecord(out, schema, record);
    }
  },
});

export const listAt = <Key extends string, Read, Write>(
  key: Key,
  schema: Schema<Read, Write>
): Member<
  Readonly<Record<Key, readonly Read[]>>,
  Readonly<Record<Key, readonly Write[]>>,
  Key
> => ({
  at: key,
  bytes: (value) => {
    const list = value[key];
    if (schema.fixedBytes !== null) {
      return COUNT_BYTES + list.length * schema.fixedBytes;
    }
    let total = COUNT_BYTES;
    for (const item of list) {
      total += bytesOf(schema, item);
    }
    return total;
  },
  check: (from, limit, riderCount, value) => {
    const list = value[key];
    checkSameCount(from, limit, list.length, key);
    if (schema.checkSteps.length === 0 && schema.fixedBytes !== null) {
      const bytes = list.length * schema.fixedBytes;
      needBytes(limit, bytes);
      cursor.byte += bytes;
      return;
    }
    for (const item of list) {
      checkRecord(from, schema, limit, riderCount, item);
    }
  },
  copy: (source, target) => {
    const from = source[key];
    const into = target[key];
    for (let index = 0; index < from.length; index += 1) {
      const item = from[index];
      const dest = into[index];
      if (item !== undefined && dest !== undefined) {
        copyRecord(schema, item, dest);
      }
    }
  },
  put: (out, value) => {
    const list = value[key];
    putCount(out, list.length);
    for (const item of list) {
      putRecord(out, schema, item);
    }
  },
  take: (from, value) => {
    const list = value[key];
    sameCount(from, list.length, key);
    for (const item of list) {
      takeRecord(from, schema, item);
    }
  },
});

export const writtenListAt = <Key extends string, Read>(
  key: Key,
  schema: WrittenSchema<Read>
): Writer<Readonly<Record<Key, readonly Read[]>>, Key> => ({
  at: key,
  bytes: (value) => {
    const list = value[key];
    if (schema.fixedBytes !== null) {
      return COUNT_BYTES + list.length * schema.fixedBytes;
    }
    let total = COUNT_BYTES;
    for (const item of list) {
      total += bytesOf(schema, item);
    }
    return total;
  },
  put: (out, value) => {
    const list = value[key];
    putCount(out, list.length);
    for (const item of list) {
      putRecord(out, schema, item);
    }
  },
});

export const filledListAt = <Key extends string, Read, Write>(
  key: Key,
  schema: PlainSchema<Read, Write>,
  blank: () => Write
): PlainMember<
  Readonly<Record<Key, readonly Read[]>>,
  Readonly<Record<Key, Write[]>>,
  Key
> => ({
  at: key,
  bytes: (value) => {
    const list = value[key];
    if (schema.fixedBytes !== null) {
      return COUNT_BYTES + list.length * schema.fixedBytes;
    }
    let total = COUNT_BYTES;
    for (const item of list) {
      total += bytesOf(schema, item);
    }
    return total;
  },
  check: (from, limit, riderCount) => {
    const count = checkCount(from, limit);
    if (schema.plainCheckSteps.length === 0 && schema.fixedBytes !== null) {
      const bytes = count * schema.fixedBytes;
      needBytes(limit, bytes);
      cursor.byte += bytes;
      return;
    }
    for (let index = 0; index < count; index += 1) {
      checkPlainRecord(from, schema, limit, riderCount);
    }
  },
  copy: (source, target) => {
    const from = source[key];
    const into = target[key];
    const count = from.length;
    for (let index = 0; index < count; index += 1) {
      const item = from[index];
      if (item !== undefined) {
        const live = into[index] ?? blank();
        copyRecord(schema, item, live);
        into[index] = live;
      }
    }
    into.length = count;
  },
  put: (out, value) => {
    const list = value[key];
    putCount(out, list.length);
    for (const item of list) {
      putRecord(out, schema, item);
    }
  },
  take: (from, value) => {
    const list = value[key];
    const count = takeCount(from);
    for (let index = 0; index < count; index += 1) {
      const live = list[index] ?? blank();
      takeRecord(from, schema, live);
      list[index] = live;
    }
    list.length = count;
  },
});
