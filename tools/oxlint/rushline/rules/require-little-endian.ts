import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { memberName } from "../property-name.ts";

const getterEndianIndex = new Set([
  "getBigInt64",
  "getBigUint64",
  "getFloat32",
  "getFloat64",
  "getInt16",
  "getInt32",
  "getUint16",
  "getUint32",
]);

const setterEndianIndex = new Set([
  "setBigInt64",
  "setBigUint64",
  "setFloat32",
  "setFloat64",
  "setInt16",
  "setInt32",
  "setUint16",
  "setUint32",
]);

const isTrueLiteral = (node: ESTree.Node | undefined): boolean =>
  node?.type === "Literal" && node.value === true;

export const requireLittleEndianRule = defineRule({
  create(context) {
    const raw = (node: ESTree.Node) => context.sourceCode.getText(node);
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== "MemberExpression") {
          return;
        }
        const name = memberName(callee, raw);
        if (name === null) {
          return;
        }
        let endianAt = -1;
        if (getterEndianIndex.has(name)) {
          endianAt = 1;
        } else if (setterEndianIndex.has(name)) {
          endianAt = 2;
        }
        if (endianAt < 0) {
          return;
        }
        if (!isTrueLiteral(node.arguments[endianAt])) {
          context.report({ data: { name }, messageId: "littleEndian", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Require explicit little-endian (true) on every multi-byte DataView read or write.",
    },
    messages: {
      littleEndian:
        "{{name}} defaults to big-endian unless passed `true`. Pass `true` explicitly so every binary format stays little-endian.",
    },
    type: "problem",
  },
});
