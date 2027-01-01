// A story: what a person and the sites do to one Arroxy, as plain steps made
// from a seed.  `play` acts it out on a core and holds it to the rules
// (rules.ts); `shortest` drops the steps a failure doesn't need.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Cause, Clock, Effect, Exit, Fiber, Scheduler } from "effect";
import { unsetSlots } from "../../src/settings.ts";
import { makeCore } from "./core.ts";
import { crashOf, drawnFrom, isCrash } from "./crashes.ts";
import { Broken, clockOf, isOver, type Limits, makeRules, type Rec, said } from "./rules.ts";
import {
  deadProxies,
  type Fate,
  makeSitesModel,
  type Mood,
  type Site,
  SITES,
  siteNames,
} from "./sites.ts";
import { chance, makeStill } from "./still.ts";

export type Step =
  /** `same`: the link leads to that one's video.  `picture`: with its picture beside it. */
  | {
      readonly _tag: "add";
      readonly link: string;
      readonly fate: Fate;
      readonly same?: string;
      readonly picture?: true;
    }
  /** Several links in one add; `twins`: each leads to the video of the link before it. */
  | {
      readonly _tag: "paste";
      readonly links: ReadonlyArray<string>;
      readonly twins: ReadonlyArray<string>;
      readonly picture?: true;
    }
  /**
   * Links pasted in the window, which looks them up and downloads nothing
   * yet; it takes the place of the paste before it.  `had`: links that lead
   * to the video of an earlier one.  `list`: a list pasted with them.
   */
  | {
      readonly _tag: "look";
      readonly links: ReadonlyArray<string>;
      readonly twins: ReadonlyArray<string>;
      readonly had?: ReadonlyArray<readonly [link: string, of: string]>;
      readonly list?: readonly [link: string, videos: ReadonlyArray<string>];
      readonly picture?: true;
    }
  /** The newest paste's Download; `waits`: its Add without starting. */
  | { readonly _tag: "download"; readonly waits?: true }
  /** Leaves a link of the paste out, or takes it again. */
  | { readonly _tag: "tick"; readonly on: string; readonly want: boolean }
  /** Clears the paste, or takes back the newest Clear or replacing. */
  | { readonly _tag: "clear" }
  | { readonly _tag: "undo" }
  /** `inner`: a list in the list, by its link. */
  | {
      readonly _tag: "list";
      readonly link: string;
      readonly videos: ReadonlyArray<string>;
      readonly inner?: readonly [link: string, videos: ReadonlyArray<string>];
      readonly reversed?: true;
    }
  | {
      readonly _tag: "press";
      readonly on: string;
      readonly what: "pause" | "resume" | "cancel" | "remove" | "retry" | "start_now" | "try_now";
    }
  | { readonly _tag: "queue"; readonly want: "go" | "paused" }
  | { readonly _tag: "mood"; readonly site: Site; readonly mood: Mood }
  | { readonly _tag: "sign_in"; readonly site: Site }
  | {
      readonly _tag: "limits";
      readonly site: Site;
      readonly to: Limits;
      readonly whose?: "accounts";
    }
  /** How long the site takes to answer a look-up. */
  | { readonly _tag: "answers"; readonly site: Site; readonly seconds: number }
  | { readonly _tag: "route"; readonly proxy: number }
  /** The proxy stops answering, or answers again. */
  | { readonly _tag: "proxy"; readonly proxy: number; readonly up: boolean }
  | { readonly _tag: "restart"; readonly how: "quit" | "crash" }
  | { readonly _tag: "wait"; readonly seconds: number }
  /**
   * The computer stops dead at the `writes`th write its database keeps from
   * now, whatever is going on; `files`: each change of a file counts as one too.
   */
  | { readonly _tag: "crash"; readonly writes: number; readonly files?: true }
  /**
   * The next step comes in the middle of what the last one set off, or, with
   * `due`, of what comes due next: after `turns` turns of the core's work.
   */
  | { readonly _tag: "amid"; readonly turns: number; readonly due: boolean };

const linkAt = (site: Site, n: number) =>
  site === "vimeo.com" ? `https://vimeo.com/${100_000 + n}` : `https://${site}/v${n}`;

/** What every site keeps to until a step says otherwise. */
export const FIRST: Limits = { atOnce: 2, pause: 5, hour: 40 };
/** What they keep to once a story is over. */
const ROOMY: Limits = { atOnce: 2, pause: 5, hour: 1000 };
/** What Arroxy has an account keep to at these sites, within the site's own. */
const ACCOUNT: Readonly<Record<Site, Limits>> = {
  "example.org": { atOnce: 2, pause: 9, hour: 40 },
  "example.net": { atOnce: 2, pause: 9, hour: 40 },
  "vimeo.com": { atOnce: 2, pause: 22.5, hour: 100 },
};

/** The story of `seed`, of `length` steps. */
export const storyOf = (seed: number, length = 30): ReadonlyArray<Step> => {
  if (isCrash(seed)) return crashOf(seed);
  const next = chance(seed);
  // What came to the stories later is in none of the first ones, as a landing
  // plays seeds of those picked for what they catch (simulation.test.ts).
  const later = seed >= 1000;
  const upTo = (n: number) => Math.floor(next() * n);
  const one = <A>(of: ReadonlyArray<A>): A => of[upTo(of.length)]!;
  const links: Array<string> = [];
  const own: Array<string> = [];
  let made = 0;
  const video = (site: Site) => linkAt(site, ++made);
  const steps: Array<Step> = [];
  // Most of a story happens at one site, where its downloads meet.
  const main = one(siteNames);
  const site = () => (next() < 0.6 ? main : one(siteNames));
  const numbers = (): Limits => ({
    atOnce: one([1, 1, 2, 3, 6]),
    pause: 2 + upTo(one([3, 20])),
    hour: one([3, 4, 6, 10, 40]),
  });
  const crowd = (at: Site): Step => {
    const its = Array.from({ length: 5 + upTo(6) }, () => video(at));
    links.push(...its);
    return at === "vimeo.com" || next() < 0.4
      ? { _tag: "paste", links: its, twins: [], picture: true }
      : { _tag: "list", link: `https://${at}/list${++made}`, videos: its };
  };
  const wait = (...of: ReadonlyArray<number>): Step => ({ _tag: "wait", seconds: one(of) });
  const shut = (at: Site, named?: number): Step => ({
    _tag: "mood",
    site: at,
    mood: { _tag: "refusing", why: "slow_down", ...(named === undefined ? {} : { named }) },
  });
  // What hardly comes about by steps alone: many at one site that answers
  // slowly, as something befalls it.
  const scenes: ReadonlyArray<(at: Site) => ReadonlyArray<Step>> = [
    // It closes, one of them is tried by hand, and it opens.
    (at) => [
      { _tag: "limits", site: at, to: { atOnce: 2, pause: 2, hour: 0 } },
      { _tag: "answers", site: at, seconds: one([2, 8]) },
      crowd(at),
      wait(3, 10),
      shut(at, one([undefined, 60, 600])),
      wait(20, 60),
      { _tag: "press", on: one(links.slice(-5)), what: "try_now" },
      wait(30, 900),
      { _tag: "mood", site: at, mood: { _tag: "open" } },
      wait(120, 1801),
    ],
    // Two refusals cross, the later one shorter.
    (at) => [
      { _tag: "limits", site: at, to: { atOnce: 2, pause: 2, hour: 0 } },
      { _tag: "answers", site: at, seconds: 30 },
      crowd(at),
      wait(3, 5),
      shut(at, 900),
      wait(26, 30),
      shut(at, 60),
      wait(60),
    ],
    // Most of them are started now.
    (at) => {
      const all = crowd(at);
      return [
        { _tag: "limits", site: at, to: { atOnce: one([1, 2]), pause: 2, hour: 0 } },
        { _tag: "answers", site: at, seconds: 30 },
        all,
        wait(10, 60),
        ...(all._tag === "paste" ? all.links : all._tag === "list" ? all.videos : []).map(
          (on): Step => ({ _tag: "press", on, what: "start_now" }),
        ),
        wait(300),
      ];
    },
    // They need the account, which has few look-ups an hour.
    (at) => {
      const its = Array.from({ length: 5 }, () => video(at));
      links.push(...its);
      return [
        { _tag: "sign_in", site: at },
        { _tag: "limits", site: at, to: { atOnce: 2, pause: 2, hour: 0 } },
        ...its.flatMap((link, i): ReadonlyArray<Step> => [
          { _tag: "add", link, fate: "members" },
          ...(i > 0
            ? []
            : [wait(60), { _tag: "limits", site: at, to: numbers(), whose: "accounts" } as const]),
        ]),
        wait(300),
      ];
    },
  ];
  const kinds: ReadonlyArray<readonly [number, () => Step | ReadonlyArray<Step>]> = [
    [
      5,
      () => {
        const at = site();
        const link = video(at);
        const twin = own.filter((l) => new URL(l).hostname === at);
        const same = twin.length > 0 && next() < 0.2 ? one(twin) : undefined;
        links.push(link);
        if (same === undefined) own.push(link);
        const fate = one<Fate>([
          "fine",
          "fine",
          "fine",
          "gone",
          "refused",
          "members",
          "drops_once",
        ]);
        return {
          _tag: "add",
          link,
          fate,
          ...(same === undefined ? {} : { same }),
          ...(next() < 0.3 ? { picture: true as const } : {}),
        };
      },
    ],
    [
      2,
      () => {
        const at =
          next() < 0.6 && main !== "vimeo.com"
            ? main
            : one(["example.org", "example.net"] as const);
        const link = `https://${at}/list${++made}`;
        const some = (n: number) => Array.from({ length: n }, () => video(at));
        const videos = some(2 + upTo(9));
        const inner =
          next() < 0.25
            ? ([
                `https://${at}/${later && made % 2 === 1 ? "post" : "list"}${++made}`,
                some(2 + upTo(3)),
              ] as const)
            : undefined;
        links.push(link, ...videos, ...(inner === undefined ? [] : [inner[0], ...inner[1]]));
        return {
          _tag: "list",
          link,
          videos,
          ...(inner === undefined ? {} : { inner }),
          ...(later && made % 3 === 0 ? { reversed: true as const } : {}),
        };
      },
    ],
    [
      8,
      () => ({
        _tag: "press",
        on: links.length === 0 ? "" : one(links),
        what: one([
          "pause",
          "resume",
          "cancel",
          "remove",
          "retry",
          "start_now",
          "start_now",
          "try_now",
          "try_now",
        ] as const),
      }),
    ],
    [
      3,
      () => {
        const at = site();
        const its = Array.from({ length: 2 + upTo(7) }, () => video(at));
        const twins = its.flatMap(() => (next() < 0.15 ? [video(at)] : []));
        links.push(...its, ...twins);
        return {
          _tag: "paste",
          links: its,
          twins,
          ...(next() < 0.3 ? { picture: true as const } : {}),
        };
      },
    ],
    // Links pasted in the window, and what the person does with them.
    [
      4,
      () => {
        const at = site();
        const its = Array.from({ length: 1 + upTo(one([2, 9])) }, () => video(at));
        const twins = its.flatMap(() => (next() < 0.15 ? [video(at)] : []));
        const older = own.filter((l) => new URL(l).hostname === at);
        const had = older.length > 0 && next() < 0.3 ? [[video(at), one(older)] as const] : [];
        const list =
          at !== "vimeo.com" && next() < 0.25
            ? ([
                `https://${at}/list${++made}`,
                Array.from({ length: 2 + upTo(6) }, () => video(at)),
              ] as const)
            : undefined;
        links.push(
          ...its,
          ...twins,
          ...had.map(([l]) => l),
          ...(list === undefined ? [] : list.flat()),
        );
        own.push(...its);
        const paste: Step = {
          _tag: "look",
          links: its,
          twins,
          ...(had.length > 0 ? { had } : {}),
          ...(list === undefined ? {} : { list }),
          ...(next() < 0.3 ? { picture: true as const } : {}),
        };
        const then = one<() => ReadonlyArray<Step>>([
          () => [],
          () => [wait(1, 3, 10, 60)],
          () => [wait(10, 60, 300)],
          () => [{ _tag: "amid", turns: Math.floor(1.6 ** upTo(12)), due: true }],
        ])();
        const left: ReadonlyArray<Step> =
          next() < 0.2 ? [{ _tag: "tick", on: one(its), want: false }] : [];
        const end: Step | undefined = one([
          { _tag: "download" },
          { _tag: "download" },
          { _tag: "download" },
          { _tag: "download", waits: true },
          { _tag: "clear" },
          undefined,
        ] as const);
        return [paste, ...then, ...left, ...(end === undefined ? [] : [end])];
      },
    ],
    [1, () => ({ _tag: "download" })],
    [0.5, () => ({ _tag: "undo" })],
    [1, () => ({ _tag: "queue", want: one(["go", "paused"] as const) })],
    [
      5,
      () => ({
        _tag: "mood",
        site: site(),
        mood: one<() => Mood>([
          () => ({ _tag: "open" }),
          () => ({ _tag: "open" }),
          () => ({ _tag: "refusing", why: "slow_down" }),
          () => ({ _tag: "refusing", why: "slow_down", named: 60 + upTo(1200) }),
          () => ({ _tag: "refusing", why: "blocked" }),
          () => ({ _tag: "bot" }),
          ...(later ? [(): Mood => ({ _tag: "unsaid" })] : []),
          () => ({ _tag: "away" }),
        ])(),
      }),
    ],
    [1, () => ({ _tag: "sign_in", site: site() })],
    [
      1,
      () => ({
        _tag: "limits",
        site: site(),
        to: numbers(),
        ...(next() < 0.3 ? { whose: "accounts" as const } : {}),
      }),
    ],
    [1, () => ({ _tag: "answers", site: site(), seconds: one([1, 2, 8, 30]) })],
    [1, () => ({ _tag: "route", proxy: upTo(3) })],
    [1, () => ({ _tag: "proxy", proxy: 1 + upTo(2), up: next() < 0.5 })],
    [1.2, () => one(scenes)(site())],
    [2, () => ({ _tag: "restart", how: one(["quit", "crash"] as const) })],
    [2, () => ({ _tag: "crash", writes: Math.ceil(1.5 ** upTo(13)) })],
    [9, () => ({ _tag: "wait", seconds: one([1, 3, 10, 10, 30, 60, 300, 900, 1801, 3600]) })],
    [4, () => ({ _tag: "amid", turns: Math.floor(1.6 ** upTo(12)), due: next() < 0.6 })],
  ];
  // Each story leans on some kinds of step and has little of others, so that
  // over many each meets each.
  const its = kinds.map(([w, f]) => [w * one([0.2, 1, 1, 5]), f] as const);
  const all = its.reduce((n, [w]) => n + w, 0);
  // It begins with a site's own ways, and something to do.
  if (next() < 0.4) steps.push({ _tag: "sign_in", site: main });
  if (steps.length > 0 && next() < 0.5)
    steps.push({ _tag: "limits", site: main, to: numbers(), whose: "accounts" });
  steps.push(
    { _tag: "limits", site: main, to: numbers() },
    { _tag: "answers", site: main, seconds: one([1, 2, 8, 30]) },
  );
  steps.push(...[kinds[0]![1](), kinds[1]![1]()].flat());
  while (steps.length < length) {
    let at = next() * all;
    steps.push(...[its.find(([w]) => (at -= w) < 0)![1]()].flat());
  }
  return steps;
};

const START = Date.UTC(2026, 11, 31) * 1000;

/**
 * Acts `steps` out, then has all come to its end, unless `cutShort`; the
 * promise they broke, if any, with every request the sites saw.
 */
export const play = async (
  seed: number,
  steps: ReadonlyArray<Step>,
  trace: (at: string, step: Step | string) => void = () => {},
  cutShort = false,
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-simulation-"));
  const drawn = drawnFrom(seed);
  const still = makeStill(drawn, START);
  const model = makeSitesModel(still.now);
  const at = { step: 0 };
  let hasStruck = false;
  // How many offers and requests were made, and writes kept and files changed,
  // by the start of each step.
  const spent: Array<{
    readonly offers: number;
    readonly requests: number;
    readonly changes: number;
  }> = [];
  // Some have more run at once than Arroxy would by itself.
  const more = chance(drawn ^ 0x5107)() < 0.4;
  const slots = {
    probe: more ? 6 : unsetSlots("probe"),
    network: more ? 6 : unsetSlots("network"),
  };
  // What the person did, which the rules hold the core to.
  const did = {
    limits: new Map<Site, Array<Limits & { readonly from: number }>>(
      siteNames.map((s) => [s, [{ ...FIRST, from: 0 }]]),
    ),
    account: new Map<Site, Array<Limits & { readonly from: number }>>(
      siteNames.map((s) => [s, [{ ...ACCOUNT[s], from: 0 }]]),
    ),
    given: new Set<string>(),
    looked: new Map<string, { downloaded?: number }>(),
    unticked: new Set<string>(),
    // Lists added with the last entries first.
    reversed: new Set<string>(),
    wanted: new Set<string>(),
    startedNow: new Set<string>(),
    tries: [] as Array<{ readonly at: number; readonly link: string; sure: boolean }>,
    /** Each press ever made on a link. */
    once: new Set<string>(),
    stopped: new Map<
      string,
      { readonly from: number; readonly as: "paused" | "cancelled" | "removed" | "not_started" }
    >(),
    again: new Set<string>(),
    restarts: [] as Array<{ readonly at: number; readonly how: "quit" | "crash" }>,
    signedIn: new Map<Site, number>(),
    /** Pastes added without starting, by the core's key. */
    waiting: new Set<string>(),
    // The paste an Undo brought back, until its Download or a newer one.
    broughtBack: undefined as string | undefined,
    proxy: 0,
    routes: [{ at: 0, route: "direct" }],
    pausing: new Set<string>(),
    presses: 0,
    /** Each link's newest press that lets it go on, by its number. */
    letGo: new Map<string, number>(),
    removed: new Set<string>(),
    adds: [] as Array<ReadonlyArray<string>>,
    /** The add each link was given in, by a number of its own. */
    addedBy: new Map<string, number>(),
    pressed: new Set<string>(),
    pictured: new Set<string>(),
    queuePaused: undefined as number | undefined,
  };
  const proxyAt = (n: number) => `http://127.0.0.1:${9000 + n}`;
  const rules = makeRules({
    now: still.now,
    requests: model.requests,
    siteOf: model.siteOf,
    ownFiles: (site) => SITES[site].files === "own",
    // Arroxy draws a pause anew each time, wider where it has a rule for the site.
    leastOf: (site) => (site === "vimeo.com" ? 0.5 : 0.9),
    asksFor: (link) => [
      link,
      ...[...model.same.keys(), ...model.same.values()].filter(
        (l) => l !== link && model.videoOf(l) === model.videoOf(link),
      ),
      ...(model.lists.get(link) ?? []).filter((l) => model.lists.has(l)),
    ],
    videoOf: model.videoOf,
    slots: { look_up: slots.probe, download: slots.network },
    account: did.account,
    routeDead: () => deadProxies.has(proxyAt(did.proxy)),
    route: () => did.routes.at(-1)!.route,
    routes: did.routes,
    triesAccount: (site) => site !== "vimeo.com",
    listed: (link) => model.lists.get(link),
    isGone: (link) => model.fates.get(model.videoOf(link)) === "gone",
    pausing: did.pausing,
    removed: did.removed,
    adds: did.adds,
    addOf: (link) =>
      [link, ...listsOf(link)].map((l) => did.addedBy.get(l)).find((n) => n !== undefined),
    pressed: did.pressed,
    pictured: did.pictured,
    queuePaused: () => did.queuePaused,
    limits: did.limits,
    given: did.given,
    listsOf: (link) => listsOf(link),
    isReversed: (list) => [list, ...listsOf(list)].some((l) => did.reversed.has(l)),
    looked: did.looked,
    unticked: did.unticked,
    wanted: did.wanted,
    startedNow: did.startedNow,
    tries: did.tries,
    stopped: did.stopped,
    again: did.again,
    restarts: did.restarts,
    signedIn: did.signedIn,
  });
  const videosIn = (list: string): ReadonlyArray<string> | undefined =>
    model.lists.get(list)?.flatMap((l) => videosIn(l) ?? [l]);
  const listsOf = (link: string): ReadonlyArray<string> =>
    [...model.lists].filter(([, its]) => its.includes(link)).flatMap(([l]) => [l, ...listsOf(l)]);
  // The files of each video, and of its picture, in the person's folders.
  const files = (ext: ".mp4" | ".jpg", what: string) => {
    const found = new Map<string, Array<string>>();
    const look = (d: string) => {
      for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : [])
        if (e.isDirectory()) look(path.join(d, e.name));
        else if (e.name.endsWith(ext)) {
          const text = fs.readFileSync(path.join(d, e.name), "utf8");
          found.set(text, [...(found.get(text) ?? []), path.join(d, e.name)]);
        }
    };
    look(path.join(dir, "home"));
    return (video: string) => found.get(`the ${what} at ${video}`) ?? [];
  };

  const run = Effect.gen(function* () {
    const core = yield* makeCore(dir, model, slots);
    // Each link's newest task.
    const tasks = Effect.gen(function* () {
      const rows = yield* core.now.sql<{ readonly id: string; readonly input: string }>`
        SELECT id, input FROM tasks_tasks ORDER BY added, rowid`;
      return new Map(rows.map((r) => [(JSON.parse(r.input) as { url: string }).url, r.id]));
    });
    // Every record, read again only once something ran or a wait it tells of
    // is up: nothing else changes what it says.
    let read: { work: number; until: number; all: ReadonlyMap<string, Rec> } | undefined;
    const records = Effect.gen(function* () {
      if (read !== undefined && read.work === still.work() && still.now() < read.until)
        return read.all;
      const all = new Map<string, Rec>();
      let until = Infinity;
      for (const [link, id] of yield* tasks) {
        const r = yield* core.record(id);
        if (r === undefined) continue;
        all.set(link, r);
        const wait = r["state"]["wait"] as Rec | undefined;
        const t = wait?.["until"] ?? wait?.["hold"]?.["until"];
        if (t !== undefined) until = Math.min(until, Date.parse(t) * 1000);
      }
      yield* still.settled;
      read = { work: still.work(), until, all };
      return all;
    });
    const recordOf = (link: string) => Effect.map(records, (all) => all.get(link));

    // What a step changed that is known only once it was carried out.
    // After a crash nobody was told whether it was: `sure` is false, and only
    // the records tell.
    let after: Array<(all: ReadonlyMap<string, Rec>, sure: boolean) => void> = [];
    let sure = true;
    let under: Array<Fiber.Fiber<void, unknown>> = [];
    // The person's own that a crash may have come before: they do it again.
    let lately: Array<Step> = [];
    // What a client that watches last showed: a restart has it read anew.
    let seen: ReadonlyMap<string, Rec> | undefined;
    // What the sites saw after the crash never happened.
    let undo = () => {};
    const crashed: Effect.Effect<void, unknown> = Effect.gen(function* () {
      const cut = under;
      under = [];
      sure = false;
      seen = undefined;
      did.restarts.push({ at: still.now(), how: "crash" });
      trace(clockOf(still.now()), "the computer stops, and starts again");
      yield* core.restart("crash", Effect.forEach(cut, Fiber.interrupt, { discard: true }), undo);
      yield* still.settled;
      const again = lately;
      lately = [];
      for (const s of again) yield* act(s);
    });
    const check: Effect.Effect<void, unknown> = Effect.gen(function* () {
      yield* still.settled;
      // It may stop again in what is left to do, or as the records are read.
      let all: ReadonlyMap<string, Rec>;
      let struck = still.struck();
      do {
        for (; struck; struck = still.struck()) yield* crashed;
        for (const f of under) yield* Fiber.join(f);
        under = [];
        yield* still.settled;
        all = yield* records;
        struck = still.struck();
      } while (struck);
      if (!sure)
        for (const [link, r] of all) {
          // What a press of before the crash made so, where the later one that
          // took it back was lost.
          const its = [link, ...listsOf(link)];
          const once = (what: string) => its.find((l) => did.once.has(`${what} ${l}`));
          const paused = r["want"] === "paused" ? once("pause") : undefined;
          if (paused !== undefined) did.pausing.add(paused);
          if (
            r["state"]["_tag"] === "cancelled" &&
            (once("cancel") ?? once("remove")) !== undefined
          )
            did.stopped.set(link, { from: still.now(), as: "cancelled" });
        }
      for (const f of after) f(all, sure);
      after = [];
      sure = true;
      lately = [];
      rules.step(all);
      if (seen !== undefined) rules.watched(seen, all, core.told);
      seen = all;
      core.told.clear();
      rules.lists(all, videosIn);
    });
    // Time goes by with the rules checked on the way.
    const pass = (seconds: number) =>
      Effect.gen(function* () {
        for (let left = seconds; left > 0;) {
          const some = Math.min(left, Math.max(1, seconds / 12));
          yield* still.pass(some * 1000);
          left -= some;
          yield* check;
        }
      });

    // Links whose download was asked for, once that was answered.
    const asked = (links: ReadonlyArray<string>) =>
      after.push((all, sure) => {
        for (const l of links) if (sure || all.has(l)) did.wanted.add(l);
      });
    const given = (links: ReadonlyArray<string>) => {
      const add = did.addedBy.size;
      for (const l of links) {
        did.given.add(l);
        did.addedBy.set(l, add);
      }
    };
    // The paste that waits for its Download, with each of its links' tasks.
    const pasteNow = Effect.gen(function* () {
      const rows = yield* core.now.sql<{
        readonly key: string;
        readonly id: string;
        readonly input: string;
      }>`
        SELECT t.add_key AS key, t.id, t.input FROM tasks_tasks t
        WHERE t.input_index IS NOT NULL AND t.add_key =
          (SELECT key FROM tasks_adds WHERE json_extract(facts, '$.lookUp') = 1
            AND removing IS NOT 1 AND shelved_until IS NULL
            ORDER BY key IS ${did.broughtBack ?? null} DESC, rowid DESC LIMIT 1)`;
      return rows.length === 0
        ? undefined
        : {
            key: rows[0]!.key,
            its: rows.map((r) => [(JSON.parse(r.input) as { url: string }).url, r.id] as const),
          };
    });

    // Those a step of this moment pressed: two presses on one download come one after the other.
    let touched = new Set<string>();
    const act = (s: Step): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const now = still.now();
        if (["limits", "queue", "sign_in"].includes(s._tag)) lately.push(s);
        switch (s._tag) {
          case "add":
            if (s.same === undefined) model.fates.set(s.link, s.fate);
            else model.same.set(s.link, model.videoOf(s.same));
            given([s.link]);
            asked([s.link]);
            yield* core.add([s.link], s.picture ? { choices: { "extras.thumbnail": true } } : {});
            if (s.picture) did.pictured.add(s.link);
            return;
          case "paste": {
            const all = [...s.links, ...s.twins];
            s.twins.forEach((l, i) => model.same.set(l, s.links[i % s.links.length]!));
            given(all);
            did.adds.push(all);
            asked(all);
            yield* core.add(all, s.picture ? { choices: { "extras.thumbnail": true } } : {});
            if (s.picture) for (const l of all) did.pictured.add(l);
            return;
          }
          case "look": {
            did.broughtBack = undefined;
            const had = s.had ?? [];
            s.twins.forEach((l, i) => model.same.set(l, s.links[i % s.links.length]!));
            for (const [l, of] of had) model.same.set(l, model.videoOf(of));
            if (s.list !== undefined) model.lists.set(...s.list);
            const all = [
              ...s.links,
              ...s.twins,
              ...had.map(([l]) => l),
              ...(s.list === undefined ? [] : [s.list[0]]),
            ];
            given(all);
            for (const l of all) did.looked.set(l, {});
            if (s.picture) for (const l of all) did.pictured.add(l);
            yield* core.look(all, s.picture ? { choices: { "extras.thumbnail": true } } : {});
            return;
          }
          case "download": {
            const paste = yield* pasteNow;
            if (paste === undefined) return;
            const before = new Map<string, Rec>();
            for (const [link, id] of paste.its) {
              const r = yield* core.record(id);
              if (r?.["quietLookUp"] === true && r["unticked"] !== true) before.set(link, r);
            }
            if (s.waits) did.waiting.add(paste.key);
            let refused = false;
            after.push((all, sure) => {
              // The person was told that nothing was taken, as where a new
              // paste came first.
              if (sure && refused) return;
              for (const link of before.keys()) {
                const r = all.get(link);
                // It was left as it was, as one another download makes.
                if (r?.["quietLookUp"] === true) continue;
                did.looked.set(link, { downloaded: now });
                did.wanted.add(link);
                if (s.waits && r !== undefined && !isOver(r))
                  did.stopped.set(link, { from: still.now(), as: "not_started" });
              }
            });
            const said = yield* core.onAdd(paste.key, {
              accept: {},
              ...(s.waits ? { want: "paused" as const } : {}),
            });
            refused = said.outcome === "refused";
            if (!refused) did.broughtBack = undefined;
            trace(clockOf(still.now()), `Download was answered ${JSON.stringify(said)}`);
            return;
          }
          case "tick": {
            const id = (yield* tasks).get(s.on);
            if (id === undefined) return;
            did.unticked.add(s.on);
            if (s.want) after.push((_, sure) => void (sure && did.unticked.delete(s.on)));
            yield* core.write(id, { ticked: s.want });
            return;
          }
          case "clear": {
            const paste = yield* pasteNow;
            if (paste !== undefined) yield* core.onAdd(paste.key, { clear: true });
            return;
          }
          case "undo": {
            const [aside] = yield* core.now.sql<{ readonly key: string }>`
              SELECT key FROM tasks_adds WHERE shelved_until IS NOT NULL ORDER BY rowid DESC LIMIT 1`;
            if (aside === undefined) return;
            did.broughtBack = aside.key;
            yield* core.onAdd(aside.key, { restore: true });
            return;
          }
          case "answers":
            model.takes.set(s.site, s.seconds);
            return;
          case "proxy":
            if (s.up) deadProxies.delete(proxyAt(s.proxy));
            else deadProxies.add(proxyAt(s.proxy));
            return;
          case "list":
            model.lists.set(s.link, [...s.videos, ...(s.inner === undefined ? [] : [s.inner[0]])]);
            if (s.inner !== undefined) model.lists.set(...s.inner);
            given([s.link]);
            asked([s.link]);
            if (s.reversed === true) did.reversed.add(s.link);
            yield* core.add(
              [s.link],
              s.reversed === true ? { choices: { order: "reversed" } } : {},
            );
            return;
          case "press": {
            const id = (yield* tasks).get(s.on);
            if (id === undefined) return;
            // One pasted alone offers its Remove, and nothing else of these.
            if (s.what !== "remove" && (yield* core.record(id))?.["quietLookUp"] === true) return;
            for (const l of [s.on, ...(model.lists.get(s.on) ?? [])]) did.pressed.add(l);
            did.once.add(`${s.what} ${s.on}`);
            const n = ++did.presses;
            // A list whose look-up is over stands for its downloads.
            const isList = model.lists.has(s.on);
            // Its record goes on with them, so that says nothing.
            const [own] = isList
              ? yield* core.now.sql<{ readonly ended: string | null }>`
                  SELECT ended FROM tasks_tasks WHERE id = ${id}`
              : [];
            const past = own !== undefined && own.ended !== null;
            const reached = isList
              ? [...(yield* tasks).keys()].filter((l) => listsOf(l).includes(s.on))
              : [];
            let outcome: string | undefined;
            const write = (patch: { readonly want: "paused" | "cancelled" | "go" | "now" }) =>
              Effect.map(
                past ? core.writeUnder(id, patch) : core.write(id, patch),
                (answer) => void (outcome = answer.outcomes.get(id)?._tag),
              );
            const letGo = () => {
              did.letGo.set(s.on, n);
              if (past) for (const l of reached) did.pausing.delete(l);
              for (const l of reached)
                if (did.stopped.get(l)?.as === "paused" && (past || !did.pausing.has(l)))
                  did.stopped.delete(l);
            };
            const stop = (as: "paused" | "cancelled") =>
              after.push((all, sure) => {
                const r = all.get(s.on);
                // Pressed just as the list's look-up ended, it came too late, as its answer says.
                const isLate =
                  isList &&
                  !past &&
                  outcome !== "changed" &&
                  r !== undefined &&
                  isOver(r) &&
                  r["state"]["_tag"] !== as;
                if (isLate) return;
                // What it reached is stopped too, but for what was let go since.
                for (const l of reached) {
                  const its = all.get(l);
                  const since = [l, ...listsOf(l)].some((x) => (did.letGo.get(x) ?? -1) > n);
                  if (its === undefined || since) continue;
                  // Cancelled by it, a download is over at once.
                  const isIts = as === "cancelled" && its["state"]["_tag"] === as;
                  if (isOver(its) && !isIts) continue;
                  if (as === "paused" && did.stopped.has(l)) continue;
                  if (sure || isIts || its["want"] === as)
                    did.stopped.set(l, { from: still.now(), as });
                }
                if (r === undefined || (as === "paused" && isOver(r))) return;
                if (!sure && (as === "paused" ? r["want"] !== "paused" : !isOver(r))) return;
                did.stopped.set(s.on, { from: still.now(), as });
              });
            switch (s.what) {
              case "pause":
                did.pausing.add(s.on);
                // Each is then paused by itself, whatever becomes of the list.
                if (past) for (const l of reached) did.pausing.add(l);
                stop("paused");
                yield* write({ want: "paused" });
                return;
              case "cancel":
                stop("cancelled");
                yield* write({ want: "cancelled" });
                return;
              case "resume":
                did.pausing.delete(s.on);
                letGo();
                if (did.stopped.get(s.on)?.as !== "cancelled") did.stopped.delete(s.on);
                yield* write({ want: "go" });
                return;
              case "start_now":
                did.pausing.delete(s.on);
                letGo();
                // On a list it reaches each of its downloads.
                for (const l of [s.on, ...(model.lists.get(s.on) ?? [])])
                  for (const x of [l, ...(model.lists.get(l) ?? [])]) did.startedNow.add(x);
                if (did.stopped.get(s.on)?.as !== "cancelled") did.stopped.delete(s.on);
                yield* write({ want: "now" });
                return;
              case "retry":
                did.again.add(s.on);
                {
                  // One that goes on, or is paused, has nothing to retry.
                  const now = yield* core.record(id);
                  if (now !== undefined && !isOver(now))
                    return yield* Effect.asVoid(core.write(id, { retry: true }));
                }
                // A list's own looks it up again, and leaves its downloads as they are.
                if (!past) {
                  letGo();
                  did.pausing.delete(s.on);
                }
                did.stopped.delete(s.on);
                yield* core.write(id, { retry: true });
                return;
              case "try_now":
                {
                  const press = { at: now, link: s.on, sure: false };
                  did.tries.push(press);
                  // Refused where nothing it passes holds the download, as in a paused queue.
                  const said = (yield* core.record(id))?.["state"]["wait"]?.["hold"]?.["code"];
                  const isHeld = ["cooldown", "blocked", "turned_away"].includes(said);
                  after.push(
                    (_, sure) => void (press.sure = sure && (isHeld || outcome === "changed")),
                  );
                }
                outcome = (yield* core.write(id, { tryAt: true })).outcomes.get(id)?._tag;
                return;
              case "remove":
                did.stopped.delete(s.on);
                after.push((all) => {
                  if (!all.has(s.on)) did.removed.add(s.on);
                  // With it goes the download of every link to its video.
                  for (const l of did.wanted)
                    if (model.videoOf(l) === model.videoOf(s.on)) did.wanted.delete(l);
                });
                yield* core.write(id, { remove: true });
                return;
            }
            return;
          }
          case "queue":
            if (s.want === "go") did.queuePaused = undefined;
            yield* core.queue(s.want);
            if (s.want === "paused") after.push(() => (did.queuePaused ??= still.now()));
            return;
          case "mood":
            model.moods.set(s.site, s.mood);
            return;
          case "sign_in":
            did.signedIn.set(s.site, now);
            yield* core.signIn(s.site);
            return;
          case "limits":
            if (
              yield* core.limits(s.site, s.whose ?? "site", {
                atOnce: s.to.atOnce,
                pause: s.to.pause * 1000,
                hour: s.to.hour,
              })
            )
              (s.whose === undefined ? did.limits : did.account)
                .get(s.site)!
                .push({ ...s.to, from: now });
            return;
          case "route":
            if (s.proxy === did.proxy) return;
            did.proxy = s.proxy;
            did.routes.push({ at: now, route: s.proxy === 0 ? "direct" : proxyAt(s.proxy) });
            yield* core.reach(
              s.proxy === 0 ? { _tag: "direct" } : { _tag: "proxy", url: proxyAt(s.proxy) },
            );
            return;
          case "wait":
            yield* pass(s.seconds);
            return;
          case "restart":
          case "crash":
          case "amid":
            return;
        }
      });
    const restart = (how: "quit" | "crash", amid: boolean) =>
      Effect.gen(function* () {
        const before = amid ? undefined : yield* records;
        if (how === "crash") {
          core.takeImage();
          undo = model.stopped();
          yield* crashed;
          if (before !== undefined) rules.kept(before, yield* records);
          return;
        }
        yield* check;
        seen = undefined;
        did.restarts.push({ at: still.now(), how });
        yield* core.restart(how);
        yield* still.settled;
        if (before !== undefined) rules.kept(before, yield* records);
      });

    const spend = () =>
      spent.push({
        offers: core.offers.made,
        requests: model.requests.length,
        changes: still.changes(),
      });
    for (const site of siteNames) yield* act({ _tag: "limits", site, to: FIRST });
    let amid = false;
    for (const [i, s] of steps.entries()) {
      at.step++;
      spend();
      trace(clockOf(still.now()), s);
      if (s._tag === "amid") {
        if (s.due) {
          yield* check;
          touched = new Set();
          yield* still.next(3600_000);
        }
        yield* still.turns(s.turns);
        amid = true;
        continue;
      }
      const on = s._tag === "press" ? s.on : s._tag;
      if (amid && (s._tag === "wait" || touched.has(on))) yield* check;
      touched.add(on);
      if (s._tag === "restart") yield* restart(s.how, amid);
      else if (s._tag === "crash")
        still.strikeAt(
          s.writes,
          () => {
            hasStruck = true;
            core.takeImage();
            undo = model.stopped();
          },
          s.files,
        );
      else if (s._tag === "wait") yield* act(s);
      else under.push(yield* Effect.forkChild(act(s)));
      const then = steps[i + 1];
      amid = then?._tag === "amid" && !then.due;
      if (amid) continue;
      yield* check;
      touched = new Set();
      yield* still.pass(200);
    }
    yield* check;

    at.step++;
    spend();
    if (cutShort) return;
    trace(clockOf(still.now()), "the end");
    still.strikeAt(Infinity, () => {});
    for (const site of siteNames) {
      yield* act({ _tag: "mood", site, mood: { _tag: "open" } });
      yield* act({ _tag: "sign_in", site });
      yield* act({ _tag: "limits", site, to: ROOMY });
      yield* act({ _tag: "limits", site, to: ROOMY, whose: "accounts" });
      yield* act({ _tag: "answers", site, seconds: 2 });
    }
    for (const proxy of [1, 2]) yield* act({ _tag: "proxy", proxy, up: true });
    yield* act({ _tag: "queue", want: "go" });
    // What went at once is judged by who was on hold then, before they are let go.
    yield* check;
    yield* act({ _tag: "download" });
    for (const key of did.waiting) yield* core.onAdd(key, { want: "go" });
    for (const [link, { as }] of did.stopped) if (as === "not_started") did.stopped.delete(link);
    for (const [link, fate] of model.fates)
      if (fate === "refused" || fate === "members") model.fates.set(link, "fine");
    for (const link of (yield* tasks).keys())
      if ((yield* recordOf(link))?.["want"] === "paused")
        yield* act({ _tag: "press", on: link, what: "resume" });

    yield* pass(8 * 3600);
    // A link its site refused to the account too waits for the person, as
    // does one the account may not be tried for: they press Try now.
    for (const [link, r] of yield* records) {
      const hold = r["state"]["wait"]?.["hold"] as Rec | undefined;
      const tried = (hold?.["params"]["tried"] ?? []) as ReadonlyArray<Rec>;
      const refused =
        hold?.["params"]["why"] === "refused" || tried.some((x) => x["identity"] === "signed_in");
      if (hold?.["code"] === "sign_in" && refused)
        yield* act({ _tag: "press", on: link, what: "try_now" });
    }
    yield* pass(3600);
    rules.ended(yield* records);
    trace(clockOf(still.now()), "one more each");
    // 4. A place is given back when its work ends: one more goes at once.
    for (const site of siteNames) {
      const link = linkAt(site, 900_000);
      yield* act({ _tag: "add", link, fate: "fine" });
      yield* pass(60);
      const r = yield* recordOf(link);
      if (r?.["state"]["_tag"] !== "done")
        throw new Broken(
          "4. With nothing else to do, a new download is done within the minute",
          `${link}: ${JSON.stringify(r?.["state"])}`,
        );
    }
    rules.files(yield* records, files(".mp4", "video"), files(".jpg", "picture"));
  });

  try {
    const exit = await Effect.runPromiseExit(
      Effect.scoped(run).pipe(
        Effect.provideService(Clock.Clock, still.clock),
        Effect.provideService(Scheduler.Scheduler, still.scheduler),
      ) as Effect.Effect<void, unknown>,
    );
    const e = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
    const broken =
      e === undefined
        ? undefined
        : e instanceof Broken
          ? e
          : new Broken(
              "0. Nothing in the core breaks",
              e instanceof Error ? (e.stack ?? e.message) : JSON.stringify(e),
            );
    return {
      broken,
      step: at.step,
      requests: model.requests,
      work: still.work(),
      spent,
      hasStruck,
    };
  } finally {
    still.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * The fewest of `steps` that still break `rule`: it drops halves, then
 * quarters, down to single steps, for `within` milliseconds at most.
 */
export const shortest = async (
  seed: number,
  steps: ReadonlyArray<Step>,
  rule: string,
  within: number,
) => {
  let left = steps;
  const until = performance.now() + within;
  const breaks = async (s: ReadonlyArray<Step>) => (await play(seed, s)).broken?.rule === rule;
  for (let size = Math.ceil(left.length / 2); ; size = Math.ceil(size / 2)) {
    for (let i = 0; i < left.length;) {
      if (performance.now() > until) return left;
      const without = [...left.slice(0, i), ...left.slice(i + size)];
      if (without.length < left.length && (await breaks(without))) left = without;
      else i += size;
    }
    if (size === 1) return left;
  }
};

/** Plays `steps`, with `seed` for what chance decides in the core; a broken promise comes back in words, with the shortest story that breaks it. */
export const tell = async (
  seed: number,
  steps: ReadonlyArray<Step>,
  within: number,
): Promise<string | undefined> => {
  const first = await play(seed, steps);
  if (first.broken === undefined) return undefined;
  const few = await shortest(seed, steps.slice(0, first.step), first.broken.rule, within);
  const again = await play(seed, few);
  return [
    `seed ${seed} broke a promise: ${(again.broken ?? first.broken).message}`,
    `by ${few.length} of its ${steps.length} steps:`,
    ...few.map((s) => `  ${JSON.stringify(s)}`),
    "what the sites saw:",
    ...again.requests.slice(0, 40).map((r) => `  ${said(r)}`),
  ].join("\n");
};
