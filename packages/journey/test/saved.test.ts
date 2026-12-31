// A saved database staged for the app, and the check that its core serves
// all it held (saved.ts).  The app itself starts on one in
// journey.package.test.ts.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { readSaved, savedFolder } from "../../../scripts/saved-databases.ts";
import { missing, stageSaved } from "../src/saved.ts";

const database = path.join(savedFolder, "1.0.0.db");
// What 1.0.0's user still finds: its note's list with the route the database
// holds, without Go easy on sites, which is gone.
const still = {
  ...readSaved("1.0.0").inventory,
  settings: { route: { _tag: "proxy", url: "http://127.0.0.1:57709" } },
};
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-staged-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

it("a saved database becomes the data folder's own, beside the command the Windows installer put there, and never replaces a folder that holds anything else", () => {
  const data = path.join(temp(), "Arroxy");
  const command = path.join(data, "shell", "bin", "arroxy.exe");
  fs.mkdirSync(path.dirname(command), { recursive: true });
  fs.writeFileSync(command, "the command");
  expect(stageSaved(database, data)).toEqual(still);
  expect(fs.readFileSync(path.join(data, "arroxy.db"))).toEqual(fs.readFileSync(database));
  expect(fs.readFileSync(command, "utf8")).toBe("the command");
  expect(() => stageSaved(database, data)).toThrow(/already holds arroxy\.db/);
  const users = path.join(temp(), "Arroxy");
  fs.mkdirSync(path.join(users, "tools"), { recursive: true });
  expect(() => stageSaved(database, users)).toThrow(/already holds tools/);
  expect(fs.readdirSync(users)).toEqual(["tools"]);
  expect(stageSaved(database, path.join(temp(), "Arroxy"))).toEqual(still);
});

it("a user of that release who came from old Arroxy has the answer the release itself stored, its What's new dismissed, and old Arroxy's folder where it is staged", () => {
  const dir = temp();
  for (const x of ["db", "json"])
    fs.copyFileSync(path.join(savedFolder, `1.0.0.${x}`), path.join(dir, `1.0.0.${x}`));
  const answers = path.join(savedFolder, "..", "answered-1.0.0.json");
  fs.copyFileSync(answers, path.join(dir, "answered-1.0.0.json"));
  const data = path.join(dir, "Arroxy");
  stageSaved(path.join(dir, "1.0.0.db"), data, { with: "startFresh", folder: "/there/arroxy" });
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  onTestFinished(() => db.close());
  const row = db.prepare("SELECT told_version, upgrade FROM host_heartbeat").get();
  const stored = JSON.parse(fs.readFileSync(answers, "utf8")).startFresh.upgrade as string;
  expect(row?.["told_version"]).toBe("1.0.0");
  expect(JSON.parse(String(row?.["upgrade"]))).toEqual({
    ...JSON.parse(stored),
    place: "/there/arroxy",
  });
});

it("a note that lists nothing of a kind is refused, since it would check nothing", () => {
  const dir = temp();
  const { inventory } = readSaved("1.0.0");
  fs.copyFileSync(database, path.join(dir, "1.0.0.db"));
  fs.writeFileSync(
    path.join(dir, "1.0.0.json"),
    JSON.stringify({ inventory: { ...inventory, profiles: [] } }),
  );
  const data = path.join(dir, "Arroxy");
  expect(() => stageSaved(path.join(dir, "1.0.0.db"), data)).toThrow(/lists no profiles/);
  expect(fs.existsSync(data)).toBe(false);
});

// The core's records of what 1.0.0's note lists, hand-written, shaped as `find` answers.
const held = still;
const kept = {
  task: held.tasks.map((t) => ({
    ref: { id: t.id },
    state: { _tag: t.state, ...(t.wait === null ? {} : { wait: { ...t.wait, since: "now" } }) },
    input: { url: t.link },
  })),
  result: held.results.map((message) => ({ message })),
  profile: [
    { ref: { key: "builtin.everything" }, builtIn: true, message: "Everything", layer: {} },
    ...held.profiles.map((p) => ({ ref: { key: p.key }, message: p.name, layer: p.layer })),
  ],
  setting: Object.entries(held.settings).map(([key, value]) => ({
    ref: { key },
    userSet: true,
    spec: { value },
  })),
};

it("a core that serves all of it, its records and their fields in any order, misses nothing", () => {
  const turned = (x: object) => Object.fromEntries(Object.entries(x).toReversed());
  const profile = kept.profile.map((p) => ({
    ...p,
    layer: Object.fromEntries(Object.entries(p.layer).map(([k, v]) => [k, turned(v as object)])),
  }));
  expect(missing(held, { ...kept, task: kept.task.toReversed(), profile })).toEqual([]);
});

it.each([
  ["a download", { task: kept.task.slice(1) }, ["tasks"]],
  ["a pause", { task: kept.task.map((t) => ({ ...t, state: { _tag: t.state._tag } })) }, ["tasks"]],
  ["a finished download's result", { result: kept.result.slice(1) }, ["results"]],
  [
    "a profile's choices",
    { profile: kept.profile.map((p) => ({ ...p, layer: {} })) },
    ["profiles"],
  ],
  [
    "a setting's value",
    { setting: kept.setting.map((x) => ({ ...x, spec: { value: "off" } })) },
    ["settings"],
  ],
  ["a setting", { setting: [] }, ["settings"]],
])("a core that lost %s is named as missing it", (_, lost, kinds) => {
  expect(missing(held, { ...kept, ...lost })).toEqual(kinds);
});

it("a setting the upgrade set itself is named too", () => {
  const theme = { ref: { key: "theme" }, userSet: true, spec: { value: "dark" } };
  expect(missing(held, { ...kept, setting: [...kept.setting, theme] })).toEqual(["settings"]);
});
