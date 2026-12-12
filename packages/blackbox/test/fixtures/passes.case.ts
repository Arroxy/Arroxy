// A file whose tests and hooks all pass, with a daemon it started and stopped.

import { expect, it } from "@effect/vitest";
import { startDaemon, tempFolder } from "../daemon.ts";

it("passes", async () => {
  const daemon = startDaemon(tempFolder("data"));
  await daemon.next("ready");
  expect(daemon.process.pid).toBeGreaterThan(0);
});
