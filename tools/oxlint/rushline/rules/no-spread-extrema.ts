import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { memberName } from "../property-name.ts";

export const noSpreadExtremaRule = defineRule({
  create(context) {
    const raw = (node: ESTree.Node) => context.sourceCode.getText(node);
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type !== "MemberExpression" ||
          callee.object.type !== "Identifier" ||
          callee.object.name !== "Math"
        ) {
          return;
        }
        const method = memberName(callee, raw);
        if (method !== "max" && method !== "min") {
          return;
        }
        if (node.arguments.some((arg) => arg.type === "SpreadElement")) {
          context.report({ data: { method }, messageId: "spread", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow Math.max(...xs) and Math.min(...xs), which allocate and overflow the call stack on large inputs.",
    },
    messages: {
      spread:
        "Math.{{method}}(...xs) allocates and overflows the JS call stack on large arrays. Scan the values with a loop instead.",
    },
    type: "problem",
  },
});
