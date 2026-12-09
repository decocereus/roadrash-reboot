import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { enclosingFunction } from "../functions.ts";
import { memberName } from "../property-name.ts";

const codecs = new Set(["TextDecoder", "TextEncoder"]);

const codecName = (
  callee: ESTree.Node,
  raw: (node: ESTree.Node) => string
): string | null => {
  if (callee.type === "Identifier" && codecs.has(callee.name)) {
    return callee.name;
  }
  if (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Intl"
  ) {
    const part = memberName(callee, raw);
    return part === null ? null : `Intl.${part}`;
  }
  return null;
};

export const noInlineCodecRule = defineRule({
  create(context) {
    const raw = (node: ESTree.Node) => context.sourceCode.getText(node);
    return {
      NewExpression(node) {
        const name = codecName(node.callee, raw);
        if (name !== null && enclosingFunction(node) !== null) {
          context.report({ data: { name }, messageId: "inline", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Hoist TextEncoder, TextDecoder and Intl.* instances to module scope instead of constructing them inside functions.",
    },
    messages: {
      inline:
        "Hoist `new {{name}}()` to module scope so it is built once instead of on every call.",
    },
    type: "problem",
  },
});
