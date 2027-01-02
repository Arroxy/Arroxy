// Who may use a site's account after a bare refusal (account-tries.ts), over
// random orders of everything that can happen meanwhile.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Reactivity } from "effect/reactivity";
import type { SqlClient } from "effect/sql";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { makeAccountTries } from "../src/account-tries.ts";
import { migrations } from "../src/db.ts";

const IN_A_ROW = 3;
const place = { site: "example.org", route: "direct" };
const cookie = (value: string) => ({
  cookies: [{ name: "sid", value, domain: ".example.org", path: "/", httpOnly: true }],
});
const accounts = { a: cookie("a"), b: cookie("b") };
type Name = keyof typeof accounts;

// mulberry32
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Item {
  readonly task: string;
  readonly page: boolean;
  readonly opens: ReadonlySet<Name>;
  since: number;
  pressed?: number;
  // What it waits for: nothing once woken, else a key, or a person alone.
  waits?: { readonly key?: string };
  // What each account last answered it, and when.
  readonly said: Map<Name, { readonly opened: boolean; readonly at: number }>;
}

const walk = (sql: SqlClient.SqlClient, seed: number, pages: boolean) =>
  Effect.gen(function* () {
    const next = random(seed);
    const chance = (p: number) => next() < p;
    const pick = <A>(xs: ReadonlyArray<A>): A => xs[Math.floor(next() * xs.length)]!;
    yield* sql`DELETE FROM sites_account_answers`;
    yield* sql`DELETE FROM sites_account_tries`;

    let clock = 1_000_000;
    const tick = Effect.sync(() => (clock += 1_000_000));
    const requests = new Map<Item, { readonly as: Name; readonly turn: boolean }>();
    const make = makeAccountTries({
      sql,
      now: Effect.sync(() => clock),
      stamped: tick,
      running: (step) => [...requests.keys()].some((x) => x.task === step),
      noted: (write) => Effect.orDie(write as Effect.Effect<unknown>),
      onKey: (key) =>
        Effect.sync(() => {
          for (const x of items) if (x.waits?.key === key) delete x.waits;
        }),
    });
    const wakeAll = () => items.forEach((x) => delete x.waits);
    let tries = yield* make;
    let signedIn: Name | undefined = chance(0.7) ? "a" : undefined;
    let items: Array<Item> = [];
    const log: Array<string> = [];
    const why = () => `seed ${seed}\n${log.join("\n")}`;
    // Refusals of tries that took a turn since anything that may give more.
    let spent = 0;
    const lastOpened = new Map<Name, number>();
    const fresh = () => (spent = 0);

    const add = () => {
      const opens = new Set<Name>();
      if (chance(0.35)) opens.add("a");
      if (chance(0.35)) opens.add("b");
      const task = `t${log.length}`;
      clock += 1_000_000;
      items.push({
        task,
        page: pages && chance(0.2),
        opens,
        since: clock,
        said: new Map(),
      });
      log.push(`${task} refused signed out${items.at(-1)!.page ? ", a page" : ""}`);
    };
    const offer = (x: Item) =>
      Effect.gen(function* () {
        if (signedIn === undefined || requests.has(x)) return undefined;
        const as = signedIn;
        const turn = yield* tries.turn(place, accounts[as], {
          task: x.task,
          item: "item",
          step: x.task,
          since: x.since,
          page: x.page,
          ...(x.page ? {} : { pressed: x.pressed }),
        });
        log.push(`${x.task} asks as ${as}: ${turn._tag}`);
        if (turn._tag === "wait") x.waits = { key: turn.key };
        else x.waits = turn._tag === "no" && !turn.told ? { key: tries.keyOf(place) } : {};
        if (turn._tag !== "go") return turn;
        const said = x.said.get(as);
        if (said?.opened === false && !x.page)
          expect(x.pressed ?? 0, `refused before, no press\n${why()}`).toBeGreaterThan(said.at);
        const holds = tries.tries(x.task);
        requests.set(x, { as, turn: holds });
        const holding = [...requests].filter(([, r]) => r.turn);
        expect(holding.length, `two at once\n${why()}`).toBeLessThanOrEqual(1);
        return turn;
      });
    const answer = (x: Item, nothing = false) =>
      Effect.gen(function* () {
        const r = requests.get(x)!;
        requests.delete(x);
        const its = { task: x.task, item: "item", step: x.task };
        if (nothing) {
          log.push(`${x.task} ends with no answer`);
          return yield* tries.left((s) => s === x.task);
        }
        const opened = x.opens.has(r.as);
        log.push(`${x.task} ${opened ? "opened" : "refused"} as ${r.as}`);
        if (opened) {
          yield* tries.opened(place, accounts[r.as], its);
          lastOpened.set(r.as, clock);
          fresh();
        } else {
          yield* tries.refused(
            place,
            accounts[r.as],
            { ...its, ...(x.page ? { page: [] } : {}) },
            Effect.void,
          );
          if (r.turn) spent += 1;
          expect(spent, `too many refused\n${why()}`).toBeLessThanOrEqual(IN_A_ROW);
        }
        x.said.set(r.as, { opened, at: clock });
      });
    const press = (xs: ReadonlyArray<Item>) => {
      clock += 1_000_000;
      for (const x of xs) {
        x.pressed = clock;
        delete x.waits;
      }
      fresh();
      log.push(`Try now on ${xs.map((x) => x.task).join(" ")}`);
    };
    // Offers whatever is awake until nothing is, each request answered; then
    // no file that sleeps is one that might go.  A page waits out its site's
    // block, which ends by itself.
    const settle = Effect.gen(function* () {
      for (const x of requests.keys()) yield* answer(x);
      for (let rounds = 0; items.some((x) => x.waits === undefined); rounds++) {
        expect(rounds, `asked without end\n${why()}`).toBeLessThan(50);
        for (const x of items)
          if (x.waits === undefined && (yield* offer(x))?._tag === "go") yield* answer(x);
      }
      for (const x of items) {
        if (x.page || x.said.get(signedIn!)?.opened === true) continue;
        log.push("nothing is awake");
        expect((yield* offer(x))?._tag, `nothing woke ${x.task}\n${why()}`).toBe("no");
      }
    });

    for (let i = 0; i < 4; i++) add();
    for (let i = 0; i < 50; i++) {
      const free = items.filter((x) => !requests.has(x));
      const n = next();
      if (n < 0.45 && free.length > 0) yield* offer(pick(free));
      else if (n < 0.7 && requests.size > 0) yield* answer(pick([...requests.keys()]), chance(0.2));
      else if (n < 0.78) add();
      else if (n < 0.82 && items.length > 0) press(chance(0.5) ? items : [pick(items)]);
      else if (n < 0.86) {
        log.push("a page read signed out");
        yield* tries.readSignedOut(place, tries.asked());
        spent = Math.max(0, spent - 1); // one more may try
      } else if (n < 0.9 && free.length > 1) {
        const x = pick(free);
        log.push(`${x.task} removed`);
        items = items.filter((y) => y !== x);
        yield* tries.left((s) => s === x.task);
        yield* tries.removed(x.task);
        fresh();
      } else if (n < 0.95) {
        // What runs is cut short with the core.
        log.push("a restart");
        requests.clear();
        tries = yield* make;
        wakeAll();
      } else {
        signedIn = pick(["a", "a", "b", undefined]);
        log.push(`signed in as ${signedIn}`);
        wakeAll();
        fresh();
      }
    }

    // Left alone, a file waits only where files enough were refused in a row.
    signedIn ??= "a";
    wakeAll();
    const as = signedIn;
    fresh();
    yield* settle;
    const unanswered = () => items.filter((x) => !x.page && !x.said.has(as));
    if (unanswered().length === 0 || pages) return;
    const refusedSince = items.filter((x) => {
      const said = x.said.get(as);
      return said?.opened === false && said.at > (lastOpened.get(as) ?? 0);
    });
    expect(refusedSince.length, `it waits for nothing\n${why()}`).toBeGreaterThanOrEqual(IN_A_ROW);
    // Whatever was refused before, a press on all gets further.
    const before = unanswered().length;
    press(items);
    yield* settle;
    expect(unanswered().length, `a press got no further\n${why()}`).toBeLessThan(before);
  });

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["links to files", false] as const, ["links to files and pages", true] as const])(
  "whatever order %s are refused, tried, pressed, removed and restarted in, one at a time tries the account, no more than three in a row are refused with it, no file asks it again without a press, each press reaches one it hasn't answered, and no file that might go is left asleep",
  ([, pages]) =>
    Effect.gen(function* () {
      // One database for every walk, each on empty tables: building it is most of a walk's work.
      const sql = yield* SqliteClient.make({ filename: ":memory:" });
      for (const s of migrations.flat()) yield* sql.unsafe(s);
      for (let seed = 1; seed <= 150; seed++) yield* walk(sql, seed, pages);
    }).pipe(Effect.provide(Reactivity.layer)),
);
