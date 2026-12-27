// The journeys users depend on, driven over the contract as clients do,
// against a daemon in its own process (CONTRIBUTING.md, Non-negotiables,
// "Tested as users run it").  The route goes through the deny proxy before
// any journey, so every request reaches only the fixture site.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Stream } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { encodeFrame, randomToken } from "@arroxy/contract/proof";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

const one = fixture.item("one");
const two = fixture.item("two", 1024 * 1024);
// Each for one journey that downloads it before it checks what is had.
const had = ["again", "planned"].map((id) => fixture.item(id));
// Cut off a quarter of the way in, the first time it is fetched.
const slow = fixture.item("slow", 1024 * 1024, 256 * 1024);
// For a site that misbehaves on a file partway: cut off at a quarter.
const AT = 256 * 1024;
const misbehaving = ["dropped", "ignored", "changed", "grown"].map((id) =>
  fixture.item(id, 1024 * 1024),
);
// For where files go: names, duplicates and folders.
const long = { ...fixture.item("long"), title: `A long title ${"x".repeat(400)}` };
const where = [long, ...["three", "deep", "offline"].map((id) => fixture.item(id))];
// For a result's file moved outside Arroxy.
const moved = ["moved", "found"].map((id) => fixture.item(id, 64 * 1024));
let site: fixture.Site;
let daemon: Daemon;
let data: string;
let out: string;
// Where drives mount, as the daemon is told: a drive never plugged in is
// a folder under it that isn't there, on any machine.
let drives: string;
const start = () => startDaemon(data, ["--mount-parent", drives]);

const session = Effect.suspend(() => connect(data, "cli"));
const call = (method: string, payload: unknown) =>
  Effect.flatMap(session, (s) => s.call(method, payload)) as Effect.Effect<Obj, unknown, never>;
const run = <A>(e: Effect.Effect<A, unknown, never>) => Effect.runPromise(Effect.scoped(e));
const route = () => ({ _tag: "proxy", url: site.proxy });
// An action's call, sent as the core wrote it.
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
// The task's record once it meets `pred`, as its watch reports it.
const until = (task: Obj, pred: (r: Obj) => boolean) =>
  Effect.scoped(
    Effect.flatMap(session, (s) =>
      s.watch({ of: task }).pipe(
        Stream.filter((e) => (e as Obj)["_tag"] === "record"),
        Stream.map((e) => (e as Obj)["record"] as Obj),
        Stream.filter(pred),
        Stream.runHead,
      ),
    ),
  ).pipe(
    Effect.map((r) => {
      if (r._tag !== "Some") throw new Error("the watch ended first");
      return r.value;
    }),
  );
beforeAll(async () => {
  site = await fixture.start([one, two, ...had, slow, ...misbehaving, ...where, ...moved]);
  data = tempFolder("data");
  out = tempFolder("out");
  drives = tempFolder("drives");
  daemon = start();
  await daemon.next("ready");
  await run(
    call("edit", {
      batch: [{ ref: { _tag: "setting", key: "route" }, patch: { value: route() } }],
    }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

describe("a daemon", () => {
  it.live("adds a link and delivers its file through the route, its watch seeing it live", () =>
    Effect.gen(function* () {
      const s = yield* session;
      const out = tempFolder("first");
      // Watching the add's tasks from before the add, as a client's list does,
      // and only adding once the watch is live, so its events are live ones.
      const live = yield* Deferred.make<void>();
      const states: Array<string> = [];
      const watched = yield* s.watch({ of: { _tag: "task", where: { add: ["first"] } } }).pipe(
        Stream.tap((e) =>
          (e as Obj)["_tag"] === "live" ? Deferred.succeed(live, undefined) : Effect.void,
        ),
        Stream.filter((e) => (e as Obj)["_tag"] === "record"),
        Stream.map((e) => (e as Obj)["record"]["state"]["_tag"] as string),
        Stream.tap((st) => Effect.sync(() => states.push(st))),
        Stream.takeUntil((st) => st === "done"),
        Stream.runDrain,
        Effect.forkScoped,
      );
      yield* Deferred.await(live);

      const added = (yield* s.call("add", {
        key: "first",
        inputs: [{ _tag: "link", url: fixture.link("one") }],
        choices: { folder: out },
      })) as Obj;
      expect(added["outcome"]).toBe("created");
      expect(added["tasks"]).toHaveLength(1);
      const task = added["tasks"][0].ref;
      expect(added["tasks"][0].state._tag).toBe("queued");

      const waited = (yield* s.call("wait", { ref: task })) as Obj;
      expect(waited["settled"]).toBe(true);
      expect(waited["groups"]).toEqual([
        { key: { state: "done" }, count: 1, of: { _tag: "task", where: { ids: [task.id] } } },
      ]);

      const record = (yield* s.call("get", { ref: task })) as Obj;
      expect(record["state"]["_tag"]).toBe("done");
      expect(record["item"]).toEqual({ site: "fixture", id: "one" });
      expect(record["outputs"]).toEqual([
        {
          output: "media",
          required: true,
          state: "delivered",
          files: [path.join(out, "Fixture one [one].mp4")],
        },
      ]);
      expect(record["steps"].map((x: Obj) => [x["kind"], x["state"]])).toEqual([
        ["probe", "done"],
        ["fetch", "done"],
        ["deliver", "done"],
      ]);
      expect(
        Buffer.compare(fs.readFileSync(path.join(out, "Fixture one [one].mp4")), one.bytes),
      ).toBe(0);
      // Nothing is left of the work folder.
      expect(fs.readdirSync(out)).toEqual(["Fixture one [one].mp4"]);
      // The requests went through the proxy, which let only the fixture site through.
      expect(site.requests).toEqual(
        expect.arrayContaining(["GET /item/one", "GET /item/one/file"]),
      );
      expect(site.denied).toEqual([]);

      yield* Fiber.join(watched);
      // Live events saw it go from queued to done, not only the end.
      expect(states[0]).toBe("queued");
      expect(states.at(-1)).toBe("done");
    }).pipe(Effect.scoped),
  );

  it.live("ends an item it already has as a duplicate; Download again makes it again", () =>
    Effect.gen(function* () {
      const out = tempFolder("again");
      const download = Effect.gen(function* () {
        const added = yield* call("add", {
          inputs: [{ _tag: "link", url: fixture.link("again") }],
          choices: { folder: out },
        });
        const task = added["tasks"][0].ref;
        yield* call("wait", { ref: task });
        return { task, record: yield* call("get", { ref: task }) };
      });
      expect((yield* download).record["notices"]).toEqual([]);
      const { task, record } = yield* download;
      expect(record["state"]["_tag"]).toBe("done");
      expect(record["notices"].map((n: Obj) => n["code"])).toEqual(["duplicate"]);
      expect(fs.readdirSync(out)).toEqual(["Fixture again [again].mp4"]);
      // The duplicate's notice carries Download again, as the done task does.
      const again = actionOf(record["notices"][0], "download_again");
      expect(again).toEqual(actionOf(record, "download_again"));
      yield* send(again);
      yield* call("wait", { ref: task });
      const made = yield* call("get", { ref: task });
      expect(made["state"]["_tag"]).toBe("done");
      expect(made["outputs"][0]["files"]).toEqual([
        path.join(out, "Fixture again [again] (2).mp4"),
      ]);
      expect(made["notices"].map((n: Obj) => n["code"])).toEqual(["name_taken"]);
      expect(made["resolved"]["duplicates"]).toMatchObject({ value: "again", layer: "started" });
    }),
  );

  it.live("downloads again what it finds missing, and skips what was ever had when told", () =>
    Effect.gen(function* () {
      const folder = tempFolder("had");
      const download = (choices: Obj = {}) =>
        Effect.gen(function* () {
          const added = yield* call("add", {
            inputs: [{ _tag: "link", url: fixture.link("three") }],
            choices: { folder, ...choices },
          });
          yield* call("wait", { ref: added["tasks"][0].ref });
          return yield* call("get", { ref: added["tasks"][0].ref });
        });
      const file = path.join(folder, "Fixture three [three].mp4");
      expect((yield* download())["outputs"][0]["files"]).toEqual([file]);
      // Its file deleted: the result is not found, so it downloads again.
      fs.rmSync(file);
      const second = yield* download();
      expect(second["notices"].map((n: Obj) => n["code"])).toEqual(["result_not_found"]);
      expect(fs.existsSync(file)).toBe(true);
      // Deleted again: skipping what was ever had counts it as had.
      fs.rmSync(file);
      const third = yield* download({ duplicates: "skip_ever_had" });
      expect(third["state"]["_tag"]).toBe("done");
      expect(third["notices"].map((n: Obj) => n["code"])).toEqual(["duplicate"]);
      expect(fs.readdirSync(folder)).toEqual([]);
    }),
  );

  it.live("fails an item removed at its site, as a person's to fix", () =>
    Effect.gen(function* () {
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.link("missing") }],
        choices: { folder: out },
      });
      const task = added["tasks"][0].ref;
      const waited = yield* call("wait", { ref: task });
      expect(waited["groups"][0].key).toEqual({ state: "failed", failure: "gone" });
      const record = yield* call("get", { ref: task });
      expect(record["state"]["failure"]).toMatchObject({
        code: "gone",
        cause: "site",
        movedBy: "person",
      });
    }),
  );

  it.live("refuses what it doesn't know or doesn't do yet, naming the path", () =>
    Effect.gen(function* () {
      const unknown = yield* Effect.flip(call("add", { inputs: [], colour: "red" }));
      expect((unknown as Obj)["refusal"]).toMatchObject({
        _tag: "unsupported",
        problems: [expect.objectContaining({ path: ["colour"] })],
      });
      // A choice it would otherwise drop without a word, and a question
      // about one: known to this core, so `not_built`, never the update offer.
      for (const [choices, at] of [
        [{ seedLimit: "ask" }, "seedLimit"],
        [{ seedLimit: { _tag: "ratio", ratio: 2 } }, "seedLimit"],
        [{ "container.documents": "pdf" }, "container.documents"],
        [{ files: ["a"] }, "files"],
        [{ "container.images": "cbz" }, "container.images"],
      ] as const) {
        const r = yield* Effect.flip(
          call("add", { inputs: [{ _tag: "link", url: fixture.link("one") }], choices }),
        );
        expect((r as Obj)["refusal"]).toMatchObject({
          _tag: "not_built",
          problems: [expect.objectContaining({ path: ["choices", at] })],
        });
      }
      // A watch it doesn't serve is refused as a refusal, not a broken stream.
      const watch = yield* Effect.flip(
        Effect.flatMap(session, (s) =>
          Stream.runDrain(
            s.watch({ of: { _tag: "task", where: { add: ["first"] } }, groupBy: ["state"] }),
          ),
        ),
      );
      expect((watch as Obj)["refusal"]).toMatchObject({ _tag: "not_built" });
    }).pipe(Effect.scoped),
  );

  it.live("answers an absent task with absent", () =>
    Effect.gen(function* () {
      const r = yield* call("get", { ref: { _tag: "task", id: "t_nothing" } });
      expect(r["_tag"]).toBe("absent");
    }),
  );

  it("outlives a client that hangs up mid-handshake", async () => {
    const endpoint = (
      JSON.parse(fs.readFileSync(path.join(data, "discovery.json"), "utf8")) as Obj
    )["endpoint"];
    await new Promise<void>((resolve) => {
      const s = net.connect(endpoint, () => {
        s.write(encodeFrame({ _tag: "challenge", nonce: randomToken(), kinds: ["token_hmac"] }));
        s.destroy();
        resolve();
      });
    });
    const r = await run(call("get", { ref: { _tag: "task", id: "t_nothing" } }));
    expect(r["_tag"]).toBe("absent");
  });
});

describe("a data folder", () => {
  // Its start by its own clock, which Force stop matches to the OS's
  // reading, so a start asks the OS nothing (ARCHITECTURE.md, Daemon).
  it("names its daemon's PID and when it started by its own clock", async () => {
    const own = tempFolder("data");
    const before = Date.now();
    const daemon = startDaemon(own);
    await daemon.next("ready");
    const after = Date.now();
    const found = JSON.parse(fs.readFileSync(path.join(own, "discovery.json"), "utf8")) as Obj;
    expect(found["pid"]).toBe(daemon.process.pid);
    expect(found["pidStartedAt"]).toMatch(/^\d+$/);
    const at = Number(found["pidStartedAt"]);
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(after);
    await run(stop(own, "cli"));
    await daemon.exited;
  });

  it("has one daemon: a second exits, saying the lock is held", async () => {
    const second = start();
    await second.next("lock_held");
    expect(await second.exited).toBe(3);
  });

  it("loses no download across a stop mid-fetch and a start", async () => {
    const added = await run(
      call("add", {
        inputs: [{ _tag: "link", url: fixture.link("slow") }],
        choices: { folder: out },
      }),
    );
    const task = added["tasks"][0].ref;
    // The daemon has written what the site sent before it stalled: its fetch
    // says so, and only then does the stop come.
    await site.stalled("slow");
    await run(
      Effect.scoped(
        Effect.flatMap(session, (s) =>
          s.watch({ of: { _tag: "task", where: { ids: [task.id] } } }).pipe(
            Stream.filter((e) => {
              const fetch = ((e as Obj)["record"]?.["steps"] ?? []).find(
                (x: Obj) => x["kind"] === "fetch",
              );
              return (fetch?.["progress"]?.["done"] ?? 0) >= (slow.stallAt ?? 0);
            }),
            Stream.take(1),
            Stream.runDrain,
          ),
        ),
      ),
    );
    await run(stop(data, "cli"));
    expect(await daemon.exited).toBe(0);
    expect(fs.existsSync(path.join(data, "discovery.json"))).toBe(false);

    daemon = start();
    await daemon.next("ready");
    const waited = await run(call("wait", { ref: task }));
    expect(waited["groups"][0].key).toEqual({ state: "done" });
    // The start resumed from what the stop left, with a range.
    expect(site.requests.filter((r) => r.startsWith("GET /item/slow/file"))).toEqual([
      "GET /item/slow/file",
      `GET /item/slow/file bytes=${slow.stallAt}-`,
    ]);
    expect(
      Buffer.compare(fs.readFileSync(path.join(out, "Fixture slow [slow].mp4")), slow.bytes),
    ).toBe(0);
  });

  it("keeps everything across a stop and a start", async () => {
    const before = await run(
      call("add", {
        inputs: [{ _tag: "link", url: fixture.link("two") }],
        choices: { folder: out },
      }),
    );
    const task = before["tasks"][0].ref;
    await run(call("wait", { ref: task }));
    await run(stop(data, "cli"));
    expect(await daemon.exited).toBe(0);

    daemon = start();
    await daemon.next("ready");
    const record = await run(call("get", { ref: task }));
    expect(record["state"]["_tag"]).toBe("done");
    expect(
      Buffer.compare(fs.readFileSync(path.join(out, "Fixture two [two].mp4")), two.bytes),
    ).toBe(0);
  });
});

describe("a site that misbehaves", () => {
  const download = (id: string) =>
    Effect.map(
      call("add", { inputs: [{ _tag: "link", url: fixture.link(id) }], choices: { folder: out } }),
      (added) => added["tasks"][0].ref as Obj,
    );
  const delivered = (id: string) => fs.readFileSync(path.join(out, `Fixture ${id} [${id}].mp4`));
  const fileRequests = (id: string) =>
    site.requests.filter((r) => r.startsWith(`GET /item/${id}/file`));
  // The second request's range start: a resume asks from what the daemon
  // wrote, which a client may have fallen short of when the connection broke
  // with bytes still in its buffers, never past the cut.
  const resumedFrom = (id: string) => {
    const [first, second, ...more] = fileRequests(id);
    expect(first).toBe(`GET /item/${id}/file`);
    expect(more).toEqual([]);
    const from = /bytes=(\d+)-$/.exec(second ?? "")?.[1];
    expect(from).toBeDefined();
    return Number(from);
  };
  // A broken connection holds the fetch in a backoff, which Try now passes.
  const tryNow = (task: Obj) =>
    Effect.flatMap(
      until(task, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "backoff"),
      (held) => send(actionOf(held, "try_now")),
    );

  it.live("resumes a download whose connection dropped where it stopped", () =>
    Effect.gen(function* () {
      site.misbehave("/item/dropped/file", { _tag: "drop", at: AT });
      const task = yield* download("dropped");
      yield* tryNow(task);
      expect((yield* call("wait", { ref: task }))["groups"][0].key).toEqual({ state: "done" });
      expect(resumedFrom("dropped")).toBeLessThanOrEqual(AT);
      expect(Buffer.compare(delivered("dropped"), misbehaving[0]!.bytes)).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.live("starts over cleanly when the site ignores the range a resume asks for", () =>
    Effect.gen(function* () {
      site.misbehave("/item/ignored/file", { _tag: "ignore_range" });
      site.misbehave("/item/ignored/file", { _tag: "drop", at: AT });
      const task = yield* download("ignored");
      yield* tryNow(task);
      expect((yield* call("wait", { ref: task }))["groups"][0].key).toEqual({ state: "done" });
      expect(resumedFrom("ignored")).toBeLessThanOrEqual(AT);
      expect(Buffer.compare(delivered("ignored"), misbehaving[1]!.bytes)).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.live("never stitches a file that changed at its site between attempts to its old bytes", () =>
    Effect.gen(function* () {
      // The same size under a new validator, then a new size as well.
      for (const [id, size] of [
        ["changed", 1024 * 1024],
        ["grown", 1536 * 1024],
      ] as const) {
        const file = `/item/${id}/file`;
        const now = fixture.contentOf(`${id}, changed`, size);
        site.misbehave(file, { _tag: "stall", at: AT });
        const task = yield* download(id);
        // The daemon has written what the site sent before the stall: its
        // fetch says so, and only then does the file change and the pause come.
        yield* Effect.promise(() => site.reached(file));
        yield* until(task, (r) =>
          (r["steps"] ?? []).some(
            (x: Obj) => x["kind"] === "fetch" && (x["progress"]?.["done"] ?? 0) >= AT,
          ),
        );
        site.misbehave(file, { _tag: "change", bytes: now });
        yield* Effect.flatMap(call("get", { ref: task }), (r) => send(actionOf(r, "pause")));
        yield* Effect.flatMap(call("get", { ref: task }), (r) => send(actionOf(r, "resume")));
        expect((yield* call("wait", { ref: task }))["groups"][0].key).toEqual({ state: "done" });
        expect(fileRequests(id)).toEqual([`GET ${file}`, `GET ${file} bytes=${AT}-`]);
        expect(Buffer.compare(delivered(id), now)).toBe(0);
      }
    }).pipe(Effect.scoped),
  );
});

describe("a result's file moved outside Arroxy", () => {
  // The result of an item downloaded into a folder of its own, and its file.
  const download = (id: string) =>
    Effect.gen(function* () {
      const folder = tempFolder(id);
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.link(id) }],
        choices: { folder },
      });
      yield* call("wait", { ref: added["tasks"][0].ref });
      const found = yield* call("find", { of: { _tag: "result", where: { text: id } } });
      const record = found["records"][0] as Obj;
      return { folder, ref: record["ref"] as Obj, file: record["files"][0].path as string };
    });
  const stopped = async () => {
    await run(stop(data, "cli"));
    expect(await daemon.exited).toBe(0);
  };
  const restarted = async () => {
    daemon = start();
    await daemon.next("ready");
  };
  const watched = (ref: Obj) => ({ _tag: "result", where: { ids: [ref["id"]] } });

  it.live(
    "follows a file renamed in its folder while the daemon was stopped, at the next start",
    () =>
      Effect.gen(function* () {
        const made = yield* download("moved");
        yield* Effect.promise(stopped);
        const to = path.join(made.folder, "Renamed by the user.mp4");
        fs.renameSync(made.file, to);
        yield* Effect.promise(restarted);
        const record = yield* until(watched(made.ref), (r) => r["files"][0]["path"] === to);
        expect(record["state"]).toBe("present");
        expect(record["files"][0]["relocated"]).toEqual(expect.any(String));
        expect(Buffer.compare(fs.readFileSync(to), moved[0]!.formats[0]!.bytes)).toBe(0);
      }),
  );

  it.live(
    "offers Find it on a result whose file left every folder Arroxy looks in, and a file the user points at is followed, another client's watch seeing it",
    () =>
      Effect.gen(function* () {
        const made = yield* download("found");
        // Out of every folder Arroxy looks in, while the daemon is stopped.
        yield* Effect.promise(stopped);
        const elsewhere = path.join(tempFolder("elsewhere"), "found.mp4");
        fs.renameSync(made.file, elsewhere);
        yield* Effect.promise(restarted);
        const lost = yield* until(watched(made.ref), (r) => r["state"] === "not_found");
        expect((lost["actions"] as ReadonlyArray<Obj>).map((a) => a["code"])).toEqual(
          expect.arrayContaining(["find_it", "pick_result_file"]),
        );
        // A search finds nothing, saying so.
        const searched = yield* send(actionOf(lost, "find_it"));
        expect(JSON.stringify(searched)).toContain('"why":"not_found"');
        // Another client watches the result, live, before the first points at
        // the file: it sees the record as it is, then as the pick leaves it.
        const other = yield* Effect.scoped(
          Effect.flatMap(connect(data, "mcp"), (mcp) =>
            Effect.gen(function* () {
              const live = yield* Deferred.make<void>();
              const seen = yield* Effect.forkChild(
                mcp.watch({ of: watched(made.ref) }).pipe(
                  Stream.filter((e) => (e as Obj)["_tag"] === "record"),
                  Stream.map((e) => (e as Obj)["record"] as Obj),
                  Stream.tap((r) =>
                    r["state"] === "not_found" ? Deferred.succeed(live, undefined) : Effect.void,
                  ),
                  Stream.filter((r) => r["state"] === "present"),
                  Stream.runHead,
                ),
              );
              yield* Deferred.await(live);
              const pick = actionOf(lost, "pick_result_file");
              const filled = structuredClone(pick["call"]) as Obj;
              filled["batch"][0]["patch"]["locate"]["file"] = elsewhere;
              const report = yield* send({ call: filled });
              return { report, record: yield* Fiber.join(seen) };
            }),
          ),
        );
        expect(JSON.stringify(other.report)).toContain("file_relocated");
        expect(other.record._tag).toBe("Some");
        const record = (other.record as Obj)["value"] as Obj;
        expect(record["files"][0]["path"]).toBe(elsewhere);
        expect(record["files"][0]["relocated"]).toEqual(expect.any(String));
      }),
  );
});

describe("where files go", () => {
  const download = (id: string, choices: Obj) =>
    Effect.gen(function* () {
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.link(id) }],
        choices,
      });
      yield* call("wait", { ref: added["tasks"][0].ref });
      return yield* call("get", { ref: added["tasks"][0].ref });
    });

  // Bug: on Windows a daemon reads its home from USERPROFILE, which the
  // suite passed on from the runner, so a folder left Automatic was the
  // runner's own.
  it("serves the daemon's own home and puts a folder left Automatic under it", async () => {
    const { fields: schema } = await run(
      call("get", { ref: { _tag: "schema" }, fields: ["places", "home"] }),
    );
    // Each ships a place, which the daemon finds under its home.
    const places = schema["places"] as ReadonlyArray<{ place: string; path: string }>;
    expect(places).not.toEqual([]);
    for (const { path: at } of places) expect(at.startsWith(daemon.home + path.sep)).toBe(true);
    // And serves that home, which `~` in a folder choice names.
    expect(schema["home"]).toBe(daemon.home);
  });

  it.live("shortens a name that can't fit, saying so", () =>
    Effect.gen(function* () {
      const folder = tempFolder("long");
      const r = yield* download("long", { folder });
      const [file] = fs.readdirSync(folder);
      expect(Buffer.byteLength(file!)).toBeLessThanOrEqual(255);
      expect(file).toMatch(/^A long title x+ \[long\]\.mp4$/);
      expect(r["notices"]).toEqual([
        expect.objectContaining({ code: "name_shortened", params: { name: file!.slice(0, -4) } }),
      ]);
    }),
  );

  it.live("fails a path too long before any fetch, making no folder", () =>
    Effect.gen(function* () {
      // Deeper than any OS's whole-path limit, in levels a name can hold.
      const deep = path.join(out, ...Array.from({ length: 25 }, () => "d".repeat(200)));
      const r = yield* download("deep", { folder: deep });
      expect(r["state"]["_tag"]).toBe("failed");
      expect(r["state"]["failure"]).toMatchObject({
        code: "path_too_long",
        params: { path: deep },
      });
      expect(actionOf(r["state"]["failure"], "pick_folder")["slots"]).toEqual([
        { at: ["batch", 0, "patch", "choices", "folder"], need: "folder" },
      ]);
      expect(site.requests).toContain("GET /item/deep");
      expect(site.requests.filter((x) => x.startsWith("GET /item/deep/file"))).toEqual([]);
      expect(fs.existsSync(path.join(out, "d".repeat(200)))).toBe(false);
    }),
  );

  const plan = (id: string, folder: string) =>
    Effect.map(
      call("plan", {
        of: {
          _tag: "add",
          inputs: [{ _tag: "link", url: fixture.link(id) }],
          choices: { folder },
        },
      }),
      (p) => p["planned"][0] as Obj,
    );

  it.live("plans a folder's state and what is had of the item, making nothing", () =>
    Effect.gen(function* () {
      yield* download("planned", { folder: tempFolder("planned") });
      const fresh = path.join(out, "not-made-yet", "deeper");
      const planned = yield* plan("planned", fresh);
      expect(planned["folder"]).toMatchObject({ path: fresh, state: { code: "ready" } });
      expect(planned["folder"]["free"]).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(out, "not-made-yet"))).toBe(false);
      // The item's results, which a re-paste shows as had, and its names
      // waiting on the lookup.
      expect(planned["input"]["item"]).toMatchObject({
        key: { site: "fixture", id: "planned" },
        results: [expect.objectContaining({ state: "present" })],
        tasks: [],
      });
      expect(planned["names"][0]["segments"]).toEqual([
        { text: "", field: "title", state: "unknown" },
        { text: " [" },
        { text: "", field: "id", state: "unknown" },
        { text: "]" },
      ]);
    }),
  );

  it.live("plans and fails a folder on a drive never plugged in, fetching nothing", () =>
    Effect.gen(function* () {
      // A folder under where removable drives mount, on none plugged in.
      const unplugged = path.join(drives, "arroxy-unplugged", "music");
      expect(yield* plan("offline", unplugged)).toMatchObject({
        folder: { path: unplugged, state: { code: "never_seen" } },
        needs: [
          expect.objectContaining({ code: "probe" }),
          expect.objectContaining({ code: "folder", params: { path: unplugged } }),
        ],
      });
      // A drive this core never saw: an add to it fails once, its fix
      // picking a folder, fetching nothing and making no folder.
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.link("offline") }],
        choices: { folder: unplugged },
      });
      yield* call("wait", { ref: added["tasks"][0].ref });
      const failed = yield* call("get", { ref: added["tasks"][0].ref });
      expect(failed["state"]["failure"]).toMatchObject({
        code: "pick_folder",
        params: { path: unplugged },
      });
      expect(
        actionOf(failed["state"]["failure"], "pick_folder")["call"]["batch"][0]["patch"],
      ).toEqual({
        choices: { folder: unplugged },
        retry: true,
      });
      expect(fs.existsSync(path.dirname(unplugged))).toBe(false);
      expect(site.requests.filter((x) => x.startsWith("GET /item/offline/file"))).toEqual([]);
    }),
  );
});
