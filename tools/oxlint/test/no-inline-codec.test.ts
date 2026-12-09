import { noInlineCodecRule } from "../rushline/rules/no-inline-codec.ts";
import { runRule } from "./cases.ts";

runRule("rushline/no-inline-codec", noInlineCodecRule, {
  invalid: [
    {
      code: "export const encode = (s: string) => new TextEncoder().encode(s);",
      errors: [{ data: { name: "TextEncoder" }, messageId: "inline" }],
    },
    {
      code: "export const decode = (b: Uint8Array) => new TextDecoder().decode(b);",
      errors: [{ data: { name: "TextDecoder" }, messageId: "inline" }],
    },
    {
      code: 'export const money = (n: number) => new Intl.NumberFormat("en-US").format(n);',
      errors: [{ data: { name: "Intl.NumberFormat" }, messageId: "inline" }],
    },
    {
      code: "export function parts(s: string) { return new Intl.Segmenter().segment(s); }",
      errors: [{ data: { name: "Intl.Segmenter" }, messageId: "inline" }],
    },
  ],
  valid: [
    {
      code: "const encoder = new TextEncoder();\nexport const encode = (s: string) => encoder.encode(s);",
    },
    {
      code: "const decoder = new TextDecoder();\nexport const decode = (b: Uint8Array) => decoder.decode(b);",
    },
    {
      code: 'const formatter = new Intl.NumberFormat("en-US");\nexport const money = (n: number) => formatter.format(n);',
    },
  ],
});
