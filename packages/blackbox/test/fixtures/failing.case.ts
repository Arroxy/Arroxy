// A test that starts a daemon and fails before it stops it, as any failed
// journey does; it writes the daemon's PID where ARROXY_PID_FILE says.

import * as fs from "node:fs";
import { expect, it } from "@effect/vitest";
import { startDaemon, tempFolder } from "../daemon.ts";

it("fails with its daemon running", async () => {
  const daemon = startDaemon(tempFolder("data"));
  await daemon.next("ready");
  fs.writeFileSync(process.env["ARROXY_PID_FILE"]!, String(daemon.process.pid));
  expect("the journey").toBe("failed here");
});
