// The capture script (capture.ts) runs under plain Node, as the real-site
// launcher runs it, so nothing it imports may need Vitest.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("the capture script runs under plain Node: named no capture, it prints its usage and exits 2", () => {
  const script = fileURLToPath(new URL("capture.ts", import.meta.url));
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(r.stderr).toContain("usage: capture.ts <out dir>");
  expect(r.status).toBe(2);
});
