// Following's feed: the newest videos of the channels a person follows
// (ARCHITECTURE.md, Site pages, Following).  Sites keeps, per followed
// channel, what the newest read of its Videos tab gave, so Following shows
// at once; a refresh reads the channels least recently checked first within
// a budget, and stops at the first refusal.  The cache holds nothing the
// site wouldn't give again.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { ItemKey } from "./library.ts";
import type { Hold } from "./model.ts";
import type { PageAnswer, PageRow } from "./sites.ts";
import type { Micros } from "./time.ts";

/** At most this many channels are read by one refresh. */
export const REFRESH_MAX = 50;
/** At most this many are read at once; Sites' page pacing may admit fewer. */
export const REFRESH_AT_ONCE = 3;
/** Opening Following refreshes when its newest check is older than this. */
export const REFRESH_AFTER = 30 * 60 * 1_000_000;
/** The newest this many videos of a channel are kept. */
const KEPT = 30;

/** A channel a person follows: its key and the link they followed it by. */
export interface Channel {
  readonly item: ItemKey;
  readonly link: string;
}

/** One video of the feed, with the channel it came from and when it was put up, as far as "3 days ago" tells. */
export interface FeedRow {
  readonly row: PageRow;
  readonly from: ItemKey;
  readonly at: Micros;
}

export interface Feed {
  /** Newest first. */
  readonly rows: ReadonlyArray<FeedRow>;
  /** When the newest check of any channel ended. */
  readonly checked?: Micros;
  /** Why a refresh stopped before it had read every channel it meant to. */
  readonly hold?: Hold;
  /** Channels that read as missing at their newest check. */
  readonly gone: ReadonlyArray<ItemKey>;
  /** The ones that read so for the first time in this read. */
  readonly newlyGone: ReadonlyArray<ItemKey>;
}

/** `open`: refresh when stale; `now`: refresh; `cached`: read nothing. */
export type Refresh = "open" | "now" | "cached";

/** Who reads the feed: their device, and the language they read titles in, by the site's code. */
export interface FeedReaderOf {
  readonly device: string;
  readonly titles: string;
}

// A channel's Videos tab, by the key the library knows it by.  Only
// YouTube's channels and the fixture site's have one.
const videosOf = (item: ItemKey): string | undefined =>
  item.site === "youtube" && /^UC[\w-]{22}$/.test(item.id)
    ? `https://www.youtube.com/channel/${item.id}/videos`
    : item.site === "fixture" && /^\/channel\/[\w-]+$/.test(item.id)
      ? `http://fixture.test${item.id}/videos`
      : undefined;

const UNIT: { readonly [unit: string]: number } = {
  second: 1,
  minute: 60,
  hour: 3600,
  day: 86400,
  week: 7 * 86400,
  month: 30 * 86400,
  year: 365 * 86400,
};

// How long before a read a row was put up, in microseconds, or undefined where
// the site's words give none (a live stream, a premiere not yet on).  A row an
// older core kept has its words alone, in English.
const knownAgeOf = (row: PageRow): number | undefined => {
  if (row.age !== undefined) return row.age * 1_000_000;
  const m = /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(row.published ?? "");
  return m === null ? undefined : Number(m[1]) * UNIT[m[2]!.toLowerCase()]! * 1_000_000;
};

/**
 * `knownAgeOf`, to the unit the site gives, so it only orders the rows of
 * different channels; a row with none is taken as put up at once.
 */
export const ageOf = (row: PageRow): number => knownAgeOf(row) ?? 0;

interface Cached {
  readonly site: string;
  readonly id: string;
  readonly checked: number;
  readonly gone: number;
  readonly rows: string;
}

export const makeFeed = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly now: Effect.Effect<Micros>;
  /** The first page of an address, as Sites reads it, with its titles in the language `titles`. */
  readonly page: (address: string, titles: string) => Effect.Effect<PageAnswer>;
  /** Told of each followed channel whose rows a read changed. */
  readonly touched: (item: ItemKey) => Effect.Effect<void>;
}) => {
  const { sql, now } = deps;
  // The language each channel's titles were last asked in, and the one each
  // device last opened the feed in, as far as this run knows.  A device whose
  // language changed since checks the channels not yet asked in the new one;
  // two devices that differ share what either read, so neither's opening
  // makes the other's old.
  const askedIn = new Map<string, string>();
  const openedIn = new Map<string, string>();
  const cached = (channels: ReadonlyArray<Channel>) =>
    Effect.gen(function* () {
      const all = yield* sql<Cached>`SELECT site, id, checked, gone, rows FROM sites_channel_rows`;
      const wanted = new Set(channels.map((c) => `${c.item.site}\0${c.item.id}`));
      return all.filter((r) => wanted.has(`${r.site}\0${r.id}`));
    });

  const read = (
    channels: ReadonlyArray<Channel>,
    refresh: Refresh,
    { device, titles }: FeedReaderOf,
  ): Effect.Effect<Feed, unknown> =>
    Effect.gen(function* () {
      const at = yield* now;
      let rows = yield* cached(channels);
      let hold: Hold | undefined;
      const newlyGone: Array<ItemKey> = [];
      const checkedAt = (rows_: ReadonlyArray<Cached>) =>
        rows_.reduce((m, r) => Math.max(m, r.checked), 0);
      // A check made while the clock ran ahead says nothing of how long ago
      // it was: it counts as the oldest.
      const past = rows.map((r) => (r.checked > at ? { ...r, checked: 0 } : r));
      const checked = new Map(past.map((r) => [`${r.site}\0${r.id}`, r.checked]));
      const changed = (openedIn.get(device) ?? titles) !== titles;
      const inAnother = (c: Channel) =>
        videosOf(c.item) !== undefined && askedIn.get(`${c.item.site}\0${c.item.id}`) !== titles;
      const unknown = channels.filter(
        (c) =>
          videosOf(c.item) !== undefined &&
          (!checked.has(`${c.item.site}\0${c.item.id}`) || (changed && inAnother(c))),
      );
      // Opening checks every channel when the newest check is old, and
      // otherwise only a channel just followed, or one kept in another
      // language, so it shows at once.
      const stale =
        refresh === "now" || (refresh === "open" && at - checkedAt(past) > REFRESH_AFTER);
      if (stale || (refresh === "open" && unknown.length > 0)) {
        // The channels that can have a feed, never checked first, then
        // least recently checked first.
        const due = (stale ? channels : unknown)
          .filter((c) => videosOf(c.item) !== undefined)
          .toSorted(
            (a, b) =>
              (checked.get(`${a.item.site}\0${a.item.id}`) ?? -1) -
              (checked.get(`${b.item.site}\0${b.item.id}`) ?? -1),
          )
          .slice(0, REFRESH_MAX);
        let stopped = false;
        yield* Effect.forEach(
          due,
          (c) =>
            Effect.gen(function* () {
              if (stopped) return;
              const answer = yield* deps.page(videosOf(c.item)!, titles);
              const when = yield* now;
              const waits =
                answer._tag === "problem" &&
                (answer.problem._tag === "held" || answer.problem._tag === "route");
              if (!waits) askedIn.set(`${c.item.site}\0${c.item.id}`, titles);
              if (answer._tag === "page") {
                const name = answer.header?.kind === "channel" ? answer.header.title : undefined;
                // A row's title is bounded and its description dropped: the
                // feed shows neither more.
                const kept = answer.rows.slice(0, KEPT).map((r) => ({
                  ...r,
                  description: undefined,
                  title: Array.from(r.title).slice(0, 300).join(""),
                  ...(r.channel === undefined && name !== undefined
                    ? { channel: { name, link: `https://www.youtube.com/channel/${c.item.id}` } }
                    : {}),
                }));
                yield* sql`INSERT INTO sites_channel_rows (site, id, checked, gone, rows)
                  VALUES (${c.item.site}, ${c.item.id}, ${when}, 0, ${JSON.stringify(kept)})
                  ON CONFLICT (site, id) DO UPDATE SET checked = excluded.checked, gone = 0,
                    rows = excluded.rows`;
                yield* deps.touched(c.item);
              } else if (answer._tag === "problem") {
                const p = answer.problem;
                if (p._tag === "gone") {
                  const was = (yield* sql<{ gone: number }>`
                    SELECT gone FROM sites_channel_rows WHERE site = ${c.item.site} AND id = ${c.item.id}`)[0];
                  if (was?.gone !== 1) newlyGone.push(c.item);
                  yield* sql`INSERT INTO sites_channel_rows (site, id, checked, gone, rows)
                    VALUES (${c.item.site}, ${c.item.id}, ${when}, 1, '[]')
                    ON CONFLICT (site, id) DO UPDATE SET checked = excluded.checked, gone = 1`;
                  yield* deps.touched(c.item);
                } else if (p._tag === "held") {
                  stopped = true;
                  hold = p.hold;
                } else if (p._tag === "route") stopped = true;
                else
                  // Unreadable or empty: the attempt counts as a check, so a
                  // channel the site won't give waits as the others do.
                  yield* sql`INSERT INTO sites_channel_rows (site, id, checked, gone, rows)
                    VALUES (${c.item.site}, ${c.item.id}, ${when}, 0, '[]')
                    ON CONFLICT (site, id) DO UPDATE SET checked = excluded.checked`;
              }
            }),
          { concurrency: REFRESH_AT_ONCE, discard: true },
        );
        // A channel no longer followed keeps no rows.
        const keep = new Set(channels.map((c) => `${c.item.site}\0${c.item.id}`));
        for (const r of yield* sql<Cached>`SELECT site, id, checked, gone, rows FROM sites_channel_rows`)
          if (!keep.has(`${r.site}\0${r.id}`))
            yield* sql`DELETE FROM sites_channel_rows WHERE site = ${r.site} AND id = ${r.id}`;
        rows = yield* cached(channels);
      }
      // One still to be asked, as after a hold, is asked at the next opening.
      if (refresh !== "cached" && !(changed && channels.some(inAnother)))
        openedIn.set(device, titles);
      const feed: Array<FeedRow> = [];
      for (const r of rows) {
        const from = { site: r.site, id: r.id };
        for (const row of JSON.parse(r.rows) as ReadonlyArray<PageRow>)
          feed.push({ row, from, at: (r.checked - ageOf(row)) as Micros });
      }
      // Newest first; rows of one channel keep the site's order.
      const order = new Map(rows.map((r, n) => [`${r.site}\0${r.id}`, n]));
      feed.sort(
        (a, b) =>
          b.at - a.at ||
          order.get(`${a.from.site}\0${a.from.id}`)! - order.get(`${b.from.site}\0${b.from.id}`)!,
      );
      const newest = checkedAt(rows);
      return {
        rows: feed,
        ...(rows.length === 0 ? {} : { checked: newest as Micros }),
        ...(hold === undefined ? {} : { hold }),
        gone: rows.filter((r) => r.gone === 1).map((r) => ({ site: r.site, id: r.id })),
        newlyGone,
      };
    });

  // When a channel's newest video was put up, as far as "3 days ago" tells,
  // from what its last read kept; rows with no such words (a live stream, a
  // premiere not on yet) tell nothing.
  const newestOf = (item: ItemKey): Effect.Effect<Micros | undefined, unknown> =>
    Effect.map(
      sql<Cached>`SELECT site, id, checked, gone, rows FROM sites_channel_rows
        WHERE site = ${item.site} AND id = ${item.id}`,
      (found) => {
        const r = found[0];
        if (r === undefined) return undefined;
        let newest: number | undefined;
        for (const row of JSON.parse(r.rows) as ReadonlyArray<PageRow>) {
          const age = knownAgeOf(row);
          if (age !== undefined && (newest === undefined || r.checked - age > newest))
            newest = r.checked - age;
        }
        return newest as Micros | undefined;
      },
    );

  return { read, newestOf };
};
export type FeedReader = ReturnType<typeof makeFeed>;
