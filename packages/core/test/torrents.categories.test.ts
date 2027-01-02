// Categories and tags of torrents (torrents/categories.ts), through the front.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { dropRemoved } from "../src/torrents/categories.ts";
import { torrentOf, two } from "./torrents.fake.ts";
import { base64, finish, type Obj, opened } from "./torrents.front.ts";
import { good, some, until } from "./torrents.lab.ts";

const begun = Effect.gen(function* () {
  const o = yield* opened;
  const write = (
    method: "edit" | "remove",
    id: string | undefined,
    patch?: Obj,
    more: Obj = {},
    client?: string,
  ) =>
    Effect.map(
      o.call(
        method,
        {
          batch: [
            {
              ref: { _tag: "torrent_category", ...(id === undefined ? {} : { id }) },
              ...(patch === undefined ? {} : { patch }),
            },
          ],
          ...more,
        },
        client,
      ),
      (r) => r["results"][0] as Obj,
    );
  const category = (patch: Obj) =>
    Effect.map(write("edit", undefined, patch), (r) => {
      expect(r).toMatchObject({ outcome: "created", created: { _tag: "torrent_category" } });
      return r["created"].id as string;
    });
  const categories = Effect.map(
    o.call("find", { of: { _tag: "torrent_category", where: {} } }),
    (r) => r["records"].map((c: Obj) => c["message"]) as ReadonlyArray<string>,
  );
  const at = (name: string) => path.join(o.lab.root, name);
  return { ...o, write, category, categories, at };
});
const no = (code: string, params?: Obj) => ({
  outcome: "refused",
  skipped: [{ code, ...(params === undefined ? {} : { params }) }],
});

it.effect("a torrent goes to its category's folder, unless one is named", () =>
  Effect.gen(function* () {
    const { lab, added, get, category, categories, find, edit, at } = yield* begun;
    const films = yield* category({ name: " Films ", folder: at("films") });
    yield* category({ name: "Books" });
    expect(yield* categories).toEqual(["Books", "Films"]);
    const id = yield* added("one", { category: films, tags: ["New", "new ", "HD"] });
    expect(yield* get(id)).toMatchObject({
      folder: at("films"),
      category: { id: films, name: "Films" },
      tags: ["New", "HD"],
    });
    expect(
      (yield* get(yield* added("two", { category: "films", folder: at("here") })))["folder"],
    ).toBe(at("here"));
    // One that was only looked at goes there as it is taken.
    const look = yield* edit({}, { file: base64(torrentOf("three", two)), glance: true });
    yield* edit({ id: look["created"].id }, { take: true, category: "Films" });
    expect(yield* get(look["created"].id)).toMatchObject({ folder: at("films") });
    yield* edit({ id }, { addTags: ["hd", "Seen"], removeTags: ["NEW"] });
    expect((yield* get(id))["tags"]).toEqual(["HD", "Seen"]);
    // In one write too, the new one is there after the old one is gone.
    yield* edit({ id }, { addTags: ["SEEN", "a  b", "a b "], removeTags: ["Seen"] });
    expect((yield* get(id))["tags"]).toEqual(["HD", "SEEN", "a b"]);
    yield* added("none");
    for (const of of [films, "FILMS"])
      expect(yield* find({ category: [of] })).toEqual(["one", "two", "three"]);
    expect(yield* find({ tag: ["SEEN"] })).toEqual(["one"]);
    yield* edit({ id }, { category: null });
    expect((yield* get(id))["category"]).toBeUndefined();
    good(lab);
  }),
);

it.effect("one that is looked at is taken with all that is said of it, whoever adds it", () =>
  Effect.gen(function* () {
    const { lab, edit, get, category, at } = yield* begun;
    yield* lab.set("torrents.sharing", { _tag: "share_none" });
    const films = yield* category({ name: "Films", folder: at("films") });
    const plain = yield* category({ name: "Plain" });
    const sharing = { _tag: "share_ever" };
    const looked = (name: string, more: Obj = {}) =>
      Effect.map(
        edit({}, { file: base64(torrentOf(name, two)), glance: true, ...more }),
        (r) => r["created"].id as string,
      );
    // Another client adds it meanwhile.
    for (const [name, more] of [
      ["one", {}],
      ["asks", { asks: true }],
    ] as const) {
      const id = yield* looked(name, { category: plain, tags: ["old"] });
      const file = base64(torrentOf(name, two));
      yield* edit({}, { file, category: films, tags: ["new"], sharing, ...more });
      expect(yield* get(id)).toMatchObject({
        folder: at("films"),
        category: { name: "Films" },
        tags: ["old", "new"],
        spec: { sharing },
      });
    }
    // A folder that was picked stays; one that came with a category goes with it.
    const usual = at("Torrents");
    for (const [name, before, taken, folder] of [
      ["picked", { folder: at("mine") }, { category: films }, at("mine")],
      ["to films", {}, { category: films }, at("films")],
      ["to plain", { category: films }, { category: plain }, usual],
      ["out", { category: films }, { category: null }, usual],
      ["as it was", { category: films }, {}, at("films")],
    ] as ReadonlyArray<readonly [string, Obj, Obj, string]>) {
      const id = yield* looked(name, before);
      yield* edit({ id }, { take: true, ...taken });
      expect((yield* get(id))["folder"], name).toBe(folder);
    }
    // Added by somebody who says nothing of where, it goes where the look had it.
    for (const more of [{}, { asks: true }]) {
      const name = `plainly ${JSON.stringify(more)}`.replace(/\W+/g, " ").trim();
      const id = yield* looked(name, { category: films });
      yield* edit({}, { file: base64(torrentOf(name, two)), ...more });
      expect(yield* get(id)).toMatchObject({
        folder: at("films"),
        category: { name: "Films" },
      });
    }
    good(lab);
  }),
);

it.effect("what can't be is refused, a try says the same, and nothing of it is done", () =>
  Effect.gen(function* () {
    const { lab, added, edit, get, write, category, categories, at } = yield* begun;
    const films = yield* category({ name: "Фільми" });
    const books = yield* category({ name: "Books" });
    const id = yield* added("one", { paused: true });
    const before = yield* get(id);
    const starts = at("LaunchAgents");
    for (const dryRun of [true, false]) {
      const tries: ReadonlyArray<readonly [string | undefined, Obj, Obj]> = [
        [undefined, { name: "ФІЛЬМИ" }, no("category_name_taken", { name: "Фільми" })],
        [books, { name: "фільми" }, no("category_name_taken", { name: "Фільми" })],
        // It would be taken for the other one.
        [books, { name: films }, no("category_name_taken", { name: "Фільми" })],
        [undefined, { name: "Else", folder: starts }, no("no_torrent", { why: "barred" })],
        [books, { folder: starts }, no("no_torrent", { why: "barred" })],
        [undefined, { folder: at("films") }, no("not_settable")],
        [books, { name: null }, no("not_settable")],
        [books, { move: true }, no("not_settable")],
        [books, { restore: true, name: "Else" }, no("not_settable")],
        [books, { restore: true }, no("not_found")],
        ["0", { name: "Else" }, no("not_found")],
      ];
      for (const [of, patch, is] of tries)
        expect(yield* write("edit", of, patch, { dryRun }), JSON.stringify(patch)).toMatchObject(
          is,
        );
      expect(yield* edit({ id }, { category: "0", up: 5 }, { dryRun })).toMatchObject(
        no("no_torrent", { why: "no_category" }),
      );
    }
    const file = base64(torrentOf("two", two));
    expect(yield* edit({}, { file, category: "0" })).toMatchObject(
      no("no_torrent", { why: "no_category" }),
    );
    expect(yield* get(id)).toEqual(before);
    // Its own name in other letters is no one else's.
    yield* write("edit", films, { name: "ФІЛЬМИ" });
    expect(yield* categories).toEqual(["Books", "ФІЛЬМИ"]);
    good(lab);
  }),
);

it.effect("a torrent is shared by its own rule, else its category's, else the one for all", () =>
  Effect.gen(function* () {
    const { lab, added, edit, get, write, category } = yield* begun;
    yield* lab.set("torrents.sharing", { _tag: "share_ever" });
    const films = yield* category({ name: "Films", sharing: { _tag: "share_ever" } });
    const [own, its] = [
      yield* added("own", { category: films }),
      yield* added("its", { category: films }),
    ];
    yield* edit({ id: own }, { sharing: { _tag: "share_back", ratio: 50 } });
    for (const id of [own, its]) yield* finish(lab, id);
    // It reaches those that run, at the program's next word of them.
    yield* write("edit", films, { sharing: { _tag: "share_back", ratio: 2 } });
    expect((yield* get(its))["category"]).toMatchObject({
      sharing: { _tag: "share_back", ratio: 2 },
    });
    for (const id of [own, its])
      yield* lab.fake.calls.get(id)!.tell({ doing: "sharing", sent: 80 });
    yield* until("ended", () => Effect.map(get(its), (r) => r["state"] === "ended"));
    yield* some;
    expect((yield* get(own))["state"]).toBe("sharing");
    good(lab);
  }),
);

it.effect(
  "a removed category ends nobody's sharing, and comes back as it was until the next start",
  () =>
    Effect.gen(function* () {
      const { lab, added, edit, get, write, category, categories } = yield* begun;
      yield* lab.set("torrents.sharing", { _tag: "share_none" });
      const sharing = { _tag: "share_ever" };
      const films = yield* category({ name: "Films", sharing });
      const ids = [
        yield* added("left", { category: films }),
        yield* added("changed", { category: films }),
        yield* added("own", { category: films, sharing: { _tag: "share_back", hours: 9 } }),
      ];
      for (const id of ids) yield* finish(lab, id);
      const [left, changed, own] = ids as [string, string, string];
      expect(yield* write("remove", films, undefined, { dryRun: true })).toMatchObject({
        outcome: "removed",
      });
      expect(yield* categories).toEqual(["Films"]);
      yield* write("remove", films);
      yield* some;
      expect(yield* categories).toEqual([]);
      for (const id of ids) {
        const r = yield* get(id);
        expect([r["state"], r["category"]]).toEqual(["sharing", undefined]);
      }
      expect((yield* get(left))["spec"]).toEqual({ sharing });
      expect(yield* edit({ id: left }, { category: films })).toMatchObject(
        no("no_torrent", { why: "no_category" }),
      );
      expect(yield* write("edit", films, { name: "Else" })).toMatchObject(no("not_found"));
      // No list has it, so its name does, too.
      expect(yield* write("edit", "FILMS", { restore: true }, { dryRun: true })).toMatchObject({
        outcome: "changed",
      });
      // What the person set since is theirs, also where it is the same.
      yield* edit({ id: changed }, { sharing });
      yield* category({ name: "films" });
      yield* write("edit", films, { restore: true });
      expect(yield* categories).toEqual(["films", "Films 2"]);
      expect((yield* get(left))["spec"]).toEqual({});
      expect((yield* get(changed))["spec"]).toEqual({ sharing });
      expect((yield* get(own))["spec"]).toMatchObject({ sharing: { hours: 9 } });
      for (const id of ids)
        expect(yield* get(id)).toMatchObject({ state: "sharing", category: { name: "Films 2" } });
      yield* write("remove", films);
      // Put in another one, what it had from the removed one gives way, and nothing else.
      const plays = yield* category({ name: "Plays", sharing: { _tag: "share_back", hours: 5 } });
      yield* edit({ id: own }, { category: plays });
      expect((yield* get(own))["spec"]).toMatchObject({ sharing: { hours: 9 } });
      const moved = yield* added("moved", { category: plays });
      yield* finish(lab, moved);
      yield* write("remove", plays);
      expect((yield* get(moved))["spec"]).toMatchObject({ sharing: { hours: 5 } });
      // The setting for all has it shared no more, which is said first.
      const radio = yield* category({ name: "Radio" });
      const tried = yield* edit({ id: moved }, { category: radio }, { dryRun: true });
      expect(tried).toMatchObject({ notices: [{ code: "sharing_ends", params: { count: 1 } }] });
      yield* edit({ id: moved }, { category: radio });
      expect((yield* get(moved))["spec"]).toEqual({});
      yield* dropRemoved(lab.db.sql);
      expect(yield* write("edit", films, { restore: true })).toMatchObject(no("not_found"));
      expect((yield* get(left))["spec"]).toEqual({ sharing });
      good(lab);
    }),
);

it.effect("files go to a category's folder only where that is asked for", () =>
  Effect.gen(function* () {
    const { lab, added, edit, get, write, category, at } = yield* begun;
    const films = yield* category({ name: "Films", folder: at("films") });
    const inFolder = (id: string, name: string) =>
      until(`in ${name}`, () =>
        Effect.map(
          get(id),
          (r) => r["folder"] === at(name) && r["state"] === "sharing" && !("movingTo" in r),
        ),
      );
    const [there, elsewhere, late] = [
      yield* added("there", { category: films }),
      yield* added("elsewhere", { category: films, folder: at("mine") }),
      yield* added("late", { folder: at("mine") }),
    ];
    for (const id of [there, elsewhere, late]) yield* finish(lab, id);
    yield* edit({ id: late }, { category: films });
    yield* write("edit", films, { folder: at("new") });
    yield* some;
    yield* inFolder(there, "films");
    yield* inFolder(late, "mine");
    // Those in its old folder, and not one the person put elsewhere.
    yield* edit({ id: there }, { folder: at("new") });
    yield* inFolder(there, "new");
    const moves = { notices: [{ code: "torrents_move", params: { count: 1, stay: 2 } }] };
    for (const dryRun of [true, false])
      expect(
        yield* write("edit", films, { folder: at("newer"), move: true }, { dryRun }),
      ).toMatchObject(moves);
    yield* inFolder(there, "newer");
    yield* inFolder(elsewhere, "mine");
    expect(fs.existsSync(path.join(at("newer"), "there", "a.bin"))).toBe(true);
    // And as one gets another category, where the person set that.
    yield* lab.set("torrents.category_moves", true);
    yield* edit({ id: late }, { up: 5, category: films });
    yield* some;
    yield* inFolder(late, "mine"); // it had that one
    yield* edit({ id: late }, { category: null });
    yield* edit({ id: late }, { category: films });
    yield* inFolder(late, "newer");
    good(lab);
  }),
);

it.effect(
  "what ends the sharing of some is said before and after, and an agent needs a yes to it",
  () =>
    Effect.gen(function* () {
      const { lab, added, edit, get, write, category, call } = yield* begun;
      yield* lab.set("torrents.sharing", { _tag: "share_ever" });
      const ever = { _tag: "share_ever" };
      const films = yield* category({ name: "Films", sharing: ever });
      const names = ["runs", "paused", "fresh", "own", "other"];
      const ids: Array<string> = [];
      for (const name of names)
        ids.push(
          yield* added(name, {
            ...(name === "other" ? {} : { category: films }),
            ...(name === "own" ? { sharing: ever } : {}),
          }),
        );
      const [runs_, paused, fresh, , other] = ids as [string, string, string, string, string];
      for (const id of ids) yield* finish(lab, id);
      for (const id of ids)
        if (id !== fresh) yield* lab.fake.calls.get(id)!.tell({ doing: "sharing", sent: 80 });
      yield* edit({ id: paused }, { want: "pause" });
      yield* until("paused", () => Effect.map(get(paused), (r) => r["state"] === "paused"));
      const ends = (count: number) => ({
        outcome: "changed",
        notices: [{ code: "sharing_ends", params: { count } }],
      });
      const twice = { _tag: "share_back", ratio: 2 };
      const asked = no("sharing_unconfirmed", { count: 2 });
      // The category's: those of it that gave as much back, and have no rule of their own.
      expect(yield* write("edit", films, { sharing: twice }, { dryRun: true })).toMatchObject(
        ends(2),
      );
      expect(yield* write("edit", films, { sharing: twice }, {}, "mcp")).toMatchObject(asked);
      expect((yield* get(runs_))["state"]).toBe("sharing");
      expect(yield* write("edit", films, { name: "Plays" }, {}, "mcp")).toMatchObject({
        outcome: "changed",
        notices: [],
      });
      // The one for all: the one in no category.
      const all = (patch: Obj, client?: string, more: Obj = {}) =>
        Effect.map(
          call(
            "edit",
            { batch: [{ ref: { _tag: "setting", key: "torrents.sharing" }, patch }], ...more },
            client,
          ),
          (r) => r["results"][0] as Obj,
        );
      expect(yield* all({ value: twice }, "mcp")).toMatchObject(
        no("sharing_unconfirmed", { count: 1 }),
      );
      expect(yield* all({ value: null }, "renderer", { dryRun: true })).toMatchObject(ends(1));
      expect(yield* all({ value: twice, sharingOk: 1 }, "mcp")).toMatchObject(ends(1));
      yield* lab.started.settingsChanged;
      // One's own, and another category for it.
      expect(yield* edit({ id: runs_ }, { category: null }, { dryRun: true })).toMatchObject(
        ends(1),
      );
      expect(yield* edit({ id: runs_ }, { sharing: twice }, { dryRun: true })).toMatchObject(
        ends(1),
      );
      expect(yield* edit({ id: fresh }, { category: null }, { dryRun: true })).toMatchObject({
        outcome: "changed",
        notices: [],
      });
      expect(
        yield* write("edit", films, { sharing: twice, sharingOk: 1 }, {}, "mcp"),
      ).toMatchObject(asked);
      expect(
        yield* write("edit", films, { sharing: twice, sharingOk: 2 }, {}, "mcp"),
      ).toMatchObject(ends(2));
      for (const id of [runs_, other]) {
        yield* lab.fake.calls.get(id)?.tell({ doing: "sharing", sent: 80 }) ?? Effect.void;
        yield* until("ended", () => Effect.map(get(id), (r) => r["state"] === "ended"));
      }
      good(lab);
    }),
);

it.effect("what a torrent gave back is counted once, however long it is shared", () =>
  Effect.gen(function* () {
    const { lab, added, edit, get } = yield* begun;
    yield* lab.set("torrents.sharing", { _tag: "share_ever" });
    const id = yield* added("one");
    yield* finish(lab, id);
    yield* lab.fake.calls.get(id)!.tell({ doing: "sharing", sent: 40 });
    yield* some;
    const { size } = yield* get(id);
    // More than it gave back, and less than twice that.
    const rule = { _tag: "share_back", ratio: 60 / size };
    for (const wait of ["1 second", "31 seconds", "1 minute"] as const) {
      yield* TestClock.adjust(wait);
      expect((yield* get(id))["sent"], wait).toBe(40);
      const tried = yield* edit({ id }, { sharing: rule }, { dryRun: true });
      expect(tried, wait).toMatchObject({ outcome: "changed", notices: [] });
    }
    good(lab);
  }),
);
