// The sign-ins the browser extension gives Arroxy: each is one site's, from
// one place, the container or profile of one installed extension that the person
// turned the site on in (ARCHITECTURE.md, Sign-ins, "A sign-in from the browser
// extension is one site's, from one place").  This module alone knows whose
// each is, keeps its cookies and asks its browser for newer ones; which
// cookies are a site's, and whether they sign it in, is Sign-ins' to say.
//
// Callers can rely on:
// - **One place holds a site,** the last the person pressed for it in, and it
//   alone is asked, and may renew it or take it back.
// - **Nothing of one site's is another's,** whatever hosts the two share.
// - **Two browsers by one name are neither,** as a copied profile's are: once one
//   speaks again after the other did, or can't say that it is the one from
//   before, all that name gave is forgotten, no add is from it any more, and each
//   is told to take a new one.  The sites it held are held by no one until the
//   person acts, so none of their downloads goes out as anyone else instead.
// - **No question waits longer than `PUSH_WAIT` for its answer,** and none is
//   asked while its browser isn't there to give one: it listens, or has just begun
//   a download (`begins`).  Only after a start is the browser itself waited for, as
//   long, since none can be there before Arroxy is (`reachable`).

import { randomUUID } from "node:crypto";
import { Clock, Effect } from "effect";
import type { Scope } from "effect";
import type { SqlClient } from "effect/sql";
import type { Erasing } from "./erase.ts";
import type { Cookie } from "./signins.ts";
import { type Micros, now } from "./time.ts";

/** What a place gave for one site. */
export interface Held {
  /** The extension's own random name for the place, which says nothing of the browser; empty once it was forgotten (`forget`). */
  readonly place: string;
  /** Names the press that gave it: one pressed for anew is another sign-in. */
  readonly pressed: string;
  /** None once its browser has none for the site any more. */
  readonly cookies: ReadonlyArray<Cookie>;
  readonly userAgent?: string;
}
/** What an extension listens for: the sites, its places, and its life (`Speaks`). */
export interface Listens {
  readonly sites: ReadonlyArray<string>;
  readonly places: ReadonlyArray<string>;
  readonly life: string;
}
/** What each call that names a place says of the browser it is from (the contract's `ExtensionSpeaks`). */
export interface Speaks {
  readonly places: ReadonlyArray<string>;
  /** None where the browser can't tell. */
  readonly life?: string;
  /** When it was sent, in milliseconds, each later than all before it. */
  readonly order: number;
}
/**
 * What is known of a site's cookies where no download waits for them: they are
 * `fresh`, and `pressed` where the person's own press sent them; its browser was
 * there as it was asked and stayed `silent`; or it is `gone`, with nobody to ask.
 */
export type Heard = "fresh" | "pressed" | "silent" | "gone";
/** The name of the browser a place is in. */
const browserOf = (place: string) => place.split(".")[0]!;

// How long one push, or one question left unanswered, serves every download of
// a site, and how long a download waits for the answer.
const PUSH_FRESH = 60 * 1_000_000;
const PUSH_WAIT = 10 * 1_000_000;
// The last pushes remembered, far more than a person's sites and browsers; and
// the last browsers, and of each its last lives.
const MOST_ORDERS = 5_000;
const MOST_LIVES = 200;
// How far past this computer's clock a call may say it was sent, in milliseconds:
// one counts on from the last where several are sent at once.
const AHEAD = 10_000;

export const makeExtensionSignIns = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly erasing: Erasing;
  /** Tells whoever listens that what it is told of a site changed. */
  readonly tell: (site: string) => Effect.Effect<void>;
  /** Has the downloads that wait for a site's cookies ask again. */
  readonly wake: (site: string) => Effect.Effect<void>;
}) => {
  const { sql } = deps;
  const parsed = new Map<
    string,
    { readonly text: string; readonly cookies: ReadonlyArray<Cookie> }
  >();
  const sites = Effect.map(
    sql<{ site: string }>`SELECT site FROM signins_extension`.pipe(Effect.orDie),
    (rows) => rows.map((r) => r.site),
  );
  // The sites that any place held since this core started, so that every other, on
  // which each look-up asks too, costs no read.
  let known: Set<string> | undefined;
  const isKnown = (site: string): Effect.Effect<boolean> =>
    known === undefined
      ? Effect.map(sites, (all) => (known ??= new Set(all)).has(site))
      : Effect.succeed(known.has(site));
  const stored = (site: string): Effect.Effect<Held | undefined> =>
    Effect.map(
      sql<{
        place: string;
        pressed: string;
        cookies: string;
        user_agent: string | null;
      }>`SELECT place, pressed, cookies, user_agent FROM signins_extension
        WHERE site = ${site}`.pipe(Effect.orDie),
      ([r]) => {
        if (r === undefined) return undefined;
        let its = parsed.get(site);
        if (its?.text !== r.cookies) {
          its = { text: r.cookies, cookies: JSON.parse(r.cookies) as ReadonlyArray<Cookie> };
          parsed.set(site, its);
        }
        return {
          place: r.place,
          pressed: r.pressed,
          cookies: its.cookies,
          ...(r.user_agent === null ? {} : { userAgent: r.user_agent }),
        };
      },
    );
  const held = (site: string): Effect.Effect<Held | undefined> =>
    Effect.suspend(() =>
      Effect.flatMap(isKnown(site), (is) => (is ? stored(site) : Effect.succeed(undefined))),
    );

  const listening = new Set<Listens>();
  // Of each browser's name, when each life that went by it first and last spoke, or
  // that two browsers did.  One browser's lives never overlap: each ends before
  // the next begins, and what it sent comes late at worst, with the time it was sent.
  const spoke = new Map<string, Map<string, { first: number; last: number }> | "two">();
  const kept = <K, V>(all: Map<K, V>, key: K, value: V, most: number) => {
    all.delete(key);
    all.set(key, value);
    if (all.size > most) all.delete(all.keys().next().value!);
  };
  const isNobodys = (place: string) => spoke.get(browserOf(place)) === "two";
  // When each site's place last pushed, and was last asked to.
  const pushedAt = new Map<string, Micros>();
  // The sites whose last push was the person's own press.
  const byPress = new Set<string>();
  const freshly = (site: string) => (byPress.has(site) ? "pressed" : "fresh");
  const askedAt = new Map<string, Micros>();
  // When each browser, by its name, last began a download.
  const begunAt = new Map<string, Micros>();
  // Since when a browser may reach this core; none while it starts.
  let reachableAt: Micros | undefined;
  // The latest push of each place for each site, by its `order`.  No line to
  // this core outlives it, so neither does what comes late.
  const orders = new Map<string, number>();
  const within = (span: Micros, then: Micros | undefined, at: Micros): then is Micros =>
    then !== undefined && at >= then && at - then < span;
  const lately = (then: Micros | undefined, at: Micros): then is Micros =>
    within(PUSH_FRESH, then, at);
  // The place that held each site held by no one, for its Stop (`lostFrom`).
  const lost = new Map<string, string>();
  // A push from a time that hasn't come, as after the clock was set back, answers nothing.
  const answered = (site: string, asked: Micros, at: Micros) => {
    const pushed = pushedAt.get(site);
    return pushed !== undefined && pushed >= asked && pushed <= at;
  };
  const forget = (site: string) => {
    lost.delete(site);
    parsed.delete(site);
    pushedAt.delete(site);
    askedAt.delete(site);
  };
  // Has those that listen by a browser's name, but one life's, read what they are told anew.
  const tellThose = (name: string, but?: string) =>
    Effect.forEach(
      new Set(
        [...listening]
          .filter((l) => l.life !== but && l.places.some((p) => browserOf(p) === name))
          .flatMap((l) => l.sites),
      ),
      deps.tell,
      { discard: true },
    );
  return {
    held,
    /** Every site one holds. */
    sites,
    /** A name for one press. */
    newPress: (): string => randomUUID(),
    /** Whether a push is the latest of its place for the site so far; from now on no earlier one is. */
    isLatest: (site: string, place: string, order: number): boolean => {
      const key = JSON.stringify([site, place]);
      const last = orders.get(key);
      if (last !== undefined && order <= last) return false;
      kept(orders, key, order, MOST_ORDERS);
      return true;
    },
    /** Keeps what `its` place gave for the site, in place of what any gave before. */
    keep: (site: string, its: Held): Effect.Effect<void> =>
      Effect.gen(function* () {
        const at = yield* now;
        const was = yield* held(site);
        known?.add(site);
        const store = sql`INSERT INTO signins_extension
            (site, place, pressed, cookies, user_agent, at)
          VALUES (${site}, ${its.place}, ${its.pressed}, ${JSON.stringify(its.cookies)},
            ${its.userAgent ?? null}, ${at})
          ON CONFLICT (site) DO UPDATE SET place = excluded.place, pressed = excluded.pressed,
            cookies = excluded.cookies, user_agent = excluded.user_agent,
            at = excluded.at`.pipe(Effect.orDie, Effect.asVoid);
        // A cookie gone or with a new value is one the person may have signed out of.
        const named = (c: Cookie) => JSON.stringify([c.domain, c.path, c.name, c.value]);
        const still = new Set(its.cookies.map(named));
        yield* was?.cookies.some((c) => !still.has(named(c))) ? deps.erasing(store) : store;
        if (was !== undefined && was.place !== its.place) askedAt.delete(site);
        lost.delete(site);
        pushedAt.set(site, at);
        if (was?.pressed === its.pressed) byPress.delete(site);
        else byPress.add(site);
      }),
    /** Forgets the site's, wherever it is from: what there was. */
    drop: (site: string): Effect.Effect<Held | undefined> =>
      Effect.gen(function* () {
        const was = yield* held(site);
        if (was === undefined) return undefined;
        yield* deps.erasing(
          sql`DELETE FROM signins_extension WHERE site = ${site}`.pipe(Effect.orDie, Effect.asVoid),
        );
        forget(site);
        return was;
      }),
    /**
     * Hears who speaks, and answers the names of those that two browsers go by,
     * which are to be forgotten (`forget`): where one spoke before and after
     * another, and, since no order holds then, where one spoke at a time that
     * hasn't come, as after the clock was set back; and of one that can't say
     * which life it is.  A name that another life
     * went by before is asked about: whoever listens by it still is told to
     * speak again (`twinOf`), which only another browser can.
     */
    meets: (by: Speaks): Effect.Effect<ReadonlyArray<string>> =>
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        const two: Array<string> = [];
        for (const name of new Set(by.places.map(browserOf))) {
          const lives = spoke.get(name) ?? new Map<string, { first: number; last: number }>();
          if (lives === "two") continue;
          if (by.life === undefined) {
            two.push(name);
            continue;
          }
          const its = lives.get(by.life);
          const mine = {
            first: Math.min(by.order, its?.first ?? by.order),
            last: Math.max(by.order, its?.last ?? by.order),
          };
          kept(lives, by.life, mine, MOST_LIVES);
          kept(spoke, name, lives, MOST_ORDERS);
          const others = [...lives].flatMap(([life, l]) => (life === by.life ? [] : [l]));
          if (
            others.some(
              (l) =>
                (l.first <= mine.last && mine.first <= l.last) ||
                Math.max(l.last, mine.last) > at + AHEAD,
            )
          )
            two.push(name);
          else if (its === undefined) yield* tellThose(name, by.life);
        }
        return two;
      }),
    /** Forgets all that the browsers that go by `names` gave, but that the person chose one for the site, and that any add is from them; answers the sites. */
    forget: (names: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>> =>
      Effect.gen(function* () {
        const all = yield* sql<{ site: string; place: string }>`
          SELECT site, place FROM signins_extension`;
        const gone = all.filter((r) => names.includes(browserOf(r.place)));
        yield* deps.erasing(
          Effect.gen(function* () {
            for (const { site } of gone)
              yield* sql`UPDATE signins_extension
                SET place = '', cookies = '[]', user_agent = NULL WHERE site = ${site}`;
            for (const name of names)
              yield* sql`UPDATE tasks_adds SET place = NULL
                WHERE substr(place, 1, ${name.length + 1}) = ${`${name}.`}`;
          }).pipe(sql.withTransaction, Effect.orDie),
        );
        for (const { site, place } of gone) {
          forget(site);
          lost.set(site, place);
        }
        for (const name of names) {
          spoke.set(name, "two");
          yield* tellThose(name);
        }
        return gone.map((r) => r.site);
      }).pipe(Effect.orDie),
    /** The place that a site held by no one was forgotten from, as far as this core saw it: a Stop from there is still the person's word. */
    lostFrom: (site: string): string | undefined => lost.get(site),
    /** Whether two browsers went by the place's name, so that it is neither's. */
    isNobodys,
    /** What the life that goes by `places`, none where it can't tell, is to hear of another browser by its name (the contract's `twin`). */
    twinOf: (places: ReadonlyArray<string>, life?: string): "met" | "maybe" | undefined => {
      if (places.some(isNobodys)) return "met";
      if (life === undefined) return undefined;
      const isLater = (name: string) => {
        const lives = spoke.get(name);
        if (lives === undefined || lives === "two") return false;
        const last = lives.get(life)?.last ?? Infinity;
        return [...lives.values()].some((l) => l.first > last);
      };
      return places.some((p) => isLater(browserOf(p))) ? "maybe" : undefined;
    },
    /** An extension listens, and may be asked, until the scope closes. */
    listen: (l: Listens): Effect.Effect<void, never, Scope.Scope> =>
      Effect.gen(function* () {
        yield* Effect.acquireRelease(
          Effect.sync(() => void listening.add(l)),
          () => Effect.sync(() => void listening.delete(l)),
        );
        if (within(PUSH_WAIT, reachableAt, yield* now))
          yield* Effect.forEach(l.sites, deps.wake, { discard: true });
      }),
    /** From now on a browser may reach this core. */
    reachable: Effect.map(now, (at) => void (reachableAt = at)),
    /**
     * A browser adds a download or starts one again, by a call that names these
     * places: so it is there, and will listen in a moment if it doesn't yet.
     */
    begins: (places: ReadonlyArray<string>): Effect.Effect<void> =>
      Effect.map(now, (at) => {
        for (const p of places) kept(begunAt, browserOf(p), at, MOST_ORDERS);
      }),
    /** Whether the site's place was asked for its cookies and owes them. */
    wanted: (site: string): Effect.Effect<boolean> =>
      Effect.map(now, (at) => {
        const asked = askedAt.get(site);
        return lately(asked, at) && !answered(site, asked, at);
      }),
    /**
     * Until when a download waits for the site's cookies as they are now,
     * asked for where nobody has lately; or what is known of those there are.
     * One question, answered or not, serves a minute.  `ended`: the site signed
     * those out, and may have renewed them in the browser the moment after, so
     * even fresh ones are asked for anew.
     */
    ask: (site: string, ended: boolean): Effect.Effect<Micros | Heard> =>
      Effect.gen(function* (): Effect.fn.Return<Micros | Heard> {
        const its = yield* held(site);
        if (its === undefined) return "gone";
        const at = yield* now;
        if (!ended && lately(pushedAt.get(site), at)) return freshly(site);
        const asked = askedAt.get(site);
        const begun = begunAt.get(browserOf(its.place));
        const hasBegun = within(PUSH_WAIT, begun, at);
        if (lately(asked, at)) {
          if (answered(site, asked, at)) return freshly(site);
          if (within(PUSH_WAIT, asked, at)) return asked + PUSH_WAIT;
          // It left that question unanswered, and is asked anew as it begins another.
          if (!hasBegun || begun <= asked) return "silent";
        }
        const isThere =
          hasBegun ||
          [...listening].some((l) => l.sites.includes(site) && l.places.includes(its.place));
        if (!isThere) {
          const from = reachableAt ?? at;
          return within(PUSH_WAIT, from, at) ? from + PUSH_WAIT : "gone";
        }
        askedAt.set(site, at);
        yield* deps.tell(site);
        return at + PUSH_WAIT;
      }),
  };
};
export type ExtensionSignIns = ReturnType<typeof makeExtensionSignIns>;
