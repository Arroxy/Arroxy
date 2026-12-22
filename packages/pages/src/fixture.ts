// The reader of the fixture site, which a dev or test core has beside real
// sites' (`siteRules({ fixture: true })`).  Its pages are the same each time
// and made here, not served: a channel `/channel/<id>` with 40 videos, 12 to
// a read, a search `/results?q=<words>` with 30, a playlist `/list/<id>`
// with 6, and a video's page `/item/<id>`, the fixture site's own item, with
// its details, three chapters and 4 related videos, and 30 comments, 12 to a
// read, newest first being top first reversed, whose first read counts 60
// with their replies, as YouTube's header counts them; an item whose id
// starts `quiet` has its comments turned off, and one whose id starts
// `uncounted` has comments with no count.  A search box suggests the words typed with " one",
// " two" and " three" after them.  `/channel/gone` is a channel that doesn't
// exist.  Every video is the fixture site's item
// `<channel>-<n>`, so a row downloads as any item.  Hand-written, modeled on
// what YouTube's pages show, not read from them.

import { Effect } from "effect";
import type {
  Comment,
  CommentsRead,
  Header,
  PageKind,
  PageRead,
  Reader,
  Recognized,
  Row,
} from "./reader.ts";

const HOST = "fixture.test";
const CHANNEL = 40;
const SEARCH = 30;
const PLAYLIST = 6;
const RELATED = 4;
const EACH = 12;
const COMMENTS = 30;
const ID = /^[A-Za-z0-9_-]+$/;

const at = (path: string) => `http://${HOST}${path}`;
const named = (id: string) => ({ name: `Channel ${id}`, link: at(`/channel/${id}`) });
// A channel whose id starts `new` put its videos up hours ago, not days, so a
// followed channel can be newer than another.
const agoOf = (n: number, recent: boolean) => {
  const [count, unit] = recent
    ? [n + 1, "hour"]
    : n < 7
      ? [n + 1, "day"]
      : [Math.ceil((n + 1) / 7), "week"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
};

const video = (channel: string, n: number): Row => ({
  kind: "video",
  link: at(`/item/${channel}-${n}`),
  title: `Video ${n + 1} of ${channel}`,
  channel: named(channel),
  length: 60 * (n + 3),
  published: agoOf(n, channel.startsWith("new")),
  views: 1000 * (n + 1),
});

/** What an address is, from its path alone. */
const recognize = (address: string): Recognized => {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return { viewable: false, reason: "no_page" };
  }
  if (u.hostname !== HOST) return { viewable: false, reason: "no_page" };
  const channel = /^\/channel\/([A-Za-z0-9_-]+)(?:\/videos)?$/.exec(u.pathname)?.[1];
  if (channel !== undefined)
    return { viewable: true, kind: "channel", canonical: at(`/channel/${channel}/videos`) };
  const list = /^\/list\/([A-Za-z0-9_-]+)$/.exec(u.pathname)?.[1];
  if (list !== undefined)
    return { viewable: true, kind: "playlist", canonical: at(`/list/${list}`) };
  const item = /^\/item\/([A-Za-z0-9_-]+)$/.exec(u.pathname)?.[1];
  if (item !== undefined) return { viewable: true, kind: "watch", canonical: at(`/item/${item}`) };
  const words = u.searchParams.get("q");
  if (u.pathname === "/results" && words !== null && words.trim() !== "")
    return {
      viewable: true,
      kind: "search",
      canonical: at(`/results?q=${encodeURIComponent(words.trim())}`),
      search: { words: words.trim(), filters: {} },
    };
  return { viewable: false, reason: "no_page" };
};

// A channel's video `<channel>-<n>` is that channel's; any other item is
// the fixture channel's, as the fixture site's catalog names its uploader.
const ownerOf = (id: string) => {
  const m = /^(.+)-(\d+)$/.exec(id);
  return m === null ? { channel: "fixture", n: undefined } : { channel: m[1]!, n: Number(m[2]) };
};

// A video's page: an item whose id starts `soon` is a premiere that hasn't
// started.  Its chapters are the fixture site's subtitled item's.
const watchOf = (id: string): Header => {
  const { channel, n } = ownerOf(id);
  return {
    kind: "watch",
    title: n === undefined ? `Fixture ${id}` : `Video ${n + 1} of ${channel}`,
    channel: named(channel),
    published: "Nov 1, 2026",
    views: 48_213,
    description: [
      "Measuring, cutting and finishing a shelf, start to end.",
      "Tools listed below.",
      "",
      "A tape measure, a square, a saw, sandpaper and oil.",
      "Questions go in the comments.",
    ].join("\n"),
    chapters: [
      { title: "Intro", start: 0 },
      { title: "Workshop", start: 20 },
      { title: "Outro", start: 90 },
    ],
    live: false,
    ...(id.startsWith("soon") ? { starts: "Tomorrow at 10:00" } : {}),
  };
};

// What the site shows beside a video: its channel's next videos.
const related = (id: string): ReadonlyArray<Row> => {
  const { channel, n } = ownerOf(id);
  return Array.from({ length: RELATED }, (_, k) => video(channel, (n ?? -1) + 1 + k));
};

const page = (header: Header | undefined, rows: ReadonlyArray<Row>, next?: string): PageRead => ({
  ...(header === undefined ? {} : { header }),
  rows,
  ...(next === undefined ? {} : { next }),
  unread: 0,
  unknown: [],
});

// A video's comments, top first: comment `n` has the most likes for its place.
const commentOf = (item: string, n: number): Comment => ({
  id: `c${n}`,
  link: at(`/item/${item}?lc=c${n}`),
  author: { name: `Viewer ${n + 1}`, link: at(`/channel/viewer${n + 1}`) },
  text: `Comment ${n + 1} on ${item}.`,
  published: agoOf(n, false),
  likes: (COMMENTS - n) * 10,
  replies: n % 3,
  pinned: n === 0,
  hearted: n === 1,
});

// A token is the offset of the next row.
const slice = (all: ReadonlyArray<Row>, token: string | undefined) => {
  const from = token === undefined ? 0 : Number(token);
  const rows = all.slice(from, from + EACH);
  return { rows, next: from + rows.length < all.length ? String(from + rows.length) : undefined };
};

export const fixturePages: Reader = {
  site: "fixture",
  version: "fixture",
  recognize,
  comments: (canonical, sort, token) =>
    Effect.gen(function* () {
      const id = /^\/item\/([A-Za-z0-9_-]+)$/.exec(new URL(canonical).pathname)?.[1];
      if (id === undefined)
        return yield* Effect.fail({ _tag: "gone", text: "No such page" } as const);
      if (id.startsWith("quiet"))
        return { comments: [], off: true, unread: 0, unknown: [] } satisfies CommentsRead;
      const all = Array.from({ length: COMMENTS }, (_, n) => commentOf(id, n));
      const ordered = sort === "newest" ? [...all].reverse() : all;
      const from = token === undefined ? 0 : Number(token);
      const comments = ordered.slice(from, from + EACH);
      const end = from + comments.length;
      const count = all.reduce((n, c) => n + 1 + (c.replies ?? 0), 0);
      return {
        comments,
        ...(end < ordered.length ? { next: String(end) } : {}),
        ...(token === undefined && !id.startsWith("uncounted") ? { count } : {}),
        unread: 0,
        unknown: [],
      } satisfies CommentsRead;
    }),
  suggestionsFrom: at("/"),
  suggestions: (words) => Effect.succeed([" one", " two", " three"].map((w) => `${words}${w}`)),
  read: (canonical, token) =>
    Effect.gen(function* () {
      const known = recognize(canonical);
      if (!known.viewable)
        return yield* Effect.fail({ _tag: "gone", text: "No such page" } as const);
      const kind: PageKind = known.kind;
      const u = new URL(canonical);
      if (kind === "channel") {
        const id = /^\/channel\/([A-Za-z0-9_-]+)/.exec(u.pathname)![1]!;
        if (id === "gone")
          return yield* Effect.fail({
            _tag: "gone",
            text: "This channel does not exist.",
          } as const);
        const { rows, next } = slice(
          Array.from({ length: CHANNEL }, (_, n) => video(id, n)),
          token,
        );
        return page(
          token === undefined
            ? {
                kind: "channel",
                title: `Channel ${id}`,
                link: at(`/channel/${id}`),
                handle: `@${id}`,
                subscribers: 12_300,
                description: `The fixture site's channel ${id}.`,
                tab: "videos",
                tabs: ["videos"],
              }
            : undefined,
          rows,
          next,
        );
      }
      if (kind === "playlist") {
        const id = /^\/list\/([A-Za-z0-9_-]+)$/.exec(u.pathname)![1]!;
        const { rows, next } = slice(
          Array.from({ length: PLAYLIST }, (_, n) => video(id, n)),
          token,
        );
        return page(
          token === undefined
            ? { kind: "playlist", title: `Playlist ${id}`, owner: named(id), count: PLAYLIST }
            : undefined,
          rows,
          next,
        );
      }
      if (kind === "watch") {
        const id = /^\/item\/([A-Za-z0-9_-]+)$/.exec(u.pathname)![1]!;
        return page(token === undefined ? watchOf(id) : undefined, related(id));
      }
      const words = known.search!.words;
      const { rows, next } = slice(
        Array.from({ length: SEARCH }, (_, n) => video(ID.test(words) ? words : "search", n)),
        token,
      );
      return page(
        token === undefined ? { kind: "search", words, filters: {}, estimated: SEARCH } : undefined,
        rows,
        next,
      );
    }),
};
