// The gate runner's local config: everything about the machines it runs on
// and where it keeps things, which the repo never names.  It is read from
// `$ARROXY_GATE_CONFIG`, else `~/.config/arroxy-gate/config.json`:
//
//   {
//     "records": "<the notes folder release records go in>",
//     "vault": { "workTree": "<the notes' folder>", "gitDir": "<their git folder>" },
//     "store": "<a local folder for builds, bundles and reports>",
//     "serve": { "port": 8790 },
//     "link": "<the link a release's journey downloads>",
//     "reporting": {
//       "reports": "<where a release's app sends usage reports>",
//       "feedback": "<where it sends feedback>"
//     },
//     "machines": {
//       "win-x64": {
//         "ssh": ["ssh", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", "gate@win-x64"],
//         "copy": ["machine-copy", "win-x64"],
//         "hold": ["machine-hold", "win-x64"],
//         "fresh": ["machine-fresh", "win-x64"],
//         "release": ["machine-release", "win-x64"]
//       }
//     }
//   }
//
// `link` is what a real candidate's journey downloads on each clean machine
// with the tools its package carries (steps 2, 3 and 4); a dry run's
// packages carry none, so it needs none.  The machines must reach the
// link's site and the tools hosts the published list names.  It carries
// no `%` (a Windows machine's command line can't), so no percent-encoding.
// Its address stays here: the repo never names it.
//
// `reporting` is the addresses a release's packages must hold
// (`carried.ts`), as its build's repository variables give them; a dry
// run's packages hold none, so it needs none.
//
// `records` lies inside `vault.workTree`, whose history `vault.gitDir`
// keeps, so every append is a commit and a hand edit shows.
//
// `machines` are the clean machines step 2 installs packages on, keyed
// `<os>-<arch>` as the package table names them (`win-x64`,
// `linux-x64`).  Each act is an argv the runner appends its arguments to,
// and fails by exiting non-zero:
//
//   ssh + a remote command     runs it in the SSH user's home folder;
//                              Windows' sshd may start cmd or PowerShell,
//                              and the runner's commands read the same in both.
//                              The runner waits on it without a limit, so
//                              ssh's own keepalive (`ServerAliveInterval`)
//                              must end a connection to a machine that died
//   copy + local paths + a remote folder
//                              copies each, folders whole, into that
//                              folder, relative to the SSH user's home
//   hold + a mark              tests that no one holds the machine and
//                              marks it as the gate's in one act; run again
//                              with the same mark it succeeds; held by
//                              anyone else, it fails, its output naming them
//   fresh                      stops it, rolls it back to its clean state
//                              and starts it, returning once SSH answers
//   release + the hold's mark  rolls it back, stops it and takes the mark
//                              off, leaving it as it was found; held under
//                              another mark, it fails, naming the holder,
//                              and touches nothing, so one session's
//                              release never frees another's hold; on a
//                              machine no one holds, it succeeds and
//                              changes nothing
//
// A Linux machine's clean state has the SSH user logged in to a desktop
// session, as automatic login does: the journey runs the app there, since
// a bare SSH session has no display.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Carried } from "./carried.ts";

export interface Config {
  readonly records: string;
  readonly vault: { readonly workTree: string; readonly gitDir: string };
  readonly store: string;
  readonly serve: { readonly port: number };
  /** The link a real candidate's journey downloads; none when the config names none. */
  readonly link?: string;
  /** The addresses a release's packages must hold; none when the config names none. */
  readonly reporting?: Carried;
  /** The clean machines, by `<os>-<arch>`; none when the config names none. */
  readonly machines: Readonly<Record<string, MachineConfig>>;
}

/** One clean machine's acts, as the header says. */
export interface MachineConfig {
  readonly ssh: ReadonlyArray<string>;
  readonly copy: ReadonlyArray<string>;
  readonly hold: ReadonlyArray<string>;
  readonly fresh: ReadonlyArray<string>;
  readonly release: ReadonlyArray<string>;
}

export const configPath = (env = process.env): string =>
  env.ARROXY_GATE_CONFIG ?? path.join(os.homedir(), ".config", "arroxy-gate", "config.json");

/** The config at `file`; throws, saying what is missing or wrong. */
export const readConfig = (file = configPath()): Config => {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`the gate's config ${file} can't be read: ${(e as Error).message}`);
  }
  const at = (p: string): unknown =>
    p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], raw);
  const folder = (p: string): string => {
    const v = at(p);
    if (
      typeof v !== "string" ||
      !path.isAbsolute(v) ||
      !fs.statSync(v, { throwIfNoEntry: false })?.isDirectory()
    )
      throw new Error(`the gate's config ${file}: ${p} must be an existing folder's absolute path`);
    return v;
  };
  const config: Config = {
    records: folder("records"),
    vault: { workTree: folder("vault.workTree"), gitDir: folder("vault.gitDir") },
    store: folder("store"),
    serve: { port: Number(at("serve.port")) },
    machines: machines(file, at("machines")),
    ...link(file, at("link")),
    ...reporting(file, at("reporting")),
  };
  if (path.relative(config.vault.workTree, config.records).startsWith(".."))
    throw new Error(`the gate's config ${file}: records must lie inside vault.workTree`);
  if (!Number.isInteger(config.serve.port))
    throw new Error(`the gate's config ${file}: serve needs a port`);
  return config;
};

/**
 * The `link`, as a field to spread; a word a Windows machine's SSH command
 * line can't carry (`quote` in `machine.ts`) is refused here, not mid-run.
 */
const link = (file: string, raw: unknown): { readonly link?: string } => {
  if (raw === undefined) return {};
  if (typeof raw !== "string" || !/^https?:\/\/[^\s"$%`]+[^\s"$%`\\]$/.test(raw))
    throw new Error(
      `the gate's config ${file}: link must be an http or https address without spaces, quotes, $, %, a backtick or a final backslash`,
    );
  return { link: raw };
};

/** The `reporting` addresses, as a field to spread; both, or it is refused. */
const reporting = (file: string, raw: unknown): { readonly reporting?: Carried } => {
  if (raw === undefined) return {};
  const { reports, feedback } = (raw ?? {}) as { readonly [k: string]: unknown };
  const https = (v: unknown): v is string => typeof v === "string" && /^https:\/\/\S+$/.test(v);
  if (!https(reports) || !https(feedback))
    throw new Error(
      `the gate's config ${file}: reporting must name reports and feedback, each an https address`,
    );
  return { reporting: { reports, feedback } };
};

const machines = (file: string, raw: unknown): Readonly<Record<string, MachineConfig>> => {
  if (raw === undefined) return {};
  if (typeof raw !== "object" || raw === null)
    throw new Error(`the gate's config ${file}: machines must be an object`);
  return Object.fromEntries(
    Object.entries(raw).map(([name, m]) => {
      if (!/^(win|linux|mac)-(x64|arm64)$/.test(name))
        throw new Error(`the gate's config ${file}: machine ${name} isn't named <os>-<arch>`);
      const act = (a: keyof MachineConfig): ReadonlyArray<string> => {
        const v = (m as Record<string, unknown> | null)?.[a];
        if (!Array.isArray(v) || v.length === 0 || !v.every((w) => typeof w === "string"))
          throw new Error(`the gate's config ${file}: machines.${name}.${a} must be an argv`);
        return v as ReadonlyArray<string>;
      };
      const config: MachineConfig = {
        ssh: act("ssh"),
        copy: act("copy"),
        hold: act("hold"),
        fresh: act("fresh"),
        release: act("release"),
      };
      return [name, config];
    }),
  );
};
