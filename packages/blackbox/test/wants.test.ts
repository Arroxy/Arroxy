// Wants, driven as a client drives them: every verb is an action the core
// put on a record or a set, sent unread (ARCHITECTURE.md, Contract and
// handshake, "An action is a code and one call").  A daemon of its own, so
// pausing the queue here never touches the other journeys.

import * as fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { catalogs } from "@arroxy/client/catalogs";
import { text, translator } from "@arroxy/client/text";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

// Each cut off a quarter of the way in the first time it is fetched, so a
// verb meets it mid-download.
const stalled = ["paused", "cancelled", "started"].map((id) =>
  fixture.item(id, 1024 * 1024, 256 * 1024),
);
const plain = [
  "held",
  "a1",
  "a2",
  "a3",
  "solo",
  "twice",
  "later",
  "left",
  "joined",
  "kept",
  "outside",
].map((id) => fixture.item(id));
let site: fixture.Site;
let daemon: Daemon;
let data: string;
let out: string;

const call = (method: string, payload: unknown, client = "cli") =>
  Effect.flatMap(connect(data, client), (s) => s.call(method, payload)) as Effect.Effect<
    Obj,
    unknown,
    never
  >;
// An action's call, sent as the core wrote it.
const send = (action: Obj) => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload);
};
const actionOf = (rec: Obj, code: string) => {
  const a = (rec["actions"] as ReadonlyArray<Obj>).find((x) => x["code"] === code);
  if (a === undefined)
    throw new Error(`no ${code} among ${rec["actions"].map((x: Obj) => x["code"])}`);
  return a;
};
const get = (ref: Obj) => call("get", { ref });
const act = (ref: Obj, code: string) => Effect.flatMap(get(ref), (r) => send(actionOf(r, code)));
const add = (ids: ReadonlyArray<string>, extra: Obj = {}) =>
  call("add", {
    inputs: ids.map((id) => ({ _tag: "link", url: fixture.link(id) })),
    choices: { folder: out },
    ...extra,
  });
const queue = { _tag: "queue" };

beforeAll(async () => {
  site = await fixture.start([...stalled, ...plain]);
  data = tempFolder("data");
  out = tempFolder("out");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    Effect.scoped(
      call("edit", {
        batch: [
          {
            ref: { _tag: "setting", key: "route" },
            patch: { value: { _tag: "proxy", url: site.proxy } },
          },
        ],
      }),
    ),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

// Until the task's fetch says it wrote `bytes`: the site having sent them
// isn't enough, since the daemon may not have written them yet.
const written = (task: Obj, bytes: number) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) =>
      s.watch({ of: task }).pipe(
        Stream.filter((e) =>
          (((e as Obj)["record"]?.["steps"] ?? []) as Array<Obj>).some(
            (x) => x["kind"] === "fetch" && (x["progress"]?.["done"] ?? 0) >= bytes,
          ),
        ),
        Stream.take(1),
        Stream.runDrain,
      ),
    ),
  );

// A paused wait as the core sends it, its message in the client catalog's words.
const pausedBy = (by: string) => ({
  _tag: "paused",
  by,
  message: text(translator("en", catalogs), "wait", {
    code: "paused",
    params: { by },
    message: "",
  }),
});

const fileRequests = (id: string) =>
  site.requests.filter((r) => r.startsWith(`GET /item/${id}/file`));

describe("one task", () => {
  it.live("pauses mid-fetch, keeping its partial file, and resumes where it stopped", () =>
    Effect.gen(function* () {
      const task = (yield* add(["paused"]))["tasks"][0].ref;
      yield* Effect.promise(() => site.stalled("paused"));
      yield* written(task, 256 * 1024);
      yield* act(task, "pause");
      const paused = yield* call("wait", { ref: task });
      expect(paused["onPerson"]["tasks"][0]["state"]["wait"]).toMatchObject(pausedBy("task"));
      expect((yield* get(task))["actions"].map((a: Obj) => a["code"])).toEqual([
        "resume",
        "start_now",
        "cancel",
        "limit_speed",
      ]);

      yield* act(task, "resume");
      const done = yield* call("wait", { ref: task });
      expect(done["groups"][0].key).toEqual({ state: "done" });
      expect(fileRequests("paused")).toEqual([
        "GET /item/paused/file",
        "GET /item/paused/file bytes=262144-",
      ]);
    }).pipe(Effect.scoped),
  );

  it.live("cancels mid-fetch, deleting its partial file; Retry downloads it whole", () =>
    Effect.gen(function* () {
      const task = (yield* add(["cancelled"]))["tasks"][0].ref;
      yield* Effect.promise(() => site.stalled("cancelled"));
      yield* act(task, "cancel");
      const rec = yield* get(task);
      expect(rec["state"]["_tag"]).toBe("cancelled");
      expect(fs.readdirSync(out).filter((f) => f.startsWith(".arroxy-"))).toEqual([]);

      yield* act(task, "retry");
      const done = yield* call("wait", { ref: task });
      expect(done["groups"][0].key).toEqual({ state: "done" });
      expect((yield* get(task))["epoch"]).toBe(2);
      expect(fileRequests("cancelled")).toEqual([
        "GET /item/cancelled/file",
        "GET /item/cancelled/file",
      ]);
    }).pipe(Effect.scoped),
  );

  it.live("is held by its add's pause until Resume add, offered on the task", () =>
    Effect.gen(function* () {
      const added = yield* add(["held"], { want: "paused" });
      const task = added["tasks"][0].ref;
      const rec = yield* get(task);
      expect(rec["state"]["wait"]).toMatchObject(pausedBy("add"));
      yield* send(actionOf(rec, "resume_add"));
      const done = yield* call("wait", { ref: task });
      expect(done["groups"][0].key).toEqual({ state: "done" });
    }).pipe(Effect.scoped),
  );
});

describe("the queue's switch", () => {
  it.live(
    "holds a link added later; Start now passes it, past a stale Pause, until Back in line",
    () =>
      Effect.gen(function* () {
        yield* act(queue, "pause_downloads");
        expect((yield* get(queue))["want"]).toBe("paused");

        const task = (yield* add(["started"]))["tasks"][0].ref;
        const held = yield* get(task);
        expect(held["state"]["wait"]).toMatchObject(pausedBy("queue"));
        expect(held["actions"].map((a: Obj) => a["code"])).toEqual([
          "pause",
          "start_now",
          "cancel",
          "limit_speed",
          "change_folder",
          "resume_downloads",
        ]);

        const stalePause = {
          call: { _tag: "edit", batch: [{ ref: queue, patch: { want: "paused" } }] },
        };
        yield* send(actionOf(held, "start_now"));
        yield* Effect.promise(() => site.stalled("started"));
        // Another device's Pause downloads, sent again, changes nothing and
        // never outweighs the Start now written since.
        const again0 = yield* send(stalePause);
        expect(again0["results"][0]["outcome"]).toBe("unchanged");
        expect((yield* get(task))["state"]["wait"]?.["by"]).not.toBe("queue");
        yield* act(task, "back_in_line");
        const again = yield* call("wait", { ref: task });
        expect(again["onPerson"]["tasks"][0]["state"]["wait"]).toMatchObject({
          _tag: "paused",
          by: "queue",
        });

        yield* act(queue, "resume_downloads");
        const done = yield* call("wait", { ref: task });
        expect(done["groups"][0].key).toEqual({ state: "done" });
      }).pipe(Effect.scoped),
  );
});

describe("a set", () => {
  it.live("reaches only what its read counted, for its own verb, skipping what changed since", () =>
    Effect.gen(function* () {
      yield* act(queue, "pause_downloads");
      const added = yield* add(["a1", "a2", "a3"]);
      const view = { _tag: "task", where: { add: [added["add"].key] } };

      // A watch of the view gets the set's actions, as a selection bar needs.
      const s = yield* connect(data, "renderer");
      const seen = yield* Deferred.make<Obj>();
      yield* s.watch({ of: view }).pipe(
        Stream.filter((e) => (e as Obj)["_tag"] === "actions"),
        Stream.take(1),
        Stream.runForEach((e) => Deferred.succeed(seen, e as Obj)),
        Effect.forkScoped,
      );
      const watched = yield* Deferred.await(seen);
      expect(watched["total"]).toBe(3);

      const page = yield* call("find", { of: view });
      expect(page["total"]).toBe(3);
      const cancel = actionOf(page, "cancel");
      expect(cancel["reach"]["count"]).toBe(3);
      expect(cancel["confirm"]).toBe(true);

      // Another device pauses one after the read: a change this read never
      // showed, so the set's Cancel leaves it alone.
      const other = added["tasks"][0].ref;
      yield* act(other, "pause");
      // A reach's call writes its own verb: Retry over Cancel's reach is refused.
      const { _tag, ...payload } = cancel["call"];
      const misfit = yield* Effect.flip(
        call(_tag, { batch: [{ ref: payload.batch[0].ref, patch: { retry: true } }] }),
      );
      expect((misfit as Obj)["refusal"]["_tag"]).toBe("invalid");
      // Atomic, as an agent applying a reviewed dry run sends it: refused whole.
      const refused = yield* Effect.flip(call(_tag, { ...payload, atomic: true }));
      expect((refused as Obj)["refusal"]).toMatchObject({
        _tag: "stale",
        changed: [expect.objectContaining({ ref: other })],
      });
      const report = yield* send(cancel);
      expect(report["results"][0]).toMatchObject({
        outcome: "changed",
        reach: { tasks: { count: 2 } },
        skipped: [
          expect.objectContaining({
            code: "changed_since",
            count: 1,
            of: { _tag: "task", where: { ids: [other.id] } },
          }),
        ],
      });
      expect((yield* get(other))["want"]).toBe("paused");
      for (const t of added["tasks"].slice(1))
        expect((yield* get(t.ref))["state"]["_tag"]).toBe("cancelled");
      yield* act(other, "cancel");
      yield* act(queue, "resume_downloads");
    }).pipe(Effect.scoped),
  );

  it.live("clears the history, never removing a task that ended after the view was read", () =>
    Effect.gen(function* () {
      const done = (yield* add(["solo"]))["tasks"][0].ref;
      yield* call("wait", { ref: done });
      yield* act(queue, "pause_downloads");
      const late = (yield* add(["later"]))["tasks"][0].ref;

      const history = { _tag: "task", where: { state: ["done", "failed", "cancelled"] } };
      const remove = actionOf(yield* call("find", { of: history, fields: ["state"] }), "remove");
      yield* act(late, "cancel");
      const report = yield* send(remove);
      expect(report["results"][0]["outcome"]).toBe("removed");

      expect((yield* get(done))["_tag"]).toBe("absent");
      expect((yield* get(late))["state"]["_tag"]).toBe("cancelled");
      // The library keeps the result: its file stays where it was delivered.
      expect(fs.existsSync(`${out}/Fixture solo [solo].mp4`)).toBe(true);
      yield* act(queue, "resume_downloads");
    }).pipe(Effect.scoped),
  );
});

describe("a watch of a set", () => {
  // Bug: a resumed watch knew no member, so a task that left the set after
  // the cursor never sent `left` and stayed in the client's list.  Then it
  // sent `left` for the first change of every task outside the set, progress
  // included, for as long as it ran.
  it.live("resumed from its cursor, says a task left the set since", () =>
    Effect.gen(function* () {
      // The one outside the set in an add of its own, so no pause in the
      // set's add changes what its record counts.
      const tasks = [
        ...(yield* add(["left", "joined", "kept"], { want: "paused" }))["tasks"],
        ...(yield* add(["outside"], { want: "paused" }))["tasks"],
      ];
      const [gone, joined, kept, outside] = tasks.map((t: Obj) => t.ref);
      yield* act(gone, "pause");
      yield* act(kept, "pause");
      const ids = [gone.id, joined.id, kept.id];
      const of = { _tag: "task", where: { ids, want: ["paused"] } };
      const s = yield* connect(data, "renderer");
      const first = yield* s.watch({ of }).pipe(
        Stream.takeUntil((e) => (e as Obj)["_tag"] === "live"),
        Stream.runCollect,
      );
      expect(first.map((e) => (e as Obj)["_tag"])).toContain("record");
      const cursor = (first.at(-1) as Obj)["cursor"];
      // While the watch is away, one leaves the set and another joins it.
      yield* act(gone, "resume");
      yield* act(joined, "pause");
      // Once it is back, a task outside the set changes, then one the client
      // held all along leaves, which ends the read.
      const back = Effect.andThen(act(outside, "pause"), act(kept, "resume"));
      const watched = new Set([...ids, outside.id]);
      const resumed = yield* s.watch({ of, cursor }).pipe(
        Stream.map((e) => [
          (e as Obj)["_tag"] as string,
          ((e as Obj)["ref"] ?? (e as Obj)["record"]?.["ref"])?.id as string | undefined,
        ]),
        Stream.filter(([tag, id]) => tag === "reset" || watched.has(id)),
        Stream.tap(([tag, id]) => (tag === "record" && id === joined.id ? back : Effect.void)),
        Stream.takeUntil(([tag, id]) => tag === "left" && id === kept.id),
        Stream.runCollect,
      );
      expect(resumed).toEqual([
        ["left", gone.id],
        ["record", joined.id],
        ["left", kept.id],
      ]);
      for (const t of tasks) yield* act(t.ref, "cancel");
    }).pipe(Effect.scoped),
  );

  // Bug: a cursor of this start whose number wasn't one the log gave out
  // matched no event, so its watch never sent anything.
  it.live("resets a watch whose cursor names no event of this start", () =>
    Effect.gen(function* () {
      const s = yield* connect(data, "renderer");
      const of = { _tag: "task", where: { want: ["paused"] } };
      for (const seq of ["x", "99999999"]) {
        const head = yield* s
          .watch({ of, cursor: `${s.hello.daemon.startId}:${seq}` })
          .pipe(Stream.take(1), Stream.runCollect);
        expect(head.map((e) => (e as Obj)["_tag"])).toEqual(["reset"]);
      }
    }).pipe(Effect.scoped),
  );
});

describe("two clients", () => {
  it.live("pausing one task at once both see it paused, neither refused", () =>
    Effect.gen(function* () {
      yield* act(queue, "pause_downloads");
      const task = (yield* add(["twice"]))["tasks"][0].ref;
      const read = yield* get(task);
      const first = yield* send(actionOf(read, "pause"));
      const second = yield* send(actionOf(read, "pause"));
      expect(first["results"][0]["outcome"]).toBe("changed");
      expect(second["results"][0]["outcome"]).toBe("unchanged");
      expect((yield* get(task))["want"]).toBe("paused");
      yield* act(task, "resume");
      yield* act(queue, "resume_downloads");
      expect((yield* call("wait", { ref: task }))["groups"][0].key).toEqual({ state: "done" });
    }).pipe(Effect.scoped),
  );
});

describe("an add", () => {
  it.live(
    "makes one task for a link pasted twice, skipping the second as a repeat of the first",
    () =>
      Effect.gen(function* () {
        const added = yield* call("add", {
          inputs: [
            { _tag: "link", url: fixture.link("solo") },
            { _tag: "link", url: `${fixture.link("solo")}#again` },
          ],
          choices: { folder: out },
        });
        expect(added["outcome"]).toBe("partial");
        expect(added["skipped"].map((s: Obj) => [s.code, s.copy])).toEqual([
          ["repeat", added["tasks"][0].ref],
        ]);
        const rec = yield* get({ _tag: "add", key: added["add"].key });
        expect(rec["tasks"].reduce((n: number, g: Obj) => n + g["count"], 0)).toBe(1);
      }).pipe(Effect.scoped),
  );
});
