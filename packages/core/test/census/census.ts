// The census: each sample link (scripts/census/links.tsv) through each
// downloader's probe, through Arroxy's own adapters and the tools a dev
// tools cache holds, so what it records is the answer a user would get,
// classed by the code under test (`probeAlone` in sites.ts).  It checks the
// answers against the order of downloaders, the run before and, before a
// pin moves, the old tools (check.ts), and exits 1 when any
// of them makes the run red.  Run it as `pnpm census` where the real tools
// may run, never on a Mac, by hand or on the maintainer's schedule:
//
//   pnpm census --out <folder> [--before <folder>] [--signed-in <folder>]
//               [--old <tools cache>] [--only <site>,...] [--rows <n>]
//
// - `ARROXY_DEV_TOOLS` names the tools cache (`scripts/tools/build.ts`) of
//   the tools under test, built for this machine.
// - `--out`: where the run's `results.jsonl` (one row a probe, written as
//   each ends), `table.md` and `findings.md` go.
// - `--before`: the run to compare with, a folder an earlier run wrote.
// - `--signed-in`: a folder of cookies.txt files named for their site's key
//   (`instagram.txt`), as the dev cookie store holds them: each probe of a
//   site with one runs signed out and again signed in, on a copy of its
//   own, readable only by the user and deleted after the probe.  Nothing
//   reads, writes or prints its values.
// - `--old`: a tools cache of the pins before a move, whose tools probe
//   each link too, on the same day: a link they read better blocks the pin.
// - `--only`: the sample links of these sites alone.
// - `--rows`: how many entries of a list to take, 5 by default.
//
// Probes run one at a time, a site's at least its gap apart (`GAP`), taking
// the sites in turn, each for at most `LIMIT`.  A link whose probe hands its video off
// (`Offer.handOff`) has that video probed too, as shape `video`.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import { Effect, Exit, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import { type DownloaderError, Spawner, type ToolName, type ToolRef } from "@arroxy/engine/values";
import { unpackDevTool, devToolsCache } from "@arroxy/dev/tools";
import { openDatabase } from "../../src/db.ts";
import { makeMinters, MINTER_TOOLS } from "../../src/minter.ts";
import { probeAlone, SITE_PROOF_AGENT, siteRules } from "../../src/sites.ts";
import { makeSpawner } from "../../src/spawner.ts";
import { findingsOf, type Identity, type Row, rowOf, tableOf } from "./check.ts";

const root = path.resolve(import.meta.dirname, "../../../..");
const SAMPLE = path.join(root, "scripts/census/links.tsv");
const ORDERS = path.join(root, "scripts/tools/orders.json");
const orders: unknown = JSON.parse(fs.readFileSync(ORDERS, "utf8"));

// Least ms between two probes' starts at one site, as the measurement that
// set the first orders spaced them: the sites quickest to refuse a burst
// longer.
const GAP: { readonly [site: string]: number } = {
  instagram: 20_000,
  tiktok: 10_000,
  reddit: 10_000,
  x: 10_000,
  youtube: 8_000,
};
const DEFAULT_GAP = 6_000;
// The longest one probe may take, which ends it `too_long`: Sites' ceilings
// count no wait the tool announces, and gallery-dl's walk of a Facebook
// photo set waits a minute for each photo it finds no file for, without end.
const LIMIT = "10 minutes";

const usage =
  "usage: pnpm census --out <folder> [--before <folder>] [--signed-in <folder>] [--old <tools cache>] [--only <site>,...] [--rows <n>]";
const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const fail = (why: string): never => {
  process.stderr.write(`census: ${why}\n${usage}\n`);
  process.exit(64);
};
if (process.platform === "darwin")
  fail("the real tools never run on a Mac: run it in a Linux VM or the dev sandbox");
const out = opt("out") ?? fail("--out is missing");
const before = opt("before");
const signedIn = opt("signed-in");
const oldCache = opt("old");
const only = opt("only")?.split(",");
const take = Number(opt("rows") ?? 5);
if (!Number.isInteger(take) || take < 1) fail(`--rows takes a whole number, not ${opt("rows")}`);
const flags = new Set(["out", "before", "signed-in", "old", "only", "rows"]);
for (let i = 0; i < args.length; i += 2)
  if (!args[i]!.startsWith("--") || !flags.has(args[i]!.slice(2)) || args[i + 1] === undefined)
    fail(`can't read ${args[i]}`);

interface Link {
  readonly id: string;
  readonly url: string;
}
const sample: ReadonlyArray<Link> = fs
  .readFileSync(SAMPLE, "utf8")
  .split("\n")
  .filter((l) => l.trim() !== "" && !l.startsWith("#"))
  .map((l) => {
    const [id, url] = l.split("\t");
    return { id: id!, url: url! };
  });

const rules = siteRules({ fixture: false });
const siteOf = (url: string) => {
  const r = rules.recognize(url);
  return r._tag === "link" ? r.site : new URL(url).hostname;
};
// The downloader a site's order hands a post's video to, as `identity`.
const videoOrderOf = (site: string, identity: Identity): string | undefined => {
  const list = (
    orders as {
      readonly [s: string]: { readonly video?: { readonly [i: string]: unknown } } | undefined;
    }
  )[site]?.video?.[identity];
  return Array.isArray(list) && typeof list[0] === "string" ? list[0] : undefined;
};
const engines = ["yt-dlp", "gallery-dl"] as const;
// The tools the downloaders' probes and the site-proof minter run.  The JS
// runtime is the Node running this, as the app's is its own binary in Node
// mode: no tools list carries one.
const toolsNeeded = [...new Set<ToolName>(["yt-dlp", "gallery-dl", ...MINTER_TOOLS])].filter(
  (t) => t !== "js-runtime",
);
const js: ToolRef = {
  tool: "js-runtime",
  version: process.versions.node,
  dir: path.dirname(process.execPath),
  files: { node: process.execPath },
};
const made = (dir: string) => (fs.mkdirSync(dir, { recursive: true }), dir);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-census-"));
const unpack = async (cache: string, label: string) => {
  const tools: { [T in ToolName]?: ToolRef } = { "js-runtime": js };
  for (const t of toolsNeeded) {
    tools[t] = await unpackDevTool(t, made(path.join(work, label, t)), cache);
  }
  return tools;
};
const sets: Array<{
  readonly label: "new" | "old";
  readonly tools: { [T in ToolName]?: ToolRef };
}> = [{ label: "new", tools: await unpack(devToolsCache(), "new") }];
if (oldCache !== undefined)
  sets.push({ label: "old", tools: await unpack(path.resolve(oldCache), "old") });

const cookiesOf = (site: string) => {
  if (signedIn === undefined) return undefined;
  const file = path.join(signedIn, `${site}.txt`);
  return fs.existsSync(file) ? file : undefined;
};

interface Job {
  readonly id: string;
  readonly url: string;
  readonly site: string;
  readonly own?: string; // a hand-off's video
  readonly identity: Identity;
  readonly set: (typeof sets)[number];
  readonly engine: string;
}
const jobsOf = (id: string, url: string, own?: string): Array<Job> => {
  const site = siteOf(url);
  const identities: Array<Identity> =
    cookiesOf(site) === undefined ? ["anonymous"] : ["anonymous", "signed_in"];
  return identities.flatMap((identity) =>
    sets.flatMap((set) =>
      engines.map((engine) => ({
        id,
        url,
        site,
        identity,
        set,
        engine,
        ...(own === undefined ? {} : { own }),
      })),
    ),
  );
};
const queues = new Map<string, Array<Job>>();
for (const l of sample) {
  const site = siteOf(l.url);
  if (only !== undefined && !only.includes(site)) continue;
  queues.set(site, [...(queues.get(site) ?? []), ...jobsOf(l.id, l.url)]);
}
const handedOff = new Set<string>();

fs.mkdirSync(out, { recursive: true });
const results = path.join(out, "results.jsonl");
fs.writeFileSync(results, "");
const rows: Array<Row> = [];

const program = Effect.gen(function* () {
  const db = yield* openDatabase(made(path.join(work, "db")), 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const spawner = Layer.succeed(Spawner, makeSpawner(db.sql));
  const minters = yield* makeMinters({
    spawner,
    inUse: () => Effect.void,
    refused: () => false,
    userAgent: SITE_PROOF_AGENT,
  });
  const http = yield* HttpClient.HttpClient;
  const next = new Map<string, number>(); // when each site may be probed again
  for (;;) {
    const sites = [...queues.entries()].filter(([, q]) => q.length > 0).map(([s]) => s);
    if (sites.length === 0) break;
    const site = sites.reduce((a, b) => ((next.get(b) ?? 0) < (next.get(a) ?? 0) ? b : a));
    const wait = (next.get(site) ?? 0) - Date.now();
    if (wait > 0) yield* Effect.sleep(wait);
    const job = queues.get(site)!.shift()!;
    const started = Date.now();
    next.set(site, started + (GAP[site] ?? DEFAULT_GAP));
    const scratch = fs.mkdtempSync(path.join(work, "scratch-"));
    const file = job.identity === "signed_in" ? cookiesOf(job.site)! : undefined;
    const copy = file === undefined ? undefined : path.join(scratch, "cookies.txt");
    if (copy !== undefined) {
      fs.copyFileSync(file!, copy);
      fs.chmodSync(copy, 0o600);
    }
    const cacheDir = path.join(work, "cache", job.set.label, job.engine);
    fs.mkdirSync(cacheDir, { recursive: true });
    const limited = yield* probeAlone({
      rules,
      engine: job.engine,
      link: job.url,
      identity:
        job.identity === "anonymous"
          ? { _tag: "anonymous" }
          : { _tag: "signed_in", site: job.site },
      tools: job.set.tools,
      ...(copy === undefined
        ? {}
        : { cookies: { file: copy, text: fs.readFileSync(copy, "utf8") } }),
      rows: take,
      ...(job.own === undefined ? {} : { own: job.own }),
      cacheDir,
      scratch,
      http,
      minters,
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
      Effect.timeoutOption(LIMIT),
    );
    fs.rmSync(scratch, { recursive: true, force: true });
    const probe = Option.getOrElse(limited, () => ({
      outcome: Exit.fail<DownloaderError>({
        _tag: "engine_error",
        code: "too_long",
        class: { _tag: "downloader", why: "too_slow" },
      }),
      requests: 0,
      rows: 0,
      quietest: 0,
      ceiling: { requests: 0, silence: 0 },
    }));
    const measured = rowOf(
      {
        id: job.own === undefined ? job.id : `${job.id}#video`,
        site: job.site,
        shape: job.own === undefined ? (rules.shapeOf(job.url) ?? "none") : "video",
        engine: job.engine,
        identity: job.identity,
        tools: job.set.label,
        version: job.set.tools[job.engine as ToolName]?.version ?? "",
        seconds: Math.round((Date.now() - started) / 100) / 10,
      },
      probe,
    );
    // A signed-in tool's own output may carry the account's tokens in a
    // link, and the results go to notes.
    const { raw: _, ...kept } = measured;
    const shown = job.identity === "signed_in" ? kept : measured;
    const row: Row = Option.isNone(limited) ? { ...shown, answer: "too_long" } : shown;
    rows.push(row);
    fs.appendFileSync(results, `${JSON.stringify(row)}\n`);
    process.stderr.write(
      `${row.id} ${row.engine} ${row.identity} ${row.tools}: ${row.answer} (${row.requests} requests, ${row.seconds} s)\n`,
    );
    const o = probe.outcome;
    const to =
      o._tag === "Success" && o.value._tag === "probed" ? o.value.probed.offer.handOff : undefined;
    const k = `${job.id} ${job.identity} ${job.set.label}`;
    // As Sites hands off: an item's offer, never a list's, to the first
    // downloader of the video order at the handed-off link's site, as this
    // identity, when that isn't the one that read it (`handsOff` in
    // sites.ts).
    const video = to === undefined ? undefined : videoOrderOf(siteOf(to.link), job.identity);
    const hands =
      o._tag === "Success" &&
      o.value._tag === "probed" &&
      o.value.probed.offer.list === undefined &&
      video !== undefined &&
      video !== job.engine;
    if (hands && job.own === undefined && !handedOff.has(k)) {
      handedOff.add(k);
      queues
        .get(site)!
        .unshift(
          ...jobsOf(job.id, to!.link, to!.id).filter(
            (j) => j.identity === job.identity && j.set.label === job.set.label,
          ),
        );
    }
  }
});

// A run stopped by a signal leaves no copy of a sign-in behind.
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    fs.rmSync(work, { recursive: true, force: true });
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
try {
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeHttpClient.layerUndici)));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
const earlier: ReadonlyArray<Row> =
  before === undefined
    ? []
    : fs
        .readFileSync(path.join(before, "results.jsonl"), "utf8")
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => JSON.parse(l) as Row);
const findings = findingsOf(rows, orders, earlier);
fs.writeFileSync(path.join(out, "table.md"), `${tableOf(rows)}\n`);
fs.writeFileSync(
  path.join(out, "findings.md"),
  findings.length === 0
    ? "Nothing to report.\n"
    : findings.map((f) => `- ${f.kind}: ${f.text}`).join("\n") + "\n",
);
process.stdout.write(
  `census: ${rows.length} probes, ${findings.length === 0 ? "green" : `red, ${findings.length} findings (findings.md)`}\n`,
);
process.exit(findings.length === 0 ? 0 : 1);
