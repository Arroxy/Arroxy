// Feedback against a stand-in for the maintainers' intake, which
// records each request and answers what the test sets.  The wire is
// hand-written, modeled on the wire the intake documents: a JSON POST with
// the `x-arroxy-upload: feedback-v1` marker and a UUID v4 `report_id`, 2xx
// once stored, 429 with `Retry-After` when it limits the sender.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { openDatabase } from "../src/db.ts";
import { type FeedbackBody, makeFeedback } from "../src/feedback.ts";
import { currentRoute, makeRoutes } from "../src/routes.ts";

const shot = (name: string) =>
  new Uint8Array(fs.readFileSync(new URL(`./fixtures/webp/${name}.webp`, import.meta.url)));

interface Seen {
  readonly method: string | undefined;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
  readonly bytes: Buffer;
}
interface Intake {
  url: string;
  readonly seen: Array<Seen>;
  answer: { status: number; headers?: Record<string, string> };
  // Answers for the next requests, in order, before `answer` takes over.
  answers?: Array<{ status: number; headers?: Record<string, string> }>;
}

const listen = (handler: http.RequestListener) =>
  Effect.acquireRelease(
    Effect.callback<{ server: http.Server; url: string }>((resume) => {
      const server = http.createServer(handler);
      server.listen(0, "127.0.0.1", () =>
        resume(
          Effect.succeed({
            server,
            url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/feedback`,
          }),
        ),
      );
    }),
    ({ server }) => Effect.sync(() => server.closeAllConnections()),
  );

const intake = Effect.gen(function* () {
  const i: Intake = { url: "", seen: [], answer: { status: 201 } };
  const { url } = yield* listen((req, res) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const bytes = Buffer.concat(chunks);
      i.seen.push({ method: req.method, headers: req.headers, body: bytes.toString(), bytes });
      const answer = i.answers?.shift() ?? i.answer;
      res.writeHead(answer.status, answer.headers).end();
    });
  });
  i.url = url;
  return i;
});

const direct = currentRoute(
  makeRoutes(() => Effect.void),
  Effect.succeed({ _tag: "direct" } as const),
);

const body: FeedbackBody = {
  message: "The queue forgets a paused task after an update",
  contact: "me@example.com",
  app: "1.2.3",
  platform: { os: "darwin", release: "26.1", arch: "arm64" },
  language: "uk-UA",
  diagnostics: JSON.stringify({ app: "1.2.3", told: [] }, null, 2),
};

it.effect("sends one JSON report with the intake's marker and answers the id it sent under", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    const sent = yield* makeFeedback({ url: i.url }, { route: direct }).send(body);
    expect(sent._tag).toBe("sent");
    expect(i.seen).toHaveLength(1);
    const [req] = i.seen;
    expect(req?.method).toBe("POST");
    expect(req?.headers["content-type"]).toBe("application/json");
    expect(req?.headers["x-arroxy-upload"]).toBe("feedback-v1");
    const wire = JSON.parse(req?.body ?? "");
    // The report id is a UUID v4, as the intake's validation reads it, and
    // is the one the person is told.
    expect(wire.report_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(sent._tag === "sent" && sent.report).toBe(wire.report_id);
    // Exactly what it was given, the diagnostics text whole and unchanged.
    expect(wire).toEqual({ report_id: wire.report_id, ...body });
  }),
);

// The intake's copy of this example (hand-written, modelled on the core's
// diagnostics record) is checked by the intake's own tests under the same
// hash, so a change to the wire is made in both places or fails one of them.
const WIRE_EXAMPLE = new URL("./fixtures/feedback-report.json", import.meta.url);
const WIRE_EXAMPLE_SHA256 = "a9856c7a482e5788f9970c7d3e52ceb1ca3fa61cdc9bfc98ca673c485295864c";

it.effect("sends the report the intake's example shows, field for field", () =>
  Effect.gen(function* () {
    const text = fs.readFileSync(WIRE_EXAMPLE);
    expect(createHash("sha256").update(text).digest("hex")).toBe(WIRE_EXAMPLE_SHA256);
    const { report_id: _id, images, ...example } = JSON.parse(text.toString("utf8"));
    expect(images).toBe(1);
    const i = yield* intake;
    yield* makeFeedback({ url: i.url }, { route: direct }).send(example, [shot("stripped-opaque")]);
    // The screenshot first, then the report, which counts it.
    expect(i.seen).toHaveLength(2);
    const sent = i.seen[1]?.body ?? "";
    const { report_id } = JSON.parse(sent);
    // Same fields, same types, same order: the example with the id the
    // core made.
    expect(sent).toBe(JSON.stringify({ report_id, ...example, images }));
  }),
);

it.effect("sends each report under a new id", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    const feedback = makeFeedback({ url: i.url }, { route: direct });
    yield* feedback.send(body);
    yield* feedback.send(body);
    const ids = i.seen.map((s) => JSON.parse(s.body).report_id);
    expect(new Set(ids).size).toBe(2);
  }),
);

it.effect(
  "is not sent when the intake limits it, with the wait it asked for, capped at an hour",
  () =>
    Effect.gen(function* () {
      const i = yield* intake;
      const feedback = makeFeedback({ url: i.url }, { route: direct });
      i.answer = { status: 429, headers: { "retry-after": "42" } };
      expect(yield* feedback.send(body)).toEqual({ _tag: "not_sent", seconds: 42 });
      i.answer = { status: 429, headers: { "retry-after": "999999" } };
      expect(yield* feedback.send(body)).toEqual({ _tag: "not_sent", seconds: 3600 });
      // A date, as HTTP also allows, or none, names no wait.
      i.answer = { status: 429, headers: { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" } };
      expect(yield* feedback.send(body)).toEqual({ _tag: "not_sent" });
      i.answer = { status: 429 };
      expect(yield* feedback.send(body)).toEqual({ _tag: "not_sent" });
    }),
);

it.effect("is not sent when the intake refuses or fails, and is never sent a second time", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    const feedback = makeFeedback({ url: i.url }, { route: direct });
    for (const status of [400, 413, 500, 503]) {
      i.answer = { status };
      expect(yield* feedback.send(body), String(status)).toEqual({ _tag: "not_sent" });
    }
    expect(i.seen).toHaveLength(4);
  }),
);

it.effect("sends to the address named and no other: a redirect is a refusal", () =>
  Effect.gen(function* () {
    const elsewhere = yield* intake;
    const first = yield* listen((_req, res) => {
      res.writeHead(307, { location: elsewhere.url }).end();
    });
    const sent = yield* makeFeedback({ url: first.url }, { route: direct }).send(body);
    expect(sent).toEqual({ _tag: "not_sent" });
    expect(elsewhere.seen).toEqual([]);
  }),
);

it.effect("is not sent when nothing listens at the address", () =>
  Effect.gen(function* () {
    // A port that was open a moment ago.
    const { server, url } = yield* listen(() => undefined);
    yield* Effect.callback<void>((resume) => {
      server.close(() => resume(Effect.void));
    });
    expect(yield* makeFeedback({ url }, { route: direct }).send(body)).toEqual({
      _tag: "not_sent",
    });
  }),
);

it.effect("makes no request while its route is held down", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    const held = {
      ...direct,
      gate: () => Effect.succeed({ code: "route_down" } as never),
    };
    expect(yield* makeFeedback({ url: i.url }, { route: held }).send(body)).toEqual({
      _tag: "not_sent",
    });
    expect(i.seen).toEqual([]);
  }),
);

it.effect("goes out on the route the user set: through a proxy when that is the route", () =>
  Effect.gen(function* () {
    // A proxy answers a request for another host with that host's whole
    // address as its target, and stores the report as an intake would.
    const asked: Array<string | undefined> = [];
    const proxy = yield* listen((req, res) => {
      asked.push(req.url);
      req.resume();
      res.writeHead(201).end();
    });
    const viaProxy = currentRoute(
      makeRoutes(() => Effect.void),
      Effect.succeed({ _tag: "proxy", url: proxy.url.replace(/\/feedback$/, "") } as const),
    );
    const sent = yield* makeFeedback(
      { url: "http://intake.example.test/feedback" },
      { route: viaProxy },
    ).send(body);
    expect(sent._tag).toBe("sent");
    expect(asked).toEqual(["http://intake.example.test/feedback"]);
  }),
);

it.effect("tells its owner of a report that went out, and of none that didn't", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    const told = { n: 0 };
    const feedback = makeFeedback(
      { url: i.url },
      { route: direct, onSent: () => Effect.sync(() => void told.n++) },
    );
    i.answer = { status: 500 };
    expect((yield* feedback.send(body))._tag).toBe("not_sent");
    expect(told.n).toBe(0);
    i.answer = { status: 201 };
    expect((yield* feedback.send(body))._tag).toBe("sent");
    expect(told.n).toBe(1);
  }),
);

const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it.effect(
  "posts each screenshot to <address>/image in order, under the report's id, before the report",
  () =>
    Effect.gen(function* () {
      const i = yield* intake;
      const images = [shot("stripped-opaque"), shot("stripped-alpha"), shot("stripped-lossless")];
      const sent = yield* makeFeedback({ url: i.url }, { route: direct }).send(body, images);
      expect(i.seen).toHaveLength(4);
      const report = JSON.parse(i.seen[3]?.body ?? "");
      expect(report.images).toBe(3);
      expect(report.report_id).toMatch(REPORT_ID);
      i.seen.slice(0, 3).forEach((req, n) => {
        expect(req.method).toBe("POST");
        expect(req.headers["content-type"]).toBe("image/webp");
        expect(req.headers["x-arroxy-upload"]).toBe("feedback-v1");
        expect(req.headers["x-arroxy-report"]).toBe(report.report_id);
        expect(req.headers["x-arroxy-image"]).toBe(String(n + 1));
        expect(req.bytes.equals(Buffer.from(images[n] ?? []))).toBe(true);
      });
      expect(sent).toEqual({ _tag: "sent", report: report.report_id, unstored: 0 });
    }),
);

it.effect("sends no `images` field with no screenshots", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    yield* makeFeedback({ url: i.url }, { route: direct }).send(body);
    expect(JSON.parse(i.seen[0]?.body ?? "")).not.toHaveProperty("images");
  }),
);

it.effect(
  "stops at the first screenshot the address refuses, and still sends the report, counting those posted",
  () =>
    Effect.gen(function* () {
      const i = yield* intake;
      i.answers = [{ status: 201 }, { status: 507 }];
      const images = [shot("stripped-opaque"), shot("stripped-alpha"), shot("stripped-lossless")];
      const sent = yield* makeFeedback({ url: i.url }, { route: direct }).send(body, images);
      // Two images posted, none after the refused one, then the report.
      expect(i.seen.map((s) => s.headers["x-arroxy-image"])).toEqual(["1", "2", undefined]);
      expect(JSON.parse(i.seen[2]?.body ?? "").images).toBe(2);
      // Three given, one stored.
      expect(sent).toMatchObject({ _tag: "sent", unstored: 2 });
    }),
);

it.effect("is not sent when the report itself is refused after its screenshots went", () =>
  Effect.gen(function* () {
    const i = yield* intake;
    i.answers = [{ status: 201 }];
    i.answer = { status: 429, headers: { "retry-after": "120" } };
    const sent = yield* makeFeedback({ url: i.url }, { route: direct }).send(body, [
      shot("stripped-opaque"),
    ]);
    expect(sent).toEqual({ _tag: "not_sent", seconds: 120 });
  }),
);

// The contact a report carried is the one thing kept: it comes back after the
// core restarts over the same data, and a report with none clears it.
it.effect(
  "keeps the contact the last report carried across a restart, and forgets it when told none",
  () =>
    Effect.gen(function* () {
      const dir = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-feedback-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      const open = Effect.gen(function* () {
        const db = yield* openDatabase(dir, 1, () => Effect.void);
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        return makeFeedback({ url: "http://127.0.0.1:1" }, { route: direct, sql: db.sql });
      });
      const first = yield* open;
      expect(yield* first.contact()).toBeUndefined();
      yield* first.remember("me@example.com");
      expect(yield* (yield* open).contact()).toBe("me@example.com");
      yield* first.remember(undefined);
      expect(yield* (yield* open).contact()).toBeUndefined();
    }).pipe(Effect.scoped),
);
