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
import { Effect, Queue } from "effect";
import { TestClock } from "effect/testing";
import type { Route } from "@arroxy/engine/values";
import { noRegion } from "../src/consent.ts";
import type { Install } from "@arroxy/os/installKind";
import {
  type AnswerCount,
  answerQuery,
  heartbeatQuery,
  installAge,
  installChannel,
  makeReports,
  markQuery,
  moreAnswersQuery,
  type ProofCount,
  type ProofSaid,
  proofQuery,
  setupQuery,
  siteLabel,
} from "../src/reports.ts";
import { makeRoutes, type Routes } from "../src/routes.ts";
import { servedRoute } from "./served-route.ts";
import { now } from "../src/time.ts";
import { makeUses, marks } from "../src/uses.ts";
import type { SetupReport } from "../src/tools.ts";
import { openFresh } from "./fresh.ts";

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
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const on = { yes: true, answered: true };
  const route: { now: Route } = { now: { _tag: "direct" } };
  // What was used, and whether the user's answer covers it.
  const covers = { uses: false, proofs: false };
  const mayUses = () => (on.yes && covers.uses ? ("answer" as const) : undefined);
  const uses = makeUses(db.sql, () => mayUses() !== undefined);
  const start = (routes: Routes = makeRoutes(() => Effect.void), sql: typeof db.sql = db.sql) =>
    makeReports(
      { url: srv.url, channel: "winget", paceMs: 0 },
      {
        sql,
        uses: { kept: uses, permit: mayUses, standing: Effect.succeed([]) },
        route: servedRoute(
          routes,
          [srv.url],
          Effect.sync(() => route.now),
        ),
        permit: () => (on.yes ? (on.answered ? "answer" : "default") : undefined),
        permitProofs: () => (on.yes && covers.proofs ? "answer" : undefined),
        region: () => Promise.resolve(noRegion),
        system,
      },
    );
  const kept = Effect.map(
    db.sql<{ n: number }>`SELECT count(*) AS n FROM host_reports`,
    (r) => r[0]?.n,
  );
  return { srv, sql: db.sql, on, covers, uses, route, start, kept };
});

const at = (iso: string) => TestClock.setTime(Date.parse(iso));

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

it.effect(
  "counts YouTube's codes by answer in hits of their own, each once, while the site's answers go as before, and sends and keeps none where the answer doesn't cover them or once reports are off",
  () =>
    Effect.gen(function* () {
      const { srv, on, covers, start } = yield* harness;
      const reports = start();
      const turn = (siteProof: ProofSaid | undefined, answer: string) =>
        reports.onAnswer({
          site: "youtube",
          ruled: true,
          downloader: "yt-dlp",
          version: "2026.12.12",
          identity: "anonymous",
          answer,
          ...(siteProof === undefined ? {} : { siteProof }),
        });
      const proofs = () => srv.seen.filter((h) => h["sid"] === "arroxy-proofs");
      const sentBy = (day: string) =>
        Effect.andThen(at(day), Effect.andThen(reports.sendAnswers, Effect.sync(proofs)));
      yield* at("2026-11-20T12:00:00Z");
      yield* turn("sent", "ok");
      covers.proofs = true;
      expect(yield* sentBy("2026-11-21T12:00:00Z")).toEqual([]);
      expect(srv.seen).toHaveLength(1);
      yield* turn("sent", "ok");
      yield* turn("sent", "ok");
      yield* turn("none", "bot_check");
      yield* turn("not_asked", "ok");
      yield* turn(undefined, "ok");
      yield* sentBy("2026-11-22T12:00:00Z");
      const hit = (p: string, r: string) => ({
        sid: "arroxy-proofs",
        p: `/${APP_VERSION}/youtube/${p}`,
        r,
        by: "answer",
      });
      expect(proofs()).toEqual([
        hit("sent/ok", "2-5"),
        hit("none/bot_check", "1"),
        hit("not_asked/ok", "1"),
      ]);
      expect(srv.seen.slice(1).filter((h) => h["sid"] === "arroxy-answers")).toMatchObject([
        { p: `/${APP_VERSION}/youtube/yt-dlp/ok`, r: "2-5" },
        { p: `/${APP_VERSION}/youtube/yt-dlp/bot_check`, r: "1" },
      ]);
      expect(yield* sentBy("2026-11-22T13:00:00Z")).toHaveLength(3);
      yield* turn("sent", "ok");
      on.yes = false;
      yield* reports.settingChanged;
      on.yes = true;
      expect(yield* sentBy("2026-11-23T12:00:00Z")).toHaveLength(3);
      // The place came to ask first: what waited goes, and no later yes sends it.
      yield* turn("sent", "ok");
      covers.proofs = false;
      yield* sentBy("2026-11-24T12:00:00Z");
      covers.proofs = true;
      expect(yield* sentBy("2026-11-24T13:00:00Z")).toHaveLength(3);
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

// The stats server's tests run against this same file under the same hash, so
// a change to the query is made in both places or fails one of them.
const USAGE_WIRE = new URL("./fixtures/usage-wire.json", import.meta.url);
const USAGE_WIRE_SHA256 = "52c724c465547de47b771eb78621859e481938f5775b6ccd7e2556b685160605";

it("sends the hits the stats server's example shows, field for field", () => {
  const text = fs.readFileSync(USAGE_WIRE);
  expect(createHash("sha256").update(text).digest("hex")).toBe(USAGE_WIRE_SHA256);
  const { _about, ...example } = JSON.parse(text.toString("utf8")) as Record<string, string>;
  expect(_about).toBeTypeOf("string");
  const unmeasured = (r: Partial<SetupReport>): SetupReport => {
    const { transfer: _t, ...rest } = report(r);
    return rest;
  };
  const answered = (a: Partial<AnswerCount>): AnswerCount => ({
    day: "2026-12-22",
    app: "1.2.3",
    site: "youtube",
    downloader: "yt-dlp",
    version: "2026.12.12",
    identity: "anonymous",
    answer: "ok",
    count: 1,
    ...a,
  });
  const proofed = (p: Partial<ProofCount>): ProofCount => ({
    day: "2026-12-22",
    app: "1.2.3",
    site: "youtube",
    proof: "sent",
    answer: "ok",
    count: 1,
    ...p,
  });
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
    answerOk: answerQuery(
      answered({
        site: siteLabel("youtube", true),
        version: "2026.12.12",
        identity: "signed_in",
        count: 30,
      }),
      "answer",
    ),
    answerOtherSite: answerQuery(
      answered({
        site: siteLabel("someone.example.co.uk", false),
        downloader: "gallery-dl",
        version: "own",
        answer: "unreadable",
        count: 3,
      }),
      "default",
    ),
    answerPrivateSite: answerQuery(
      answered({ site: siteLabel("nas.local", false), version: "unknown", answer: "no_reader" }),
      "answer",
    ),
    answersMore: moreAnswersQuery("1.2.3", 12, "answer"),
    proofSent: proofQuery(proofed({ count: 3 }), "answer"),
    proofNone: proofQuery(proofed({ proof: "none", answer: "bot_check" }), "default"),
    proofNotAsked: proofQuery(proofed({ proof: "not_asked", count: 30 }), "answer"),
    marked: markQuery({ day: "2026-11-24", mark: "clip" }, "answer"),
    markedByDefault: markQuery({ day: "2026-11-25", mark: "agent.claude_code" }, "default"),
    // The server counts no other: a new one goes on its list first.
    marks: [...marks].toSorted().join(" "),
  });
});

const marksIn = (srv: Collector) =>
  srv.seen.flatMap((h) => (h["sid"] === "arroxy-used" ? [h["p"]!.slice(1)] : []));

it.effect(
  "sends no mark and keeps none where the answer doesn't cover what was used, while the heartbeat goes, off drops the ones waiting, and a mark goes once a day",
  () =>
    Effect.gen(function* () {
      const { srv, uses, on, covers, start } = yield* harness;
      yield* at("2026-12-01T12:00:00Z");
      const reports = start();
      covers.uses = false;
      yield* uses.note(["clip"]);
      yield* reports.start;
      yield* reports.sendUses;
      expect(srv.seen.map((h) => h["sid"])).toEqual(["arroxy"]);
      covers.uses = true;
      yield* uses.note(["list"]);
      on.yes = false;
      yield* reports.settingChanged;
      on.yes = true;
      yield* reports.sendUses;
      // Noted at each look, and sent once a day: a repeat would say how often.
      yield* reports.sendUses;
      expect(marksIn(srv)).toEqual(["counted"]);
    }).pipe(Effect.scoped),
);
