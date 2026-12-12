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

/**
 * `program` and `args` as `spawn` takes them.  On Windows cmd.exe runs the
 * whole command, each word quoted, the program's too, whose path may hold a
 * space; elsewhere the program runs as itself, with no shell.
 */
export const launch = (program: string, args: ReadonlyArray<string>): Launch =>
  process.platform === "win32"
    ? {
        file: [program, ...args].map((a) => `"${a.replaceAll('"', '""')}"`).join(" "),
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
