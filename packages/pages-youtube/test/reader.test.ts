import { expect, it } from "@effect/vitest";
import type { PageFailure, PageRead } from "@arroxy/pages/reader";
import { Effect } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { Platform } from "youtubei.js";
import { bridged, youtubeReader } from "../src/reader.ts";
import { makeSession } from "../src/session.ts";
import { fixtureHttp, load, type Sent } from "./replay.ts";

// The captured pages (test/captured, from YouTube's InnerTube, anonymous):
// each read below goes through the reader as Sites runs it, on a fake route
// that answers from the capture.
const read = (name: string, token?: string, http?: HttpClient.HttpClient) => {
  const fixture = load(name);
  return youtubeReader("US").read(fixture.address, token, http ?? fixtureHttp(fixture));
};
const failed = (effect: Effect.Effect<PageRead, PageFailure>) =>
  Effect.flip(effect) as Effect.Effect<PageFailure>;

// A fixture's first page, changed by `edit` on its JSON.
const changed = (name: string, edit: (response: any) => void) => {
  const fixture = load(name);
  const copy = JSON.parse(JSON.stringify(fixture)) as typeof fixture;
  edit(copy.exchanges.find((x) => x.path !== "/navigation/resolve_url")!.response);
  return { fixture: copy, http: fixtureHttp(copy) };
};

const links = (page: PageRead) => page.rows.map((r) => r.link);

it.effect("a channel's Videos tab is its rows and its header, and paging goes on to more", () =>
  Effect.gen(function* () {
    const first = yield* read("channel");
    expect(first.header).toMatchObject({
      kind: "channel",
      title: "Veritasium",
      handle: "@veritasium",
      tab: "videos",
    });
    expect(first.header?.kind === "channel" && first.header.tabs).toEqual(
      expect.arrayContaining(["videos", "shorts", "playlists"]),
    );
    expect(first.rows).toHaveLength(30);
    expect(first.rows.every((r) => r.kind === "video" && r.link.includes("/watch?v="))).toBe(true);
    expect(first.rows[0]).toMatchObject({
      title: "Scientists Said This Wave Was Impossible",
      channel: { name: "Veritasium" },
      length: 1684,
    });
    expect(first.unread).toBe(0);
    expect(first.next).toBeDefined();
    const more = yield* read("channel", first.next);
    expect(more.header).toBeUndefined();
    expect(more.rows.length).toBeGreaterThan(0);
    expect(links(more).filter((l) => links(first).includes(l))).toEqual([]);
    expect(more.rows[0]?.channel).toMatchObject({ name: "Veritasium" });
  }),
);

it.effect("a search's rows have no Short and no ad, though the answer held a Short", () =>
  Effect.gen(function* () {
    const fixture = load("search");
    expect(JSON.stringify(fixture.exchanges[0]!.response)).toContain("reel");
    const page = yield* read("search");
    expect(page.header).toMatchObject({ kind: "search", words: "rust async", filters: {} });
    expect(page.rows.length).toBeGreaterThanOrEqual(10);
    expect(links(page).some((l) => l.includes("/shorts/"))).toBe(false);
    expect(page.unread).toBe(0);
    const more = yield* read("search", page.next);
    expect(more.rows.length).toBeGreaterThan(0);
  }),
);

it.effect("a search's filters come from its address's `sp` and reach the site as it", () =>
  Effect.gen(function* () {
    const page = yield* read("search-filtered");
    expect(page.header).toMatchObject({
      kind: "search",
      filters: { type: "video", order: "popularity" },
    });
    expect(page.rows.every((r) => r.kind === "video")).toBe(true);
  }),
);

it.effect("a channel's Shorts tab is the one place Shorts are rows", () =>
  Effect.gen(function* () {
    const page = yield* read("shorts");
    expect(page.header).toMatchObject({ kind: "channel", tab: "shorts" });
    expect(page.rows.length).toBeGreaterThan(10);
    expect(page.rows.every((r) => r.kind === "video" && r.title !== "")).toBe(true);
  }),
);

it.effect("a channel's Playlists tab gives playlist rows", () =>
  Effect.gen(function* () {
    const page = yield* read("channel-playlists");
    expect(page.rows.length).toBeGreaterThan(0);
    expect(
      page.rows.every((r) => r.kind === "playlist" && r.link.includes("/playlist?list=")),
    ).toBe(true);
  }),
);

it.effect("a tab the channel has nothing in is a page with no rows", () =>
  Effect.gen(function* () {
    const page = yield* read("channel-streams");
    expect(page.rows).toEqual([]);
    expect(page.unread).toBe(0);
  }),
);

it.effect("a playlist has its header and its videos in order, and more after them", () =>
  Effect.gen(function* () {
    const first = yield* read("playlist");
    expect(first.header).toMatchObject({
      kind: "playlist",
      title: "Pop Music Playlist - Timeless Pop Songs (Updated Weekly 2026)",
      count: 200,
      owner: { name: "Redlist - Just Hits" },
    });
    expect(first.rows).toHaveLength(100);
    const more = yield* read("playlist", first.next);
    expect(more.rows.length).toBeGreaterThan(50);
  }),
);

it.effect("a watch page is read from /next alone, with its details and related videos", () =>
  Effect.gen(function* () {
    const sent: Array<Sent> = [];
    const fixture = load("watch");
    const page = yield* youtubeReader("US").read(
      fixture.address,
      undefined,
      fixtureHttp(fixture, { sent }),
    );
    expect(page.header).toMatchObject({
      kind: "watch",
      title: "Me at the zoo",
      channel: { name: "jawed" },
      live: false,
      // The page's own words; its originalViewCount beside them is "0".
      views: 450_457_757,
    });
    expect(page.rows).toHaveLength(20);
    expect(page.rows.every((r) => r.kind === "video")).toBe(true);
    expect(sent.map((s) => s.path)).toEqual(["/next"]);
  }),
);

// A captured page as YouTube gives it in another language: `words`, by the
// language asked, put in place of its English ones.
const inWords = (
  name: string,
  language: string,
  words: { readonly [language: string]: ReadonlyArray<readonly [from: string, to: string]> },
) => {
  const fixture = load(name);
  const sent: Array<Sent> = [];
  const http = fixtureHttp(fixture, {
    sent,
    answer: (_path, response, status, asked) => {
      let said = JSON.stringify(response);
      for (const [from, to] of words[asked ?? ""] ?? []) {
        if (name === "watch") expect(said).toContain(from);
        said = said.replaceAll(from, to);
      }
      return new Response(said, { status });
    },
  });
  return Effect.map(
    youtubeReader("US").read(fixture.address, undefined, http, language),
    (page) => ({ page, asked: sent.map((s) => s.language) }),
  );
};
const viewed = (text: string) => `"viewCount":{"simpleText":"${text}"}`;
const dated = (text: string) => `"dateText":{"simpleText":"${text}"}`;

it.effect(
  "a page in another language keeps its channel's subscribers, its rows' views and ages, and a premiere's start",
  () =>
    Effect.gen(function* () {
      const english = yield* read("channel");
      const { page, asked } = yield* inWords("channel", "uk", {
        uk: [
          ["21.5M subscribers", "21,5 млн підписників"],
          ["M views", " млн переглядів"],
          ["K views", " тис. переглядів"],
          ["1 year ago", "1 рік тому"],
          ["years ago", "роки тому"],
          ["1 month ago", "1 місяць тому"],
          ["months ago", "місяців тому"],
          ["weeks ago", "тижні тому"],
          ["days ago", "днів тому"],
        ],
      });
      expect(new Set(asked)).toEqual(new Set(["uk"]));
      const kept = (p: PageRead) => ({
        subscribers: p.header?.kind === "channel" ? p.header.subscribers : undefined,
        rows: p.rows.map((r) => [r.views, r.age]),
      });
      expect(kept(page)).toEqual(kept(english));
      expect(kept(page).subscribers).toBe(21_500_000);
      expect(page.rows[0]!.age).toBeGreaterThan(0);
      const live = (when: string, waiting: string) =>
        [
          [viewed("450,457,757 views"), `${viewed(waiting)},"isLive":true`],
          [dated("Apr 24, 2005"), dated(when)],
        ] as const;
      const premiere = yield* inWords("watch", "uk", {
        uk: live("Прем’єра відбудеться 28 груд. 2026 р.", "Чекають: 15"),
        en: live("Premieres Dec 28, 2026", "15 waiting"),
      });
      expect(premiere.page.header).toMatchObject({
        live: true,
        starts: "Прем’єра відбудеться 28 груд. 2026 р.",
      });
    }),
);

it.effect("a playlist in another language names its owner without the word before the name", () =>
  Effect.gen(function* () {
    const { page } = yield* inWords("playlist", "uk", {
      uk: [["by Redlist", "власник: Redlist"]],
    });
    expect(page.header).toMatchObject({ owner: { name: "@Redlist-JustHits" }, count: 200 });
  }),
);

// The page's own originalViewCount says "0" beside whatever its words say.
it.effect("a video with one view, which Arabic writes with no digit, shows no count, not 0", () =>
  Effect.gen(function* () {
    const { page } = yield* inWords("watch", "ar", {
      ar: [[viewed("450,457,757 views"), viewed("مشاهدة واحدة")]],
    });
    expect(page.header).toMatchObject({ kind: "watch", title: "Me at the zoo" });
    expect(page.header).not.toHaveProperty("views");
  }),
);

it.effect(
  "a channel's handle is asked of the site once, then its tab, and each request reads uncompressed",
  () =>
    Effect.gen(function* () {
      const sent: Array<Sent> = [];
      const fixture = load("channel");
      yield* youtubeReader("US").read(fixture.address, undefined, fixtureHttp(fixture, { sent }));
      expect(sent.map((s) => s.path)).toEqual(["/navigation/resolve_url", "/browse"]);
      for (const s of sent) expect(s.headers["accept-encoding"]).toBe("identity");
    }),
);

it.effect(
  "whatever the library sends, the bridge drops its cookie and authorization and asks for no compression",
  () =>
    Effect.gen(function* () {
      const sent: Array<Sent> = [];
      const fixture = load("search");
      const fetch = bridged(fixtureHttp(fixture, { sent }), {}, new AbortController().signal);
      const first = fixture.exchanges[0]!;
      yield* Effect.promise(() =>
        fetch(`https://www.youtube.com/youtubei/v1${first.path}`, {
          method: "POST",
          body: JSON.stringify({ context: {}, ...(first.request as object) }),
          headers: {
            cookie: "SID=secret",
            authorization: "Bearer secret",
            "accept-encoding": "gzip",
            "content-type": "application/json",
          },
        }),
      );
      expect(Object.keys(sent[0]!.headers)).not.toContain("cookie");
      expect(Object.keys(sent[0]!.headers)).not.toContain("authorization");
      expect(sent[0]!.headers["accept-encoding"]).toBe("identity");
    }),
);

it("a session made for a read can't reach the network around the reader's client", async () => {
  await makeSession(globalThis.fetch, "US");
  await expect(Platform.shim.fetch("https://www.youtube.com/")).rejects.toThrow(
    "went around the reader's own client",
  );
});

it.effect("a playlist the site reads as missing is gone, with the site's words", () =>
  Effect.gen(function* () {
    expect(yield* failed(read("playlist-gone"))).toEqual({
      _tag: "gone",
      text: "The playlist does not exist.",
    });
  }),
);

it.effect("a channel no handle names is gone", () =>
  Effect.gen(function* () {
    expect(yield* failed(read("channel-gone"))).toMatchObject({ _tag: "gone" });
  }),
);

it.effect("a node the reader maps nothing for is dropped and counted, and the rows stay", () =>
  Effect.gen(function* () {
    const { fixture, http } = changed("channel", (r) => {
      const grid = r.contents.twoColumnBrowseResultsRenderer.tabs.find(
        (t: any) => t.tabRenderer?.selected,
      ).tabRenderer.content.richGridRenderer.contents;
      grid.splice(1, 0, { richItemRenderer: { content: { fooBarViewModel: { x: 1 } } } });
    });
    const page = yield* youtubeReader("US").read(fixture.address, undefined, http);
    expect(page.rows).toHaveLength(30);
    expect(page.unread).toBe(0);
    expect(page.unknown).toEqual(["FooBarView"]);
  }),
);

it.effect("a mapped node that gives no row is counted, and the others stay", () =>
  Effect.gen(function* () {
    const { fixture, http } = changed("channel", (r) => {
      const grid = r.contents.twoColumnBrowseResultsRenderer.tabs.find(
        (t: any) => t.tabRenderer?.selected,
      ).tabRenderer.content.richGridRenderer.contents;
      delete grid[0].richItemRenderer.content.lockupViewModel.contentId;
    });
    const page = yield* youtubeReader("US").read(fixture.address, undefined, http);
    expect(page.rows).toHaveLength(29);
    expect(page.unread).toBe(1);
  }),
);

it.effect("a mapped node the library fails to parse is counted, and the others stay", () =>
  Effect.gen(function* () {
    const { fixture, http } = changed("channel", (r) => {
      const grid = r.contents.twoColumnBrowseResultsRenderer.tabs.find(
        (t: any) => t.tabRenderer?.selected,
      ).tabRenderer.content.richGridRenderer.contents;
      grid[0].richItemRenderer.content.lockupViewModel.rendererContext = 5;
    });
    const page = yield* youtubeReader("US").read(fixture.address, undefined, http);
    expect(page.unread).toBe(1);
    expect(page.rows).toHaveLength(29);
  }),
);

it.effect("a node whose id has a shape the site never gives is counted, not served as a link", () =>
  Effect.gen(function* () {
    const { fixture, http } = changed("channel", (r) => {
      const grid = r.contents.twoColumnBrowseResultsRenderer.tabs.find(
        (t: any) => t.tabRenderer?.selected,
      ).tabRenderer.content.richGridRenderer.contents;
      grid[1].richItemRenderer.content.lockupViewModel.contentId = "../../x";
    });
    const page = yield* youtubeReader("US").read(fixture.address, undefined, http);
    expect(page.rows).toHaveLength(29);
    expect(page.unread).toBe(1);
  }),
);

it.effect("a page whose shape changed is unreadable, with the reader's version", () =>
  Effect.gen(function* () {
    const { fixture, http } = changed("channel", (r) => {
      delete r.header;
      delete r.metadata;
    });
    expect(yield* failed(youtubeReader("US").read(fixture.address, undefined, http))).toMatchObject(
      {
        _tag: "unreadable",
        version: "18.3.0",
      },
    );
  }),
);

it.effect("an answer with nothing in it, unmarked, is empty", () =>
  Effect.gen(function* () {
    const { fixture, http } = changed("search", (r) => {
      r.contents = {};
    });
    expect(yield* failed(youtubeReader("US").read(fixture.address, undefined, http))).toEqual({
      _tag: "empty",
    });
  }),
);

it.effect("HTTP 429 and 403 are the site refusing this connection, with its Retry-After", () =>
  Effect.gen(function* () {
    const fixture = load("search");
    const refuse = (status: number) =>
      fixtureHttp(fixture, {
        answer: () => new Response("{}", { status, headers: { "retry-after": "7" } }),
      });
    expect(
      yield* failed(youtubeReader("US").read(fixture.address, undefined, refuse(429))),
    ).toEqual({
      _tag: "refused",
      status: 429,
      after: 7,
    });
    expect(
      yield* failed(youtubeReader("US").read(fixture.address, undefined, refuse(403))),
    ).toMatchObject({
      _tag: "refused",
      status: 403,
    });
  }),
);

it.effect("a route that fails is a network failure, not a broken page", () =>
  Effect.gen(function* () {
    const fixture = load("search");
    const down = HttpClient.make((request) =>
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request }),
        }),
      ),
    );
    expect(yield* failed(youtubeReader("US").read(fixture.address, undefined, down))).toMatchObject(
      {
        _tag: "network",
      },
    );
  }),
);

it.effect("an answer past 8 MB is cut off and unreadable", () =>
  Effect.gen(function* () {
    const fixture = load("search");
    const big = fixtureHttp(fixture, {
      answer: () => new Response(new Uint8Array(8 * 1024 * 1024 + 1), { status: 200 }),
    });
    expect(yield* failed(youtubeReader("US").read(fixture.address, undefined, big))).toMatchObject({
      _tag: "unreadable",
      why: "an answer past the cap",
    });
  }),
);

it.effect("a token this reader didn't give is unreadable, never a page", () =>
  Effect.gen(function* () {
    const fixture = load("channel");
    expect(
      yield* failed(youtubeReader("US").read(fixture.address, "/player\nx", fixtureHttp(fixture))),
    ).toMatchObject({
      _tag: "unreadable",
    });
  }),
);

it.effect(
  "a site error of its own is an answer to wait out, an expired continuation is empty, and an address it answers 400 to is gone",
  () =>
    Effect.gen(function* () {
      const fixture = load("channel");
      const first = yield* youtubeReader("US").read(
        fixture.address,
        undefined,
        fixtureHttp(fixture),
      );
      const unavailable = fixtureHttp(fixture, {
        answer: () => new Response("{}", { status: 503 }),
      });
      expect(
        yield* failed(youtubeReader("US").read(fixture.address, undefined, unavailable)),
      ).toEqual({
        _tag: "empty",
      });
      const expired = fixtureHttp(fixture, { answer: () => new Response("{}", { status: 404 }) });
      expect(yield* failed(youtubeReader("US").read(fixture.address, first.next, expired))).toEqual(
        { _tag: "empty" },
      );
      // An address the site answers 400 to, such as a filter it can't read, is no page.
      const refused = fixtureHttp(fixture, { answer: () => new Response("{}", { status: 400 }) });
      expect(
        yield* failed(youtubeReader("US").read(fixture.address, undefined, refused)),
      ).toMatchObject({ _tag: "gone" });
    }),
);

// Comments and suggestions, from their own captures (test/captured):
// "Me at the zoo"'s comments in each order, a video made for kids whose
// comments are off, and what the search box suggests for "veritasium".
const comments = (name: string, token?: string, http?: HttpClient.HttpClient) => {
  const fixture = load(name);
  return youtubeReader("US").comments(
    fixture.address,
    fixture.comments ?? "top",
    token,
    http ?? fixtureHttp(fixture),
  );
};

it.effect(
  "a video's comments are each one's author, text, age, likes and replies, its channel's pin and heart, and a link to it, the first read says how many the site counts, and paging goes on to more",
  () =>
    Effect.gen(function* () {
      const first = yield* comments("comments");
      expect(first.comments).toHaveLength(20);
      expect(first.comments[0]).toEqual({
        id: "UgzuC3zzpRZkjc5Qzsd4AaABAg",
        link: "https://www.youtube.com/watch?v=jNQXAC9IVRw&lc=UgzuC3zzpRZkjc5Qzsd4AaABAg",
        author: {
          name: "@SanDiegoZoo",
          link: "https://www.youtube.com/channel/UCC5NfQ6Mf0dq_eEwv4P_hWA",
          avatar: expect.stringMatching(/^https:\/\/yt3\.ggpht\.com\//),
        },
        text: "We're so honored that the first ever YouTube video was filmed here!",
        published: "6 years ago",
        likes: 4_800_000,
        replies: 985,
        pinned: true,
        hearted: true,
      });
      expect(first.comments[1]).toMatchObject({ pinned: false, hearted: false });
      expect([first.unread, first.off]).toEqual([0, undefined]);
      // The section's header: "10,640,992 Comments".
      expect(first.count).toBe(10_640_992);
      const more = yield* comments("comments", first.next);
      expect(more.comments).toHaveLength(20);
      expect(more.count).toBeUndefined();
      expect(more.comments.map((c) => c.id)).not.toContain(first.comments[1]!.id);
      expect(more.next).toBeDefined();
    }),
);

it.effect(
  'a first comments read whose header shortens the site\'s count, as "1.2K Comments", gives no count, since the figure is not exact',
  () =>
    Effect.gen(function* () {
      // Hand-written: the captured first read with its header's count shortened,
      // as YouTube writes a count in its compact form.
      const fixture = load("comments");
      const first = fixture.exchanges[0]!;
      const written = JSON.stringify(first.response);
      expect(written).toContain('{"text":"10,640,992"},{"text":" Comments"}');
      const shortened = {
        ...fixture,
        exchanges: [
          { ...first, response: JSON.parse(written.replace('"10,640,992"', '"1.2K"')) },
          ...fixture.exchanges.slice(1),
        ],
      };
      const read = yield* comments("comments", undefined, fixtureHttp(shortened));
      expect(read.comments).toHaveLength(20);
      expect(read).not.toHaveProperty("count");
    }),
);

it.effect(
  "newest first reaches the site as its own order, and a comment that is only a picture is left out, not counted unread",
  () =>
    Effect.gen(function* () {
      // The capture answers only the request newest first makes.
      const newest = yield* comments("comments-newest");
      expect(newest.comments).toHaveLength(16);
      expect(newest.unread).toBe(0);
      const fixture = load("comments-newest");
      const top = yield* Effect.exit(
        youtubeReader("US").comments(fixture.address, "top", undefined, fixtureHttp(fixture)),
      );
      expect(top._tag).toBe("Failure");
    }),
);

it.effect(
  "a first comments read that answers nothing is gone for a video that isn't there, and unreadable for one that is, never off",
  () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(comments("comments-missing"))).toEqual({
        _tag: "gone",
        text: "This video isn't available",
      });
      // "Me at the zoo" has comments: its captured comments answer emptied,
      // its captured page beside it.
      const fixture = load("comments");
      const broken = {
        ...fixture,
        exchanges: [
          { ...fixture.exchanges[0]!, response: {} },
          ...load("watch").exchanges.filter((x) => x.path === "/next"),
        ],
      };
      expect(
        yield* Effect.flip(comments("comments", undefined, fixtureHttp(broken))),
      ).toMatchObject({
        _tag: "unreadable",
        why: "Error: a video's comments read that answered nothing",
      });
    }),
);

it.effect("a video whose comments its channel turned off reads as off, with none", () =>
  Effect.gen(function* () {
    expect(yield* comments("comments-off")).toEqual({
      comments: [],
      off: true,
      unread: 0,
      unknown: [],
    });
  }),
);

it.effect("the search box's suggestions are the site's words for what was typed, best first", () =>
  Effect.gen(function* () {
    const fixture = load("suggest");
    const sent: Array<Sent> = [];
    const reader = youtubeReader("US");
    const got = yield* reader.suggestions(fixture.words!, fixtureHttp(fixture, { sent }));
    expect(got.slice(0, 3)).toEqual(["veritasium stealth", "veritasium f117", "veritasium radar"]);
    expect(got).toContain("veritasium українською");
    // Anonymous, as every read: no cookie reaches the site.  Asked at the
    // address the reader names, whose route Sites sends it on.
    expect(sent.map((s) => [s.origin, s.path, s.headers["cookie"]])).toEqual([
      [reader.suggestionsFrom, "/complete/search", undefined],
    ]);
  }),
);

it.effect("comments and suggestions the site refuses are refused, with its Retry-After", () =>
  Effect.gen(function* () {
    const refuse = (name: string) =>
      fixtureHttp(load(name), {
        answer: () => new Response("{}", { status: 429, headers: { "retry-after": "7" } }),
      });
    const refused = { _tag: "refused", status: 429, after: 7 };
    expect(yield* Effect.flip(comments("comments", undefined, refuse("comments")))).toEqual(
      refused,
    );
    expect(
      yield* Effect.flip(youtubeReader("US").suggestions("veritasium", refuse("suggest"))),
    ).toEqual(refused);
  }),
);
