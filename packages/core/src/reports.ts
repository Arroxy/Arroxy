// Usage reports, part of Host: a daily anonymous heartbeat, which counts
// installs and versions, and a report of each tool setup that downloads,
// which shows where setups fail in the field.  Both are behind the
// `usage_reports` setting (consent.ts) and go only to the collector the
// daemon's `--reports-url` names (ARCHITECTURE.md, Daemon, "Usage reports
// go only where the daemon is told").  The wire format is old Arroxy's,
// plus `by` and less the locale's region and the heartbeat's `uco`: a
// Counterscale hit, a GET with every field in the query string, no header
// and no identifier of any kind.  This module alone owns the buckets and
// the format; tools.ts reports raw facts (`SetupReport`), and Sites each
// downloader's answer (`Answer`), counted by day for a daily report: one
// hit for each site, downloader, tool version, identity and answer of a
// UTC day, sent after the day ends, so the collector can tell a reader that
// broke for everyone from one user's bad day.  Beside it, for a site whose
// tool may ask for a site proof (YouTube's codes), goes one hit for each
// answer and whether a proof was asked for and sent, apart so that the
// answers' own counts keep their meaning.  What was used on a day
// (uses.ts) goes the same way, one hit for each mark, the day it is noted.
//
// The day's answers and marks go out a few a minute (`PACE`), after the
// heartbeat, and stop once the collector takes no more or doesn't answer, so they never
// crowd out a heartbeat or a setup's report, this install's or that of
// another behind the same address.  One the collector took or may have
// taken, its reply lost, is never sent again: a day counts at most once.
//
// People allow what `usageReportsSend` (contract, values.ts) names, so a
// field that goes out is named there first.
//
// Every value is a coarse bucket many installs share.  The heartbeat
// counts installs, once per UTC day, and is never retried; a setup report
// is kept in the database until the collector answers 2xx, and what an
// earlier start left is sent once more at the next, while a week old.  The
// collector keeps only counters, never a row about one install, and
// deletes them after 30 days; it keeps no backups or snapshots, so that
// prune is the only retention and no copy of the counters exists anywhere.

import * as os from "node:os";
import Undici from "@effect/platform-node/Undici";
import { Duration, Effect, type Scope, Semaphore } from "effect";
import { parse as parseHost } from "tldts";
import type { SqlClient } from "effect/sql";
import { APP_VERSION } from "@arroxy/contract/handshake";
import type { Identity } from "@arroxy/engine/values";
import type { Install } from "@arroxy/os/installKind";
import { type OsRegion, readOsRegion } from "@arroxy/os/region";
import type { By } from "./consent.ts";
import { dataFolderFiles as files } from "./files.ts";
import { type CurrentRoute, dispatcherFor } from "./routes.ts";
import { type Micros, now, utcDay } from "./time.ts";
import type { SetupReport } from "./tools.ts";
import type { Mark, Uses } from "./uses.ts";

// The daemon's flags: the collector's URL and how this install came to
// the machine (`direct`, `winget`, `homebrew`, `server`…), which the app
// or the server image names; no channel leaves the field out.
export interface ReportsConfig {
  readonly url: string;
  readonly channel?: string;
  // The wait between two hits of a day's answers and marks, where a test
  // names its own.
  readonly paceMs?: number;
}

/**
 * How this install came to the machine: the one the daemon's `--channel`
 * names, as the server image's `server`, else `install`'s, by old Arroxy's
 * channel names where it had one (`snap` is new); none for no package.
 * The installer is `winget` once WinGet installed or upgraded it, until an
 * uninstall (`installer.nsh`), as old Arroxy's was, else `direct`.  Why:
 * an old WinGet install the new installer updates still counts as
 * WinGet's.
 */
export const installChannel = (flag: string | undefined, install: Install): string | undefined =>
  flag ??
  (install.kind === "none"
    ? undefined
    : install.kind === "installer"
      ? install.winget
        ? "winget"
        : "direct"
      : install.kind === "mac_not_moved"
        ? "direct"
        : install.kind === "mac_app"
          ? install.homebrew
            ? "homebrew"
            : "direct"
          : install.kind);

// What the heartbeat says of this machine.  `release` is the OS's version
// as it names it: macOS's product version, Windows' `10.0.<build>`,
// Linux's kernel release.  `locale` is the OS locale (BCP 47).
export interface System {
  readonly version: string;
  readonly platform: string;
  readonly arch: string;
  readonly release: string;
  readonly locale: string;
}

// `os.release()` on macOS is Darwin's version, not the product's.
const macosVersion = Effect.map(
  Effect.orElseSucceed(files.read("/System/Library/CoreServices/SystemVersion.plist"), () => {}),
  (plist) =>
    /<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/.exec(
      plist?.toString("utf8") ?? "",
    )?.[1] ?? "",
);

// The locale is the OS's own (`readOsRegion`): the daemon's `Intl` says
// en-US wherever its environment names no language.
export const systemOf = (read: () => Promise<OsRegion>): Effect.Effect<System> =>
  Effect.map(
    Effect.all([
      process.platform === "darwin" ? macosVersion : Effect.sync(() => os.release()),
      Effect.promise(read),
    ]),
    ([release, region]) => ({
      version: APP_VERSION,
      platform: process.platform,
      arch: process.arch,
      release,
      locale: region.locale ?? Intl.DateTimeFormat().resolvedOptions().locale,
    }),
  );
export const thisSystem: Effect.Effect<System> = systemOf(() => readOsRegion());

/**
 * One downloader's answer to one turn, in raw facts, which the day's
 * usage report counts: the site's key (`ruled`: a site with a rule of its
 * own, which goes by that key, where any other goes by its main domain,
 * `siteLabel`), the downloader and its tool's version, the identity the
 * turn went out as, and `ok` or why it couldn't.  Arroxy's own sites are
 * never counted, so their turns are never told.
 */
export interface Answer {
  readonly site: string;
  readonly ruled: boolean;
  readonly downloader: string;
  readonly version: string;
  readonly identity: Identity["_tag"];
  readonly answer: string;
  // Whether its tool asked for a site proof and was given one; absent where
  // the turn had no way to ask, or ran a user's own tool, which may have none.
  readonly siteProof?: ProofSaid;
}
/** `sent`, asked for and given; `none`, asked for and not given. */
export type ProofSaid = "sent" | "none" | "not_asked";
// A UTC day's count of one answer, under the Arroxy version that counted
// it: counts go out after their day ends, so an update in between must not
// move them to the new version.  `site` is as it goes out, bucketed.
export interface AnswerCount extends Omit<Answer, "ruled" | "siteProof"> {
  readonly day: string; // 'YYYY-MM-DD'
  readonly app: string;
  readonly count: number;
}

// A UTC day's count of one answer and what became of its site proof.
export interface ProofCount {
  readonly day: string; // 'YYYY-MM-DD'
  readonly app: string;
  readonly site: string;
  readonly proof: ProofSaid;
  readonly answer: string;
  readonly count: number;
}
/** The first words about usage reports that named site proofs (consent.ts, `WORDS`); they name YouTube's alone. */
export const PROOF_WORDS = 6;

export interface ReportsDeps {
  readonly sql: SqlClient.SqlClient; // host_heartbeat, host_reports, host_answers, host_proofs
  readonly route: CurrentRoute; // Host's own downloads' route
  // Whether reports may go out and why (consent.ts): the user's answer, else
  // what the computer's place makes of none; undefined when they may not.
  readonly permit: () => By | undefined;
  // The same for the counts of site proofs, which only a yes to words that
  // name them covers (`PROOF_WORDS`).
  readonly permitProofs: () => By | undefined;
  // The OS's region, read once and shared with consent.
  readonly region: () => Promise<OsRegion>;
  readonly system?: System; // from `region` by default
  // What was used, and why it may go out (consent.ts); none sends no marks.
  readonly uses?: {
    readonly kept: Uses;
    readonly permit: (mark: string) => By | undefined;
    // What a day in which the core runs is noted with, used or not: the
    // settings that stand changed.
    readonly standing: Effect.Effect<ReadonlyArray<string>, unknown>;
  };
}

const HIT_HOST = "https://desktop.arroxy";
const SEND_MS = 5_000;
const HOUR = Duration.hours(1);
// Between two hits of a day's answers and marks: 12 a minute, of the 60 the
// collector takes from an address.
const PACE = Duration.seconds(5);
const DAY: Micros = 86_400_000_000;
const KEPT = 4; // the newest setup reports kept unsent: two setups' worth
const KEPT_FOR = 7 * DAY;
const ANSWER_HITS = 40; // a day's answer hits, the most used first, the rest as one `more`
// The row a day's answers beyond `ANSWER_HITS` are folded into.
const MORE = "more";
const isMore = (r: AnswerCount) => r.site === MORE && r.downloader === MORE;

// ---- Buckets, as old Arroxy draws them.

// The install's age from its first heartbeat's UTC day: `existing` when
// that day is unknown, and a first day in the future, a clock set back,
// never `new`.
export const installAge = (first: string | undefined, today: string): string => {
  if (first === undefined) return "existing";
  if (first === today) return "new";
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000;
  if (Number.isNaN(days)) return "existing";
  if (days <= 7) return "1-7d";
  if (days <= 30) return "8-30d";
  if (days <= 90) return "31-90d";
  return "over-90d";
};

// Windows 11 still says 10.0; its first build is 22000.
const osLabel = (platform: string, release: string): string => {
  const parts = release.split(/[.-]/);
  if (platform === "darwin") return release === "" ? "macos" : `macos-${parts[0]}`;
  if (platform === "win32") return Number(parts[2]) >= 22_000 ? "windows-11" : "windows-10";
  if (platform === "linux") return `linux-${parts[0]}.${parts[1]}`;
  return platform;
};

const language = (locale: string) => {
  try {
    return new Intl.Locale(locale).language;
  } catch {
    return locale;
  }
};

const elapsedBucket = (us: Micros): string => {
  const s = us / 1_000_000;
  if (s < 10) return "0-10s";
  if (s < 30) return "10-30s";
  if (s < 120) return "30s-2m";
  if (s < 300) return "2-5m";
  if (s < 900) return "5-15m";
  return "15m-plus";
};

// Below 256 KiB or a quarter second a speed says more about the timer
// than the link.
const speedBucket = (t: SetupReport["transfer"]): string => {
  if (t === undefined || t.bytes < 256 * 1024 || t.micros < 250_000) return "unknown";
  const mbps = (t.bytes * 8) / t.micros;
  if (mbps < 0.5) return "0-0.5mbps";
  if (mbps < 2) return "0.5-2mbps";
  if (mbps < 10) return "2-10mbps";
  return "10mbps-plus";
};

// What a report names a site by: a site with a rule, its key; any other, its
// main domain by the public suffix list (`someone.example.co.uk` counts as
// `example.co.uk`, so a name in a subdomain never leaves); a host that can't
// be a public site, as one label, an IP address, a port of its own,
// `.local`, `.lan`, `.internal`, `.home.arpa`, `.onion` or `localhost`, as
// `private`.
export const siteLabel = (key: string, ruled: boolean): string => {
  if (ruled) return key;
  const host = key.replace(/\.$/, "").toLowerCase();
  if (!host.includes(".") || host.startsWith("[") || /:\d*$/.test(host)) return "private";
  if (/\.(?:local|lan|internal|onion|localhost)$|\.home\.arpa$/.test(host)) return "private";
  const parsed = parseHost(host);
  return parsed.isIp === true || parsed.isIcann !== true || parsed.domain === null
    ? "private"
    : parsed.domain;
};

// How often, as the collector counts it: the answers of one site, downloader,
// identity and tool version in a day.
const timesBucket = (n: number): string =>
  n <= 1 ? "1" : n <= 5 ? "2-5" : n <= 20 ? "6-20" : "21-plus";

const manifestSource = { built_in: "bundled", stored: "last-known-good", fetched: "remote" };

// ---- The two hits.

// As Counterscale's server tracker builds it: empty fields left out.
// `by` says whether the user's answer or the place's default let it go out;
// the locale's region isn't sent, only its language.
export const heartbeatQuery = (
  system: System,
  channel: string | undefined,
  age: string,
  by: By,
): string =>
  new URLSearchParams(
    Object.entries({
      p: `/${system.version}`,
      h: HIT_HOST,
      r: age,
      sid: "arroxy",
      ht: "1",
      us: channel ?? "",
      um: `${system.platform}-${system.arch}`,
      uc: osLabel(system.platform, system.release),
      ut: language(system.locale),
      by,
    }).filter(([, v]) => v !== ""),
  ).toString();

// A setup's own `sid`, so the heartbeat's daily count keeps its meaning.
// `started` says only what began.  Its tool is named whatever the outcome,
// with the first download's failure or `none`, and it carries no language:
// it says how a tool went, never who ran it.
export const setupQuery = (system: System, r: SetupReport, by: By): string => {
  const started = r.outcome === "started";
  return new URLSearchParams({
    sid: "arroxy-warmup",
    h: HIT_HOST,
    p: `/${system.version}/${r.kind}/${r.tries >= 3 ? "a3-plus" : `a${Math.max(1, r.tries)}`}/${r.outcome}`,
    r: started ? "" : elapsedBucket(r.elapsed),
    by,
    um: `${system.platform}-${system.arch}`,
    uc: manifestSource[r.manifest],
    ut: `${r.tool}:${r.firstFailure ?? "none"}`,
    uco: started ? "" : speedBucket(r.transfer),
    ht: "1",
  }).toString();
};

// One day's count of one answer: the site, downloader and answer in the
// path, the times as `r`, the identity, and the downloader with its tool's
// version.  No platform, language, link, item or account.
export const answerQuery = (a: AnswerCount, by: By): string =>
  new URLSearchParams({
    sid: "arroxy-answers",
    h: HIT_HOST,
    p: `/${a.app}/${a.site}/${a.downloader}/${a.answer}`,
    r: timesBucket(a.count),
    uc: a.identity,
    ut: `${a.downloader}:${a.version}`,
    by,
    ht: "1",
  }).toString();

// What a day's answers beyond the most used send as one hit: only how many.
export const moreAnswersQuery = (app: string, count: number, by: By): string =>
  new URLSearchParams({
    sid: "arroxy-answers",
    h: HIT_HOST,
    p: `/${app}/more`,
    r: timesBucket(count),
    by,
    ht: "1",
  }).toString();

// One day's count of one answer by its site proof: the site, what became of
// the proof and the answer in the path, the times as `r`.  Neither the tool's
// version nor the identity, which `answerQuery` tells.  Its own `sid`, which a
// collector that doesn't know it takes and counts as nothing.
export const proofQuery = (p: ProofCount, by: By): string =>
  new URLSearchParams({
    sid: "arroxy-proofs",
    p: `/${p.app}/${p.site}/${p.proof}/${p.answer}`,
    r: timesBucket(p.count),
    by,
  }).toString();

// One mark (uses.ts): its name, the day it is of and what let it go out, and
// nothing of the install, which would help tell two marks are one's.
export const markQuery = (m: Mark, by: By): string =>
  new URLSearchParams({ sid: "arroxy-used", p: `/${m.mark}`, d: m.day, by }).toString();

// ---- Sending.

// What became of a hit: the collector took it, takes no more from this address
// for now (a 429), failed on it uncounted (any other status), never got it, or
// may have it, its reply lost.
type Sent = "taken" | "too_many" | "failed" | "not_sent" | "unknown";
// A request that failed before a byte of it went out.
const NEVER_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const neverSent = (e: unknown): boolean => {
  const x = e as { readonly code?: unknown; readonly cause?: unknown } | undefined;
  return x !== undefined && x !== null && typeof x === "object"
    ? NEVER_SENT.has(String(x.code)) || neverSent(x.cause)
    : false;
};

export const makeReports = (config: ReportsConfig, deps: ReportsDeps) => {
  const { sql } = deps;
  // Read once, as the first report goes out.
  let known = deps.system;
  const system = Effect.suspend(() =>
    known === undefined
      ? Effect.tap(systemOf(deps.region), (s) => Effect.sync(() => void (known = s)))
      : Effect.succeed(known),
  );
  // Until `start` runs, a setup's report is only kept, for it to send.
  let started = false;
  // The scope `start` runs in, which an answer's heartbeat is forked into,
  // so Quit ends it with the rest.
  let scope: Scope.Scope | undefined;

  // One GET on the route to it, and what became of it.
  // Never fails: a report can't break what it reports on.
  const sending = (query: string): Effect.Effect<Sent> =>
    Effect.gen(function* () {
      if ((yield* deps.route.gate([config.url], yield* now)) !== undefined) return "not_sent";
      const route = yield* deps.route.to(config.url);
      if (route === undefined) return "not_sent";
      return yield* Effect.promise(async (signal): Promise<Sent> => {
        const url = new URL(config.url);
        url.search = query;
        const dispatcher = dispatcherFor(route);
        try {
          const res = await Undici.request(url, {
            dispatcher,
            signal: AbortSignal.any([signal, AbortSignal.timeout(SEND_MS)]),
          });
          await res.body.dump();
          return res.statusCode >= 200 && res.statusCode < 300
            ? "taken"
            : res.statusCode === 429
              ? "too_many"
              : "failed";
        } catch (e) {
          return neverSent(e) ? "not_sent" : "unknown";
        } finally {
          dispatcher.destroy().catch(() => undefined);
        }
      });
    }).pipe(Effect.orElseSucceed(() => "not_sent" as const));
  const send = (query: string) => Effect.map(sending(query), (s) => s === "taken");

  // Sends one of a day's answers or marks, `PACE` after the one before it;
  // whether to go on to the next.  `take` takes it out of what waits first,
  // answering false when it was dropped or sent meanwhile: a hit cut off
  // halfway is never sent again.  `giveBack` puts back one surely not
  // counted, unless reports went off meanwhile, on again or not.  One at a
  // time, so two looks at once keep the one pace.
  let paced = false;
  let offs = 0;
  const one = Semaphore.makeUnsafe(1);
  const sendPaced = (
    query: string,
    by: () => By | undefined,
    take: Effect.Effect<boolean, unknown>,
    giveBack: Effect.Effect<unknown, unknown>,
  ) =>
    Effect.gen(function* () {
      if (paced) yield* Effect.sleep(config.paceMs ?? PACE);
      // This one may not go; the next one's own permit is asked for it.
      if (by() === undefined) return true;
      if (!(yield* take)) return true;
      paced = true;
      const before = offs;
      const s = yield* sending(query);
      if (s !== "taken" && s !== "unknown" && offs === before) yield* giveBack;
      return s === "taken" || s === "failed";
    }).pipe(one.withPermits(1));

  // Today's heartbeat, unless it went out today.  The day is recorded
  // before sending: a lost heartbeat is better than a day counted twice.
  // A database that never sent one starts its install's age today.
  // Kept in memory too, so a day that couldn't be recorded is tried once.
  let tried: string | undefined;
  const heartbeat: Effect.Effect<void> = Effect.gen(function* () {
    if (deps.permit() === undefined) return;
    const today = utcDay(yield* now);
    if (tried === today) return;
    // What the OS says is read before anything is recorded, so an answer
    // that lands meanwhile is the one this report goes out under.
    const sys = yield* system;
    const by = deps.permit();
    // Another heartbeat may have taken the day while the OS was read.
    if (by === undefined || tried === today) return;
    tried = today;
    const row = (yield* sql<{ first_day: string | null; last_day: string | null }>`
      SELECT first_day, last_day FROM host_heartbeat`)[0];
    if (row === undefined || row.last_day === today) return;
    const first = row.first_day ?? (row.last_day === null ? today : null);
    yield* sql`UPDATE host_heartbeat SET first_day = ${first}, last_day = ${today}`;
    yield* send(heartbeatQuery(sys, config.channel, installAge(first ?? undefined, today), by));
  }).pipe(Effect.ignore);

  // Kept unsent until a 2xx, the newest few only.
  const deliver = (id: number, query: string) =>
    Effect.flatMap(send(query), (ok) =>
      ok ? Effect.asVoid(sql`DELETE FROM host_reports WHERE id = ${id}`) : Effect.void,
    );

  // Each ended day's counts, sent once each: a hit is dropped when the
  // collector took it or may have, one it turned away or never got waits for
  // the next look with those after it, and a day older than a week is
  // dropped unsent.  The answers beyond a day's
  // `ANSWER_HITS` most used are folded into one `more` row before anything
  // is sent, so an interrupted look never sends the tail a hit at a time.
  // Whether reports may still go out is asked before each hit: a user who
  // turns them off meanwhile stops the rest.
  let sendingAnswers = false;
  const sendAnswers: Effect.Effect<void> = Effect.gen(function* () {
    if (sendingAnswers) return;
    sendingAnswers = true;
    yield* Effect.gen(function* () {
      const at = yield* now;
      yield* sql`DELETE FROM host_answers WHERE day < ${utcDay(at - KEPT_FOR)}`;
      yield* sql`DELETE FROM host_proofs WHERE day < ${utcDay(at - KEPT_FOR)}`;
      // Those of an earlier yes, to words that no longer cover them, go, so no
      // later answer sends them.
      if (deps.permitProofs() === undefined) yield* sql`DELETE FROM host_proofs`;
      if (deps.permit() === undefined) return;
      const days = (yield* sql<{ day: string }>`
        SELECT DISTINCT day FROM host_answers WHERE day < ${utcDay(at)} ORDER BY day`).map(
        (r) => r.day,
      );
      const isAnswer = (r: AnswerCount) => [
        sql`day = ${r.day}`,
        sql`site = ${r.site}`,
        sql`downloader = ${r.downloader}`,
        sql`version = ${r.version}`,
        sql`app = ${r.app}`,
        sql`identity = ${r.identity}`,
        sql`answer = ${r.answer}`,
      ];
      const gone = (r: AnswerCount) => sql`DELETE FROM host_answers WHERE ${sql.and(isAnswer(r))}`;
      const ofDay = (day: string) =>
        sql<AnswerCount>`SELECT day, site, downloader, version, app, identity, answer, count
          FROM host_answers WHERE day = ${day}
          ORDER BY count DESC, site, downloader, version, identity, answer`;
      for (const day of days) {
        const own = (yield* ofDay(day)).filter((r) => !isMore(r));
        if (own.length > ANSWER_HITS) {
          const tail = own.slice(ANSWER_HITS);
          yield* sql`INSERT INTO host_answers
            (day, site, downloader, version, app, identity, answer, count)
            VALUES (${day}, ${MORE}, ${MORE}, '', ${APP_VERSION}, 'anonymous', ${MORE},
              ${tail.reduce((n, r) => n + r.count, 0)})
            ON CONFLICT (day, site, downloader, version, app, identity, answer)
            DO UPDATE SET count = count + excluded.count`;
          for (const r of tail) yield* gone(r);
        }
        for (const r of yield* ofDay(day)) {
          const by = deps.permit();
          if (by === undefined) return;
          const query = isMore(r) ? moreAnswersQuery(r.app, r.count, by) : answerQuery(r, by);
          const take = Effect.map(
            sql`DELETE FROM host_answers WHERE ${sql.and(isAnswer(r))} RETURNING count`,
            (rows) => rows.length > 0,
          );
          const giveBack = sql`INSERT INTO host_answers
            (day, site, downloader, version, app, identity, answer, count)
            VALUES (${r.day}, ${r.site}, ${r.downloader}, ${r.version}, ${r.app}, ${r.identity},
              ${r.answer}, ${r.count})
            ON CONFLICT (day, site, downloader, version, app, identity, answer)
            DO UPDATE SET count = count + excluded.count`;
          if (!(yield* sendPaced(query, deps.permit, take, giveBack))) return;
        }
      }
      const proofs = yield* sql<ProofCount>`
        SELECT day, app, site, proof, answer, count FROM host_proofs
        WHERE day < ${utcDay(at)} ORDER BY day, count DESC, app, site, proof, answer`;
      for (const p of proofs) {
        const by = deps.permitProofs();
        if (by === undefined) return;
        const take = Effect.map(
          sql`DELETE FROM host_proofs WHERE day = ${p.day} AND app = ${p.app}
            AND site = ${p.site} AND proof = ${p.proof} AND answer = ${p.answer} RETURNING count`,
          (rows) => rows.length > 0,
        );
        const giveBack = sql`INSERT INTO host_proofs (day, app, site, proof, answer, count)
          VALUES (${p.day}, ${p.app}, ${p.site}, ${p.proof}, ${p.answer}, ${p.count})
          ON CONFLICT (day, app, site, proof, answer) DO UPDATE SET count = count + excluded.count`;
        if (!(yield* sendPaced(proofQuery(p, by), deps.permitProofs, take, giveBack))) return;
      }
    }).pipe(Effect.ignoreCause, Effect.ensuring(Effect.sync(() => void (sendingAnswers = false))));
  });

  // What was used, each mark once for its day, as the answers go.  A day the
  // core runs in is noted first with what stands changed.
  let sendingUses = false;
  // Asked for since the running look began, as a setting changed then may
  // have made a mark that look hasn't read.
  let lookAgain = false;
  const sendUses: Effect.Effect<void> = Effect.gen(function* () {
    const uses = deps.uses;
    if (uses === undefined) return;
    lookAgain = true;
    if (sendingUses) return;
    sendingUses = true;
    // Answers whether another look may follow: not after a hit that stopped
    // this one.
    const look = Effect.gen(function* () {
      // Those of an earlier yes, to words that no longer cover them, go, so no
      // later answer sends them.
      yield* uses.kept.drop;
      yield* uses.kept.note(["counted", ...(yield* uses.standing)]);
      for (const m of yield* uses.kept.waiting) {
        const permit = () => uses.permit(m.mark);
        const by = permit();
        if (by === undefined) continue;
        if (!(yield* sendPaced(markQuery(m, by), permit, uses.kept.take(m), uses.kept.giveBack(m))))
          return false;
      }
      return true;
    });
    yield* Effect.gen(function* () {
      let more = true;
      while (more && lookAgain) {
        lookAgain = false;
        more = yield* look;
      }
    }).pipe(Effect.ignoreCause, Effect.ensuring(Effect.sync(() => void (sendingUses = false))));
  });

  return {
    // A setup's report, kept, then sent; one made as the core stops
    // (`quit`) is only kept, for the next start.  Answers once the
    // collector answered or gave up, which a setup never waits for.
    onSetup: (report: SetupReport): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (deps.permit() === undefined) return;
        const sys = yield* system;
        const by = deps.permit();
        if (by === undefined) return;
        const query = setupQuery(sys, report, by);
        // Read before the report is kept: once the start has taken what was
        // kept, this one can't be among it.
        const sendNow = started && report.outcome !== "quit";
        const [row] = yield* sql<{ id: number }>`
          INSERT INTO host_reports (at, query) VALUES (${yield* now}, ${query}) RETURNING id`;
        yield* sql`DELETE FROM host_reports WHERE id NOT IN
          (SELECT id FROM host_reports ORDER BY id DESC LIMIT ${KEPT})`;
        if (row !== undefined && sendNow) yield* deliver(row.id, query);
      }).pipe(Effect.ignore),

    // Counts a turn's answer in today's UTC day, unless reports are off,
    // under its site's label, so no host beyond the main domain is kept.
    onAnswer: (a: Answer): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (deps.permit() === undefined) return;
        const day = utcDay(yield* now);
        const site = siteLabel(a.site, a.ruled);
        // A user's own tool's version is a hash of its file, which would tell
        // one install's days and sites from another's.
        const version = a.version.startsWith("own:") ? "own" : a.version;
        yield* sql`INSERT INTO host_answers
          (day, site, downloader, version, app, identity, answer, count)
          VALUES (${day}, ${site}, ${a.downloader}, ${version}, ${APP_VERSION},
            ${a.identity}, ${a.answer}, 1)
          ON CONFLICT (day, site, downloader, version, app, identity, answer)
          DO UPDATE SET count = count + 1`;
        if (a.siteProof === undefined || deps.permitProofs() === undefined) return;
        yield* sql`INSERT INTO host_proofs (day, app, site, proof, answer, count)
          VALUES (${day}, ${APP_VERSION}, ${site}, ${a.siteProof}, ${a.answer}, 1)
          ON CONFLICT (day, app, site, proof, answer) DO UPDATE SET count = count + 1`;
      }).pipe(Effect.ignore),

    // Every day's counts not yet dropped.
    answers: Effect.orDie(sql<AnswerCount>`
      SELECT day, site, downloader, version, app, identity, answer, count FROM host_answers`),

    // Today's heartbeat, unless it went out today; `start` runs it.
    heartbeat,

    // Sends the counts of the days that have ended: each day's most used
    // answers, then one hit for the rest, then the site proofs', each kept until the collector
    // answers 2xx and dropped after a week.
    sendAnswers,

    // Sends what was used, on the day it was and up to a week after.
    sendUses,

    // Call on every change of the setting: off drops what waits unsent,
    // reports, counts and marks; on, once started, sends today's heartbeat,
    // unless it went out, and marks, so an answer doesn't wait for the next hour.
    settingChanged: Effect.suspend(() =>
      deps.permit() !== undefined
        ? scope === undefined
          ? Effect.void
          : Effect.asVoid(Effect.forkIn(Effect.andThen(heartbeat, sendUses), scope))
        : Effect.all([
            Effect.sync(() => void offs++),
            sql`DELETE FROM host_reports`,
            sql`DELETE FROM host_answers`,
            sql`DELETE FROM host_proofs`,
            deps.uses?.kept.drop ?? Effect.void,
          ]).pipe(Effect.ignore),
    ),

    // Sends what earlier starts left unsent, once each, and today's
    // heartbeat, then looks again each hour while the scope is open.
    // Host runs it in a fiber of its own, so no start waits on the network.
    start: Effect.gen(function* () {
      scope = yield* Effect.scope;
      yield* Effect.gen(function* () {
        // Taken in one statement, and only then is a setup's report sent as
        // it lands, so no report is both sent here and by its own setup.
        const kept = yield* sql<{ at: number; query: string }>`
          DELETE FROM host_reports RETURNING at, query`.pipe(
          Effect.ensuring(Effect.sync(() => void (started = true))),
        );
        const at = yield* now;
        if (deps.permit() !== undefined)
          yield* Effect.forEach(
            kept.filter((k) => at - k.at <= KEPT_FOR),
            (k) => send(k.query),
            { concurrency: "unbounded", discard: true },
          );
      }).pipe(Effect.ignore);
      yield* heartbeat;
      // Paced, so a start isn't done only once they went.
      const day = Effect.andThen(sendUses, sendAnswers);
      yield* Effect.forkScoped(
        Effect.andThen(
          day,
          Effect.forever(Effect.andThen(Effect.sleep(HOUR), Effect.andThen(heartbeat, day))),
        ),
        { startImmediately: true },
      );
    }),
  };
};
export type Reports = ReturnType<typeof makeReports>;
