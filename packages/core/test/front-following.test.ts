// Following through the front: Follow channel and Unfollow channel are edits
// of an item, a channel's page offers them, and Following's rows are
// `find` of site page rows with `following` (ARCHITECTURE.md, Site pages).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import type { Channel, Feed, Refresh } from "../src/feed.ts";
import { dataFolderFiles as files } from "../src/files.ts";
import { makeFront } from "../src/front.ts";
import { makeHub } from "../src/hub.ts";
import { makeLibrary } from "../src/library.ts";
import type { PageAnswer } from "../src/sites.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { SignIns } from "../src/signins.ts";
import type { Tasks } from "../src/tasks.ts";
import { rules } from "./rules.ts";
import { followAction, unfollowAction } from "../src/entries.ts";
import { type Micros, rfc3339 } from "../src/time.ts";
import { openFresh } from "./fresh.ts";
import { siteKeys } from "./rules.ts";

type Obj = { readonly [k: string]: any };
const session = { device: "d", client: "renderer" };
const unused = () => Effect.die("following never reaches Host");

const key = { site: "youtube", id: "UCaaaaaaaaaaaaaaaaaaaaaa" };
const link = "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa";
const ref = { _tag: "item", site: key.site, id: key.id };
const row = (id: string) => ({
  kind: "video" as const,
  link: `https://www.youtube.com/watch?v=${id}`,
  title: id,
});

// A front on a real Library, whose channel pages `page` answers and whose
// feed `feed` gives, noting each read of it.
const harness = (opts: {
  readonly page?: (address: string) => PageAnswer;
  readonly feed?: (channels: ReadonlyArray<Channel>, refresh: Refresh) => Feed;
  readonly newest?: (item: typeof key) => Micros | undefined;
}) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-following-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const library = makeLibrary(
      db.sql,
      {
        ensureFolder: unused,
        folderState: unused,
        barred: unused,
        holdsTools: unused,
        follow: unused,
        mountsSeen: () => 0,
        misread: () => [],
        untilMountsChange: unused,
        volumeOf: unused,
        volumeNamed: unused,
        mountOf: unused,
        forgotten: Effect.succeed([]),
        at: unused,
        present: unused,
        lowerNameLimit: unused,
        trash: unused,
        trashLook: () => unused,
        markDownloaded: unused,
        onShare: unused,
        watchFolders: unused,
        folderAt: unused,
        files,
      },
      () => Effect.void,
      () => Effect.void,
      siteKeys,
    );
    const feeds: Array<readonly [ReadonlyArray<Channel>, Refresh]> = [];
    const front = makeFront({
      log: { tell: () => Effect.void, recent: () => Effect.succeed([]) },
      unfit: undefined,
      tasks: {
        entries: {
          follow: library.follow,
          unfollow: library.unfollow,
          following: library.following,
          selectItemsPlaced: () =>
            Effect.map(library.following(), (fs) =>
              fs.map((f, n) => ({ key: f.item, at: [n] as const })),
            ),
          itemRecord: (k: typeof key) =>
            Effect.map(library.item(k), (i) =>
              i === undefined
                ? undefined
                : {
                    _tag: "item",
                    ref: { _tag: "item", site: k.site, id: k.id },
                    revision: String(i.followingSince ?? 0),
                    message: "A channel",
                    notices: [],
                    actions: [],
                    link: i.link,
                    catalog: {},
                    gone: false,
                    ...(i.followingSince === undefined
                      ? {}
                      : { followingSince: rfc3339(i.followingSince) }),
                    results: [],
                    tasks: [],
                  },
            ),
          markGone: library.markGone,
          followingSince: (k: typeof key) => Effect.map(library.item(k), (i) => i?.followingSince),
        },
      } as unknown as Tasks,
      settings: {
        languageOf: () => Effect.succeed("en-US"),
        titleLanguage: () => Effect.succeed("en"),
        thisDevice: Effect.succeed("d"),
        deviceIds: () => Effect.succeed(["d"]),
        profileKeys: () => Effect.succeed([]),
        // Every setting as shipped.
        read: () => Effect.succeed({}),
        askRoutes: () => Effect.succeed(new Map()),
      } as unknown as Settings,
      signIns: {} as SignIns,
      hub: yield* makeHub,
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
      tools: () => [],
      retryTool: () => Effect.void,
      found: () => [],
      installs: () => [],
      notices: () => Effect.succeed([]),
      releaseNotes: { version: "1.2.3", page: "https://example.test/notes/1.2.3" },
      notes: () => Effect.succeed({ language: "en", releases: [] }),
      dismiss: () => Effect.succeed(false),
      diagnostics: Effect.succeed({
        platform: { os: "linux", release: "6.8", arch: "x64", runtime: "node" },
        setups: [],
      }),
      redact: (v) => v,
      update: () => undefined,
      routeChanged: Effect.void,
      settingsChanged: Effect.void,
      signInSourceChanged: Effect.void,
      thumbnail: () => Effect.succeed({ _tag: "absent" }),
      page: (address) =>
        Effect.succeed(opts.page?.(address) ?? ({ _tag: "none", reason: "no_page" } as PageAnswer)),
      comments: () => Effect.succeed({ _tag: "none" }),
      suggestions: () => Effect.succeed({ _tag: "none" }),
      feed: (channels, refresh) =>
        Effect.sync(() => {
          feeds.push([channels, refresh]);
          return opts.feed?.(channels, refresh) ?? { rows: [], gone: [], newlyGone: [] };
        }),
      newestUpload: (item) => Effect.succeed(opts.newest?.(item)),
      results: {} as never,
      snapshot: db.snapshot,
    });
    const call = (method: string, json: unknown) =>
      front.call(method, json, session) as Effect.Effect<Obj, Obj>;
    const edit = (patch: Obj, revision?: string) =>
      call("edit", { batch: [{ ref, patch, ...(revision === undefined ? {} : { revision }) }] });
    return { call, edit, library, feeds };
  });

it.effect(
  "an edit read before the follow changed is refused as changed since, and a dry run changes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* harness({});
      yield* TestClock.adjust("1 second");
      const dry = yield* h.call("edit", {
        batch: [{ ref, patch: { follow: { link, title: "Some" } } }],
        dryRun: true,
      });
      expect(dry["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* h.library.following()).toEqual([]);
      yield* h.edit({ follow: { link } });
      const stale = yield* h.edit({ unfollow: true }, "0");
      expect(stale["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect(yield* h.library.following()).toHaveLength(1);
    }),
);

// An action's call as a client sends it: `_tag` names the method.
const payload = ({ _tag, ...rest }: Obj) => rest;

const channelPage: PageAnswer = {
  _tag: "page",
  kind: "channel",
  canonical: "https://www.youtube.com/@some/videos",
  header: {
    kind: "channel",
    title: "Some",
    link: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa",
    tab: "videos",
    tabs: ["videos"],
  },
  item: key,
  rows: [],
  unread: 0,
};

it.effect(
  "a channel's page offers Follow channel, and Unfollow channel once followed, each as its own edit",
  () =>
    Effect.gen(function* () {
      const h = yield* harness({ page: () => channelPage });
      yield* TestClock.adjust("1 second");
      const get = () =>
        h.call("get", { ref: { _tag: "site_page", address: "https://www.youtube.com/@some" } });
      const before = yield* get();
      expect(before).toMatchObject({ item: key, actions: [{ code: "follow_channel" }] });
      expect(before["followingSince"]).toBeUndefined();
      expect(before["actions"]).toEqual([
        followAction(key, "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa", "Some"),
      ]);
      // Sending the action's call as it came follows the channel.
      yield* h.call("edit", payload(before["actions"][0].call));
      const after = yield* get();
      expect(after).toMatchObject({ followingSince: expect.any(String) });
      const since = (yield* h.library.following())[0]!.since;
      expect(after["actions"]).toEqual([unfollowAction(key, since as Micros)]);
      yield* h.call("edit", payload(after["actions"][0].call));
      expect(yield* h.library.following()).toEqual([]);
    }),
);

// A video's page whose header names the channel above.
const watchPage: PageAnswer = {
  _tag: "page",
  kind: "watch",
  canonical: "https://www.youtube.com/watch?v=aaaaaaaaaaa",
  header: {
    kind: "watch",
    title: "A video",
    channel: { name: "Some", link },
    chapters: [],
    live: false,
  },
  channel: key,
  rows: [],
  unread: 0,
};

it.effect(
  "a video's page offers Follow channel for the channel it names, and Unfollow channel once that channel is followed",
  () =>
    Effect.gen(function* () {
      const h = yield* harness({ page: () => watchPage });
      yield* TestClock.adjust("1 second");
      const get = () =>
        h.call("get", {
          ref: { _tag: "site_page", address: "https://www.youtube.com/watch?v=aaaaaaaaaaa" },
        });
      const before = yield* get();
      expect(before["actions"]).toEqual([followAction(key, link, "Some")]);
      expect(before["item"]).toBeUndefined();
      yield* h.call("edit", payload(before["actions"][0].call));
      const since = (yield* h.library.following())[0]!.since;
      expect((yield* get())["actions"]).toEqual([unfollowAction(key, since as Micros)]);
    }),
);

it.effect(
  "Following's first page checks what is due, Refresh checks now, and a next page reads only what was kept",
  () =>
    Effect.gen(function* () {
      const rows = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"].map((id, n) => ({
        row: row(id),
        from: key,
        at: (1000 - n) as Micros,
      }));
      const h = yield* harness({
        feed: () => ({ rows, gone: [], newlyGone: [], checked: 5000 as Micros }),
      });
      yield* h.edit({ follow: { link, title: "Some" } });
      const first = yield* h.call("find", {
        of: { _tag: "site_page_row", where: { following: true } },
        page: { limit: 2 },
      });
      expect(first["records"].map((r: Obj) => r["title"])).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
      expect(first).toMatchObject({ next: "2", checked: expect.any(String) });
      const second = yield* h.call("find", {
        of: { _tag: "site_page_row", where: { following: true } },
        page: { after: "2", limit: 2 },
      });
      expect(second["records"].map((r: Obj) => r["title"])).toEqual(["ccccccccccc"]);
      expect(second["next"]).toBeUndefined();
      yield* h.call("find", {
        of: { _tag: "site_page_row", where: { following: true, refresh: true } },
      });
      expect(h.feeds.map(([channels, refresh]) => [channels.map((c) => c.item), refresh])).toEqual([
        [[key], "open"],
        [[key], "cached"],
        [[key], "now"],
      ]);
    }),
);

it.effect("Following says why a refresh stopped, and marks a channel that read as gone", () =>
  Effect.gen(function* () {
    const hold = {
      code: "cooldown",
      params: { site: "youtube" },
      since: 1,
      until: 99_000_000,
      keys: [],
      startNow: false,
      tryNow: false,
    };
    const h = yield* harness({
      feed: () => ({
        rows: [],
        gone: [key],
        newlyGone: [key],
        hold: hold as never,
      }),
    });
    yield* h.edit({ follow: { link, title: "Some" } });
    const got = yield* h.call("find", {
      of: { _tag: "site_page_row", where: { following: true } },
    });
    expect(got).toMatchObject({
      records: [],
      problem: { _tag: "held", hold: { code: "cooldown" } },
    });
    expect(yield* h.library.item(key)).toMatchObject({ gone: true });
  }),
);

it.effect("a follow names the channel the item's key is, and nothing a client typed is kept", () =>
  Effect.gen(function* () {
    const h = yield* harness({});
    yield* TestClock.adjust("1 second");
    for (const wrong of [
      "javascript:alert(1)",
      "https://www.youtube.com/watch?v=aaaaaaaaaaa",
      "https://www.youtube.com/channel/UCbbbbbbbbbbbbbbbbbbbbbb",
      "https://example.test/channel/UCaaaaaaaaaaaaaaaaaaaaaa",
    ]) {
      const r = yield* h.edit({ follow: { link: wrong, title: "Some" } });
      expect(r["results"][0], wrong).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_settable", path: ["batch", 0, "patch", "follow", "link"] }],
      });
    }
    expect(yield* h.library.following()).toEqual([]);
    // The link kept is the one the core cleans to, and a title is bounded.
    yield* h.edit({
      follow: { link: `${link}?si=tracking&feature=share`, title: "x".repeat(1000) },
    });
    const [followed] = yield* h.library.following();
    expect(followed).toMatchObject({ item: key, link });
    expect((yield* h.library.item(key))!.catalog["title"]).toHaveLength(200);
  }),
);

it.effect(
  "a followed item's record says when its channel last put a video up, in `get` and in `find`, and an unfollowed one says nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* harness({ newest: () => 5_000_000 as Micros });
      yield* TestClock.adjust("1 second");
      const at = { _tag: "item", ...key };
      const none = yield* h.call("find", { of: { _tag: "item", where: { following: true } } });
      expect(none["records"]).toEqual([]);
      yield* h.edit({ follow: { link, title: "Some" } });
      const found = yield* h.call("find", { of: { _tag: "item", where: { following: true } } });
      expect(found["records"]).toMatchObject([{ newestUpload: "1970-01-01T00:00:05.000000Z" }]);
      expect(yield* h.call("get", { ref: at })).toMatchObject({
        newestUpload: "1970-01-01T00:00:05.000000Z",
      });
      yield* h.edit({ unfollow: true });
      expect((yield* h.call("get", { ref: at }))["newestUpload"]).toBeUndefined();
      // Reading the record never reads the feed.
      expect(h.feeds).toEqual([]);
    }),
);
