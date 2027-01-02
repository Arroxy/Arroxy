// Takes over the browser's own big downloads, where the person chose that.
//
// There are two copies of such a file, the browser's and Arroxy's, and one rule:
// **a copy is let go only once the other is whole,** of the size the browser
// named as it began.  That the other goes on, or has part, lets nothing go, since
// it may still break, or come back as a page where its link worked once.
// What is kept of each download (`Kept.is`) says how the browser's stands:
//
// |         | the browser's      | Arroxy's       | goes on to                                |
// |---------|--------------------|----------------|-------------------------------------------|
// | `look`  | untouched          | none: it looks | `held` once it found that very file, else |
// |         |                    | at the link    | nothing is kept                           |
// | `held`  | waits, paused      | goes on        | `back` if Arroxy's fails, is stuck or     |
// |         |                    |                | shut, or by the person; `ended` if it     |
// |         |                    |                | can't go on, or was cancelled             |
// | `back`  | goes on            | paused         | `ended` if it breaks or comes as          |
// |         |                    |                | something of another size                 |
// | `ended` | ended without the  | goes on, alone | the end; `back` by a press (`toBrowser`)  |
// |         | file               |                |                                           |
// | `whole` | has the file       | goes           | the end                                   |
//
// From any of them: Arroxy's whole, the browser's goes and nothing is kept; the
// browser's whole, `whole`.  What Arroxy is still to be told of its own (`tell`)
// waits until it is open, and where it was seen shut, until something else of the
// extension's, or of the browser's download, asks for it: only the line says that it
// opened, and that isn't held for it.  Until then Arroxy's stays as it is, such as
// paused, with its own Resume.
//
// As Chrome is closed it cancels what goes on or waits, and throws its part away,
// just as if the person had.  So a cancel first seen after the browser began anew
// is no word of the person's: the browser's `ended`, and Arroxy's goes on.  One
// that Chrome was killed with is only broken, and may go on.
//
// Callers can rely on besides:
// - **Firefox's is the exception:** a paused one may not go on there, so it
//   goes on beside Arroxy's until the core says that has part of the file, and
//   is cancelled then.  From there Arroxy's is the only one, and only a whole
//   new one of the browser's lets it go.  After a restart it goes on there as
//   another download, which nothing kept here tells from a stranger's: the file
//   may then come twice.
// - **The core judges, never this,** whether Arroxy has the same file, part of
//   it or all (`TaskRecord.tookOver`).
// - **What the person does stands:** one they let go on or paused themselves
//   isn't told otherwise, and one they cancelled in the browser ends there
//   alone; only a look goes with it.
// - **Off is off:** the browser's go on and its permission goes back at once,
//   whatever Arroxy does meanwhile.
// - **Arroxy is never opened for it,** and nothing is said of a file that
//   stays with the browser.
//
// Each download has one queue of steps, and a step does the one thing that
// what it sees then calls for.  Whatever happens only asks for a step, so no
// two act on a download at once, and one too many does nothing.  Arroxy is told
// beside the queue: however slow it answers, the browser's waits for nothing.

import type { Browser, Item, Permissions } from "../browser.ts";
import { type Channel, isComing } from "../channel.ts";
import type { BigFiles } from "../kinds.ts";
import type { Alarms } from "./alarms.ts";
import { endingOf, lastOf, mayTake, standsAs } from "./bigFiles.ts";
import { type Desk, isNo, isObj, listOf, type No } from "./desk.ts";
import { linkFrom } from "./doors.ts";
import { markOf, type Task } from "./marks.ts";

/** How long Arroxy may hold the browser's with no part of its own. */
export const PART_MS = 30_000;
/** How often, and how many times, a download is looked at that the browser doesn't say enough of yet. */
const AGAIN_MS = 500;
const LOOKS = 40;
/** How many may be on their way to Arroxy at once; the browser keeps one that comes while so many are. */
const MOST = 4;
const KEY = "taking";
/** What the browser's run is called, in its own memory. */
const RUN = "takingRun";
/** Kept while it is turned off and the permission is still to go back. */
const LEAVING = "leavesDownloads";

/** What must outlive the background, with no address in it. */
interface Kept {
  /**
   * The browser's run it was last looked at in, and when the browser began it.
   * Within a run its id alone says which it is, as Firefox's family gives it a new
   * time each time it goes on; over two, that family gives its id to another.
   */
  readonly run: string;
  readonly began: string;
  /** The whole file's bytes, as the browser named them then. */
  readonly size: number;
  /** Arroxy's download; none until it answered the add. */
  readonly task?: string;
  /** How the browser's stands: see the table above. */
  readonly is: "look" | "held" | "back" | "ended" | "whole";
  /** What Arroxy is still to be told of its own: to go on, to pause, or that it goes. */
  readonly tell?: Tell;
  /** Why it is to pause, which its row then says. */
  readonly why?: "turned_off" | "given_back";
  /** The person was told that it is Arroxy's, which has had part of it. */
  readonly told?: true;
}
type Tell = "go" | "pause" | "leave";
/** How the browser's stands; `blind`: it doesn't let us look. */
type Stands = ReturnType<typeof standsAs> | "blind";
/** How Arroxy's stands. */
type Its =
  /** Not known now, as while Arroxy is closed. */
  | "unknown"
  /** It has none. */
  | "none"
  /** It looks at the link yet, found the file there, or found that it isn't. */
  | "looking"
  | "found"
  | "other"
  /** It goes on, or stands still as the person had it. */
  | "works"
  /** It waits for the person or for its site, or it failed. */
  | "stuck"
  | "whole";

export interface TakeoverDeps {
  /** Read anew each time: it appears once the person allows it. */
  readonly downloads: () => Browser["downloads"];
  readonly permissions: Browser["permissions"];
  /** What the browser has to allow for it. */
  readonly wants: Permissions;
  readonly alarms: Alarms;
  readonly area: Browser["storage"]["local"];
  /** What goes with the browser as it is closed. */
  readonly memory: Browser["storage"]["session"];
  /** Whether a paused download surely goes on: in Chrome's family. */
  readonly pauses: boolean;
  readonly settings: () => BigFiles;
  readonly settingsReady: Promise<unknown>;
  readonly channel: Channel;
  readonly desk: Pick<Desk, "add" | "send" | "took">;
  /** Hears of each download that is Arroxy's from now on; `page`, where it was pressed, if the browser says. */
  readonly took: (t: Task, page: string | undefined) => void;
  /** What `lost` or `mayReturn` says may have changed. */
  readonly changed: () => void;
}

const itsOf = (t: Task): Its => {
  const { _tag, question: q } = t.state;
  if (t.tookOver === "whole") return "whole";
  // One that ended with something else has no copy of this file.
  if (_tag === "done" || _tag === "cancelled") return "none";
  const waits = ["person", "waits"].includes(markOf(t).is);
  if (!q) return waits || _tag === "failed" ? "stuck" : "works";
  if (q.pending) return waits ? "other" : "looking";
  // As it found it, Arroxy would go on with that very file: of its choices, which a
  // look-up all shows, nothing is the person's alone, as a list's entries are.
  return t.tookOver !== undefined &&
    [...(q.actions ?? []), ...(q.answer ? [q.answer] : [])].some((a) => a.code === "accept") &&
    (q.prompts ?? []).every((p) => p._tag === "choice")
    ? "found"
    : "other";
};

export const makeTakeover = (d: TakeoverDeps) => {
  const kept = new Map<number, Kept>();
  /** The downloads looked at until the browser says enough of them. */
  const seeing = new Set<number>();
  /** Those whose add has no answer yet. */
  const adding = new Set<number>();
  /** Until when each may wait for Arroxy's part. */
  const ends = new Map<number, number>();
  /** The browser's run: from its start until it is closed. */
  let run = "";
  let allowed = false;
  /** Turned off: the permission goes back once the browser was told. */
  let leaving = false;
  const ready = () => d.channel.standing().is === "ready";
  /** It isn't there, nor on its way. */
  const isShut = () => !ready() && !isComing(d.channel.standing());
  /** It was, as far as was seen, so it isn't asked again and again what it is owed. */
  let sawShut = false;
  const on = () => allowed && d.settings().on;

  const keep = (id: number, k: Kept | undefined) => {
    if (k) kept.set(id, k);
    else kept.delete(id);
    return d.area.set({ [KEY]: Object.fromEntries(kept) });
  };
  /** The download as the browser has it, none if it has it no more, or `blind` where it doesn't let us look. */
  const look = async (id: number): Promise<Item | undefined | "blind"> => {
    try {
      const b = d.downloads();
      return b ? (await b.search({ id }))[0] : "blind";
    } catch {
      return "blind";
    }
  };
  /** Whether the browser did it. */
  const did = async (f: (b: NonNullable<Browser["downloads"]>) => Promise<unknown>) => {
    const b = d.downloads();
    if (!b) return false;
    try {
      await f(b);
      return true;
    } catch {
      return false;
    }
  };

  // ---- What Arroxy says of its downloads, in one watch.
  const tasks = new Map<string, Task>();
  const gone = new Set<string>();
  const taskOf = ({ task }: Kept): Task | undefined =>
    task !== undefined && ready() && !gone.has(task) ? tasks.get(task) : undefined;
  const its = (id: number, k: Kept): Its => {
    if (adding.has(id)) return "unknown";
    if (k.task === undefined || gone.has(k.task)) return "none";
    const t = taskOf(k);
    return t ? itsOf(t) : "unknown";
  };
  let watched = { key: "", stop: () => {} };
  /** How the browser's stood when it was last looked at. */
  const seen = new Map<number, Stands>();
  /** Whether it can't go on by itself: the line, and the alarm, are there for it. */
  const isBusy = ([id, k]: readonly [number, Kept]) =>
    k.is === "look" ||
    (k.is === "held" && seen.get(id) !== "blind") ||
    (k.tell !== undefined && !sawShut);
  const watch = () => {
    const ids = [...kept]
      .filter(
        ([id, k]) =>
          isBusy([id, k]) ||
          // Not for more than that is Arroxy asked again, and what failed may stand so for weeks.
          (ready() && (k.is === "held" || (k.is === "ended" && its(id, k) !== "stuck"))),
      )
      .flatMap(([, k]) => k.task ?? [])
      .sort();
    const key = ids.join(" ");
    if (key === watched.key) return;
    watched.stop();
    let unseen = new Set(ids);
    const hear = (e: unknown) => {
      if (!isObj(e)) return;
      if (e["_tag"] === "reset") unseen = new Set(ids);
      const t = e["_tag"] === "record" ? (e["record"] as Task) : undefined;
      if (t) {
        unseen.delete(t.ref.id);
        gone.delete(t.ref.id);
        tasks.set(t.ref.id, t);
      }
      const left =
        e["_tag"] === "left" && isObj(e["ref"])
          ? [String(e["ref"]["id"])]
          : e["_tag"] === "live"
            ? [...unseen]
            : [];
      for (const task of left) gone.add(task);
      const news = new Set([...left, ...(t ? [t.ref.id] : [])]);
      for (const [id, k] of kept) if (k.task !== undefined && news.has(k.task)) void step(id);
    };
    watched = {
      key,
      stop: ids.length ? d.channel.watch({ of: { _tag: "task", where: { ids } } }, hear) : () => {},
    };
  };

  // ---- Telling Arroxy.

  /** Those it is being told of, and what it was told last. */
  const telling = new Set<number>();
  const answered = new Map<number, Tell>();
  /** `code` as Arroxy took it; none where it couldn't be told. */
  const send = async (k: Kept & { readonly task: string }, code: string) => {
    const more = code === "pause" ? { browserGoesOn: k.why ?? "given_back" } : {};
    const no = await d.desk.send(k.task, code, more);
    if (!no) return "done";
    // What it offers no more needs no telling.
    return no.no === "stale" ? "stale" : ready() ? "refused" : undefined;
  };
  const SENDS: { readonly [t in Tell]: ReadonlyArray<string> } = {
    go: ["accept", "resume"],
    pause: ["pause"],
    // What it only looked at goes, what it began is cancelled.
    leave: ["discard", "cancel"],
  };
  const tell = (id: number, k: Kept) => {
    const { tell: what, task } = k;
    if (what === undefined || task === undefined || telling.has(id) || !ready()) return;
    telling.add(id);
    void (async () => {
      let took: string | undefined = "stale";
      for (const code of SENDS[what]) {
        if (took !== "stale") break;
        took = await send({ ...k, task }, code);
      }
      telling.delete(id);
      // It wouldn't now: it is told again.
      if (took === "refused") return again(id);
      if (took !== undefined) answered.set(id, what);
      await step(id);
    })();
  };
  /** It is Arroxy's: the person is told once. */
  const isArroxys = async (id: number, k: Kept, i?: Item): Promise<Kept> => {
    const t = taskOf(k);
    if (k.told || !t || (t.tookOver !== "has_part" && t.tookOver !== "whole")) return k;
    d.desk.took(i ? lastOf(i) : (t.input?.url ?? ""), t.ref.id, undefined);
    d.took(t, i?.referrer || undefined);
    const now = { ...k, told: true } as const;
    await keep(id, now);
    return now;
  };

  // ---- One step of one download.

  /** Goes on as `k`, whose Arroxy is told what `k` owes it. */
  const goesAs = async (id: number, k: Kept): Promise<void> => {
    await keep(id, k);
    tell(id, k);
  };
  const isUnsafe = (i: Item | undefined) => i !== undefined && i.danger !== "safe";
  const looks = async (
    id: number,
    k: Kept,
    a: Its,
    i: Item | undefined,
    b: Stands,
  ): Promise<void> => {
    // Its line went, and Arroxy forgets a look with it.
    if (a === "unknown" && !adding.has(id) && !ready()) return void (await keep(id, undefined));
    const stays = b === "goes" || b === "waits";
    const wanted = on() && b !== "cancelled" && !(stays && isUnsafe(i));
    if (a === "unknown" || (a === "looking" && wanted)) return;
    if (a === "found" && wanted) {
      // Paused by the person: it is their turn.
      if (b === "waits") return;
      await keep(id, { ...k, is: "held", tell: "go" });
      waits(id, PART_MS);
      if (d.pauses) await did((x) => x.pause(id));
      return act(id);
    }
    if (a !== "none" && k.task !== undefined) void d.desk.send(k.task, "discard").catch(() => {});
    await keep(id, undefined);
  };
  const held = async (
    id: number,
    k: Kept,
    a: Its,
    i: Item | undefined,
    b: Stands,
  ): Promise<void> => {
    // Nothing can be told to go on there.
    if (b === "blind") return tell(id, k);
    // Cancelled, by us in Firefox's family or as the person tidied up, or broken: Arroxy's goes on.
    if (b === "cancelled" || b === "gone" || (b === "broken" && !d.pauses))
      return goesAs(id, { ...k, is: "ended" });
    const t = taskOf(k);
    // One the person paused in Arroxy waits for them.
    const isPaused = t !== undefined && markOf(t).is === "paused";
    const late = d.pauses && !k.told && !isPaused && Date.now() >= (ends.get(id) ?? 0);
    const helps = a === "found" || a === "works" || (a === "unknown" && !(d.pauses && isShut()));
    if (
      on() &&
      helps &&
      !late &&
      !isUnsafe(i) &&
      // The person let it go on, or paused it, themselves.
      (d.pauses ? b !== "goes" : b !== "waits")
    ) {
      if (d.pauses || !k.told || a !== "works" || isPaused) return tell(id, k);
      await did((x) => x.cancel(id));
      if ((await stands(id, k))[1] === "goes") return again(id);
      return act(id);
    }
    // Refused, it can't go on, or the browser lets us no more: only another look tells.
    if (d.pauses && b !== "goes" && !(await did((x) => x.resume(id)))) return again(id);
    return goesAs(id, {
      ...k,
      is: "back",
      tell: "pause",
      why: d.settings().on ? "given_back" : "turned_off",
    });
  };
  const back = async (
    id: number,
    k: Kept,
    a: Its,
    _: Item | undefined,
    b: Stands,
  ): Promise<void> => {
    if (b === "gone" || b === "broken") return goesAs(id, { ...k, is: "ended", tell: "go" });
    const isLast = b === "cancelled" || (b === "blind" && !d.settings().on);
    if (a === "none" || (isLast && k.tell === undefined)) return void (await keep(id, undefined));
    tell(id, k);
  };
  const ended = async (
    id: number,
    k: Kept,
    a: Its,
    i: Item | undefined,
    b: Stands,
  ): Promise<void> => {
    const noWay = b === "blind" ? !d.settings().on : !i || !on();
    if (a === "none" || (noWay && k.tell === undefined)) return void (await keep(id, undefined));
    tell(id, k);
  };
  /** The browser's download `k` is of, and how it stands. */
  const stands = async (id: number, k: Kept): Promise<[Item | undefined, Stands]> => {
    const found = await look(id);
    const isSame = found !== "blind" && (k.run === run || found?.startTime === k.began);
    const i = isSame ? found : undefined;
    const how = found === "blind" ? found : standsAs(i, k.size);
    const b = how === "cancelled" && k.run !== run ? "gone" : how;
    seen.set(id, b);
    return [i, b];
  };
  const act = async (id: number): Promise<void> => {
    let k = kept.get(id);
    if (!k) return;
    const took = answered.get(id);
    answered.delete(id);
    if (took !== undefined && took === k.tell) {
      if (took === "leave") return void (await keep(id, undefined));
      const { tell: _, ...paid } = k;
      await keep(id, (k = paid));
    }
    let [i, b] = await stands(id, k);
    const a = its(id, k);
    if (b !== "blind" && k.run !== run) {
      k = { ...k, run };
      // That one is gone is kept with what comes of it alone: stopped between the
      // two, a cancel of the browser's own would read as the person's.
      if (b !== "gone") await keep(id, k);
    }
    if (k.is === "held" || k.is === "ended") k = await isArroxys(id, k, i);
    if (k.is === "whole" || b === "whole") {
      if (a === "none") return void (await keep(id, undefined));
      return goesAs(id, { ...k, is: "whole", tell: "leave" });
    }
    if (a === "whole" && b !== "blind") {
      // Chrome's family cancels none that broke, and says that it did.
      if (b === "goes" || b === "waits") {
        await did((x) => x.cancel(id));
        [i, b] = await stands(id, k);
        if (b !== "cancelled" && b !== "gone") return again(id);
      }
      if (i && i.state !== "complete") await did((x) => x.erase({ id }));
      return void (await keep(id, undefined));
    }
    await { look: looks, held, back, ended }[k.is](id, k, a, i, b);
  };

  // ---- The queues.
  const queues = new Map<number, Promise<unknown>>();
  const queued = new Map<number, Promise<unknown>>();
  /** Does `f` with a download after what was asked of it before. */
  const inTurn = <T>(id: number, f: () => Promise<T>): Promise<T> => {
    const p = (queues.get(id) ?? Promise.resolve()).then(f);
    queues.set(
      id,
      p.catch(() => {}),
    );
    return p;
  };
  /** A step of it, after those before; one that waits already does for two. */
  const step = (id: number): Promise<unknown> => {
    const has = queued.get(id);
    if (has) return has;
    const p = inTurn(id, () => {
      queued.delete(id);
      return act(id);
    })
      .catch(() => {})
      .then(rest);
    queued.set(id, p);
    return p;
  };
  const all = () => Promise.all([...kept.keys()].map(step));
  const tries = new Map<number, number>();
  /** Looks again in a moment, and past a few times as the alarm rings. */
  const again = (id: number) => {
    const n = (tries.get(id) ?? 0) + 1;
    tries.set(id, n);
    if (n <= LOOKS) setTimeout(() => void step(id), AGAIN_MS);
  };
  const waits = (id: number, ms: number) => {
    ends.set(id, Date.now() + ms);
    setTimeout(() => void step(id), ms);
  };

  /** Whether the alarm is known to ring. */
  let rings = false;
  const ring = () => {
    if (!rings) alarm.every(1);
    rings = true;
  };
  let release: (() => void) | undefined;
  /** What goes with what is kept now: the line, the watch, the alarm and the permission. */
  const rest = async (): Promise<void> => {
    for (const m of [ends, tries, queues, answered, seen])
      for (const id of m.keys()) if (!kept.has(id)) m.delete(id);
    const isOneBusy = [...kept].some(isBusy);
    if (isOneBusy) release ??= d.channel.hold();
    else {
      release?.();
      release = undefined;
    }
    watch();
    if (allowed && isOneBusy) ring();
    else if (rings) {
      rings = false;
      alarm.stop();
    }
    if (leaving && ![...kept.values()].some((k) => k.is === "held")) {
      leaving = false;
      if (!d.settings().on) await d.permissions.remove(d.wants).catch(() => false);
      await d.area.set({ [LEAVING]: false });
    }
    d.changed();
  };

  // ---- A download the browser begins.

  const offer = async (i: Item): Promise<void> => {
    const { id } = i;
    const [url, page] = [linkFrom(lastOf(i)), linkFrom(i.referrer)];
    if (url === undefined || kept.has(id)) return;
    const onTheWay = [...kept.values()].filter(
      (k) => k.is === "look" || (k.is === "held" && !k.told),
    );
    if (onTheWay.length >= MOST) return;
    adding.add(id);
    await keep(id, { run, began: i.startTime, size: i.totalBytes, is: "look" });
    await rest();
    const ending = endingOf(i);
    const r: object | No = await d.desk
      .add(
        {
          inputs: [{ _tag: "link", url }],
          choices: { "*": "ask" },
          facts: {
            lookUp: true,
            tookOver: true,
            browserFile: { size: i.totalBytes, ...(ending === undefined ? {} : { ending }) },
          },
        },
        { ...(page === undefined ? {} : { page }), whose: undefined },
        false,
      )
      .catch(() => ({ no: "failed" }));
    const [t] = isNo(r)
      ? []
      : listOf<{ readonly ref: { readonly id: string } }>((r as { tasks?: unknown }).tasks);
    await inTurn(id, async () => {
      const k = kept.get(id);
      if (k && t) await keep(id, { ...k, task: t.ref.id });
      adding.delete(id);
    });
    await step(id);
  };
  const consider = async (id: number): Promise<void> => {
    await started;
    if (seeing.has(id) || kept.has(id)) return;
    seeing.add(id);
    try {
      for (let n = 0; n < LOOKS && on(); n++) {
        const i = await look(id);
        const may = i && i !== "blind" ? mayTake(i, d.settings()) : "no";
        if (may === "no") return;
        if (may === "yes") return void offer(i as Item).catch(() => {});
        await new Promise((done) => setTimeout(done, AGAIN_MS));
      }
    } finally {
      seeing.delete(id);
    }
  };
  const created = (i: Item) => void consider(i.id);
  const changedOne = (c: { readonly id: number; readonly filename?: unknown }) => {
    if (kept.has(c.id)) {
      // Something became of it: Arroxy may be open by now.
      sawShut = isShut();
      void step(c.id);
    }
    // Its name came late: the person was asked where to put it.
    else if (c.filename !== undefined) void consider(c.id);
  };
  const listen = () => {
    const b = d.downloads();
    // Twice is as once: the same two each time.
    b?.onCreated.addListener(created);
    b?.onChanged.addListener(changedOne);
  };

  /** Goes by what the browser allows now. */
  const permitted = async () => {
    allowed = await d.permissions.contains(d.wants).catch(() => false);
    listen();
    await all();
    await rest();
  };
  const started = (async () => {
    await d.settingsReady;
    allowed = await d.permissions.contains(d.wants).catch(() => false);
    const { [RUN]: name } = await d.memory.get(RUN).catch(() => ({}) as { [k: string]: unknown });
    run = typeof name === "string" ? name : crypto.randomUUID();
    await d.memory.set({ [RUN]: run }).catch(() => {});
    const { [KEY]: was, [LEAVING]: leaves } = await d.area
      .get([KEY, LEAVING])
      .catch(() => ({}) as { [k: string]: unknown });
    leaving = leaves === true && !d.settings().on;
    if (isObj(was))
      for (const [n, k] of Object.entries(was)) {
        if (!isObj(k)) continue;
        const id = Number(n);
        kept.set(id, k as never);
        if (k["is"] === "held") waits(id, PART_MS);
      }
    void all().then(rest);
  })();
  listen();
  const later = (f: () => Promise<unknown>) => void started.then(f).catch(() => {});
  d.permissions.onAdded.addListener(() => later(permitted));
  d.permissions.onRemoved.addListener(() => later(permitted));
  d.channel.onStanding(() => {
    if (ready()) sawShut = false;
    else tasks.clear();
    if (isShut()) sawShut = true;
    later(async () => {
      await all();
      await rest();
    });
  });
  // It rings on until it is cleared, by itself, since a stop may come at any moment.
  const alarm = d.alarms.of("taking", () => {
    rings = true;
    later(all);
  });

  const endedOf = (task: string) =>
    [...kept].find(([, k]) => k.task === task && k.is === "ended" && !k.tell);
  return {
    /** The choice changed: turned off, the browser's go on and its permission goes back. */
    chosen: async () => {
      const isOff = !d.settings().on;
      // Stopped from here on, it is woken to see to it.
      if (isOff) ring();
      await Promise.all([started, d.area.set({ [LEAVING]: isOff })]);
      leaving = isOff;
      await permitted();
    },
    /** What the browser took back: big files stay with it, and one may be `paused` there still. */
    lost: (): "stays" | "paused" | undefined =>
      !d.settings().on || allowed
        ? undefined
        : d.pauses && [...kept.values()].some((k) => k.is === "held")
          ? "paused"
          : "stays",
    /** Whether the browser can still download what Arroxy's download `task` is of. */
    mayReturn: (task: string): boolean => on() && endedOf(task) !== undefined,
    /** Has the browser download it anew, beside Arroxy's until it is whole; on a person's press. */
    toBrowser: async (task: string): Promise<No | undefined> => {
      const [id] = endedOf(task) ?? [];
      if (id === undefined) return { no: "stale" };
      return inTurn(id, async () => {
        const k = kept.get(id);
        const [i] = k ? await stands(id, k) : [];
        if (!k || !i) return { no: "stale" };
        let anew: number | undefined;
        await did(async (b) => (anew = await b.download({ url: i.url })));
        const now = anew === undefined ? undefined : await look(anew);
        if (anew === undefined || !now || now === "blind") return { no: "failed" };
        await keep(anew, {
          ...k,
          run,
          began: now.startTime,
          is: "back",
          tell: "pause",
          why: "given_back",
        });
        await keep(id, undefined);
        if (i.state === "interrupted") await did((b) => b.erase({ id }));
        void step(anew);
        return undefined;
      });
    },
  };
};
export type Takeover = ReturnType<typeof makeTakeover>;
