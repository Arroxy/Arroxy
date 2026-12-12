// A clean machine as the gate reaches it, through the config's argv
// for each act (`config.ts`).  Files go into one work folder in the SSH
// user's home, `WORK`, and everything the gate does there is a script file
// in it, run by the machine's shell as `packages/shell/package/install.ts`
// runs its scripts (`scriptCommand`): by `-File` on Windows, never as an
// encoded command, which cmd's 8191-character line cuts.  So a command
// line holds only quoted words, which read the same in bash, and on
// Windows in cmd and PowerShell alike, whichever sshd starts.

import { spawn as spawnChild, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type Script, scriptCommand } from "../../packages/shell/package/install.ts";
import type { MachineConfig } from "./config.ts";

/** The work folder, relative to the SSH user's home, where the scripts run. */
export const WORK = "arroxy-gate";

/** The remote path of `name` in the work folder, as scripts on the machine take it. */
export const inWork = (name: string) => `${WORK}/${name}`;

/**
 * One clean machine.  Each act throws when it fails, with what the
 * machine said.
 */
export interface Machine {
  /** `bash` on Linux and macOS, `powershell` on Windows: the shell its scripts are for. */
  readonly shell: Script["shell"];
  /** Marks it as the gate's under `mark`; throws, naming the holder, when anyone else holds it. */
  readonly hold: (mark: string) => void;
  /** Rolls it back to its clean state and starts it. */
  readonly fresh: () => void;
  /**
   * Rolls it back, stops it and unmarks it, when `mark` holds it; held
   * under another mark, throws, naming the holder, and touches nothing.
   */
  readonly release: (mark: string) => void;
  /** Copies local `files` into the work folder, under their own names. */
  readonly put: (files: ReadonlyArray<string>) => void;
  /** Runs `file`, a script put on the machine, with `args`; its stdout, throwing on a non-zero exit. */
  readonly run: (file: string, args: ReadonlyArray<string>) => string;
  /**
   * Runs `file` as `run` does, answering its exit code and what it printed,
   * stdout then stderr, rather than throwing on a non-zero exit.
   */
  readonly attempt: (file: string, args: ReadonlyArray<string>) => Attempt;
  /**
   * Starts `file`, a script put on the machine, with `args`, and leaves it
   * running while the gate goes on, as a server on the machine: `stop` ends
   * the connection it runs over, which ends it where the machine's shell
   * does, and the machine's release ends it for good.
   */
  readonly start: (file: string, args: ReadonlyArray<string>) => Started;
  /** A file's sha256, in lowercase hex. */
  readonly sha256: (file: string) => string;
  /** A file's text, as UTF-8. */
  readonly read: (file: string) => string;
}

/** A script left running on a machine. */
export interface Started {
  readonly stop: () => void;
  /** Once it has ended, how and what it said on stderr; `undefined` while it runs. */
  readonly failed: () => string | undefined;
}

/** A script's exit code and its output, stdout then stderr. */
export interface Attempt {
  readonly code: number;
  readonly output: string;
}

/** The last lines of `output`, at most 20, for an error to show. */
export const tail = (output: string) => output.trim().split("\n").slice(-20).join("\n");

// The machine's own helpers, put beside every copy.
const HELPERS = {
  bash: {
    sha256: [
      "set -eu",
      'if command -v sha256sum >/dev/null; then sha256sum -- "$1"; else shasum -a 256 -- "$1"; fi | cut -d" " -f1',
    ],
    read: ["set -eu", 'cat -- "$1"'],
  },
  powershell: {
    sha256: [
      "$ErrorActionPreference = 'Stop'",
      "(Get-FileHash -LiteralPath ([IO.Path]::GetFullPath($args[0])) -Algorithm SHA256).Hash.ToLowerInvariant()",
    ],
    read: [
      "$ErrorActionPreference = 'Stop'",
      "$b = [IO.File]::ReadAllBytes([IO.Path]::GetFullPath($args[0]))",
      "$o = [Console]::OpenStandardOutput()",
      "$o.Write($b, 0, $b.Length)",
      "$o.Flush()",
    ],
  },
} as const;

const helper = (shell: Machine["shell"], name: keyof (typeof HELPERS)["bash"]) =>
  `gate-${name}.${shell === "bash" ? "sh" : "ps1"}`;

/** `text` as one word of a command line the machine's shell reads. */
const quote = (shell: Machine["shell"], text: string): string => {
  if (shell === "bash") return `'${text.replaceAll("'", "'\\''")}'`;
  // cmd and PowerShell both take a double-quoted word as it is, but for
  // these, which each expands or escapes in its own way.
  if (/["$%`\n\r]/.test(text) || text.endsWith("\\"))
    throw new Error(`${JSON.stringify(text)} can't be passed to a Windows machine over SSH`);
  return `"${text}"`;
};

interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const spawn = (argv: ReadonlyArray<string>, args: ReadonlyArray<string>): Ran => {
  const [command = "", ...rest] = argv;
  const r = spawnSync(command, [...rest, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.error !== undefined) throw new Error(`${command}: ${r.error.message}`);
  return {
    code: r.status ?? -1,
    stdout: r.stdout.replaceAll("\r\n", "\n"),
    stderr: r.stderr.replaceAll("\r\n", "\n"),
  };
};

const ok = (r: Ran, what: string): string => {
  if (r.code === 0) return r.stdout;
  const said = tail(r.stderr.trim() || r.stdout);
  throw new Error(`${what} exited ${r.code}${said === "" ? "" : `: ${said}`}`);
};

/** Machine `name` (`<os>-<arch>`), reached through `config`'s argv. */
export const machineOf = (name: string, config: MachineConfig): Machine => {
  const shell = name.startsWith("win-") ? "powershell" : "bash";
  const script = (file: string, args: ReadonlyArray<string>) =>
    spawn(config.ssh, [...scriptCommand(shell), ...[file, ...args].map((w) => quote(shell, w))]);
  const run = (file: string, args: ReadonlyArray<string>) =>
    ok(script(file, args), `${path.posix.basename(file)} on ${name}`);
  return {
    shell,
    hold: (mark) => void ok(spawn(config.hold, [mark]), `holding ${name}`),
    fresh: () => void ok(spawn(config.fresh, []), `making ${name} fresh`),
    release: (mark) => void ok(spawn(config.release, [mark]), `releasing ${name}`),
    put: (files) => {
      const local = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gate-put-"));
      try {
        const folder = path.join(local, WORK);
        fs.mkdirSync(folder);
        for (const f of files)
          fs.copyFileSync(f, path.join(folder, path.basename(f)), fs.constants.COPYFILE_FICLONE);
        for (const [which, lines] of Object.entries(HELPERS[shell]))
          fs.writeFileSync(
            path.join(folder, helper(shell, which as keyof (typeof HELPERS)["bash"])),
            `${lines.join("\n")}\n`,
          );
        ok(spawn(config.copy, [folder, "."]), `copying to ${name}`);
      } finally {
        fs.rmSync(local, { recursive: true, force: true });
      }
    },
    run,
    start: (file, args) => {
      const [command = "", ...rest] = config.ssh;
      const words = [...scriptCommand(shell), ...[file, ...args].map((w) => quote(shell, w))];
      const child = spawnChild(command, [...rest, ...words], {
        stdio: ["pipe", "ignore", "pipe"],
      });
      let said = "";
      let ended: string | undefined;
      child.stderr?.on("data", (d: Buffer) => (said += String(d)));
      child.on("error", (e) => (ended = `couldn't start: ${e.message}`));
      child.on(
        "exit",
        (code) => (ended = `exited ${String(code)}${said.trim() === "" ? "" : `: ${tail(said)}`}`),
      );
      return {
        stop: () => {
          child.stdin?.end();
          child.kill();
        },
        failed: () => ended,
      };
    },
    attempt: (file, args) => {
      const r = script(file, args);
      return { code: r.code, output: r.stdout + r.stderr };
    },
    sha256: (file) => {
      const hash = run(inWork(helper(shell, "sha256")), [file]).trim();
      if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error(`${name} hashed ${file} as ${hash}`);
      return hash;
    },
    read: (file) => run(inWork(helper(shell, "read")), [file]),
  };
};
