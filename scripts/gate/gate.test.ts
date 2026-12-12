import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { isReleaseVersion, sumsText } from "../release-build.ts";
import { emptyState, type Entry, type State } from "../queue/store.ts";
import { checkSums, parentVersion, queueBusyIn } from "./gate.ts";

describe("the gate runner", () => {
  const landed: State["stacks"][number] = {
    sha: "a1",
    ids: [1],
    tips: ["a1"],
    pushed: 1,
    going: { run: 7, seen: 2, started: 2 },
    link: "https://forgejo.example/run/6",
  };
  const entry = (outcome?: Entry["outcome"]): Entry => ({
    id: 1,
    branch: "a",
    base: "base",
    vetted: "a1",
    caller: { pid: 101, start: "Fri Dec  4 09:00:00 2026" },
    joined: 1,
    ...(outcome === undefined ? {} : { outcome }),
  });

  it.each<[string, State, boolean]>([
    [
      "an idle queue whose state keeps the stack that landed last, with the run it saw going",
      {
        ...emptyState,
        entries: [entry({ kind: "landed", at: 3, tip: "a1", next: "a1", link: "x" })],
        stacks: [landed],
      },
      false,
    ],
    [
      "a queue with an entry waiting",
      { ...emptyState, entries: [entry()], stacks: [landed] },
      true,
    ],
    [
      "a queue a branch is joining",
      {
        ...emptyState,
        starting: [{ branch: "b", commit: "b1", caller: { pid: 102, start: "x" }, since: 1 }],
      },
      true,
    ],
    [
      "a stopped queue with nothing waiting, whose hung run may still hold a runner",
      { ...emptyState, stopped: { at: 1, sha: "a1", why: "a run hung" } },
      true,
    ],
  ])(
    "reads the landing queue as busy only while an entry waits, a branch joins or the queue is stopped, never for a stack it merely keeps: %s",
    (_, state, busy) => {
      expect(queueBusyIn(state)).toBe(busy);
    },
  );

  it.each(["0.8.0", "0.8.3", "1.0.0", "2.10.0"])(
    "builds the parent of %s as a plain release version below it, so no update channel arises",
    (version) => {
      const parent = parentVersion(version);
      expect(isReleaseVersion(parent)).toBe(true);
      const [a, b] = [parent, version].map((v) => v.split(".").map(Number));
      const below = a?.findIndex((n, i) => n !== b?.[i]) ?? -1;
      expect(below).toBeGreaterThanOrEqual(0);
      expect(a?.[below]).toBeLessThan(b?.[below] ?? 0);
    },
  );

  it("names each downloaded file its sums don't match, each package they don't list, and empty sums", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gate-sums-"));
    try {
      // Written as the release build writes them (`sumsText`).
      const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
      fs.writeFileSync(path.join(folder, "a.exe"), "built");
      fs.writeFileSync(path.join(folder, "b.dmg"), "changed after the build");
      fs.writeFileSync(
        path.join(folder, "SHA256SUMS"),
        sumsText(["a.exe", "b.dmg", "c.AppImage"].map((name) => ({ name, sha256: hash("built") }))),
      );
      expect(checkSums(folder, "SHA256SUMS", ["a.exe", "d.tar.gz"])).toEqual([
        "b.dmg",
        "c.AppImage",
        "d.tar.gz",
      ]);
      fs.writeFileSync(path.join(folder, "SHA256SUMS-gate"), "");
      expect(checkSums(folder, "SHA256SUMS-gate")).toEqual(["SHA256SUMS-gate"]);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
