import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import {
  buildRenderer,
  closeWarning,
  KEPT,
  rendererBuilt,
  scenarioCores,
  scenarioStart,
} from "../src/app.ts";

it("nine scenarios run at once, and opening a tenth says which it closes first", () => {
  expect(KEPT).toBe(9);
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: `s${String(i)}`, opened: 100 - i }));
  expect(closeWarning(nine.slice(0, 8), "new")).toBeUndefined();
  // One that runs opens as it is, and a reset builds it anew, so it makes room.
  expect(closeWarning(nine, "s3")).toBeUndefined();
  expect(closeWarning([...nine, { name: "s9", opened: 50 }], "s3")).toBeUndefined();
  expect(closeWarning(nine, "s3", true)).toBeUndefined();
  expect(closeWarning([...nine, { name: "s9", opened: 50 }], "s3", true)).toBe(
    "9 scenarios run at once. Opening s3 closes s9, opened longest ago.",
  );
  expect(closeWarning(nine, "new")).toBe(
    "9 scenarios run at once. Opening new closes s8, opened longest ago.",
  );
});

// A checkout's folders as the window's build reads them: the renderer's own
// source and the sources of the workspace packages it depends on, one of
// which depends on another.
const checkout = () => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "arroxy-window-"));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (file: string, text = "", at = 1_000) => {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    fs.utimesSync(full, at, at);
    return full;
  };
  const pack = (name: string, deps: ReadonlyArray<string>) =>
    put(
      `packages/${name}/package.json`,
      JSON.stringify({
        dependencies: Object.fromEntries(deps.map((d) => [`@arroxy/${d}`, "workspace:*"])),
        devDependencies: { "@arroxy/core": "workspace:*" },
      }),
    );
  pack("renderer", ["client"]);
  pack("client", ["contract"]);
  pack("contract", []);
  pack("core", []);
  for (const f of [
    "renderer/index.html",
    "renderer/src/App.tsx",
    "client/src/session.ts",
    "contract/src/records.ts",
    "core/src/tasks.ts",
    "renderer/test/pane.test.ts",
  ])
    put(`packages/${f}`);
  return { root, put };
};

// The clock the builds are on, in seconds: set by the test, never the computer's.
const clocked = (start: number) => {
  let now = start;
  return { clock: () => now, set: (t: number) => void (now = t) };
};
const window = (text: string) => (out: string) => {
  fs.writeFileSync(path.join(out, "index.html"), text);
  return Promise.resolve();
};

it("a checkout's window is built from its code only when a build of it, made after its newest source, is on disk: none, an old build nothing says the date of, and one older than a change in the renderer or in a package it builds from are not", async () => {
  const { root, put } = checkout();
  const time = clocked(10_000);
  expect(rendererBuilt(root)).toBe(false);

  // A build left by an earlier version of the code: it has a page and no record of when it was made.
  put("packages/renderer/dist/index.html", "an old window", 500);
  expect(rendererBuilt(root)).toBe(false);

  // A build now, which says it was made after every source.
  await buildRenderer(root, window("this window"), time.clock);
  expect(fs.readFileSync(path.join(root, "packages/renderer/dist/index.html"), "utf8")).toBe(
    "this window",
  );
  expect(rendererBuilt(root)).toBe(true);

  // Changes in what no build reads are no reason for another.
  put("packages/core/src/tasks.ts", "a change", 20_000);
  put("packages/renderer/test/pane.test.ts", "a change", 20_000);
  expect(rendererBuilt(root)).toBe(true);

  // A change in the renderer, or in a package it builds from, directly or
  // through another, is.
  for (const file of [
    "renderer/src/App.tsx",
    "renderer/index.html",
    "client/src/session.ts",
    "contract/src/records.ts",
  ]) {
    time.set(time.clock() + 100_000);
    await buildRenderer(root, window("fresh"), time.clock);
    expect(rendererBuilt(root), file).toBe(true);
    put(`packages/${file}`, "a change", time.clock() + 1);
    expect(rendererBuilt(root), file).toBe(false);
  }
});

it.each<[string, boolean, boolean | undefined, string]>([
  ["a core that runs is kept", false, true, "keep"],
  ["no core starts one", false, false, "start"],
  ["a reset starts one whatever the lock says", true, undefined, "start"],
  [
    "a lock that can't be read stops the open, as a core may hold it",
    false,
    undefined,
    "unreadable",
  ],
])("opening a scenario: %s", (_n, reset, held, expected) => {
  expect(scenarioStart(reset, held)).toBe(expected);
});

it("a scenario whose lock reads held counts as one whose core runs; one with no lock, or whose lock can't be read, does not", () => {
  const folder = fs.mkdtempSync(path.join(tmpdir(), "arroxy-scenarios-"));
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
  // A folder where the lock file should be: opening it fails, and not as a busy lock.
  fs.mkdirSync(path.join(folder, "unreadable", "data", "lock.db"), { recursive: true });
  fs.mkdirSync(path.join(folder, "idle", "data"), { recursive: true });
  fs.mkdirSync(path.join(folder, "running", "data"), { recursive: true });
  const holder = new DatabaseSync(path.join(folder, "running", "data", "lock.db"));
  onTestFinished(() => holder.close());
  holder.exec("BEGIN EXCLUSIVE");
  expect(scenarioCores(folder).map((r) => r.name)).toEqual(["running"]);
});
