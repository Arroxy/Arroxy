// The live store as a window sees it, over sessions this test plays the
// daemon's side of: what it holds after each watch event, the connection's
// states, where each watch picks up after the session drops, and the
// handshake's states as the window shows them.
import { Cause, Effect, Queue, Deferred, Stream } from "effect";
import { afterEach, expect, it } from "vitest";
import {
  CallRefused,
  connectionOf,
  dial,
  type Dialed,
  type Live,
  type LiveState,
  liveOn,
  refKey,
} from "../src/live.ts";
import { ConnectError, Refused, type Session, tokenProver } from "../src/session.ts";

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
    hello: {} as never,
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
const start = (found: ReadonlyArray<Dialed>) => (open = liveOn(dialing(found), [0]));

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

it("a watch's snapshot shows only once it is live, whole; a record leaving goes; and what the window can't read, a `left` for a record it never held, an unknown event or record type, changes nothing and the watch goes on", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("settings", { _tag: "setting", where: {} });
  await ready(l);
  await a.push(
    { _tag: "reset", cursor: "s:1" },
    { _tag: "record", view: 1, cursor: "s:2", record: setting("speed_limit") },
    { _tag: "record", view: 1, cursor: "s:3", record: setting("route") },
  );
  expect(l.get().sets["settings"]).toBeUndefined();
  await a.push({ _tag: "live", cursor: "s:4" });
  expect(keys(l.get(), "settings")).toEqual(["speed_limit", "route"]);

  const before = l.get().sets["settings"];
  await a.push(
    { _tag: "left", cursor: "s:5", ref: { _tag: "setting", key: "gentle" } },
    { _tag: "something_newer", cursor: "s:6" },
    {
      _tag: "record",
      view: 1,
      cursor: "s:7",
      record: { _tag: "playlist_folder", ref: { _tag: "x" } },
    },
  );
  expect(l.get().sets["settings"]).toBe(before);
  await a.push({ _tag: "left", cursor: "s:8", ref: { _tag: "setting", key: "route" } });
  expect(keys(l.get(), "settings")).toEqual(["speed_limit"]);
});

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

it("the window is starting until a session opens, ready with that session's device, and lost once that session's daemon no longer answers", async () => {
  const a = fakeSession();
  const l = start([{ _tag: "unreachable" }, { _tag: "session", session: a.session }]);
  const seen: Array<unknown> = [l.get().connection];
  l.subscribe(() => {
    const c = l.get().connection;
    if (JSON.stringify(seen.at(-1)) !== JSON.stringify(c)) seen.push(c);
  });
  await ready(l);
  expect(l.get().device).toBe("d1");
  a.drop();
  await until(l, (s) => s.connection._tag === "lost");
  expect(seen).toEqual([
    { _tag: "starting" },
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
// The app's own hello found the core hung, which the window's
// endpoint says, so the window shows it isn't answering, never that it
// stopped.
it("a window whose app finds its core hung reads it as hung, not as gone", async () => {
  const d = await Effect.runPromise(
    Effect.scoped(
      dial({ endpoint: async () => ({ _tag: "hung" }), prover: tokenProver("t"), client: "test" }),
    ),
  );
  expect(d).toEqual({ _tag: "hung" });
});

// A reconnect to an updated core names what it learned; an older
// core, which refuses the ask, leaves the keys.  The answer is hand-written,
// modeled on `find { of: schema, fields: [sites, tools, places] }`.
it("each session asks the core for its sites' and tools' names, reading as ready only once they are in, and a core that refuses leaves none", async () => {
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
  expect(asked).toEqual([
    {
      method: "find",
      payload: {
        of: { _tag: "schema" },
        fields: ["sites", "tools", "engines", "places", "home"],
      },
    },
  ]);
  a.drop();
  const keys = await until(l, (s) => s.names.sites.size === 0);
  expect(keys.connection._tag).toBe("ready");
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

it("after the session drops, a watch resumes from its last event's cursor, and one cut off mid-snapshot from the cursor before that snapshot, still showing what it showed", async () => {
  const a = fakeSession();
  const b = fakeSession();
  const c = fakeSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "session", session: b.session },
    { _tag: "session", session: c.session },
  ]);
  const of = { _tag: "setting", where: {} };
  l.follow("settings", of);
  await ready(l);
  await a.push(
    { _tag: "reset", cursor: "s:1" },
    { _tag: "record", view: 1, cursor: "s:2", record: setting("route") },
    { _tag: "live", cursor: "s:3" },
    { _tag: "record", view: 1, cursor: "s:4", record: setting("gentle") },
  );
  a.drop();
  await until(l, () => b.asked.length > 0);
  expect(b.asked).toEqual([{ of, cursor: "s:4" }]);

  // A new start of the daemon resets the watch; the session drops before its `live`.
  await b.push(
    { _tag: "reset", cursor: "t:1" },
    { _tag: "record", view: 1, cursor: "t:2", record: setting("speed_limit") },
  );
  b.drop();
  await until(l, () => c.asked.length > 0);
  expect(c.asked).toEqual([{ of, cursor: "s:4" }]);
  expect(keys(l.get(), "settings")).toEqual(["route", "gentle"]);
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

// A failure the core didn't map to a refusal reaches the caller as an error
// that says why, not as a call cut off.
it("a call that fails in the core rejects with the core's reason, not as a call cut off", async () => {
  const a = fakeSession(() => Effect.die(new Error("SqlError: no such column: starts")));
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("settings", { _tag: "setting", where: {} });
  await ready(l);
  const failed = await l.call("get", {}).catch((e: unknown) => e);
  expect(failed).toBeInstanceOf(Error);
  expect(failed).not.toBeInstanceOf(CallRefused);
  expect((failed as Error).message).toContain("no such column: starts");
});

// A session whose `find` of `of` answers each page as the test settles it,
// in the order asked; it records each page asked for.
const pagedSession = () => {
  const pages: Array<{ page: unknown; answer: (v: unknown) => void; refuse: () => void }> = [];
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

it("a paged watch shows, once its first page is in, every page read so far with each change its watch sends over them; More reads the page after the last; a record that leaves goes, also from a page that was being read as it left", async () => {
  const a = pagedSession();
  const l = start([{ _tag: "session", session: a.session }]);
  l.follow("history", { _tag: "setting", where: {} }, { sort: "ended", limit: 2 });
  await ready(l);
  await a.push(
    { _tag: "reset", cursor: "s:1" },
    { _tag: "record", view: 1, cursor: "s:2", record: setting("browser") },
    { _tag: "live", cursor: "s:3" },
  );
  await a.askedFor(1);
  await a.push({ _tag: "actions", cursor: "s:4", total: 3, actions: [action("remove", 3)] });
  expect(l.get().sets["history"]).toBeUndefined();
  a.pages[0]!.answer(page(["speed_limit", "route"], "p2"));
  let s = await until(l, (x) => x.sets["history"] !== undefined);
  expect(keys(s, "history").toSorted()).toEqual(["browser", "route", "speed_limit"]);
  expect(s.sets["history"]?.more).toBe(true);

  l.more("history");
  l.more("history");
  await a.askedFor(2);
  await a.push(
    { _tag: "left", cursor: "s:5", ref: { _tag: "setting", key: "speed_limit" } },
    { _tag: "left", cursor: "s:6", ref: { _tag: "setting", key: "gentle" } },
  );
  expect(keys(l.get(), "history").toSorted()).toEqual(["browser", "route"]);
  a.pages[1]!.answer(page(["gentle", "cookies_file"]));
  s = await until(l, (x) => x.sets["history"]?.more === false);
  expect(a.pages.map((p) => p.page)).toEqual([{ limit: 2 }, { limit: 2, after: "p2" }]);
  expect(keys(s, "history").toSorted()).toEqual(["browser", "cookies_file", "route"]);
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
  a.pages[2]!.answer(page(["route"]));
  await until(l, (x) => x.sets["history"]?.more === false);
  a.pages[1]!.answer(page(["gentle"]));
  expect(a.pages[2]!.page).toEqual({ limit: 3 });
  await a.push({ _tag: "record", view: 1, cursor: "t:3", record: setting("browser") });
  // The page asked for before the start-over, answered after it, added no "gentle".
  expect(keys(l.get(), "history")).toEqual(["route", "browser"]);

  await a.push({ _tag: "reset", cursor: "u:1" }, { _tag: "live", cursor: "u:2" });
  await a.askedFor(4);
  a.pages[3]!.refuse();
  const r = await until(l, (x) => x.sets["history"]?.refused !== undefined);
  expect(r.sets["history"]?.refused).toEqual({ code: "not_built", message: "no sort" });
  await a.push({ _tag: "record", view: 1, cursor: "u:3", record: setting("gentle") });
  expect(l.get().sets["history"]?.refused).toEqual({ code: "not_built", message: "no sort" });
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
    hello: {} as never,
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

it("a record reaches every watch that holds it as its newest copy by the view it was read at: an older copy another watch sends later, as a snapshot read before a change, changes none of them, and a newer copy replaces the older in each", async () => {
  const a = routedSession();
  const l = start([{ _tag: "session", session: a.session }]);
  const base = { _tag: "setting", where: {} };
  const own = { _tag: "setting", where: { keys: ["speed_limit"] } };
  l.follow("base", base);
  l.follow("own", own);
  await ready(l);
  const at = (message: string) => ({ ...setting("speed_limit"), message });
  const both = () =>
    ["base", "own"].map((n) =>
      [...(l.get().sets[n]?.records.values() ?? [])].map((r) => r.message).join(),
    );
  const seen: Array<ReadonlyArray<string>> = [];
  l.subscribe(() => seen.push(both()));
  await a.push(
    base,
    { _tag: "reset", cursor: "b:1" },
    { _tag: "record", view: 5, cursor: "b:2", record: at("v1") },
    { _tag: "live", cursor: "b:3" },
  );
  // The named watch was read after a change the base has not sent yet.
  await a.push(
    own,
    { _tag: "reset", cursor: "o:1" },
    { _tag: "record", view: 9, cursor: "o:2", record: at("v3") },
    { _tag: "live", cursor: "o:3" },
  );
  expect(both()).toEqual(["v3", "v3"]);

  // The base starts over, its snapshot read at a view older than the named watch's.
  await a.push(
    base,
    { _tag: "reset", cursor: "b:4" },
    { _tag: "record", view: 7, cursor: "b:5", record: at("v2") },
    { _tag: "live", cursor: "b:6" },
  );
  expect(both()).toEqual(["v3", "v3"]);

  // Its replay of the change, then a newer one, reach both.
  await a.push(base, { _tag: "record", view: 10, cursor: "b:7", record: at("v4") });
  expect(both()).toEqual(["v4", "v4"]);
  // A copy with a smaller view than the one held is one a watch read earlier.
  await a.push(own, { _tag: "record", view: 8, cursor: "o:4", record: at("v2 again") });
  expect(both()).toEqual(["v4", "v4"]);
  // No set went back to an older copy of it.
  const order = ["v1", "v2", "v3", "v4"];
  for (const i of [0, 1]) {
    const ranks = seen.map((x) => order.indexOf(x[i] ?? "")).filter((r) => r >= 0);
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
  }
});

it("a new session counts views afresh, as a daemon that started again does: a copy with a smaller view than the old session's replaces it", async () => {
  const a = routedSession();
  const b = routedSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "session", session: b.session },
  ]);
  const of = { _tag: "setting", where: {} };
  l.follow("settings", of);
  await ready(l);
  await a.push(
    of,
    { _tag: "reset", cursor: "a:1" },
    {
      _tag: "record",
      view: 900,
      cursor: "a:2",
      record: { ...setting("route"), message: "before" },
    },
    { _tag: "live", cursor: "a:3" },
  );
  a.drop();
  await until(l, (s) => s.connection._tag !== "ready");
  await ready(l);
  await b.push(
    of,
    { _tag: "reset", cursor: "b:1" },
    { _tag: "record", view: 2, cursor: "b:2", record: { ...setting("route"), message: "after" } },
    { _tag: "live", cursor: "b:3" },
  );
  const s = await until(
    l,
    (x) => [...(x.sets["settings"]?.records.values() ?? [])][0]?.message === "after",
  );
  expect(keys(s, "settings")).toEqual(["route"]);
});

it("a watch that started over shows, while it reads its new snapshot, the newer copy another watch sends of a record it held, and a refused watch stays refused when one arrives", async () => {
  const a = routedSession();
  const l = start([{ _tag: "session", session: a.session }]);
  const base = { _tag: "setting", where: {} };
  const own = { _tag: "setting", where: { keys: ["speed_limit"] } };
  const gone = { _tag: "setting", where: { keys: ["nothing"] } };
  l.follow("base", base);
  l.follow("own", own);
  l.follow("gone", gone);
  await ready(l);
  const at = (message: string) => ({ ...setting("speed_limit"), message });
  const shown = (n: string) => [...(l.get().sets[n]?.records.values() ?? [])][0]?.message;
  await a.push(
    base,
    { _tag: "reset", cursor: "b:1" },
    { _tag: "record", view: 1, cursor: "b:2", record: at("old") },
    { _tag: "live", cursor: "b:3" },
  );
  await a.push(
    gone,
    { _tag: "reset", cursor: "g:1" },
    { _tag: "record", view: 1, cursor: "g:2", record: at("old") },
    { _tag: "live", cursor: "g:3" },
  );
  await a.push(own, { _tag: "reset", cursor: "o:1" }, { _tag: "live", cursor: "o:2" });
  // The base starts over and has not sent its snapshot yet; the other watch sends a newer copy.
  await a.push(base, { _tag: "reset", cursor: "b:4" });
  a.refuse(gone);
  await until(l, (s) => s.sets["gone"]?.refused !== undefined);
  await a.push(own, { _tag: "record", view: 4, cursor: "o:3", record: at("new") });
  expect(shown("base")).toBe("new");
  expect(l.get().sets["gone"]?.refused).toBeDefined();
});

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

it("a record a paged watch read in a page keeps that copy when another watch sends an older one late: a page of `find` carries no view, so no other watch's copy replaces it", async () => {
  const done = { ...setting("route"), message: "done" };
  const a = routedSession((method) =>
    Effect.succeed(method === "find" ? { _tag: "records", records: [done] } : {}),
  );
  const l = start([{ _tag: "session", session: a.session }]);
  const history = { _tag: "setting", where: {} };
  const base = { _tag: "setting", where: { keys: ["route"] } };
  l.follow("history", history, { sort: "ended", limit: 2 });
  l.follow("base", base);
  await ready(l);
  await a.push(history, { _tag: "reset", cursor: "h:1" }, { _tag: "live", cursor: "h:2" });
  await until(l, (s) => s.sets["history"] !== undefined);
  // The base watch's snapshot was read before the record was done, and reaches the window now.
  await a.push(
    base,
    { _tag: "reset", cursor: "b:1" },
    { _tag: "record", view: 3, cursor: "b:2", record: { ...setting("route"), message: "running" } },
    { _tag: "live", cursor: "b:3" },
  );
  expect([...(l.get().sets["history"]?.records.values() ?? [])].map((r) => r.message)).toEqual([
    "done",
  ]);
  expect([...(l.get().sets["base"]?.records.values() ?? [])].map((r) => r.message)).toEqual([
    "running",
  ]);
});

it("a session that ends on a frame the client can't read leaves the window unreadable, not starting again, and no new session is tried", async () => {
  const a = fakeSession();
  const b = fakeSession();
  const l = start([
    { _tag: "session", session: a.session },
    { _tag: "session", session: b.session },
  ]);
  l.follow("queue", { _tag: "queue" });
  await ready(l);
  a.unreadable();
  await until(l, (s) => s.connection._tag === "unreadable");
  // The retry delay is none in this store, so a session tried again would be asked at once:
  // a few turns of the event loop are enough for it.
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
  expect(l.get().connection._tag).toBe("unreadable");
  expect(b.asked).toEqual([]);
});
