// The CLI as users and their agents run it: its own process on this runtime,
// reaching the daemon a data folder names, read only through what it prints
// and its exit code.  Only what crosses the process boundary;
// how it builds commands and picks exit codes is tested in process
// (packages/cli/test).  Each CLI run starts a process, so a test runs few.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { shellWord } from "@arroxy/os/commandLine";
import { type Daemon, runtime, runtimeEnvironment, startDaemon, tempFolder } from "./daemon.ts";

const main = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const arroxy = (dataFolder: string, ...args: ReadonlyArray<string>) =>
  new Promise<Run>((resolve) => {
    const child = spawn(runtime, [main, ...args], {
      env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: dataFolder, ...runtimeEnvironment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (b: Buffer) => (stdout += b.toString("utf8")));
    child.stderr.on("data", (b: Buffer) => (stderr += b.toString("utf8")));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });

type Line = { readonly type: string; readonly value: Record<string, any> };
const lines = (out: string) =>
  out
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Line);
const json = async (data: string, ...args: ReadonlyArray<string>) => {
  const r = await arroxy(data, "--json", ...args);
  return { code: r.code, lines: lines(r.stdout) };
};

describe("the CLI without a ready core", () => {
  it("exits 4 saying how to start one, for daemon status too", async () => {
    const data = tempFolder("cli-none");
    const r = await arroxy(data, "daemon", "status");
    expect(r.code).toBe(4);
    expect(r.stderr).toContain(`dev.ts start --data ${shellWord(data)}`);
    const listed = await json(data, "task", "list");
    expect(listed.code).toBe(4);
    expect(listed.lines).toEqual([
      { type: "error", value: expect.objectContaining({ code: "none_running" }) },
    ]);
  });

  it("reads a core that failed to boot, exits 4 for anything else, and stops it", async () => {
    const data = tempFolder("cli-failed");
    // Hand-written: a file of something else where the database goes, which
    // SQLite reads as not a database (as startup.test.ts does).
    fs.writeFileSync(path.join(data, "arroxy.db"), "not a database");
    const d = startDaemon(data);
    await d.next("failed");
    const status = await json(data, "daemon", "status");
    expect(status.code).toBe(0);
    expect(status.lines[0]!.value["state"]).toMatchObject({ code: "failed" });
    expect((await json(data, "task", "list")).code).toBe(4);
    expect((await arroxy(data, "daemon", "stop")).code).toBe(0);
    expect(await d.exited).toBe(0);
  });

  // A daemon that never proves itself can't be stopped, only killed: here
  // one that failed to boot stands in, since it holds its folder alike.
  // What force-stop says once none runs is tested in process: each check of
  // a PID costs a PowerShell start on Windows.
  it("force-stop kills the core that holds the data folder", async () => {
    const data = tempFolder("cli-force");
    fs.writeFileSync(path.join(data, "arroxy.db"), "not a database");
    const d = startDaemon(data);
    await d.next("failed");
    const killed = await json(data, "daemon", "force-stop");
    expect(killed).toEqual({
      code: 0,
      lines: [{ type: "status", value: { code: "killed", pid: d.process.pid } }],
    });
    expect(await d.exited).toBe(process.platform === "win32" ? 1 : null);
  });
});

// A core that dies under a command is no core: the CLI exits 4, as when
// none ran, never 1 as if the core had refused.
it("exits 4 when its core goes away while it follows", async () => {
  const data = tempFolder("cli-gone");
  const d = startDaemon(data);
  await d.next("ready");
  const child = spawn(runtime, [main, "--json", "task", "watch"], {
    env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: data, ...runtimeEnvironment },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const code = new Promise<number | null>((r) => child.on("close", r));
  let stdout = "";
  // Following once the first event has come.
  await new Promise<void>((r) =>
    child.stdout.on("data", (b: Buffer) => {
      stdout += b.toString("utf8");
      if (stdout.includes("\n")) r();
    }),
  );
  d.process.kill("SIGKILL");
  expect(await code).toBe(4);
  expect(lines(stdout).at(-1)).toEqual({
    type: "error",
    value: expect.objectContaining({ code: "closed" }),
  });
});

describe("the CLI with a core", () => {
  let site: fixture.Site;
  let daemon: Daemon;
  let data: string;
  const call = (method: string, payload: unknown) =>
    Effect.runPromise(
      Effect.scoped(Effect.flatMap(connect(data, "renderer"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;

  beforeAll(async () => {
    site = await fixture.start(
      [fixture.item("one"), fixture.item("asked"), fixture.song("s1"), fixture.song("s2")],
      {
        lists: [
          {
            id: "songs",
            kind: "album",
            title: "Fixture songs",
            counted: true,
            entries: [{ item: "s1" }, { item: "s2" }],
          },
        ],
      },
    );
    data = tempFolder("cli-data");
    daemon = startDaemon(data);
    await daemon.next("ready");
    await call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    });
  });
  afterAll(async () => {
    daemon.process.kill("SIGTERM");
    await daemon.exited;
    await site.close();
  });

  it("answers a raw call, a refusal exiting 1", async () => {
    const refused = await json(data, "call", "get", '{"ref":{"_tag":"nope"}}');
    expect(refused.code).toBe(1);
    expect(refused.lines).toEqual([
      { type: "refusal", value: expect.objectContaining({ _tag: "invalid" }) },
    ]);
  });

  it("adds without following, and waits until the task needs a person, with exit 3", async () => {
    // A paused queue holds the task, which then waits on a person.
    await call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
    const added = await json(data, "add", fixture.link("one"), "--no-wait");
    expect(added.code).toBe(0);
    const id = String(added.lines[0]!.value["tasks"][0].ref.id);
    const held = await json(data, "task", "wait", id);
    expect(held.code).toBe(3);
    expect(held.lines[0]!.value["onPerson"]).toMatchObject({ count: 1 });
    // The next test's own task is the only one.
    await call("remove", { batch: [{ ref: { _tag: "task", id } }] });
    await call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "go" } }] });
  });

  it("sends a set's action by its filter and a task's by its code, and waits to the end", async () => {
    // A task the paused queue holds, added as any client adds.
    await call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
    const added = await call("add", { inputs: [{ _tag: "link", url: fixture.link("one") }] });
    const id = String(added["tasks"][0].ref.id);
    // A set's own action, over the core's real first page: Pause, then
    // Resume, on the tasks its filter names.
    const paused = await json(data, "task", "pause", "--paused-by", "queue");
    expect(paused.lines[0]!.value["results"]).toEqual([
      expect.objectContaining({ outcome: "changed" }),
    ]);
    const resumed = await json(data, "task", "resume", "--paused-by", "task");
    expect(resumed.lines[0]!.value["results"]).toEqual([
      expect.objectContaining({ outcome: "changed" }),
    ]);
    expect((await json(data, "task", "resume-downloads", id)).code).toBe(0);
    const done = await json(data, "task", "wait", id);
    expect(done.code).toBe(0);
    expect(done.lines[0]!.value["groups"]).toEqual([
      expect.objectContaining({ key: { state: "done" }, count: 1 }),
    ]);
  });

  // The core says why, so the CLI does without the app beside it.
  it("says Start at login can't apply to a core run from its source code, and why, when showing it and after setting it", async () => {
    const why = "can't apply here: Arroxy runs from its source code here, which no login can start";
    const shown = await arroxy(data, "setting", "show", "start_at_login");
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain(why);
    const set = await arroxy(data, "setting", "set", "start_at_login", "--value", "true");
    expect(set.code).toBe(0);
    expect(set.stdout).toContain(why);
  });

  it("says where to report instead when this core has no address for feedback", async () => {
    const sent = await arroxy(data, "feedback", "send", "hello");
    expect(sent.code).toBe(1);
    expect(sent.stderr).toContain("https://github.com/Arroxy/arroxy/issues");
  });

  // Under a video profile, an album of songs downloaded nothing and
  // the CLI said only "1 done".
  it("says why an album of songs downloaded nothing, with its fix as a command that takes them", async () => {
    const added = await arroxy(
      data,
      "add",
      fixture.listLink("songs"),
      "--profile",
      "builtin.1080p",
    );
    expect(added.code).toBe(0);
    expect(added.stdout).toMatch(
      /task \S+ "Fixture songs": 2 tracks have no video part, so they weren't downloaded\n {2}Download the audio only: arroxy task take-kind \S+ --from notice:\S+\n/,
    );
    const adds = async () =>
      ((await call("find", { of: { _tag: "add", where: {} } }))["records"] as Array<unknown>)
        .length;
    const before = await adds();
    const fix = /arroxy (task take-kind .+)$/m.exec(added.stdout)![1]!.split(" ");
    const taken = await arroxy(data, ...fix);
    expect({ code: taken.code, stderr: taken.stderr }).toEqual({ code: 0, stderr: "" });
    expect(await adds()).toBe(before + 1);
  });

  it("reports a question no one can answer with exit 3, and answer fills it", async () => {
    const out = tempFolder("cli-question-out");
    const added = await arroxy(data, "add", fixture.link("asked"), "--ask", "--folder", out);
    expect(added.code).toBe(3);
    expect(added.stdout).toContain("--names.item");
    const id = /task (\S+) asks:/.exec(added.stdout)?.[1];
    expect(id).toBeDefined();
    const answered = await arroxy(data, "answer", id!, "--set", 'names.item="{id} answered"');
    expect(answered.code).toBe(0);
    expect(fs.readdirSync(out).filter((f) => f.startsWith("asked answered."))).toHaveLength(1);
  });
});

// The core sends the report to the address `--feedback-url` names, on
// the user's route; here the fixture site's stand-in intake stores it.
describe("the CLI sends feedback", () => {
  let site: fixture.Site;
  let daemon: Daemon;
  let data: string;
  const call = (method: string, payload: unknown) =>
    Effect.runPromise(
      Effect.scoped(Effect.flatMap(connect(data, "renderer"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;

  beforeAll(async () => {
    site = await fixture.start([]);
    data = tempFolder("cli-feedback");
    daemon = startDaemon(data, ["--feedback-url", "http://fixture.test/feedback"]);
    await daemon.next("ready");
    await call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    });
  });
  afterAll(async () => {
    daemon.process.kill("SIGTERM");
    await daemon.exited;
    await site.close();
  });

  it("sends the words and prints the number it sent under, with the text feedback show prints unless --no-diagnostics, and a dry run sends nothing", async () => {
    const plain = await arroxy(data, "feedback", "send", "The queue forgets a paused task");
    expect(plain.code).toBe(0);
    const id = /report number is (\S+)/.exec(plain.stdout)?.[1];
    expect(site.feedback).toHaveLength(1);
    expect(JSON.parse(site.feedback[0]!)).toMatchObject({
      report_id: id,
      message: "The queue forgets a paused task",
    });
    // The text `feedback show` printed is the text that went.
    const shown = await json(data, "feedback", "show");
    expect(JSON.parse(site.feedback[0]!).diagnostics).toBe(shown.lines[0]!.value["diagnostics"]);
    // A dry run sends nothing.
    const dry = await arroxy(data, "feedback", "send", "x", "--dry-run");
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain("Not sent");
    expect(site.feedback).toHaveLength(1);
    const without = await arroxy(
      data,
      "feedback",
      "send",
      "Without diagnostics",
      "--no-diagnostics",
      "--contact",
      "ann@example.com",
    );
    expect(without.code).toBe(0);
    const second = JSON.parse(site.feedback[1]!);
    expect(second).toMatchObject({ message: "Without diagnostics", contact: "ann@example.com" });
    expect(second).not.toHaveProperty("diagnostics");
    // The contact that went is the one the next report carries unless told another.
    await arroxy(data, "feedback", "send", "Again");
    expect(JSON.parse(site.feedback[2]!)).toMatchObject({ contact: "ann@example.com" });
  });

  it("asks for a language through the intake once, which vote show lists, and refuses one Arroxy has words for", async () => {
    const before = site.feedback.length;
    const asked = await arroxy(data, "vote", "language", "hu-HU");
    expect(asked.code).toBe(0);
    expect(site.feedback).toHaveLength(before + 1);
    const wire = JSON.parse(site.feedback.at(-1)!);
    expect(wire).toMatchObject({ message: "I want this language: hu" });
    expect(wire).not.toHaveProperty("diagnostics");
    expect(wire).not.toHaveProperty("contact");
    // Once: a second ask sends nothing.
    expect((await arroxy(data, "vote", "language", "hu")).stdout).toContain("Already sent");
    const shipped = await arroxy(data, "vote", "language", "de-AT");
    expect(shipped.code).toBe(1);
    expect(shipped.stdout).toContain("Arroxy has German words already");
    expect(site.feedback).toHaveLength(before + 1);
    expect((await arroxy(data, "vote", "show")).stdout).toContain("1 language: hu");
  });

  it("exits 1 saying nothing was sent when the intake limits it", async () => {
    const before = site.feedback.length;
    site.feedbackIntake("limits", 90);
    const sent = await arroxy(data, "feedback", "send", "Rate limited");
    site.feedbackIntake("stores");
    expect(sent.code).toBe(1);
    expect(sent.stdout).toContain("wasn't sent");
    // 90 s rounded up.
    expect(sent.stdout).toContain("Wait about 2 minutes");
    expect(site.feedback).toHaveLength(before);
  });
});
