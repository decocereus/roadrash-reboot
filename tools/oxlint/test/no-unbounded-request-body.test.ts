import { noUnboundedRequestBodyRule } from "../rushline/rules/no-unbounded-request-body.ts";
import { runRule } from "./cases.ts";

runRule("rushline/no-unbounded-request-body", noUnboundedRequestBodyRule, {
  invalid: [
    {
      code: "export const read = (request: Request) => request.text();",
      errors: [{ data: { method: "text" }, messageId: "unbounded" }],
    },
    {
      code: "export const read = (req: Request) => req.json();",
      errors: [{ data: { method: "json" }, messageId: "unbounded" }],
    },
    {
      code: "export const read = (ctx: { request: Request }) => ctx.request.arrayBuffer();",
      errors: [{ data: { method: "arrayBuffer" }, messageId: "unbounded" }],
    },
    {
      code: "export const read = (request: Request) => request.bytes();",
      errors: [{ data: { method: "bytes" }, messageId: "unbounded" }],
    },
  ],
  valid: [
    {
      code: "export const read = (request: Request) => request.body?.getReader();",
    },
    {
      code: "export const read = (response: Response) => response.text();",
    },
  ],
});
