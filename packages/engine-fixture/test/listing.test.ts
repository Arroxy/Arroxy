// The fixture downloader's listing against the fixture site: what a probe
// given a walk reports of a list (ARCHITECTURE.md, Lists; the engine
// interface's `ProbeReport.list` and `entries`), and what it asks the site.

import * as fsp from "node:fs/promises";
import * as os from "node:os";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { Effect, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";
import type { ProbeReport } from "@arroxy/engine/downloader";
import {
  type Entry,
  type Json,
  type ListHeader,
  type Run,
  Spawner,
  type Walk,
} from "@arroxy/engine/values";
import * as fixtureSite from "@arroxy/fixture-site/site";
import { fixture } from "../src/fixture.ts";
import { tempFolder } from "@arroxy/dev/temp";

const small = (id: string) => fixtureSite.item(id, 1024);
const items = [
  ...["a", "b", "c", "d", "e", "f", "g", "h", "private-one"].map(small),
  fixtureSite.video("post"),
];
const playlist = (
  id: string,
  ids: ReadonlyArray<string>,
  more: Partial<fixtureSite.List> = {},
): fixtureSite.List => ({
  id,
  kind: "playlist",
  title: `Fixture ${id}`,
  entries: ids.map((item) => ({ item, title: `Fixture ${item}` })),
  ...more,
});
const lists: ReadonlyArray<fixtureSite.List> = [
  {
    id: "shelf",
    kind: "playlist",
    title: "Shelf",
    catalog: { uploader: "Fixture Channel" },
    counted: true,
    entries: [
      { item: "a", title: "Dated", date: "2026-10-01", duration: 61, views: 12 },
      { item: "b", title: "Bare" },
      { item: "c", title: "On air", live: "live", views: 3 },
      { item: "d", title: "Coming", live: "upcoming", number: "4" },
      { item: "deleted-one", unavailable: "deleted" },
      { item: "private-one", unavailable: "private" },
    ],
  },
  playlist("newest", ["c", "b", "a"], { newestFirst: true }),
  playlist("long", ["a", "b", "c", "d", "e", "f"]),
  playlist("resumed", ["a", "b", "c", "d", "e", "f"]),
  playlist("moved", ["a", "b", "c", "d", "e", "f"]),
  playlist("shrunk", ["a", "b", "c", "d"]),
  playlist("growing", ["a", "b", "c", "d"]),
  playlist("mix", ["a", "b", "c"], { kind: "mix", changes: true }),
  playlist("post-list", ["a"], { item: "post" }),
  // A show with its poster, as the site serves its pictures.
  playlist("pictured", ["a"], {
    kind: "show",
    thumbnails: [
      {
        id: "poster",
        ext: "jpg",
        type: "image/jpeg",
        width: 96,
        height: 54,
        bytes: fixtureSite.jpeg96,
      },
    ],
  }),
  ...fixtureSite.channel(
    "chan",
    {
      videos: [{ item: "a" }, { item: "b" }],
      shorts: [{ item: "c" }],
      playlists: ["shelf", "newest"],
    },
    "Fixture Chan",
  ),
  {
    id: "found",
    kind: "search",
    title: "fixture",
    entries: [{ item: "a" }, { list: "shelf" }, { list: "chan" }],
  },
];
let site: fixtureSite.Site;
beforeAll(async () => {
  site = await fixtureSite.start(items, { lists });
});
afterAll(() => site.close());

const viaProxy = () =>
  Effect.gen(function* () {
    return yield* HttpClient.HttpClient;
  }).pipe(
    Effect.provide(
      NodeHttpClient.layerUndiciNoDispatcher.pipe(
        Layer.provide(Layer.succeed(NodeHttpClient.Dispatcher, new Undici.ProxyAgent(site.proxy))),
      ),
    ),
  );
const services = Layer.merge(
  NodeFileSystem.layer,
  Layer.succeed(Spawner, {
    spawn: (c) => Effect.fail({ _tag: "spawn_error" as const, tool: c.tool.tool, reason: "none" }),
  }),
);
const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const runOf = (http: HttpClient.HttpClient): Run => ({
  tools: {},
  cacheDir: os.tmpdir(),
  scratch: os.tmpdir(),
  http,
  spacing: unset,
  rate: unset,
});

// What a probe reported, in order: the header, then each batch with its
// cursor.  `answer` says what the core answers the n-th batch (from 1);
// `between` runs as a batch is taken, before the next page is asked for.
const walker = (
  answer: (n: number) => "more" | "enough" = () => "more",
  between: (n: number) => void = () => {},
) => {
  const events: Array<
    | { readonly list: ListHeader }
    | { readonly entries: ReadonlyArray<Entry>; readonly cursor: Json }
  > = [];
  let n = 0;
  const requests: Array<number> = [];
  const report: ProbeReport = {
    progress: () => Effect.void,
    notice: () => Effect.void,
    strategy: () => Effect.void,
    waiting: () => Effect.void,
    requests: (total) => Effect.sync(() => void requests.push(total)),
    list: (h) => Effect.sync(() => void events.push({ list: h })),
    entries: (entries, cursor) =>
      Effect.sync(() => {
        events.push({ entries, cursor });
        n += 1;
        between(n);
        return answer(n);
      }),
  };
  const batches = () =>
    events.flatMap((e) => ("entries" in e ? [e.entries.map((r) => r.position)] : []));
  const rows = () => events.flatMap((e) => ("entries" in e ? e.entries : []));
  return { events, report, batches, rows, requests };
};
const walk: Walk = { filters: [] };

// Probes the link, returning what it reported, its outcome and the list
// pages it asked the site for.
const probe = (link: string, w: Walk | undefined, rec: ReturnType<typeof walker> = walker()) =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* fixture.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "direct" },
    });
    const before = site.requests.length;
    const result = yield* inst.probe({
      link,
      run,
      report: rec.report,
      ...(w === undefined ? {} : { walk: w }),
    });
    const pages = site.requests.slice(before).filter((r) => r.startsWith("GET /list/"));
    if (result._tag !== "probed") return yield* Effect.die(result);
    return { ...rec, probed: result.probed, applied: result.appliedAtSite, pages };
  }).pipe(Effect.provide(services));

const link = (id: string) => `http://fixture.test/item/${id}`;
const listLink = (id: string) => `http://fixture.test/list/${id}`;

it.effect(
  "lists a playlist after its header, page by page, each page a request it reports, each row with only what the listing shows",
  () =>
    Effect.gen(function* () {
      const {
        events: reported,
        probed,
        pages,
        requests,
      } = yield* probe(fixtureSite.listLink("shelf"), walk);
      // Cursors are the downloader's own, checked by what resuming does.
      const events = reported.map((e) => ("entries" in e ? { entries: e.entries } : e));
      const header: ListHeader = {
        link: listLink("shelf"),
        kind: "playlist",
        newestFirst: false,
        total: 6,
        title: "Shelf",
        catalog: { title: "Shelf", uploader: "Fixture Channel" },
      };
      expect(events).toEqual([
        { list: header },
        {
          entries: [
            {
              link: link("a"),
              isList: false,
              position: 1,
              title: "Dated",
              date: "2026-10-01",
              duration: 61_000,
              views: 12,
            },
            { link: link("b"), isList: false, position: 2, title: "Bare" },
          ],
        },
        {
          entries: [
            {
              link: link("c"),
              isList: false,
              position: 3,
              title: "On air",
              live: "live",
              views: 3,
            },
            {
              link: link("d"),
              isList: false,
              position: 4,
              title: "Coming",
              live: "upcoming",
              siteNumber: "4",
            },
          ],
        },
        {
          entries: [
            { link: link("deleted-one"), isList: false, position: 5, title: "[Deleted item]" },
            { link: link("private-one"), isList: false, position: 6, title: "[Private item]" },
          ],
        },
      ]);
      // A list with no item of its own has no parts; its offer is its header.
      expect(probed.offer).toMatchObject({ link: listLink("shelf"), list: header, parts: [] });
      expect(pages).toEqual([
        "GET /list/shelf?from=1",
        "GET /list/shelf?from=3",
        "GET /list/shelf?from=5",
      ]);
      expect(requests).toEqual([1, 2, 3]);
    }),
);

it.effect("reports a list newest first, and no total when the site gives none", () =>
  Effect.gen(function* () {
    const { events } = yield* probe(fixtureSite.listLink("newest"), walk);
    expect(events[0]).toEqual({
      list: {
        link: listLink("newest"),
        kind: "playlist",
        newestFirst: true,
        title: "Fixture newest",
        catalog: { title: "Fixture newest" },
      },
    });
  }),
);

it.effect("reads the item of a row listed as private as gone, though the site holds it", () =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* fixture.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "direct" },
    });
    expect(
      yield* Effect.flip(inst.probe({ link: link("private-one"), run, report: walker().report })),
    ).toEqual({ _tag: "gone" });
  }).pipe(Effect.provide(services)),
);

it.effect("stops at enough without asking the site for another page", () =>
  Effect.gen(function* () {
    const { batches, pages } = yield* probe(
      fixtureSite.listLink("long"),
      walk,
      walker((n) => (n === 2 ? "enough" : "more")),
    );
    expect(batches()).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(pages).toEqual(["GET /list/long?from=1", "GET /list/long?from=3"]);
  }),
);

it.effect("resumes right after a cursor's row while that row is still at its place", () =>
  Effect.gen(function* () {
    const first = yield* probe(
      fixtureSite.listLink("resumed"),
      walk,
      walker(() => "enough"),
    );
    const cursor = (first.events[1] as { cursor: Json }).cursor;
    const again = yield* probe(fixtureSite.listLink("resumed"), { filters: [], cursor });
    expect(again.batches().flat()).toEqual([3, 4, 5, 6]);
    // The header still comes first, once.
    expect(again.events.filter((e) => "list" in e)).toHaveLength(1);
    expect("list" in again.events[0]!).toBe(true);
  }),
);

it.effect("lists from the top when a cursor's row has moved since", () =>
  Effect.gen(function* () {
    const first = yield* probe(
      fixtureSite.listLink("moved"),
      walk,
      walker(() => "enough"),
    );
    const cursor = (first.events[1] as { cursor: Json }).cursor;
    site.editList("moved", { _tag: "insert", entries: [{ item: "g" }] });
    const again = yield* probe(fixtureSite.listLink("moved"), { filters: [], cursor });
    // Rows already seen come again; the core passes over them.
    expect(again.rows().map((r) => [r.position, r.link])).toEqual([
      [1, link("g")],
      [2, link("a")],
      [3, link("b")],
      [4, link("c")],
      [5, link("d")],
      [6, link("e")],
      [7, link("f")],
    ]);
  }),
);

it.effect("lists from the top when the list no longer reaches a cursor's row", () =>
  Effect.gen(function* () {
    const first = yield* probe(
      fixtureSite.listLink("shrunk"),
      walk,
      walker((n) => (n === 2 ? "enough" : "more")),
    );
    const cursor = (first.events[2] as { cursor: Json }).cursor;
    site.editList("shrunk", { _tag: "remove", id: "c" });
    site.editList("shrunk", { _tag: "remove", id: "d" });
    const again = yield* probe(fixtureSite.listLink("shrunk"), { filters: [], cursor });
    expect(again.rows().map((r) => [r.position, r.link])).toEqual([
      [1, link("a")],
      [2, link("b")],
    ]);
  }),
);

it.effect("shows a row the site adds at the top mid-listing on the later pages, shifted", () =>
  Effect.gen(function* () {
    const { rows } = yield* probe(
      fixtureSite.listLink("growing"),
      walk,
      walker(
        () => "more",
        (n) => {
          if (n === 1) site.editList("growing", { _tag: "insert", entries: [{ item: "h" }] });
        },
      ),
    );
    // Positions are the list's as it stands at each page: `b` comes again at 3.
    expect(rows().map((r) => [r.position, r.link])).toEqual([
      [1, link("a")],
      [2, link("b")],
      [3, link("b")],
      [4, link("c")],
      [5, link("d")],
    ]);
  }),
);

it.effect("lists a Mix from the top at every call, in the order it has at that listing", () =>
  Effect.gen(function* () {
    const first = yield* probe(
      fixtureSite.listLink("mix"),
      walk,
      walker(() => "enough"),
    );
    expect(first.events[0]).toMatchObject({ list: { kind: "mix", changes: true } });
    const cursor = (first.events[1] as { cursor: Json }).cursor;
    const again = yield* probe(fixtureSite.listLink("mix"), { filters: [], cursor });
    expect(first.rows().map((r) => r.link)).toEqual([link("a"), link("b")]);
    expect(again.rows().map((r) => [r.position, r.link])).toEqual([
      [1, link("b")],
      [2, link("c")],
      [3, link("a")],
    ]);
  }),
);

it.effect(
  "keeps only the rows in the walk's position range, from the page it starts on, and says so",
  () =>
    Effect.gen(function* () {
      const { rows, applied, pages } = yield* probe(fixtureSite.listLink("long"), {
        filters: [
          { field: "title", op: "matches", value: "Fixture" },
          { field: "position", op: "at_least", value: 3 },
          { field: "position", op: "at_most", value: 4 },
        ],
      });
      expect(rows().map((r) => r.position)).toEqual([3, 4]);
      expect(applied).toEqual([1, 2]);
      // What it declares before any call is what it applies.
      expect(fixture.filtersAtSite).toEqual(["position"]);
      expect(pages).toEqual(["GET /list/long?from=3"]);
    }),
);

it.effect("lists a range that ends on a page's first row through that page", () =>
  Effect.gen(function* () {
    // Two rows a page: the range's last row opens the second page.
    const { rows, pages } = yield* probe(fixtureSite.listLink("long"), {
      filters: [{ field: "position", op: "at_most", value: 3 }],
    });
    expect(rows().map((r) => r.position)).toEqual([1, 2, 3]);
    expect(pages).toEqual(["GET /list/long?from=1", "GET /list/long?from=3"]);
  }),
);

it.effect(
  "lists a channel as its tabs, its playlists tab as playlists, and an empty tab as an empty list",
  () =>
    Effect.gen(function* () {
      const channel = yield* probe(fixtureSite.listLink("chan"), walk);
      expect(channel.events[0]).toMatchObject({ list: { kind: "channel", title: "Fixture Chan" } });
      expect(channel.rows().map((r) => [r.link, r.isList, r.listKind, r.tab])).toEqual([
        [listLink("chan-videos"), true, "tab", "videos"],
        [listLink("chan-shorts"), true, "tab", "shorts"],
        [listLink("chan-streams"), true, "tab", "streams"],
        [listLink("chan-playlists"), true, "tab", "playlists"],
      ]);
      const videos = yield* probe(listLink("chan-videos"), walk);
      expect(videos.events[0]).toMatchObject({
        list: { kind: "tab", tab: "videos", newestFirst: true },
      });
      expect(videos.rows().map((r) => r.link)).toEqual([link("a"), link("b")]);
      const shelves = yield* probe(listLink("chan-playlists"), walk);
      expect(shelves.rows().map((r) => [r.link, r.isList, r.listKind])).toEqual([
        [listLink("shelf"), true, "playlist"],
        [listLink("newest"), true, "playlist"],
      ]);
      // A tab with nothing in it is an empty list, not an error.
      const streams = yield* probe(listLink("chan-streams"), walk);
      expect(streams.events).toEqual([{ list: expect.objectContaining({ tab: "streams" }) }]);
    }),
);

it.effect("lists a search's videos, playlists and channels, each as what it is", () =>
  Effect.gen(function* () {
    const { events, rows } = yield* probe(fixtureSite.listLink("found"), walk);
    expect(events[0]).toMatchObject({ list: { kind: "search" } });
    expect(rows().map((r) => [r.link, r.isList, r.listKind])).toEqual([
      [link("a"), false, undefined],
      [listLink("shelf"), true, "playlist"],
      [listLink("chan"), true, "channel"],
    ]);
  }),
);

it.effect("gives a link naming an item and its list the item alone without a walk", () =>
  Effect.gen(function* () {
    const both = fixtureSite.inListLink("b", "long");
    const item = yield* probe(both, undefined);
    expect(item.events).toEqual([]);
    expect(item.probed.offer.link).toBe(link("b"));
    expect(item.probed.offer.list).toBeUndefined();
    const list = yield* probe(both, walk);
    expect(list.probed.offer.list?.link).toBe(listLink("long"));
    expect(list.rows()).toHaveLength(6);
  }),
);

it.effect("gives a list link the list's offer without a walk, listing nothing", () =>
  Effect.gen(function* () {
    const { events, probed, pages } = yield* probe(fixtureSite.listLink("long"), undefined);
    expect(events).toEqual([]);
    expect(probed.offer.list).toMatchObject({ link: listLink("long"), kind: "playlist" });
    expect(pages).toEqual(["GET /list/long?from=1"]);
  }),
);

it.effect("offers the parts of a list's own item beside its entries", () =>
  Effect.gen(function* () {
    const { probed, rows } = yield* probe(fixtureSite.listLink("post-list"), walk);
    expect(probed.offer.list?.link).toBe(listLink("post-list"));
    expect(probed.offer.parts.map((p) => p.id)).toEqual(["picture", "sound:en"]);
    expect(probed.offer.formats.length).toBeGreaterThan(0);
    expect(rows().map((r) => r.link)).toEqual([link("a")]);
  }),
);

it.effect("reads a missing list as gone and the site's 429 as a cooldown", () =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* fixture.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "direct" },
    });
    const report = walker().report;
    expect(
      yield* Effect.flip(inst.probe({ link: listLink("missing"), walk, run, report })),
    ).toEqual({ _tag: "gone" });
    site.rateLimit(true, 30);
    const limited = yield* Effect.flip(
      inst.probe({ link: fixtureSite.listLink("long"), walk, run, report }),
    ).pipe(Effect.ensuring(Effect.sync(() => site.rateLimit(false))));
    expect(limited).toEqual({
      _tag: "engine_error",
      code: "rate_limited",
      class: { _tag: "cooldown", on: "site", after: 30_000 },
    });
  }).pipe(Effect.provide(services)),
);

// A list's own pictures are its offer's thumbnails, which a fetch gets as
// an item's.
it.effect("offers a list's pictures as its thumbnails, and fetches one as thumbnail.<ext>", () =>
  Effect.gen(function* () {
    const { probed } = yield* probe(fixtureSite.listLink("pictured"), walk);
    expect(probed.offer.thumbnails).toEqual([
      {
        id: "poster",
        ext: "jpg",
        width: 96,
        height: 54,
        url: "http://fixture.test/list/pictured/thumbnail/poster",
      },
    ]);
    const run = runOf(yield* viaProxy());
    const inst = yield* fixture.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "direct" },
    });
    const folder = tempFolder("list");
    const got = yield* inst.fetch({
      data: probed.data,
      picks: [{ thumbnail: "poster" }],
      folder,
      run,
      ending: Effect.never,
      report: walker().report,
    });
    expect(got).toEqual([{ format: "poster", parts: [], path: `${folder}/thumbnail.jpg` }]);
    const bytes = yield* Effect.promise(() => fsp.readFile(`${folder}/thumbnail.jpg`));
    expect(Buffer.compare(bytes, fixtureSite.jpeg96)).toBe(0);
    expect(site.requests).toContain("GET /list/pictured/thumbnail/poster");
    // A list with none offers none.
    const bare = yield* probe(fixtureSite.listLink("long"), walk);
    expect(bare.probed.offer).not.toHaveProperty("thumbnails");
  }).pipe(Effect.provide(services)),
);
