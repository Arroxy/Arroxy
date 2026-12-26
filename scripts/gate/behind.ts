// Whether a release would ship something behind: an Electron older than the
// newest its makers have out, or a package with a known hole.  Websites open
// inside Arroxy, so an old Chromium is an open door, and nothing else notices
// one: a pin that is never moved passes every test.
//
// It reads a commit's own pin and lockfile, and npm.  The lockfile's packages
// for development are left out.  Of those only little ships: Electron, whose
// version is looked at instead, the style sheets of the window's libraries and
// the packager's own installer parts.  Of the tools the app downloads, only
// the ones built from this repo's packages are in the lockfile, and a fix
// there reaches no one until the tool is published again; nothing here speaks
// for yt-dlp, FFmpeg or gallery-dl.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { git } from "../git.ts";
import { pnpmSync } from "../launch.ts";
import { compareVersions } from "../tools/versions.ts";

/** One thing that is behind. */
export interface Behind {
  /** The word a reason for shipping it anyway must hold (`openBehind`): the version to take, or the hole's id. */
  readonly name: string;
  /** On one line, as the record keeps it. */
  readonly said: string;
}

/**
 * How long a version is out before a release wants it: the install delay,
 * which keeps younger ones off the maintainer's machines.
 */
export const DELAY_DAYS = 7;

const major = (version: string) => version.split(".")[0];

/**
 * What of Electron `pin` is behind at `now` (ms), with `published` each
 * version's time on npm: the newest stable version out for `DELAY_DAYS`, and,
 * when that is of a newer major, the newest of the pin's own too, so a reason
 * to stay on the old major doesn't hide its fixes.
 */
export const electronBehind = (
  pin: string,
  published: Readonly<Record<string, string>>,
  now: number,
): ReadonlyArray<Behind> => {
  const days = (v: string) => Math.floor((now - Date.parse(published[v] ?? "")) / 86_400_000);
  const ripe = Object.keys(published)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && days(v) >= DELAY_DAYS)
    .sort(compareVersions);
  const newest = ripe.at(-1);
  if (newest === undefined) throw new Error("npm names no stable version of Electron");
  const own = ripe.filter((v) => major(v) === major(pin)).at(-1);
  return [...new Set([own ?? newest, newest])]
    .filter((v) => compareVersions(v, pin) > 0)
    .map((v) => ({
      name: v,
      said: `Electron is ${pin}, and ${v} has been out for ${days(v)} days${major(v) === major(pin) ? "" : ", a new major version"}`,
    }));
};

/** This repo's packages that ship as a tool the app downloads, by the folder the audit's paths start with. */
const TOOLS: Readonly<Record<string, string>> = { packages__bgutils: "bgutils" };

/** What `paths`, an audit's, ship in, with what a fix takes beyond the lockfile. */
const shipsThrough = (paths: ReadonlyArray<string>): string => {
  const tools = [...new Set(paths.map((p) => TOOLS[p.split(">")[0] ?? ""]))];
  const again = tools
    .filter((t) => t !== undefined)
    .map((t) => `; the ${t} tool must also be published again, whatever the lockfile says`);
  return `${paths[0] ?? "an unnamed package"}${again.join("")}`;
};

/**
 * The known holes in what ships, from `pnpm audit --prod --json`'s answer;
 * throws when it looked at nothing, or counts more than it names, as it does
 * when pnpm's settings ignore one.
 */
export const knownHoles = (audit: unknown): ReadonlyArray<Behind> => {
  const { advisories, metadata } = (audit ?? {}) as {
    readonly advisories?: Readonly<
      Record<
        string,
        {
          readonly module_name: string;
          readonly severity: string;
          readonly title: string;
          readonly patched_versions?: string;
          readonly github_advisory_id: string;
          readonly findings: ReadonlyArray<{
            readonly version: string;
            readonly paths: ReadonlyArray<string>;
          }>;
        }
      >
    >;
    readonly metadata?: {
      readonly totalDependencies?: number;
      readonly vulnerabilities?: Readonly<Record<string, number>>;
    };
  };
  if (advisories === undefined || !((metadata?.totalDependencies ?? 0) > 0))
    throw new Error("pnpm audit looked at no package");
  const found = Object.values(advisories);
  const counted = Object.values(metadata?.vulnerabilities ?? {}).reduce((a, b) => a + b, 0);
  if (counted > found.length)
    throw new Error(
      `pnpm audit counts ${counted} known holes and names ${found.length}: take out what hides one in pnpm's settings`,
    );
  return found.map((a) => ({
    name: a.github_advisory_id,
    said: `${a.module_name} ${[...new Set(a.findings.map((f) => f.version))].join(", ")} has a known hole, ${a.github_advisory_id} (${a.severity}: ${a.title}), ${a.patched_versions === undefined ? "with no fix named" : `fixed in ${a.patched_versions}`}; it ships through ${shipsThrough(a.findings.flatMap((f) => f.paths))}`.replaceAll(
      /\s+/g,
      " ",
    ),
  }));
};

/** pnpm's JSON answer to `args`, asked in `folder`; an audit that finds holes exits 1 with one too. */
const pnpm = (args: ReadonlyArray<string>, folder: string): unknown => {
  const out = pnpmSync([...args, "--json"], folder, { timeout: 60_000 });
  let answer: { readonly error?: { readonly message?: string } } | undefined;
  try {
    answer = JSON.parse(out.stdout);
  } catch {
    // Said below, in pnpm's own words.
  }
  if (answer === undefined || answer.error !== undefined)
    throw new Error(
      `pnpm ${args[0]} gave no answer: ${answer?.error?.message ?? out.error?.message ?? `${out.stderr}${out.stdout}`}`,
    );
  return answer;
};

/** What `look` finds, or, when it can't tell, that as one thing behind, named `unasked`. */
const asked = (unasked: string, look: () => ReadonlyArray<Behind>): ReadonlyArray<Behind> => {
  try {
    return look();
  } catch (e) {
    const why = (e as Error).message.replaceAll(/\s+/g, " ").trim();
    return [{ name: unasked, said: `nothing is known (${unasked}): ${why}` }];
  }
};

/**
 * What a release of `commit` of the repo `root` would ship behind; none when
 * it is up to date.  A question npm gave no answer to is itself one, named
 * `electron-unasked` or `holes-unasked`.
 */
export const behind = (root: string, commit: string, now: number): ReadonlyArray<Behind> => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-behind-"));
  try {
    // All pnpm needs of a commit to tell what it installs.
    for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"])
      fs.writeFileSync(path.join(folder, file), git(["show", `${commit}:${file}`], root));
    return [
      ...asked("electron-unasked", () => {
        const pin = /^ {2}electron: (\d+\.\d+\.\d+)$/m.exec(
          fs.readFileSync(path.join(folder, "pnpm-workspace.yaml"), "utf8"),
        )?.[1];
        if (pin === undefined)
          throw new Error("pnpm-workspace.yaml pins Electron to no one version");
        const { versions, time } = pnpm(["view", "electron", "versions", "time"], folder) as {
          readonly versions: ReadonlyArray<string>;
          readonly time: Readonly<Record<string, string>>;
        };
        // `time` also names versions taken back, which `versions` doesn't.
        return electronBehind(
          pin,
          Object.fromEntries(versions.map((v) => [v, time[v] ?? ""])),
          now,
        );
      }),
      ...asked("holes-unasked", () => knownHoles(pnpm(["audit", "--prod"], folder))),
    ];
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
};

/** Whether `reason` holds `name` as a word of its own. */
const names = (reason: string, name: string): boolean =>
  new RegExp(`(?<![\\w.-])${name.replaceAll(".", "\\.")}(?![\\w-]|\\.\\w)`).test(reason);

/**
 * Whether a candidate that ships what is `behind` opens, given the reason
 * `despite` (`gate open --despite`): the lines to say; why it is `refused`, for
 * a release whose reason doesn't name each thing, so that one given for
 * today's can't pass tomorrow's unseen; and what the record keeps of a release
 * let through.  A dry run opens whatever is behind.
 */
export const openBehind = (
  behind: ReadonlyArray<Behind>,
  despite: string | undefined,
  dryRun: boolean,
): {
  readonly say: ReadonlyArray<string>;
  readonly refused?: string;
  readonly record?: { readonly said: string; readonly despite: string };
} => {
  if (behind.length === 0) return { say: [] };
  if (dryRun)
    return { say: behind.map((b) => `behind, which a release is refused for: ${b.said}`) };
  const left = behind.filter((b) => !names(despite ?? "", b.name));
  if (left.length > 0)
    return {
      say: [],
      refused: `a release ships nothing behind:\n${left.map((b) => `  ${b.said}`).join("\n")}\nUpdate it first, or say why not with --despite "<why>", which names ${left.map((b) => b.name).join(" and ")}`,
    };
  return {
    say: behind.map((b) => `behind, let through by --despite: ${b.said}`),
    record: { said: behind.map((b) => b.said).join("; "), despite: despite ?? "" },
  };
};
