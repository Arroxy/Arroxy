import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";
import { runIn, STOPPED } from "./heavy.ts";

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

test.skipIf(process.platform === "win32")(
  "a short job past its time is stopped with the process it started, by an exit code of the line's own",
  async () => {
    const said = join(linked, "..", "child");
    const slot = { ticket: "1-1-1", release: () => {}, pass: () => "" };
    // Away from this run's output, which a child left over would keep open.
    const program = 'sleep 100 >/dev/null 2>&1 & echo $! > "$0"; wait';
    expect(await runIn(slot, "sh", ["-c", program, said], "lint", 2_000)).toBe(STOPPED);
    const child = fs.readFileSync(said, "utf8").trim();
    expect(child).toMatch(/^\d+$/);
    // Gone, or ended and still listed (`Z`): the first process of a CI job's container clears
    // none away, and an ended one still answers a signal.
    const left = spawnSync("ps", ["-o", "stat=", "-p", child], { encoding: "utf8" });
    expect(left.stdout.trim()).toMatch(/^(?:Z.*)?$/);
  },
);
