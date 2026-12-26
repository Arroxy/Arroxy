// Following's feed (ARCHITECTURE.md, Site pages, Following): what each followed
// channel's newest read kept, refreshed within a budget.  Sites' reads are
// faked: the test is the site, answering each channel's Videos tab.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Channel,
  makeFeed,
  type Refresh,
  REFRESH_AFTER,
  REFRESH_AT_ONCE,
} from "../src/feed.ts";
import type { PageAnswer, PageRow } from "../src/sites.ts";
import type { Micros } from "../src/time.ts";
import { openFresh } from "./fresh.ts";

const SECOND = 1_000_000;
const MINUTE = 60 * SECOND;
const channel = (n: number): Channel => {
  const id = `UC${String(n).padStart(22, "a")}`;
  return {
    item: { site: "youtube", id },
    link: `https://www.youtube.com/channel/${id}`,
  };
};
const video = (id: string, published?: string): PageRow => ({
  kind: "video",
  link: `https://www.youtube.com/watch?v=${id}`,
  title: id,
  ...(published === undefined ? {} : { published }),
});
const pageOf = (address: string, rows: ReadonlyArray<PageRow>): PageAnswer => ({
  _tag: "page",
  kind: "channel",
  canonical: address,
  header: {
    kind: "channel",
    title: "A channel",
    link: address.replace("/videos", ""),
    tab: "videos",
    tabs: ["videos"],
  },
  rows,
  unread: 0,
});

// A feed on a real, migrated database, answered by `site`; `clock.at` is its
// time, and `asked` the Videos tabs read, in order.
const setup = (site: (address: string, n: number) => PageAnswer) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-feed-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const clock = { at: 10_000 * MINUTE };
    const asked: Array<string> = [];
    const touched: Array<string> = [];
    const made = makeFeed({
      touched: (item) => Effect.sync(() => void touched.push(item.id)),
      sql: db.sql,
      now: Effect.sync(() => clock.at as Micros),
      page: (address) =>
        Effect.sync(() => {
          asked.push(address);
          return site(address, asked.length);
        }),
    });
    // Read by the computer, in English, unless `by` says otherwise.
    const feed = {
      ...made,
      read: (channels: ReadonlyArray<Channel>, refresh: Refresh, titles = "en", device = "mac") =>
        made.read(channels, refresh, { device, titles }),
    };
    return { feed, clock, asked, touched, sql: db.sql };
  });

it.effect("a refusal stops the rest of the refresh and the feed says when it goes on", () =>
  Effect.gen(function* () {
    const hold = { code: "cooldown", params: { site: "youtube" }, until: 99 * SECOND };
    const { feed, asked } = yield* setup((address, n) =>
      n === 3
        ? {
            _tag: "problem",
            kind: "channel",
            canonical: address,
            problem: { _tag: "held", hold: hold as never },
          }
        : pageOf(address, [video("a1a1a1a1a1a")]),
    );
    const channels = Array.from({ length: 20 }, (_, n) => channel(n + 1));
    const got = yield* feed.read(channels, "now");
    expect(got.hold).toEqual(hold);
    expect(asked.length).toBeGreaterThanOrEqual(3);
    expect(asked.length).toBeLessThanOrEqual(2 + REFRESH_AT_ONCE);
    // What the channels before it gave stays.
    expect(got.rows.length).toBe(asked.length - 1);
  }),
);

it.effect(
  "a channel that reads as gone is named once, keeps its old rows and is not read as new again",
  () =>
    Effect.gen(function* () {
      let missing = false;
      const { feed } = yield* setup((address) =>
        missing
          ? {
              _tag: "problem",
              kind: "channel",
              canonical: address,
              problem: { _tag: "gone", text: "This channel does not exist.", private: false },
            }
          : pageOf(address, [video("a1a1a1a1a1a", "1 day ago")]),
      );
      const c = channel(1);
      yield* feed.read([c], "now");
      missing = true;
      const first = yield* feed.read([c], "now");
      expect(first.newlyGone).toEqual([c.item]);
      expect(first.gone).toEqual([c.item]);
      expect(first.rows).toHaveLength(1);
      expect((yield* feed.read([c], "now")).newlyGone).toEqual([]);
    }),
);

it.effect(
  "a channel no longer followed keeps no rows, and a channel of another site has no feed",
  () =>
    Effect.gen(function* () {
      const { feed, asked, sql } = yield* setup((a) => pageOf(a, [video("a1a1a1a1a1a")]));
      yield* feed.read([channel(1), channel(2)], "now");
      yield* feed.read([channel(1)], "now");
      expect(yield* sql`SELECT id FROM sites_channel_rows`).toHaveLength(1);
      asked.length = 0;
      yield* feed.read(
        [{ item: { site: "vimeo", id: "jo" }, link: "https://vimeo.com/jo" }],
        "now",
      );
      expect(asked).toEqual([]);
    }),
);

it.effect(
  "a channel the site won't give counts as checked, so opening Following doesn't read it again at once",
  () =>
    Effect.gen(function* () {
      const { feed, asked, clock } = yield* setup((address) => ({
        _tag: "problem",
        kind: "channel",
        canonical: address,
        problem: { _tag: "empty" },
      }));
      const channels = [channel(1)];
      yield* feed.read(channels, "open");
      expect(asked).toHaveLength(1);
      yield* feed.read(channels, "open");
      expect(asked).toHaveLength(1);
      clock.at += REFRESH_AFTER + SECOND;
      yield* feed.read(channels, "open");
      expect(asked).toHaveLength(2);
    }),
);

it.effect("after the clock is set back, opening Following still checks the channels", () =>
  Effect.gen(function* () {
    const { feed, asked, clock } = yield* setup((address) =>
      pageOf(address, [video("a1a1a1a1a1a")]),
    );
    yield* feed.read([channel(1)], "open");
    clock.at -= 24 * 60 * MINUTE;
    yield* feed.read([channel(1)], "open");
    expect(asked).toHaveLength(2);
  }),
);

it.effect(
  "a followed channel's newest upload is the newest row the site's words date, and a read tells the item changed",
  () =>
    Effect.gen(function* () {
      const { feed, touched } = yield* setup((address) =>
        pageOf(address, [
          video("a1a1a1a1a1a"),
          // As a read in another language gives it: the words, and what they come to.
          { ...video("b1b1b1b1b1b", "3 дні тому"), age: 3 * 86400 },
          video("c1c1c1c1c1c", "2 weeks ago"),
        ]),
      );
      const c = channel(1);
      expect(yield* feed.newestOf(c.item)).toBeUndefined();
      yield* feed.read([c], "now");
      // A row with no age words (a live stream) tells nothing: the newest dated row is 3 days old.
      expect(yield* feed.newestOf(c.item)).toBe(10_000 * MINUTE - 3 * 86400 * SECOND);
      expect(touched).toEqual([c.item.id]);
    }),
);

it.effect(
  "once a person's language of titles changes, openings read each channel anew, one a hold stopped as well, and a phone in another language reads none again",
  () =>
    Effect.gen(function* () {
      const hold = { code: "cooldown", params: { site: "youtube" }, until: 99 * SECOND };
      const { feed, clock, asked } = yield* setup((a, n) =>
        n === 4
          ? {
              _tag: "problem",
              kind: "channel",
              canonical: a,
              problem: { _tag: "held", hold: hold as never },
            }
          : pageOf(a, [video("a1a1a1a1a1a")]),
      );
      const both = [channel(1), channel(2)];
      yield* feed.read(both, "open");
      clock.at += MINUTE;
      yield* feed.read(both, "open");
      expect(asked).toHaveLength(2);
      yield* feed.read(both, "open", "de", "phone");
      expect(asked).toHaveLength(2);
      yield* feed.read(both, "open", "uk");
      expect(asked).toHaveLength(4);
      yield* feed.read(both, "open", "uk");
      expect(asked).toHaveLength(5);
      expect(asked[4]).toBe(asked[3]);
      yield* feed.read(both, "open", "uk");
      yield* feed.read(both, "open", "de", "phone");
      expect(asked).toHaveLength(5);
    }),
);
