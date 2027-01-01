// What a write's answer says the core refused or left, which the window tells.
import { expect, it } from "vitest";
import type { WriteReport } from "../src/store.ts";
import { signInStaysToast } from "../src/view/refused.ts";

it("each account a Remove or a Reset Arroxy couldn't sign out is said by its name, and nothing where all were", () => {
  const stays = (name: string) => ({ code: "sign_in_stays", params: { name }, message: name });
  const report = (notices: ReadonlyArray<object>) =>
    ({ results: [{ outcome: "changed", skipped: [], notices }] }) as unknown as WriteReport;
  expect(signInStaysToast(report([stays("Work"), stays("Home")]))).toMatchObject({
    heading: { kind: "notice", ...stays("Work") },
    lines: [{ kind: "notice", ...stays("Home") }],
  });
  expect(signInStaysToast(report([]))).toBeUndefined();
});
