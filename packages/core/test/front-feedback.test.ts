// The `feedback` ref through the front: `get` shows what a report
// would carry beside the person's words, and `edit` sends it, checked under
// the write lock and sent after it, from the same record.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { forward } from "@arroxy/contract/decode";
import { checkImages, type Feedback, type FeedbackBody, type Sent } from "../src/feedback.ts";
import { makeFront } from "../src/front.ts";
import { makeVotes } from "../src/votes.ts";
import { makeHub } from "../src/hub.ts";
import { redact } from "../src/host.ts";
import type { LogLine } from "../src/log.ts";
import type { SignIns } from "../src/signins.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { Tasks } from "../src/tasks.ts";
import { rfc3339 } from "../src/time.ts";
import type { ToolRow } from "../src/tools.ts";
import { openFresh } from "./fresh.ts";
import { rules } from "./rules.ts";

type Obj = { readonly [k: string]: any };
type Fill = { readonly at: any; readonly value: any };
const session = { device: "d", client: "cli" };
// A download no core has.
const ABOUT = "01890000-0000-7000-8000-000000000001";

// A front over stubs, with the feedback intake a test sets: `sent` records
// each body, `answer` is what the intake said, `hold` stops a send until the
// test lets it go.
const webp = (name: string) =>
  fs.readFileSync(new URL(`./fixtures/webp/${name}.webp`, import.meta.url)).toString("base64");

const harness = (opts: { feedback?: boolean; languages?: ReadonlyArray<string> } = {}) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-fb-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const sent: Array<FeedbackBody> = [];
    const posted: Array<ReadonlyArray<Uint8Array>> = [];
    // Whose client each came from, as usage reports count what a person sent.
    const senders: Array<string | undefined> = [];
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
      // The votes the core keeps as sent, in the order they went.
      votes: { features: Array<string>; languages: Array<string> };
      queueDies: boolean;
      // The sites of the last downloads, the newest first.
      sites: Array<string>;
      // The log's lines, the newest first.
      log: Array<LogLine>;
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
      votes: { features: [], languages: [] },
      queueDies: false,
      sites: [],
      log: [],
    };
    const feedback: Feedback = {
      check: checkImages,
      contact: () => Effect.sync(() => state.contact),
      remember: (contact) =>
        Effect.sync(() => {
          state.contact = contact;
        }),
      voted: () =>
        Effect.sync(() => ({
          features: [...state.votes.features],
          languages: [...state.votes.languages],
        })),
      keepVote: (vote: { readonly kind: "feature" | "language"; readonly id: string }) =>
        Effect.sync(() => {
          const kept = vote.kind === "feature" ? state.votes.features : state.votes.languages;
          if (!kept.includes(vote.id)) kept.push(vote.id);
        }),
      send: (body, images = [], _about, by) =>
        Effect.gen(function* () {
          sent.push(body);
          senders.push(by);
          posted.push(images);
          if (state.began !== undefined) yield* Deferred.succeed(state.began, undefined);
          if (state.hold !== undefined) yield* Deferred.await(state.hold);
          return state.answer;
        }),
    };
    const front = makeFront({
      log: {
        tell: () => Effect.void,
        recent: (most, since) =>
          Effect.sync(() =>
            state.log.filter((l) => since === undefined || l.at >= rfc3339(since)).slice(0, most),
          ),
      },
      unfit: undefined,
      tasks: {
        whenInLine: () => {},
        // A queue write that dies, for a batch that fails after its vote.
        writeGroupWant: () =>
          state.queueDies
            ? Effect.die(new Error("the queue's write died"))
            : Effect.succeed({ outcome: "unchanged", revision: "r" }),
        // An atomic call with no task in it narrows nothing.
        atomically: (_refs: unknown, run: (narrowed: Array<never>) => Effect.Effect<unknown>) =>
          run([]),
        // Only the site and the end of each: the rows have tests of their own.
        page: (where: { readonly listTask?: boolean }) =>
          Effect.succeed({
            rows:
              where.listTask === false ? state.sites.map((_, n) => ({ t: { id: `${n}` } })) : [],
          }),
        givenTo: () => Effect.succeed({}),
        taskRecord: (id: string) =>
          Effect.succeed(
            state.sites[Number(id)] === undefined
              ? undefined
              : {
                  added: { at: "2026-01-01T00:00:00Z" },
                  state: { _tag: "done", ended: `2026-01-0${9 - Number(id)}T00:00:00Z` },
                  input: {
                    _tag: "link",
                    // Only this one's link is a title's page with no key.
                    url: `https://${state.sites[Number(id)]}/clip-of-the-day-${id}${state.sites[Number(id)] === "moewalls.com" ? "" : "?token=secret"}`,
                  },
                  summary: { title: `Clip ${id}` },
                  item: { site: state.sites[Number(id)], id: "x" },
                  steps: [],
                  resolved: {},
                  notices: [],
                },
          ),
      } as unknown as Tasks,
      settings: {
        languageOf: () => Effect.sync(() => state.language),
        thisDevice: Effect.succeed("d"),
        askRoutes: () => Effect.succeed(new Map()),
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
      recognize: rules.recognize,
      ruled: rules.ruled,
      linkForReport: rules.linkForReport,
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
      // The languages this build has words for.
      votes: makeVotes({
        feedback: () => (opts.feedback === false ? undefined : feedback),
        hub,
        languages: opts.languages ?? ["en", "de", "pt-BR", "uk", "zh-Hans"],
        devicesChanged: Effect.void,
      }),
      ...(opts.feedback === false ? {} : { feedback }),
      update: () => undefined,
      routeChanged: Effect.void,
      settingsChanged: Effect.void,
      signInSourceChanged: Effect.void,
      thumbnail: () => Effect.succeed({ _tag: "absent" }),
      page: () => Effect.succeed({ _tag: "none", reason: "no_page" }),
      comments: () => Effect.succeed({ _tag: "none" }),
      suggestions: () => Effect.succeed({ _tag: "none" }),
      feed: () => Effect.succeed({ rows: [], gone: [], newlyGone: [] }),
      newestUpload: () => Effect.succeed(undefined),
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
    const vote = (patch: Obj, extra: Obj = {}) =>
      call("edit", { batch: [{ ref: { _tag: "vote" }, patch }], ...extra });
    const votes = call("get", { ref: { _tag: "vote" } });
    return { call, callAs, get, edit, vote, votes, sent, senders, posted, state };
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
});

describe("the sites a report names", () => {
  it.effect(
    "are each once, the newest download's first and then the log's, with whether any other is among them, and absent when neither names any",
    () =>
      Effect.gen(function* () {
        const { get, state } = yield* harness();
        expect(yield* get).not.toHaveProperty("sites");
        state.sites = ["moewalls.com", "youtube", "moewalls.com"];
        expect((yield* get)["sites"]).toEqual({ named: ["moewalls.com", "youtube"] });
        state.sites = ["nas.ann-smith.org", "youtube"];
        const shown = yield* get;
        expect(shown["sites"]).toEqual({ named: ["youtube"], others: true });
        // Those of the log's lines too, though their downloads are long gone.
        const line = { at: rfc3339(0) as LogLine["at"], of: "hold" as const, message: "" };
        state.sites = ["youtube"];
        state.log = [
          { ...line, params: { site: "vimeo" } },
          { ...line, params: { site: "youtube" } },
          { ...line, code: "reddit_list_refused" },
        ];
        expect((yield* get)["sites"]).toEqual({ named: ["youtube", "vimeo", "reddit"] });
        state.sites = [];
        state.log = [{ ...line, params: { site: "…" } }];
        expect((yield* get)["sites"]).toEqual({ named: [], others: true });
        // It may stand among the links offered, which go only on a yes to each.
        expect(shown["diagnostics"]).not.toContain("ann-smith");
      }).pipe(Effect.scoped),
  );
});

it.effect(
  "a report carries the log's newest 50 lines, none older than a week, of the 500 a client can read",
  () =>
    Effect.gen(function* () {
      const { call, get, state } = yield* harness();
      state.log = Array.from({ length: 600 }, (_, n) => ({
        at: rfc3339(n) as LogLine["at"],
        of: "start" as const,
        message: `line ${n}`,
      }));
      const lines = (body: Obj) => (body["log"] as ReadonlyArray<Obj>).map((l) => l["message"]);
      const sent = lines(JSON.parse((yield* get)["diagnostics"]));
      expect([sent[0], sent.at(-1), sent.length]).toEqual(["line 0", "line 49", 50]);
      expect(lines(yield* call("get", { ref: { _tag: "diagnostics" } }))).toHaveLength(500);
      yield* TestClock.adjust("8 days");
      expect(JSON.parse((yield* get)["diagnostics"])).not.toHaveProperty("log");
    }).pipe(Effect.scoped),
);

describe("a feedback send", () => {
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
    "sends the record its revision names as it was shown, with the diagnostics or without, whatever moved while the person wrote",
    () =>
      Effect.gen(function* () {
        const { call, get, sent, state } = yield* harness();
        const shown = yield* get;
        // A client of 1.0.1 names this one in a send without the diagnostics.
        expect(shown["lineRevision"]).toBe(shown["revision"]);
        state.setupError = "ENOSPC: no space left on device";
        state.release = "6.9";
        state.language = "de";
        expect((yield* get)["revision"]).not.toBe(shown["revision"]);
        const send = (revision: unknown, patch: Obj) =>
          Effect.map(
            call("edit", {
              batch: [
                {
                  ref: { _tag: "feedback" },
                  ...(revision === undefined ? {} : { revision }),
                  patch: { message: "x", ...patch },
                },
              ],
            }),
            (r) => r["results"][0] as Obj,
          );
        const line = {
          app: shown["app"],
          platform: shown["platform"],
          language: "uk-UA",
        };
        expect(yield* send(shown["revision"], {})).toMatchObject({ outcome: "sent" });
        expect(sent.at(-1)).toEqual({ message: "x", ...line, diagnostics: shown["diagnostics"] });
        yield* send(shown["revision"], { diagnostics: false });
        expect(sent.at(-1)).toEqual({ message: "x", ...line });
        // Named in the patch alone, as the record's own action does.
        yield* send(undefined, { diagnostics: shown["revision"] });
        expect(sent.at(-1)).toEqual({ message: "x", ...line, diagnostics: shown["diagnostics"] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is skipped as changed since, with the revision to send next, when it names a record the core never showed, two different ones, or one for another download",
    () =>
      Effect.gen(function* () {
        const { call, get, sent, state } = yield* harness();
        const first = (yield* get)["revision"];
        state.language = "de";
        const second = (yield* get)["revision"];
        const send = (o: { about?: string; revision?: unknown; diagnostics?: unknown }) =>
          Effect.map(
            call("edit", {
              batch: [
                {
                  ref: { _tag: "feedback", ...(o.about === undefined ? {} : { about: o.about }) },
                  ...(o.revision === undefined ? {} : { revision: o.revision }),
                  patch: {
                    message: "x",
                    ...(o.diagnostics === undefined ? {} : { diagnostics: o.diagnostics }),
                  },
                },
              ],
            }),
            (r) => r["results"][0] as Obj,
          );
        const refused = (path: ReadonlyArray<string>) => ({
          outcome: "refused",
          revision: second,
          skipped: [{ code: "changed_since", path }],
        });
        expect(yield* send({ revision: "0123456789abcdef" })).toMatchObject(refused(["revision"]));
        expect(yield* send({ diagnostics: "0123456789abcdef" })).toMatchObject(
          refused(["patch", "diagnostics"]),
        );
        expect(yield* send({ revision: first, diagnostics: second })).toMatchObject(
          refused(["patch", "diagnostics"]),
        );
        expect(yield* send({ about: ABOUT, revision: first })).toMatchObject(refused(["revision"]));
        expect(sent).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the record's one action, whose call with the person's words in its slots sends the diagnostics shown and the kept contact, or no diagnostics given false, and is refused at its message slot when left empty",
    () =>
      Effect.gen(function* () {
        const { call, get, sent, posted, state } = yield* harness();
        state.contact = "me@example.com";
        const shown = yield* get;
        expect(shown["actions"].map((a: Obj) => a.code)).toEqual(["send_report"]);
        const action = shown["actions"][0] as Obj;
        const at = (need: string) => action["slots"].find((s: Obj) => s.need === need)?.at;
        const send = (fills: ReadonlyArray<Fill>) => {
          const { method, payload } = forward(action["call"], fills);
          return call(method, payload);
        };
        // Words alone: the diagnostics shown and the kept contact go with them.
        const went = yield* send([{ at: at("message"), value: "The queue forgets a paused task" }]);
        expect(went["results"][0]).toMatchObject({ outcome: "sent" });
        expect(sent.at(-1)).toMatchObject({
          message: "The queue forgets a paused task",
          contact: "me@example.com",
          diagnostics: shown["diagnostics"],
        });
        // Each part of a report has its slot: no diagnostics, another contact, a screenshot.
        yield* send([
          { at: at("message"), value: "x" },
          { at: at("diagnostics"), value: false },
          { at: at("contact"), value: "you@example.com" },
          { at: at("images"), value: [webp("chromium-opaque")] },
        ]);
        expect(sent.at(-1)).not.toHaveProperty("diagnostics");
        expect(sent.at(-1)).toMatchObject({ contact: "you@example.com" });
        expect(posted.at(-1)).toHaveLength(1);
        // No words: refused whole, at the slot the words go in.
        const empty = yield* Effect.flip(send([]));
        expect(empty["problems"]).toContainEqual(
          expect.objectContaining({ path: at("message"), code: "missing" }),
        );
        expect(sent).toHaveLength(2);
      }).pipe(Effect.scoped),
  );
});

describe("the links of a report's downloads", () => {
  const task = (id: string) => ({ _tag: "task", id });
  // The record's send with links, filled as a client fills it.
  const withLinks = (h: Effect.Success<ReturnType<typeof harness>>, fills: Obj) =>
    Effect.gen(function* () {
      const shown = yield* h.get;
      const action = shown["actions"].find((a: Obj) => a.code === "send_report_with_links") as Obj;
      const at = action["slots"].find((s: Obj) => s.need === "links").at as ReadonlyArray<string>;
      const send = (more: Obj) => {
        const { method, payload } = forward(action["call"], [
          { at: [...at.slice(0, -1), "message"], value: "It stops" },
          ...Object.entries(more).map(([k, value]) => ({ at: [...at.slice(0, -1), k], value })),
        ] as never);
        return Effect.map(h.call(method, payload), (r) => r["results"][0] as Obj);
      };
      return yield* send(fills);
    });

  it.effect(
    "are shown beside their titles as they would go, and offered in a send of their own, only where a recent download has one",
    () =>
      Effect.gen(function* () {
        const { call, get, state } = yield* harness();
        const codes = (r: Obj) => r["actions"].map((a: Obj) => a.code);
        state.sites = ["192.168.1.5"];
        const none = yield* get;
        expect(none).not.toHaveProperty("links");
        expect(codes(none)).toEqual(["send_report"]);
        state.sites = ["moewalls.com", "192.168.1.5", "example.org"];
        const shown = yield* get;
        expect(shown["links"]).toEqual([
          { task: task("0"), title: "Clip 0", link: "https://moewalls.com/clip-of-the-day-0" },
          { task: task("2"), title: "Clip 2", link: "https://example.org/" },
        ]);
        expect(codes(shown)).toEqual(["send_report", "send_report_with_links"]);
        // A report about one download asks for no other's.
        const one = (yield* call("get", { ref: { _tag: "feedback", about: "2" } })) as Obj;
        expect(one["links"]).toEqual([
          { task: task("2"), title: "Clip 2", link: "https://example.org/" },
        ]);
        // Only the person's yes puts them in: neither send has one written in.
        for (const a of shown["actions"])
          expect(JSON.stringify(a.call)).not.toMatch(/moewalls|links/);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "go with the report for the downloads the person said yes to, each with its download's place in the diagnostics where those go too",
    () =>
      Effect.gen(function* () {
        const h = yield* harness();
        h.state.sites = ["192.168.1.5", "moewalls.com", "example.org"];
        const yes = { links: [task("1")], linksOk: [task("1")] };
        expect(yield* withLinks(h, yes)).toMatchObject({ outcome: "sent" });
        expect(h.sent.at(-1)).toMatchObject({
          links: [{ row: 1, link: "https://moewalls.com/clip-of-the-day-1" }],
        });
        yield* withLinks(h, { ...yes, diagnostics: false });
        expect(h.sent.at(-1)).toMatchObject({
          links: [{ link: "https://moewalls.com/clip-of-the-day-1" }],
        });
        expect(h.sent.at(-1)).not.toHaveProperty("diagnostics");
        // Left as written, the send carries none.
        yield* withLinks(h, {});
        expect(h.sent.at(-1)).not.toHaveProperty("links");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never go without a yes to those very downloads: the send is skipped naming them, and one the record doesn't offer is changed since",
    () =>
      Effect.gen(function* () {
        const h = yield* harness();
        h.state.sites = ["moewalls.com", "example.org"];
        const unconfirmed = {
          outcome: "refused",
          skipped: [
            {
              code: "links_unconfirmed",
              path: ["patch", "links"],
              params: {
                count: 1,
                links: [
                  { task: "0", title: "Clip 0", link: "https://moewalls.com/clip-of-the-day-0" },
                ],
              },
            },
          ],
        };
        const links = [task("0")];
        expect(yield* withLinks(h, { links })).toMatchObject(unconfirmed);
        // A yes to another download, or to more, is no yes to this one.
        for (const linksOk of [[task("1")], [task("0"), task("1")]])
          expect(yield* withLinks(h, { links, linksOk })).toMatchObject(unconfirmed);
        expect(
          yield* withLinks(h, { links: [task("gone")], linksOk: [task("gone")] }),
        ).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since", path: ["patch", "links"] }],
        });
        expect(h.sent).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("a feedback send's screenshots", () => {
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
});

describe("a client's crash", () => {
  const crash = (o: Obj = {}) => ({
    ref: { _tag: "diagnostics" },
    patch: { crash: { message: "x is undefined", ...o } },
  });
  const crashesOf = (call: (m: string, j: unknown) => Effect.Effect<Obj, Obj>) =>
    Effect.map(call("get", { ref: { _tag: "diagnostics" } }), (r) => r["crashes"] ?? []);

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
});

// A vote is one write any client sends (the window's thumb and Ask for a
// language, a command, an agent's tool): the core words it as a feedback
// report that carries the feature or the language alone, sends it to its
// own address, and keeps that it went, so every client shows it as sent.
describe("a vote", () => {
  // Usage reports count a person's feedback as their yes to the ask for it.
  it.effect("is no feedback a person sent, though it goes as one, nor is an agent's", () =>
    Effect.gen(function* () {
      const { callAs, senders } = yield* harness();
      const send = (client: string, ref: string, patch: Obj) =>
        callAs(client, "edit", { batch: [{ ref: { _tag: ref }, patch }] });
      yield* send("renderer", "feedback", { message: "Works" });
      yield* send("mcp", "feedback", { message: "Works" });
      yield* send("renderer", "vote", { kind: "language", code: "pl" });
      expect(senders).toEqual(["person", "agent", undefined]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "goes to the feedback address naming the feature alone, with no diagnostics or contact, keeps the person's contact, and is kept as sent for every client, once",
    () =>
      Effect.gen(function* () {
        const { vote, votes, get, callAs, sent, state } = yield* harness();
        state.contact = "me@example.com";
        expect(yield* votes).toMatchObject({ _tag: "vote", features: [], languages: [] });
        const report = yield* vote({ kind: "feature", id: "library" });
        expect(report["results"][0]).toMatchObject({
          ref: { _tag: "vote" },
          outcome: "sent",
          notices: [{ code: "feedback_sent" }],
        });
        expect(sent).toEqual([
          {
            message: "I want this: library",
            app: "1.2.3",
            platform: { os: "linux", release: "6.8", arch: "x64" },
            language: "uk-UA",
          },
        ]);
        expect((yield* get)["contact"]).toBe("me@example.com");
        // Another client reads it as sent.
        expect(yield* callAs("phone", "get", { ref: { _tag: "vote" } })).toMatchObject({
          features: ["library"],
          languages: [],
        });
        // A second vote for it sends nothing.
        const again = yield* vote({ kind: "feature", id: "library" });
        expect(again["results"][0]).toMatchObject({ outcome: "unchanged" });
        expect(sent).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    { asked: "pl", kept: "pl" },
    { asked: "pl-PL", kept: "pl" },
    { asked: "pl_PL", kept: "pl" },
    { asked: "zh-TW", kept: "zh-Hant" },
    { asked: "zh-Hant-HK", kept: "zh-Hant" },
    { asked: "sr-Latn", kept: "sr-Latn" },
    // Languages a Chromium build's ICU has no name for.
    { asked: "bo-CN", kept: "bo" },
    { asked: "se-NO", kept: "se" },
    { asked: "sat", kept: "sat" },
  ])(
    "names a language by its language and script, never its region: $asked as $kept",
    ({ asked, kept }) =>
      Effect.gen(function* () {
        const { vote, votes, sent } = yield* harness();
        const report = yield* vote({ kind: "language", code: asked });
        expect(report["results"][0]).toMatchObject({ outcome: "sent" });
        expect(sent[0]).toMatchObject({ message: `I want this language: ${kept}` });
        expect(sent[0]).not.toHaveProperty("diagnostics");
        expect(sent[0]).not.toHaveProperty("contact");
        expect(yield* votes).toMatchObject({ features: [], languages: [kept] });
        // The same language by another region is the same vote.
        expect((yield* vote({ kind: "language", code: kept }))["results"][0].outcome).toBe(
          "unchanged",
        );
      }).pipe(Effect.scoped),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    { asked: "de", shipped: "de" },
    { asked: "de-AT", shipped: "de" },
    { asked: "pt", shipped: "pt-BR" },
    { asked: "pt-PT", shipped: "pt-BR" },
    { asked: "zh-CN", shipped: "zh-Hans" },
    { asked: "EN-gb", shipped: "en" },
  ])(
    "refuses a language Arroxy has words for, by the rule that picks the language shown: $asked has $shipped",
    ({ asked, shipped }) =>
      Effect.gen(function* () {
        const { vote, votes, sent } = yield* harness();
        const report = yield* vote({ kind: "language", code: asked });
        expect(report["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "language_shipped", params: { language: shipped } }],
        });
        expect(sent).toEqual([]);
        expect(yield* votes).toMatchObject({ languages: [] });
      }).pipe(Effect.scoped),
  );

  it.effect("stops counting a language as missing once a build ships it", () =>
    Effect.gen(function* () {
      const { vote } = yield* harness({ languages: ["en", "pl", "zh-Hant"] });
      for (const code of ["pl-PL", "zh-TW"])
        expect((yield* vote({ kind: "language", code }))["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "language_shipped" }],
        });
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a feature the contract doesn't name and a code that names no language", () =>
    Effect.gen(function* () {
      const { vote, sent } = yield* harness();
      const feature = yield* Effect.flip(vote({ kind: "feature", id: "teleport" }));
      expect(feature["problems"][0].path).toEqual(["batch", 0, "patch", "id"]);
      const language = yield* Effect.flip(vote({ kind: "language", code: "not a language" }));
      expect(language["problems"][0].path).toEqual(["batch", 0, "patch", "code"]);
      // Well formed, but no language's name.
      for (const code of ["und", "polish", "qaa", "sgn", "mis", "zxx"]) {
        const none = yield* Effect.flip(vote({ kind: "language", code }));
        expect(none["problems"][0].path, code).toEqual(["batch", 0, "patch", "code"]);
      }
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("a second vote for the same while the first is on its way sends nothing more", () =>
    Effect.gen(function* () {
      const { vote, sent, state } = yield* harness();
      state.hold = yield* Deferred.make<void>();
      state.began = yield* Deferred.make<void>();
      const first = yield* Effect.forkChild(vote({ kind: "language", code: "hu" }));
      yield* Deferred.await(state.began);
      const second = yield* vote({ kind: "language", code: "hu-HU" });
      expect(second["results"][0]).toMatchObject({ outcome: "unchanged" });
      yield* Deferred.succeed(state.hold, undefined);
      expect((yield* Fiber.join(first))["results"][0].outcome).toBe("sent");
      expect(sent).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("two votes for the same planned before either sends send once", () =>
    Effect.gen(function* () {
      const { call, sent } = yield* harness();
      const report = yield* call("edit", {
        batch: [
          { ref: { _tag: "vote" }, patch: { kind: "language", code: "hu" } },
          { ref: { _tag: "vote" }, patch: { kind: "language", code: "hu-HU" } },
        ],
      });
      expect(report["results"].map((r: Obj) => r["outcome"])).toEqual(["sent", "unchanged"]);
      expect(sent).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a batch that fails after its vote leaves nothing held: the next vote for it sends",
    () =>
      Effect.gen(function* () {
        const { call, vote, sent, state } = yield* harness();
        state.queueDies = true;
        yield* Effect.exit(
          call("edit", {
            batch: [
              { ref: { _tag: "vote" }, patch: { kind: "language", code: "hu" } },
              { ref: { _tag: "queue" }, patch: { want: "paused" } },
            ],
          }),
        );
        expect(sent).toEqual([]);
        state.queueDies = false;
        expect((yield* vote({ kind: "language", code: "hu" }))["results"][0].outcome).toBe("sent");
        expect(sent).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is not kept as sent when it didn't reach the intake, and a dry run sends nothing",
    () =>
      Effect.gen(function* () {
        const { vote, votes, sent, state } = yield* harness();
        const dry = yield* vote({ kind: "feature", id: "live" }, { dryRun: true });
        expect(dry["results"][0]).toMatchObject({ outcome: "sent" });
        expect(sent).toEqual([]);
        state.answer = { _tag: "not_sent", seconds: 120 };
        const failed = yield* vote({ kind: "feature", id: "live" });
        expect(failed["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "feedback_not_sent", params: { minutes: 2 } }],
        });
        expect(yield* votes).toMatchObject({ features: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is absent and refused where the core has no feedback address, and refused whole in an atomic call",
    () =>
      Effect.gen(function* () {
        const none = yield* harness({ feedback: false });
        expect((yield* none.votes)["_tag"]).toBe("absent");
        expect((yield* none.vote({ kind: "feature", id: "live" }))["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "not_found" }],
        });
        const { vote, sent } = yield* harness();
        const atomic = yield* Effect.flip(vote({ kind: "feature", id: "live" }, { atomic: true }));
        expect(atomic["problems"]).toEqual([
          expect.objectContaining({ path: ["batch", 0, "ref"], code: "vote_never_atomic" }),
        ]);
        expect(sent).toEqual([]);
      }).pipe(Effect.scoped),
  );
});
