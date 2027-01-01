import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";

const scripts = fileURLToPath(new URL(".", import.meta.url));
// A folder linked to scripts/, as /tmp is to /private/tmp on a Mac.
const linked = join(fs.mkdtempSync(join(os.tmpdir(), "heavy-run-")), "scripts");
fs.symlinkSync(scripts, linked, "junction");
afterAll(() => {
  // The link first, so removing its folder can never reach the checkout's scripts/.
  fs.unlinkSync(linked);
  fs.rmSync(join(linked, ".."), { recursive: true, force: true });
});

test.each([
  ["its own path", scripts],
  ["a path through a symlink", linked],
])(
  "heavy.ts run, started by %s, runs the program it is given and exits with that program's code",
  (_, folder) => {
    const r = spawnSync(
      process.execPath,
      [join(folder, "heavy.ts"), "run", "--", process.execPath, "-e", "process.exit(3)"],
      { encoding: "utf8", env: { ...process.env, CI: "true" } },
    );
    expect(r.status).toBe(3);
  },
);
