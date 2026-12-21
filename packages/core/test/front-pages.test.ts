// A site page through the front: `get` of its ref gives the page the site
// shows (never stored), and `find` of its rows pages them with the token
// the last answer gave (ARCHITECTURE.md, Site pages).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { openDatabase } from "../src/db.ts";
import { makeFront } from "../src/front.ts";
import { makeHub } from "../src/hub.ts";
import type { CommentsAnswer, PageAnswer, SuggestionsAnswer } from "../src/sites.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { SignIns } from "../src/signins.ts";
import type { Tasks } from "../src/tasks.ts";
import { rules } from "./rules.ts";

type Obj = { readonly [k: string]: any };
const session = { device: "d", client: "renderer" };

// A front whose pages `page` answers, noting each address and token asked.
const harness = (
  page: (address: string, token?: string) => PageAnswer,
  // A read of the site writes what it learns, as Sites notes thumbnails.
  learns = false,
  // The `related_videos` setting as stored; unset, it ships on.
  related?: boolean,
  // What Sites answers for a video's comments and a search box's suggestions.
  more: {
    readonly comments?: (address: string, sort: string, after?: string) => CommentsAnswer;
    readonly suggestions?: (site: string, words: string) => SuggestionsAnswer;
  } = {},
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-pages-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const asked: Array<readonly [string, string | undefined]> = [];
    const front = makeFront({
      // No task of any row's item is on its way, and the library has none.
      tasks: { select: () => Effect.succeed({ rows: [] }) } as unknown as Tasks,
      settings: {
        languageOf: () => Effect.succeed("en-US"),
        thisDevice: Effect.succeed("d"),
        deviceIds: () => Effect.succeed(["d"]),
        profileKeys: () => Effect.succeed([]),
        read: (key: string) =>
          Effect.succeed(
            key === "related_videos" && related !== undefined ? { value: related } : {},
          ),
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
      page: (address, token, only) =>
        Effect.gen(function* () {
          // Telling a page's kind asks the site nothing.
          if (only === "recognize") {
            const a = page(address, undefined);
            return a._tag === "page" || a._tag === "problem"
              ? { _tag: "seen" as const, kind: a.kind, canonical: a.canonical }
              : a;
          }
          asked.push([address, token]);
          if (learns)
            yield* db.sql`INSERT INTO sites_thumbnail_links (site, id, url, at)
              VALUES ('youtube', 'aaaaaaaaaaa', 'https://i.ytimg.com/vi/a.jpg', 1)`.pipe(
              Effect.orDie,
            );
          return page(address, token);
        }),
      comments: (address, sort, after) =>
        Effect.sync(() => {
          asked.push([address, after]);
          return more.comments?.(address, sort, after) ?? { _tag: "none" };
        }),
      suggestions: (site, words) =>
        Effect.sync(() => more.suggestions?.(site, words) ?? { _tag: "none" }),
      feed: () => Effect.succeed({ rows: [], gone: [], newlyGone: [] }),
      newestUpload: () => Effect.succeed(undefined),
      results: { hadItems: () => Effect.succeed(() => undefined) } as never,
      snapshot: db.snapshot,
    });
    const call = (method: string, json: unknown) =>
      front.call(method, json, session) as Effect.Effect<Obj, Obj>;
    return { call, asked };
  });

const address = "https://www.youtube.com/@some/videos";
const watched = { site: "youtube", id: "aaaaaaaaaaa" };
const row = (link: string, item?: typeof watched) => ({
  kind: "video" as const,
  link,
  title: "A video",
  channel: { name: "Some", link: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa" },
  length: 61,
  published: "2 weeks ago",
  views: 1200,
  thumbnail: "https://i.ytimg.com/vi/aaaaaaaaaaa/hq720.jpg",
  ...(item === undefined ? {} : { item }),
});
const pageOf = (token?: string): PageAnswer => ({
  _tag: "page",
  kind: "channel",
  canonical: "https://www.youtube.com/@some/videos",
  ...(token === undefined
    ? {
        header: {
          kind: "channel",
          title: "Some",
          link: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa",
          handle: "@some",
          tab: "videos",
          tabs: ["videos"],
        },
      }
    : {}),
  rows:
    token === undefined
      ? [row("https://www.youtube.com/watch?v=aaaaaaaaaaa", watched)]
      : [row("https://www.youtube.com/watch?v=bbbbbbbbbbb")],
  ...(token === undefined ? { next: "/browse\nmore" } : {}),
  unread: 0,
});

// A watch page's rows are the videos the site relates to it.
const watchPage = (token?: string): PageAnswer => ({
  _tag: "page",
  kind: "watch",
  canonical: "https://www.youtube.com/watch?v=aaaaaaaaaaa",
  rows: [
    row(
      token === undefined
        ? "https://www.youtube.com/watch?v=bbbbbbbbbbb"
        : "https://www.youtube.com/watch?v=ccccccccccc",
    ),
  ],
  ...(token === undefined ? { next: "/next\nmore" } : {}),
  unread: token === undefined ? 2 : 0,
});

it.effect(
  "with related videos turned off, a watch page's `get` and `find` give none of its related rows, no next page and nothing unread, and a later page asks the site nothing, while a channel's rows and a watch page's with the setting on or unset stay",
  () =>
    Effect.gen(function* () {
      const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      const read = (related: boolean | undefined, page: (t?: string) => PageAnswer, at: string) =>
        Effect.gen(function* () {
          const h = yield* harness((_a, t) => page(t), false, related);
          const got = yield* h.call("get", { ref: { _tag: "site_page", address: at } });
          const first = yield* h.call("find", {
            of: { _tag: "site_page_row", where: { page: at } },
          });
          const after = yield* h.call("find", {
            of: { _tag: "site_page_row", where: { page: at } },
            page: { after: "/next\nmore" },
          });
          return {
            got: (got["rows"] as ReadonlyArray<Obj>).length,
            next: got["next"] !== undefined,
            first: (first["records"] as ReadonlyArray<Obj>).length,
            after: (after["records"] as ReadonlyArray<Obj>).length,
            unread: got["unread"],
            // Whether the site was asked for the rows after the first.
            askedAfter: h.asked.some(([, t]) => t !== undefined),
          };
        });
      expect(yield* read(false, watchPage, video)).toEqual({
        got: 0,
        next: false,
        first: 0,
        after: 0,
        unread: 0,
        askedAfter: false,
      });
      expect(yield* read(true, watchPage, video)).toEqual({
        got: 1,
        next: true,
        first: 1,
        after: 1,
        unread: 2,
        askedAfter: true,
      });
      expect(yield* read(undefined, watchPage, video)).toEqual({
        got: 1,
        next: true,
        first: 1,
        after: 1,
        unread: 2,
        askedAfter: true,
      });
      expect(yield* read(false, pageOf, address)).toEqual({
        got: 1,
        next: true,
        first: 1,
        after: 1,
        unread: 0,
        askedAfter: true,
      });
    }),
);

it.effect("`find` of rows with no page named is refused", () =>
  Effect.gen(function* () {
    const h = yield* harness(() => ({ _tag: "none", reason: "no_page" }));
    const exit = yield* Effect.exit(h.call("find", { of: { _tag: "site_page_row", where: {} } }));
    expect(exit._tag).toBe("Failure");
  }),
);

it.effect("`find` of an address with no page is refused at the address, not at `after`", () =>
  Effect.gen(function* () {
    const h = yield* harness(() => ({ _tag: "bad_token" }));
    const exit = yield* Effect.exit(
      h.call("find", { of: { _tag: "site_page_row", where: { page: "https://example.test/" } } }),
    );
    expect(exit).toMatchObject({
      _tag: "Failure",
      cause: { reasons: [{ error: { problems: [{ path: ["of", "where", "page"] }] } }] },
    });
  }),
);

it.effect(
  "a page held by the site's cooldown says so in the catalog's words, in `get` and in `find`",
  () =>
    Effect.gen(function* () {
      const hold = {
        code: "cooldown",
        params: { site: "youtube" },
        since: 1_000_000,
        until: 91_000_000,
        keys: [],
        startNow: false,
        tryNow: false,
      } as const;
      const h = yield* harness(() => ({
        _tag: "problem",
        kind: "channel",
        canonical: "https://www.youtube.com/@some/videos",
        problem: { _tag: "held", hold: hold as never },
      }));
      const held = {
        _tag: "held",
        hold: { code: "cooldown", message: expect.any(String), passes: { tryNow: false } },
      };
      expect(yield* h.call("get", { ref: { _tag: "site_page", address } })).toMatchObject({
        problem: held,
      });
      expect(
        yield* h.call("find", { of: { _tag: "site_page_row", where: { page: address } } }),
      ).toMatchObject({ records: [], problem: held });
    }),
);

it.effect("`get` of an address asked for what it is only gives its kind, with no rows", () =>
  Effect.gen(function* () {
    const h = yield* harness(() => ({
      _tag: "seen",
      kind: "channel",
      canonical: "https://www.youtube.com/@some/videos",
    }));
    expect(
      yield* h.call("get", { ref: { _tag: "site_page", address, recognize: true } }),
    ).toMatchObject({
      viewable: true,
      kind: "channel",
      canonical: "https://www.youtube.com/@some/videos",
      rows: [],
    });
  }),
);

const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
const comment = {
  id: "Ugx1",
  link: `${video}&lc=Ugx1`,
  author: { name: "@someone", link: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa" },
  text: "First!",
  published: "2 days ago",
  likes: 12,
  replies: 3,
  pinned: true,
  hearted: false,
};

it.effect(
  "`find` of a video's comments gives each one as the site shows it, in the order asked, with the site's count of them where it gives one, pages them with find's own `page.after`, and says when its channel turned them off",
  () =>
    Effect.gen(function* () {
      const sorts: Array<string> = [];
      const h = yield* harness(() => ({ _tag: "none", reason: "no_page" }), false, undefined, {
        comments: (address, sort, after) => {
          sorts.push(sort);
          // Sites reads comments of a video's page alone.
          if (address === "https://www.youtube.com/@some/videos") return { _tag: "none" };
          return address.includes("quiet")
            ? { _tag: "problem", canonical: address, problem: { _tag: "comments_off" } }
            : after === undefined
              ? {
                  _tag: "comments",
                  canonical: video,
                  comments: [comment],
                  next: "t1",
                  count: 41,
                  unread: 0,
                }
              : { _tag: "comments", canonical: video, comments: [], unread: 0 };
        },
      });
      const first = yield* h.call("find", {
        of: {
          _tag: "site_comment",
          where: { page: "https://youtu.be/aaaaaaaaaaa", order: "newest" },
        },
      });
      expect(first["records"]).toEqual([
        expect.objectContaining({
          _tag: "site_comment",
          ref: { _tag: "site_comment", page: video, id: "Ugx1" },
          link: comment.link,
          author: comment.author,
          text: "First!",
          published: "2 days ago",
          likes: 12,
          replies: 3,
          pinned: true,
        }),
      ]);
      expect(first["records"][0]).not.toHaveProperty("hearted");
      expect(first["next"]).toBe("t1");
      expect(first["siteCount"]).toBe(41);
      const more = yield* h.call("find", {
        of: { _tag: "site_comment", where: { page: video } },
        page: { after: "t1" },
      });
      expect(more["records"]).toEqual([]);
      expect(more).not.toHaveProperty("siteCount");
      expect(sorts).toEqual(["newest", "top"]);
      expect(h.asked).toEqual([
        ["https://youtu.be/aaaaaaaaaaa", undefined],
        [video, "t1"],
      ]);
      const off = yield* h.call("find", {
        of: { _tag: "site_comment", where: { page: `${video}quiet` } },
      });
      expect(off).toMatchObject({ records: [], problem: { _tag: "comments_off" } });
      // An address that is no video's page is refused, as a page's rows are.
      expect(
        yield* Effect.flip(
          h.call("find", { of: { _tag: "site_comment", where: { page: address } } }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["of", "where", "page"], code: "not_a_video_page" }],
      });
    }),
);

// Bug: a site read's rows and comments ignored `page.limit`, which the
// contract offers them (calls.ts, `rowsFind`, `commentsFind`).
it.effect(
  "`find` of a page's rows or a video's comments gives at most `page.limit` of a read, and its token goes on from the next of them, then to the site's next read, with the site's count on the first page alone",
  () =>
    Effect.gen(function* () {
      const links = ["a", "b", "c"].map((x) => `https://www.youtube.com/watch?v=${x.repeat(11)}`);
      const comments = ["c1", "c2", "c3"].map((id) => ({
        ...comment,
        id,
        link: `${video}&lc=${id}`,
      }));
      const h = yield* harness(
        (_a, t): PageAnswer => ({
          _tag: "page",
          kind: "channel",
          canonical: address,
          rows: t === undefined ? links.map((l) => row(l)) : [row(links[0]!)],
          ...(t === undefined ? { next: "t1" } : {}),
          unread: 0,
        }),
        false,
        undefined,
        {
          comments: (_a, _s, after) =>
            after === undefined
              ? { _tag: "comments", canonical: video, comments, next: "t1", count: 9, unread: 0 }
              : { _tag: "comments", canonical: video, comments: [], unread: 0 },
        },
      );
      const pages = (of: Obj, key: (r: Obj) => unknown) =>
        Effect.gen(function* () {
          const first = yield* h.call("find", { of, page: { limit: 2 } });
          const second = yield* h.call("find", { of, page: { limit: 2, after: first["next"] } });
          return {
            first: (first["records"] as ReadonlyArray<Obj>).map(key),
            second: (second["records"] as ReadonlyArray<Obj>).map(key),
            next: second["next"],
            counts: [first["siteCount"], second["siteCount"]],
          };
        });
      expect(
        yield* pages({ _tag: "site_page_row", where: { page: address } }, (r) => r["link"]),
      ).toEqual({
        first: links.slice(0, 2),
        second: links.slice(2),
        next: "t1",
        counts: [undefined, undefined],
      });
      expect(
        yield* pages({ _tag: "site_comment", where: { page: video } }, (r) => r["ref"]["id"]),
      ).toEqual({ first: ["c1", "c2"], second: ["c3"], next: "t1", counts: [9, undefined] });
      // The site's own token still reads its next read whole.
      const later = yield* h.call("find", {
        of: { _tag: "site_page_row", where: { page: address } },
        page: { after: "t1" },
      });
      expect((later["records"] as ReadonlyArray<Obj>).map((r) => r["link"])).toEqual([links[0]]);
    }),
);

it.effect(
  "`get` of a search's suggestions gives the site's words for what was typed, none for an ask a newer one replaced, and the site's hold when it holds them, and a site with no search is refused",
  () =>
    Effect.gen(function* () {
      const h = yield* harness(() => ({ _tag: "none", reason: "no_page" }), false, undefined, {
        suggestions: (site, words) =>
          site === "vimeo"
            ? { _tag: "none" }
            : words === "old"
              ? { _tag: "replaced" }
              : words === "held"
                ? {
                    _tag: "problem",
                    problem: {
                      _tag: "held",
                      hold: {
                        code: "cooldown",
                        params: { site },
                        since: 1_000_000,
                        until: 91_000_000,
                        keys: [],
                        startNow: false,
                        tryNow: false,
                      },
                    },
                  }
                : { _tag: "suggestions", suggestions: [`${words} stealth`, `${words} radar`] },
      });
      const get = (words: string) =>
        h.call("get", { ref: { _tag: "search_suggestions", site: "youtube", words } });
      expect(yield* get("veritasium")).toMatchObject({
        _tag: "search_suggestions",
        ref: { _tag: "search_suggestions", site: "youtube", words: "veritasium" },
        suggestions: ["veritasium stealth", "veritasium radar"],
      });
      expect(yield* get("old")).toMatchObject({ suggestions: [] });
      expect(yield* get("old")).not.toHaveProperty("problem");
      expect(yield* get("held")).toMatchObject({
        suggestions: [],
        problem: { _tag: "held", hold: { code: "cooldown" } },
      });
      // A site Arroxy can't search is refused, not answered empty.
      expect(
        yield* Effect.flip(
          h.call("get", { ref: { _tag: "search_suggestions", site: "vimeo", words: "x" } }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["ref", "site"], code: "no_site_reader" }],
      });
    }),
);
