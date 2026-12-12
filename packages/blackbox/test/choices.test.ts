// Choices as clients see them: what `plan` previews before a lookup, and
// what an edit can still change on a task once it started, ended or met a
// crash (ARCHITECTURE.md, Choices, profiles and settings).  A daemon of its
// own.  It runs with no tools, so a video gets as far as its Media pass,
// which fails `no_tool_for_platform`; what the fetch took is read from the
// fixture site's requests.

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

// Its first file request is cut off, so a fetch is under way while the test edits.
const stalled = { ...fixture.video("stalled"), stallAt: 4096 };
// A document cut off a quarter of the way in, the first time it is fetched.
const kept = fixture.item("kept", 1024 * 1024, 256 * 1024);
const items = [fixture.song("song"), stalled, fixture.item("letter"), kept];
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
// Resolves once the daemon says its fetch wrote what the site sent before
// stalling: an event, never a guess at how long that takes.
const stalledAt = (task: Obj, bytes: number) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) =>
      s.watch({ of: task }).pipe(
        Stream.filter((e) => {
          const fetch = (((e as Obj)["record"]?.["steps"] ?? []) as Array<Obj>).find(
            (x) => x["kind"] === "fetch",
          );
          return (fetch?.["progress"]?.["done"] ?? 0) >= bytes;
        }),
        Stream.take(1),
        Stream.runDrain,
      ),
    ),
  );
const link = (id: string) => ({ _tag: "link", url: fixture.link(id) });
const edit = (ref: Obj, patch: Obj) =>
  Effect.map(call("edit", { batch: [{ ref, patch }] }), (r) => r["results"][0] as Obj);
const settled = (task: Obj) =>
  Effect.flatMap(call("wait", { ref: task }), () => get(task)) as Effect.Effect<Obj>;
// The formats the site served an item's files of, in order: `first` is the
// first format, which the site serves at the item's own file URL.
const fetched = (id: string) =>
  site.requests
    .filter((r) => r.startsWith(`GET /item/${id}/file`))
    .map((r) => r.slice(`GET /item/${id}/file`.length).replace(/^\//, "") || "first");

beforeAll(async () => {
  site = await fixture.start(items);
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

describe("plan", () => {
  it.live("previews a sample of each library type, the type-bound values pending", () =>
    Effect.gen(function* () {
      // Under a profile that leaves the kind Automatic, as a user's own does: a
      // profile that sets the kind keeps it for any sample.
      const made = yield* edit({ _tag: "profile" }, { name: "Plain", choices: {} });
      const plain = made["created"]["key"] as string;
      const device = (yield* call("find", { of: { _tag: "device", where: {} } }))["records"][0];
      const use = (profile: string) =>
        call("edit", {
          batch: [{ ref: device["ref"], patch: { activeProfile: profile } }],
        });
      yield* use(plain);
      const music = (yield* call("plan", {
        of: { _tag: "links", inputs: [link("song")] },
        offer: { _tag: "sample", libraryType: "music" },
      }))["planned"][0];
      expect(music).toMatchObject({ offer: "sample", sample: "music", profile: { key: plain } });
      expect(music["choices"]["kind"]).toMatchObject({
        value: "audio",
        source: "automatic",
        pending: true,
      });
      expect(music["choices"]["folder"]).toMatchObject({ source: "automatic", pending: true });
      yield* use("builtin.everything");

      // Without a type asked for, nothing names one before the lookup: General's.
      const general = (yield* call("plan", { of: { _tag: "links", inputs: [link("song")] } }))[
        "planned"
      ][0];
      expect(general).toMatchObject({ offer: "sample", sample: "general" });
      expect(general["choices"]["libraryType"]).toMatchObject({
        value: "general",
        source: "automatic",
        pending: true,
      });
    }),
  );
});

describe("an edit to a task's choices", () => {
  it.live("can't change what a started fetch holds, until Start over", () =>
    Effect.gen(function* () {
      const added = yield* call("add", {
        inputs: [link("stalled")],
        choices: { folder: out, "quality.height": 720 },
      });
      const task = added["tasks"][0].ref;
      yield* stalledAt(task, stalled.stallAt);
      const held = yield* get(task);
      expect(held["resolved"]["quality.height"]).toMatchObject({
        value: 720,
        layer: "started",
        source: "set",
        editable: { code: "fixed", params: { why: "downloaded_part" } },
      });
      // `begin` read the kind: fixed since it started, whatever the files hold.
      expect(held["resolved"]["kind"]["editable"]).toMatchObject({
        code: "fixed",
        params: { why: "started" },
      });
      const r = yield* edit(task, { choices: { "quality.height": 1080 } });
      expect(r["skipped"]).toEqual([
        expect.objectContaining({ code: "started", path: ["patch", "choices", "quality.height"] }),
      ]);
      expect((yield* get(task))["resolved"]["quality.height"]).toMatchObject({ value: 720 });
      // Start over discards the downloaded part, as its action says
      // (`deletes`), and fetches what the choices give now.
      expect(actionOf(r, "start_over")["deletes"]).toBe(true);
      yield* send(actionOf(r, "start_over"));
      const rec = yield* settled(task);
      expect(rec["epoch"]).toBe(2);
      expect(rec["resolved"]["quality.height"]).toMatchObject({ value: 1080, layer: "started" });
      expect(fetched("stalled").filter((f) => !f.startsWith("audio-"))).toEqual([
        "720-vp9",
        "1080-vp9",
      ]);
    }),
  );

  it.live("never changes what a done task delivered", () =>
    Effect.gen(function* () {
      const added = yield* call("add", { inputs: [link("letter")], choices: { folder: out } });
      const task = added["tasks"][0].ref;
      const rec = yield* settled(task);
      expect(rec["resolved"]["container.documents"]["editable"]).toMatchObject({
        code: "fixed",
        params: { why: "delivered" },
      });
      const r = yield* edit(task, { choices: { folder: path.join(out, "other") } });
      expect(r["notices"]).toEqual([
        expect.objectContaining({
          code: "change_not_made",
          params: {
            choice: "folder",
            output: "media",
            count: 1,
            of: { _tag: "task", where: { ids: [task.id] } },
          },
        }),
      ]);
    }),
  );

  it.live("keeps a paused fetch's fixed choices and its bytes across a crash, resuming", () =>
    Effect.gen(function* () {
      const added = yield* call("add", {
        inputs: [link("kept")],
        choices: { folder: out, "container.documents": "auto" },
      });
      const task = added["tasks"][0].ref;
      yield* stalledAt(task, kept.stallAt ?? 0);
      yield* send(actionOf(yield* get(task), "pause"));
      const fixed = {
        value: "auto",
        layer: "started",
        editable: { code: "fixed", params: { why: "downloaded_part" } },
      };
      expect((yield* get(task))["resolved"]["container.documents"]).toMatchObject(fixed);
      const r = yield* edit(task, { choices: { folder: path.join(out, "other") } });
      expect(r["skipped"]).toEqual([
        expect.objectContaining({ code: "started", path: ["patch", "choices", "folder"] }),
      ]);

      // The daemon dies without draining; the next start finds the same.
      daemon.process.kill("SIGKILL");
      yield* Effect.promise(() => daemon.exited);
      daemon = startDaemon(data);
      yield* Effect.promise(() => daemon.next("ready"));
      const after = yield* get(task);
      expect(after["want"]).toBe("paused");
      expect(after["resolved"]["container.documents"]).toMatchObject(fixed);

      yield* send(actionOf(after, "resume"));
      const done = yield* settled(task);
      expect(done["state"]["_tag"]).toBe("done");
      // Resumed from what the crash left, with a range.
      expect(site.requests.filter((x) => x.startsWith("GET /item/kept/file"))).toEqual([
        "GET /item/kept/file",
        `GET /item/kept/file bytes=${kept.stallAt}-`,
      ]);
      expect(Buffer.compare(fs.readFileSync(done["outputs"][0]["files"][0]), kept.bytes)).toBe(0);
    }),
  );
});
