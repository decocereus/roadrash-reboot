import { requireLittleEndianRule } from "../rushline/rules/require-little-endian.ts";
import { runRule } from "./cases.ts";

runRule("rushline/require-little-endian", requireLittleEndianRule, {
  invalid: [
    {
      code: "const read = (view: DataView) => view.getUint32(0);",
      errors: [{ data: { name: "getUint32" }, messageId: "littleEndian" }],
    },
    {
      code: "const write = (view: DataView, value: number) => view.setUint32(0, value);",
      errors: [{ data: { name: "setUint32" }, messageId: "littleEndian" }],
    },
    {
      code: "const read = (view: DataView) => view.getFloat64(0, false);",
      errors: [{ data: { name: "getFloat64" }, messageId: "littleEndian" }],
    },
    {
      code: "const write = (view: DataView, value: number) => view.setInt16(2, value, false);",
      errors: [{ data: { name: "setInt16" }, messageId: "littleEndian" }],
    },
  ],
  valid: [
    { code: "const read = (view: DataView) => view.getUint32(0, true);" },
    {
      code: "const write = (view: DataView, value: number) => view.setUint32(0, value, true);",
    },
    { code: "const readByte = (view: DataView) => view.getUint8(0);" },
    {
      code: "const writeByte = (view: DataView, value: number) => view.setInt8(0, value);",
    },
  ],
});
