// Proof that a bug-fix test catches the bug: it fails on the code before
// the fix and passes on the code with it.
//
//   pnpm red <test file> [-t <name>]
//
// "Before the fix" is where this branch left `next` (scripts/git.ts), in a
// temporary worktree.  Into it go the test file, every test helper it
// imports, directly or through other helpers, that this working tree
// changed or added since (files under a package's test/, and packages only
// tests use: listed under `devDependencies`, never under `dependencies`),
// and the changed files other than code in the test file's own test/
// folder, such as fixtures it reads.  Product code stays as it was.
//
// The test runs there and must fail; then it runs in this working tree and
// must pass, and at least one test that failed at the base must be one that
// passes here.  Both results print in a short form to quote, and the
// temporary worktree is removed however the run ends.  Exit codes:
//   0  the proof holds
//   1  it doesn't: nothing failed at the base, or the test fails here
//   2  inconclusive: the base couldn't install or load the test, or it
//      failed there for a missing file, module or export, not the bug
//  64  usage
//
// Each command, the base's install or one half's test run, is stopped
// after 10 minutes, and so is every process it started when red is
// interrupted; a half stopped by the limit reports so, with its log.  Both
// halves run in one slot of the machine's heavy-work limit (heavy.ts), taken
// first, so the wait for it counts toward no command's 10 minutes.
//
// A test that runs the real tools (`*.tools.test.ts`) runs both halves in
// the Linux dev sandbox through scripts/sbx-test.sh, since the real tools
// never run on a Mac.  The temporary worktree's path is fixed per checkout,
// so the sandbox reuses one folder and one install for it.

import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { osProgram } from "../packages/os/src/processes.ts";
import { git, nextBase } from "./git.ts";
import { realWorld, take } from "./heavy.ts";
import { launch } from "./launch.ts";

/** One half's tests, as vitest's JSON report gives them. */
export interface Outcome {
  readonly tests: ReadonlyArray<{
    readonly name: string;
    readonly status: string;
    readonly failure: string;
  }>;
  /** Why the file failed to load or collect, or a hook failed, when one did. */
  readonly broken: string | undefined;
}

/** The part of vitest's JSON report this reads. */
export interface Report {
  readonly testResults: ReadonlyArray<{
    readonly message?: string;
    readonly assertionResults: ReadonlyArray<{
      readonly title: string;
      readonly fullName?: string;
      readonly status: string;
      readonly failureMessages?: ReadonlyArray<string>;
    }>;
  }>;
}

const firstLine = (s: string) =>
  (s.split("\n").find((l) => l.trim() !== "") ?? "").trim().slice(0, 200);

export const outcome = (report: Report): Outcome => {
  const broken = report.testResults.find((r) => (r.message ?? "") !== "");
  return {
    tests: report.testResults.flatMap((r) =>
      r.assertionResults.map((a) => ({
        name: a.fullName ?? a.title,
        status: a.status,
        failure: firstLine(a.failureMessages?.[0] ?? ""),
      })),
    ),
    broken: broken === undefined ? undefined : firstLine(broken.message ?? ""),
  };
};

// A failure that says the base lacks something the test needs, not the fix,
// such as a fixture, a module or an export (vitest's own rewrite of an
// import names it `__vite_ssr_import_<n>__`).
const missing =
  /ENOENT|Cannot find (module|package)|does not provide an export named|Failed to (load|resolve)|__vite_ssr_import_\d+__\.\w+\)? is not a (function|constructor)/;

const say = (o: Outcome | string): string => {
  if (typeof o === "string") return o;
  if (o.broken !== undefined) return `the file failed to load or run its hooks: ${o.broken}`;
  const failed = o.tests.filter((t) => t.status === "failed");
  const ran = o.tests.filter((t) => t.status === "passed").length + failed.length;
  if (ran === 0) return "no test ran";
  const first = failed[0];
  return first === undefined
    ? `${ran} of ${ran} passed`
    : `${failed.length} of ${ran} failed, first "${first.name}": ${first.failure}`;
};

/**
 * Whether the two halves prove the fix: the exit code and the lines to
 * print, the last one the verdict.
 */
export const verdict = (
  red: Outcome | string,
  green: Outcome | string,
): { readonly code: 0 | 1 | 2; readonly lines: ReadonlyArray<string> } => {
  const shown = [`without the fix: ${say(red)}`, `with the fix:    ${say(green)}`];
  const end = (code: 0 | 1 | 2, why: string) => ({ code, lines: [...shown, why] });
  if (typeof red === "string" || red.broken !== undefined)
    return end(2, "inconclusive: the test couldn't run at the base");
  const redFailed = red.tests.filter((t) => t.status === "failed");
  const lacking = redFailed.find((t) => missing.test(t.failure));
  if (lacking !== undefined)
    return end(2, `inconclusive: "${lacking.name}" failed at the base for something it lacks`);
  if (typeof green === "string" || green.broken !== undefined)
    return end(1, "proof does NOT hold: the test doesn't run here");
  if (green.tests.some((t) => t.status === "failed") || green.tests.length === 0)
    return end(1, "proof does NOT hold: the test isn't green here");
  const passed = new Set(green.tests.filter((t) => t.status === "passed").map((t) => t.name));
  const proven = redFailed.filter((t) => passed.has(t.name)).map((t) => `"${t.name}"`);
  return proven.length === 0
    ? end(1, "proof does NOT hold: no test that failed at the base passes here")
    : end(0, `proof holds: red without the fix, green with it: ${proven.join(", ")}`);
};

/**
 * The repo-relative file an import names, if it is one of the workspace's:
 * relative, `@arroxy/<pkg>/<sub>` (its `./*` export, `src/<sub>.ts`) or a bare
 * `@arroxy/<pkg>` (its `.` export, else `src/index.ts`).
 */
export const resolveSpec = (
  from: string,
  spec: string,
  exists: (p: string) => boolean,
  manifest: (dir: string) => unknown,
): string | undefined => {
  const sub = /^@arroxy\/([^/]+)\/(.+)$/.exec(spec);
  const bare = /^@arroxy\/([^/]+)$/.exec(spec);
  const entry = (dir: string) => {
    const exp = (manifest(dir) as { exports?: Record<string, unknown> } | undefined)?.exports?.[
      "."
    ];
    const target =
      typeof exp === "string"
        ? exp
        : ((exp as { import?: string; default?: string } | undefined)?.import ??
          (exp as { default?: string } | undefined)?.default ??
          "./src/index.ts");
    return path.posix.join("packages", dir, target);
  };
  const p = spec.startsWith(".")
    ? path.posix.join(path.posix.dirname(from), spec)
    : sub !== null
      ? path.posix.join(
          "packages",
          sub[1] ?? "",
          "src",
          sub[2]?.endsWith(".ts") ? sub[2] : `${sub[2]}.ts`,
        )
      : bare !== null
        ? entry(bare[1] ?? "")
        : undefined;
  return p !== undefined && exists(p) ? p : undefined;
};

/**
 * Runs `cmd` in `cwd` with its stdout and stderr written to `log`, and
 * resolves once its output closes, with its exit code and its stdout.
 * Aborting `signal` kills it and every process it started that hasn't left
 * its tree: on Windows with `taskkill /T`, since cmd.exe runs the command;
 * elsewhere as its own process group.  The kill is done when the abort
 * returns, so a caller may exit right after.
 */
export const run = (
  cmd: string,
  args: ReadonlyArray<string>,
  cwd: string,
  log: string,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ readonly code: number; readonly stdout: string }> =>
  new Promise((done) => {
    const out = fs.openSync(log, "w");
    const l = launch(cmd, args);
    const child = spawn(l.file, l.args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", out],
      shell: l.shell,
      ...(process.platform === "win32" ? {} : { detached: true }),
    });
    const stop = () => {
      if (child.pid === undefined) return;
      if (process.platform === "win32")
        spawnSync(osProgram("taskkill"), ["/T", "/F", "/PID", String(child.pid)], {
          windowsHide: true,
          stdio: "ignore",
        });
      else
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // the whole group has exited
        }
    };
    signal.addEventListener("abort", stop, { once: true });
    let stdout = "";
    child.stdout?.on("data", (d: Buffer) => {
      stdout += d.toString();
      fs.writeSync(out, d);
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", stop);
      fs.closeSync(out);
      done({ code: code ?? 1, stdout });
    });
  });

// How long one command may run: an install, or one half's test file.  Far
// past any real run, which vitest's own limits on each test and hook bound;
// only a hang reaches it.
const LIMIT_MS = 10 * 60_000;

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { t: { type: "string", short: "t" } },
  });
  const root = git(["rev-parse", "--show-toplevel"]).trim();
  const target = positionals[0];
  if (target === undefined || positionals.length > 1) {
    console.error("usage: pnpm red <test file> [-t <name>]");
    process.exit(64);
  }
  const file = path.relative(root, path.resolve(process.env["INIT_CWD"] ?? process.cwd(), target));
  if (!fs.existsSync(path.join(root, file))) {
    console.error(`no such test file: ${file}`);
    process.exit(64);
  }
  const inSandbox = file.endsWith(".tools.test.ts");
  const base = nextBase("HEAD", root);
  const id = crypto.createHash("sha256").update(root).digest("hex").slice(0, 8);
  const temp = path.join(os.tmpdir(), `arroxy-red-${id}`);
  const logs = (half: string) => path.join(os.tmpdir(), `arroxy-red-${id}-${half}.log`);
  const manifest = (dir: string): unknown => {
    const p = path.join(root, "packages", dir, "package.json");
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : undefined;
  };

  // Workspace packages that exist only for tests, such as the fixture site:
  // each says so with `"testSupport": true` in its own package.json.  Their
  // changed files are copied to the base like test helpers; every other
  // package is product code, which must stay as the base has it.
  const testOnly = (): Set<string> =>
    new Set(
      fs.readdirSync(path.join(root, "packages")).filter((dir) => {
        const m = manifest(dir) as { readonly testSupport?: unknown } | undefined;
        return m?.testSupport === true;
      }),
    );

  // The test file, the changed helpers it reaches through imports, and the
  // changed files other than code in its own test/ folder.
  const toCopy = (): Array<string> => {
    const changed = [
      ...git(["diff", "--name-only", "-z", base], root).split("\0"),
      ...git(["ls-files", "--others", "--exclude-standard", "-z"], root).split("\0"),
    ].filter((p) => p !== "" && fs.existsSync(path.join(root, p)));
    const support = testOnly();
    const isHelper = (p: string) => {
      const [top, pkg, dir] = p.split("/");
      return top === "packages" && (dir === "test" || support.has(pkg ?? ""));
    };
    const exists = (p: string) => fs.existsSync(path.join(root, p));
    const seen = new Set([file]);
    const queue = [file];
    for (let f = queue.shift(); f !== undefined; f = queue.shift()) {
      const src = fs.readFileSync(path.join(root, f), "utf8");
      for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
        const p = resolveSpec(f, m[1] ?? "", exists, manifest);
        if (p === undefined || seen.has(p) || !isHelper(p)) continue;
        seen.add(p);
        queue.push(p);
      }
    }
    const folder = `${file.split("/").slice(0, 3).join("/")}/`;
    const fixtures = changed.filter(
      (p) => file.startsWith("packages/") && p.startsWith(folder) && !/\.[cm]?[jt]sx?$/.test(p),
    );
    return [
      ...new Set([...[...seen].filter((p) => p === file || changed.includes(p)), ...fixtures]),
    ];
  };

  const removeTemp = () => {
    try {
      git(["worktree", "remove", "--force", temp], root);
    } catch {
      fs.rmSync(temp, { recursive: true, force: true });
      git(["worktree", "prune"], root);
    }
  };

  // Runs one command, killed when this run is interrupted or after
  // LIMIT_MS; undefined when the limit killed it.
  const interrupted = new AbortController();
  const bounded = async (
    cmd: string,
    args: ReadonlyArray<string>,
    cwd: string,
    log: string,
  ): Promise<{ readonly code: number; readonly stdout: string } | undefined> => {
    const limit = AbortSignal.timeout(LIMIT_MS);
    const done = await run(cmd, args, cwd, log, AbortSignal.any([interrupted.signal, limit]));
    return limit.aborted ? undefined : done;
  };
  const tooLong = (what: string, log: string) =>
    `${what} ran past ${LIMIT_MS / 60_000} minutes and was stopped; its output is in ${log}`;

  // Runs the test in `cwd` and reads vitest's JSON report, which in the
  // sandbox comes back on stdout.
  const runTest = async (cwd: string, half: string): Promise<Outcome | string> => {
    const vitest = ["vitest", "run", file, ...(values.t === undefined ? [] : ["-t", values.t])];
    const report = path.join(os.tmpdir(), `arroxy-red-${id}-${half}.json`);
    fs.rmSync(report, { force: true });
    const ran = inSandbox
      ? await bounded(
          "sh",
          [
            path.join(root, "scripts/sbx-test.sh"),
            "--",
            "sh",
            "-c",
            'r=$(mktemp); npx "$@" --reporter=json --outputFile="$r" >&2; s=$?; cat "$r"; rm -f "$r"; exit $s',
            "_",
            ...vitest,
          ],
          cwd,
          logs(half),
        )
      : await bounded(
          "npx",
          [...vitest, "--reporter=json", `--outputFile=${report}`],
          cwd,
          logs(half),
        );
    if (ran === undefined) return tooLong("vitest", logs(half));
    const { stdout } = ran;
    const json = inSandbox
      ? stdout.slice(stdout.indexOf("{"))
      : fs.existsSync(report)
        ? fs.readFileSync(report, "utf8")
        : "";
    fs.rmSync(report, { force: true });
    try {
      const got = outcome(JSON.parse(json) as Report);
      // Such as a file this machine's runs leave out (vitest.config.ts).
      return got.tests.length === 0 && got.broken === undefined
        ? `no test ran; vitest's output is in ${logs(half)}`
        : got;
    } catch {
      return `vitest gave no report; its output is in ${logs(half)}`;
    }
  };

  const atBase = async (): Promise<Outcome | string> => {
    removeTemp();
    git(["worktree", "add", "--detach", temp, base], root);
    const copied = toCopy();
    for (const p of copied) {
      fs.mkdirSync(path.dirname(path.join(temp, p)), { recursive: true });
      fs.copyFileSync(path.join(root, p), path.join(temp, p));
    }
    console.log(`copied into the base: ${copied.join(", ")}`);
    if (!inSandbox) {
      const install = await bounded(
        "pnpm",
        ["install", "--frozen-lockfile", "--prefer-offline"],
        temp,
        logs("install"),
      );
      if (install === undefined) return tooLong("pnpm install", logs("install"));
      if (install.code !== 0) return `pnpm install failed; its output is in ${logs("install")}`;
    }
    return runTest(temp, "red");
  };

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => {
      interrupted.abort();
      removeTemp();
      process.exit(130);
    });

  const name = values.t === undefined ? "" : ` -t ${JSON.stringify(values.t)}`;
  console.log(
    `pnpm red ${file}${name}${inSandbox ? " (in the dev sandbox)" : ""}, base ${base.slice(0, 10)}`,
  );
  const untouched =
    git(["diff", "--name-only", base, "--", file], root).trim() === "" &&
    git(["ls-files", "--others", "--", file], root).trim() === "";
  if (untouched) console.log(`note: ${file} is the same at the base as here`);
  // One test file has one worker; a window or a package is more work than that.
  const small =
    !file.startsWith("packages/renderer/test/screens/") &&
    !/\.(journey|package)\.test\.ts$/.test(file);
  await take(realWorld(), `red ${file}`, { small });
  let red: Outcome | string;
  try {
    red = await atBase();
  } finally {
    removeTemp();
  }
  const { code, lines } = verdict(red, await runTest(root, "green"));
  for (const line of lines) console.log(line);
  process.exitCode = code;
};

if (path.resolve(process.argv[1] ?? "") === import.meta.filename) await main();
