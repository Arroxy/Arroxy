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
import { TestClock } from "effect/testing";
import { openDatabase } from "../src/db.ts";
import { type FeedbackBody, makeFeedback } from "../src/feedback.ts";
import { makeRoutes } from "../src/routes.ts";
import { LOOPBACK, servedRoute } from "./served-route.ts";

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

const direct = servedRoute(
  makeRoutes(() => Effect.void),
  LOOPBACK,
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

// The intake's copy of this example (hand-written, modelled on the core's
// diagnostics record) is checked by the intake's own tests under the same
// hash, so a change to the wire is made in both places or fails one of them.
const WIRE_EXAMPLE = new URL("./fixtures/feedback-report.json", import.meta.url);
const WIRE_EXAMPLE_SHA256 = "4f859c087db129a7450cf72b02b9681da630d78e3564c17984a1ca6d7f625bb9";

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

const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it.effect(
  "a report whose answer was lost goes again under its id, though the diagnostics moved, and one that was changed, carries other links, is about another download, comes an hour later or was answered as sent goes under another",
  () =>
    Effect.gen(function* () {
      const stored: Array<string> = [];
      // Stores each report, and hangs up on the first instead of answering.
      const { url } = yield* listen((req, res) => {
        const chunks: Array<Buffer> = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          stored.push(JSON.parse(Buffer.concat(chunks).toString()).report_id);
          if (stored.length === 1) res.destroy();
          else if (stored.length < 6) res.writeHead(500).end();
          else res.writeHead(201).end();
        });
      });
      const feedback = makeFeedback({ url }, { route: direct });
      const send = (more: Partial<FeedbackBody> = {}, about?: string) =>
        Effect.map(feedback.send({ ...body, ...more }, [], about), (sent) => sent._tag);
      expect(yield* send()).toBe("not_sent");
      yield* send({ message: "Another" });
      yield* send({}, "t-1");
      yield* send({}, "t-2");
      yield* send({ links: [{ link: "https://example.com/a" }] });
      expect(yield* send({ diagnostics: "moved" })).toBe("sent");
      expect(yield* send()).toBe("sent");
      yield* TestClock.adjust("1 hour");
      expect(yield* send({}, "t-1")).toBe("sent");
      const [first, edited, about, other, linked, again, later, muchLater] = stored;
      expect(again).toBe(first);
      expect(new Set([first, edited, about, other, linked, later, muchLater]).size).toBe(7);
    }),
);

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

// The votes sent are kept too, so every client shows them as sent after a restart.
it.effect("keeps the votes sent across a restart, each once, in the order they went", () =>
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
    expect(yield* first.voted()).toEqual({ features: [], languages: [] });
    yield* first.keepVote({ kind: "language", id: "pl" });
    yield* first.keepVote({ kind: "feature", id: "studio" });
    yield* first.keepVote({ kind: "feature", id: "library" });
    yield* first.keepVote({ kind: "feature", id: "studio" });
    expect(yield* (yield* open).voted()).toEqual({
      features: ["studio", "library"],
      languages: ["pl"],
    });
  }).pipe(Effect.scoped),
);
