import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { memberName } from "../property-name.ts";

export const noUnguardedKillRule = defineRule({
  create(context) {
    const raw = (node: ESTree.Node) => context.sourceCode.getText(node);
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          callee.object.name === "process" &&
          memberName(callee, raw) === "kill"
        ) {
          context.report({ messageId: "unguarded", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Route process signals through @racer/devtools/process so pid 0 and -1 are refused.",
    },
    messages: {
      unguarded:
        "Do not call process.kill directly; an invalid pid (0 or -1) signals the whole process group or every process. Use alive, killNow or signal from @racer/devtools/process.",
    },
    type: "problem",
  },
});
