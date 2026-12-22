import { noUnguardedKillRule } from "../rushline/rules/no-unguarded-kill.ts";
import { runRule } from "./cases.ts";

runRule("rushline/no-unguarded-kill", noUnguardedKillRule, {
  invalid: [
    {
      code: "export const stop = (pid: number) => process.kill(pid, 'SIGKILL');",
      errors: [{ messageId: "unguarded" }],
    },
    {
      code: "export const check = (pid: number) => process.kill(pid, 0);",
      errors: [{ messageId: "unguarded" }],
    },
  ],
  valid: [
    { code: "export const stop = (pid: number) => killNow(pid);" },
    { code: "export const exit = () => process.exit(0);" },
  ],
});
