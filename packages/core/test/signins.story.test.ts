// Whose account a download goes out with, played through made-up stories: the
// core's own sign-ins (core, signins.ts and spending.ts) and gate
// (extensionMay.ts), and browsers with the extension's own sign-ins
// (background/signins.ts) in each: two, and in some stories a copy of one's
// profile.  Each browser adds and retries by the extension's own desk, over its own
// channel (desk.ts, channel.ts).  Every step starts two events, one before the other
// is over, so each kind meets each other.  Made up are the browsers, which answer
// late and may fail to save, the host's end of the line, which breaks on cue and
// whose answers take time, and the downloads, each of which asks the core whether it
// may go, goes, and may be retried.
//
// What it holds, after every step:
// - No download goes out with an account nobody chose for it: one the person
//   said yes to as it was shown, or, for a page of the site's own, that of the
//   very container it is in, where the person pressed for that last, and
//   otherwise what Arroxy itself is signed in with.
// - A download begun in a browser over a minute after that last sent its cookies goes
//   out as the account signed in there now, or waits, or asks where the browser is
//   there and gives no answer, but where the browser can't read its own name.
// - No browser whose last word was Stop sends a cookie, and none of a private tab goes.
// - Once all is quiet, Arroxy has nothing from a browser whose last word was Stop,
//   each browser lists what Arroxy has from it, and what the person pressed for
//   last is still there, unless its profile was copied, its disk failed or a clock
//   that was set back put two lives of it in doubt.
// - No pick of an agent's takes a site from where the person chose it, and a Stop that
//   waited gives it back to its own setting, though the browser's name was another's too.
// - Of two browsers with one name neither goes out as the other, once the
//   one that spoke first has spoken again after the other.
//
//   ARROXY_SEEDS=1000-1999   plays these seeds in place of the fixed ones

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect, Exit, Scope } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deletingParts } from "../src/deletes.ts";
import * as extensionMay from "../src/extensionMay.ts";
import { makeFiles } from "../src/files.ts";
import { makeHub } from "../src/hub.ts";
import type { Hold } from "../src/model.ts";
import { keyOf, makeSignIns as makeCoreSignIns, type Mode } from "../src/signins.ts";
import { askedKey, makeSpending } from "../src/spending.ts";
import { openFresh } from "./fresh.ts";
import { rules } from "./rules.ts";
import { seedsIn } from "./simulation/seeds.ts";
import type { FromHost, ToHost } from "@arroxy/contract/browserHost";
import { makeDesk } from "../../extension/src/background/desk.ts";
import { openSession } from "../../extension/src/background/session.ts";
import { makePermits } from "../../extension/src/background/permits.ts";
import { makePlaces } from "../../extension/src/background/places.ts";
import { makeAlarms } from "../../extension/src/background/alarms.ts";
import { makeSignIns } from "../../extension/src/background/signins.ts";
import type { Browser, Permissions, Port } from "../../extension/src/browser.ts";
import { openChannel } from "../../extension/src/channel.ts";

// What the extension's types name of a page's, which the core's lack.
declare global {
  interface ImageData {}
  interface Element {}
  interface ShadowRoot {}
}

const SITES = {
  youtube: { domain: "youtube.com", session: "SID", page: "https://www.youtube.com/watch?v=a" },
  instagram: {
    domain: "instagram.com",
    session: "sessionid",
    page: "https://www.instagram.com/p/a/",
  },
};
type Site = keyof typeof SITES;
const ALL = Object.keys(SITES) as ReadonlyArray<Site>;
const ELSEWHERE = "https://blog.example/post";
/** The tabs of each browser: the container each is in. */
const TABS = ["", "ordinary", "work", "private"] as const;
type Store = "ordinary" | "work";
const MINUTE = 60_000;
/** How long a moment is: no browser sends as many calls in it as it has milliseconds. */
const TICK = 10;
const HOUR = 60 * MINUTE;
type Obj = { readonly [k: string]: unknown };

// Those that broke as one rule or another of the modules above was taken out, and a few more.
const seeds = seedsIn(process.env["ARROXY_SEEDS"] ?? "1-8,24,25,30,56,57,68,87,129,150,585,1327");
const STEPS = 18;

let dir = "";
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "hrtime"],
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-story-"));
  vi.stubGlobal("__HOST_NAME__", "com.arroxy.browser");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});
const moment = () => new Promise((done) => setImmediate(done));
/** Lets all that is under way go on until it waits for a time. */
const settled = async () => {
  for (let n = 0; n < 40; n++) {
    await vi.advanceTimersByTimeAsync(TICK);
    await moment();
  }
};

/** What `does` came to, as time goes on meanwhile. */
const played = async <T>(does: Promise<T>): Promise<T> => {
  let over = false;
  const done = does.finally(() => (over = true));
  done.catch(() => {});
  for (let n = 0; !over; n++) {
    if (n > 50) throw new Error("something never ends");
    await settled();
  }
  return done;
};

const signInCookie = (site: Site, account: string) => ({
  name: SITES[site].session,
  value: account,
  domain: `.${SITES[site].domain}`,
  path: "/",
});

/** An account of a browser's, by its container and site: none while nobody is signed in there. */
type AccountOf = (site: Site, store: string) => string | undefined;
const nowMs = () => Number(process.hrtime.bigint() / 1_000_000n);

/** One download the extension added, which asks the core each time it may go out. */
interface Download {
  readonly site: Site;
  readonly page: string;
  readonly privately: boolean;
  /** The browser it was added in, and its container there. */
  readonly of: string;
  readonly store: Store | undefined;
  readonly yes: Array<string>;
  /** What the person was shown, and whose account that was. */
  shown?: { readonly params: Obj; readonly account: string };
  /** The accounts they said yes to. */
  readonly agreed: Set<string>;
  /** It goes, or waits with what held it last; or it came to an end, and may be retried. */
  is: "goes" | "ended";
  hold?: Hold;
  revision: number;
  /** When its browser began it last, and whose account was signed in there since. */
  begun?: { readonly at: number; readonly accounts: Set<string> } | undefined;
}
/** What a download went out as. */
interface Out {
  readonly source: string;
  readonly account: string;
}

/** The core, which may be closed and started again on its data folder. */
const makeCore = async (slow: () => number = () => 0) => {
  const downloads = new Map<string, Download>();
  /** The sign-ins of every site, as one setting has them. */
  let everySite: "auto" | "off" = "auto";
  const watches = new Set<() => void>();
  const tells = () => {
    for (const tell of watches) queueMicrotask(tell);
  };
  /** The downloads that wait, each with what wakes it. */
  const waiting = new Map<string, { readonly keys: ReadonlyArray<string>; wake: () => void }>();
  const wakes = (key: string) => {
    for (const w of waiting.values()) if (w.keys.includes(key)) w.wake();
    tells();
  };
  const browsers = new Map<string, AccountOf>();
  /** When this core started, and the sites each browser listened for since. */
  let since = { at: -Infinity, heard: new Set<string>() };
  /** When each site's cookies last came. */
  const pushedAt = new Map<string, number>();
  const wrong: Array<string> = [];
  /** What each download went out as last. */
  const went = new Map<string, string>();
  const start = async () => {
    const life = Scope.makeUnsafe();
    const run = <A>(e: Effect.Effect<A, unknown, Scope.Scope>): Promise<A> =>
      Effect.runPromise(Scope.provide(life)(e) as Effect.Effect<A>);
    const db = await run(openFresh(dir));
    if (db._tag !== "open") throw new Error("no database");
    const { sql } = db;
    // Its downloads are the harness's own, so what they ask about names no task here.
    await run(sql.unsafe("PRAGMA foreign_keys = OFF"));
    const hub = await run(makeHub);
    const signIns = await run(
      makeCoreSignIns({
        erasing: (deletion) => deletion,
        sql,
        // Who listens hears of every change.
        hub: { ...hub, publish: (c) => Effect.tap(hub.publish(c), () => Effect.sync(tells)) },
        settings: {
          mode: Effect.sync(() => everySite),
          use: Effect.succeed("needed"),
          cookiesFile: Effect.succeed(undefined),
          browser: Effect.succeed(undefined),
          browserRevision: Effect.succeed(0),
        },
        hostsOf: rules.hostsOf,
        keyOf: rules.keyOf,
        pageOf: rules.signInPageOf,
        otherAccountOf: rules.otherAccountOf,
        sessionOf: rules.sessionCookiesOf,
        takesSignIn: rules.takesSignIn,
        files: makeFiles(),
        sites: rules.signInSites,
        profiled: Effect.succeed([]),
        onKey: (key) => Effect.sync(() => wakes(key)),
        onMode: () => Effect.void,
        readBrowser: () => Effect.die("no story reads a browser"),
        browsers: Effect.succeed([]),
      }),
    );
    const addOf = (id: string) =>
      Effect.map(
        sql<{ place: string | null; yes: string | null }>`
          SELECT place, account_yes AS yes FROM tasks_adds WHERE key = ${id}`,
        ([r]) => ({
          place: r?.place ?? undefined,
          said: JSON.parse(r?.yes ?? "[]") as ReadonlyArray<string>,
        }),
      ).pipe(Effect.orDie);
    const spending = makeSpending({
      cameFrom: (id) =>
        Effect.map(addOf(id), ({ place, said }) => {
          const d = downloads.get(id)!;
          return {
            add: id,
            client: "extension",
            page: d.page,
            ...(place === undefined ? {} : { place }),
            ...(d.privately ? { privately: true as const } : {}),
            yes: [...d.yes, ...said],
          };
        }),
      keyOf: rules.keyOf,
      ruled: rules.ruled,
      freshen: signIns.freshen,
      sql,
    });
    await run(signIns.reachable);
    return { life, run, signIns, spending, sql };
  };
  const noted = (at: ReadonlyArray<string | number>, code: string) => ({ path: at, code });
  let now: Awaited<ReturnType<typeof start>> | undefined = await start();
  interface Line {
    readonly say: (m: FromHost) => void;
    readonly breaks: () => void;
    /** Its watches are over, as the core went. */
    readonly ends: () => void;
  }
  const lines = new Set<Line>();
  const standing = () => ({ is: now ? ("ready" as const) : ("closed" as const) });
  /** Calls on a line that broke, which may come yet, but to this very core. */
  const late: Array<() => Promise<unknown>> = [];
  let breaks: "before" | "after" | undefined;
  /** Who spoke to this core under one name, and when; a browser that was closed since is another. */
  let spoke: Array<{
    readonly name: string;
    readonly of: string;
    readonly at: bigint;
    readonly order: number;
  }> = [];
  /** Browsers of whose lives two spoke, and one at a time that hadn't come, as after the clock was set back. */
  const doubted = new Set<string>();

  /** What becomes of a call the browser `of` sent at the time `at`, by a clock that never jumps. */
  /** Hears who speaks, as the front does; answers whether what it names as its place is no one's. */
  const heard = async (method: string, payload: Obj, of: string, at: bigint): Promise<boolean> => {
    const core = now!;
    const speaks = extensionMay.speaksOf(method, payload);
    if (speaks !== undefined) {
      for (const p of speaks.places) {
        const name = p.split(".")[0]!;
        spoke.push({ name, of, at, order: speaks.order });
        const same = spoke.filter((x) => x.name === name);
        const isAhead = same.some((x) => x.order > Date.now() + 10_000);
        if (isAhead && new Set(same.map((x) => x.of)).size > 1)
          for (const x of same) doubted.add(x.of.split(" ")[0]!);
      }
      return core.run(core.signIns.meets(speaks));
    }
    return false;
  };
  type Took = { readonly ok: unknown } | { readonly refused: Obj };
  const STALE: Took = { refused: { _tag: "stale" } };
  const take = async (method: string, payload: Obj, of: string, at: bigint): Promise<Took> => {
    const core = now!;
    const asked = payload["of"] as Obj | undefined;
    const where = asked?.["where"] as { ids?: ReadonlyArray<string> } | undefined;
    const isNobodys = await heard(method, payload, of, at);
    if (method === "add") {
      const { inputs, facts } = payload as {
        inputs: ReadonlyArray<{ url: string }>;
        facts: { place?: string };
      };
      // Each link names its download here, so an add sent once more is the same.
      const id = new URL(inputs[0]!.url).searchParams.get("v")!;
      const rows = await core.run(
        core.sql`INSERT INTO tasks_adds (key, inputs, profile, client, added, place)
          VALUES (${id}, '[]', '', 'extension', 0, ${isNobodys ? null : (facts.place ?? null)})
          ON CONFLICT (key) DO NOTHING RETURNING key`.pipe(Effect.orDie),
      );
      if (rows.length) await begins(id, extensionMay.speaksOf(method, payload)?.places);
      return { ok: { tasks: [{ ref: { _tag: "task", id }, input: 0 }], skipped: [] } };
    }
    if (method === "edit") {
      const pushed = extensionMay.pushes(payload);
      if (pushed === undefined) {
        const [item] = payload["batch"] as [
          { ref: { id: string }; revision: string; patch: { press: { code: string } } },
        ];
        const { id } = item.ref;
        const record = recordOf(id, downloads.get(id)!);
        const got = extensionMay.pressed(record, item.patch.press as never);
        if (got === undefined || "not" in got || record["revision"] !== item.revision) return STALE;
        await begins(id, extensionMay.speaksOf(method, payload)?.places);
        return { ok: { results: [{ outcome: "changed", skipped: [] }] } };
      }
      if ("not" in pushed) throw new Error("no push of the extension's");
      const r = await core.run(core.signIns.pushFrom(pushed.site, pushed.push, noted));
      if (r.outcome === "changed") pushedAt.set(pushed.site, nowMs());
      tells();
      return { ok: { results: [r] } };
    }
    const shown = (id: string) =>
      extensionMay.answered("get", recordOf(id, downloads.get(id)!)) as Obj;
    if (asked?.["_tag"] === "task") {
      const ids = where?.ids ?? [...downloads].flatMap(([id, d]) => (d.is === "goes" ? [id] : []));
      return { ok: { records: where?.ids ? ids.map(shown) : [], total: ids.length } };
    }
    const ref = payload["ref"] as { _tag: string; id: string; site: string } | undefined;
    if (ref?._tag === "task") return { ok: shown(ref.id) };
    const by = extensionMay.signInsOf(payload);
    const record = async (site: string) => ({
      _tag: "signin",
      ref: { _tag: "signin", site },
      ...(await core.run(core.signIns.forExtension(site, by))),
    });
    if (ref !== undefined) return { ok: await record(ref.site) };
    return { ok: { records: await Promise.all(by.ids.map(record)) } };
  };
  /** The host's end of a line that the background of the browser `of` opens. */
  const connect = (of: string, isGone: () => boolean): Port => {
    const hears: Array<(m: unknown, p: Port) => void> = [];
    const over: Array<(p: Port) => void> = [];
    const watching = new Map<number, () => void>();
    let isOpen = true;
    const say = (m: FromHost) => {
      if (isOpen && !isGone()) for (const f of hears) f(structuredClone(m), port);
    };
    const ends = () => {
      for (const [id, stop] of watching) {
        stop();
        say({ id, end: true });
      }
      watching.clear();
    };
    const line: Line = {
      say,
      ends,
      breaks: () => {
        ends();
        isOpen = false;
        lines.delete(line);
        if (!isGone()) for (const f of over) f(port);
      },
    };
    const watch = async (id: number, payload: Obj, sent: bigint) => {
      const core = now;
      if (!core) return say({ id, failed: "not_ready" });
      const by = extensionMay.signInsOf(payload);
      const life = Scope.makeUnsafe();
      let isOver = false;
      const tell = () =>
        void (async () => {
          if (isOver || now !== core) return;
          const a = await read();
          if (!isOver && "ok" in a)
            for (const record of (a.ok as { records: ReadonlyArray<Obj> }).records)
              say({ id, event: { _tag: "record", record } });
        })();
      watching.set(id, () => {
        isOver = true;
        watches.delete(tell);
        void Effect.runPromise(Scope.close(life, Exit.void));
      });
      // It is heard as it comes, and only then told anything.
      const read = () => take("find", payload, of, sent);
      if (by.places.length) {
        await heard("find", payload, of, sent);
        await Effect.runPromise(Scope.provide(life)(core.signIns.listening(by)));
        for (const site of by.ids) since.heard.add(`${of.split(" ")[0]!} ${site}`);
      }
      if (isOver) return;
      watches.add(tell);
      tell();
      await moment();
      say({ id, event: { _tag: "live" } });
    };
    const hear = async (m: ToHost) => {
      const sent = process.hrtime.bigint();
      // It takes a while, so another event may come before it.
      await moment();
      if ("hello" in m)
        return say({ hello: { contracts: [1, 1], app: "1.4.2", state: standing() } });
      if ("cancel" in m) {
        watching.get(m.id)?.();
        return void watching.delete(m.id);
      }
      if ("watch" in m) return watch(m.id, m.payload as Obj, sent);
      if ("start" in m) {
        say({ id: m.id, ok: {} });
        return opens();
      }
      if (!("call" in m)) return;
      const how = breaks;
      breaks = undefined;
      const took = () => take(m.call, m.payload as Obj, of, sent);
      if (how !== undefined) {
        if (how === "after" && now) await took();
        else late.push(took);
        return line.breaks();
      }
      if (!now) return say({ id: m.id, failed: "not_ready" });
      const a = await took();
      const ms = slow();
      if (ms > 0) await new Promise((done) => setTimeout(done, ms));
      say({ id: m.id, ...a } as FromHost);
    };
    lines.add(line);
    const port: Port = {
      name: "host",
      onMessage: { addListener: (f) => void hears.push(f), removeListener: () => {} },
      onDisconnect: { addListener: (f) => void over.push(f), removeListener: () => {} },
      postMessage: (m) => {
        // A background that is gone asks nothing more, though what it sent still comes.
        if (isOpen && !isGone()) void hear(m as ToHost).catch((e: Error) => wrong.push(e.message));
      },
      disconnect: () => {
        ends();
        isOpen = false;
        lines.delete(line);
      },
    };
    return port;
  };
  const opens = async (): Promise<void> => {
    if (now) return;
    const next = await start();
    if (now) return void Effect.runPromise(Scope.close(next.life, Exit.void));
    now = next;
    since = { at: nowMs(), heard: new Set() };
    for (const line of lines) line.say({ state: standing() });
    tells();
    // What was on its way goes on, whichever browser is there.
    for (const [id, d] of downloads) if (d.is === "goes" && d.revision > 0) void goes(id, d);
  };

  /** How the download stands as its next try begins. */
  const stands = async (id: string) => {
    const core = now!;
    const { site } = downloads.get(id)!;
    return core.run(
      Effect.gen(function* () {
        const st = yield* core.signIns.credential(site);
        return { st, hold: yield* core.spending.holds(id, site, st, 0) };
      }),
    );
  };
  /** Begun anew by its browser, just now; `places`: where it says it is, nowhere while it can't read its own name. */
  const begins = async (id: string, places: ReadonlyArray<string> = []) => {
    await now!.run(now!.signIns.begins(places));
    const d = downloads.get(id)!;
    d.begun = places.length ? { at: nowMs(), accounts: new Set() } : undefined;
    d.is = "goes";
    void goes(id, d).catch((e: Error) => wrong.push(e.message));
  };
  /** Goes out as soon as the core lets it, and comes to an end there. */
  const goes = async (id: string, d: Download): Promise<void> => {
    const mine = (d.revision += 1);
    const isOver = () => d.revision !== mine || now !== core;
    const core = now!;
    tells();
    while (!isOver()) {
      const account = d.store && browsers.get(d.of)?.(d.site, d.store);
      if (account !== undefined) d.begun?.accounts.add(account);
      const { st, hold } = await stands(id);
      if (isOver()) return;
      if (st._tag === "signed_in" && hold === undefined) {
        const { source, cookies } = st.credential;
        const { begun } = d;
        const last = pushedAt.get(d.site) ?? -Infinity;
        const as = cookies[0]!.value;
        // Once its browser had the time to be there again after a start, and wasn't, what came last is all there is.
        const isAlone =
          begun !== undefined &&
          begun.at < since.at &&
          nowMs() - since.at >= 10_000 &&
          !since.heard.has(`${d.of} ${d.site}`);
        if (begun && !isAlone && source === "extension" && last < begun.at - MINUTE) {
          const isIts = begun.accounts.has(as) || d.agreed.has(`${source} ${as}`);
          if (!isIts)
            wrong.push(
              `${id} went out as ${as}, and ${[...begun.accounts].join(" ") || "no one"} is signed in there`,
            );
        }
        await core.run(core.spending.goesOut(id, d.site, st.credential));
        if (isOver()) return;
        went.set(id, `${source} ${as}`);
        delete d.hold;
        d.is = "ended";
        d.revision += 1;
        return tells();
      }
      if (hold === undefined) delete d.hold;
      else d.hold = hold;
      const ms =
        hold?.until === undefined ? undefined : Math.ceil(hold.until / 1000) + 1 - Date.now();
      await new Promise<void>((done) => {
        const by = setTimeout(done, ms ?? 2 ** 31 - 1);
        const wake = () => {
          clearTimeout(by);
          done();
        };
        waiting.set(id, { keys: hold?.keys ?? [keyOf(d.site)], wake });
      });
    }
  };
  return {
    downloads,
    connect,
    wrong,
    browsers,
    /** From now on the browser has another account there. */
    changes: (name: string, site: Site, store: string) => {
      for (const d of downloads.values())
        if (d.of === name && d.site === site && d.store === store && d.is === "goes") {
          const account = browsers.get(name)!(site, store);
          if (account !== undefined) d.begun?.accounts.add(account);
        }
    },
    /** The person cancels all that waits. */
    cancels: () => {
      for (const [id, d] of downloads) {
        if (d.is !== "goes") continue;
        delete d.hold;
        d.is = "ended";
        d.revision += 1;
        waiting.get(id)?.wake();
      }
      tells();
    },
    went,
    isLate: () => late.length > 0,
    breaks: (how: typeof breaks) => void (breaks = how),
    /** Whether, of two browsers that go by `name`, one spoke before and after the other. */
    hasMet: (name: string): boolean => {
      const all = spoke.filter((x) => x.name === name);
      const between = (x: (typeof all)[number], y: (typeof all)[number]) =>
        all.some((z) => z.of !== x.of && x.at < z.at && z.at < y.at);
      return all.some((x) => all.some((y) => x.of === y.of && between(x, y)));
    },
    isOpen: () => now !== undefined,
    doubted,
    /** One try of a download: what it goes out as, or none where it waits. */
    tries: async (id: string): Promise<Out | undefined> => {
      const d = downloads.get(id)!;
      if (!now) return undefined;
      const { st, hold } = await stands(id);
      if (st._tag !== "signed_in") return undefined;
      const { source, cookies } = st.credential;
      const own = SITES[d.site];
      if (cookies.some((c) => c.name !== own.session || c.domain !== `.${own.domain}`))
        throw new Error(`${id} went out with another site's cookies`);
      const account = cookies[0]!.value;
      if (hold?.code === "sign_in") {
        d.shown = { params: hold.params as Obj, account: `${source} ${account}` };
        return undefined;
      }
      // It waits for fresh cookies, and is tried again after.
      return hold === undefined ? { source, account } : undefined;
    },
    /** The person's yes to what a download showed them last, which may be old by now. */
    answer: async (id: string): Promise<void> => {
      const d = downloads.get(id)!;
      const { shown } = d;
      if (!now || shown === undefined) return;
      const { hold } = await stands(id);
      if (hold?.code !== "sign_in") return;
      const { site, source, account } = shown.params;
      const press = { code: "try_with_account", params: { site, source, account } } as const;
      const got = extensionMay.pressed(recordOf(id, { ...d, is: "goes", hold }), press as never);
      if (got === undefined || "not" in got) return;
      const [item] = got.payload["batch"] as [{ patch: { accounts: ReadonlyArray<string> } }];
      d.yes.push(...item.patch.accounts);
      d.agreed.add(shown.account);
      wakes(askedKey(id, d.site));
    },
    explore: async (site: Site, account: string | undefined): Promise<void> => {
      const cookies = account === undefined ? [] : [signInCookie(site, account)];
      const push = { source: "explore", cookies } as const;
      await now?.run(now.signIns.write(site, { push }, undefined, false, noted, true));
      tells();
    },
    remove: async (site: Site): Promise<void> => {
      await now?.run(now.signIns.remove(site, false));
      tells();
    },
    /** An agent's pick, which the front refuses where it deletes. */
    agentPicks: async (site: Site, mode: Mode | null): Promise<void> => {
      if (!now) return;
      const item = { ref: { _tag: "signin", site }, patch: { mode } };
      const isLet = await now.run(now.signIns.letsGo(site, mode));
      const payload = { batch: [item] };
      const deletes = deletingParts(
        { method: "edit", payload },
        { lettingGo: new Set(isLet ? [0] : []) },
      );
      if (deletes.length || !now) return;
      await now.run(now.signIns.write(site, item.patch, undefined, false, noted, false));
      tells();
    },
    turnsAll: async (how: typeof everySite): Promise<void> => {
      everySite = how;
      await now?.run(now.signIns.settingsChanged);
      tells();
    },
    pick: async (site: Site, mode: Mode): Promise<void> => {
      await now?.run(now.signIns.write(site, { mode }, undefined, false, noted, true));
      tells();
    },
    takesLate: async (): Promise<void> => {
      if (now) for (const does of late.splice(0)) await does();
    },
    close: async (): Promise<void> => {
      const was = now;
      now = undefined;
      late.length = 0;
      spoke = [];
      // The hold goes with the core, and what it asked stays in the database.
      for (const d of downloads.values()) delete d.hold;
      for (const w of waiting.values()) w.wake();
      waiting.clear();
      for (const line of lines) {
        line.say({ state: standing() });
        line.ends();
      }
      // What was under way ends with it.
      await settled();
      if (was) await Effect.runPromise(Scope.close(was.life, Exit.void));
    },
    open: opens,
    /** The place Arroxy has the site's sign-in from. */
    heldFrom: async (site: Site): Promise<string | undefined> => {
      const rows = await now!.run(
        now!.sql<{ place: string }>`SELECT place FROM signins_extension WHERE site = ${site}`,
      );
      return rows[0]?.place;
    },
  };
};
type Core = Awaited<ReturnType<typeof makeCore>>;
/** A download's record as the core words it, as far as the gate and the extension read it. */
const recordOf = (id: string, { is, hold, revision, privately }: Download): Obj => {
  const offers = (code: string, patch: Obj) => ({
    code,
    call: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch }] },
  });
  return {
    _tag: "task",
    ref: { _tag: "task", id },
    revision: String(revision),
    added: { client: "extension" },
    ...(privately ? { privately } : {}),
    input: { _tag: "link", url: `https://example.org/${id}` },
    steps: [],
    notices: [],
    state:
      is === "ended"
        ? { _tag: "failed", failure: { code: "gone", params: {} } }
        : { _tag: "active", ...(hold === undefined ? {} : { wait: { _tag: "held", hold } }) },
    actions: [
      ...(is === "ended" ? [offers("retry", { retry: true })] : []),
      ...(hold?.code === "sign_in" ? [offers("try_with_account", { tryAt: "now" })] : []),
    ],
  };
};

/** What a profile holds on the disk, which a copy of it has too. */
interface Profile {
  readonly disk: { [k: string]: unknown };
  readonly allowed: Set<string>;
  /** The person's last word there for each site. */
  readonly word: Map<Site, "on" | "stop" | "taken back">;
}
/**
 * A browser with accounts of its own, one in each container at each site, each
 * named for where it is, whose background may start again.  `waits`: how many
 * moments its next answer takes.
 */
const openBrowser = (
  core: Core,
  name: string,
  waits: () => number = () => 1,
  { disk, allowed, word }: Profile = { disk: {}, allowed: new Set(), word: new Map() },
) => {
  /** What the browser says, as it was when it was asked. */
  const later = async <T>(answer: T): Promise<T> => {
    for (let n = waits(); n > 0; n--) await moment();
    return answer;
  };
  let isFull = false;
  let isUnreadable = false;
  /** It is there, and never answers whether its cookies may be read, so it sends none. */
  let isSilent = false;
  let memory: { [k: string]: unknown } = {};
  const area = (
    kept: { [k: string]: unknown },
    isGone: () => boolean,
    fails: (how: "get" | "set") => boolean,
  ) => ({
    get: async () => {
      const its = structuredClone(kept);
      const no = fails("get");
      await later(undefined);
      if (no) throw new Error("the disk can't be read");
      return its;
    },
    set: async (x: Obj) => {
      if (isGone()) return new Promise<void>(() => {});
      if (fails("set")) return Promise.reject(new Error("the disk is full"));
      Object.assign(kept, structuredClone(x));
      return later(undefined);
    },
    remove: async () => {},
  });
  /** Which account is signed in, by site and container: none of 0. */
  const signedIn = new Map<string, number>();
  const accountOf = (site: Site, store: string) => {
    const n = signedIn.get(`${site} ${store}`) ?? 1;
    return n === 0 ? undefined : `${name}.${store}.${site}.${n}`;
  };
  const wrong: Array<string> = [];
  let reads = Promise.withResolvers<void>();
  let alarm: ReturnType<typeof setTimeout> | undefined;
  core.browsers.set(name, accountOf);
  /** Whether a window of ours shows the sites. */
  let isShown = false;
  const origin = (site: Site) => `*://*.${SITES[site].domain}/*`;
  const permit = (domains: ReadonlyArray<string>) => {
    for (const x of domains) allowed.add(`*://*.${x}/*`);
    for (const x of ["cookies", "authenticationInfo"]) allowed.add(x);
  };
  const named = (p: Permissions) => [
    ...(p.origins ?? []),
    ...(p.permissions ?? []),
    ...(p.data_collection ?? []),
  ];
  let fails = { session: false, list: false };
  let lives = 1;
  const begin = () => {
    const of = `${name} ${lives}`;
    let gone = false;
    const isGone = () => gone;
    const channel = openChannel(() => {
      const port = core.connect(of, isGone);
      return {
        ...port,
        postMessage: (m) => {
          const text = JSON.stringify(m);
          const site = ALL.find((s) => text.includes(`"${SITES[s].session}"`));
          // What a permission let it read may be on its way as the person takes that back.
          if (!gone && site !== undefined && (word.get(site) ?? "stop") === "stop")
            wrong.push("a stopped site's cookies were sent");
          if (text.includes(".private.")) wrong.push("a private tab's cookies were sent");
          port.postMessage(m);
        },
      };
    }, "1");
    const rings = new Set<(a: { readonly name: string }) => void>();
    const removed = new Set<() => void>();
    const its = fails;
    isUnreadable = its.list;
    const b = {
      runtime: { getURL: () => "moz-extension://a/" },
      storage: {
        local: area(disk, isGone, (how) => (how === "get" ? its.list : isFull)),
        session: area(memory, isGone, () => its.session),
      },
      tabs: {
        get: (id: number) =>
          later({
            id,
            windowId: 1,
            incognito: TABS[id] === "private",
            cookieStoreId: TABS[id],
          }),
      },
      cookies: {
        getAll: async (of: { readonly domain: string; readonly storeId: string }) => {
          const site = ALL.find((s) => SITES[s].domain === of.domain);
          const account = site && accountOf(site, of.storeId);
          const isLet = site && allowed.has("cookies") && allowed.has(origin(site));
          const found =
            isLet && account !== undefined
              ? [{ ...signInCookie(site, account), hostOnly: false, storeId: of.storeId }]
              : [];
          // Read, and on their way while the person presses on.
          reads.resolve();
          return later(found);
        },
      },
      permissions: {
        contains: async (p: Permissions) => {
          const isAllowed = await later(named(p).every((x) => allowed.has(x)));
          if (isSilent) throw new Error("no answer");
          return isAllowed;
        },
        getAll: () => later({ origins: [...allowed].filter((x) => x.includes("://")) }),
        remove: async (p: Permissions) => {
          // A background that is gone does nothing more.
          if (isGone()) return new Promise<boolean>(() => {});
          for (const x of named(p)) allowed.delete(x);
          return later(true);
        },
        onRemoved: { addListener: (f: () => void) => void removed.add(f) },
        onAdded: { addListener: () => {} },
      },
      alarms: {
        create: async (as: string, { delayInMinutes }: { readonly delayInMinutes: number }) => {
          clearTimeout(alarm);
          alarm = setTimeout(() => {
            for (const ring of rings) ring({ name: as });
          }, delayInMinutes * MINUTE);
        },
        onAlarm: { addListener: (f: (a: { readonly name: string }) => void) => void rings.add(f) },
      },
    } as unknown as Browser;
    const places = makePlaces(b);
    const signIns = makeSignIns(
      b,
      channel,
      makePermits(b.permissions),
      places,
      makeAlarms(b.alarms),
      () => {},
    );
    let soon: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => signIns.follow(isShown, desk.goesOn());
    const changed = () => {
      soon ??= setTimeout(() => {
        soon = undefined;
        if (!gone) refresh();
      }, 50);
    };
    const session = openSession(b.storage.session);
    const desk = makeDesk(channel, session, places, changed, () => signIns.begun());
    void signIns.ready.then(refresh);
    return {
      gone: () => void (gone = true),
      places,
      signIns,
      desk,
      refresh,
      removed: () => {
        for (const f of removed) f();
      },
    };
  };
  let now = begin();
  /** What is done there, or cut short as its background ends. */
  let ends = Promise.withResolvers<undefined>();
  const until = <T>(done: Promise<T>): Promise<T | undefined> => Promise.race([done, ends.promise]);
  return {
    name,
    profile: (): Profile => structuredClone({ disk, allowed, word }),
    wrong,
    word: (site: Site) => word.get(site) ?? "stop",
    /** Once its cookies are next read. */
    reading: () => (reads = Promise.withResolvers()).promise,
    place: (store: string) => now.places.named(store),
    isListed: (site: Site) =>
      now.signIns.list().some((s) => s.site === site && s.state !== "stopping"),
    /** The person opens our window there, which lists the sites. */
    looks: (is: boolean) => {
      isShown = is;
      now.refresh();
    },
    /** The person presses for the site in a tab there; answers whether it came to something, none where they were told nothing. */
    on: async (site: Site, tab = 1): Promise<boolean | undefined> => {
      const { signIns } = now;
      const about = await until(signIns.about(site));
      if (about === undefined || "no" in about) return about && false;
      // The press is the browser's own question answered, and a Stop before it is older.
      word.set(site, "on");
      permit(about.domains);
      const no = await until(signIns.use(about, tab).then((n) => n ?? true));
      return no === undefined ? undefined : no === true;
    },
    /** Answers whether the person was told that it couldn't be kept. */
    stop: async (site: Site): Promise<boolean> => {
      const was = word.get(site);
      word.set(site, "stop");
      const no = await until(now.signIns.off(site));
      // It may be in use there yet, and go on with the browser's next start.
      if (no && was) word.set(site, was);
      return no !== undefined;
    },
    /** The person takes the permission for the site back in the browser, which tells a moment later. */
    takeBack: async (site: Site): Promise<void> => {
      allowed.delete(origin(site));
      await later(undefined);
      // Unless they pressed for it, and allowed it, once more.
      if (!allowed.has(origin(site))) word.set(site, "taken back");
      now.removed();
    },
    again: async (site: Site): Promise<void> => void (await until(now.signIns.again(site))),
    signIn: (site: Site, store: Store, as: number): void => {
      signedIn.set(`${site} ${store}`, as);
      core.changes(name, site, store);
    },
    /** A download pressed for in a tab. */
    add: async (id: string, d: Pick<Download, "site" | "page" | "privately">, tab: number) => {
      const store = TABS[tab] as Store | "private";
      core.downloads.set(id, {
        ...d,
        of: name,
        store: store === "private" ? undefined : store,
        yes: [],
        agreed: new Set(),
        is: "ended",
        revision: 0,
      });
      const link = `https://www.${SITES[d.site].domain}/watch?v=${id}`;
      const from = { page: d.page, whose: d.privately ? tab : undefined, tab };
      await until(now.desk.take([{ link, title: id, kind: "video" }], { from }));
    },
    /** The person has a download that came to an end tried again. */
    retry: async (id: string) => void (await until(now.desk.press(id, "retry"))),
    fills: () => void (isFull = true),
    mutes: (is: boolean) => void (isSilent = is),
    /** Its disk works again; what it couldn't read it reads as it starts anew. */
    mend: async function (this: void, again: () => Promise<void>): Promise<void> {
      isFull = false;
      // A permission taken back while it gave no answers is looked at as it starts.
      const wasLost = isUnreadable || fails.session || isSilent;
      isSilent = false;
      fails = { session: false, list: false };
      if (wasLost) await again();
    },
    /**
     * Its background starts again, as it does whenever nothing goes on; `anew`: as
     * after an update, which leaves it no memory, or as the browser starts,
     * which may have cleared the cookies as it closed.
     */
    restart: async (
      how: { readonly anew?: true; readonly clears?: true; readonly fails?: typeof fails } = {},
    ): Promise<void> => {
      // None ends in the very instant of a press, before it is written down.
      await moment();
      now.gone();
      ends.resolve(undefined);
      ends = Promise.withResolvers();
      if (how.anew) [memory, lives] = [{}, lives + 1];
      if (how.clears)
        for (const site of ALL)
          for (const store of ["ordinary", "work"]) {
            signedIn.set(`${site} ${store}`, 0);
            core.changes(name, site, store);
          }
      fails = how.fails ?? { session: false, list: false };
      const next = (now = begin());
      await next.signIns.ready;
    },
  };
};
type Opened = ReturnType<typeof openBrowser>;

const play = async (seed: number): Promise<void> => {
  // Mulberry32.
  let s = seed;
  const random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(of: ReadonlyArray<T>): T => of[Math.floor(random() * of.length)]!;
  const waits = () => Math.floor(random() * 4);

  const core = await makeCore(() => pick([0, 0, 0, 20, 60, 300]));
  const browsers: Array<Opened> = ["one", "two"].map((name) => openBrowser(core, name, waits));
  /** The browser a copy was made of, the copy, and the name both had. */
  let copied: { readonly of: Opened; readonly by: Opened; readonly name: string } | undefined;
  /**
   * Where the person's last word for each site points: a container there, Arroxy's
   * own, no one's once that container was forgotten, its own setting's again after
   * a Stop there, once Arroxy hears it, or none that can be told.
   */
  interface Spot {
    readonly browser: string;
    readonly store: Store;
  }
  type Its = Spot | "arroxy" | "no one" | "stopped" | "unclear";
  const chosen = new Map<Site, Its>();
  /** Browsers whose disk or memory failed them, and the two of one name: each may have lost a sign-in through no word of the person's. */
  const failed = new Set<Opened>();
  const twins = new Set<Opened>();
  let words = 0;
  const pressing = new Map<Site, number>();
  /** From now on the person's word for `site` is `its`, unless another is still on its way. */
  const chose = (site: Site, its: Its) => {
    words++;
    chosen.set(site, pressing.get(site) || core.isLate() ? "unclear" : its);
  };
  await settled();
  const judge = (id: string, { source, account }: Out) => {
    const d = core.downloads.get(id)!;
    const no = (why: string) => new Error(`${id} went out as ${source} ${account}, ${why}`);
    if (d.agreed.has(`${source} ${account}`)) return;
    if (d.page !== SITES[d.site].page || d.privately) throw no("which nobody chose for it");
    const its = chosen.get(d.site) ?? "arroxy";
    if (source !== "extension") {
      if (typeof its === "object" || its === "no one")
        throw no("though the person chose their browser's");
      return;
    }
    const [browser, store] = account.split(".");
    const unmet = copied && !core.hasMet(copied.name) ? [copied.of.name, copied.by.name] : [];
    if (unmet.includes(d.of) && unmet.includes(browser!) && store === d.store) return;
    if (browser !== d.of || store !== d.store) throw no("which is another container's");
    if (its === "unclear" || its === "stopped") return;
    if (typeof its !== "object" || its.browser !== browser || its.store !== store)
      throw no("which the person no longer chose");
  };
  const tries = async (id: string) => {
    const before = words;
    const out = await core.tries(id);
    // What was said meanwhile may or may not have been heard.
    if (out && before === words) judge(id, out);
  };
  let n = 0;
  const some = () => pick([...core.downloads.keys()]);
  // Most of what meets is done in one browser, at one site.
  let one: Opened;
  let site: Site;
  const here = () => (random() < 0.8 ? one : pick(browsers));
  const there = () => (random() < 0.8 ? site : pick(ALL));
  const store = (): Store => (random() < 0.75 ? "ordinary" : "work");
  const add = async (
    b = here(),
    at = there(),
    privately = random() < 0.15,
    from = random() < 0.6 ? SITES[at].page : ELSEWHERE,
    its = store(),
  ) => {
    const id = `d${(n += 1)}`;
    await b.add(id, { site: at, page: from, privately }, privately ? 3 : TABS.indexOf(its));
    return tries(id);
  };
  one = pick(browsers);
  site = pick(ALL);
  await played(add());
  const restarts = async (b: Opened, how: Parameters<Opened["restart"]>[0] = {}) => {
    // A press cut short by it can't be told from one that came to something.
    for (const s of ALL) if (pressing.get(s)) chose(s, "unclear");
    if (how.fails) failed.add(b);
    await b.restart(how);
  };
  /** What was chosen in `b` no longer is, once Arroxy has heard it. */
  const dropped = (b: Opened, at: Site) => {
    const its = chosen.get(at);
    if (typeof its === "object" && its.browser !== b.name) return;
    chose(at, "unclear");
  };
  const events: { readonly [name: string]: () => Promise<unknown> } = {
    on: async () => {
      const [b, at, tab] = [here(), there(), TABS.indexOf(random() < 0.1 ? "work" : store())];
      pressing.set(at, (pressing.get(at) ?? 0) + 1);
      chose(at, "unclear");
      const mine = words;
      const came = await b.on(at, random() < 0.1 ? 3 : tab);
      pressing.set(at, pressing.get(at)! - 1);
      if (came === true && mine === words)
        chose(at, { browser: b.name, store: TABS[tab] as Store });
      else words++;
    },
    stop: async () => {
      const [b, at] = [here(), there()];
      const its = chosen.get(at);
      const isIts = typeof its === "object" && its.browser === b.name && b.isListed(at);
      if (isIts) chose(at, "stopped");
      else dropped(b, at);
      if (await b.stop(at)) failed.add(b);
    },
    "a permission taken back": async () => {
      const [b, at] = [here(), there()];
      dropped(b, at);
      await b.takeBack(at);
    },
    again: async () => {
      const [b, at] = [here(), there()];
      const its = chosen.get(at);
      // It is the person's later word where they took it from here elsewhere, not heard here yet.
      if (b.isListed(at) && (typeof its !== "object" || its.browser !== b.name))
        chose(at, "unclear");
      pressing.set(at, (pressing.get(at) ?? 0) + 1);
      await b.again(at);
      pressing.set(at, pressing.get(at)! - 1);
      words++;
    },
    "another account in the browser": async () =>
      here().signIn(there(), store(), pick([0, 1, 2, 3])),
    "Explore signs in or out": () => core.explore(there(), pick(["eve", "fay", undefined])),
    "removed in Arroxy": async () => {
      const at = there();
      if (!core.isOpen()) return;
      const before = chosen.get(at);
      chose(at, "unclear");
      const mine = words;
      await core.remove(at);
      if (mine === words && before !== "unclear") chose(at, "arroxy");
    },
    "a source picked": async () => {
      const [at, mode] = [there(), pick(["auto", "explore", "file", "off", "extension"] as const)];
      if (!core.isOpen()) return;
      // What holds the site goes on holding it.
      if (mode === "extension") return core.pick(at, mode);
      const before = chosen.get(at);
      chose(at, "unclear");
      const mine = words;
      await core.pick(at, mode);
      if (mine === words && before !== "unclear") chose(at, "arroxy");
    },
    "an agent picks a source": () =>
      core.agentPicks(there(), pick(["auto", "explore", "file", "off", "extension", null])),
    "all sign-ins are turned off or on": () => core.turnsAll(pick(["off", "auto"])),
    add: () => add(),
    retry: async () => {
      const ended = [...core.downloads].filter(([, d]) => d.is === "ended" && d.revision > 0);
      if (!ended.length) return;
      const [id, d] = pick(ended);
      await browsers.find((b) => b.name === d.of)!.retry(id);
    },
    "a download where the person signed in, after a while": async () => {
      const at = there();
      const its = chosen.get(at);
      if (random() < 0.7) core.cancels();
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      if (typeof its !== "object") return add();
      const b = browsers.find((x) => x.name === its.browser)!;
      b.signIn(at, its.store, pick([0, 1, 2, 3]));
      const [had] = [...core.downloads].filter(
        ([, d]) => d.is === "ended" && d.of === b.name && d.store === its.store && d.site === at,
      );
      if (had && random() < 0.5) return b.retry(had[0]);
      return add(b, at, false, SITES[at].page, its.store);
    },
    "a browser gives no answers, or does again": async () => here().mutes(random() < 0.6),
    "what waits is cancelled": async () => core.cancels(),
    "our window opens or closes": async () => here().looks(random() < 0.5),
    try: () => tries(some()),
    yes: () => core.answer(some()),
    "a line breaks": async () => core.breaks(pick(["before", "after"])),
    "what was late comes": () => core.takesLate(),
    "Arroxy quits": () => core.close(),
    "Arroxy starts": () => core.open(),
    "Arroxy restarts": async () => {
      await core.close();
      await core.open();
    },
    "a background starts again": () => restarts(here()),
    "the extension is updated": () => restarts(here(), { anew: true }),
    "a browser starts again": () => restarts(here(), { anew: true }),
    "a browser that clears its cookies starts again": () =>
      restarts(here(), { anew: true, clears: true }),
    "a disk is full": async () => {
      const b = here();
      failed.add(b);
      b.fills();
    },
    "a background starts that can't read": () =>
      restarts(here(), {
        fails: pick([
          { session: true, list: false },
          { session: false, list: true },
        ]),
      }),
    "the clock jumps": async () => {
      vi.setSystemTime(Date.now() + pick([-HOUR, HOUR]));
    },
    "a profile is copied": async () => {
      if (copied) return;
      const of = here();
      const name = String(await of.place("")).split(".")[0]!;
      const by = openBrowser(core, "copy", waits, of.profile());
      copied = { of, by, name };
      twins.add(of).add(by);
      browsers.push(by);
      for (const at of ALL) chose(at, "unclear");
    },
    "a while goes by": () => vi.advanceTimersByTimeAsync(2 * MINUTE),
  };
  // What a press can meet comes more often than what it can't, and the clock jumps in few.
  const names = [
    ...Object.keys(events).filter((name) => name !== "the clock jumps" || seed % 5 === 0),
    "on",
    "on",
    "on",
    "on",
    "stop",
    "stop",
    "stop",
    "again",
    "add",
    "add",
    "retry",
    "a download where the person signed in, after a while",
    "a download where the person signed in, after a while",
    "a download where the person signed in, after a while",
    "a download where the person signed in, after a while",
    "what waits is cancelled",
    "what waits is cancelled",
    "a while goes by",
    "a while goes by",
    "a while goes by",
    "another account in the browser",
    "a line breaks",
    "what was late comes",
    "a background starts again",
    "Arroxy starts",
    "Arroxy restarts",
    "another account in the browser",
    "a permission taken back",
  ];
  const told: Array<string> = [];
  const does = async (name: string, after: number) => {
    for (let n = 0; n < after; n++) await moment();
    told.push(name);
    await events[name]!();
  };
  const quiet = async () => {
    told.push("quiet");
    core.breaks(undefined);
    await core.open();
    await core.turnsAll("auto");
    await core.takesLate();
    for (const b of browsers) await b.mend(() => restarts(b));
    await settled();
    for (const b of browsers) b.looks(true);
    // Each adds a download, and each once more, so that any two have met.
    for (const b of [...browsers, ...browsers]) await played(add(b, there(), false));
    for (let m = 0; m < 3; m++) {
      await vi.advanceTimersByTimeAsync(MINUTE);
      await settled();
    }
    for (const at of ALL) {
      const from = await core.heldFrom(at);
      const its = chosen.get(at) ?? "arroxy";
      let holder: Spot | undefined;
      for (const b of browsers) {
        const isIts = async (store: Store) => from === (await b.place(store));
        const store = (await isIts("ordinary"))
          ? "ordinary"
          : (await isIts("work"))
            ? "work"
            : undefined;
        if (store) holder = { browser: b.name, store };
        if (store && b.word(at) !== "on")
          throw new Error(`Arroxy has ${at}, which was stopped in ${b.name}`);
        if ((store !== undefined) !== b.isListed(at))
          throw new Error(
            store
              ? `${b.name} doesn't list ${at}, which Arroxy has from it`
              : `${b.name} lists ${at}, which Arroxy hasn't from it`,
          );
      }
      if (from && !holder) throw new Error("Arroxy has one no browser gave");
      if (typeof its === "object") {
        const isLost = holder?.browser !== its.browser || holder.store !== its.store;
        const may =
          core.doubted.has(its.browser) ||
          [...failed, ...twins].some((b) => b.name === its.browser);
        if (isLost && !(from === "" && may))
          throw new Error(`${its.browser} lost ${at}, which the person pressed for there`);
      }
      if (its === "stopped" && from === "" && !failed.size)
        throw new Error("a Stop that waited left the site to no one");
      if (its === "arroxy" && from !== undefined)
        throw new Error("Arroxy has what was removed there");
      chose(at, holder ?? (from === undefined ? "arroxy" : "no one"));
    }
    for (const all of [failed, twins, core.doubted]) all.clear();
    for (const b of browsers) b.looks(false);
    // With nothing on, neither heard of the other.
    const names = copied && [await copied.of.place(""), await copied.by.place("")];
    if (names?.[0] === names?.[1] && copied) twins.add(copied.of).add(copied.by);
  };
  try {
    for (let step = 0; step < STEPS; step++) {
      one = pick(browsers);
      site = pick(ALL);
      const [first, second] = [does(pick(names), 0), does(pick(names), Math.floor(random() * 9))];
      await played(Promise.all([first, second]));
      await settled();
      for (const id of core.downloads.keys()) await tries(id);
      for (const b of [core, ...browsers]) if (b.wrong.length) throw new Error(b.wrong[0]);
      // What a person was shown is theirs to answer.
      if (random() < 0.3) await core.answer(some());
      if (step % 6 === 5) await quiet();
    }
  } catch (e) {
    throw new Error(`${(e as Error).message}, after: ${told.join(", ")}`, { cause: e });
  } finally {
    await core.close();
  }
};

it.each(seeds)(
  "no download goes out with an account nobody chose for it, and nothing stopped stays, in the story of seed %i",
  async (seed) => {
    await expect(play(seed)).resolves.toBeUndefined();
  },
);

it.each(["the first", "the copy"])(
  "of two browsers with one profile's copy, where %s was pressed in, neither goes out as the other once both have spoken",
  async (which) => {
    const core = await makeCore();
    const mine = openBrowser(core, "one");
    await played(mine.on("youtube"));
    await played(mine.stop("youtube"));
    const copy = openBrowser(core, "copy", undefined, mine.profile());
    await settled();
    expect(await copy.place("ordinary")).toBe(await mine.place("ordinary"));
    const { page } = SITES.youtube;
    const add = async (b: typeof mine, id: string) => {
      await played(b.add(id, { site: "youtube", page, privately: false }, 1));
      await settled();
    };
    await add(mine, "a");
    expect(await played((which === "the copy" ? copy : mine).on("youtube"))).toBe(true);
    mine.looks(which === "the first");
    await settled();
    await add(copy, "b");
    // Where the first listens, it is asked at once.
    const isForgotten = (await core.heldFrom("youtube")) === "";
    expect(isForgotten).toBe(which === "the first");
    await add(mine, "c");
    await settled();
    expect(await Promise.all(["a", "b", "c"].map(core.tries))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // It is no one's, and waits for the person rather than go by another source.
    expect(await core.heldFrom("youtube")).toBe("");
    // Each asks anew, under a name of its own.
    expect([await played(mine.on("youtube")), mine.isListed("youtube")]).toEqual([true, true]);
    expect(await played(copy.on("youtube"))).toBe(true);
    await add(mine, "d");
    await add(copy, "e");
    expect([await core.tries("d"), (await core.tries("e"))?.account]).toEqual([
      undefined,
      "copy.ordinary.youtube.1",
    ]);
    expect(await copy.place("ordinary")).not.toBe(await mine.place("ordinary"));
    await core.close();
  },
);

it.each([
  ["added", "there"],
  ["added", "closed"],
  ["tried again", "there"],
  ["tried again", "closed"],
])(
  "a download %s long after the last goes out as whoever is signed in by then, with Arroxy %s meanwhile",
  async (how, arroxy) => {
    const core = await makeCore(() => 20);
    const mine = openBrowser(core, "one");
    const { page } = SITES.youtube;
    const add = (id: string) => mine.add(id, { site: "youtube", page, privately: false }, 1);
    await played(mine.on("youtube"));
    await played(add("a"));
    // The browser asks for nothing any more, and its line is closed.
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    if (arroxy === "closed") await core.close();
    mine.signIn("youtube", "ordinary", 2);
    await played(how === "added" ? add("b") : mine.retry("a"));
    await settled();
    expect([...core.went].at(-1)).toEqual([
      how === "added" ? "b" : "a",
      "extension one.ordinary.youtube.2",
    ]);
    await core.close();
  },
);

it.each([
  ["goes by itself as the account it showed", 1, "extension one.ordinary.youtube.1"],
  ["asks about the other account that is signed in by then", 2, undefined],
])(
  "a download whose browser is there and gives no answer asks first, and once it does %s",
  async (_, by, as) => {
    const core = await makeCore();
    const mine = openBrowser(core, "one");
    const { page } = SITES.youtube;
    const add = (id: string) => mine.add(id, { site: "youtube", page, privately: false }, 1);
    const asked = () => core.downloads.get("a")!.hold?.params as Obj | undefined;
    await played(mine.on("youtube"));
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    mine.mutes(true);
    await played(add("a"));
    await vi.advanceTimersByTimeAsync(11_000);
    await settled();
    expect(asked()).toMatchObject({ why: "ask_first", because: "unheard" });
    const shown = asked()!["account"];
    mine.signIn("youtube", "ordinary", by);
    mine.mutes(false);
    await played(add("b"));
    await settled();
    // What the next download brings is word for the first too.
    expect(core.went.get("b")).toBe(`extension one.ordinary.youtube.${by}`);
    expect(core.went.get("a")).toBe(as);
    expect([shown, undefined].includes(asked()?.["account"])).toBe(as !== undefined);
    expect(asked()?.["because"]).toBe(as === undefined ? "changed" : undefined);
    // Judged again, as on each word of the site, it still waits for the person's.
    expect((await core.tries("a"))?.account).toBe(as?.split(" ")[1]);
    await core.close();
  },
);

it.each(["waits for its browser", "asks the person"])(
  "a download that %s as Arroxy quits never goes out after its next start with the cookies from before, while its browser is there",
  async (how) => {
    const core = await makeCore();
    const mine = openBrowser(core, "one");
    const { page } = SITES.youtube;
    await played(mine.on("youtube"));
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    mine.signIn("youtube", "ordinary", 2);
    mine.mutes(true);
    await played(mine.add("a", { site: "youtube", page, privately: false }, 1));
    if (how === "asks the person") await vi.advanceTimersByTimeAsync(11_000);
    await core.close();
    await core.open();
    await vi.advanceTimersByTimeAsync(30_000);
    await settled();
    expect(core.downloads.get("a")!.hold?.params).toMatchObject({ because: "unheard" });
    mine.mutes(false);
    await played(mine.again("youtube"));
    await settled();
    // The person's Send again is their yes to the one who is signed in by now.
    expect([...core.went]).toEqual([["a", "extension one.ordinary.youtube.2"]]);
    await core.close();
  },
);

it.each(["are read", "wait for the line, which broke,"])(
  "a Stop pressed while a site's cookies %s to be sent again sends none, and leaves none",
  async (how) => {
    const core = await makeCore();
    const mine = openBrowser(core, "one");
    await played(mine.on("youtube"));
    if (how !== "are read") {
      mine.looks(true);
      await settled();
      core.breaks("after");
      await played(mine.again("youtube"));
    }
    const reads = mine.reading();
    const again = mine.again("youtube");
    await played(reads);
    if (how !== "are read") await vi.advanceTimersByTimeAsync(1000);
    await played(Promise.all([mine.stop("youtube"), again]));
    expect([mine.wrong, await core.heldFrom("youtube")]).toEqual([[], undefined]);
    await core.close();
  },
);
