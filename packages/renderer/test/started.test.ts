// What a Download's write started, from the core's write report (contract
// `WriteReport`). Reports hand-written, modeled on the core's answer to an
// add's accept (core, tasks.ts, the add's patch): one that covers no task is
// refused, with its skip, and one that covers a task changes `accept`.
import { expect, it } from "vitest";
import { startedAny } from "../src/view/started.ts";

const result = (outcome: string, changed: ReadonlyArray<ReadonlyArray<string>>, skipped = []) => ({
  outcome,
  revision: "2",
  changed,
  skipped,
  notices: [],
});
const report = (...results: ReadonlyArray<object>) =>
  ({ dryRun: false, results, notices: [] }) as never;
const skip = (code: string) => ({ code, message: "", of: { _tag: "add", key: "a" } });

it("a Download the core refused for covering no task started nothing, even beside the switch it went with, while one it took started", () => {
  // First 50 on a list whose look-up failed, and a link already in Downloads.
  expect(startedAny(report(result("refused", [], [skip("no_question")] as never)))).toBe(false);
  expect(startedAny(report(result("refused", [], [skip("in_downloads")] as never)))).toBe(false);
  // A link naming both, switched to its video, whose Download the core then refused.
  expect(
    startedAny(
      report(
        result("changed", [["choices", "itemOrList"]]),
        result("refused", [], [skip("in_downloads")] as never),
      ),
    ),
  ).toBe(false);
  // A call that failed.
  expect(startedAny(undefined)).toBe(false);
  // Taken, if only in part: one link of a paste started, the other already in Downloads.
  expect(startedAny(report(result("changed", [["accept"]])))).toBe(true);
  expect(startedAny(report(result("changed", [["accept"]], [skip("in_downloads")] as never)))).toBe(
    true,
  );
});
