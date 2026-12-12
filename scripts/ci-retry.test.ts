// scripts/ci-retry.sh, as a CI script that sets `-euo pipefail` uses it, against
// a stand-in for a download that fails with a message the test picks.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";

const helper = path.join(import.meta.dirname, "ci-retry.sh");

// Runs `retry_net "the Flatpak runtime pull"` on a command that fails its
// first `fails` runs with `message`, and how many times it ran.
const run = (fails: number, message: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-ci-retry-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const count = path.join(dir, "count");
  const script = [
    "set -euo pipefail",
    `. "${helper}"`,
    'download() { n=$(cat "$COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" >"$COUNT";',
    '  if [ "$n" -le "$FAILS" ]; then echo "$MESSAGE" >&2; return 22; fi; echo pulled; }',
    'retry_net "the Flatpak runtime pull" download',
    "echo after",
  ].join("\n");
  const done = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      COUNT: count,
      FAILS: String(fails),
      MESSAGE: message,
      RETRY_WAITS: "0 0 0",
    },
  });
  const lines = done.stdout.split("\n").filter((l) => l !== "");
  return {
    status: done.status,
    lines,
    ran: Number(fs.existsSync(count) ? fs.readFileSync(count, "utf8") : 0),
  };
};

it.runIf(process.platform !== "win32")(
  "a download that fails twice with the mirror's HTTP 502 is tried again and the script goes on once it passes",
  () => {
    const r = run(2, "error: Server returned HTTP 502");
    expect(r.status).toBe(0);
    expect(r.ran).toBe(3);
    expect(r.lines).toContain("pulled");
    expect(r.lines.at(-1)).toBe("after");
    expect(r.lines.some((l) => l.startsWith("infra:"))).toBe(false);
  },
);

it.runIf(process.platform !== "win32")(
  "a download that fails for a reason other than the network is not tried again, and keeps its status and its output",
  () => {
    const r = run(9, "error: No such ref 'runtime/org.freedesktop.Platform'");
    expect(r.status).toBe(22);
    expect(r.ran).toBe(1);
    expect(r.lines.some((l) => l.startsWith("infra:"))).toBe(false);
  },
);

it.runIf(process.platform !== "win32")(
  "a network failure that lasts fails after 4 tries, and its last line says infra and names the failure",
  () => {
    const r = run(99, "error: Server returned HTTP 502");
    expect(r.status).toBe(22);
    expect(r.ran).toBe(4);
    expect(r.lines.at(-1)).toBe(
      "infra: the Flatpak runtime pull failed after 4 tries: error: Server returned HTTP 502",
    );
  },
);
