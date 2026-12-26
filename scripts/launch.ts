// How scripts start a program with child_process, where Windows differs:
// `pnpm`, `npm` and `npx` are `.cmd` files there, which only a shell runs, so
// a bare `spawn("pnpm", …)` fails with ENOENT on the one OS no one tests it
// on.  Every call that starts one of them goes through `launch` or
// `pnpmSync`; `pnpm launch-check` (part of `check:static`) refuses a direct
// call.

import { spawnSync, type SpawnSyncReturns } from "node:child_process";

/** The arguments for `spawn`, `spawnSync` or `execFileSync`: the file, its arguments and whether a shell runs it. */
export interface Launch {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
  readonly shell: boolean;
}

const quoted = (word: string) => `"${word.replaceAll('"', '""')}"`;

/**
 * `program` and `args` as `spawn` takes them.  On Windows cmd.exe runs the
 * whole command, each argument quoted, and the program where it is a path,
 * which may hold a space: a `.cmd` found on the PATH by a quoted name reads
 * its own folder (`%~dp0`) as the current one, so pnpm's for a package's
 * program finds nothing to run.  Elsewhere the program runs as itself, with
 * no shell.
 */
export const launch = (program: string, args: ReadonlyArray<string>): Launch =>
  process.platform === "win32"
    ? {
        file: [
          /^[\w.@-]+$/.test(program) ? program : quoted(program),
          ...args.map((a) => quoted(a)),
        ].join(" "),
        args: [],
        shell: true,
      }
    : { file: program, args, shell: false };

/** `pnpm <args>` run to its end in `cwd`, its output read as text. */
export const pnpmSync = (
  args: ReadonlyArray<string>,
  cwd: string,
  options: { readonly timeout?: number } = {},
): SpawnSyncReturns<string> => {
  const l = launch("pnpm", args);
  return spawnSync(l.file, l.args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    shell: l.shell,
    ...options,
  });
};
