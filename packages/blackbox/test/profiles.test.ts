// Profiles and the versions a task reads, driven as clients drive them:
// Update, Save as new and Use current versions are actions or edits the
// core reports, sent as a client sends them (ARCHITECTURE.md, Choices,
// profiles and settings).  A daemon of its own, since these journeys write
// profiles and pause the queue.

import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

const docs = ["talk", "pinned", "batch1", "batch2", "lone"].map((id) => fixture.item(id));
let site: fixture.Site;
let daemon: Daemon;
let data: string;
let out: string;

const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;
const send = (action: Obj) => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload);
};
const actionOf = (rec: Obj, code: string) => {
  const a = ((rec["actions"] ?? []) as ReadonlyArray<Obj>).find((x) => x["code"] === code);
  if (a === undefined)
    throw new Error(`no ${code} among ${(rec["actions"] ?? []).map((x: Obj) => x["code"])}`);
  return a;
};
const get = (ref: Obj) => call("get", { ref });
const link = (id: string) => ({ _tag: "link", url: fixture.link(id) });
const edit = (ref: Obj, patch: Obj) =>
  Effect.map(call("edit", { batch: [{ ref, patch }] }), (r) => r["results"][0] as Obj);
// A new profile of the user's, under the key the core generates.
const create = (patch: Obj) =>
  Effect.map(edit({ _tag: "profile" }, patch), (r) => {
    expect(r["outcome"]).toBe("created");
    return r["created"] as Obj;
  });
const queue = { _tag: "queue" };
const add = (ids: ReadonlyArray<string>, extra: Obj = {}) =>
  call("add", { inputs: ids.map(link), choices: { folder: out }, ...extra });
// The pin a task added now reads every layer at, as `plan` shows it.
const currentPin = () =>
  Effect.map(
    call("plan", { of: { _tag: "links", inputs: [link("talk")] } }),
    (p) => p["planned"][0]["pin"] as number,
  );
const height = (task: Obj) =>
  Effect.map(get(task), (r) => r["resolved"]["quality.height"]["value"]);

beforeAll(async () => {
  site = await fixture.start(docs);
  data = tempFolder("data");
  out = tempFolder("out");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    edit({ _tag: "setting", key: "route" }, { value: { _tag: "proxy", url: site.proxy } }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

describe("a profile of the user's", () => {
  it.live("skips a choice this core doesn't act on yet, never storing it, and takes the rest", () =>
    Effect.gen(function* () {
      const ref = yield* create({ name: "Mine", choices: { "quality.height": 480 } });
      const extra = yield* edit(ref, {
        choices: { seedLimit: { _tag: "ratio", ratio: 2 }, "quality.height": 360 },
      });
      expect(extra).toMatchObject({
        outcome: "changed",
        changed: [["choices", "quality.height"]],
        skipped: [
          expect.objectContaining({
            code: "not_built",
            path: ["patch", "choices", "seedLimit"],
          }),
        ],
      });
      expect((yield* get(ref))["spec"]["choices"]).toEqual({ "quality.height": 360 });
    }),
  );
});

describe("saving a task's choices", () => {
  it.live("Update takes the task's own values, Save as new its profile's too", () =>
    Effect.gen(function* () {
      yield* edit(queue, { want: "paused" });
      const ref = yield* create({
        name: "Talks",
        choices: { "quality.height": 1080, "quality.frameRate": 30 },
      });
      const added = yield* add(["talk"], {
        profile: ref["key"],
        choices: { folder: out, "quality.codec": "vp9" },
      });
      const task = added["tasks"][0].ref;
      const omit = ["folder"];
      yield* edit(ref, { copyOf: { task: task.id, omit } });
      expect((yield* get(ref))["spec"]["choices"]).toEqual({
        "quality.height": 1080,
        "quality.frameRate": 30,
        "quality.codec": "vp9",
      });
      const saved = yield* create({ name: "Talks too", copyOf: { task: task.id, omit } });
      expect((yield* get(saved))["spec"]).toEqual({
        name: "Talks too",
        choices: { "quality.height": 1080, "quality.frameRate": 30, "quality.codec": "vp9" },
      });
    }).pipe(Effect.ensuring(Effect.ignore(edit(queue, { want: "go" })))),
  );
});

describe("a queued task", () => {
  it.live(
    "keeps the versions it was added with; Use current versions moves it only as far as it read",
    () =>
      Effect.gen(function* () {
        yield* edit(queue, { want: "paused" });
        const ref = yield* create({ name: "Pinned", choices: { "quality.height": 720 } });
        const key = ref["key"] as string;
        const task = (yield* add(["pinned"], { profile: key }))["tasks"][0].ref;
        expect((yield* get(task))["versions"]["older"]).toEqual([]);
        yield* edit(ref, { choices: { "quality.height": 1080 } });
        const rec = yield* get(task);
        expect(rec["resolved"]["quality.height"]).toMatchObject({ value: 720, layer: "profile" });
        const older = [{ layer: "profile", profile: key, choices: ["quality.height"] }];
        expect(rec["versions"]["older"]).toEqual(older);

        // A version made after the read is never read without being seen.
        yield* edit(ref, { choices: { "quality.height": 1440 } });
        yield* send(actionOf(rec, "current_versions"));
        const now = yield* get(task);
        expect(now["resolved"]["quality.height"]).toMatchObject({ value: 1080 });
        expect(now["versions"]["older"]).toEqual(older);
        yield* send(actionOf(now, "current_versions"));
        const latest = yield* get(task);
        expect(latest["resolved"]["quality.height"]).toMatchObject({ value: 1440 });
        expect(latest["versions"]["older"]).toEqual([]);
      }).pipe(Effect.ensuring(Effect.ignore(edit(queue, { want: "go" })))),
  );

  it.live("moves with its whole add, or a whole view of older ones", () =>
    Effect.gen(function* () {
      yield* edit(queue, { want: "paused" });
      const ref = yield* create({ name: "Batch", choices: { "quality.height": 720 } });
      const both = yield* add(["batch1", "batch2"], { profile: ref["key"] });
      const lone = yield* add(["lone"], { profile: ref["key"] });
      yield* edit(ref, { choices: { "quality.height": 480 } });

      const r = yield* edit(both["add"], { versions: { to: yield* currentPin() } });
      expect(r).toMatchObject({ outcome: "changed", reach: { tasks: { count: 2 } } });
      for (const t of both["tasks"]) expect(yield* height(t.ref)).toBe(480);
      expect(yield* height(lone["tasks"][0].ref)).toBe(720);

      // A view of every task an older version would change, moved in one
      // call.  Only this profile's, so other journeys' queued tasks in this
      // daemon never count.
      yield* edit(ref, { choices: { "quality.height": 360 } });
      const view = { _tag: "task", where: { versions: "older", profile: [ref["key"]] } };
      const page = yield* call("find", { of: view });
      expect(page["total"]).toBe(3);
      const set = yield* send(actionOf(page, "current_versions"));
      expect(set["results"][0]).toMatchObject({
        outcome: "changed",
        reach: { tasks: { count: 3 } },
      });
      for (const t of [...both["tasks"], ...lone["tasks"]]) expect(yield* height(t.ref)).toBe(360);
      expect((yield* call("find", { of: view }))["total"]).toBe(0);
    }).pipe(Effect.ensuring(Effect.ignore(edit(queue, { want: "go" })))),
  );
});
