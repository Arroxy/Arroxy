// A file whose tests pass and whose own `afterAll` never ends, as one waiting
// on a daemon that ignores its stop does; it writes the daemon's PID where
// ARROXY_PID_FILE says.

import * as fs from "node:fs";
import { afterAll, expect, it } from "@effect/vitest";
import { startDaemon, tempFolder } from "../daemon.ts";

afterAll(() => new Promise<void>(() => {}), 2000);

it("passes, and its file's afterAll hangs", async () => {
  const daemon = startDaemon(tempFolder("data"));
  await daemon.next("ready");
  fs.writeFileSync(process.env["ARROXY_PID_FILE"]!, String(daemon.process.pid));
  expect(daemon.process.pid).toBeGreaterThan(0);
});
