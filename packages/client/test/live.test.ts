// The live store as a window sees it, over sessions this test plays the
// daemon's side of: what it holds after each watch event, the connection's
// states, where each watch picks up after the session drops, and the
// handshake's states as the window shows them.
import { Cause, Effect, Queue, Deferred, Stream } from "effect";
import { afterEach, expect, it } from "vitest";
import { catalogs } from "../src/catalogs.ts";
import {
  CallRefused,
  callFailureText,
  connectionOf,
  type Dialed,
  type Live,
  type LiveState,
  liveOn,
  refKey,
} from "../src/live.ts";
import { ConnectError, Refused, type Session } from "../src/session.ts";
import { translator } from "../src/text.ts";
import { rowChoice, type Task } from "../src/status.ts";

// The one part of a hello the store reads once a session is open.
const hello = { daemon: { startedAt: "2026-01-01T00:00:00.000Z" } } as never;

// A setting record as the core sends one (hand-written, modeled on `get`
// of a setting: the contract's SettingRecords).
const setting = (key: string) => ({
  _tag: "setting",
  ref: { _tag: "setting", key },
  revision: "1",
  message: key,
  notices: [],
  actions: [],
  spec: {},
  userSet: false,
});
// A which-entries question's row as the core sends one (hand-written,
// modeled on the contract's ListedRecord).
const listed = (walk: { task: string; epoch: number }, i: number) => ({
  _tag: "listed",
  ref: { _tag: "listed", walk, entry: `e${i}` },
  revision: "1",
  message: `e${i}`,
  notices: [],
  actions: [],
  list: { site: "fixture", id: "PL" },
  numbers: {},
  position: i + 1,
  leadsTo: { site: "fixture", id: `v${i}` },
  isList: false,
  probing: false,
});
// A set's action as the core sends it on `watch` (hand-written, modeled on
// the contract's Action with a reach).
const action = (code: string, count: number) => ({
  code,
  message: code,
  reach: { count, of: { _tag: "task", where: {} } },
  call: { _tag: "edit", batch: [] },
});

// A session whose watches send what the test pushes, one event per pull,
// and which records each watch's payload. `push` settles once the store
// has taken every pushed event and asks for the next; `end` ends its
// watches, as a stopping core does; `drop` closes the session, failing its
// watches, as a daemon that went away.
const fakeSession = (call: Session["call"] = () => Effect.succeed({})) => {
  const asked: Array<{ of: unknown; cursor?: string }> = [];
  const events = Effect.runSync(Queue.unbounded<unknown, ConnectError | Cause.Done>());
  const closed = Effect.runSync(Deferred.make<void>());
  let broken: ConnectError | undefined;
  let idle: Array<() => void> = [];
  const pull = Effect.suspend(() => {
    if (Effect.runSync(Queue.size(events)) === 0) {
      for (const done of idle) done();
      idle = [];
    }
    return Queue.take(events);
  });
  const session: Session = {
    hello,
    device: "d1",
    call,
    watch: (payload) => {
      asked.push(payload as never);
      return Stream.fromEffectRepeat(pull);
    },
    closed: Deferred.await(closed),
    broken: () => broken,
  };
  return {
    session,
    asked,
    push: (...es: ReadonlyArray<unknown>) => {
      const taken = new Promise<void>((done) => idle.push(done));
      Effect.runSync(Queue.offerAll(events, es));
      return taken;
    },
    end: () => Effect.runSync(Queue.end(events)),
    drop: () => {
      Effect.runSync(Queue.fail(events, new ConnectError({ code: "closed", message: "closed" })));
      Effect.runSync(Deferred.succeed(closed, undefined));
    },
    // The session ends as one whose core sent a frame the client can't read does.
    unreadable: () => {
      broken = new ConnectError({ code: "unreadable_frame", message: "unreadable" });
      Effect.runSync(Queue.fail(events, broken));
      Effect.runSync(Deferred.succeed(closed, undefined));
    },
  };
};

// Each try to reach the daemon finds the next of `found`; past the last,
// nothing answers.
const dialing = (found: ReadonlyArray<Dialed>) => {
  let i = 0;
  return Effect.sync(() => found[i++] ?? ({ _tag: "unreachable" } as const));
};

let open: Live | undefined;
afterEach(() => open?.close());
const start = (found: ReadonlyArray<Dialed>, startsCore = true) =>
  (open = liveOn(dialing(found), [0], startsCore));

// Resolves with the state once `ok` holds, checked after each change.
const until = (l: Live, ok: (s: LiveState) => boolean) =>
  new Promise<LiveState>((done) => {
    if (ok(l.get())) return done(l.get());
    const off = l.subscribe(() => {
      if (!ok(l.get())) return;
      off();
      done(l.get());
    });
  });
const keys = (s: LiveState, name: string) =>
  [...(s.sets[name]?.records.keys() ?? [])].map((k) => JSON.parse(k).key as string);
const ready = (l: Live) => until(l, (s) => s.connection._tag === "ready");

it("a set's actions and counts are the latest the core sent, each replacing the last", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("sel", { _tag: "task", where: { ids: ["t1", "t2"] } });
  await ready(l);
  const group = (count: number) => ({
    key: { state: "queued" },
    count,
    of: { _tag: "task", where: {} },
  });
  await a.push(
    { _tag: "reset", cursor: "s:1" },
    { _tag: "live", cursor: "s:2" },
    {
      _tag: "actions",
      cursor: "s:3",
      total: 2,
      actions: [action("pause", 2), action("cancel", 2)],
    },
    { _tag: "counts", cursor: "s:4", groups: [group(2)] },
  );
  await a.push(
    { _tag: "actions", cursor: "s:5", total: 2, actions: [action("resume", 1)] },
    { _tag: "counts", cursor: "s:6", groups: [group(1)] },
  );
  const set = l.get().sets["sel"];
  expect(set?.actions?.map((x) => [x.code, x.reach?.count])).toEqual([["resume", 1]]);
  expect(set?.groups?.map((g) => g.count)).toEqual([1]);
});

// Bug: the store copied a set's whole record map into its state on every
// event, so a list question's 40,000 rows arriving after its snapshot, as a
// List all fills its page, cost 200 million copies and froze the window.
// The default time limit is the check: the order and the end state are the
// same either way.
it("a set's 40,000 records arriving after its snapshot show without stalling the window", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "session", session: a.session }]);
  const walk = { task: "t1", epoch: 1 };
  l.follow("rows", { _tag: "listed", where: { walk } });
  await ready(l);
  await a.push({ _tag: "reset", cursor: "s:0" }, { _tag: "live", cursor: "s:1" });
  const n = 40_000;
  await a.push(
    ...Array.from({ length: n }, (_, i) => ({
      _tag: "record",
      view: 1,
      cursor: `s:${i + 2}`,
      record: listed(walk, i),
    })),
  );
  const s = await until(l, (x) => (x.sets["rows"]?.records.size ?? 0) === n);
  expect(s.sets["rows"]?.records.get(refKey({ _tag: "listed", walk, entry: "e0" }))?.message).toBe(
    "e0",
  );
});

it("a long list's first entries show while the rest come, told apart from the whole list until its last one is in", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "session", session: a.session }]);
  await ready(l);
  const walk = { task: "t", epoch: 1 };
  l.follow("rows", { _tag: "listed", where: { walk } });
  const entry = (_: unknown, i: number) => ({
    _tag: "record",
    cursor: `c${i}`,
    view: 1,
    record: listed(walk, i),
  });
  const all = Array.from({ length: 250 }, entry);
  await a.push({ _tag: "reset", cursor: "s" }, ...all.slice(0, 150));
  const first = l.get().sets["rows"];
  expect([...(first?.coming?.values() ?? [])].map((r) => r.message)).toEqual(
    Array.from({ length: 100 }, (_, i) => `e${i}`),
  );
  expect(first?.records.size).toBe(0);
  await a.push(...all.slice(150), { _tag: "live", cursor: "c" });
  const whole = l.get().sets["rows"];
  expect(whole?.records.size).toBe(250);
  expect(whole?.coming).toBeUndefined();
});

// Bug: a window opened only once the core had read every link of a paste of
// thousands left waiting, minutes after a start.
it("a filling set shows with its first record and says more are coming, until its snapshot is in", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("rows", { _tag: "task", where: { quietLookUp: true } }, "filling");
  await ready(l);
  const record = (i: number) => ({
    _tag: "projected",
    view: 1,
    cursor: "s:0",
    record: {
      type: "task",
      ref: { _tag: "task", id: `t${i}` },
      revision: "1",
      fields: {
        "resolved.folder.value": "music",
        "resolved.quality.height.value": 1080,
        "resolved.quality.height.inactive.code": "not_for_kind",
      },
    },
  });
  await a.push({ _tag: "reset", cursor: "s:0" }, record(0));
  expect(l.get().sets["rows"]).toMatchObject({ filling: true });
  expect(l.get().sets["rows"]?.records.size).toBe(1);
  await a.push(record(1), record(2), { _tag: "live", cursor: "s:1" });
  expect(l.get().sets["rows"]?.filling).toBeUndefined();
  // Each with the few choices a row shows, and whether they act on it.
  const rows = [...l.get().sets["rows"]!.records.values()] as unknown as ReadonlyArray<Task>;
  expect(
    rows.map((r) => [rowChoice(r, "folder"), rowChoice(r, "quality.height"), r.resolved]),
  ).toEqual(
    Array.from({ length: 3 }, () => [
      { value: "music" },
      { value: 1080, inactive: { code: "not_for_kind" } },
      undefined,
    ]),
  );
});

it("a set two screens follow stays until both let go, and following it again with the same ref shares its watch", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "session", session: a.session }]);
  await ready(l);
  const of = { _tag: "task", where: { ids: ["t1"] } };
  const first = l.follow("sel", of);
  const second = l.follow("sel", { where: { ids: ["t1"] }, _tag: "task" });
  await a.push({ _tag: "reset", cursor: "s:1" }, { _tag: "live", cursor: "s:2" });
  expect(a.asked).toHaveLength(1);
  first();
  first();
  expect(l.get().sets["sel"]).toBeDefined();
  second();
  await until(l, (s) => s.sets["sel"] === undefined);
});

// Bug: a browser's window with no core running said Arroxy was starting
// forever, though nothing would start one.
it("a window nothing starts a core for says none answers until a session opens, then is ready, and lost once that session's daemon no longer answers", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "unreachable" }, { _tag: "session", session: a.session }], false);
  const seen: Array<unknown> = [l.get().connection];
  l.subscribe(() => {
    const c = l.get().connection;
    if (JSON.stringify(seen.at(-1)) !== JSON.stringify(c)) seen.push(c);
  });
  await ready(l);
  a.drop();
  await until(l, (s) => s.connection._tag === "lost");
  expect(seen).toEqual([
    { _tag: "absent" },
    { _tag: "ready" },
    { _tag: "starting" },
    { _tag: "lost" },
  ]);
});

// Bug: a window whose core stopped cleanly said it stopped unexpectedly,
// since its session closed with no word of why.
it("a window whose core ended its watches before its session ended reads it as stopping, then stopped once nothing answers, never lost, until another core answers", async () => {
  const a = fakeSession();
  const b = fakeSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "unreachable" },
    { _tag: "session", session: b.session },
  ]);
  const seen: Array<unknown> = [l.get().connection];
  l.subscribe(() => {
    const c = l.get().connection;
    if (JSON.stringify(seen.at(-1)) !== JSON.stringify(c)) seen.push(c);
  });
  l.follow("settings", { _tag: "setting", where: {} });
  await ready(l);
  await a.push({ _tag: "reset", cursor: "s:1" }, { _tag: "live", cursor: "s:2" });
  a.end();
  a.drop();
  await until(l, (s) => s.connection._tag === "stopped");
  await ready(l);
  b.drop();
  await until(l, (s) => s.connection._tag === "lost");
  expect(seen).toEqual([
    { _tag: "ready" },
    { _tag: "stopping" },
    { _tag: "stopped" },
    { _tag: "ready" },
    { _tag: "starting" },
    { _tag: "lost" },
  ]);
});
// A reconnect to an updated core names what it learned; an older
// core, which refuses the ask, leaves the keys.  The answer is hand-written,
// modeled on `find { of: schema, fields: [sites, tools, places, off] }`.
it("each session asks the core for its sites' and tools' names and the areas it turns off, reading as ready only once they are in, and a core that refuses leaves none", async () => {
  const asked: Array<unknown> = [];
  // The first answer waits until the test lets it go.
  const answered = Effect.runSync(Deferred.make<void>());
  const answer = {
    _tag: "projected",
    projected: [
      {
        fields: {
          sites: [{ site: "youtube", name: "YouTube" }],
          tools: [],
          places: [{ place: "videos", path: "/Users/ann/Movies" }],
          off: ["youtube_view"],
        },
      },
    ],
  };
  const a = fakeSession((method, payload) => {
    asked.push({ method, payload });
    return Effect.as(Deferred.await(answered), answer);
  });
  const older = fakeSession(() =>
    Effect.fail(new Refused({ refusal: { _tag: "invalid", message: "" } })),
  );
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "session", session: older.session },
  ]);
  await until(l, () => asked.length > 0);
  expect(l.get().connection._tag).toBe("starting");
  Effect.runSync(Deferred.succeed(answered, undefined));
  const named = await ready(l);
  expect([...named.names.sites]).toEqual([["youtube", "YouTube"]]);
  expect([...named.names.places]).toEqual([["videos", "/Users/ann/Movies"]]);
  expect([...named.names.off!]).toEqual(["youtube_view"]);
  expect(asked).toEqual([
    {
      method: "find",
      payload: {
        of: { _tag: "schema" },
        fields: ["sites", "tools", "engines", "places", "home", "off"],
      },
    },
  ]);
  a.drop();
  const keys = await until(l, (s) => s.names.sites.size === 0);
  expect(keys.connection._tag).toBe("ready");
  expect(keys.names.off).toBeUndefined();
});

it("the daemon's state as its hello names it shows as the window's: updating its database between two versions, failed with the boot failure's code, message and parameters, and a state this window doesn't know as starting", () => {
  expect(connectionOf({ code: "migrating", params: { from: 3, to: 4 } })).toEqual({
    _tag: "migrating",
    from: 3,
    to: 4,
  });
  const reason = { code: "database_newer", message: "The database is newer", params: { v: 9 } };
  expect(connectionOf({ code: "failed", params: { reason } })).toEqual({ _tag: "failed", reason });
  expect(connectionOf({ code: "sleeping" })).toEqual({ _tag: "starting" });
});

it("a watch the core refuses says so on its set, and a call it refuses rejects with the core's refusal", async () => {
  const refusal = { _tag: "not_built", message: "This core doesn't serve this yet" };
  const a = fakeSession(() => Effect.fail(new Refused({ refusal })));
  a.session = { ...a.session, watch: () => Stream.fail(new Refused({ refusal })) } as Session;
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("profiles", { _tag: "profile", where: {} });
  const s = await until(l, (x) => x.sets["profiles"]?.refused !== undefined);
  expect(s.sets["profiles"]?.refused).toEqual({ code: "not_built", message: refusal.message });
  await expect(l.call("edit", { batch: [] })).rejects.toEqual(new CallRefused(refusal));
});

it("a call stopped while it waits is cancelled in its session, and rejects", async () => {
  let cancelled = 0;
  const a = fakeSession((method) =>
    method === "plan"
      ? Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => cancelled++)))
      : Effect.succeed({}),
  );
  const l = start([{ _tag: "session", session: a.session }]);
  await ready(l);
  const stop = new AbortController();
  const asked = l.call("plan", {}, stop.signal);
  stop.abort();
  await expect(asked).rejects.toBeInstanceOf(ConnectError);
  expect(cancelled).toBe(1);
});

// A failure the core didn't map to a refusal reaches the caller as an error
// that says why, not as a call cut off.
it("a call that fails in the core rejects with the core's reason, which a person reads as the core's problem in their words, not as a call cut off", async () => {
  const a = fakeSession(() => Effect.die(new Error("SqlError: no such column: starts")));
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("settings", { _tag: "setting", where: {} });
  await ready(l);
  const failed = await l.call("get", {}).catch((e: unknown) => e);
  expect(failed).toBeInstanceOf(Error);
  expect(failed).not.toBeInstanceOf(CallRefused);
  expect((failed as Error).message).toContain("no such column: starts");
  expect(callFailureText(translator("en", catalogs), failed)).toBe(
    "Arroxy's core hit a problem (SqlError: no such column: starts)",
  );
});

// Bug: a window whose core had stopped said its call was cut off, the one
// reason it gave for every call made with no session.
it("a call made with no session rejects with why there is none: no core running once it stopped, not answering once it was lost", async () => {
  const a = fakeSession();
  const b = fakeSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "unreachable" },
    { _tag: "session", session: b.session },
  ]);
  const code = () => l.call("get", {}).catch((e: unknown) => (e as ConnectError).code);
  l.follow("settings", { _tag: "setting", where: {} });
  await ready(l);
  await a.push({ _tag: "reset", cursor: "s:1" }, { _tag: "live", cursor: "s:2" });
  a.end();
  a.drop();
  await until(l, (s) => s.connection._tag === "stopped");
  expect(await code()).toBe("none_running");
  await ready(l);
  b.drop();
  await until(l, (s) => s.connection._tag === "lost");
  expect(await code()).toBe("not_answering");
});

// A session whose `find` of `of` answers each page as the test settles it,
// in the order asked, or fails it as a bug in the core does; it records each page asked for.
const pagedSession = () => {
  const pages: Array<{
    page: unknown;
    answer: (v: unknown) => void;
    refuse: () => void;
    fail: () => void;
  }> = [];
  let asked: () => void = () => {};
  const s = fakeSession((method, payload) => {
    const p = payload as { readonly of: { readonly _tag: string }; readonly page?: unknown };
    if (method !== "find" || p.of._tag === "schema") return Effect.succeed({});
    return Effect.callback<unknown, Refused>((resume) => {
      pages.push({
        page: p.page,
        answer: (v) => resume(Effect.succeed(v)),
        refuse: () =>
          resume(Effect.fail(new Refused({ refusal: { _tag: "not_built", message: "no sort" } }))),
        fail: () => resume(Effect.die(new Error("disk I/O error"))),
      });
      asked();
    });
  });
  // Resolves once the store has asked for `n` pages in all.
  const askedFor = (n: number) =>
    new Promise<void>((done) => {
      asked = () => pages.length >= n && done();
      asked();
    });
  return { ...s, pages, askedFor };
};
const page = (ks: ReadonlyArray<string>, next?: string) => ({
  _tag: "records",
  records: ks.map(setting),
  ...(next === undefined ? {} : { next }),
});

it("a paged watch that starts over reads its pages again from the first, as deep as it had read, still showing what it showed until that page is in, and drops a page asked for before; a page the core refuses says so on its set until a page is read", async () => {
  const a = pagedSession();
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("history", { _tag: "setting", where: {} }, { sort: "ended", limit: 2 });
  await ready(l);
  await a.push({ _tag: "reset", cursor: "s:1" }, { _tag: "live", cursor: "s:2" });
  await a.askedFor(1);
  a.pages[0]!.answer(page(["speed_limit", "route", "load_limit"], "p2"));
  await until(l, (x) => x.sets["history"] !== undefined);

  l.more("history");
  await a.askedFor(2);
  await a.push({ _tag: "reset", cursor: "t:1" }, { _tag: "live", cursor: "t:2" });
  await a.askedFor(3);
  expect(keys(l.get(), "history")).toEqual(["speed_limit", "route", "load_limit"]);
  // A page at a time, never one large enough to outgrow what a client can read.
  expect(a.pages[2]!.page).toEqual({ limit: 2 });
  a.pages[2]!.answer(page(["route"], "t2"));
  await a.askedFor(4);
  expect(a.pages[3]!.page).toEqual({ limit: 2, after: "t2" });
  expect(keys(l.get(), "history")).toEqual(["speed_limit", "route", "load_limit"]);
  a.pages[3]!.answer(page(["load_limit"]));
  await until(l, (x) => x.sets["history"]?.more === false);
  a.pages[1]!.answer(page(["gentle"]));
  await a.push({ _tag: "record", view: 1, cursor: "t:3", record: setting("browser") });
  // The page asked for before the start-over, answered after it, added no "gentle".
  expect(keys(l.get(), "history")).toEqual(["route", "load_limit", "browser"]);

  await a.push({ _tag: "reset", cursor: "u:1" }, { _tag: "live", cursor: "u:2" });
  await a.askedFor(5);
  a.pages[4]!.refuse();
  const r = await until(l, (x) => x.sets["history"]?.refused !== undefined);
  expect(r.sets["history"]?.refused).toEqual({ code: "not_built", message: "no sort" });
  await a.push({ _tag: "record", view: 1, cursor: "u:3", record: setting("gentle") });
  expect(l.get().sets["history"]?.refused).toEqual({ code: "not_built", message: "no sort" });
});

it("a page of a paged watch that fails in the core, its first or its next, is read again while the session lasts", async () => {
  const a = pagedSession();
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("history", { _tag: "setting", where: {} }, { sort: "ended", limit: 2 });
  await ready(l);
  await a.push({ _tag: "reset", cursor: "s:1" }, { _tag: "live", cursor: "s:2" });
  await a.askedFor(1);
  a.pages[0]!.fail();
  await a.askedFor(2);
  a.pages[1]!.answer(page(["speed_limit"], "p2"));
  await until(l, (x) => x.sets["history"]?.more === true);

  l.more("history");
  await a.askedFor(3);
  a.pages[2]!.fail();
  await a.askedFor(4);
  a.pages[3]!.answer(page(["route"]));
  await until(l, (x) => x.sets["history"]?.more === false);
  expect(keys(l.get(), "history")).toEqual(["speed_limit", "route"]);
});

it("a paged watch whose session dropped while it read a page, its first or its next, or which was asked for its next with no session, reads it from the next session, which resumes the watch without starting over", async () => {
  const a = pagedSession();
  const b = pagedSession();
  const c = pagedSession();
  const d = pagedSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "session", session: b.session },
    { _tag: "session", session: c.session },
    { _tag: "session", session: d.session },
  ]);
  const of = { _tag: "setting", where: {} };
  l.follow("history", of, { sort: "ended", limit: 2 });
  await ready(l);
  await a.push({ _tag: "reset", cursor: "s:1" }, { _tag: "live", cursor: "s:2" });
  await a.askedFor(1);
  a.drop();
  await b.askedFor(1);
  expect(b.asked).toEqual([{ of, cursor: "s:2" }]);
  expect(b.pages[0]!.page).toEqual({ limit: 2 });
  b.pages[0]!.answer(page(["route"], "p2"));
  const s = await until(l, (x) => x.sets["history"] !== undefined);
  expect(keys(s, "history")).toEqual(["route"]);

  l.more("history");
  await b.askedFor(2);
  b.drop();
  await c.askedFor(1);
  expect(c.pages[0]!.page).toEqual({ limit: 2, after: "p2" });
  c.pages[0]!.answer(page(["gentle"], "p3"));
  await until(l, (x) => x.sets["history"]?.records.size === 2);

  c.drop();
  await until(l, (x) => x.connection._tag !== "ready");
  l.more("history");
  await d.askedFor(1);
  expect(d.pages[0]!.page).toEqual({ limit: 2, after: "p3" });
  d.pages[0]!.answer(page(["cookies_file"]));
  const t = await until(l, (x) => x.sets["history"]?.more === false);
  expect(keys(t, "history")).toEqual(["route", "gentle", "cookies_file"]);
});

// A session whose watches each send what the test pushes to the one it
// names by its `of`, so two watches' frames come in the order the test
// settles them. `push` settles once that watch's store has taken them all.
const cutOff = Symbol("cut off");
const refusedOff = Symbol("refused");
const routedSession = (call: Session["call"] = () => Effect.succeed({})) => {
  const queues = new Map<string, Queue.Queue<unknown, ConnectError | Cause.Done>>();
  const idle = new Map<string, Array<() => void>>();
  const asked = new Map<string, number>();
  const queueOf = (of: unknown) => {
    const k = refKey(of);
    const q =
      queues.get(k) ?? Effect.runSync(Queue.unbounded<unknown, ConnectError | Cause.Done>());
    queues.set(k, q);
    return q;
  };
  const closed = Effect.runSync(Deferred.make<void>());
  const session: Session = {
    hello,
    device: "d1",
    call,
    watch: (payload) => {
      const k = refKey((payload as { of: unknown }).of);
      asked.set(k, (asked.get(k) ?? 0) + 1);
      const q = queueOf((payload as { of: unknown }).of);
      return Stream.fromEffectRepeat(
        Effect.suspend(() => {
          if (Effect.runSync(Queue.size(q)) === 0) {
            for (const done of idle.get(k) ?? []) done();
            idle.set(k, []);
          }
          return Effect.flatMap(Queue.take(q), (v) =>
            v === cutOff
              ? Effect.fail(new Error("snapshot cut off") as never)
              : v === refusedOff
                ? Effect.fail(
                    new Refused({
                      refusal: { _tag: "not_built", message: "no such watch" },
                    }) as never,
                  )
                : Effect.succeed(v),
          );
        }),
      );
    },
    closed: Deferred.await(closed),
  };
  return {
    session,
    // How many times the watch of `of` was asked for.
    asked: (of: unknown) => asked.get(refKey(of)) ?? 0,
    // The watch of `of` fails as one cut off mid-snapshot does, and is asked for again.
    cut: (of: unknown) => Effect.runSync(Queue.offer(queueOf(of), cutOff)),
    // The watch of `of` is refused, as a core that doesn't serve it does.
    refuse: (of: unknown) => Effect.runSync(Queue.offer(queueOf(of), refusedOff)),
    // The session closes, as a daemon that went away.
    drop: () => {
      for (const q of queues.values())
        Effect.runSync(Queue.fail(q, new ConnectError({ code: "closed", message: "closed" })));
      Effect.runSync(Deferred.succeed(closed, undefined));
    },
    push: (of: unknown, ...es: ReadonlyArray<unknown>) => {
      const k = refKey(of);
      const taken = new Promise<void>((done) => idle.set(k, [...(idle.get(k) ?? []), done]));
      Effect.runSync(Queue.offerAll(queueOf(of), es));
      return taken;
    },
  };
};

it("no two sets of the store ever hold different copies of one record, through 300 changes, start overs left without their live, and leaves on three watches, as a fixed seed plays them", async () => {
  // Seeded, hand-made: mulberry32.
  let seed = 20261130;
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: ReadonlyArray<T>): T => xs[Math.floor(next() * xs.length)]!;
  const a = routedSession();
  const l = start([{ _tag: "session", session: a.session }]);
  const watches = [
    { _tag: "setting", where: {} },
    { _tag: "setting", where: { keys: ["route", "speed_limit"] } },
    { _tag: "setting", where: { keys: ["speed_limit"] } },
  ];
  const names = ["base", "pair", "one"];
  watches.forEach((w, i) => l.follow(names[i]!, w));
  await ready(l);
  const records = ["route", "speed_limit"];
  const cursorOf = (i: number, n: number) => `${names[i]}:${n}`;
  const counts = [0, 0, 0];
  const at = (key: string, message: string) => ({ ...setting(key), message });
  // Every watch starts live, with nothing.
  for (const [i, w] of watches.entries())
    await a.push(
      w,
      { _tag: "reset", cursor: cursorOf(i, ++counts[i]!) },
      { _tag: "live", cursor: cursorOf(i, ++counts[i]!) },
    );
  for (let step = 0; step < 300; step++) {
    const i = Math.floor(next() * watches.length);
    const w = watches[i]!;
    const key = pick(w.where.keys ?? records);
    const send = (...es: Array<Record<string, unknown>>) =>
      a.push(w, ...es.map((e) => ({ ...e, cursor: cursorOf(i, ++counts[i]!) })));
    const record = () => ({
      _tag: "record",
      view: 1 + Math.floor(next() * 40),
      record: at(key, `m${step}`),
    });
    const op = next();
    if (op < 0.6) await send(record());
    else if (op < 0.8)
      // A start over: a snapshot of some of its records, live, or left cut off.
      await send(
        { _tag: "reset" },
        ...(next() < 0.7 ? [record()] : []),
        ...(next() < 0.8 ? [{ _tag: "live" }] : []),
      );
    else if (op < 0.9) await send({ _tag: "left", ref: at(key, "").ref });
    else await send(record(), record());
    // After each step: one copy of each record, in every set that holds it.
    const sets = names.map((n) => l.get().sets[n]?.records);
    for (const k of records) {
      const copies = sets.map((s) => [...(s?.entries() ?? [])].find(([x]) => x.includes(k))?.[1]);
      const held = copies.filter((c) => c !== undefined);
      for (const c of held) expect(c).toBe(held[0]);
    }
  }
});

// A task as the core sends one (hand-written, modeled on the contract's
// TaskRecord), whole and as a list's watch asks for it.
const taskRef = { _tag: "task", id: "t1" };
const cutTask = (revision: string) => ({
  type: "task",
  ref: taskRef,
  revision,
  fields: {
    message: revision,
    notices: [],
    actions: [],
    spec: {},
    choicesReach: "task",
    readsProfile: "p1",
    want: "go",
    input: { _tag: "link", url: "https://x.test/v" },
    add: "a1",
    origin: [],
    state: { _tag: "queued" },
    needsPerson: false,
    added: { at: "2026-01-01T00:00:00.000Z", device: "d1", client: "cli" },
    epoch: 1,
    steps: [],
    outputs: [],
    name: "V",
  },
});
const wholeTask = (revision: string, height: number) => {
  const { type, fields, ...envelope } = cutTask(revision);
  const why = { code: "layer", params: { layer: "profile" }, message: "Set in profile" };
  return {
    _tag: type,
    ...envelope,
    ...fields,
    resolved: {
      "quality.height": { value: height, layer: "profile", source: "set", reason: why },
    },
  };
};
it("a task open in its details shows the choices it was last sent, whatever copies its list is sent before or after them, also after a reconnect", async () => {
  const a = routedSession();
  const b = routedSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "session", session: b.session },
  ]);
  const list = { _tag: "task", where: {} };
  // The copy a set shows: its revision and the height it resolved.
  const shown = (name: string) =>
    [...(l.get().sets[name]?.records.values() ?? [])].map((r) => {
      const t = r as { revision?: string; resolved?: { "quality.height"?: { value?: unknown } } };
      return [t.revision, t.resolved?.["quality.height"]?.value];
    })[0];
  const cut = (n: number, view: number) => ({
    _tag: "projected",
    cursor: `l:${n}`,
    view,
    record: cutTask(`r${n}`),
  });
  const whole = (n: number, view: number, height: number) => ({
    _tag: "record",
    cursor: `d:${n}`,
    view,
    record: wholeTask(`r${n}`, height),
  });
  l.follow("rows", list);
  await ready(l);
  await a.push(list, { _tag: "reset", cursor: "l:0" }, cut(2, 6), { _tag: "live", cursor: "l:2" });
  expect(shown("rows")).toEqual(["r2", undefined]);

  l.follow("details", taskRef, "whole");
  await a.push(taskRef, { _tag: "reset", cursor: "d:0" }, whole(1, 5, 720), {
    _tag: "live",
    cursor: "d:1",
  });
  expect([shown("details"), shown("rows")]).toEqual([
    ["r1", 720],
    ["r2", undefined],
  ]);
  // A change of the choices: the list's copy, read last, comes first.
  await a.push(list, cut(3, 8));
  expect(shown("details")).toEqual(["r1", 720]);
  await a.push(taskRef, whole(4, 7, 1080));
  expect([shown("details"), shown("rows")]).toEqual([
    ["r4", 1080],
    ["r3", undefined],
  ]);

  a.drop();
  await until(l, (s) => s.connection._tag !== "ready");
  await ready(l);
  // Both watches go on from where they were, so only what changed is sent.
  await b.push(list, cut(5, 1));
  expect([shown("details"), shown("rows")]).toEqual([
    ["r4", 1080],
    ["r5", undefined],
  ]);
});
