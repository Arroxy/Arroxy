// Usage reports against a local collector that records every hit,
// on a clock the test sets.  Expected fields and buckets are old Arroxy's
// (its heartbeat.ts and warmupReport.ts), which new Arroxy sends unchanged.

import { APP_VERSION } from "@arroxy/contract/handshake";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import type { Route } from "@arroxy/engine/values";
import { noRegion } from "../src/consent.ts";
import { openDatabase } from "../src/db.ts";
import type { Install } from "@arroxy/os/installKind";
import {
  heartbeatQuery,
  installAge,
  installChannel,
  makeReports,
  setupQuery,
  siteLabel,
  systemOf,
} from "../src/reports.ts";
import { currentRoute, makeRoutes, type Routes } from "../src/routes.ts";
import { now } from "../src/time.ts";
import type { SetupReport } from "../src/tools.ts";

// A collector answering `status`, each hit's query as an object.
interface Collector {
  url: string;
  readonly hits: Queue.Queue<Record<string, string>>;
  readonly seen: Array<Record<string, string>>;
  status: number;
  // Hits it answers 500 whatever `status` is.
  failing?: ((hit: Record<string, string>) => boolean) | undefined;
}
const collector = Effect.gen(function* () {
  const c: Collector = {
    url: "",
    hits: yield* Queue.unbounded<Record<string, string>>(),
    seen: [],
    status: 200,
  };
  const s = http.createServer((req, res) => {
    const hit = Object.fromEntries(new URL(req.url ?? "", "http://x").searchParams);
    c.seen.push(hit);
    Queue.offerUnsafe(c.hits, hit);
    res.writeHead(c.failing?.(hit) ? 500 : c.status).end();
  });
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      s.listen(0, "127.0.0.1", () => {
        c.url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/collect`;
        resume(Effect.void);
      });
    }),
    () => Effect.sync(() => s.closeAllConnections()),
  );
  return c;
});

const system = {
  version: "1.2.3",
  platform: "win32",
  arch: "x64",
  release: "10.0.22631",
  locale: "uk-UA",
};

// A data folder's database, and reports over it as one start of the core
// makes them, with that start's route liveness; `on` is the
// `usage_reports` setting, `route` the route setting.
const harness = Effect.gen(function* () {
  const srv = yield* collector;
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-reports-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const on = { yes: true, answered: true };
  const route: { now: Route } = { now: { _tag: "direct" } };
  const start = (routes: Routes = makeRoutes(() => Effect.void), sql: typeof db.sql = db.sql) =>
    makeReports(
      { url: srv.url, channel: "winget" },
      {
        sql,
        route: currentRoute(
          routes,
          Effect.sync(() => route.now),
        ),
        permit: () => (on.yes ? (on.answered ? "answer" : "default") : undefined),
        region: () => Promise.resolve(noRegion),
        system,
      },
    );
  const kept = Effect.map(
    db.sql<{ n: number }>`SELECT count(*) AS n FROM host_reports`,
    (r) => r[0]?.n,
  );
  return { srv, sql: db.sql, on, route, start, kept };
});

const at = (iso: string) => TestClock.setTime(Date.parse(iso));
const warmups = (seen: ReadonlyArray<Record<string, string>>) =>
  seen.filter((h) => h["sid"] === "arroxy-warmup");

const S = 1_000_000;
// Its version and error text are the diagnostics record's alone: the
// exact queries below show neither leaves in a usage report.
const report = (r: Partial<SetupReport> = {}): SetupReport => ({
  tool: "yt-dlp",
  version: "2025.10.22",
  error: "EACCES: permission denied, open '/Users/someone/arroxy/tools/yt-dlp'",
  kind: "first",
  tries: 1,
  outcome: "ok",
  elapsed: 45 * S,
  manifest: "built_in",
  transfer: { bytes: 4 * 1024 * 1024, micros: 8 * S },
  ...r,
});

it.effect(
  "sends old Arroxy's heartbeat once per UTC day, its install's age counted from its first",
  () =>
    Effect.gen(function* () {
      const { srv, start } = yield* harness;
      yield* at("2026-11-11T22:30:00Z");
      const reports = start();
      yield* reports.heartbeat;
      expect(srv.seen).toEqual([
        {
          p: "/1.2.3",
          h: "https://desktop.arroxy",
          r: "new",
          sid: "arroxy",
          ht: "1",
          us: "winget",
          um: "win32-x64",
          uc: "windows-11",
          ut: "uk",
          by: "answer",
        },
      ]);
      // Later the same day, and after a restart, it is not sent again.
      yield* at("2026-11-11T23:59:00Z");
      yield* reports.heartbeat;
      yield* start().heartbeat;
      expect(srv.seen).toHaveLength(1);
      yield* at("2026-11-12T00:01:00Z");
      yield* reports.heartbeat;
      expect(srv.seen).toHaveLength(2);
      expect(srv.seen[1]).toMatchObject({ r: "1-7d" });
    }).pipe(Effect.scoped),
);

it.effect("looks again each hour from its start, sending the next day's heartbeat", () =>
  Effect.gen(function* () {
    const { srv, start } = yield* harness;
    yield* at("2026-11-11T23:30:00Z");
    yield* start().start;
    expect(srv.seen).toHaveLength(1);
    yield* Queue.take(srv.hits);
    yield* TestClock.adjust("1 hour");
    expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", r: "1-7d" });
  }).pipe(Effect.scoped),
);

it.effect("buckets the install's age as old Arroxy does, at each bucket's edges", () =>
  Effect.gen(function* () {
    const today = "2026-11-11";
    const rows: ReadonlyArray<[string | undefined, string]> = [
      ["2026-11-11", "new"],
      ["2026-11-10", "1-7d"],
      ["2026-11-04", "1-7d"],
      ["2026-11-03", "8-30d"],
      ["2026-10-12", "8-30d"],
      ["2026-10-11", "31-90d"],
      ["2026-08-13", "31-90d"],
      ["2026-08-12", "over-90d"],
      // A clock set back: never a new install.
      ["2026-11-12", "1-7d"],
      [undefined, "existing"],
    ];
    for (const [first, age] of rows) expect(installAge(first, today), first).toBe(age);
    // A database that sent heartbeats before it recorded a first day, as
    // old Arroxy's import leaves one, reads as of unknown age.
    const { srv, sql, start } = yield* harness;
    yield* sql`UPDATE host_heartbeat SET last_day = '2026-11-01'`;
    yield* at("2026-11-11T12:00:00Z");
    yield* start().heartbeat;
    expect(srv.seen).toMatchObject([{ r: "existing" }]);
  }).pipe(Effect.scoped),
);

it("buckets a setup's time and speed and the OS release as old Arroxy does, at each edge", () => {
  const field = (q: string, k: string) => new URLSearchParams(q).get(k);
  const elapsed: ReadonlyArray<[number, string]> = [
    [10 * S - 1, "0-10s"],
    [10 * S, "10-30s"],
    [30 * S, "30s-2m"],
    [120 * S, "2-5m"],
    [300 * S, "5-15m"],
    [900 * S - 1, "5-15m"],
    [900 * S, "15m-plus"],
  ];
  for (const [us, bucket] of elapsed)
    expect(field(setupQuery(system, report({ elapsed: us }), "answer"), "r"), String(us)).toBe(
      bucket,
    );
  // Over 8 seconds, a megabyte is one Mbps.
  const speeds: ReadonlyArray<[number, number, string]> = [
    [256 * 1024 - 1, 8 * S, "unknown"],
    [256 * 1024, 250_000 - 1, "unknown"],
    [499_999, 8 * S, "0-0.5mbps"],
    [500_000, 8 * S, "0.5-2mbps"],
    [2_000_000, 8 * S, "2-10mbps"],
    [10_000_000, 8 * S, "10mbps-plus"],
  ];
  for (const [bytes, micros, bucket] of speeds)
    expect(
      field(setupQuery(system, report({ transfer: { bytes, micros } }), "answer"), "uco"),
      `${bytes}`,
    ).toBe(bucket);
  const { transfer: _, ...unmeasured } = report();
  expect(field(setupQuery(system, unmeasured, "answer"), "uco")).toBe("unknown");
  const releases: ReadonlyArray<[string, string, string]> = [
    ["win32", "10.0.21999", "windows-10"],
    ["win32", "10.0.22000", "windows-11"],
    ["darwin", "15.2", "macos-15"],
    ["linux", "6.8.0-45-generic", "linux-6.8"],
  ];
  for (const [platform, release, label] of releases)
    expect(
      field(heartbeatQuery({ ...system, platform, release }, undefined, "new", "answer"), "uc"),
    ).toBe(label);
  // No channel leaves its field out, as Counterscale's tracker does.
  expect(field(heartbeatQuery(system, undefined, "new", "answer"), "us")).toBeNull();
});

// With no `--channel`, the heartbeat says how the install came by
// the package it is, by old Arroxy's channel names (its install channel
// check, `winget` for an installer WinGet ran), so the collector counts
// both alike; a Snap, which old Arroxy never shipped, by its own name.
// The server image's `--channel` names it whatever the package.
it("says how an install came by the package it is, in old Arroxy's names, unless the daemon's flag names it", () => {
  const came = (install: Install, flag?: string) =>
    new URLSearchParams(heartbeatQuery(system, installChannel(flag, install), "new", "answer")).get(
      "us",
    );
  expect({
    installer: came({ kind: "installer", winget: false }),
    winget: came({ kind: "installer", winget: true }),
    portable: came({ kind: "portable", file: "D:\\Arroxy.exe" }),
    scoop: came({ kind: "scoop", file: "C:\\scoop\\apps\\arroxy\\current\\Arroxy.exe" }),
    appimage: came({ kind: "appimage", file: "/a/Arroxy.AppImage" }),
    flatpak: came({ kind: "flatpak" }),
    snap: came({ kind: "snap" }),
    tarball: came({ kind: "tarball", file: "/opt/Arroxy/arroxy-app" }),
    mac: came({ kind: "mac_app", homebrew: false }),
    dmg: came({ kind: "mac_not_moved" }),
    homebrew: came({ kind: "mac_app", homebrew: true }),
    none: came({ kind: "none" }),
    server: came({ kind: "tarball", file: "/opt/Arroxy/arroxy-app" }, "server"),
  }).toEqual({
    installer: "direct",
    winget: "winget",
    portable: "portable",
    scoop: "scoop",
    appimage: "appimage",
    flatpak: "flatpak",
    snap: "snap",
    tarball: "tarball",
    mac: "direct",
    dmg: "direct",
    homebrew: "homebrew",
    none: null,
    server: "server",
  });
});

it.effect(
  "keeps a setup report until the collector takes it, and sends it once more at the next start",
  () =>
    Effect.gen(function* () {
      const { srv, start, kept } = yield* harness;
      yield* at("2026-11-11T12:00:00Z");
      const first = start();
      yield* first.start;
      srv.status = 503;
      yield* first.onSetup(report({ tries: 4, firstFailure: "check", elapsed: 2 * 60 * S + 1 }));
      expect(warmups(srv.seen)).toEqual([
        {
          sid: "arroxy-warmup",
          h: "https://desktop.arroxy",
          p: "/1.2.3/first/a3-plus/ok",
          r: "2-5m",
          by: "answer",
          um: "win32-x64",
          uc: "bundled",
          ut: "yt-dlp:check",
          uco: "2-10mbps",
          ht: "1",
        },
      ]);
      expect(yield* kept).toBe(1);
      // One the core's stop cut short is kept, not sent.
      yield* first.onSetup(report({ outcome: "quit", kind: "update", manifest: "stored" }));
      expect(warmups(srv.seen)).toHaveLength(1);
      expect(yield* kept).toBe(2);
      // The next start sends each once, whatever the collector answers.
      yield* start().start;
      expect(
        warmups(srv.seen)
          .slice(1)
          .map((h) => [h["p"], h["uc"]])
          .toSorted(),
      ).toEqual([
        ["/1.2.3/first/a3-plus/ok", "bundled"],
        ["/1.2.3/update/a1/quit", "last-known-good"],
      ]);
      expect(yield* kept).toBe(0);
      // A 2xx drops it at once; `started` says only what began.
      srv.status = 204;
      const third = start();
      yield* third.start;
      yield* third.onSetup(report({ outcome: "started", elapsed: 0 }));
      expect(warmups(srv.seen).at(-1)).toEqual({
        sid: "arroxy-warmup",
        h: "https://desktop.arroxy",
        p: "/1.2.3/first/a1/started",
        r: "",
        by: "answer",
        um: "win32-x64",
        uc: "bundled",
        ut: "yt-dlp:none",
        uco: "",
        ht: "1",
      });
      expect(yield* kept).toBe(0);
    }).pipe(Effect.scoped),
);

// Bug: `started` was set before the reports kept from earlier starts were
// read and deleted, so a setup that landed in between was both sent at once
// and read back by the start, and went out twice.
it.effect("sends a setup report that lands while the start reads the kept ones once", () =>
  Effect.gen(function* () {
    const { srv, sql, start } = yield* harness;
    yield* at("2026-11-11T12:00:00Z");
    let injected = false;
    let landing: Fiber.Fiber<void> | undefined;
    let reports: ReturnType<typeof start> | undefined;
    // The start's first look at the kept reports waits for a setup to land.
    const landsFirst = new Proxy(sql, {
      apply: (target, self, args: [TemplateStringsArray, ...unknown[]]) => {
        const query = Reflect.apply(target, self, args) as Effect.Effect<unknown>;
        if (injected || reports === undefined || !args[0].join("").includes("host_reports"))
          return query;
        injected = true;
        const setup = reports.onSetup(report());
        return Effect.gen(function* () {
          landing = yield* Effect.forkChild(setup, { startImmediately: true });
          yield* Effect.promise(() => new Promise((done) => setImmediate(done)));
          return yield* query;
        });
      },
    });
    reports = start(undefined, landsFirst);
    yield* reports.start;
    if (landing !== undefined) yield* Fiber.join(landing);
    expect(landing).toBeDefined();
    expect(warmups(srv.seen)).toHaveLength(1);
  }).pipe(Effect.scoped),
);

it.effect("keeps only the newest four setup reports, and drops them after a week", () =>
  Effect.gen(function* () {
    const { srv, start, kept, sql } = yield* harness;
    yield* at("2026-11-01T12:00:00Z");
    srv.status = 503;
    const first = start();
    yield* first.start;
    for (const tries of [1, 2, 3, 4, 5]) yield* first.onSetup(report({ tries, outcome: "failed" }));
    expect(
      (yield* sql<{ query: string }>`SELECT query FROM host_reports ORDER BY id`).map((r) =>
        new URLSearchParams(r.query).get("p"),
      ),
    ).toEqual([
      "/1.2.3/first/a2/failed",
      "/1.2.3/first/a3-plus/failed",
      "/1.2.3/first/a3-plus/failed",
      "/1.2.3/first/a3-plus/failed",
    ]);
    const sent = warmups(srv.seen).length;
    yield* at("2026-11-08T12:00:01Z");
    yield* start().start;
    expect(warmups(srv.seen)).toHaveLength(sent);
    expect(yield* kept).toBe(0);
  }).pipe(Effect.scoped),
);

it.effect("sends nothing while turned off, and turning off drops the setup reports waiting", () =>
  Effect.gen(function* () {
    const { srv, start, kept, on } = yield* harness;
    yield* at("2026-11-11T12:00:00Z");
    srv.status = 503;
    const reports = start();
    yield* reports.onSetup(report());
    expect(yield* kept).toBe(1);
    on.yes = false;
    yield* reports.settingChanged;
    expect(yield* kept).toBe(0);
    yield* reports.start;
    yield* reports.onSetup(report());
    yield* reports.heartbeat;
    expect(srv.seen).toEqual([]);
    expect(yield* kept).toBe(0);
  }).pipe(Effect.scoped),
);

// Each downloader's answers are counted per UTC day, site, downloader,
// tool version, identity and answer, for the day's report.
it.effect(
  "counts each downloader's answers per UTC day under the Arroxy version that counted them, and none while turned off",
  () =>
    Effect.gen(function* () {
      const { start, on } = yield* harness;
      const reports = start();
      const ytdlp = {
        site: "vimeo",
        ruled: true,
        downloader: "yt-dlp",
        version: "2026.11.23",
        identity: "anonymous",
      } as const;
      const { ruled: _ruled, ...rest } = ytdlp;
      const counted = { ...rest, app: APP_VERSION };
      yield* at("2026-11-11T23:59:59Z");
      yield* reports.onAnswer({ ...ytdlp, answer: "ok" });
      yield* reports.onAnswer({ ...ytdlp, answer: "ok" });
      yield* reports.onAnswer({ ...ytdlp, answer: "unreadable" });
      yield* reports.onAnswer({ ...ytdlp, version: "2026.11.30", answer: "ok" });
      yield* reports.onAnswer({ ...ytdlp, identity: "signed_in", answer: "ok" });
      // A user's own tool's version (a hash of its file) is counted as `own`.
      yield* reports.onAnswer({ ...ytdlp, version: "own:aBcDeFgHiJk", answer: "ok" });
      yield* reports.onAnswer({ ...ytdlp, version: "own:zYxWvUtSrQp", answer: "ok" });
      yield* reports.onAnswer({
        ...ytdlp,
        downloader: "gallery-dl",
        version: "1.30.0",
        answer: "ok",
      });
      yield* at("2026-11-12T00:00:00Z");
      yield* reports.onAnswer({ ...ytdlp, answer: "ok" });
      on.yes = false;
      yield* reports.onAnswer({ ...ytdlp, answer: "ok" });
      const day = (d: string) =>
        Effect.map(reports.answers, (rows) => rows.filter((r) => r.day === d));
      expect(yield* day("2026-11-11")).toEqual(
        expect.arrayContaining([
          { day: "2026-11-11", ...counted, answer: "ok", count: 2 },
          { day: "2026-11-11", ...counted, answer: "unreadable", count: 1 },
          { day: "2026-11-11", ...counted, version: "2026.11.30", answer: "ok", count: 1 },
          { day: "2026-11-11", ...counted, identity: "signed_in", answer: "ok", count: 1 },
          { day: "2026-11-11", ...counted, version: "own", answer: "ok", count: 2 },
          {
            day: "2026-11-11",
            ...counted,
            downloader: "gallery-dl",
            version: "1.30.0",
            answer: "ok",
            count: 1,
          },
        ]),
      );
      expect(yield* day("2026-11-11")).toHaveLength(6);
      expect(yield* day("2026-11-12")).toEqual([
        { day: "2026-11-12", ...counted, answer: "ok", count: 1 },
      ]);
      // Turning reports off drops what was counted.
      yield* reports.settingChanged;
      expect(yield* reports.answers).toEqual([]);
    }).pipe(Effect.scoped),
);

// A site goes by its key where it has a rule, else by its main domain (the
// public suffix list's), and a host no public site can be as `private`.
it.each([
  ["instagram", true, "instagram"],
  ["someone.example.com", false, "example.com"],
  ["blog.someone.example.co.uk", false, "example.co.uk"],
  ["example.org", false, "example.org"],
  ["someone.github.io", false, "github.io"],
  ["nas.", false, "private"],
  ["nas", false, "private"],
  ["192.168.1.20", false, "private"],
  ["[::1]", false, "private"],
  ["printer.local", false, "private"],
  ["files.lan", false, "private"],
  ["wiki.internal", false, "private"],
  ["router.home.arpa", false, "private"],
  ["abcdef.onion", false, "private"],
  ["localhost", false, "private"],
  ["host.example.com:8080", false, "private"],
  ["mystery.notarealtld", false, "private"],
])("a site of %s (rule: %s) is counted as %s", (key, ruled, label) => {
  expect(siteLabel(key, ruled)).toBe(label);
});

// Each ended day's counts go out once, the most used 40 of them as hits of
// their own and the rest as one `more`, each kept until the collector
// answers, and none past a week.
it.effect(
  "sends each ended day's answer counts as hits of their own, the most used forty and the rest as one `more`, keeps them while the collector fails, drops them after a week, and sends none of today's",
  () =>
    Effect.gen(function* () {
      const { srv, start, sql } = yield* harness;
      const reports = start();
      const answer = (site: string, n: number) => ({
        site,
        ruled: false,
        downloader: "gallery-dl",
        version: "1.33.0",
        identity: "anonymous" as const,
        answer: "ok",
        n,
      });
      yield* at("2026-11-20T12:00:00Z");
      // Forty-two sites that day, the first the most used.
      for (let i = 0; i < 42; i++) {
        const { n, ...a } = answer(`blog.d${String(i).padStart(2, "0")}.com`, 42 - i);
        for (let k = 0; k < Math.min(n, 3); k++) yield* reports.onAnswer(a);
      }
      yield* at("2026-11-13T12:00:00Z");
      yield* reports.onAnswer(answer("old.example.com", 1));
      yield* at("2026-11-21T00:30:00Z");
      yield* reports.onAnswer(answer("today.example.com", 1));
      srv.status = 500;
      yield* reports.sendAnswers;
      const failed = srv.seen.length;
      expect(failed).toBeGreaterThan(0);
      expect((yield* sql<{ n: number }>`SELECT count(*) AS n FROM host_answers`)[0]?.n).toBe(
        // Forty answers, the folded `more` and today's: the tail is folded
        // before the first hit goes out.
        40 + 1 + 1,
      );
      srv.status = 200;
      yield* reports.sendAnswers;
      const sent = srv.seen.slice(failed).filter((h) => h["sid"] === "arroxy-answers");
      expect(sent).toHaveLength(41);
      expect(sent[0]).toEqual({
        sid: "arroxy-answers",
        h: "https://desktop.arroxy",
        p: `/${APP_VERSION}/d00.com/gallery-dl/ok`,
        r: "2-5",
        uc: "anonymous",
        ut: "gallery-dl:1.33.0",
        by: "answer",
        ht: "1",
      });
      expect(sent.at(-1)).toMatchObject({ p: `/${APP_VERSION}/more`, r: "2-5" });
      // Only today's is left: it hasn't ended.
      expect((yield* reports.answers).map((r) => [r.day, r.site])).toEqual([
        ["2026-11-21", "example.com"],
      ]);
    }).pipe(Effect.scoped),
);

// The tail beyond a day's forty most used is folded into one stored `more`
// before anything is sent, so a look the collector fails halfway sends it as
// the one hit on the next look, not as whatever the top forty then were.
it.effect(
  "sends a day's `more` once when the collector failed it but took the forty, even as new answers change the top forty",
  () =>
    Effect.gen(function* () {
      const { srv, start } = yield* harness;
      const reports = start();
      yield* at("2026-11-20T12:00:00Z");
      for (let i = 0; i < 42; i++)
        yield* reports.onAnswer({
          site: `blog.d${String(i).padStart(2, "0")}.com`,
          ruled: false,
          downloader: "gallery-dl",
          version: "1.33.0",
          identity: "anonymous",
          answer: "ok",
        });
      yield* at("2026-11-21T12:00:00Z");
      srv.failing = (h) => h["p"]?.endsWith("/more") === true;
      yield* reports.sendAnswers;
      expect(srv.seen.filter((h) => h["p"]?.endsWith("/more"))).toHaveLength(1);
      expect(srv.seen).toHaveLength(41);
      srv.failing = undefined;
      yield* reports.sendAnswers;
      expect(srv.seen).toHaveLength(42);
      expect(srv.seen.at(-1)).toMatchObject({ p: `/${APP_VERSION}/more`, r: "2-5" });
      expect(yield* reports.answers).toEqual([]);
    }).pipe(Effect.scoped),
);

// Reports turned off while a day's hits are going out stop the rest, and
// drop what is left at the setting's change.
it.effect("stops sending a day's answers when reports are turned off between two hits", () =>
  Effect.gen(function* () {
    const { srv, start, on } = yield* harness;
    const reports = start();
    yield* at("2026-11-20T12:00:00Z");
    for (const site of ["a.example.com", "b.example.com", "c.example.com"])
      yield* reports.onAnswer({
        site,
        ruled: false,
        downloader: "gallery-dl",
        version: "1.33.0",
        identity: "anonymous",
        answer: "ok",
      });
    yield* at("2026-11-21T12:00:00Z");
    srv.failing = () => {
      on.yes = false;
      return false;
    };
    yield* reports.sendAnswers;
    expect(srv.seen).toHaveLength(1);
  }).pipe(Effect.scoped),
);

// `by` says whether the user's answer or the place's default let a
// report go out.
it.effect("says by `default` while the user hasn't answered, and by `answer` once they have", () =>
  Effect.gen(function* () {
    const { srv, start, on } = yield* harness;
    yield* at("2026-11-11T12:00:00Z");
    // Unanswered where the place lets reports go out.
    on.answered = false;
    const reports = start();
    yield* reports.start;
    expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", by: "default" });
    yield* reports.onSetup(report({ outcome: "started", elapsed: 0 }));
    expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy-warmup", by: "default" });
    on.answered = true;
    yield* reports.onSetup(report({ outcome: "started", elapsed: 0 }));
    expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy-warmup", by: "answer" });
  }).pipe(Effect.scoped),
);

// An HTTP proxy recording each request it forwards, as undici sends one for
// an http:// URL, on a port picked before it listens, so a route can name
// it while nothing listens there.
const proxyOn = (port: number) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly seen: Array<string>; readonly s: http.Server }>((resume) => {
      const seen: Array<string> = [];
      const s = http.createServer((req, res) => {
        seen.push(req.url ?? "");
        const up = http.request(
          req.url ?? "",
          { method: req.method, headers: req.headers },
          (r) => {
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          },
        );
        up.on("error", () => res.destroy());
        req.pipe(up);
      });
      s.listen(port, "127.0.0.1", () => resume(Effect.succeed({ seen, s })));
    }),
    (p) =>
      Effect.sync(() => {
        p.s.closeAllConnections();
        p.s.close();
      }),
  );
const freePort = Effect.callback<number>((resume) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => {
    const port = (s.address() as AddressInfo).port;
    s.close(() => resume(Effect.succeed(port)));
  });
});

// A request of Host's own on a route found down holds before it goes
// out; a report doesn't wait, so the heartbeat is lost for the day and a
// setup report is kept for the next start, a new core that checks afresh.
it.effect(
  "goes out through the route's proxy, and while it is down sends nothing, keeping a setup report for the next start",
  () =>
    Effect.gen(function* () {
      const { srv, start, kept, route } = yield* harness;
      yield* at("2026-11-11T12:00:00Z");
      const port = yield* freePort;
      route.now = { _tag: "proxy", url: `http://127.0.0.1:${port}` };
      const routes = makeRoutes(() => Effect.void);
      expect(yield* routes.downAfter(route.now, yield* now)).toMatchObject({ code: "route_down" });
      // The proxy answers, but this start holds its route down until a
      // recheck: nothing goes to it.
      const proxy = yield* proxyOn(port);
      const first = start(routes);
      yield* first.start;
      yield* first.onSetup(report({ outcome: "failed", tries: 2 }));
      expect(proxy.seen).toEqual([]);
      expect(srv.seen).toEqual([]);
      expect(yield* kept).toBe(1);
      // The next start finds the proxy up: it sends the kept setup report
      // through it, then a new one, and not the heartbeat already counted
      // today.
      const next = start();
      yield* next.start;
      yield* next.onSetup(report());
      expect(srv.seen.map((h) => h["p"])).toEqual(["/1.2.3/first/a2/failed", "/1.2.3/first/a1/ok"]);
      expect(proxy.seen.map((u) => new URL(u).href.split("?")[0])).toEqual([srv.url, srv.url]);
      expect(yield* kept).toBe(0);
    }).pipe(Effect.scoped),
);

// The daemon's own `Intl` says en-US wherever its environment names no
// language, which is every Mac app's: the heartbeat's language is the OS's.
it("says the OS's language as the heartbeat's, and the daemon's own only where the OS names none", async () => {
  const region = (locale: string | undefined) => () =>
    Promise.resolve({ locale, regions: [], timeZone: undefined });
  expect((await Effect.runPromise(systemOf(region("nl-NL")))).locale).toBe("nl-NL");
  expect((await Effect.runPromise(systemOf(region(undefined)))).locale).toBe(
    Intl.DateTimeFormat().resolvedOptions().locale,
  );
});

// The stats server's tests run against this same file under the same hash, so
// a change to the query is made in both places or fails one of them.
const USAGE_WIRE = new URL("./fixtures/usage-wire.json", import.meta.url);
const USAGE_WIRE_SHA256 = "840569b7c6d956dfafe027ee2a07a839cef9418f0c5e3b64c52d8a093e8be271";

it("sends the hits the stats server's example shows, field for field", () => {
  const text = fs.readFileSync(USAGE_WIRE);
  expect(createHash("sha256").update(text).digest("hex")).toBe(USAGE_WIRE_SHA256);
  const { _about, ...example } = JSON.parse(text.toString("utf8")) as Record<string, string>;
  expect(_about).toBeTypeOf("string");
  const unmeasured = (r: Partial<SetupReport>): SetupReport => {
    const { transfer: _t, ...rest } = report(r);
    return rest;
  };
  expect(example).toEqual({
    heartbeat: heartbeatQuery(system, "winget", "1-7d", "answer"),
    setupOk: setupQuery(system, report(), "answer"),
    setupFailed: setupQuery(
      system,
      unmeasured({
        kind: "update",
        tries: 3,
        outcome: "failed",
        manifest: "fetched",
        firstFailure: "network",
      }),
      "default",
    ),
    setupStarted: setupQuery(
      system,
      unmeasured({ outcome: "started", manifest: "stored" }),
      "answer",
    ),
  });
});

it("names its tool in every setup report, whatever the outcome, and sends no language", () => {
  for (const outcome of ["started", "ok", "failed", "stopped", "quit"] as const) {
    const query = new URLSearchParams(
      setupQuery(system, report({ outcome, tool: "ffmpeg" }), "answer"),
    );
    expect(query.get("ut"), outcome).toBe("ffmpeg:none");
    expect(query.has("us"), outcome).toBe(false);
  }
  const failed = report({ firstFailure: "disk" });
  expect(new URLSearchParams(setupQuery(system, failed, "answer")).get("ut")).toBe("yt-dlp:disk");
});
