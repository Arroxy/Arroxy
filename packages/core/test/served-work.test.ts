// How much work the served contract takes to build for the first time.  A
// file of its own, since each part of it is worked out once in a process.

import { Session } from "node:inspector/promises";
import { expect, it } from "@effect/vitest";
import { served } from "@arroxy/contract/served";

// Bug: a check on a notice, which holds actions and so every call, was gone
// through 20 million times as the contract was built.  The first command of a
// CLI stopped the core for that long, 10 s on a busy Windows machine, and a
// window took it for dead.  Counted in calls of functions, which no machine's
// speed changes: 59 million then, 2.4 million since.
it("the whole contract is built for the first time in fewer than 10 million function calls", async () => {
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  served();
  const { result } = await session.post("Profiler.takePreciseCoverage");
  session.disconnect();
  const calls = result
    .flatMap((file) => file.functions)
    .reduce((sum, f) => sum + (f.ranges[0]?.count ?? 0), 0);
  // A build after the first takes half a million: this was the first.
  expect(calls).toBeGreaterThan(1_000_000);
  expect(calls).toBeLessThan(10_000_000);
});
