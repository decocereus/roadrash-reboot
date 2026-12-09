import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { memberName } from "../property-name.ts";

const unboundedReads = new Set(["arrayBuffer", "bytes", "json", "text"]);
const requestNames = new Set(["req", "request"]);

const isRequestTarget = (
  node: ESTree.Node,
  raw: (node: ESTree.Node) => string
): boolean => {
  if (node.type === "Identifier") {
    return requestNames.has(node.name);
  }
  return (
    node.type === "MemberExpression" &&
    requestNames.has(memberName(node, raw) ?? "")
  );
};

export const noUnboundedRequestBodyRule = defineRule({
  create(context) {
    const raw = (node: ESTree.Node) => context.sourceCode.getText(node);
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== "MemberExpression") {
          return;
        }
        const method = memberName(callee, raw);
        if (
          method !== null &&
          unboundedReads.has(method) &&
          isRequestTarget(callee.object, raw)
        ) {
          context.report({ data: { method }, messageId: "unbounded", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow reading an HTTP request body with .text(), .json(), .arrayBuffer() or .bytes() without a byte-capped stream reader.",
    },
    messages: {
      unbounded:
        "Calling .{{method}}() buffers the entire request body in memory without a byte cap. Stream from request.body.getReader() with a byte limit instead.",
    },
    type: "problem",
  },
});
