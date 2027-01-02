// Torrents as clients read and write them (torrents/records.ts), through the front
// and so held to the contract, on the torrents the daemon would have.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import type { TrackerNow } from "@arroxy/engine/swarm";
import { readTorrent } from "@arroxy/engine/torrentFile";
import { stateOf } from "../src/torrents/records.ts";
import type { TorrentRecord } from "../src/torrents/torrents.ts";
import { ben, hashOf, infoOf, textOf, torrentOf, two } from "./torrents.fake.ts";
import { base64, finish, type Obj, opened } from "./torrents.front.ts";
import { good, runs, some, until } from "./torrents.lab.ts";

it.effect("a torrent file is added to the usual folder, and its record says what goes on", () =>
  Effect.gen(function* () {
    const { lab, get, added, edit, find, press } = yield* opened;
    const id = yield* added("one");
    yield* runs(lab, id);
    yield* lab.fake.calls.get(id)!.tell({ down: 5000, up: 10, done: 12, received: 12, sent: 3 });
    expect(yield* get(id)).toMatchObject({
      message: "one",
      state: "downloading",
      folder: path.join(lab.root, "Torrents"),
      size: 30,
      done: 12,
      received: 12,
      sent: 3,
      now: { down: 5000, up: 10, seeds: 1, peers: 0 },
      hashes: { v1: hashOf("one", two) },
      spec: {},
      files: [
        { n: 0, name: "a.bin", size: 10, priority: "normal" },
        { n: 1, name: "b.bin", size: 20, priority: "normal" },
      ],
      trackers: [{ url: "https://tracker.example/one", tier: 0 }],
      // Its server alone, for the list.
      tracker: "tracker.example",
    });
    // The same again joins it.
    expect(yield* edit({}, { file: base64(torrentOf("one", two)) })).toMatchObject({
      outcome: "unchanged",
      created: { _tag: "torrent", id },
    });
    // A tracker's address may hold the person's key, so an agent has none.
    for (const k of ["tracker", "trackers"]) expect(yield* get(id, "mcp")).not.toHaveProperty(k);
    // A write that names what was read a moment ago still holds as it goes on.
    const { revision } = yield* get(id);
    yield* lab.fake.calls.get(id)!.tell({ down: 7000, done: 20, received: 20, sent: 4 });
    expect((yield* get(id))["now"]).toMatchObject({ down: 7000 });
    expect((yield* get(id))["revision"]).toBe(revision);
    yield* finish(lab, id);
    expect(yield* get(id)).toMatchObject({ state: "sharing", finished: expect.any(String) });
    expect(fs.readFileSync(path.join(lab.root, "Torrents", "one", "b.bin"), "utf8")).toBe(
      textOf(1, 20),
    );
    yield* press(id, "pause");
    yield* until("paused", () => lab.fake.calls.size === 0);
    expect((yield* get(id))["state"]).toBe("paused");
    yield* press(id, "resume");
    yield* until("shared", () => lab.fake.calls.size === 1);
    yield* press(id, "stop_sharing");
    yield* until("ended", () => lab.fake.calls.size === 0);
    expect(yield* get(id)).toMatchObject({ state: "ended", ended: { why: "person" } });
    expect(yield* find({ state: ["ended"] })).toEqual(["one"]);
    expect(yield* find({ state: ["sharing", "downloading"] })).toEqual([]);
    yield* press(id, "share_again");
    yield* until("shared", () => lab.fake.calls.size === 1);
    good(lab);
  }),
);

it.effect("what is no torrent, or asks for what isn't in one, is refused and changes nothing", () =>
  Effect.gen(function* () {
    const { lab, edit, added, get, find } = yield* opened;
    const file = base64(torrentOf("one", two));
    for (const [patch, skip] of [
      [{ link: "https://example.com/a" }, { code: "no_torrent", params: { why: "not_fetched" } }],
      [{ link: "a film" }, { code: "no_torrent", params: { why: "not_a_torrent" } }],
      [{ file: base64(Buffer.from("hello")) }, { code: "no_torrent" }],
      [
        { file, leaveOut: [0, 1] },
        { code: "no_torrent", params: { why: "none_picked" } },
      ],
      [{ file, link: "magnet:?xt=urn:btih:" + "a".repeat(40) }, { code: "not_settable" }],
      [{}, { code: "not_settable" }],
    ] as const)
      expect(yield* edit({}, patch)).toMatchObject({ outcome: "refused", skipped: [skip] });
    yield* edit({}, { file }, { dryRun: true });
    expect(yield* find({})).toEqual([]);
    const id = yield* added("one");
    yield* runs(lab, id);
    const bad = { files: [{ n: 2, priority: "off" }], want: "pause" };
    expect(yield* edit({ id }, bad)).toMatchObject({ skipped: [{ code: "not_settable" }] });
    expect((yield* get(id))["state"]).toBe("downloading");
    expect(yield* edit({ id: "0000" }, { want: "go" })).toMatchObject({
      skipped: [{ code: "not_found" }],
    });
    expect(lab.fake.opens()).toBe(1);
  }),
);

it.effect("its files, limits, sharing and place are set, and unset again", () =>
  Effect.gen(function* () {
    const { lab, edit, added, get } = yield* opened;
    const id = yield* added("one", { leaveOut: [0], paused: true });
    expect(yield* get(id)).toMatchObject({ state: "paused", size: 30, wanted: 20 });
    const sharing = { _tag: "share_back", ratio: 2 };
    yield* edit({ id }, { sharing, down: 5000, inOrder: true, first: true });
    expect((yield* get(id))["spec"]).toEqual({ sharing, down: 5000, inOrder: true, first: true });
    yield* edit({ id }, { sharing: null, down: null, first: null, up: 7, superSeed: true });
    expect((yield* get(id))["spec"]).toEqual({ inOrder: true, up: 7, superSeed: true });
    const urls = ["udp://a.example:1", "https://b.example/x", "udp://a.example:1/"];
    yield* edit({ id }, { trackers: urls.map((url, tier) => ({ url, tier })) });
    expect((yield* get(id))["trackers"]).toEqual([
      { url: "udp://a.example:1/", tier: 0 },
      { url: "https://b.example/x", tier: 1 },
    ]);
    expect((yield* get(id))["tracker"]).toBe("a.example");
    yield* edit({ id }, { files: [{ n: 0, priority: "top" }], want: "go" });
    yield* runs(lab, id);
    const tuning = yield* lab.fake.calls.get(id)!.tuning!.get;
    expect(tuning).toMatchObject({ priorities: ["top", "normal"], up: 7, inOrder: true });
    expect(tuning).toMatchObject({ superSeed: true });
    // What Settings has for each holds at once, but for one with a number of its own.
    expect(tuning).toMatchObject({ connections: 100, uploads: 4 });
    yield* edit({ id }, { uploads: 9 });
    yield* lab.set("torrents.connections_each", 7);
    yield* lab.set("torrents.uploads_each", 2);
    yield* until("taken up", () =>
      Effect.map(lab.fake.calls.get(id)!.tuning!.get, (t) => t.connections === 7),
    );
    expect((yield* lab.fake.calls.get(id)!.tuning!.get).uploads).toBe(9);
    const to = path.join(lab.root, "elsewhere");
    yield* edit({ id }, { folder: to });
    yield* until("moved", () => fs.existsSync(path.join(to, "one")));
    yield* until("there", () => Effect.map(get(id), (r) => r["folder"] === to));
    good(lab);
  }),
);

it.effect("one that waits to move says so and may stay, also where nothing is saved any more", () =>
  Effect.gen(function* () {
    const { lab, added, edit, get, press } = yield* opened;
    const id = yield* added("one");
    yield* finish(lab, id);
    const to = path.join(lab.root, "elsewhere");
    lab.world.away = "elsewhere";
    const offers = (r: Obj) => r["actions"].map((a: Obj) => a["code"]);
    const before = yield* get(id);
    expect(offers(before)).not.toContain("leave_in_place");
    expect(before["actions"].find((a: Obj) => a["code"] === "move_files")).toMatchObject({
      slots: [{ at: ["batch", 0, "patch", "folder"], need: "folder" }],
      call: { batch: [{ patch: { folder: before["folder"] } }] },
    });
    yield* edit({ id }, { folder: to });
    yield* until("said", () => Effect.map(get(id), (r) => r["needs"] !== undefined));
    expect(yield* get(id)).toMatchObject({
      state: "sharing",
      folder: before["folder"],
      movingTo: to,
      needs: { code: "offline", of: "move" },
    });
    lab.world.starts = "Torrents";
    expect(yield* press(id, "leave_in_place")).toMatchObject({ outcome: "changed" });
    const after = yield* get(id);
    expect(after).toMatchObject({ state: "sharing", folder: before["folder"] });
    for (const k of ["movingTo", "needs"]) expect(after[k]).toBeUndefined();
    expect(offers(after)).not.toContain("leave_in_place");
    good(lab);
  }),
);

it.effect(
  "one removed keeps its files unless asked, and only a person has them deleted for good",
  () =>
    Effect.gen(function* () {
      const { lab, added, remove, find } = yield* opened;
      const [kept, trashed] = [yield* added("kept"), yield* added("trashed")];
      for (const id of [kept, trashed]) yield* finish(lab, id);
      const at = (name: string) => path.join(lab.root, "Torrents", name, "a.bin");
      expect(yield* remove(kept, { files: "for_good" }, "mcp")).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "person_only" }],
      });
      expect(yield* remove(kept)).toMatchObject({ outcome: "removed" });
      expect(yield* remove(trashed, { files: "for_good" })).toMatchObject({ outcome: "removed" });
      yield* until("gone", () => Effect.map(find({}), (all) => all.length === 0));
      expect([fs.existsSync(at("kept")), fs.existsSync(at("trashed"))]).toEqual([true, false]);
      good(lab);
    }),
);

it.effect(
  "one that is added begins as Settings has it, and one that is looked at as it is taken",
  () =>
    Effect.gen(function* () {
      const { lab, added, get, edit, find } = yield* opened;
      yield* lab.set("torrents.add_paused", true);
      const first = yield* added("one");
      expect(yield* get(first)).toMatchObject({ state: "paused", spec: {} });
      for (const key of ["add_front", "add_super_seed"]) yield* lab.set(`torrents.${key}`, true);
      const second = yield* added("two");
      expect(yield* get(second)).toMatchObject({ state: "paused", spec: { superSeed: true } });
      const placeOf = (id: string) => Effect.map(get(id), (r) => r["place"] as string);
      expect((yield* placeOf(second)) < (yield* placeOf(first))).toBe(true);
      const look = { file: base64(torrentOf("look", two)), glance: true };
      const { id } = (yield* edit({}, look))["created"];
      yield* edit({ id }, { take: true, want: "go" });
      yield* runs(lab, id);
      expect((yield* placeOf(id)) > (yield* placeOf(first))).toBe(true);
      expect(yield* find({})).toHaveLength(3);
      // One that is to ask which files has to look for them first.
      const asks = { file: base64(torrentOf("asks", two)), asks: true };
      expect(yield* get((yield* edit({}, asks))["created"]["id"])).not.toMatchObject({
        state: "paused",
      });
      good(lab);
    }),
);

it.effect("one that can't go on says why, when it is tried again and what a person can do", () =>
  Effect.gen(function* () {
    const { edit, lab, added, get, press } = yield* opened;
    yield* lab.set("torrents.connection", { _tag: "one_connection", name: "Home VPN" });
    lab.world.computer = "http://p.test:8080";
    yield* lab.set("route", { _tag: "proxy", url: "socks5://p.test:1080" });
    const id = yield* added("one");
    yield* until("says so", () => Effect.map(get(id), (r) => r["state"] === "retrying"));
    const held = yield* get(id);
    expect(held).toMatchObject({ needs: { code: "way", until: expect.any(String) } });
    // Tried again, it is the same record still.
    yield* TestClock.adjust("31 seconds");
    yield* until("later", () =>
      Effect.map(
        get(id),
        (r) => (r["needs"]?.until ?? held["needs"].until) !== held["needs"].until,
      ),
    );
    expect((yield* get(id))["revision"]).toBe(held["revision"]);
    yield* lab.set("torrents.connection", null);
    yield* runs(lab, id);
    yield* finish(lab, id);
    // Ways to find peers go off for it alone, and as it runs.
    yield* edit({ id }, { dht: false, peerExchange: false });
    expect(yield* lab.fake.calls.get(id)!.tuning!.get).toMatchObject({
      dht: false,
      peerExchange: false,
    });
    expect((yield* get(id))["spec"]).toMatchObject({ dht: false, peerExchange: false });
    yield* edit({ id }, { dht: null, peerExchange: null });
    expect(yield* lab.fake.calls.get(id)!.tuning!.get).toMatchObject({
      dht: true,
      peerExchange: true,
    });
    // How fast it went, for the person's graph alone.
    yield* lab.fake.calls.get(id)!.tell({ up: 500 });
    expect((yield* get(id))["speeds"]["up"].at(-1)).toBe(500);
    expect((yield* get(id, "mcp"))["speeds"]).toBeUndefined();
    // None of its trackers answers, until one does.
    const tracker = (is: TrackerNow["is"]) => ({ url: "https://t.example/a", tier: 0, is });
    const fails = Effect.map(get(id), (r) => (r["now"] as Obj | undefined)?.["trackersFail"]);
    for (const [all, is] of [
      [["asking", "failed"], undefined],
      [["failed", "failed"], true],
      [["asking", "failed"], true],
      [["failed", "working"], undefined],
      [["failed"], true],
      [[], undefined],
    ] as ReadonlyArray<readonly [ReadonlyArray<TrackerNow["is"]>, true | undefined]>) {
      lab.fake.trackers = all.map(tracker);
      yield* lab.fake.calls.get(id)!.tell({ doing: "sharing" });
      yield* TestClock.adjust("30 seconds");
      yield* some;
      expect(yield* fails, all.join()).toBe(is);
    }
    lab.fake.trackers = [tracker("failed")];
    yield* TestClock.adjust("30 seconds");
    yield* until("fails", () => Effect.map(fails, (f) => f === true));
    yield* edit({ id }, { trackers: [{ url: "https://t.example/b", tier: 0 }] });
    expect(yield* fails).toBeUndefined();
    // An answer that is none ends nothing.
    lab.fake.trackers = undefined as never;
    yield* TestClock.adjust("30 seconds");
    yield* some;
    lab.fake.trackers = [
      {
        get is(): never {
          throw new Error("no list");
        },
      },
    ] as never;
    yield* TestClock.adjust("30 seconds");
    yield* some;
    expect((yield* get(id))["state"]).toBe("sharing");
    lab.fake.trackers = [];
    // Somebody deletes a file of it: it is no more shared, and waits for the person.
    fs.rmSync(path.join(lab.root, "Torrents", "one", "a.bin"));
    yield* TestClock.adjust("61 seconds");
    yield* until("noticed", () => Effect.map(get(id), (r) => r["state"] === "needs_you"));
    const r = yield* get(id);
    expect(r).toMatchObject({ needs: { code: "gone", files: 1 } });
    expect(r["actions"].map((a: Obj) => a["code"])).toContain("mend_torrent");
    yield* press(id, "mend_torrent");
    // What is there is read through first.
    yield* until("read", () => lab.fake.calls.get(id)?.what === "compare");
    expect((yield* get(id))["state"]).toBe("checking");
    yield* Deferred.succeed(lab.fake.calls.get(id)!.end, undefined);
    yield* until("fetched", () => lab.fake.calls.get(id)?.what === "download");
    good(lab);
  }),
);

it.effect("a write one can't take whole does nothing of it, and a try says the same", () =>
  Effect.gen(function* () {
    const { lab, edit, added, get, remove } = yield* opened;
    const no = (code: string, params?: Obj) => ({
      outcome: "refused",
      skipped: [{ code, ...(params === undefined ? {} : { params }) }],
    });
    const barred = no("no_torrent", { why: "barred" });
    const unfit = no("not_settable");
    const starts = path.join(lab.root, "LaunchAgents");
    const file = base64(torrentOf("one", two));
    const look = (yield* edit({}, { file: base64(torrentOf("look", two)), glance: true }))[
      "created"
    ].id as string;
    const id = yield* added("one");
    yield* runs(lab, id);
    const both = (ref: Obj, patch: Obj, is: Obj) =>
      Effect.gen(function* () {
        for (const dryRun of [true, false])
          expect(yield* edit(ref, patch, { dryRun }), JSON.stringify(patch)).toMatchObject(is);
      });
    yield* both({}, { file, folder: starts }, barred);
    yield* both({}, { file, leaveOut: [2] }, unfit);
    yield* both({}, { link: "magnet:?xt=urn:btih:" + "a".repeat(40), leaveOut: [0] }, unfit);
    yield* both({ id: look }, { take: true, folder: starts }, barred);
    yield* both({ id: look }, { want: "go" }, unfit);
    // A pick says nothing of a pause, and ends none.
    for (const [name, want, paused] of [
      ["held", undefined, true],
      ["let go", "go", false],
    ] as const) {
      const made = yield* edit(
        {},
        { file: base64(torrentOf(name, two)), glance: true, paused: true },
      );
      const { id: picked } = made["created"];
      yield* edit({ id: picked }, { take: true, ...(want === undefined ? {} : { want }) });
      expect((yield* get(picked))["state"] === "paused").toBe(paused);
      yield* remove(picked);
    }
    const before = yield* get(id);
    const off = [0, 1].map((n) => ({ n, priority: "off" }));
    const elsewhere = path.join(lab.root, "elsewhere");
    for (const [patch, is] of [
      [{ down: 5, folder: starts }, barred],
      [{ folder: elsewhere, files: off }, no("no_torrent", { why: "none_picked" })],
      [{ down: 5, trackers: [{ url: "file:///etc/hosts", tier: 0 }] }, unfit],
      [{ down: 5, take: true }, unfit],
      [{ there: true }, unfit],
      [{ share: "stop" }, unfit],
      [{ share: "again" }, unfit],
      [{ mend: true }, unfit],
    ] as const)
      yield* both({ id }, patch, is);
    yield* finish(lab, id);
    yield* both({ id }, { share: "stop", files: [{ n: 0, priority: "top" }] }, unfit);
    // An agent isn't shown the trackers, so it can't say what the whole list is.
    expect(yield* edit({ id }, { trackers: [], down: 5 }, {}, "mcp")).toMatchObject(
      no("person_only"),
    );
    yield* both({ id }, { mend: true, want: "pause" }, unfit);
    yield* both({ id }, { share: "again", want: "pause" }, unfit);
    const after = yield* get(id);
    for (const k of ["spec", "folder", "trackers"]) expect(after[k]).toEqual(before[k]);
    expect(after).not.toHaveProperty("movingTo");
    // To fetch it again writes over what was changed in it.
    const held = { code: "would_delete", path: ["batch", 0, "patch", "mend"] };
    expect(yield* Effect.flip(edit({ id }, { mend: true }, { noDelete: true }))).toMatchObject({
      problems: [held],
    });
    good(lab);
  }),
);

it.effect("the record of one that runs says whom it is connected to, and asks for more", () =>
  Effect.gen(function* () {
    const { lab, added, get, call, find, edit, press } = yield* opened;
    const id = yield* added("one");
    yield* runs(lab, id);
    const peer = {
      address: "2001:db8::7",
      port: 6881,
      app: "Some app 1.0",
      has: 0.5,
      received: 12,
      sent: 0,
      transport: "utp",
      flags: "D",
      foundBy: ["tracker"],
    } as const;
    lab.fake.peers = [{ ...peer, down: 99.6, up: 0, came: false, encrypted: true }];
    // One that is whole while the rest still comes has no mark yet, and gets it first.
    lab.fake.there.set(id, [10, 4]);
    const tracker = { url: "https://tracker.example/one", tier: 0 };
    lab.fake.trackers = [{ ...tracker, is: "working", seeds: 7, next: 60 }];
    // Nobody to ask before it is online.
    expect(yield* get(id)).not.toHaveProperty("connected");
    const unfit = { outcome: "refused", skipped: [{ code: "not_settable" }] };
    expect(yield* edit({ id }, { askAgain: true })).toMatchObject(unfit);
    yield* lab.fake.calls.get(id)!.tell({});
    const r = yield* get(id);
    expect(r).toMatchObject({
      connected: [{ ...peer, down: 100, up: 0, encrypted: true }],
      files: [{ done: 10 }, { done: 4 }],
      trackers: [{ tier: 0, is: "working", seeds: 7, next: expect.any(String) }],
      pieces: { count: 1, have: "oA==" },
    });
    expect(r["connected"][0]).not.toHaveProperty("came");
    // Other people's addresses are none of an agent's business.
    expect(yield* get(id, "mcp")).not.toHaveProperty("connected");
    expect(yield* find({})).toEqual(["one"]);
    // A list has how many files and pieces there are, and not which of them are there.
    const [listed] = (yield* call("find", { of: { _tag: "torrent", where: {} } }))["records"];
    expect(listed).toMatchObject({ fileCount: 2, pieces: { count: 1, size: 16_384 } });
    expect(listed.pieces).not.toHaveProperty("have");
    expect(listed).not.toHaveProperty("files");

    yield* press(id, "ask_for_peers");
    for (const bad of ["example.com:80", "10.0.0.1", "10.0.0.1:0", "2001:db8::7:80", "[::1]:70000"])
      expect(yield* edit({ id }, { addPeers: ["192.0.2.1:80", bad] }), bad).toMatchObject(unfit);
    yield* edit({ id }, { addPeers: ["192.0.2.1:80", " [2001:db8::7]:6881"] });
    expect(lab.fake.log.slice(-2)).toEqual([
      `asks ${id}`,
      `peers ${id} 192.0.2.1:80,[2001:db8::7]:6881`,
    ]);

    // A program that gives no answer holds the rest up for no more than 2 seconds.
    lab.fake.silent = true;
    const late = yield* Effect.forkChild(get(id));
    yield* some;
    yield* TestClock.adjust("2 seconds");
    expect(yield* Fiber.join(late)).toMatchObject({ files: [{ done: 10 }, { done: 4 }] });
    good(lab);
  }),
);

it.effect("a wait ends once each is downloaded, needs a person or is gone, or its time is up", () =>
  Effect.gen(function* () {
    const { lab, call, edit, added, remove } = yield* opened;
    const wait = (ref: Obj, more: Obj = {}) =>
      call("wait", { ref: { _tag: "torrent", ...ref }, ...more });
    const id = yield* added("one");
    yield* runs(lab, id);
    const early = yield* Effect.forkChild(wait({ id }, { timeout: 5000 }));
    yield* some;
    yield* TestClock.adjust("6 seconds");
    const of = { _tag: "torrent", where: { ids: [id] } };
    expect(yield* Fiber.join(early)).toMatchObject({
      settled: false,
      groups: [{ key: { state: "downloading" }, count: 1, of }],
      onPerson: { count: 0 },
    });
    const one = yield* Effect.forkChild(wait({ id }));
    yield* some;
    yield* lab.fake.calls.get(id)!.tell({ done: 12 });
    yield* some;
    expect(one.pollUnsafe()).toBeUndefined();
    yield* finish(lab, id);
    expect(yield* Fiber.join(one)).toMatchObject({
      settled: true,
      groups: [{ key: { state: "sharing" } }],
      onPerson: { count: 0 },
    });
    // One only looked at waits for a pick.
    const look = yield* edit({}, { file: base64(torrentOf("look", two)), glance: true });
    expect(yield* wait({ id: look["created"].id })).toMatchObject({
      settled: true,
      groups: [{ key: { state: "choosing" } }],
      onPerson: { count: 1, of: { where: { ids: [look["created"].id] } } },
    });
    // Of a set, each: one is done, one is paused, one goes meanwhile.
    const held = yield* added("held", { paused: true });
    const gone = yield* added("gone");
    yield* runs(lab, gone);
    const all = yield* Effect.forkChild(wait({ where: {} }));
    yield* some;
    expect(all.pollUnsafe()).toBeUndefined();
    yield* remove(gone);
    const answer = yield* Fiber.join(all);
    expect(answer).toMatchObject({
      settled: true,
      onPerson: { count: 1, of: { where: { ids: [held] } } },
    });
    expect(answer["groups"].map((g: Obj) => g["key"].state).toSorted()).toEqual([
      "paused",
      "sharing",
    ]);
    expect(yield* Effect.flip(wait({ id: gone }))).toMatchObject({
      problems: [{ path: ["ref"], code: "not_found" }],
    });
    good(lab);
  }),
);

it.effect("one that is held on its way out and is added again paused stays paused", () =>
  Effect.gen(function* () {
    const { lab, added, edit, remove, get } = yield* opened;
    const id = yield* added("one");
    yield* finish(lab, id);
    lab.world.bin = false;
    yield* remove(id, { files: "trash" });
    yield* until("held", () => Effect.map(get(id), (r) => r["needs"] !== undefined));
    yield* edit({}, { file: base64(torrentOf("one", two)), paused: true });
    yield* some;
    expect((yield* get(id))["state"]).not.toBe("removing");
    expect((yield* lab.db.sql`SELECT paused FROM torrents`)[0]).toEqual({ paused: 1 });
    good(lab);
  }),
);

it.effect("one whose removal is held up is on its way out, and goes as it was told to", () =>
  Effect.gen(function* () {
    const { lab, call, added, edit, remove, get, find, press } = yield* opened;
    const id = yield* added("one");
    yield* finish(lab, id);
    lab.world.bin = false;
    yield* remove(id, { files: "trash" });
    yield* until("held", () => Effect.map(get(id), (r) => r["needs"] !== undefined));
    const r = yield* get(id);
    expect(r["state"]).toBe("removing");
    expect(r["actions"].map((a: Obj) => a["code"])).toEqual(["remove"]);
    // A look at the same one doesn't bring it back.
    const look = { file: base64(torrentOf("one", two)), glance: true };
    expect(yield* edit({}, look)).toMatchObject({ outcome: "unchanged", created: { id } });
    expect((yield* get(id))["state"]).toBe("removing");
    // Tried a few times more, and then the person's: a wait on it is over.
    for (let i = 0; i < 40; i++) {
      yield* TestClock.adjust("1 hour");
      yield* some;
    }
    expect(yield* call("wait", { ref: { _tag: "torrent", id } })).toMatchObject({
      settled: true,
      onPerson: { count: 1 },
    });
    lab.world.bin = true;
    yield* press(id, "remove");
    yield* until("gone", () => Effect.map(find({}), (all) => all.length === 0));
    expect(lab.world.trashed).toEqual(["one"]);
    good(lab);
  }),
);

it.effect("its log says how it came to stand otherwise, and not what passed in a moment", () =>
  Effect.gen(function* () {
    const { lab, added, get, edit } = yield* opened;
    const id = yield* added("lab");
    const log = Effect.map(get(id), (r) =>
      ((r["log"] ?? []) as ReadonlyArray<Obj>).map((l) => l["need"] ?? l["state"]),
    );
    const passes = Effect.gen(function* () {
      yield* some;
      yield* TestClock.adjust("2 seconds");
      yield* some;
    });
    const settles = Effect.andThen(passes, passes);
    yield* runs(lab, id);
    yield* settles;
    expect(yield* log).toEqual(["downloading"]);
    // Paused, and on again at once.
    yield* edit({ id }, { want: "pause" });
    yield* some;
    yield* edit({ id }, { want: "go" });
    yield* runs(lab, id);
    yield* settles;
    expect(yield* log).toEqual(["downloading"]);
    // Nor is one told that is paused just as it is looked at.
    yield* edit({ id }, { addTags: ["two"] });
    yield* some;
    yield* TestClock.adjust("1900 millis");
    yield* edit({ id }, { want: "pause" });
    yield* some;
    yield* TestClock.adjust("200 millis");
    yield* some;
    yield* edit({ id }, { want: "go" });
    yield* runs(lab, id);
    yield* settles;
    expect(yield* log).toEqual(["downloading"]);
    yield* edit({ id }, { want: "pause" });
    yield* settles;
    expect(yield* log).toEqual(["paused", "downloading"]);
    // An edit that changes nothing of how it stands says nothing.
    yield* edit({ id }, { addTags: ["one"] });
    yield* settles;
    expect(yield* log).toEqual(["paused", "downloading"]);
    // It ran for a part of this, and for no longer once it was paused.
    const { activeFor } = yield* get(id);
    expect(activeFor).toBeGreaterThan(0);
    yield* settles;
    expect((yield* get(id))["activeFor"]).toBe(activeFor);
    const times = ((yield* get(id))["log"] as ReadonlyArray<Obj>).map((l) => l["at"] as string);
    expect(times).toEqual(times.toSorted().toReversed());
    expect((yield* get(id, "mcp"))["log"]).toHaveLength(2);
    // It keeps a hundred: what came before them goes.
    yield* lab.db.sql`WITH RECURSIVE i (k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM i WHERE k < 120)
      INSERT INTO torrents_log (torrent, at, state) SELECT ${id}, k, 'sharing' FROM i`;
    yield* edit({ id }, { want: "go" });
    yield* runs(lab, id);
    yield* settles;
    expect(yield* log).toEqual(["downloading", ...Array.from({ length: 99 }, () => "sharing")]);
    good(lab);
  }),
);

it.effect("one that waits starts past how many may run, or goes before another", () =>
  Effect.gen(function* () {
    const { lab, added, get, press, edit } = yield* opened;
    yield* lab.set("torrents.downloading", 1);
    const [one, two, three] = [yield* added("one"), yield* added("two"), yield* added("three")];
    yield* runs(lab, one);
    const codes = (id: string) =>
      Effect.map(get(id), (r) => r["actions"].map((a: Obj) => a["code"]) as Array<string>);
    yield* until("in line", () => Effect.map(get(three), (r) => r["state"] === "waiting"));
    expect(yield* codes(one)).not.toContain("start_now");
    const place = (id: string) => Effect.map(get(id), (r) => r["place"] as string);
    expect((yield* place(two)) < (yield* place(three))).toBe(true);
    yield* edit({ id: three }, { line: "up" });
    expect((yield* place(three)) < (yield* place(two))).toBe(true);
    yield* press(two, "start_now");
    yield* runs(lab, two);
    expect(yield* codes(two)).not.toContain("start_now");
    expect((yield* get(two))["spec"]).toEqual({ first: true });
    good(lab);
  }),
);

it.effect("one is called as the person likes, and its torrent file is saved for them alone", () =>
  Effect.gen(function* () {
    const { lab, added, get, edit } = yield* opened;
    const id = yield* added("lab");
    yield* runs(lab, id);
    yield* edit({ id }, { name: "  My\u202e lab\n" });
    expect(yield* get(id)).toMatchObject({
      message: "My lab",
      ownName: "lab",
      spec: { name: "My lab" },
    });
    yield* edit({ id }, { trackers: [{ url: "https://t.example/KEY/announce", tier: 0 }] });
    const to = path.join(lab.root, "saved");
    fs.mkdirSync(to);
    const save = (client?: string) => edit({ id }, { saveTo: to }, {}, client);
    expect(yield* save("mcp")).toMatchObject({ skipped: [{ code: "person_only" }] });
    const codes = (client: string) =>
      Effect.map(get(id, client), (r) => r["actions"].map((a: Obj) => a["code"]));
    expect(yield* codes("mcp")).not.toContain("save_torrent_file");
    expect(yield* codes("renderer")).toContain("save_torrent_file");
    expect(fs.readdirSync(to)).toEqual([]);
    // One that is there already stays as it is.
    for (const name of ["lab.torrent", "lab (2).torrent"])
      expect(yield* save()).toMatchObject({
        outcome: "changed",
        notices: [{ code: "file_saved", params: { path: path.join(to, name) } }],
      });
    const read = Result.getOrThrow(readTorrent(fs.readFileSync(path.join(to, "lab.torrent"))));
    expect(read.content.name).toBe("lab");
    expect(read.trackers).toEqual([{ url: "https://t.example/KEY/announce", tier: 0 }]);
    expect(yield* edit({ id }, { saveTo: path.join(to, "nowhere") })).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "not_saved", params: { why: "failed" } }],
    });
    // By itself alone: the rest of the write isn't done either.
    expect(yield* edit({ id }, { saveTo: to, want: "pause" })).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "not_settable" }],
    });
    // Marks alone are no name, and what was there stays.
    for (const name of ["\u202e", "\u200f \u2066"])
      expect(yield* edit({ id }, { name })).toMatchObject({ skipped: [{ code: "not_settable" }] });
    expect(yield* get(id)).toMatchObject({ state: "downloading", message: "My lab" });
    // On the drive too, and back by its own name.
    const unfit = { skipped: [{ code: "not_settable" }] };
    for (const patch of [{}, { name: "Two", folder: to }, { name: "Two", category: "Films" }])
      expect(yield* edit({ id }, { ...patch, renameFiles: true })).toMatchObject(unfit);
    yield* edit({ id }, { name: "Two", renameFiles: true });
    const at = Effect.map(get(id), (r) => r["lies"]?.["at"] && path.basename(r["lies"]["at"]));
    yield* until("Two", () => Effect.map(at, (is) => is === "Two"));
    // A stranger's file without an ending gets one from the person alone.
    const single = {
      name: "readme",
      length: 4,
      "piece length": 16_384,
      pieces: Buffer.alloc(20),
    };
    const lone = (yield* edit({}, { file: base64(ben({ info: single })), paused: true }))["created"]
      .id as string;
    const kind = { name: "readme.command", renameFiles: true };
    for (const dryRun of [true, false])
      expect(yield* edit({ id: lone }, kind, { dryRun }, "mcp")).toMatchObject({
        skipped: [{ code: "person_only" }],
      });
    expect(yield* edit({ id: lone }, { ...kind, name: "notes" }, {}, "mcp")).toMatchObject({
      outcome: "changed",
    });
    yield* edit({ id }, { name: null, renameFiles: true });
    yield* until("lab", () => Effect.map(at, (is) => is === "lab"));
    const own = yield* get(id);
    expect([own["message"], own["ownName"], own["spec"]["name"]]).toEqual([
      "lab",
      undefined,
      undefined,
    ]);
    good(lab);
  }),
);

it.effect("one of its files opens in its app once it is whole, on the core's computer alone", () =>
  Effect.gen(function* () {
    const { front, lab, added, get, edit } = yield* opened;
    const id = yield* added("lab");
    yield* runs(lab, id);
    const device = yield* lab.settings.thisDevice;
    const here = (patch: Obj, more: Obj = {}) =>
      Effect.map(
        front.call(
          "edit" as never,
          { batch: [{ ref: { _tag: "torrent", id }, patch }], ...more } as never,
          { device, client: "renderer" } as never,
        ) as Effect.Effect<Obj, Obj>,
        (r) => r["results"][0] as Obj,
      );
    const open = (n: number, more: Obj = {}) => here({ openFile: n, ...more });
    expect(yield* open(0)).toMatchObject({
      skipped: [{ code: "not_opened", params: { why: "not_done" } }],
    });
    lab.fake.there.set(id, Object.values(two));
    expect(yield* open(0)).toMatchObject({ outcome: "changed" });
    expect(lab.world.marked).toEqual(lab.world.opened);
    expect(lab.world.marked).toHaveLength(1);
    expect((yield* open(99))["skipped"][0].code).toBe("not_settable");
    expect((yield* edit({ id }, { openFile: 0 }, {}, "mcp"))["skipped"][0].code).toBe(
      "person_only",
    );
    expect((yield* open(0, { want: "pause" }))["skipped"][0].code).toBe("not_settable");
    yield* finish(lab, id);
    const whole = yield* get(id);
    const files = whole["files"] as ReadonlyArray<Obj>;
    const lies = path.join(lab.root, "Torrents", "lab");
    expect(whole["lies"]).toEqual({ at: lies });
    lab.world.opened.length = 0;
    expect(yield* open(1)).toMatchObject({ outcome: "changed", changed: [["openFile"]] });
    expect(lab.world.opened).toEqual([path.join(lies, ...String(files[1]!["name"]).split("/"))]);
    expect(yield* here({ openFile: 0 }, { dryRun: true })).toMatchObject({
      outcome: "changed",
    });
    expect(lab.world.opened).toHaveLength(1);
    // What may be a program is only shown where it is.
    lab.world.opens = "shown";
    expect(yield* open(0)).toMatchObject({
      outcome: "unchanged",
      skipped: [{ code: "not_opened", params: { why: "shown" } }],
    });
    lab.world.opens = "missing";
    expect(yield* open(0)).toMatchObject({ skipped: [{ params: { why: "no_file" } }] });
    lab.world.away = "Torrents";
    expect(yield* open(0)).toMatchObject({ skipped: [{ params: { why: "offline" } }] });
    lab.world.away = undefined;
    expect(yield* edit({ id }, { openFile: 0 })).toMatchObject({
      skipped: [{ params: { why: "not_here" } }],
    });
    expect(lab.world.opened).toHaveLength(4);
    good(lab);
  }),
);

it.effect("a stranger's name neither hides a saved torrent file nor gives it another ending", () =>
  Effect.gen(function* () {
    const { lab, added, edit } = yield* opened;
    const to = path.join(lab.root, "saved");
    fs.mkdirSync(to);
    const long = `Film ${"a".repeat(230)}.cmd . . . . . . . . . . . . . . .`;
    for (const [name, saved] of [
      [long, /^Film a+.*\.torrent$/],
      [`Words ${"b".repeat(300)}`, /^Words b+\.torrent$/],
      ["foo.", /^foo\.torrent$/],
      [".hidden", /^hidden\.torrent$/],
      ["../../up", /^[^/.]+.*up\.torrent$/],
      ["a\u202ecod.exe", /^acod\.exe\.torrent$/],
    ] as const) {
      const id = yield* added(name);
      const r = yield* edit({ id }, { saveTo: to });
      const file = (r["notices"][0] as Obj)["params"]["path"] as string;
      expect(path.dirname(file), name).toBe(to);
      expect(path.basename(file)).toMatch(saved);
      expect(Buffer.byteLength(path.basename(file))).toBeLessThanOrEqual(255);
      // Saved again, it still is a torrent file.
      const again = yield* edit({ id }, { saveTo: to });
      expect((again["notices"][0] as Obj)["params"]["path"]).toMatch(/ \(2\)\.torrent$/);
    }
  }),
);

it.effect("its files go to the trash, and for good once the trash doesn't take them", () =>
  Effect.gen(function* () {
    const { lab, added, get, find, press } = yield* opened;
    const offered = (id: string, client?: string) =>
      Effect.map(get(id, client), (r) =>
        r["actions"].filter((a: Obj) => /trash|delete/.test(a["code"])),
      );
    const [one, two] = [yield* added("one"), yield* added("two")];
    yield* runs(lab, one);
    // Nothing of it is on the drive yet.
    expect(yield* offered(one)).toEqual([]);
    for (const id of [one, two]) yield* finish(lab, id);
    expect(yield* offered(one, "mcp")).toMatchObject([{ code: "trash_torrent", confirm: true }]);
    yield* press(one, "trash_torrent");
    yield* until("gone", () => Effect.map(find({}), (all) => all.join() === "two"));
    expect(lab.world.trashed).toEqual(["one"]);
    lab.world.bin = "full";
    yield* press(two, "trash_torrent");
    yield* until("kept", () => Effect.map(get(two), (r) => r["needs"]?.code === "no_trash"));
    // The trash may take them by now.
    expect(yield* offered(two)).toMatchObject([
      { code: "trash_torrent", confirm: true },
      { code: "delete_torrent", confirm: true },
    ]);
    expect(yield* offered(two, "mcp")).toMatchObject([{ code: "trash_torrent" }]);
    yield* press(two, "delete_torrent");
    yield* until("gone", () => Effect.map(find({}), (all) => all.length === 0));
    expect(fs.existsSync(path.join(lab.root, "Torrents", "two"))).toBe(false);
    good(lab);
  }),
);

it("a torrent's state is one word, whatever goes on", () => {
  const t = { stage: "downloading", paused: false, leaving: false } as TorrentRecord;
  const idle = { _tag: "idle" } as const;
  const later = { code: "offline", since: 1, until: 2 } as const;
  for (const [of, now, state] of [
    [{}, { _tag: "running" }, "downloading"],
    [{ needs: later, paused: true }, idle, "paused"],
    [{}, { _tag: "in_line", for: "download" }, "waiting"],
    [{}, idle, "waiting"],
    [{ stage: "finished" }, { _tag: "running" }, "sharing"],
    [{ stage: "looking" }, { _tag: "finding" }, "finding"],
    [{ stage: "choosing" }, idle, "choosing"],
    [{ paused: true }, idle, "paused"],
    [{ stage: "ended", paused: true }, idle, "ended"],
    [{ needs: later }, idle, "retrying"],
    [{ needs: { code: "refused", since: 1 } }, idle, "needs_you"],
    [{ needs: { ...later, of: "move" } }, { _tag: "running" }, "downloading"],
    [{}, { _tag: "terms" }, "needs_you"],
    [{}, { _tag: "program", stopped: true }, "needs_you"],
    [{}, { _tag: "program", stopped: false }, "retrying"],
    [{}, { _tag: "reading", done: 1 }, "checking"],
    [{ paused: true }, { _tag: "moving", copied: 1 }, "moving"],
    [{ stage: "choosing", paused: true }, idle, "choosing"],
    [{ leaving: true }, { _tag: "leaving" }, "removing"],
    [{ leaving: true, needs: later }, idle, "removing"],
  ] as const)
    expect(
      stateOf({ ...t, ...of } as TorrentRecord, now as never).state,
      JSON.stringify([of, now]),
    ).toBe(state);
});

it.effect("a look goes with the last session that looks, and what somebody wants stays", () =>
  Effect.gen(function* () {
    const { front, lab, call, find } = yield* opened;
    const by = (session: string, ref: Obj, patch: Obj) =>
      Effect.map(
        call("edit", { batch: [{ ref: { _tag: "torrent", ...ref }, patch }] }, "renderer", session),
        (r) => r["results"][0] as Obj,
      );
    const looks = (session: string, name: string) =>
      Effect.map(
        by(session, {}, { file: base64(torrentOf(name, two)), glance: true }),
        (r) => r["created"].id as string,
      );
    const isThere = (id: string) =>
      Effect.map(lab.started.torrents.get(id), (t) => t !== undefined);
    const goes = (id: string) => until("gone", () => Effect.map(isThere(id), (is) => !is));
    const ends = (session: string) =>
      front.sessionClosed({ device: "d", client: "renderer", id: session } as never);
    const over = { glance: false };

    // Each look ends once: the same window looked at it twice.
    const one = yield* looks("a", "one");
    expect(yield* looks("a", "one")).toBe(one);
    expect(yield* by("a", { id: one }, over)).toMatchObject({ outcome: "changed" });
    yield* some;
    expect(yield* isThere(one)).toBe(true);
    // Nor does one window's end take it from another.
    expect(yield* looks("b", "one")).toBe(one);
    yield* ends("a");
    yield* some;
    expect(yield* isThere(one)).toBe(true);
    yield* by("b", { id: one }, over);
    yield* goes(one);

    // Taken, or added elsewhere meanwhile, it stays, whoever stops looking.
    const taken = yield* looks("a", "taken");
    const added = yield* looks("a", "added");
    yield* by("a", { id: taken }, { take: true });
    yield* by("b", {}, { file: base64(torrentOf("added", two)) });
    for (const id of [taken, added])
      expect(yield* by("a", { id }, over)).toMatchObject({ outcome: "unchanged" });
    yield* ends("a");
    yield* some;
    expect((yield* find({})).toSorted()).toEqual(["added", "taken"]);

    // A session that is gone leaves none behind, and one on its way out isn't taken.
    const left = yield* looks("c", "left");
    yield* ends("c");
    expect(yield* lab.started.torrents.take(left, {})).toBe(false);
    expect(yield* by("a", { id: left }, { take: true })).toMatchObject({
      skipped: [{ code: "not_found" }],
    });
    yield* goes(left);
    // Given again as it goes, it is there anew.
    const again = yield* looks("d", "again");
    yield* ends("d");
    const given = yield* Effect.forkChild(looks("e", "again"));
    yield* goes(again);
    yield* TestClock.adjust("1 second");
    const anew = yield* Fiber.join(given);
    expect(yield* isThere(anew)).toBe(true);
    expect(anew).not.toBe(again);
    good(lab);
  }),
);

it.effect("a look for a torrent's files is no download the computer is kept awake for", () =>
  Effect.gen(function* () {
    const { lab, edit } = yield* opened;
    const link = `magnet:?xt=urn:btih:${hashOf("look", two)}`;
    const { id } = (yield* edit({}, { link, glance: true }))["created"];
    yield* until("looked for", () => lab.fake.calls.get(hashOf("look", two))?.what === "find");
    yield* some;
    expect(lab.started.goesOn()).toEqual({ running: [], downloading: 0, awake: false });
    yield* edit({ id }, { take: true });
    yield* until("counted", () => lab.started.goesOn().downloading === 1);
    expect(lab.started.goesOn().awake).toBe(true);
    good(lab);
  }),
);

it.effect("a name that turns its own direction is shown as it is written", () =>
  Effect.gen(function* () {
    const { added, edit, get } = yield* opened;
    const id = yield* added("invoice\u202Efdp.exe", {});
    expect((yield* get(id))["message"]).toBe("invoicefdp.exe");
    // A comment of several lines keeps its words apart.
    const comment = "Seeded by us\r\n\nRead \u202Ethe notes";
    const made = yield* edit({}, { file: base64(ben({ comment, info: infoOf("notes", two) })) });
    expect((yield* get(made["created"].id))["comment"]).toBe("Seeded by us Read the notes");
    const none = yield* added("\u202E\u202D", {});
    expect((yield* get(none))["message"]).toBe(hashOf("\u202E\u202D", two));
  }),
);
