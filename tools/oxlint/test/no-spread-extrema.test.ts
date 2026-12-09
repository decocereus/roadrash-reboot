import { noSpreadExtremaRule } from "../rushline/rules/no-spread-extrema.ts";
import { runRule } from "./cases.ts";

runRule("rushline/no-spread-extrema", noSpreadExtremaRule, {
  invalid: [
    {
      code: "const peak = (xs: readonly number[]) => Math.max(...xs);",
      errors: [{ data: { method: "max" }, messageId: "spread" }],
    },
    {
      code: "const trough = (xs: readonly number[]) => Math.min(0, ...xs);",
      errors: [{ data: { method: "min" }, messageId: "spread" }],
    },
  ],
  valid: [
    { code: "const higher = (a: number, b: number) => Math.max(a, b);" },
    {
      code: "const lower = (a: number, b: number, c: number) => Math.min(a, b, c);",
    },
    {
      code: "const peak = (xs: readonly number[]) => xs.reduce((best, x) => Math.max(best, x), Number.NEGATIVE_INFINITY);",
    },
  ],
});
