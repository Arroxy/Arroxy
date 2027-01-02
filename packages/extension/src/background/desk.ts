// What the extension asks of Arroxy and knows of its answers: the downloads
// it added, what a link already is there, and the profiles.  Everything else
// here asks this, never the channel; what a link holds is asked through it
// (lookup.ts).
//
// Callers can rely on:
// - **It reads little however much there is:** it watches the downloads that go
//   on and the few someone looks at, in one watch, and of the rest reads a few
//   and a count.
// - **Arroxy opens only for a press** (`take`, `press`, an add that `opens`).
// - **A download is added once:** a line that breaks as it is added is asked
//   again with the same key.
// - **A list names no other window's private download:** what was added in a
//   private window of any browser is listed in the tab that added it alone.
// - **How a download stood last is remembered,** so a button doesn't forget it
//   while Arroxy is closed or nothing is asked of it.

import { inGroups } from "@arroxy/client/profiles";
import type { Answer, Channel, Standing } from "../channel.ts";
import type { Downloads, Mark, ProfileGroup, Row, Take, Thing } from "../kinds.ts";
import { type Action, goesOn, inOrder, markOf, rowOf, type Task } from "./marks.ts";
import type { Places } from "./places.ts";
import type { Kept, Made, Whose } from "./session.ts";

/** What a press says beside its code: values for its action's slots, what it was shown of, and the contract's `Press.browserGoesOn`. */
interface Filled {
  readonly slots?: Obj;
  readonly params?: Obj;
  readonly browserGoesOn?: string;
  /** It answers a question as the person saw it: sent once, and never again by itself where that changed. */
  readonly once?: true;
}
/** The presses after which a download goes on, and is followed anew. */
const GOES_ON: ReadonlySet<string> = new Set(["resume", "retry", "try_now"]);
/** How many rows a list of downloads shows. */
const ROWS = 6;
/** How long what Arroxy said of a link holds. */
const SAID_MS = 30_000;
/** How long the profiles hold. */
const PROFILES_MS = 60_000;

/** Why Arroxy didn't do it, by a code the extension has words for (words.ts, `no`). */
export interface No {
  readonly no: string;
}
export const isNo = (x: object): x is No => "no" in x;

/** What adding a link would repeat: a download that is there, one this very link carries on, or one from before. */
type Verdict = "in_downloads" | "continues" | "had";
interface Said {
  readonly at: number;
  readonly verdict?: Verdict;
  /** The profile Arroxy gives the link. */
  readonly given?: string;
  /** That was asked too. */
  readonly whole?: true;
}
export type Obj = { readonly [k: string]: unknown };
export const isObj = (x: unknown): x is Obj =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const okOf = (a: Answer): Obj | undefined => ("ok" in a && isObj(a.ok) ? a.ok : undefined);
export const listOf = <T>(x: unknown): ReadonlyArray<T> =>
  Array.isArray(x) ? (x as Array<T>) : [];
const noOf = (a: Answer, s: Standing): string =>
  "refused" in a
    ? (a.refused.problems?.[0]?.code ?? a.refused._tag ?? "refused")
    : "failed" in a
      ? a.failed === "not_ready"
        ? s.is
        : a.failed
      : "refused";
export const input = (link: string) => ({ _tag: "link", url: link });
const tasksOf = (where: Obj) => ({ _tag: "task", where });
/** Where a press was: what the core judges by whether a download may use the person's account unasked. */
export interface From {
  readonly page?: string | undefined;
  readonly tab?: number | undefined;
  readonly whose: Whose;
}
/** A skip of a write, as a code of our own where the core says why inside it; none where a file not opened was shown in its folder. */
const skipOf = (skip: Obj): No | undefined => {
  if (skip["code"] !== "not_opened") return { no: String(skip["code"] ?? "refused") };
  const why = isObj(skip["params"]) ? String(skip["params"]["why"]) : "";
  return why === "shown" ? undefined : { no: `file_${why}` };
};

export const makeDesk = (
  channel: Channel,
  session: Kept,
  places: Pick<Places, "of" | "here">,
  changed: () => void,
  /** Arroxy has answered what may have begun a download, or the line broke first. */
  begun: () => void,
  /** A download that was followed has its file now. */
  ended: (task: string) => void = () => {},
) => {
  const tasks = new Map<string, Task>();
  /** Those Arroxy has no more. */
  const left = new Set<string>();
  const said = new Map<string, Said>();
  /** Links whose add is on its way. */
  const adding = new Set<string>();
  const ready = () => channel.standing().is === "ready";

  /** How far each got, until it ends: a file in several parts, or one begun anew, never goes back. */
  const far = new Map<string, number>();
  /** How a download stands, as far as it got. */
  const marked = (t: Task): Mark => {
    const m = markOf(t);
    const got = far.get(t.ref.id);
    return (m.is === "running" || m.is === "paused") && got !== undefined
      ? { ...m, share: Math.max(got, m.share ?? 0) }
      : m;
  };
  /** Takes a record as it came. */
  const saw = (t: Task) => {
    const { id } = t.ref;
    const was = tasks.get(id);
    tasks.set(id, t);
    left.delete(id);
    // One that is only looked up is no download yet.
    if (hears.has(id)) return;
    const [now, before] = [markOf(t), was && markOf(was)];
    if ("share" in now && now.share !== undefined)
      far.set(id, Math.max(far.get(id) ?? 0, now.share));
    else if (!goesOn(now) && now.is !== "paused") far.delete(id);
    // How far it is changes all the time, and is no news to remember.
    if (JSON.stringify({ ...now, share: 0 }) === JSON.stringify({ ...before, share: 0 })) return;
    session.stands(id, marked(t));
    if (now.is === "done" && followed.has(id)) ended(id);
    // An open list hears by itself only of those that run.
    if (listing !== undefined) readOthers();
  };
  /** Arroxy has the download no more. */
  const gone = (id: string) => {
    tasks.delete(id);
    far.delete(id);
    left.add(id);
    followed.delete(id);
    session.stands(id, undefined);
  };

  // ---- The downloads someone looks at, and ours that go on, in one watch.
  let looked: ReadonlySet<string> = new Set();
  const followed = new Set<string>();
  const hears = new Map<string, (t: Task | undefined) => void>();
  let following = { key: "", stop: () => {} };
  const follow = () => {
    const ids = [...new Set([...looked, ...followed, ...hears.keys()])].sort();
    const key = ids.join(" ");
    if (key === following.key) return;
    const was = following;
    /** Those the watch hasn't told of since it began. */
    let unseen = new Set(ids);
    const hear = (e: unknown) => {
      if (!isObj(e)) return;
      if (e["_tag"] === "reset") unseen = new Set(ids);
      const missing: Array<string> = [];
      if (e["_tag"] === "record" && isObj(e["record"])) {
        const t = e["record"] as unknown as Task;
        unseen.delete(t.ref.id);
        saw(t);
        if (!goesOn(markOf(t))) followed.delete(t.ref.id);
        hears.get(t.ref.id)?.(t);
      } else if (e["_tag"] === "left" && isObj(e["ref"])) missing.push(String(e["ref"]["id"]));
      else if (e["_tag"] === "live") missing.push(...unseen);
      else return;
      for (const id of missing) {
        gone(id);
        hears.get(id)?.(undefined);
      }
      follow();
      changed();
    };
    following = {
      key,
      stop: ids.length ? channel.watch({ of: tasksOf({ ids }) }, hear) : () => {},
    };
    was.stop();
  };
  /** Hears each record of a download, and nothing once Arroxy has it no more, until what it answers is called. */
  const listen = (id: string, hear: (t: Task | undefined) => void): (() => void) => {
    hears.set(id, hear);
    follow();
    return () => {
      hears.delete(id);
      follow();
    };
  };
  /** Looks again at what waited for the person when it was last seen: they may have seen to it in Arroxy. */
  const recheck = async () => {
    const ids = session.get().waits;
    if (!ids.length) return;
    const ok = okOf(await channel.call("find", { of: tasksOf({ ids }) }));
    if (!ok) return;
    const found = listOf<Task>(ok["records"]);
    for (const t of found) saw(t);
    for (const id of ids) if (!found.some((t) => t.ref.id === id)) gone(id);
    changed();
  };

  // ---- The list of downloads, while a window shows it.
  const active = new Set<string>();
  const other: { rows: ReadonlyArray<Task>; total: number } = { rows: [], total: 0 };
  let listing: (() => void) | undefined;
  let whoseList: Whose;
  let reading: ReturnType<typeof setTimeout> | undefined;
  const readOthers = () => {
    reading ??= setTimeout(async () => {
      const pages = await Promise.all(
        ["failed", "queued"].map((state) =>
          channel.call("find", { of: tasksOf({ state: [state] }), page: { limit: ROWS } }),
        ),
      );
      const ids = [
        ...new Set([...session.of(whoseList).latest, ...session.of(undefined).latest]),
      ].slice(0, ROWS);
      const recent = ids.length
        ? [await channel.call("find", { of: tasksOf({ ids, state: ["done"] }) })]
        : [];
      reading = undefined;
      if (listing === undefined) return;
      const found = pages.map(okOf);
      other.rows = [...found, ...recent.map(okOf)].flatMap((p) => listOf<Task>(p?.["records"]));
      other.total = found.reduce((n, p) => n + Number(p?.["total"] ?? 0), 0);
      changed();
    }, 300);
  };
  /** Lists the downloads for the one who looks; with `on` false, no longer. */
  const list = (on: boolean, whose: Whose) => {
    whoseList = whose;
    if (on === (listing !== undefined)) return;
    if (!on) {
      listing?.();
      listing = undefined;
      active.clear();
      return;
    }
    listing = channel.watch({ of: tasksOf({ state: ["active"] }) }, (e) => {
      if (!isObj(e)) return;
      if (e["_tag"] === "reset") active.clear();
      if (e["_tag"] === "record" && isObj(e["record"])) {
        const t = e["record"] as unknown as Task;
        saw(t);
        if (!active.has(t.ref.id)) readOthers();
        active.add(t.ref.id);
      }
      if (e["_tag"] === "left" && isObj(e["ref"]) && active.delete(String(e["ref"]["id"])))
        readOthers();
      changed();
    });
    readOthers();
  };
  /** Whether a download may be listed there: a private one only where it was added, and with it those of a list it added. */
  const listedFor = (whose: Whose) => {
    const { made, latest } = session.of(whose);
    const ids = new Set([...latest, ...Object.values(made).map((m) => m.task)]);
    const adds = new Set([...ids].flatMap((id) => tasks.get(id)?.add ?? []));
    return (t: Task) =>
      t.privately !== true || ids.has(t.ref.id) || (t.add !== undefined && adds.has(t.add));
  };
  const downloads = (whose: Whose): Downloads => {
    if (!ready()) return { rows: [], total: 0 };
    const all = new Map<string, Row>();
    const isListed = listedFor(whose);
    const found = new Map(other.rows.map((t) => [t.ref.id, tasks.get(t.ref.id) ?? t]));
    for (const id of active) {
      const t = tasks.get(id);
      if (t) found.set(id, t);
    }
    for (const [id, t] of found) if (isListed(t)) all.set(id, rowOf(t, marked(t)));
    const rows = inOrder([...all.values()].filter((r) => r.mark.is !== "new"));
    const ended = rows.filter((r) => r.mark.is === "done").length;
    return {
      rows: rows.slice(0, ROWS),
      total: Math.max(rows.length, active.size + other.total + ended - (found.size - all.size)),
    };
  };

  // ---- What Arroxy says of a link before it is taken.
  /** Asks whether a link is there, and with `whole` which profile it gets, which may take its site's answer. */
  const look = async (link: string, page: string, whole = true) => {
    const was = said.get(link);
    if (was && Date.now() - was.at < SAID_MS && (was.whole || !whole)) return;
    for (const [l, s] of said) if (Date.now() - s.at > 2 * SAID_MS) said.delete(l);
    const asked = { at: Date.now(), ...(whole ? { whole: true as const } : {}) };
    said.set(link, { ...was, ...asked });
    const of = {
      _tag: "add",
      inputs: [input(link)],
      choices: { itemOrList: "item" },
      facts: { page },
    };
    // Whether it is there is a light plan's to say at once, and which profile it gets a whole one's.
    const plans = [true, ...(whole ? [false] : [])].map((light) =>
      channel.call("plan", { of, ...(light ? { light } : {}) }),
    );
    const its = listOf<Obj>(okOf(await plans[0]!)?.["inputs"])[0];
    if (!its) return void said.delete(link);
    const tag = isObj(its["verdict"]) ? its["verdict"]["_tag"] : undefined;
    const verdict: Pick<Said, "verdict"> =
      tag === "in_downloads" || tag === "continues" || tag === "had" ? { verdict: tag } : {};
    const given = said.get(link)?.given;
    said.set(link, { ...asked, ...verdict, ...(given === undefined ? {} : { given }) });
    changed();
    if (!plans[1]) return;
    const line = listOf<Obj>(okOf(await plans[1])?.["planned"])[0]?.["line"];
    const profile =
      isObj(line) && typeof line["profile"] === "string" ? line["profile"] : undefined;
    said.set(link, { ...asked, ...verdict, ...(profile === undefined ? {} : { given: profile }) });
    changed();
    // The button names it.
    if (said.get(link)?.given !== undefined && (await profiles())) changed();
  };
  /** The download a link has: a private tab sees the ordinary windows' too, and they none of its own. */
  const madeOf = (link: string, whose: Whose): Made | undefined => {
    for (const m of [session.of(whose).made, session.of(undefined).made])
      if (Object.hasOwn(m, link)) return m[link];
    return undefined;
  };
  const mark = (link: string, whose: Whose): Mark => {
    if (adding.has(link)) return ready() ? { is: "looking" } : { is: "opening" };
    const made = madeOf(link, whose);
    const t = made && ready() ? tasks.get(made.task) : undefined;
    const its = t ? marked(t) : made?.mark;
    if (its && its.is !== "new")
      return goesOn(its) && ["closed", "stopping", "late"].includes(channel.standing().is)
        ? { is: "closed" }
        : its;
    // A link whose download stopped carries it on, as a new one does.
    const verdict = said.get(link)?.verdict;
    return { is: verdict === "had" ? "had" : verdict === "in_downloads" ? "there" : "new" };
  };

  // ---- Profiles.
  /** `quick`: the quick profiles the person chose in Arroxy on this computer, in their order; none where they chose none. */
  interface Profiles {
    readonly groups: ReadonlyArray<ProfileGroup>;
    readonly quick: ReadonlyArray<string>;
  }
  let known: (Profiles & { readonly at: number }) | undefined;
  const findAll = async (type: string): Promise<ReadonlyArray<Obj> | undefined> => {
    const all: Array<Obj> = [];
    for (let after: unknown; ;) {
      const ok = okOf(
        await channel.call("find", {
          of: { _tag: type, where: {} },
          ...(after === undefined ? {} : { page: { after } }),
        }),
      );
      if (!ok) return undefined;
      all.push(...listOf<Obj>(ok["records"]));
      after = ok["next"];
      if (after === undefined) return all;
    }
  };
  /** The profiles; `anew`: as they are now, for a list that opens. */
  const profiles = async (anew = false): Promise<Profiles | undefined> => {
    if (!anew && known && Date.now() - known.at < PROFILES_MS) return known;
    const [all, groups, device] = await Promise.all([
      findAll("profile"),
      findAll("profile_group"),
      // An older Arroxy refuses it, and then there are none.
      channel.call("get", { ref: { _tag: "device" } }),
    ]);
    if (!all || !groups) return known;
    const spec = okOf(device)?.["spec"];
    type Rec = {
      readonly ref: { readonly key: string };
      readonly order: string;
      readonly group: string;
      readonly state?: string;
      readonly icon?: string;
      readonly builtIn?: string;
      readonly starting?: string;
      readonly spec?: { readonly name?: string };
    };
    const shown = (all as unknown as ReadonlyArray<Rec>).filter((p) => p.state !== "removed");
    const named = (r: Rec | undefined) =>
      typeof r?.spec?.name === "string" ? { name: r.spec.name } : {};
    known = {
      at: Date.now(),
      quick: listOf<string>(isObj(spec) ? spec["quickProfiles"] : undefined),
      groups: inGroups(groups as unknown as ReadonlyArray<Rec>, shown)
        .filter((g) => g.profiles.length > 0)
        .map((g) => ({
          key: g.key,
          ...named(g.group),
          ...(g.group?.starting === undefined ? {} : { starting: g.group.starting }),
          profiles: g.profiles.map((p) => ({
            key: p.ref.key,
            ...named(p),
            ...(p.builtIn === undefined ? {} : { builtIn: p.builtIn }),
            ...(p.icon === undefined ? {} : { icon: p.icon }),
          })),
        })),
    };
    return known;
  };

  // ---- Adding.

  /** Arroxy on its way to ready, opened where it is closed; or why not. */
  const opened = async (): Promise<No | undefined> => {
    const now = channel.standing();
    // Not asked yet, or not there at the last look: the call itself finds out.
    if (now.is !== "closed" && now.is !== "late") return undefined;
    const a = await channel.start();
    return "ok" in a ? undefined : { no: noOf(a, channel.standing()) };
  };
  /** Adds what was pressed for; on a press (`opens`) Arroxy is opened where it is closed. */
  const add = async (what: Obj, from: From, opens: boolean): Promise<Obj | No> => {
    // One key for every try, so a line that broke adds nothing twice.
    const key = crypto.randomUUID();
    const place = await places.of(from.whose, from.tab);
    const payload = {
      ...what,
      facts: {
        ...(isObj(what["facts"]) ? what["facts"] : {}),
        ...(from.page === undefined || from.page === "" ? {} : { page: from.page }),
        ...(from.whose === undefined ? {} : { privately: true }),
        ...place,
      },
    };
    for (let n = 0; ; n++) {
      const no = opens ? await opened() : undefined;
      if (no) return no;
      const a = await channel.call("add", { key, ...payload });
      begun();
      const again =
        "failed" in a &&
        (a.failed === "lost" ||
          // The first look found it closed: now it is known to be.
          (opens && a.failed === "not_ready" && channel.standing().is === "closed"));
      if (again && n < 3) continue;
      return okOf(a) ?? { no: noOf(a, channel.standing()) };
    }
  };
  const choicesOf = (t: Take, alone: boolean): Obj => ({
    ...(alone ? { itemOrList: "item" } : {}),
    ...(t.part === undefined
      ? {}
      : {
          "section.range": {
            from: Math.round(t.part.from * 1000),
            to: Math.round(t.part.to * 1000),
          },
        }),
    ...(t.subtitles === true ? { "extras.subtitles": true } : {}),
  });
  /** A link's download is this one from now on, and is followed. */
  const took = (link: string, task: string, whose: Whose) => {
    const m = session.of(whose);
    const { [link]: _, ...made } = m.made;
    session.keep(whose, {
      made: { ...made, [link]: { task } },
      latest: [task, ...m.latest.filter((x) => x !== task)].slice(0, ROWS),
    });
    followed.add(task);
  };
  const take = async (
    things: ReadonlyArray<Thing>,
    how: Take & {
      readonly from: From;
      /** One video or nothing, whatever the link turns out to hold. */
      readonly oneVideo?: true;
      readonly again?: true;
    },
  ): Promise<{ readonly tasks: ReadonlyArray<string>; readonly skipped: number } | No> => {
    const [first] = things;
    if (!first) return { tasks: [], skipped: 0 };
    const alone = things.length === 1;
    for (const t of things) adding.add(t.link);
    changed();
    const r = await add(
      {
        inputs: things.map((t) => input(t.link)),
        ...(how.profile === undefined ? {} : { profile: how.profile }),
        choices: choicesOf(how, alone && first.kind === "video"),
        ...(how.oneVideo === true ? { facts: { oneVideo: true } } : {}),
        ...(how.again === true ? { again: true } : {}),
      },
      how.from,
      true,
    );
    for (const t of things) adding.delete(t.link);
    if (isNo(r)) {
      changed();
      return r;
    }
    const added = listOf<{ readonly ref: { readonly id: string }; readonly input: number }>(
      r["tasks"],
    );
    for (const [n, t] of added.entries()) {
      const thing = things[t.input];
      if (thing) took(thing.link, t.ref.id, how.from.whose);
      // What is followed shows how far it is; of many, the list does.
      if (n >= ROWS) followed.delete(t.ref.id);
    }
    follow();
    changed();
    const skipped = listOf<Obj>(r["skipped"]);
    if (!added.length)
      // The link carries on a download that is there: that was the press's meaning.
      return said.get(first.link)?.verdict === "continues"
        ? { tasks: [], skipped: 0 }
        : { no: String(skipped[0]?.["code"] ?? "refused") };
    return { tasks: added.map((t) => t.ref.id), skipped: skipped.length };
  };

  // ---- Pressing what a download offers.
  const read = async (id: string): Promise<Task | undefined> => {
    const ok = okOf(await channel.call("get", { ref: { _tag: "task", id } }));
    if (ok?.["_tag"] !== "task") return undefined;
    const t = ok as unknown as Task;
    saw(t);
    return t;
  };
  const offers = (t: Task): ReadonlyArray<Action> => {
    const q = t.state.question;
    return [...(t.actions ?? []), ...(q?.actions ?? []), ...(q?.answer ? [q.answer] : [])];
  };
  /** Sends an action the download offers as it stands; `stale` where it offers it no more. */
  const send = async (
    id: string,
    code: string,
    { slots, params, once, browserGoesOn }: Filled = {},
  ): Promise<No | undefined> => {
    for (let n = 0; ; n++) {
      const known = n === 0 && !once ? tasks.get(id) : undefined;
      const t = known ?? (await read(id));
      const action = t && offers(t).find((a) => a.code === code);
      // What is known of it may be older than what it was told last.
      if (known && !action) continue;
      if (!t || !action) return { no: ready() ? "stale" : channel.standing().is };
      const here = await places.here();
      const a = await channel.call("edit", {
        batch: [
          {
            ref: { _tag: "task", id },
            revision: t.revision,
            patch: {
              press: {
                code,
                ...(action.params === undefined && params === undefined
                  ? {}
                  : { params: { ...action.params, ...params } }),
                ...(slots === undefined ? {} : { slots }),
                ...(browserGoesOn === undefined ? {} : { browserGoesOn }),
                ...here,
              },
            },
          },
        ],
      });
      begun();
      if ("refused" in a && a.refused._tag === "stale") {
        if (!once && n < 2) continue;
        // What it asks by now is the person's to answer.
        await read(id);
        changed();
      }
      const ok = okOf(a);
      if (!ok) return { no: noOf(a, channel.standing()) };
      const [result] = listOf<Obj>(ok["results"]);
      const [skip] = listOf<Obj>(result?.["skipped"]);
      const no = skip && skipOf(skip);
      if (no) return no;
      void read(id).then(changed);
      return undefined;
    }
  };
  /** A person's press of it: Arroxy is opened for it where it is closed. */
  const press = async (id: string, code: string, its?: Filled): Promise<No | undefined> => {
    for (let n = 0; ; n++) {
      const no = (await opened()) ?? (await send(id, code, its));
      // The first look found it closed: now it is known to be.
      if (no?.no === "closed" && channel.standing().is === "closed" && n === 0) continue;
      if (!no && GOES_ON.has(code)) {
        followed.add(id);
        follow();
      }
      return no;
    }
  };

  let wasReady = false;
  channel.onStanding((now) => {
    if (now.is !== "ready") {
      // What is known of a download may be old by the time Arroxy is back.
      tasks.clear();
      active.clear();
    } else if (!wasReady) {
      said.clear();
      known = undefined;
      void recheck();
    }
    wasReady = now.is === "ready";
    changed();
  });
  return {
    /** The downloads someone looks at now: those of links, each as `madeOf` finds it for `whose`, and some by themselves. */
    shown: (links: Iterable<readonly [link: string, whose: Whose]>, ids: Iterable<string>) => {
      looked = new Set([
        ...[...links].flatMap(([l, whose]) => madeOf(l, whose)?.task ?? []),
        ...ids,
      ]);
      follow();
    },
    list,
    downloads,
    look,
    /** The profile Arroxy gives a link, where it says and the profiles were read. */
    given: (link: string) => {
      const key = said.get(link)?.given;
      return known?.groups.flatMap((g) => g.profiles).find((p) => p.key === key);
    },
    mark,
    /** A download, where it is known; `null` once Arroxy has it no more. */
    row: (id: string): Row | null | undefined => {
      const t = tasks.get(id);
      return t ? rowOf(t, marked(t)) : left.has(id) ? null : undefined;
    },
    /** Something of ours goes on, or is looked up. */
    goesOn: (): boolean => followed.size > 0 || active.size > 0 || hears.size > 0,
    linkOf: session.linkOf,
    /** The link a download is for, and how the browser's own words name its file. */
    of: (id: string): { readonly link: string; readonly title: string } | undefined => {
      const t = tasks.get(id);
      const link = session.linkOf(id);
      return t && link !== undefined ? { link, title: rowOf(t).title } : undefined;
    },
    /** What Arroxy calls the download of a link, once it has looked it up. */
    titleOf: (link: string, whose: Whose): string | undefined => {
      const made = madeOf(link, whose);
      return made && tasks.get(made.task)?.summary?.title;
    },
    taskOf: (link: string, whose: Whose): string | undefined => madeOf(link, whose)?.task,
    profiles,
    take,
    press,
    /** How far what goes on is, together; none while nothing does. */
    share: (): number | undefined => {
      const parts = [...new Set([...active, ...followed])].flatMap((id) => {
        const t = tasks.get(id);
        const m = t && marked(t);
        return m?.is === "running"
          ? [{ size: rowOf(t!).total ?? 0, share: m.finishing ? 1 : (m.share ?? 0) }]
          : [];
      });
      if (!parts.length) return undefined;
      const total = parts.reduce((n, p) => n + p.size, 0);
      return total > 0 ? parts.reduce((n, p) => n + p.size * p.share, 0) / total : 0;
    },
    /** Something of ours waits for the person, as far as it was last seen. */
    asks: (): boolean => session.get().waits.length > 0,
    // For the look-up of what a link holds (lookup.ts).
    ready,
    add,
    took: (link: string, task: string, whose: Whose) => {
      took(link, task, whose);
      follow();
    },
    send,
    listen,
    find: async (payload: Obj) => okOf(await channel.call("find", payload)),
    plan: async (payload: Obj) => okOf(await channel.call("plan", payload)),
  };
};
export type Desk = ReturnType<typeof makeDesk>;
