// The `feedback` ref through the front: `get` shows what a report
// would carry beside the person's words, and `edit` sends it, checked under
// the write lock and sent after it, from the same record.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { openDatabase } from "../src/db.ts";
import { checkImages, type Feedback, type FeedbackBody, type Sent } from "../src/feedback.ts";
import { makeFront } from "../src/front.ts";
import { makeHub } from "../src/hub.ts";
import { redact } from "../src/host.ts";
import type { SignIns } from "../src/signins.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { Tasks } from "../src/tasks.ts";
import type { ToolRow } from "../src/tools.ts";
import { ids } from "../../contract/test/rpc-lines.ts";
import { rules } from "./rules.ts";
import { riff, stillOf, vp8l } from "./webpMake.ts";
import { MAX_MESSAGE } from "../src/loopback.ts";
import { FEEDBACK_IMAGE_BYTES } from "@arroxy/contract/base";

type Obj = { readonly [k: string]: any };
const session = { device: "d", client: "cli" };

// A front over stubs, with the feedback intake a test sets: `sent` records
// each body, `answer` is what the intake said, `hold` stops a send until the
// test lets it go.
const webp = (name: string) =>
  fs.readFileSync(new URL(`./fixtures/webp/${name}.webp`, import.meta.url)).toString("base64");

const harness = (opts: { feedback?: boolean } = {}) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-fb-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const sent: Array<FeedbackBody> = [];
    const posted: Array<ReadonlyArray<Uint8Array>> = [];
    const state: {
      answer: Sent;
      hold: Deferred.Deferred<void> | undefined;
      // Completed as a send begins, for a test that waits on it.
      began: Deferred.Deferred<void> | undefined;
      tools: Array<ToolRow>;
      notices: Array<Obj>;
      setupError: string;
      // The contact the last report carried, as the core keeps it.
      contact: string | undefined;
      // The device's language, which a person may change while a form is open.
      language: string;
      // The machine's release, which an update of the machine moves.
      release: string;
    } = {
      answer: { _tag: "sent", report: "9d0c1c9e-5b57-4f43-9f6a-2d3b4c5d6e7f", unstored: 0 },
      hold: undefined,
      began: undefined,
      tools: [
        { tool: "yt-dlp", state: "setting_up", progress: { done: 10, total: 100, unit: "bytes" } },
      ],
      notices: [],
      setupError: "EACCES: '/home/ann/tools/yt-dlp' token=abc123secret",
      contact: undefined,
      language: "uk-UA",
      release: "6.8",
    };
    const feedback: Feedback = {
      check: checkImages,
      contact: () => Effect.sync(() => state.contact),
      remember: (contact) =>
        Effect.sync(() => {
          state.contact = contact;
        }),
      send: (body, images = []) =>
        Effect.gen(function* () {
          sent.push(body);
          posted.push(images);
          if (state.began !== undefined) yield* Deferred.succeed(state.began, undefined);
          if (state.hold !== undefined) yield* Deferred.await(state.hold);
          return state.answer;
        }),
    };
    const front = makeFront({
      tasks: {
        writeGroupWant: () => Effect.succeed({ outcome: "unchanged", revision: "r" }),
        // An atomic call with no task in it narrows nothing.
        atomically: (_refs: unknown, run: (narrowed: Array<never>) => Effect.Effect<unknown>) =>
          run([]),
      } as unknown as Tasks,
      settings: {
        languageOf: () => Effect.sync(() => state.language),
        thisDevice: Effect.succeed("d"),
      } as unknown as Settings,
      signIns: {} as SignIns,
      hub,
      startId: "s",
      app: "1.2.3",
      contract: 1,
      homes: {} as Homes,
      home: "/home/u",
      sites: rules.names,
      popular: rules.popular,
      tools: () => state.tools,
      retryTool: () => Effect.void,
      found: () => [],
      installs: () => [],
      notices: () => Effect.sync(() => state.notices) as never,
      releaseNotes: { version: "1.2.3", page: "https://example.test/notes/1.2.3" },
      notes: () => Effect.succeed({ language: "en", releases: [] }),
      dismiss: () => Effect.succeed(false),
      diagnostics: Effect.sync(() => ({
        platform: { os: "linux", release: state.release, arch: "x64", runtime: "node" },
        setups: [
          {
            at: 0,
            tool: "yt-dlp",
            version: "2026.1.1",
            kind: "first" as const,
            outcome: "failed" as const,
            tries: 2,
            elapsed: 3_000_000,
            error: state.setupError,
            manifest: "built_in" as const,
          },
        ],
      })) as never,
      redact: (v) => redact(v, "/home/ann", "linux"),
      ...(opts.feedback === false ? {} : { feedback }),
      update: () => undefined,
      routeChanged: Effect.void,
      settingsChanged: Effect.void,
      signInSourceChanged: Effect.void,
      thumbnail: () => Effect.succeed({ _tag: "absent" }),
      results: {} as never,
      snapshot: db.snapshot,
    });
    const call = (method: string, json: unknown) =>
      front.call(method, json, session) as Effect.Effect<Obj, Obj>;
    const get = call("get", { ref: { _tag: "feedback" } });
    const edit = (patch: Obj, extra: Obj = {}) =>
      call("edit", { batch: [{ ref: { _tag: "feedback" }, patch }], ...extra });
    // A client of another kind, as a crash names the one that threw it.
    const callAs = (client: string, method: string, json: unknown) =>
      front.call(method, json, { device: "d", client }) as Effect.Effect<Obj, Obj>;
    return { call, callAs, get, edit, sent, posted, state };
  });

describe("the feedback record", () => {
  it.effect("is absent where the core has no address for feedback", () =>
    Effect.gen(function* () {
      const { get, edit, sent } = yield* harness({ feedback: false });
      expect((yield* get)["_tag"]).toBe("absent");
      // A send there is skipped as no such record, and nothing goes out.
      const report = yield* edit({ message: "hello" });
      expect(report["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_found" }],
      });
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows the machine, the device's language and the diagnostics redacted, as text", () =>
    Effect.gen(function* () {
      const { get } = yield* harness();
      const r = yield* get;
      expect(r).toMatchObject({
        _tag: "feedback",
        app: "1.2.3",
        platform: { os: "linux", release: "6.8", arch: "x64" },
        language: "uk-UA",
      });
      // What a person reads before sending: the home folder and the secret
      // are already out of the text that would leave.
      expect(r["diagnostics"]).toContain("~/tools/yt-dlp");
      expect(r["diagnostics"]).toContain("token=<redacted>");
      expect(r["diagnostics"]).not.toContain("ann");
      expect(r["diagnostics"]).not.toContain("abc123secret");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its revision while a tool's download progresses and changes when the text does",
    () =>
      Effect.gen(function* () {
        const { get, state } = yield* harness();
        const before = (yield* get)["revision"];
        state.tools = [
          {
            tool: "yt-dlp",
            state: "setting_up",
            progress: { done: 90, total: 100, unit: "bytes" },
          },
        ];
        const later = yield* get;
        expect(later["revision"]).toBe(before);
        expect(later["diagnostics"]).not.toContain("progress");
        state.setupError = "ENOSPC: no space left on device";
        expect((yield* get)["revision"]).not.toBe(before);
      }).pipe(Effect.scoped),
  );
});

describe("a feedback send", () => {
  it.effect(
    "sends the message and contact trimmed, and the machine as shown, with no diagnostics when told not to",
    () =>
      Effect.gen(function* () {
        const { edit, sent } = yield* harness();
        const report = yield* edit({
          message: "  Pause forgets itself\n",
          contact: " me@example.com ",
          diagnostics: false,
        });
        const item = report["results"][0];
        expect(item.outcome).toBe("sent");
        expect(item.notices).toHaveLength(1);
        expect(item.notices[0]).toMatchObject({
          code: "feedback_sent",
          params: { report: "9d0c1c9e-5b57-4f43-9f6a-2d3b4c5d6e7f" },
        });
        expect(sent).toEqual([
          {
            message: "Pause forgets itself",
            contact: "me@example.com",
            app: "1.2.3",
            platform: { os: "linux", release: "6.8", arch: "x64" },
            language: "uk-UA",
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the diagnostics unless the sender says false, whether or not it named a revision",
    () =>
      Effect.gen(function* () {
        const { get, edit, sent } = yield* harness();
        const shown = yield* get;
        yield* edit({ message: "no word on diagnostics" });
        expect(sent[0]?.diagnostics).toBe(shown["diagnostics"]);
        yield* edit({ message: "no diagnostics", diagnostics: false });
        expect(sent[1]).not.toHaveProperty("diagnostics");
        yield* edit({ message: "current ones", diagnostics: true });
        expect(sent[2]?.diagnostics).toBe(shown["diagnostics"]);
      }).pipe(Effect.scoped),
  );

  it.effect("sends the diagnostics text it showed, when the revision it showed comes back", () =>
    Effect.gen(function* () {
      const { get, edit, sent } = yield* harness();
      const shown = yield* get;
      yield* edit({ message: "see diagnostics", diagnostics: shown["revision"] });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.diagnostics).toBe(shown["diagnostics"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing of the diagnostics when the text changed since it was shown, and says so",
    () =>
      Effect.gen(function* () {
        const { get, edit, sent, state } = yield* harness();
        const shown = yield* get;
        state.setupError = "ENOSPC: no space left on device";
        const report = yield* edit({ message: "x", diagnostics: shown["revision"] });
        expect(report["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["patch", "diagnostics"] }],
        });
        expect(sent).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the contact the last report carried, clears it when a report has none unless told to keep it, and keeps it past a dry run or a send that didn't go",
    () =>
      Effect.gen(function* () {
        const { get, edit, state, sent } = yield* harness();
        expect(yield* get).not.toHaveProperty("contact");
        yield* edit({ message: "x", contact: " me@example.com " });
        expect((yield* get)["contact"]).toBe("me@example.com");
        // A send told to keep the contact goes with none and leaves the remembered one as it is.
        yield* edit({ message: "a vote", keepContact: true });
        expect(sent.at(-1)).not.toHaveProperty("contact");
        expect((yield* get)["contact"]).toBe("me@example.com");
        // A dry run and a send the address refused keep the one before.
        yield* edit({ message: "x", contact: "dry@example.com" }, { dryRun: true });
        state.answer = { _tag: "not_sent" };
        yield* edit({ message: "x", contact: "unsent@example.com" });
        expect((yield* get)["contact"]).toBe("me@example.com");
        state.answer = {
          _tag: "sent",
          report: "9d0c1c9e-5b57-4f43-9f6a-2d3b4c5d6e7f",
          unstored: 0,
        };
        yield* edit({ message: "x", contact: "  " });
        expect(yield* get).not.toHaveProperty("contact");
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a send in an atomic call, whole, so its check runs once", () =>
    Effect.gen(function* () {
      const { get, edit, sent } = yield* harness();
      const shown = yield* get;
      const refused = yield* Effect.flip(
        edit({ message: "x", diagnostics: shown["revision"] }, { atomic: true }),
      );
      expect(refused).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["batch", 0, "ref"], code: "feedback_never_atomic" }],
      });
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends with the diagnostics left out when the revision it showed comes back, and sends nothing, saying changed_since, when the line it showed has changed since",
    () =>
      Effect.gen(function* () {
        const { call, get, sent, state } = yield* harness();
        const shown = yield* get;
        const send = (revision: unknown) =>
          call("edit", {
            batch: [
              { ref: { _tag: "feedback" }, revision, patch: { message: "x", diagnostics: false } },
            ],
          });
        const first = yield* send(shown["revision"]);
        expect(first["results"][0]).toMatchObject({ outcome: "sent" });
        expect(sent).toHaveLength(1);
        expect(sent[0]).not.toHaveProperty("diagnostics");
        // The line that leaves is the language, the app and the machine, which a restart into an
        // update or a change of language moves while the form is open.
        state.language = "de";
        const refused = yield* send(shown["revision"]);
        expect(refused["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["revision"] }],
        });
        expect(sent).toHaveLength(1);
        // A dry run checks the same.
        const dry = yield* call("edit", {
          dryRun: true,
          batch: [
            {
              ref: { _tag: "feedback" },
              revision: shown["revision"],
              patch: { message: "x", diagnostics: false },
            },
          ],
        });
        expect(dry["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["revision"] }],
        });
        // The revision it is shown now goes.
        yield* send((yield* get)["revision"]);
        expect(sent).toHaveLength(2);
        expect(sent[1]?.language).toBe("de");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the line that always leaves its own revision, which a send without the diagnostics names: the diagnostics moving doesn't refuse it, the line moving does",
    () =>
      Effect.gen(function* () {
        const { call, get, sent, state } = yield* harness();
        const shown = yield* get;
        expect(shown["lineRevision"]).toEqual(expect.any(String));
        expect(shown["lineRevision"]).not.toBe(shown["revision"]);
        const send = (revision: unknown) =>
          call("edit", {
            batch: [
              { ref: { _tag: "feedback" }, revision, patch: { message: "x", diagnostics: false } },
            ],
          });
        // Only the diagnostics text moves: a notice, a tool row or a setup's outcome.
        state.setupError = "ENOSPC: no space left on device";
        const later = yield* get;
        expect(later["revision"]).not.toBe(shown["revision"]);
        expect(later["lineRevision"]).toBe(shown["lineRevision"]);
        const went = yield* send(shown["lineRevision"]);
        expect(went["results"][0]).toMatchObject({ outcome: "sent" });
        expect(sent).toHaveLength(1);
        // A send with the diagnostics names the record's whole revision, which the line's alone isn't.
        const whole = yield* call("edit", {
          batch: [
            { ref: { _tag: "feedback" }, revision: shown["lineRevision"], patch: { message: "x" } },
          ],
        });
        expect(whole["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["revision"] }],
        });
        expect(sent).toHaveLength(1);
        // The machine moves, then the language: each is the line moving.
        state.release = "6.9";
        const machine = yield* send(shown["lineRevision"]);
        expect(machine["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["revision"] }],
        });
        state.release = "6.8";
        state.language = "de";
        const refused = yield* send(shown["lineRevision"]);
        expect(refused["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["revision"] }],
        });
        expect(sent).toHaveLength(1);
        // What a refusal or a dry run answers with is the revision to send next: the line's, here.
        expect(refused["results"][0]).toMatchObject({ revision: (yield* get)["lineRevision"] });
      }).pipe(Effect.scoped),
  );

  it.effect("a dry run sends nothing, and gives the revision to send", () =>
    Effect.gen(function* () {
      const { get, edit, sent } = yield* harness();
      const shown = yield* get;
      const report = yield* edit(
        { message: "just checking", diagnostics: shown["revision"] },
        { dryRun: true },
      );
      expect(report["dryRun"]).toBe(true);
      expect(report["results"][0]).toMatchObject({
        outcome: "sent",
        revision: shown["revision"],
      });
      expect(report["results"][0].notices).toEqual([]);
      // It checks the same revision as a send does.
      const stale = yield* edit({ message: "x", diagnostics: "old" }, { dryRun: true });
      expect(stale["results"][0].skipped[0].code).toBe("changed_since");
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reports a send that didn't reach the intake as one skip, with the wait it asked for",
    () =>
      Effect.gen(function* () {
        const { edit, state } = yield* harness();
        state.answer = { _tag: "not_sent", seconds: 61 };
        const waiting = yield* edit({ message: "x" });
        expect(waiting["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "feedback_not_sent", params: { minutes: 2 } }],
        });
        expect(waiting["results"][0].notices).toEqual([]);
        state.answer = { _tag: "not_sent" };
        const down = yield* edit({ message: "x" });
        expect(down["results"][0].skipped[0]).toMatchObject({ code: "feedback_not_sent" });
        expect(down["results"][0].skipped[0].params).toEqual({ minutes: 0 });
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a contact past 200 characters, and leaves a blank one out of the report", () =>
    Effect.gen(function* () {
      const { edit, sent } = yield* harness();
      const refused = yield* Effect.flip(edit({ message: "x", contact: "c".repeat(201) }));
      expect(refused["problems"][0].path).toEqual(["batch", 0, "patch", "contact"]);
      yield* edit({ message: "x", contact: "c".repeat(200) });
      yield* edit({ message: "x", contact: "  " });
      expect(sent[0]?.contact).toBe("c".repeat(200));
      expect(sent[1]).not.toHaveProperty("contact");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a message that is empty, only space, or past 5000 characters, naming the path",
    () =>
      Effect.gen(function* () {
        const { edit, sent } = yield* harness();
        for (const message of ["", "   \n ", "x".repeat(5001)]) {
          const refused = yield* Effect.flip(edit({ message }));
          expect(refused["_tag"], message.slice(0, 8)).toBe("invalid");
          expect(refused["problems"][0].path).toEqual(["batch", 0, "patch", "message"]);
        }
        // A message of exactly 5000 characters goes; so do 5000 code points of emoji.
        yield* edit({ message: "x".repeat(5000) });
        yield* edit({ message: "😀".repeat(5000) });
        expect(sent).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("does not hold the other writes while it waits for the intake", () =>
    Effect.gen(function* () {
      const { call, edit, sent, state } = yield* harness();
      state.hold = yield* Deferred.make<void>();
      state.began = yield* Deferred.make<void>();
      const slow = yield* Effect.forkChild(edit({ message: "slow route" }));
      // The send began: the write lock is released while it waits.
      yield* Deferred.await(state.began);
      expect(sent).toHaveLength(1);
      const other = yield* call("edit", {
        batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }],
      });
      expect(other["results"][0].outcome).toBe("unchanged");
      yield* Deferred.succeed(state.hold, undefined);
      expect((yield* Fiber.join(slow))["results"][0].outcome).toBe("sent");
    }).pipe(Effect.scoped),
  );
});

describe("a feedback send's screenshots", () => {
  it.effect("shows the limits a client reads, outside the revision", () =>
    Effect.gen(function* () {
      const { get } = yield* harness();
      expect((yield* get)["images"]).toEqual({ count: 3, bytes: 2_000_000, side: 2560 });
    }).pipe(Effect.scoped),
  );

  it.effect("strips each screenshot and sends them in order with the report", () =>
    Effect.gen(function* () {
      const { edit, posted } = yield* harness();
      yield* edit({ message: "x", images: [webp("chromium-opaque"), webp("chromium-alpha")] });
      expect(posted[0]?.map((b) => Buffer.from(b).toString("base64"))).toEqual([
        webp("stripped-opaque"),
        webp("stripped-alpha"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("tells of the ones not stored: the count given less the count stored", () =>
    Effect.gen(function* () {
      const { edit, state } = yield* harness();
      state.answer = { _tag: "sent", report: "r", unstored: 2 };
      const all = [webp("chromium-opaque"), webp("chromium-alpha"), webp("chromium-lossless")];
      const item = (yield* edit({ message: "x", images: all }))["results"][0];
      expect(item.outcome).toBe("sent");
      expect(item.notices.map((n: Obj) => n["code"])).toEqual([
        "feedback_sent",
        "feedback_sent_without_images",
      ]);
      // The wire's message is plain text an agent can read, with no template.
      expect(item.notices[1]).toMatchObject({
        params: { count: 2 },
        message: "Report sent without 2 of its screenshots: the feedback service didn't store them",
      });
      state.answer = { _tag: "sent", report: "r", unstored: 0 };
      const none = (yield* edit({ message: "x", images: all }))["results"][0];
      expect(none.notices).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses an animated or non-WebP screenshot, naming its place, and sends nothing", () =>
    Effect.gen(function* () {
      const { edit, sent } = yield* harness();
      const png = Buffer.from("\x89PNG\r\n\x1a\n".padEnd(40, "x")).toString("base64");
      const refused = yield* Effect.flip(
        edit({ message: "x", images: [webp("stripped-alpha"), png] }),
      );
      expect(refused["_tag"]).toBe("invalid");
      expect(refused["problems"][0].path).toEqual(["batch", 0, "patch", "images", 1]);
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("checks them in a dry run and sends nothing", () =>
    Effect.gen(function* () {
      const { edit, sent } = yield* harness();
      const ok = yield* edit({ message: "x", images: [webp("chromium-opaque")] }, { dryRun: true });
      expect(ok["results"][0].outcome).toBe("sent");
      const bad = yield* Effect.flip(edit({ message: "x", images: ["AAAA"] }, { dryRun: true }));
      expect(bad["problems"][0].path).toEqual(["batch", 0, "patch", "images", 0]);
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses more than three by the schema", () =>
    Effect.gen(function* () {
      const { edit, sent } = yield* harness();
      const one = webp("stripped-alpha");
      const four = yield* Effect.flip(edit({ message: "x", images: [one, one, one, one] }));
      expect(four["_tag"]).toBe("invalid");
      expect(four["problems"][0].path.slice(0, 4)).toEqual(["batch", 0, "patch", "images"]);
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a WebP of exactly 2 000 000 bytes and refuses one just over, by the size rule alone",
    () =>
      Effect.gen(function* () {
        const { edit, sent } = yield* harness();
        const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
        // Both are still WebPs the core would take; only their size differs.
        yield* edit({ message: "x", images: [base64(stillOf(2_000_000))] });
        expect(sent).toHaveLength(1);
        const over = yield* Effect.flip(
          edit({ message: "x", images: [base64(stillOf(2_000_002))] }),
        );
        expect(over["problems"][0].path).toEqual(["batch", 0, "patch", "images", 0]);
        // The schema refused it, before the core read its chunks.
        expect(over["problems"][0].message).not.toContain("still WebP");
        expect(sent).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a screenshot over 2560 pixels on its long side, naming its place", () =>
    Effect.gen(function* () {
      const { edit, sent } = yield* harness();
      const wide = Buffer.from(riff(vp8l(2561, 10))).toString("base64");
      const refused = yield* Effect.flip(edit({ message: "x", images: [wide] }));
      expect(refused["problems"][0].path).toEqual(["batch", 0, "patch", "images", 0]);
      expect(refused["message"]).toContain("still WebP with no animation or extra chunks");
      // The reason is a code with its limit, which a client words in its language.
      expect(refused["problems"][0]).toMatchObject({
        code: "not_a_still_webp",
        params: { side: 2560 },
      });
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it("fits three screenshots at the byte limit, the longest message and the longest contact in the loopback message cap", () => {
    // The worst call a client can send: control characters, which JSON
    // writes as six bytes each.
    const image = Buffer.alloc(FEEDBACK_IMAGE_BYTES).toString("base64");
    const payload = {
      batch: [
        {
          ref: { _tag: "feedback" },
          patch: {
            message: "\u0001".repeat(5000),
            contact: "\u0001".repeat(200),
            diagnostics: "0123456789abcdef",
            images: [image, image, image],
          },
        },
      ],
      dryRun: false,
    };
    // The line a client writes for a call (packages/contract/test/rpc-lines.ts).
    const call = `{"_tag":"Request","id":999999999999,"tag":"call","payload":${JSON.stringify({ method: "edit", payload })},${ids},"headers":[]}`;
    expect(Buffer.byteLength(call)).toBeLessThanOrEqual(MAX_MESSAGE);
  });
});

describe("a client's crash", () => {
  const crash = (o: Obj = {}) => ({
    ref: { _tag: "diagnostics" },
    patch: { crash: { message: "x is undefined", ...o } },
  });
  const crashesOf = (call: (m: string, j: unknown) => Effect.Effect<Obj, Obj>) =>
    Effect.map(call("get", { ref: { _tag: "diagnostics" } }), (r) => r["crashes"] ?? []);

  it.effect(
    "shows in the diagnostics and the feedback a person sends, with its client, its part and the core's time, its report naming the diagnostics' new revision, and a send that names the revision before it is skipped",
    () =>
      Effect.gen(function* () {
        const { call, callAs, get } = yield* harness();
        const before = (yield* get)["revision"];
        yield* TestClock.adjust("90 seconds");
        const report = yield* callAs("renderer", "edit", {
          batch: [
            crash({
              part: "done",
              stack: "Error: x is undefined\n    at a (/assets/index.js:1:2)",
            }),
          ],
        });
        const diagnostics = yield* call("get", { ref: { _tag: "diagnostics" } });
        expect(report["results"][0]).toMatchObject({
          outcome: "changed",
          revision: diagnostics["revision"],
        });
        expect(diagnostics["crashes"]).toEqual([
          {
            at: "1970-01-01T00:01:30.000000Z",
            client: "renderer",
            part: "done",
            message: "x is undefined",
            stack: "Error: x is undefined\n    at a (/assets/index.js:1:2)",
            times: 1,
          },
        ]);
        const shown = yield* get;
        expect(shown["diagnostics"]).toContain("at a (/assets/index.js:1:2)");
        const stale = yield* call("edit", {
          batch: [{ ref: { _tag: "feedback" }, revision: before, patch: { message: "it broke" } }],
        });
        expect(stale["results"][0]).toMatchObject({ skipped: [{ code: "changed_since" }] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps no quoted text, link or path from its message or a line of its stacks that isn't a frame, a quote the cut or the line ends included, nor the address before its frames, Safari's too, and the home folder reads ~",
    () =>
      Effect.gen(function* () {
        const { callAs, call } = yield* harness();
        const message =
          "Unexpected token at 4 in \"My trip.mp4\" from https://video.test/watch?v=1 saved in /home/ann/Videos/a.mp4: can't parse 'title'";
        yield* callAs("phone", "edit", {
          batch: [
            crash({
              message,
              stack: `Error: ${message}\n    at b (http://192.168.1.5:8411/assets/index-x.js:3:4)\n    at file:///home/ann/app/main.js:5:6`,
              componentStack: "\n    at Done (http://192.168.1.5:8411/assets/index-x.js:9:9)",
            }),
          ],
        });
        const said =
          "Unexpected token at 4 in <text> from <text> saved in <text> can't parse <text>";
        // Effect's schema errors name where they failed in lines of their own
        // that start with `at`; a title with an apostrophe in a quoted path;
        // a Windows path; a quote the cut ends; Safari's frames.
        const schema = 'Expected string\n  at ["https://video.test/watch?v=1"]';
        yield* callAs("phone", "edit", {
          batch: [
            crash({
              message: schema,
              stack: `SchemaError: ${schema}\n    at d (/assets/i.js:1:1)`,
            }),
            crash({ message: "open '/home/ann/Movies/Don't Stop Me Now.mp4' failed" }),
            crash({ message: "EPERM C:\\Users\\ann\\Videos\\x.mp4 is busy" }),
            crash({ message: `x ${" ".repeat(990)}"My trip to Rome in May"` }),
            crash({
              message: "y",
              stack:
                "e@http://192.168.1.5:8411/assets/index-x.js:7:8\n@http://192.168.1.5:8411/assets/index-x.js:1:2",
            }),
          ],
        });
        const kept = yield* crashesOf(call);
        expect(kept.map((c: Obj) => [c.message, c.stack])).toEqual([
          [said, `Error: ${said}\n    at b (/assets/index-x.js:3:4)\n    at ~/app/main.js:5:6`],
          [
            "Expected string\n  at [<text>]",
            "SchemaError: Expected string\n  at [<text>]\n    at d (/assets/i.js:1:1)",
          ],
          ["open <text> failed", undefined],
          ["EPERM <text> is busy", undefined],
          [`x ${" ".repeat(990)}<text>`, undefined],
          ["y", "e@/assets/index-x.js:7:8\n@/assets/index-x.js:1:2"],
        ]);
        expect(kept[0]).toMatchObject({
          client: "phone",
          componentStack: "\n    at Done (/assets/index-x.js:9:9)",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts the same crash from the same client in times, as the newest; keeps the last ten; cuts a long message to its head; and a dry run keeps none",
    () =>
      Effect.gen(function* () {
        const { callAs, call } = yield* harness();
        const send = (client: string, message: string, extra: Obj = {}) =>
          callAs(client, "edit", { batch: [crash({ message })], ...extra });
        yield* send("renderer", "dry", { dryRun: true });
        expect(yield* crashesOf(call)).toEqual([]);
        yield* send("renderer", "a");
        yield* send("renderer", "b");
        yield* send("phone", "a");
        yield* send("renderer", "a");
        expect((yield* crashesOf(call)).map((c: Obj) => [c.client, c.message, c.times])).toEqual([
          ["renderer", "b", 1],
          ["phone", "a", 1],
          ["renderer", "a", 2],
        ]);
        for (let n = 0; n < 8; n++) yield* send("renderer", `n${n}`);
        const kept = yield* crashesOf(call);
        expect(kept).toHaveLength(10);
        expect([kept[0].client, kept[0].message]).toEqual(["phone", "a"]);
        yield* send("renderer", "y".repeat(5000));
        const long = (yield* crashesOf(call)).at(-1).message as string;
        expect(long.startsWith("y".repeat(1000))).toBe(true);
        expect([...long].length).toBe(1001);
      }).pipe(Effect.scoped),
  );
});
