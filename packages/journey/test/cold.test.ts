// The use-it-cold pass against a fake `arroxy`: a script in a temp folder
// that a fake login shell prints the path of, as a new terminal's shell
// would, so the pass finds the command, runs it and judges what it prints.
// Hand-written; what the real command prints is modeled on `arroxy --help`
// and its unknown-subcommand error, and `arroxy daemon status` when no core
// runs (exit 4, three lines ending on "What works without it: arroxy --help").
// The fakes are `/bin/sh` scripts, so those blocks skip on Windows.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { cold, findCommand } from "../src/cold.ts";
import { tempFolder } from "../../blackbox/test/daemon.ts";

const HELP = ["DESCRIPTION", "  Download", "EXAMPLES", "  arroxy add https://example.test/v"];
const TYPO = [
  'arroxy has no command "ad". Did you mean add?',
  "Everything it takes: arroxy --help",
];
const MISSING = ["Name a link", "Everything it takes: arroxy add --help"];
const NO_CORE = [
  "No Arroxy core is running.",
  "Open the Arroxy app, then try again.",
  "What works without it: arroxy --help",
];

interface Fake {
  help?: ReadonlyArray<string>;
  typo?: ReadonlyArray<string>;
  typoExit?: number;
  missing?: ReadonlyArray<string>;
  noCore?: ReadonlyArray<string>;
  /** `daemon stop` only starts a drain: the core stays up until the test removes `up`. */
  drain?: boolean;
  /** No core runs: `daemon status` says so. */
  down?: boolean;
  /** `--help` opens the app, so a core runs after it, as a typo's does. */
  helpOpens?: boolean;
  stopped?: boolean;
}

/** A folder holding a fake `arroxy` and a fake shell printing its path; the env that finds it. */
const install = (fake: Fake = {}, { found = true } = {}) => {
  const dir = tempFolder("cold");
  const say = (lines: ReadonlyArray<string>) => lines.map((l) => `echo '${l}'`).join("; ");
  const arroxy = path.join(dir, "arroxy");
  // A core that runs until `daemon stop`, as a file in the folder.
  const up = path.join(dir, "up");
  if (fake.down !== true) fs.writeFileSync(up, "");
  fs.writeFileSync(
    arroxy,
    [
      "#!/bin/sh",
      `echo "$ELECTRON_RUN_AS_NODE" > '${dir}/node-var'`,
      'case "$1 $2" in',
      // From the app, a typo opens it, which starts a core; help only looks.
      `  "--help ") ${fake.helpOpens === true ? `touch '${up}'; ` : ""}${say(fake.help ?? HELP)}; exit 0;;`,
      `  "ad ") touch '${up}'; ${say(fake.typo ?? TYPO)} >&2; exit ${fake.typoExit ?? 2};;`,
      `  "ad "*) touch '${up}'; ${say(fake.typo ?? TYPO)} >&2; exit ${fake.typoExit ?? 2};;`,
      `  "add ") ${say(fake.missing ?? MISSING)} >&2; exit 2;;`,
      `  "daemon stop") touch '${dir}/stopping'; ${fake.stopped === false || fake.drain === true ? "" : `rm -f '${up}';`} exit 0;;`,
      `  "daemon status") touch '${dir}/status-asked'; if [ -e '${up}' ]; then echo Ready; exit 0; fi; ${say(fake.noCore ?? NO_CORE)} >&2; exit 4;;`,
      `  "add --no-wait") echo added; exit 0;;`,
      `  "task wait") exit 0;;`,
      `  "task list") echo 'one  done'; exit 0;;`,
      "esac",
      "exit 1",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const shell = path.join(dir, "shell");
  fs.writeFileSync(
    shell,
    `#!/bin/sh\n${found ? `echo 'a login banner'; echo '${arroxy}'` : "exit 1"}\n`,
    {
      mode: 0o755,
    },
  );
  return { dir, up, arroxy, env: { ...process.env, SHELL: shell, ELECTRON_RUN_AS_NODE: "1" } };
};

const verdicts = (r: Awaited<ReturnType<typeof cold>>) =>
  Object.fromEntries(r.checks.map((c) => [c.name, c.verdict]));

// The fakes below are `/bin/sh` scripts, which Windows has none of.
describe.skipIf(process.platform === "win32")("finding the command through a login shell", () => {
  it("is the last absolute path the login shell prints, found or not", async () => {
    const { arroxy, env } = install();
    expect(await findCommand(env, "linux")).toBe(arroxy);
    expect(await findCommand(install({}, { found: false }).env, "linux")).toBeUndefined();
  });
});

describe("finding the command on Windows", () => {
  it("on Windows is the arroxy.exe, else the arroxy.cmd, on the PATH a new terminal gets, never this process's, even when the new terminal's can't be read", async () => {
    const first = tempFolder("bin");
    const second = tempFolder("bin");
    const stale = tempFolder("bin");
    fs.writeFileSync(path.join(stale, "arroxy.exe"), "");
    // This process's PATH, from before the app joined `second` to the user's.
    const env = { PATH: stale };
    const terminal = async () => [first, second];
    fs.writeFileSync(path.join(second, "arroxy.cmd"), "");
    expect(await findCommand(env, "win32", terminal)).toBe(path.join(second, "arroxy.cmd"));
    fs.writeFileSync(path.join(second, "arroxy.exe"), "");
    expect(await findCommand(env, "win32", terminal)).toBe(path.join(second, "arroxy.exe"));
    expect(await findCommand(env, "win32", async () => [first])).toBeUndefined();
    await expect(
      findCommand(env, "win32", () => Promise.reject(new Error("no PowerShell"))),
    ).rejects.toThrow("no PowerShell");
  });
});

describe.skipIf(process.platform === "win32")("the pass without a core", () => {
  const without = (fake: Fake = {}, found = true, expectCommand = true) => {
    const { env } = install({ down: true, ...fake }, { found });
    return cold({
      phase: "without-core",
      expectCommand,
      data: tempFolder("data"),
      env,
      platform: "linux",
    });
  };

  it("asks for the status of no core before a typo opens the app, passes all three with help leaving no core started, runs the command without the app's Node-mode variable, and reports its path", async () => {
    const { arroxy, env, dir } = install({ down: true });
    const r = await cold({
      phase: "without-core",
      expectCommand: true,
      data: tempFolder("data"),
      env,
      platform: "linux",
    });
    expect(r).toMatchObject({ passed: true, phase: "without-core", command: arroxy });
    expect(verdicts(r)).toEqual({ "no core": "passed", help: "passed", typo: "passed" });
    expect(r.checks[0]).toMatchObject({ argv: [arroxy, "daemon", "status"], exit: 4 });
    expect(r.checks[2]).toMatchObject({ argv: [arroxy, "ad"], exit: 2 });
    expect(fs.readFileSync(path.join(dir, "node-var"), "utf8")).toBe("\n");
  });

  it("fails a typo that prints more than 6 lines, one that starts empty, one that doesn't end on the help command, and one that exits 0", async () => {
    const long = ["a", "b", "c", "d", "e", "f", "Everything: arroxy --help"];
    for (const typo of [
      long,
      ["", "ERROR", "Everything: arroxy --help"],
      ["ERROR", "see the manual"],
      ["ERROR", "see arroxy add"],
    ])
      expect(verdicts(await without({ typo })), typo.join("|")).toEqual({
        "no core": "passed",
        help: "passed",
        typo: "failed",
      });
    expect((await without({ typoExit: 0 })).checks[2]?.verdict).toBe("failed");
  });

  it("fails a help that opens the app when no core runs, which a start's minute under Rosetta would turn into a hang", async () => {
    const r = await without({ helpOpens: true });
    expect(r.checks.find((c) => c.name === "help")).toMatchObject({
      verdict: "failed",
      why: expect.stringMatching(/opened the app/),
    });
  });

  it("fails a no-core message that doesn't say how to go on, and a status that finds a core running", async () => {
    expect(verdicts(await without({ noCore: ["No Arroxy core is running."] }))["no core"]).toBe(
      "failed",
    );
    const { env } = install();
    const r = await cold({
      phase: "without-core",
      expectCommand: true,
      data: tempFolder("data"),
      env,
      platform: "linux",
    });
    expect(r.checks.find((c) => c.name === "no core")).toMatchObject({
      verdict: "failed",
      why: expect.stringMatching(/not an error/),
    });
  });

  it("fails help that prints nothing", async () => {
    expect((await without({ help: [""] })).checks[1]?.verdict).toBe("failed");
  });

  it("with no command expected and none found skips every check as passed, with the reason", async () => {
    const r = await without({}, false, false);
    expect(r).toMatchObject({ passed: true, command: null });
    expect(r.checks.map((c) => [c.verdict, c.why])).toEqual([
      ["skipped", "this package installs no arroxy command"],
      ["skipped", "this package installs no arroxy command"],
      ["skipped", "this package installs no arroxy command"],
    ]);
  });

  it("fails one check `command` when one is expected and missing, or found and not expected", async () => {
    for (const r of [await without({}, false, true), await without({}, true, false)]) {
      expect(r.passed).toBe(false);
      expect(r.checks.map((c) => [c.name, c.verdict])).toEqual([["command", "failed"]]);
    }
  });
});

describe.skipIf(process.platform === "win32")("the pass with a core", () => {
  const withCore = (fake: Fake = {}, link?: string) => {
    const { env } = install(fake);
    return cold({
      phase: "with-core",
      expectCommand: true,
      data: tempFolder("data"),
      env,
      platform: "linux",
      ...(link === undefined ? {} : { link }),
    });
  };

  it("passes every check but the everyday job, skipped for want of a link, and stops the core", async () => {
    const r = await withCore();
    expect(verdicts(r)).toEqual({
      help: "passed",
      typo: "passed",
      "missing argument": "passed",
      everyday: "skipped",
      stop: "passed",
    });
    expect(r.checks.find((c) => c.name === "everyday")?.why).toBe("no link");
    expect(r.passed).toBe(true);
  });

  it("with a link adds it, waits for it and lists it", async () => {
    const r = await withCore({}, "https://example.test/v");
    expect(r.checks.find((c) => c.name === "everyday")).toMatchObject({
      verdict: "passed",
      output: expect.stringContaining("one  done"),
    });
  });

  it("fails help whose example has no link in it, such as `arroxy add <link>`", async () => {
    expect((await withCore({ help: ["EXAMPLES", "  arroxy add <link>"] })).checks[0]?.verdict).toBe(
      "failed",
    );
  });

  it("fails an error that doesn't end on the command that shows the full help", async () => {
    const v = verdicts(await withCore({ typo: ["ERROR", "Unknown"], missing: ["Name a link"] }));
    expect([v["typo"], v["missing argument"]]).toEqual(["failed", "failed"]);
  });

  it("fails the stop when the core still answers its status after `daemon stop`", async () => {
    const r = await withCore({ stopped: false });
    expect(r.checks.find((c) => c.name === "stop")).toMatchObject({
      verdict: "failed",
      why: expect.stringMatching(/still reports/),
    });
    expect(r.passed).toBe(false);
  });

  it("asks the status only once the drain let go of the data folder, which `daemon stop` leaves held", async () => {
    const { env, dir, up } = install({ drain: true });
    const data = tempFolder("data");
    // The drain's hold on the folder, as a daemon's lock is.
    const lock = new DatabaseSync(path.join(data, "lock.db"));
    lock.exec("BEGIN EXCLUSIVE");
    const stopping = path.join(dir, "stopping");
    const began = new Promise<void>((resolve) => {
      const watcher = fs.watch(dir, () => {
        if (!fs.existsSync(stopping)) return;
        watcher.close();
        resolve();
      });
    });
    const pass = cold({ phase: "with-core", expectCommand: true, data, env, platform: "linux" });
    await began;
    // The drain is still running: the pass has not asked its status yet.
    expect(fs.existsSync(path.join(dir, "status-asked"))).toBe(false);
    fs.rmSync(up);
    lock.exec("ROLLBACK");
    lock.close();
    const r = await pass;
    expect(r.checks.find((c) => c.name === "stop")).toMatchObject({ verdict: "passed" });
  });
});
