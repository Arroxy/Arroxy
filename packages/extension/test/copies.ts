// A made-up browser and a made-up Arroxy, with one file that both may download:
// what the takeover is tried against, since no real two fail on cue.  What the
// browser says of a download, and does to one as it quits, is modelled on what
// Chromium 156 and Firefox 153 ESR did with a small extension on 1 January 2027.
//
// Both hold the one rule themselves, whatever a test does: a copy the extension
// let go of while the other wasn't whole is in `lost`.

import { expect, vi } from "vitest";
import { makeAlarms } from "../src/background/alarms.ts";
import { makeDesk } from "../src/background/desk.ts";
import { openSession } from "../src/background/session.ts";
import { downloadsOf } from "../src/background/settings.ts";
import { makeTakeover, type Takeover } from "../src/background/takeover.ts";
import type { Browser, Item } from "../src/browser.ts";
import type { Channel, Standing } from "../src/channel.ts";
import type { BigFiles } from "../src/kinds.ts";

export const SIZE = 80_000_000;
export const LINK = "https://kites.example/plans.zip";
/** How long each takes for the whole file. */
const BROWSERS_MS = 200_000;
const ARROXYS_MS = 120_000;
/** A page of the site's in the file's place. */
const PAGE = 5_000;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Obj = { readonly [k: string]: unknown };
export interface Ways {
  /** Firefox's family: a paused download may not go on. */
  readonly firefox?: boolean;
  readonly item?: Partial<Item>;
  readonly big?: Partial<BigFiles>;
  readonly is?: Standing["is"];
  /** What Arroxy finds behind the link: `sign_in` asks the person, as for their sign-in. */
  readonly finds?: "same" | "other" | "several" | "failed" | "sign_in" | "nothing" | "refused";
  /** What becomes of its download once it is begun. */
  readonly gets?: "part" | "fails" | "nothing";
  /** How long Arroxy takes for an answer, from the start. */
  readonly slow?: number;
  /** What the browser gets as it goes on with a broken one. */
  readonly resumes?: "goes" | "refuses" | "dies" | "page";
}
interface Copy extends Mutable<Item> {
  /** What was behind the link as it began, or a page since. */
  holds: "file" | "page";
  /** How far it is, as a time, and since when it goes on. */
  had: number;
  since: number | undefined;
  /** It breaks a moment after it goes on again. */
  dies?: true;
  /** It was told to go on, by the extension or by the person, and not held since. */
  letGo?: true;
}
type Phase =
  | "looking"
  | "asks"
  | "other"
  | "works"
  | "paused"
  | "stuck"
  | "failed"
  | "done"
  | "gone";
interface Its {
  phase: Phase;
  finds: NonNullable<Ways["finds"]>;
  part: boolean;
  begun: boolean;
  had: number;
  since: number | undefined;
  /** How much had been asked when it stopped going on. */
  left?: number;
}
const action = (code: string) => ({ code });
/** A hold that the person ends, as the core asks before it uses their sign-in. */
const signIn = {
  _tag: "held",
  hold: {
    code: "sign_in",
    params: { site: "kites.example", why: "ask_first", tried: [] },
    movedBy: "person",
  },
};
const LOOKS: ReadonlySet<Phase> = new Set(["looking", "asks", "other"]);

export class World {
  readonly items = new Map<number, Copy>();
  readonly tasks = new Map<string, Its>();
  /** What the extension asked of the browser. */
  readonly did: Array<string> = [];
  readonly pressed: Array<string> = [];
  readonly adds: Array<Obj> = [];
  readonly told: Array<string> = [];
  /** Why each of Arroxy's was paused for the browser's. */
  readonly why: Array<unknown> = [];
  /** What the extension let go of while the other wasn't whole. */
  readonly lost: Array<string> = [];
  /** What the person stopped: nothing has to go on for them. */
  readonly stopped = new Set<"browser's" | "Arroxy's">();
  /** Chrome threw its own away as it quit, as it does with each that hadn't ended. */
  threwAway = false;
  /** Firefox went on with it after a restart as another download. */
  isAnother = false;
  /** What ended for good by itself. */
  readonly ended = new Set<"browser's" | "Arroxy's">();
  /** How Arroxy is, and how it is as far as the extension knows, while it asks. */
  arroxy: Standing["is"];
  standing: Standing;
  big: BigFiles;
  permitted = true;
  takeover!: Takeover;
  /** Called at each thing asked of the browser or of Arroxy, before and after it is done. */
  at: () => void = () => {};
  /** How many things were asked so far. */
  asked = 0;
  /** How long Arroxy takes for an answer. */
  slow = 0;
  /** How many of the next things Arroxy is told it refuses. */
  refuses = 0;
  /** How often the line to Arroxy was opened. */
  opened = 0;
  /** What uses the line now, and what ends it half a minute after nothing does. */
  holds = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private life = 0;
  private readonly kept: { [k: string]: unknown } = {};
  /** What lies in the browser's memory until it is closed. */
  private memory: { [k: string]: unknown } = {};
  private rings: ReturnType<typeof setInterval> | undefined;
  private created: Array<(i: Item) => void> = [];
  private changedOnes: Array<(c: { readonly id: number }) => void> = [];
  private stands: Array<(s: Standing) => void> = [];
  private permission: Array<() => void> = [];
  private alarms: Array<(a: { readonly name: string }) => void> = [];
  private watches = new Map<(e: unknown) => void, ReadonlyArray<string>>();
  readonly ways: Ways;

  constructor(ways: Ways = {}) {
    this.ways = ways;
    this.arroxy = ways.is ?? "ready";
    this.standing = { is: "unknown" };
    this.slow = ways.slow ?? 0;
    this.big = { on: true, from: 50_000_000, not: ["left.example"], ...ways.big };
    this.start();
  }

  // ---- The browser.

  /** It begins a download, which the extension hears of. */
  begins(over: Partial<Item> = {}): number {
    const id = 7 + this.items.size;
    const now: Copy = {
      id,
      url: LINK,
      ...(this.ways.firefox ? {} : { finalUrl: LINK }),
      referrer: "https://kites.example/plans",
      mime: "application/zip",
      filename: "/home/a/Downloads/plans.zip",
      state: "in_progress",
      paused: false,
      canResume: false,
      exists: true,
      danger: "safe",
      incognito: false,
      bytesReceived: 1_000_000,
      totalBytes: SIZE,
      fileSize: SIZE,
      startTime: new Date(Date.now() + id).toISOString(),
      holds: "file",
      had: 0,
      since: undefined,
      ...this.ways.item,
      ...over,
    };
    this.items.set(id, now);
    this.moves(now);
    this.wake();
    for (const f of this.created) f(this.said(now));
    return id;
  }
  private said({ holds: _h, had: _b, since: _s, dies: _d, letGo: _l, ...i }: Copy): Item {
    return { ...i };
  }
  /** It goes on from where it was, to its end. */
  private moves(i: Copy) {
    const since = (i.since = Date.now());
    const needs = i.dies ? 1_000 : i.holds === "page" ? 1_000 : BROWSERS_MS - i.had;
    setTimeout(() => {
      if (i.since !== since) return;
      if (i.dies) return this.breaks(i, true);
      this.change(i, { state: "complete", canResume: false });
    }, needs);
  }
  private change(i: Copy, p: Partial<Copy>) {
    const was = i.since;
    if (was !== undefined) i.had += Date.now() - was;
    Object.assign(i, p);
    i.since = undefined;
    if (i.state === "in_progress" && !i.paused) this.moves(i);
    this.wake();
    for (const f of this.changedOnes) f({ id: i.id });
  }
  /** The browser's newest download of the file. */
  get item(): Copy | undefined {
    return [...this.items.values()].at(-1);
  }
  private halfway(i = this.item): Copy | undefined {
    return i?.state === "in_progress" ? i : undefined;
  }
  /** Its connection ends, `forGood` where the site lets it in no more. */
  breaks(i = this.item, forGood = false) {
    if (!i || !this.halfway(i)) return;
    if (forGood) this.ended.add("browser's");
    this.change(i, {
      state: "interrupted",
      paused: false,
      error: "SERVER_FAILED",
      canResume: !forGood,
    });
  }
  /** It ends before its end, which Firefox takes for a whole one. */
  endsShort() {
    const i = this.halfway();
    if (!i || i.paused) return;
    this.ended.add("browser's");
    this.change(i, {
      state: "complete",
      canResume: false,
      holds: "page",
      fileSize: SIZE - 1_000,
    });
  }
  /** A virus check takes its file away as it ends. */
  isTakenAway() {
    const i = this.halfway();
    if (!i || i.paused) return;
    this.ended.add("browser's");
    this.change(i, {
      state: "complete",
      canResume: false,
      holds: "page",
      // Firefox looks as it ends, Chrome when it is asked.
      ...(this.ways.firefox ? { fileSize: 0 } : { exists: false }),
    });
  }
  /** The person pauses, resumes or cancels it in the browser. */
  pauses() {
    const i = this.halfway();
    if (!i || i.paused) return;
    this.stopped.add("browser's");
    this.change(
      i,
      this.ways.firefox
        ? { state: "interrupted", paused: true, error: "USER_CANCELED", canResume: true }
        : { paused: true, canResume: true },
    );
  }
  resumes() {
    const i = this.item;
    if (!i || i.state === "complete" || !(i.paused || i.canResume)) return;
    this.stopped.delete("browser's");
    try {
      this.goesOn(i);
    } catch {
      // Its site lets it in no more.
    }
  }
  cancels() {
    const i = this.item;
    // One that Firefox paused says the same, but may go on.
    const isOver = i?.error === "USER_CANCELED" && i.canResume !== true;
    if (!i || i.state === "complete" || isOver) return;
    if (this.cancelled(i)) this.stopped.add("browser's");
  }
  /** Chrome leaves one that broke as it is, and says that it was done. */
  private cancelled(i: Copy): boolean {
    if (!this.ways.firefox && i.state === "interrupted") return false;
    this.change(i, {
      state: "interrupted",
      paused: false,
      error: "USER_CANCELED",
      canResume: false,
    });
    return true;
  }
  flags() {
    const i = this.halfway();
    if (i) this.change(i, { danger: "file" });
  }
  private goesOn(i: Copy) {
    i.letGo = true;
    const broken = i.state === "interrupted" && i.error !== "USER_CANCELED";
    const how = broken ? (this.ways.resumes ?? "goes") : "goes";
    if (how === "refuses") {
      this.ended.add("browser's");
      this.change(i, { canResume: false });
      throw new Error("refused");
    }
    if (how === "page") this.ended.add("browser's");
    this.change(i, {
      state: "in_progress",
      paused: false,
      error: null,
      canResume: false,
      ...(this.ways.firefox ? { startTime: this.startsAnew(i) } : {}),
      ...(how === "dies" ? { dies: true as const } : {}),
      ...(how === "page"
        ? { holds: "page" as const, had: 0, totalBytes: PAGE, fileSize: PAGE }
        : {}),
    });
  }
  /** Firefox gives one that goes on again a new time. */
  private startsAnew(i: Copy): string {
    return new Date(Date.now() + i.id + 500).toISOString();
  }
  private downloads(life: number): NonNullable<Browser["downloads"]> {
    const does = (name: string, f: (i: Copy) => unknown) => async (id: number) => {
      await this.boundary(life);
      const i = this.items.get(id);
      if (!this.permitted || !i) throw new Error("refused");
      this.did.push(name);
      f(i);
      await this.boundary(life);
    };
    return {
      search: async ({ id }) => {
        await this.boundary(life);
        if (!this.permitted) throw new Error("refused");
        const i = this.items.get(id);
        return i ? [this.said(i)] : [];
      },
      pause: does("pause", (i) => {
        if (!this.halfway(i)) throw new Error("refused");
        delete i.letGo;
        this.change(i, { paused: true, canResume: true });
      }),
      resume: does("resume", (i) => {
        if (!i.canResume && !i.paused) throw new Error("refused");
        this.goesOn(i);
      }),
      cancel: does("cancel", (i) => {
        if (i.state === "complete") return;
        const a = this.its;
        // What changed as it was being cancelled, nobody could know.
        const goes = a?.since !== undefined || this.asked - (a?.left ?? -9) <= 2;
        if (!(a?.phase === "done" || (this.ways.firefox && a?.part && goes)))
          this.lost.push("the browser's");
        this.cancelled(i);
      }),
      erase: async ({ id }) => {
        await this.boundary(life);
        this.did.push("erase");
        if (this.items.get(id)?.state === "complete") this.lost.push("a whole one's row");
        this.items.delete(id);
      },
      download: async ({ url }) => {
        await this.boundary(life);
        this.did.push(`download ${url}`);
        this.ended.delete("browser's");
        const id = this.begins({ url, byExtensionId: "arroxy", bytesReceived: 0 });
        if (this.ways.resumes === "page")
          this.change(this.items.get(id)!, {
            holds: "page",
            totalBytes: PAGE,
            fileSize: PAGE,
          });
        return id;
      },
      onCreated: { addListener: (f) => void this.created.push(f), removeListener: () => {} },
      onChanged: { addListener: (f) => void this.changedOnes.push(f), removeListener: () => {} },
    };
  }

  // ---- Arroxy.

  get its(): Its | undefined {
    return [...this.tasks.values()].at(-1);
  }
  private record(id: string): Obj {
    const t = this.tasks.get(id)!;
    const ask = (more: Obj) => ({ _tag: "queued", question: { prompts: [], ...more } });
    const discard = [action("discard")];
    const states: { readonly [p in Phase]: readonly [state: Obj, ...actions: Array<string>] } = {
      looking: [ask({ pending: true, actions: discard })],
      asks: [
        // A look-up asks each choice, with Arroxy's own pick ready.
        ask({
          prompts: [{ _tag: t.finds === "several" ? "entries" : "choice" }],
          answer: action("answer"),
          actions: [action("accept"), ...discard],
        }),
      ],
      other: [{ ...ask({ pending: true, actions: discard }), wait: signIn }, "pause"],
      works: [{ _tag: "active" }, "pause", "cancel"],
      paused: [{ _tag: "queued", wait: { _tag: "paused", by: "task" } }, "resume", "cancel"],
      stuck: [{ _tag: "active", wait: signIn }, "pause", "cancel"],
      failed: [{ _tag: "failed", failure: { code: "gone" } }, "retry"],
      done: [{ _tag: "done" }],
      gone: [{ _tag: "cancelled" }],
    };
    const [state, ...actions] = states[t.phase];
    const same = !["other", "several", "sign_in", "failed"].includes(t.finds);
    return {
      _tag: "task",
      ref: { _tag: "task", id },
      revision: "1",
      name: "plans.zip",
      steps: t.phase === "works" ? [{ kind: "fetch", state: "running" }] : [],
      actions: actions.map(action),
      state,
      ...(t.phase === "looking" || !same
        ? {}
        : { tookOver: t.phase === "done" ? "whole" : t.part ? "has_part" : "same_file" }),
    };
  }
  /** Arroxy's download becomes that, which the extension hears of. */
  becomes(phase: Phase, id = [...this.tasks.keys()].at(-1)) {
    const t = id === undefined ? undefined : this.tasks.get(id);
    if (!t || id === undefined || t.phase === "gone" || t.phase === "done") return;
    if (t.since !== undefined) t.had += Date.now() - t.since;
    t.since = undefined;
    if (t.phase === "works") t.left = this.asked;
    t.phase = phase;
    if (phase === "works") {
      const since = (t.since = Date.now());
      t.begun = true;
      const gets = this.ways.gets ?? "part";
      if (gets === "fails") setTimeout(() => t.since === since && this.fails(), 50);
      if (gets === "part") {
        setTimeout(() => {
          if (t.since !== since || t.part) return;
          t.part = true;
          this.tell(id);
        }, 2_000);
        setTimeout(() => t.since === since && this.becomes("done", id), ARROXYS_MS - t.had);
      }
    }
    this.tell(id);
  }
  /** What the site, or the person in Arroxy, does to it once it is begun. */
  fails() {
    if (!this.its?.begun) return;
    this.ended.add("Arroxy's");
    this.becomes("failed");
  }
  sticks() {
    if (this.its?.phase === "works") this.becomes("stuck");
  }
  pausesHere() {
    if (this.its?.phase !== "works") return;
    this.stopped.add("Arroxy's");
    this.becomes("paused");
  }
  resumesHere() {
    if (this.its?.phase !== "paused") return;
    this.stopped.delete("Arroxy's");
    this.becomes("works");
  }
  cancelsHere() {
    const t = this.its;
    if (!t?.begun || t.phase === "failed" || t.phase === "done") return;
    this.stopped.add("Arroxy's");
    this.becomes("gone");
  }
  private tell(id: string) {
    if (this.standing.is !== "ready") return;
    for (const [f, ids] of this.watches)
      if (ids.includes(id)) f({ _tag: "record", record: this.record(id) });
  }
  /** Arroxy opens or goes; a look goes with the session that made it. */
  opens(is: Standing["is"]) {
    if (is === this.arroxy) return;
    this.arroxy = is;
    for (const [id, t] of this.tasks) {
      if (is !== "ready") {
        if (LOOKS.has(t.phase)) this.tasks.delete(id);
        if (t.since !== undefined) {
          t.had += Date.now() - t.since;
          t.left = this.asked;
        }
        t.since = undefined;
      } else if (t.phase === "works") this.becomes("works", id);
    }
    if (this.standing.is !== "unknown") this.stand(is);
  }
  private stand(is: Standing["is"]) {
    if (is === this.standing.is) return;
    this.standing = { is } as Standing;
    for (const f of this.stands) f(this.standing);
    if (is === "ready") for (const f of this.watches.keys()) this.hears(f);
  }
  /** The line opens with the first that uses it, and closes by itself. */
  private uses(by: 1 | -1) {
    const life = this.life;
    this.holds += by;
    clearTimeout(this.idle);
    if (this.holds > 0) {
      if (this.standing.is !== "unknown") return;
      this.opened++;
      setTimeout(() => life === this.life && this.holds > 0 && this.stand(this.arroxy), 50);
    } else
      this.idle = setTimeout(() => {
        if (life !== this.life) return;
        this.forgetsLooks();
        this.stand("unknown");
      }, 30_000);
  }
  private hears(f: (e: unknown) => void) {
    queueMicrotask(() => {
      const ids = this.watches.get(f);
      if (this.standing.is !== "ready" || !ids) return;
      f({ _tag: "reset" });
      for (const id of ids) if (this.tasks.has(id)) f({ _tag: "record", record: this.record(id) });
      f({ _tag: "live" });
    });
  }
  private found(id: string) {
    const t = this.tasks.get(id);
    if (t?.phase !== "looking" || t.finds === "nothing") return;
    this.becomes(t.finds === "failed" ? "failed" : t.finds === "sign_in" ? "other" : "asks", id);
  }
  private channel(life: number): Channel {
    return {
      standing: () => this.standing,
      onStanding: (f) => void this.stands.push(f),
      call: async (call, payload) => {
        await this.boundary(life);
        this.uses(1);
        await new Promise((done) => setTimeout(done, 60 + this.slow));
        const answer = this.answers(call, payload);
        if (life === this.life) this.uses(-1);
        // A look asked for on a line that has just gone goes with it.
        if (life !== this.life) this.forgetsLooks();
        await this.boundary(life);
        return answer;
      },
      watch: (payload, f) => {
        if (life !== this.life) return () => {};
        const { ids } = (payload as { of: { where: { ids: ReadonlyArray<string> } } }).of.where;
        this.watches.set(f, ids);
        this.uses(1);
        this.hears(f);
        return () => {
          if (life === this.life && this.watches.delete(f)) this.uses(-1);
        };
      },
      start: async () => expect.unreachable("Arroxy opened with nobody's press"),
      show: async () => expect.unreachable("Arroxy's window shown with nobody's press"),
      hold: () => {
        if (life !== this.life) return () => {};
        this.uses(1);
        return () => {
          if (life === this.life) this.uses(-1);
        };
      },
    };
  }
  private answers(call: string, payload: unknown): Awaited<ReturnType<Channel["call"]>> {
    if (this.arroxy !== "ready") return { failed: "not_ready" };
    if (call === "add") {
      this.adds.push(payload as Obj);
      const finds = this.ways.finds ?? "same";
      if (finds === "refused") return { refused: { _tag: "invalid" } };
      const id = `t${this.adds.length}`;
      this.tasks.set(id, {
        phase: "looking",
        finds,
        part: false,
        begun: false,
        had: 0,
        since: undefined,
      });
      setTimeout(() => this.found(id), 1_500);
      return { ok: { tasks: [{ ref: { _tag: "task", id }, input: 0 }] } };
    }
    if (call === "find") return { ok: { records: [] } };
    if (call === "get") {
      const { id } = (payload as { ref: { id: string } }).ref;
      return this.tasks.has(id) ? { ok: this.record(id) } : { refused: { _tag: "not_found" } };
    }
    const [{ ref, patch }] = (
      payload as { batch: [{ ref: { id: string }; patch: { press: Obj } }] }
    ).batch;
    const code = String(patch.press["code"]);
    const t = this.tasks.get(ref.id);
    const offers = t ? JSON.stringify(this.record(ref.id)).includes(`{"code":"${code}"}`) : false;
    if (!t || !offers) return { refused: { _tag: "stale" } };
    if (this.refuses > 0) {
      this.refuses--;
      return { refused: { _tag: "invalid" } };
    }
    this.pressed.push(code);
    if (code === "pause") this.why.push(patch.press["browserGoesOn"]);
    if (code === "accept" || code === "resume") this.becomes("works", ref.id);
    else if (code === "pause") this.becomes("paused", ref.id);
    else {
      const whole = [...this.items.values()].some(
        (i) => i.state === "complete" && i.holds === "file",
      );
      if (t.begun && !whole) this.lost.push("Arroxy's");
      this.becomes("gone", ref.id);
    }
    return { ok: { results: [{}] } };
  }

  // ---- The background, which the browser may stop at any moment.

  /** What was stopped hears of nothing any more. */
  private async boundary(life: number) {
    if (life === this.life) {
      this.asked++;
      this.at();
    }
    if (life !== this.life) await new Promise(() => {});
  }
  private start() {
    const life = ++this.life;
    const area = (kept: { [k: string]: unknown }) => ({
      get: async () => structuredClone(kept),
      set: async (x: object) => {
        if (life !== this.life) return new Promise<void>(() => {});
        Object.assign(kept, structuredClone(x));
        return this.boundary(life);
      },
      remove: async () => {},
    });
    const channel = this.channel(life);
    const event = <F>(all: Array<F>) => ({
      addListener: (f: F) => void (life === this.life && all.push(f)),
      removeListener: () => {},
    });
    const downloads = this.downloads(life);
    this.takeover = makeTakeover({
      downloads: () => (this.permitted || !this.ways.firefox ? downloads : undefined),
      permissions: {
        request: async () => false,
        contains: async () => this.permitted,
        getAll: async () => ({}),
        remove: async () => {
          this.did.push("permission");
          if (
            this.permitted &&
            !this.stopped.has("browser's") &&
            [...this.items.values()].some((i) => i.paused)
          )
            this.lost.push("a paused one");
          this.permit(false);
          return true;
        },
        onAdded: event(this.permission),
        onRemoved: event(this.permission),
      },
      wants: downloadsOf({
        runtime: {
          getURL: () => (this.ways.firefox ? "moz-extension://a/" : "chrome-extension://a/"),
        } as unknown as Browser["runtime"],
      }),
      alarms: makeAlarms({
        create: () => {
          clearInterval(this.rings);
          this.rings = setInterval(() => {
            this.wake();
            for (const f of this.alarms) f({ name: "taking" });
          }, 60_000);
        },
        clear: async () => {
          clearInterval(this.rings);
          this.rings = undefined;
          return true;
        },
        onAlarm: event(this.alarms),
      }),
      area: area(this.kept),
      memory: area(this.memory),
      pauses: this.ways.firefox !== true,
      settings: () => this.big,
      settingsReady: Promise.resolve(),
      channel,
      desk: makeDesk(
        channel,
        openSession(area({})),
        { of: async () => undefined, here: async () => undefined },
        () => {},
        () => {},
      ),
      took: (t) => void this.told.push(t.ref.id),
      changed: () => {},
    });
  }
  /** What the browser has for it starts a stopped background. */
  private wake() {
    if (this.alarms.length === 0) this.start();
  }
  /** Stops the background; only what the browser wakes it for starts it again. */
  stop() {
    this.life++;
    for (const all of [this.created, this.changedOnes, this.stands, this.permission, this.alarms])
      all.length = 0;
    this.watches.clear();
    clearTimeout(this.idle);
    this.holds = 0;
    this.standing = { is: "unknown" };
    this.forgetsLooks();
  }
  /** A look goes with the line it was asked for on. */
  private forgetsLooks() {
    for (const [id, t] of this.tasks) if (LOOKS.has(t.phase)) this.tasks.delete(id);
  }
  /**
   * The browser is closed and opened again.  Chrome cancels what hadn't ended,
   * as if the person had, and throws its part away; what it was `killed` with is
   * broken.  Firefox goes on by itself with what went on, forgets what had ended,
   * and what an extension had begun, and counts the rest anew.
   */
  restarts(killed = false) {
    this.stop();
    this.memory = {};
    for (const i of this.items.values()) {
      if (i.since !== undefined) i.had += Date.now() - i.since;
      i.since = undefined;
      const goes = i.state === "in_progress";
      if (this.ways.firefox) {
        if (i.byExtensionId !== undefined || !(goes || i.canResume)) this.items.delete(i.id);
        else if (goes) {
          i.startTime = this.startsAnew(i);
          this.isAnother = true;
          this.moves(i);
        }
      } else if (goes) {
        if (!killed) this.threwAway = true;
        Object.assign(i, {
          state: "interrupted",
          paused: false,
          ...(killed
            ? { error: "CRASH", canResume: true }
            : { error: "USER_CANCELED", canResume: false, bytesReceived: 0, had: 0 }),
        });
      }
    }
    if (this.ways.firefox) {
      const rest = [...this.items.values()];
      this.items.clear();
      for (const [n, i] of rest.entries()) this.items.set((i.id = n + 1), i);
    }
    this.wake();
  }
  /** The extension is updated, or loaded again, which empties its session memory with the browser still open. */
  updates() {
    this.stop();
    this.memory = {};
    this.wake();
  }
  off() {
    if (!this.big.on) return;
    this.wake();
    this.big = { ...this.big, on: false };
    void this.takeover.chosen();
  }
  permit(yes: boolean) {
    this.permitted = yes;
    this.wake();
    for (const f of this.permission) f();
  }
  pass(seconds: number) {
    return vi.advanceTimersByTimeAsync(seconds * 1_000);
  }
}
