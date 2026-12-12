// A file whose `beforeAll` fails after it started a daemon, as one whose
// daemon goes before it is ready does: no test runs.

import { beforeAll, expect, it } from "@effect/vitest";
import { startDaemon, tempFolder } from "../daemon.ts";

beforeAll(async () => {
  const daemon = startDaemon(tempFolder("data"));
  await daemon.next("ready");
  throw new Error("the daemon went before the file could use it");
});

it("never runs", () => {
  expect("a daemon that started").toBe("never");
});
