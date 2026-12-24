// The journey's bundle, run as a machine under test runs it but on this
// Node, attached to a test core with the fixture site: what its report and
// exit code say of a download that works, an update the core offers, one
// that fails, one that waits on a person, no core, no app, an app that ends
// at once, and arguments it doesn't take.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { connect, stop } from "@arroxy/client/node/connect";
import { APP_VERSION } from "@arroxy/contract/handshake";
import * as fixture from "@arroxy/fixture-site/site";
import { lockHeld } from "@arroxy/os/lock";
import { savedFolder } from "../../../scripts/saved-databases.ts";
import { environmentForOwnHome } from "../../os/test/ownHome.ts";
import { writeTools } from "../../../scripts/tools/shipped.ts";
import { startDaemon, tempFolder } from "../../blackbox/test/daemon.ts";
import { fingerprint } from "../src/oldFolder.ts";
import { buildJourney } from "../build.ts";
import { DRM_LINK, journey as journeyOf } from "../src/journey.ts";
import { runJourney } from "./run.ts";

type Obj = { readonly [k: string]: any };

const one = fixture.item("one");
// Only a signed-in request sees it; the test core has no sign-in.
const gated = { ...fixture.item("gated"), signIn: true as const };
let site: fixture.Site;
let bundle: string;
// Port 1 of the loopback, where nothing listens: a route through it fails at once.
const REFUSED = "http://127.0.0.1:1";
// The tools list a package other than a release's carries: no tools, the refused sites.
let tools: string;

// Built as a version no core runs, so the version the report gives can only
// be the core's own: attached, the journey never compares the two.
beforeAll(async () => {
  bundle = await buildJourney(tempFolder("journey"), "0.0.1-journey");
  site = await fixture.start([one, gated]);
  tools = tempFolder("tools");
  writeTools(tools);
});
afterAll(async () => {
  await site.close();
});

// Sets the route of the core of `data` through the proxy at `url`.
const routeThrough = (data: string, url: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "test"), (s) =>
        s.call("edit", {
          batch: [
            {
              ref: { _tag: "setting", key: "route" },
              patch: { value: { _tag: "proxy", url } },
            },
          ],
        }),
      ),
    ),
  );
// Sets the route of the core of `data` through the deny proxy, so it
// reaches only the fixture site.
const routeToSite = (data: string) => routeThrough(data, site.proxy);

// A test core on a folder of its own, started with `args`, ready, with its
// route to the fixture site unless `routed` is false, trusting the tools
// list a package carries unless `listed` is false.
const core = async (args: ReadonlyArray<string> = [], { routed = true, listed = true } = {}) => {
  const data = tempFolder("data");
  const daemon = startDaemon(data, [...(listed ? ["--tools", tools] : []), ...args]);
  await daemon.next("ready");
  if (routed) await routeToSite(data);
  return { data, daemon };
};

// The bundle run with `args`: its exit code and what it printed.
const run = async (args: ReadonlyArray<string>) => {
  const r = runJourney(process.execPath, bundle, args);
  const code = await r.ended;
  return { code, out: r.out(), err: r.err() };
};

// The bundle run with `args`: its exit code and the report it printed.
const journey = async (args: ReadonlyArray<string>) => {
  const { code, out, err } = await run(args);
  try {
    return { code, report: JSON.parse(out) as Obj };
  } catch {
    throw new Error(`no report (exit ${String(code)}):\n${out}\n${err}`);
  }
};

const stepsOf = (report: Obj) =>
  Object.fromEntries((report["steps"] as ReadonlyArray<Obj>).map((s) => [s["name"], s]));

it("attached to a running core, it downloads the link, quits the core, reports each step passed but the start, the download timed, with the core's version and the file, and exits 0", async () => {
  const { data, daemon } = await core();
  const { code, report } = await journey([
    "--attach",
    "--data",
    data,
    "--link",
    fixture.link("one"),
  ]);
  const steps = stepsOf(report);
  expect(report["steps"].map((s: Obj) => s["name"])).toEqual([
    "start",
    "ready",
    "import",
    "download",
    "quit",
    "old_folder",
  ]);
  // Without --old-arroxy, the steps about old Arroxy have nothing to do.
  expect([steps["import"], steps["old_folder"]]).toMatchObject([
    { verdict: "skipped", detail: { why: "no old Arroxy" } },
    { verdict: "skipped", detail: { why: "no old Arroxy" } },
  ]);
  // A download takes time, which the report measures.
  expect(steps["download"]["ms"]).toBeGreaterThan(0);
  expect(steps["start"]["verdict"]).toBe("skipped");
  expect(steps["ready"]).toMatchObject({
    verdict: "passed",
    detail: { version: APP_VERSION, refused: DRM_LINK },
  });
  expect(steps["download"]).toMatchObject({ verdict: "passed", detail: { state: "done" } });
  expect(steps["quit"]).toMatchObject({ verdict: "passed", detail: { daemonEnded: true } });
  expect(report["passed"]).toBe(true);
  expect(report["version"]).toBe(APP_VERSION);
  // The file the fixture site serves for the item, whole.
  expect(report["file"]["size"]).toBe(one.bytes.length);
  expect(fs.readFileSync(report["file"]["path"])).toEqual(Buffer.from(one.bytes));
  expect(code).toBe(0);
  // The core's process ended with its stop, and let go of its data folder.
  expect(await daemon.exited).toBe(0);
  expect(lockHeld(data)).toBe(false);
});

it("with --wait-update, the ready step says it waits, waits for the newer release the core's feed lists after its hello, and the report gives it with how this install takes it", async () => {
  // Hand-written, modeled on the one electron-builder writes for a generic feed.
  const config = path.join(tempFolder("install"), "app-update.yml");
  fs.writeFileSync(config, `provider: generic\nurl: ${fixture.updateFeed}\n`);
  // The core reaches its feed only through a route to the fixture site,
  // which is set once the run says it waits: the hello has no offer.  It
  // looks at its feed as it starts, on the route it has stored, so it
  // starts with one that refuses at once, which a core before it stored:
  // no lookup of the site's host leaves this machine.
  const { data, daemon: before } = await core([], { routed: false });
  await routeThrough(data, REFUSED);
  await Effect.runPromise(stop(data, "test"));
  await before.exited;
  const daemon = startDaemon(data, ["--tools", tools, "--app-update", config]);
  await daemon.next("ready");
  const r = runJourney(process.execPath, bundle, ["--attach", "--data", data, "--wait-update"]);
  const said = new Promise<boolean>((resolve) => {
    r.child.stderr!.on("data", () => {
      if (r.err().includes("Waiting for the core to offer")) resolve(true);
    });
  });
  // A run that never waits ends with no offer.
  const waited = await Promise.race([said, r.ended.then(() => false)]);
  if (waited) await routeToSite(data);
  const code = await r.ended;
  const report = JSON.parse(r.out()) as Obj;
  expect(waited).toBe(true);
  // A test's core, which is no package, gets the download link
  // (packages/core/src/update.ts).
  const update = {
    version: fixture.UPDATE_VERSION,
    how: { code: "steps", params: { link: expect.stringMatching(/^https:\/\//) } },
  };
  expect(report["update"]).toMatchObject(update);
  expect(stepsOf(report)["ready"]).toMatchObject({ verdict: "passed", detail: { update } });
  expect(code).toBe(0);
  expect(await daemon.exited).toBe(0);
});

it("a link that fails gives a failed download step with the task's failure code, still quits the core and reports, and exits 1", async () => {
  const { data, daemon } = await core();
  // An item the site doesn't have is gone at the site.
  const { code, report } = await journey([
    "--attach",
    "--data",
    data,
    "--link",
    fixture.link("missing"),
  ]);
  const steps = stepsOf(report);
  expect(steps["ready"]["verdict"]).toBe("passed");
  expect(steps["download"]).toMatchObject({
    verdict: "failed",
    detail: { state: "failed", failure: { code: "gone" } },
  });
  expect(steps["quit"]).toMatchObject({ verdict: "passed", detail: { daemonEnded: true } });
  expect(report["passed"]).toBe(false);
  expect(report["file"]).toBeUndefined();
  expect(code).toBe(1);
  expect(await daemon.exited).toBe(0);
});

it("attached to a core that trusts no tools list, the ready step fails as its DRM site's link isn't refused, the download is skipped, the core is quit, and it exits 1", async () => {
  const { data, daemon } = await core([], { listed: false });
  const { code, report } = await journey([
    "--attach",
    "--data",
    data,
    "--link",
    fixture.link("one"),
  ]);
  const steps = stepsOf(report);
  expect(steps["ready"]).toMatchObject({
    verdict: "failed",
    detail: { code: "drm_not_refused", link: DRM_LINK },
  });
  expect(steps["download"]["verdict"]).toBe("skipped");
  expect(steps["quit"]["verdict"]).toBe("passed");
  expect(code).toBe(1);
  expect(await daemon.exited).toBe(0);
});

it("with --attach and no core running, the ready step fails naming none running, nothing is quit, and it exits 1", async () => {
  const { code, report } = await journey([
    "--attach",
    "--data",
    tempFolder("none"),
    "--link",
    fixture.link("one"),
  ]);
  const steps = stepsOf(report);
  expect(steps["ready"]).toMatchObject({ verdict: "failed", detail: { code: "none_running" } });
  expect(steps["download"]["verdict"]).toBe("skipped");
  expect(steps["quit"]["verdict"]).toBe("skipped");
  expect(report["passed"]).toBe(false);
  expect(code).toBe(1);
});

it("with --leave-running it skips the quit as left running, leaves the core running, reports passed and exits 0", async () => {
  const { data, daemon } = await core();
  const { code, report } = await journey(["--attach", "--data", data, "--leave-running"]);
  expect(stepsOf(report)["quit"]).toMatchObject({
    verdict: "skipped",
    detail: { why: "left running" },
  });
  expect(report["passed"]).toBe(true);
  expect(code).toBe(0);
  expect(lockHeld(data)).toBe(true);
  await Effect.runPromise(stop(data, "test"));
  expect(await daemon.exited).toBe(0);
});

// A fake login shell that prints the `arroxy` path a new terminal finds
// once `marker` exists, as the app's start puts the command on the PATH;
// the env that makes it the user's shell.  A `/bin/sh` script: Windows
// reads its PATH from the registry instead (cold.test.ts).
const terminal = (marker: string) => {
  const dir = tempFolder("terminal");
  const arroxy = path.join(dir, "arroxy");
  const shell = path.join(dir, "shell");
  fs.writeFileSync(shell, `#!/bin/sh\n[ -e '${marker}' ] && echo '${arroxy}'\nexit 0\n`, {
    mode: 0o755,
  });
  return { arroxy, env: { ...process.env, SHELL: shell } };
};

it.skipIf(process.platform === "win32")(
  "with --expect-command yes, the command step after ready says it waits, waits until a new terminal finds the arroxy command and gives its path; without it the report has no command step",
  async () => {
    const { data, daemon } = await core();
    const marker = path.join(tempFolder("marker"), "joined");
    const { arroxy, env } = terminal(marker);
    const r = runJourney(
      process.execPath,
      bundle,
      ["--attach", "--data", data, "--leave-running", "--expect-command", "yes"],
      env,
    );
    const said = new Promise<boolean>((resolve) => {
      r.child.stderr!.on("data", () => {
        if (r.err().includes("Waiting for a new terminal to find the arroxy command"))
          resolve(true);
      });
    });
    const waited = await Promise.race([said, r.ended.then(() => false)]);
    if (waited) fs.writeFileSync(marker, "");
    const code = await r.ended;
    const report = JSON.parse(r.out()) as Obj;
    expect(waited).toBe(true);
    expect((report["steps"] as ReadonlyArray<Obj>).map((s) => s["name"]).slice(0, 3)).toEqual([
      "start",
      "ready",
      "command",
    ]);
    expect(stepsOf(report)["command"]).toMatchObject({
      verdict: "passed",
      detail: { command: arroxy },
    });
    expect(code).toBe(0);
    const without = await journey(["--attach", "--data", data, "--leave-running"]);
    expect(stepsOf(without.report)["command"]).toBeUndefined();
    await Effect.runPromise(stop(data, "test"));
    expect(await daemon.exited).toBe(0);
  },
);

it.skipIf(process.platform === "win32")(
  "with --expect-command yes and no command a new terminal finds within the step's limit, the command step fails as no command, and it exits 1",
  async () => {
    const { data, daemon } = await core();
    const { env } = terminal(path.join(tempFolder("marker"), "never"));
    const r = runJourney(
      process.execPath,
      bundle,
      [
        "--attach",
        "--data",
        data,
        "--leave-running",
        "--expect-command",
        "yes",
        "--step-limit",
        "2",
      ],
      env,
    );
    const code = await r.ended;
    expect(stepsOf(JSON.parse(r.out()) as Obj)["command"]).toMatchObject({
      verdict: "failed",
      detail: { code: "no_command" },
    });
    expect(code).toBe(1);
    await Effect.runPromise(stop(data, "test"));
    expect(await daemon.exited).toBe(0);
  },
);

it("with --report it writes the report to that file and nothing to stdout, with the core's log when a step failed, and exits as it would", async () => {
  const file = path.join(tempFolder("report"), "report.json");
  const data = tempFolder("none");
  fs.writeFileSync(path.join(data, "daemon.log"), "what the core said last\n");
  const { code, out } = await run(["--attach", "--data", data, "--report", file]);
  const report = JSON.parse(fs.readFileSync(file, "utf8")) as Obj;
  expect(stepsOf(report)["ready"]).toMatchObject({
    verdict: "failed",
    detail: { code: "none_running" },
  });
  expect(report["logs"]).toEqual({ core: "what the core said last\n" });
  expect(out).toBe("");
  expect(code).toBe(1);
});

it("a link that waits on a person gives a failed download step saying what it waits on, rather than waiting, still quits the core, and exits 1", async () => {
  const { data, daemon } = await core();
  // The site answers that a sign-in is needed; the core holds the task for one.
  const { code, report } = await journey([
    "--attach",
    "--data",
    data,
    "--link",
    fixture.link("gated"),
  ]);
  const steps = stepsOf(report);
  expect(steps["download"]).toMatchObject({
    verdict: "failed",
    detail: { code: "needs_person", waitsOn: "sign_in" },
  });
  expect(steps["quit"]).toMatchObject({ verdict: "passed", detail: { daemonEnded: true } });
  expect(report["passed"]).toBe(false);
  expect(code).toBe(1);
  expect(await daemon.exited).toBe(0);
});

it("on plain Node without --attach, the start fails as not on the app, every other step is skipped, and it exits 1", async () => {
  const { code, report } = await journey([
    "--data",
    tempFolder("plain"),
    "--link",
    fixture.link("one"),
  ]);
  const steps = stepsOf(report);
  expect(steps["start"]).toMatchObject({ verdict: "failed", detail: { code: "not_on_app" } });
  expect([steps["ready"], steps["download"], steps["quit"]].map((s) => s["verdict"])).toEqual([
    "skipped",
    "skipped",
    "skipped",
  ]);
  expect(report["passed"]).toBe(false);
  expect(code).toBe(1);
});

it("an app that ends before its core starts fails the start, saying it ended and how, and what it printed on stderr is in the app log's .err file", async () => {
  // This Node stands in for the app: it refuses the app's own arguments.
  const appLog = path.join(tempFolder("app"), "app.log");
  const report = await Effect.runPromise(
    journeyOf({
      data: tempFolder("ends"),
      attach: false,
      app: process.execPath,
      appLog,
    }),
  );
  const steps = stepsOf(report as unknown as Obj);
  // Node's exit code for an option it doesn't know.
  expect(steps["start"]).toMatchObject({
    verdict: "failed",
    detail: { code: "not_started", appExited: true, appExit: 9 },
  });
  expect(steps["ready"]["verdict"]).toBe("skipped");
  expect(report.passed).toBe(false);
  expect(fs.readFileSync(`${appLog}.err`, "utf8")).toMatch(/bad option/);
});

it("an argument it doesn't take prints its usage, no report, and exits 2", async () => {
  for (const args of [
    ["--bogus"],
    ["--step-limit", "soon"],
    ["--step-limit", "0"],
    ["--cold", "sometimes", "--expect-command", "yes"],
    ["--cold", "with-core"],
    ["--expect-command", "maybe"],
    ["--old-arroxy"],
    ["--leave-running", "--old-arroxy", settings],
    ["--attach", "--saved-database", "1.0.0.db"],
  ]) {
    const { code, out, err } = await run(args);
    expect(err, args.join(" ")).toMatch(/^usage: /m);
    expect(out).toBe("");
    expect(code).toBe(2);
  }
});

// Hand-written, modeled on old Arroxy 0.7.4's settings.json
// (packages/core/test/old-arroxy/README.md).
// What each file brings, as packages/core/test/old-arroxy.test.ts promises it.
// The Windows file's tools sit on drives a test machine may lack, which
// Settings refuses and the import names as left behind, so only its profile
// and its unfit hotkey are certain.  The macOS file's cookies.txt is another
// machine's file, which Settings refuses where none is: left behind as
// missing, it signs nothing in.
const CAME = process.platform === "win32" ? { profiles: 1 } : { profiles: 6, signInSource: false };
const LEFT =
  process.platform === "win32"
    ? [{ code: "hotkey_unfit" }]
    : [
        {
          code: "refused",
          setting: "cookies_file",
          path: "/Users/ann/Documents/cookies.txt",
          reason: "missing",
        },
      ];

// Each system's own: the macOS file's folders are no paths on Windows, where
// Settings refuses them, as the gate's step 4 picks by system too.
const windows = process.platform === "win32";
const settings = fileURLToPath(
  new URL(
    `../../core/test/old-arroxy/settings-0.7.4-${windows ? "windows" : "changed"}.json`,
    import.meta.url,
  ),
);

// Where old Arroxy's folder is for a user whose home is `home`, as Electron
// named it for an app called `arroxy`.
const oldFolderIn = (home: string) =>
  path.join(
    home,
    ...(process.platform === "win32"
      ? ["AppData", "Roaming"]
      : process.platform === "darwin"
        ? ["Library", "Application Support"]
        : [".config"]),
    "arroxy",
  );

// The environment of a journey whose user's home is `home`, so the folder it
// stages is under a temp folder, never the real user's.
const asUserAt = (home: string): NodeJS.ProcessEnv => ({
  ...environmentForOwnHome(),
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, "AppData", "Roaming"),
});

// A test core that imports from the old Arroxy of `home`, started ready as a
// first start finds it, with `file` as its settings.
const coreAfterOldArroxy = async (file = settings) => {
  const home = tempFolder("core-home");
  fs.mkdirSync(oldFolderIn(home), { recursive: true });
  fs.copyFileSync(file, path.join(oldFolderIn(home), "settings.json"));
  const data = tempFolder("data");
  const daemon = startDaemon(data, ["--tools", tools, "--old-arroxy"], { home });
  await daemon.next("ready");
  await routeToSite(data);
  return { data, daemon, home };
};

// The same core, restarted with an update feed it can't reach until the test
// routes it to the site: a run waiting for the update waits on that event.
const coreWaitingForUpdate = async () => {
  const first = await coreAfterOldArroxy();
  const config = path.join(tempFolder("install"), "app-update.yml");
  fs.writeFileSync(config, `provider: generic\nurl: ${fixture.updateFeed}\n`);
  await routeThrough(first.data, REFUSED);
  await Effect.runPromise(stop(first.data, "test"));
  await first.daemon.exited;
  const daemon = startDaemon(
    first.data,
    ["--tools", tools, "--old-arroxy", "--app-update", config],
    { home: first.home },
  );
  await daemon.next("ready");
  return { data: first.data, daemon };
};

// The core decides at its start whether to ask, from its own home's copy, so it
// can't read the folder the journey stages later: the two folders differ.
it("with --old-arroxy it stages the file as old Arroxy's folder under the journey's home, answers with everything the core asks to import, reports what came over and what stayed behind, and finds the staged folder unchanged after the quit", async () => {
  const { data, daemon } = await coreAfterOldArroxy();
  const home = tempFolder("journey-home");
  const r = runJourney(
    process.execPath,
    bundle,
    ["--attach", "--data", data, "--old-arroxy", settings],
    asUserAt(home),
  );
  const code = await r.ended;
  const report = JSON.parse(r.out()) as Obj;
  const steps = stepsOf(report);
  expect(steps["import"]).toMatchObject({
    verdict: "passed",
    detail: {
      came: expect.objectContaining(CAME),
      left: expect.arrayContaining(LEFT),
    },
  });
  expect(steps["old_folder"]).toMatchObject({
    verdict: "passed",
    detail: { folder: oldFolderIn(home) },
  });
  // The file went in under the name old Arroxy gave it.
  expect(fs.readFileSync(path.join(oldFolderIn(home), "settings.json"))).toEqual(
    fs.readFileSync(settings),
  );
  expect(report["passed"]).toBe(true);
  expect(code).toBe(0);
  expect(await daemon.exited).toBe(0);
});

it("with --old-arroxy and a core whose old Arroxy had nothing to bring, the import step fails saying nothing came, and it exits 1", async () => {
  const untouched = JSON.parse(
    fs.readFileSync(
      new URL("../../core/test/old-arroxy/settings-0.7.4-untouched.json", import.meta.url),
      "utf8",
    ),
  ) as { readonly common: Obj };
  // Aurora, which old Arroxy came with, would come over; Minimal is this Arroxy's own look.
  const plain = path.join(tempFolder("old-settings"), "settings.json");
  fs.writeFileSync(
    plain,
    JSON.stringify({ ...untouched, common: { ...untouched.common, uiStyle: "minimal" } }),
  );
  const { data, daemon } = await coreAfterOldArroxy(plain);
  const r = runJourney(
    process.execPath,
    bundle,
    ["--attach", "--data", data, "--old-arroxy", settings],
    asUserAt(tempFolder("journey-home")),
  );
  const code = await r.ended;
  const report = JSON.parse(r.out()) as Obj;
  expect(stepsOf(report)["import"]).toMatchObject({
    verdict: "failed",
    detail: { code: "nothing_came", came: { profiles: 0, settings: 0 } },
  });
  expect(report["passed"]).toBe(false);
  expect(code).toBe(1);
  expect(await daemon.exited).toBe(0);
});

it("with --old-arroxy and a core that doesn't ask about old Arroxy, the import step fails saying the notice didn't ask, and it exits 1", async () => {
  // A core that found no old Arroxy asks nothing.
  const { data, daemon } = await core();
  const home = tempFolder("journey-home");
  const r = runJourney(
    process.execPath,
    bundle,
    ["--attach", "--data", data, "--old-arroxy", settings],
    asUserAt(home),
  );
  const code = await r.ended;
  const report = JSON.parse(r.out()) as Obj;
  expect(stepsOf(report)["import"]).toMatchObject({
    verdict: "failed",
    detail: { code: "not_asked" },
  });
  expect(report["passed"]).toBe(false);
  expect(code).toBe(1);
  expect(await daemon.exited).toBe(0);
});

it("with --old-arroxy and a folder that changes while the journey runs, the old_folder step fails naming the entry that differs, after the core was still quit", async () => {
  // The ready step waits for an update the core can't reach yet: the folder is
  // touched once the run says it waits, and only then is the feed routed, so
  // the change lands before the quit and its fingerprint.
  const { data, daemon } = await coreWaitingForUpdate();
  const home = tempFolder("journey-home");
  const r = runJourney(
    process.execPath,
    bundle,
    ["--attach", "--data", data, "--wait-update", "--old-arroxy", settings],
    asUserAt(home),
  );
  const waited = await new Promise<boolean>((resolve) => {
    r.child.stderr!.on("data", () => {
      if (r.err().includes("Waiting for the core to offer")) resolve(true);
    });
    void r.ended.then(() => resolve(false));
  });
  expect(waited).toBe(true);
  fs.writeFileSync(path.join(oldFolderIn(home), "Cookies"), "written by the install");
  await routeToSite(data);
  const code = await r.ended;
  const report = JSON.parse(r.out()) as Obj;
  const steps = stepsOf(report);
  expect(steps["old_folder"]).toMatchObject({
    verdict: "failed",
    detail: { code: "changed", folder: oldFolderIn(home), changed: ["Cookies"] },
  });
  expect(steps["quit"]["verdict"]).toBe("passed");
  expect(report["passed"]).toBe(false);
  expect(code).toBe(1);
  expect(await daemon.exited).toBe(0);
});

it("with --old-arroxy and an old Arroxy folder that already exists, the old_folder step fails, nothing starts, each other step says which step it was skipped for, and the folder is left as it was", async () => {
  const home = tempFolder("journey-home");
  fs.mkdirSync(oldFolderIn(home), { recursive: true });
  fs.writeFileSync(path.join(oldFolderIn(home), "settings.json"), "a user's own");
  const before = fingerprint(oldFolderIn(home));
  const r = runJourney(
    process.execPath,
    bundle,
    ["--data", tempFolder("none"), "--old-arroxy", settings, "--link", fixture.link("one")],
    asUserAt(home),
  );
  const code = await r.ended;
  const report = JSON.parse(r.out()) as Obj;
  const steps = stepsOf(report);
  expect(steps["old_folder"]).toMatchObject({ verdict: "failed", detail: { code: "not_staged" } });
  expect(
    ["start", "ready", "import", "download", "quit"].map((n) => [
      n,
      steps[n]["verdict"],
      steps[n]["detail"]["why"],
    ]),
  ).toEqual([
    ["start", "skipped", "old_folder failed"],
    ["ready", "skipped", "old_folder failed"],
    ["import", "skipped", "ready skipped"],
    ["download", "skipped", "ready skipped"],
    ["quit", "skipped", "old_folder failed"],
  ]);
  expect(fingerprint(oldFolderIn(home))).toEqual(before);
  expect(code).toBe(1);
});

it("with --saved-database and a data folder that already holds a user's database, the saved step fails, nothing starts, and the folder is left as it was", async () => {
  const data = tempFolder("journey-data");
  fs.writeFileSync(path.join(data, "arroxy.db"), "a user's own");
  const before = fingerprint(data);
  const database = path.join(savedFolder, "1.0.0.db");
  const r = runJourney(process.execPath, bundle, ["--data", data, "--saved-database", database]);
  const code = await r.ended;
  const steps = stepsOf(JSON.parse(r.out()) as Obj);
  expect(steps["saved"]).toMatchObject({ verdict: "failed", detail: { code: "not_staged" } });
  expect(["start", "ready", "download", "quit"].map((n) => steps[n]["verdict"])).toEqual([
    "skipped",
    "skipped",
    "skipped",
    "skipped",
  ]);
  expect(fingerprint(data)).toEqual(before);
  expect(code).toBe(1);
});
