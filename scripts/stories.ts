// The queue's made-up stories (packages/core/test/simulation), thousands of
// them: more than a landing has time for.  They gate no landing: they are meant
// for a night, and for the time before a release.
//
//   pnpm stories <seeds or crashes> [--minutes <n>] [--as-many]
//       plays them here, several at a time, and says which broke a promise, with
//       a shorter story for the first of each.  Past its minutes (60, unless
//       said) it starts no more.  Exits 1 when a story broke, when none was
//       played, or, without --as-many, when its minutes left some unplayed
//   pnpm stories [<seeds>] [--minutes <n>] --on <branch>
//       has a Linux machine of Forgejo's do so at the branch's tip there
//       (stories.yml), with no seeds named on as many as it can of some no run
//       had before, and says how to wait for it.  It plays about 2,000 an hour,
//       which is the most one run is given: for more, start several
//
// `crashes` in place of seeds plays the short stories of crashes.ts, each
// stopped after every write its database keeps and every file it changes: some
// 3,500, in half an hour at most on one of those machines.
//
// Seeds are written as in 1-4000 or 1-15,17-200, which leaves 16 out: one
// that breaks for a fault already known.  A seed's story is the same on every
// machine, until the stories themselves are made another way (story.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { stopsOf, wholes } from "../packages/core/test/simulation/crashes.ts";
import { seedsIn } from "../packages/core/test/simulation/seeds.ts";
import { forgejoApi } from "./ci-wait.ts";
import { realWorld, take } from "./heavy.ts";
import { run } from "./red.ts";

// What is written in place of seeds for a stop after each change (crashes.ts).
const CRASHES = "crashes";
const TEST = "packages/core/test/simulation/simulation.test.ts";
// What one process plays before the next takes over: long enough that its start
// costs little, short enough that a run ends soon after its minutes.
const AT_ONCE = 20;
// A shorter story is sought for one seed of each promise broken, of this many at most.
const TOLD = 12;
// Of how many it says what was seen, and names in the last lines.
const SEEN = 5;
// One is sought for 200 s (simulation.test.ts), and then played twice more.  A
// process that takes longer is stopped: a story that never lets go of the
// thread is past every limit of its own.
const LIMIT_MS = 6 * 60_000;
// How long past its minutes a run still begins to seek one.
const SEEKS_MS = 5 * 60_000;
// With both of these on top, within what stories.yml gives the job, and
// `pnpm ci-wait` waits for one.
const MOST_MINUTES = 60;
// What a red run's report shows begins here (stories.yml), and it is cut to a
// few thousand letters from its end (ci-gate.ts).
const BROKE = "What broke:";

// On a person's computer other work runs beside it.
const workers = () =>
  Math.max(
    1,
    Math.min(
      os.availableParallelism() - 2,
      Math.floor(os.totalmem() / 2 ** 30),
      process.env["CI"] ? Infinity : 6,
    ),
  );

/** What the simulation says of `seeds`, played in one process of their own, and whether that ended well. */
const played = async (logs: string, seeds: ReadonlyArray<number>, how: "look" | "tell") => {
  const log = path.join(logs, `${how}-${seeds[0]}.log`);
  const { code } = await run(
    "pnpm",
    ["exec", "vitest", "run", TEST, "-t", "story of seed", `--testTimeout=${LIMIT_MS}`],
    process.cwd(),
    log,
    AbortSignal.any([stopped.signal, AbortSignal.timeout(LIMIT_MS)]),
    {
      ...process.env,
      ARROXY_SEEDS: seeds.join(","),
      ARROXY_SIMULATION: how,
      // Without a gate job's marks in what it prints (scripts/vitest-progress.ts),
      // which a report would read as a run cut short.
      CI: "",
    },
  );
  return { out: fs.readFileSync(log, "utf8"), isWell: code === 0 };
};
const stopped = new AbortController();

const NO_END = "It came to no end";

/** Does `work` on each of `of`, `workers()` at a time, for as long as `more` says. */
const each = async <A>(
  of: ReadonlyArray<A>,
  work: (a: A) => Promise<void>,
  more: () => boolean = () => true,
) => {
  let next = 0;
  const one = async () => {
    while (next < of.length && more()) await work(of[next++]!);
  };
  await Promise.all(Array.from({ length: workers() }, one));
};

/** A seed for each change of each of the stories a crash is played all through, by playing them whole. */
const crashSeeds = async (logs: string): Promise<ReadonlyArray<number>> => {
  const { out } = await played(logs, wholes, "look");
  const changes = new Map(
    [...out.matchAll(/^SEED \d+: kept\nCHANGES (\d+): (\d+)$/gm)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ]),
  );
  return wholes.flatMap((whole) => {
    const n = changes.get(whole) ?? 0;
    if (n === 0)
      throw new Error(`the story of ${whole} can't be played whole:\n${out.slice(-3000)}`);
    return [whole, ...stopsOf(whole, n)];
  });
};

const playAll = async (
  logs: string,
  given: string,
  minutes: number,
  asMany: boolean,
): Promise<number> => {
  await take(realWorld(), "stories");
  const seeds = given === CRASHES ? await crashSeeds(logs) : seedsIn(given);
  const until = Date.now() + minutes * 60_000;
  const parts = Array.from({ length: Math.ceil(seeds.length / AT_ONCE) }, (_, i) =>
    seeds.slice(i * AT_ONCE, (i + 1) * AT_ONCE),
  );
  const broken = new Map<string, Array<number>>();
  const seen = new Map<number, string>();
  // What failed though each of its stories came to its end.
  const failed: Array<string> = [];
  // Still playing, or never begun, as a process was stopped and the minutes were up.
  const cutOff: Array<number> = [];
  // What processes said that played nothing, before any did.
  const mute: Array<string> = [];
  const isMute = () => mute.length > 1;
  let kept = 0;
  const count = () => [...broken.values()].reduce((n, its) => n + its.length, 0);
  const note = (seed: number, how: string) => {
    if (how === "kept") kept++;
    else broken.set(how, [...(broken.get(how) ?? []), seed]);
  };
  const playPart = async (part: ReadonlyArray<number>) => {
    for (let left = part; left.length > 0 && !isMute();) {
      const { out, isWell } = await played(logs, left, "look");
      const said = new Map(
        [...out.matchAll(/^SEED (\d+): (.*)(?:\n(  .*))?$/gm)].map((m) => {
          if (m[3] !== undefined) seen.set(Number(m[1]), m[3]);
          return [Number(m[1]), m[2]!] as const;
        }),
      );
      if (said.size === 0 && kept + count() === 0) {
        mute.push(out.slice(-3000));
        continue;
      }
      for (const seed of left) if (said.has(seed)) note(seed, said.get(seed)!);
      if (!isWell) console.log(out.slice(-3000));
      // They are played in this order, so the first not heard of was playing as
      // the process ended.  It is played again, first in the next one: behind
      // others, it may only have been the one their time ran out on.
      const at = left.findIndex((seed) => !said.has(seed));
      if (at === -1) {
        if (!isWell) failed.push(`${left[0]}-${left.at(-1)}`);
        return;
      }
      if (at === 0) note(left[at]!, NO_END);
      if (Date.now() >= until) {
        if (at > 0) cutOff.push(left[at]!);
        return;
      }
      left = left.slice(at === 0 ? 1 : at).filter((seed) => !said.has(seed));
    }
  };
  await each(
    parts,
    async (part) => {
      await playPart(part);
      console.log(`${kept} kept, ${count()} broke, the last of them seed ${part.at(-1)}`);
    },
    () => Date.now() < until && !isMute(),
  );
  if (isMute()) {
    console.log(`${BROKE}\nthe stories can't be played:\n${mute[0]}`);
    return 1;
  }
  const all = [...broken]
    .map(([rule, its]) => [rule, its.toSorted((a, b) => a - b)] as const)
    .toSorted(([, a], [, b]) => b.length - a.length);
  for (const [rule, its] of all) {
    for (const seed of its.slice(0, SEEN))
      console.log(`seed ${seed}: ${rule}\n${seen.get(seed) ?? ""}`);
    console.log(`${its.length} broke "${rule}": ${its.join(", ")}`);
  }
  // Last, so that what broke is said whatever becomes of this.
  await each(
    all.filter(([rule]) => rule !== NO_END).slice(0, TOLD),
    async ([, its]) => {
      const { out } = await played(logs, [its[0]!], "tell");
      console.log(/^seed \d+ broke a promise:[^]*?(?=^\s*$)/m.exec(out)?.[0] ?? out.slice(-3000));
    },
    () => Date.now() < until + SEEKS_MS,
  );
  const n = kept + count();
  const isShort = n < seeds.length;
  console.log(BROKE);
  console.log(
    `${n} of ${seeds.length} stories played${isShort ? `, as its ${minutes} minutes were up` : ""}: ` +
      `${kept} kept every promise, ${count()} broke one`,
  );
  if (cutOff.length > 0)
    console.log(`no end was seen, as the minutes were up, of ${cutOff.join(", ")}`);
  if (failed.length > 0)
    console.log(`a process failed outside its stories, among those of ${failed.join(", ")}`);
  for (const [rule, its] of all) {
    const rest = its.length - SEEN;
    console.log(
      `${its.length} broke "${rule}": ${its.slice(0, SEEN).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`,
    );
  }
  const isClean = kept > 0 && count() === 0 && failed.length === 0 && cutOff.length === 0;
  return isClean && (asMany || !isShort) ? 0 : 1;
};

const main = async (): Promise<number> => {
  const { values, positionals } = parseArgs({
    options: {
      minutes: { type: "string", default: String(MOST_MINUTES) },
      "as-many": { type: "boolean", default: false },
      on: { type: "string" },
    },
    allowPositionals: true,
  });
  const [seeds, ...more] = positionals;
  const { on } = values;
  const minutes = Number(values.minutes);
  const asMany = values["as-many"];
  if (
    (seeds ?? on) === undefined ||
    more.length > 0 ||
    !(minutes > 0) ||
    (asMany && on !== undefined)
  )
    throw new Error(
      "usage: pnpm stories <seeds, as 1-4000, or crashes> [--minutes <n>] [--as-many]\n" +
        "       pnpm stories [<seeds>] [--minutes <n>] --on <branch>",
    );
  // Told here of seeds that are none, before a machine is asked.
  if (seeds !== undefined && seeds !== CRASHES) seedsIn(seeds);
  // A job started from Forgejo's own page comes here too.
  if (minutes > MOST_MINUTES && (on !== undefined || process.env["CI"]))
    throw new Error(`one run is given ${MOST_MINUTES} minutes at most: start several`);
  if (on === undefined && seeds !== undefined) {
    const logs = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-stories-"));
    try {
      return await playAll(logs, seeds, minutes, asMany);
    } finally {
      fs.rmSync(logs, { recursive: true, force: true });
    }
  }
  await forgejoApi(process.cwd()).dispatch("stories.yml", on!, {
    seeds: seeds ?? "",
    minutes: values.minutes,
  });
  console.log(
    `started on ${on}'s tip: git fetch forgejo && pnpm ci-wait forgejo/${on} --workflow stories.yml`,
  );
  return 0;
};

if (import.meta.main) {
  // A process of its own group, each: they don't hear of it themselves.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.once(signal, () => {
      stopped.abort();
      process.exit(1);
    });
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      process.exit(2);
    },
  );
}
