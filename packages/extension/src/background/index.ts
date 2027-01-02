// The extension's background: it alone speaks to Arroxy, gives each page's
// script and each of our own pages what it may know, and passes each press on
// to what it does (press.ts).  The browser stops it whenever nothing goes on,
// so nothing here matters once it is gone: what must last is in `session.ts`
// and `settings.ts`.
//
// Callers can rely on:
// - **Only a press in a page of our own, or in the browser's menu or by its
//   keys, starts anything,** and one in a frame inside a site's page only where
//   that frame stood still, in view.  A page's script can ask for a button and
//   say where a video stands, no more.
// - **Nothing of a page reaches Arroxy** before the person's own pointer or keys
//   come to a video in it (page/float.ts), or the person opens a window of ours
//   or presses in the browser's own menu or by its keys.

import { browser, isChromium, type Tab } from "../browser.ts";
import { openChannel } from "../channel.ts";
import type { Ask, Downloads, FromPage, Mark, Row, Stood, Thing, Told, ToPage } from "../kinds.ts";
import { LISTED, mainOf } from "../kinds.ts";
import { makeAlarms } from "./alarms.ts";
import { makeDesk, listOf } from "./desk.ts";
import { type From, linkFrom, pageSaid, thingFrom, thingsFrom, whosePort } from "./doors.ts";
import { makeIcon } from "./icon.ts";
import { makeKeys } from "./keys.ts";
import { lookUp, sizes } from "./lookup.ts";
import { goesOn, type Task } from "./marks.ts";
import { makePermits } from "./permits.ts";
import { makePlaces } from "./places.ts";
import { makePresses, noteNow } from "./press.ts";
import { type Binding, openSession, type Whose } from "./session.ts";
import { downloadsOf, openSettings, siteOf } from "./settings.ts";
import { makeSignIns } from "./signins.ts";
import { makeSignInWindow } from "./signInWindow.ts";
import { makeTakeover } from "./takeover.ts";
import { makeViews, type View } from "./views.ts";
import { makeWhere } from "./where.ts";

/** How long a button nobody points at any more still hears of its download. */
const LOOKED_MS = 30_000;
/** How long after a press that wasn't taken a button that comes in its place says so. */
const UNTAKEN_MS = 3000;
/** A press no download of Arroxy's offers: its file is downloaded by the browser after all. */
const IN_BROWSER = "in_browser";

// No page's script reads what is kept, and one that took over its page's process could
// else write there what the sign-ins go by.
for (const area of [browser.storage.local, browser.storage.session])
  void area.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});
const session = openSession(browser.storage.session);
const settings = openSettings(browser.storage.local);
const channel = openChannel(
  (host) => browser.runtime.connectNative(host),
  browser.runtime.getManifest().version,
  () => browser.runtime.lastError,
  settings.off,
);
const keys = makeKeys(session);
const drawIcon = makeIcon(browser);

let soon: ReturnType<typeof setTimeout> | undefined;
const changed = () => {
  soon ??= setTimeout(() => {
    soon = undefined;
    refresh();
  }, 50);
};
/** What was told last of each thing a page's script hears again and again. */
const heard = new WeakMap<View, string>();
const toPage = async (tab: number, m: ToPage, once?: View): Promise<unknown> => {
  if (once) {
    const text = JSON.stringify(m);
    if (heard.get(once) === text) return undefined;
    heard.set(once, text);
  }
  return browser.tabs.sendMessage(tab, m, { frameId: 0 }).catch(() => undefined);
};
const places = makePlaces(browser);
const desk = makeDesk(
  channel,
  session,
  places,
  changed,
  () => signIns.begun(),
  (task) => void sayEnded(task).catch(() => {}),
);
const views = makeViews({ browser, session, keys, toPage, changed });
const permits = makePermits(browser.permissions);
const alarms = makeAlarms(browser.alarms);
const signIns = makeSignIns(browser, channel, permits, places, alarms, changed);
const signInWindow = makeSignInWindow(signIns, desk, changed);
const where = makeWhere({
  browser,
  session,
  settings,
  permits,
  reached: () => channel.standing().is !== "missing",
  tell: (tab, may) => void toPage(tab, { is: "may", ...may }),
  canUndo: () => canUndo(),
  changed,
});
const presses = makePresses({
  desk,
  channel,
  session,
  where,
  views,
  toPage,
  rebind: keys.change,
  changed,
});
const canUndo = () =>
  [...views.all].some(
    (v) =>
      v.kind === "card" &&
      v.whose === undefined &&
      bound(v)?.note?.ways.some((w) => w.is === "unhide" && "all" in w.from) === true,
  );
const ready = Promise.all([where.ready, signIns.ready]);
const inFront = async () => (await browser.tabs.query({ active: true, currentWindow: true }))[0];
/** Says on the page a download was begun on that it is there; where nobody sees that page, the toolbar's icon says so. */
const sayEnded = async (task: string) => {
  const tabs = presses.ended(task);
  const tab = await inFront();
  const isSeen = tabs.includes(tab?.id ?? -1) || [...views.all].some((v) => v.kind === "popup");
  if (isSeen) return;
  session.set({ news: true });
  changed();
};
/** Says so on the page in front, where that is the one a download began on. */
const sayTook = async (t: Task, page = "") => {
  const tab = await inFront();
  const from = URL.parse(page);
  if (tab?.id === undefined || tab.incognito || !from || !tab.url) return;
  if (URL.parse(tab.url)?.origin !== from.origin) return;
  const its = { task: t.ref.id, link: desk.linkOf(t.ref.id) ?? "", title: t.name ?? "" };
  presses.took({ tab: tab.id, page: tab.url, whose: undefined }, siteOf(from.hostname), its);
};
const takeover = makeTakeover({
  downloads: () => browser.downloads,
  permissions: browser.permissions,
  wants: downloadsOf(browser),
  alarms,
  area: browser.storage.local,
  memory: browser.storage.session,
  pauses: isChromium(),
  settings: () => where.now(undefined).big,
  settingsReady: where.ready,
  channel,
  desk,
  took: (task, page) => void sayTook(task, page).catch(() => {}),
  changed,
});
/** The downloads a list shows, each that the browser could still download itself saying so. */
const downloadsNow = (whose: Whose): Downloads => {
  const { rows, total } = desk.downloads(whose);
  const fails = (r: Row) => ["failed", "waits", "person"].includes(r.mark.is);
  return {
    rows: rows.map((r) =>
      fails(r) && takeover.mayReturn(r.id) ? { ...r, presses: [...r.presses, IN_BROWSER] } : r,
    ),
    total,
  };
};
const { bound } = views;

const busy = (m: Mark) =>
  goesOn(m) || m.is === "opening" || m.is === "closed" || m.is === "paused" || m.is === "person";

// ---- Telling our own pages.

const givenOf = (link: string | undefined): Told => {
  const given = link === undefined ? undefined : desk.given(link);
  return given === undefined ? {} : { given };
};
/** What a frame in a site's page shows, and no more: that page can't read it, but its process is a neighbour. */
const frameTold = (v: View, b: Binding, mark: Mark | undefined): Told => {
  const s = where.now(v.whose);
  const head: Told = {
    ...v.own,
    thing: b.thing ?? null,
    dark: b.dark,
    ...(mark === undefined ? {} : { mark }),
  };
  switch (b.kind) {
    case "button":
      return { ...head, small: b.small === true, ...givenOf(b.thing?.link) };
    case "menu":
      return {
        ...head,
        standing: channel.standing(),
        settings: { recent: s.recent },
        ...givenOf(b.thing?.link),
      };
    case "hide":
      return {
        ...head,
        settings: { show: s.show },
        host: siteOf(new URL(b.page).hostname),
        privately: v.whose !== undefined,
      };
    case "card":
      return { ...head, note: b.note ?? null };
  }
};
const ownTold = (v: View, things: ReadonlyArray<Thing>): Told => {
  const { page } = v.own;
  const only = page && mainOf(page.things);
  const waits = v.own.signIn?.task;
  const row = waits === undefined ? undefined : desk.row(waits);
  const marks = things.flatMap((t) => {
    const m = desk.mark(t.link, v.whose);
    return m.is === "new" ? [] : [[t.link, m] as const];
  });
  const bigLost = takeover.lost();
  return {
    standing: channel.standing(),
    settings: where.now(v.whose),
    ...where.allows(v.whose),
    ...(bigLost === undefined ? {} : { bigLost }),
    ...v.own,
    ...(things.length ? { marks: Object.fromEntries(marks) } : {}),
    ...givenOf(only?.link),
    ...(row === undefined ? {} : { row }),
    ...(v.kind === "popup" ? { downloads: downloadsNow(v.whose), signIns: signIns.list() } : {}),
    ...(signIns.isUnread() ? { signInsUnread: true as const } : {}),
    privately: v.whose !== undefined,
  };
};
const thingsOf = ({ own: { page, pick } }: View): ReadonlyArray<Thing> => [
  ...(page?.things ?? []),
  ...(page?.beside?.things ?? []),
  ...(pick && "things" in pick ? pick.things : []),
];
const refresh = () => {
  const now = Date.now();
  const links: Array<readonly [string, Whose]> = [];
  const tasks: Array<string> = [];
  let lists: View | undefined;
  for (const v of views.all) {
    const b = bound(v);
    if (!b) {
      const things = thingsOf(v);
      for (const t of things) links.push([t.link, v.whose]);
      if (v.kind === "popup") lists = v;
      if (v.own.signIn?.task !== undefined) tasks.push(v.own.signIn.task);
      signInWindow.keepUp(v);
      views.tell(v, ownTold(v, things));
      continue;
    }
    const link = b.thing?.link;
    const mark = link === undefined ? undefined : desk.mark(link, v.whose);
    if (link !== undefined && (v.kind !== "button" || now - v.looked < LOOKED_MS || busy(mark!)))
      links.push([link, v.whose]);
    const note =
      v.kind === "card" && link !== undefined
        ? noteNow(b, mark, {
            title: desk.titleOf(link, v.whose),
            task: desk.taskOf(link, v.whose),
            whose: v.whose,
          })
        : b.note;
    if (note && v.token !== undefined && JSON.stringify(note) !== JSON.stringify(b.note))
      keys.change(v.token, { note });
    views.tell(v, frameTold(v, note ? { ...b, note } : b, mark));
    if (v.kind === "button" && b.at !== undefined) {
      // It stays only for a download begun on this very page: that it stays, the page can see.
      const took = session.get().docs[b.tab]?.took ?? [];
      const stay = mark !== undefined && busy(mark) && took.includes(link!);
      void toPage(b.tab, { is: "stay", at: b.at, stay }, v);
    }
  }
  desk.list(lists !== undefined, lists?.whose);
  desk.shown(links, tasks);
  signIns.follow(lists !== undefined, desk.goesOn());
  drawIcon({
    reached: channel.standing().is !== "missing",
    share: desk.share(),
    asks: desk.asks(),
    news: session.get().news,
    counts: new Map(
      Object.entries(session.get().docs).map(([tab, d]) => [Number(tab), d.count] as const),
    ),
  });
};
channel.onStanding((now) => {
  // With no Arroxy there, no button stands; it comes back with it.
  if (now.is === "missing" || now.is === "ready") void ready.then(where.tell);
  if (now.is === "ready") for (const v of views.all) void fillProfiles(v);
});

// ---- What a page's script says.

const said = async (m: FromPage, from: From): Promise<unknown> => {
  await ready;
  const { docs } = session.get();
  const whose = session.meet(from.tab, from.privately);
  if (m.is === "here") {
    // Firefox keeps a page that was left, and its frames' lines to here, for the way back: they are the tab's no more.
    for (const v of views.all)
      if (v.tab === from.tab && v.token !== undefined && bound(v)?.doc !== m.doc) views.end(v);
    session.set({
      docs: {
        ...docs,
        [from.tab]: { id: m.doc, host: from.host, page: from.url, count: 0, took: [] },
      },
    });
    return where.may(from.tab);
  }
  const doc = docs[from.tab];
  // From a document that the tab left, or one that never said it is here.
  if (doc?.id !== m.doc) return undefined;
  switch (m.is) {
    case "count":
      session.set({ docs: { ...docs, [from.tab]: { ...doc, count: m.count } } });
      return changed();
    case "away":
      return views.unhang(from.tab, "menu");
    case "gone": {
      const v = views.button(from.tab, m.at);
      if (v) views.end(v);
      return undefined;
    }
    case "pointed": {
      const v = views.button(from.tab, m.at);
      const link = v && bound(v)?.thing?.link;
      if (!v || link === undefined) return undefined;
      pointedAt(v);
      void desk.look(link, from.url);
      return changed();
    }
    case "stand": {
      const link = m.thing?.link;
      if (!where.may(from.tab).on || (link !== undefined && where.hides(link, whose))) return {};
      if (m.pointed && link !== undefined) void desk.look(link, from.url);
      const key = keys.make({
        kind: "button",
        tab: from.tab,
        doc: m.doc,
        at: m.at,
        page: from.url,
        dark: m.dark,
        small: m.small,
        ...(m.thing ? { thing: m.thing } : {}),
      });
      return (key === undefined ? {} : { frame: `button.html#${key}` }) satisfies Stood;
    }
  }
};
browser.runtime.onMessage.addListener((m, sender, reply) => {
  const x = pageSaid(m, sender, browser.runtime.id);
  if (!x) return false;
  void said(x.m, x.from).then(reply, () => reply(undefined));
  return true;
});
/** Someone points at a button's video: its download is followed for a while, and then no longer. */
const pointedAt = (v: View) => {
  v.looked = Date.now();
  setTimeout(changed, LOOKED_MS);
};

// ---- What our own pages say.

/** Whether the frame stood still, in view and on top, as the page's own script sees it. */
const stood = async (v: View, b: Binding): Promise<boolean> =>
  (await toPage(b.tab, {
    is: "still",
    what: v.kind === "button" ? "button" : v.kind === "card" ? "card" : "menu",
    ...(b.at === undefined ? {} : { at: b.at }),
  })) === true;

/** In each tab, the last press on a button that wasn't taken: the button may go for it, and another come. */
const untaken = new Map<number, { readonly by: View; readonly at: number }>();
const notTaken = (v: View, m: Ask) => {
  if (v.kind === "button" && v.tab !== undefined && (m.is === "press" || m.is === "hang"))
    untaken.set(v.tab, { by: v, at: Date.now() });
};
/** Whether `v` took the place of a button whose press wasn't taken: then it says so, or the press would be lost without a word. */
const isPressedFor = (v: View): boolean => {
  const was = v.tab === undefined ? undefined : untaken.get(v.tab);
  if (!was?.by.ended) return false;
  untaken.delete(v.tab!);
  return Date.now() - was.at < UNTAKEN_MS;
};
const asked = async (v: View, m: Ask): Promise<unknown> => {
  await ready;
  const b = bound(v);
  if (v.token !== undefined && !b) return notTaken(v, m);
  switch (m.is) {
    case "drawn":
      return b?.at !== undefined && v.kind === "button"
        ? toPage(b.tab, { is: "drawn", at: b.at })
        : undefined;
    case "size": {
      const height = Math.min(4000, Math.max(0, Math.round(Number(m.height) || 0)));
      return b && v.kind !== "button"
        ? toPage(b.tab, { is: "height", what: v.kind === "card" ? "card" : "menu", height })
        : undefined;
    }
    case "over":
      return b?.at !== undefined && v.kind === "button"
        ? toPage(b.tab, { is: "over", at: b.at, over: m.over === true })
        : undefined;
    case "close":
      if (b) return views.unhang(b.tab, v.kind === "card" ? "card" : "menu");
      v.own = { ...v.own, note: null };
      return changed();
  }
  // From here on it is a press: one in a page counts only if its frame stood still.
  if (b && !(await stood(v, b))) {
    notTaken(v, m);
    v.own = { ...v.own, again: (v.own.again ?? 0) + 1 };
    return changed();
  }
  return b ? pressedInPage(v, b, m) : askedByOwn(v, m);
};
const pressedInPage = (v: View, b: Binding, m: Ask): unknown => {
  switch (v.kind) {
    case "button":
      if (m.is === "press") return presses.press(v, b, m.said);
      if (m.is === "hang") return presses.hang(v, b, m.what === "hide" ? "hide" : "menu");
      return undefined;
    case "menu":
      if (m.is === "take") return presses.take(v, m);
      if (m.is === "start") return presses.start({ view: v });
      return undefined;
    case "card":
      return m.is === "way" ? presses.way(v, m.of, m.way) : undefined;
    case "hide":
      if (m.is === "hide") return presses.hide(v, b, m.where);
      if (m.is === "point") return presses.point(b, v.whose);
      if (m.is === "cancel" && b.thing) return presses.cancel(v, b.thing, b);
      return undefined;
  }
  return undefined;
};
/** The browser said no to what it was asked last: the window that asked says so, or the next one where the browser closed it. */
const deniedTo = (v: View) => {
  const { asked: what } = session.get();
  where.asks(null);
  if (!what) return;
  v.own = { ...v.own, denied: what.settings.big ? "files" : "button" };
  changed();
};
const askedByOwn = async (v: View, m: Ask): Promise<unknown> => {
  const at = { view: v };
  switch (m.is) {
    case "take":
      return presses.take(v, m);
    case "row": {
      if (m.code !== IN_BROWSER) return presses.row(v, String(m.task), String(m.code));
      const no = await takeover.toBrowser(String(m.task));
      return no ? presses.sayNo(at, no.no) : undefined;
    }
    case "way":
      return presses.way(v, m.of, m.way);
    case "show":
      return presses.show(at, m.task === undefined ? undefined : String(m.task));
    case "start":
      return presses.start(at);
    case "first":
      return views.openFirst();
    case "choices": {
      const thing = thingFrom(m.thing);
      return fillChoices(v, thing?.link, v.page ?? "");
    }
    case "set":
      await where.choose(m.settings, v.whose);
      return m.settings.big && v.whose === undefined ? takeover.chosen() : undefined;
    case "asking":
      v.own = { ...v.own, denied: null };
      changed();
      return where.asks({ settings: m.settings, wants: m.wants });
    case "denied":
      return deniedTo(v);
    case "window": {
      const page = linkFrom(m.pick.page) ?? linkFrom(v.page);
      const head = { title: String(m.pick.title), ...(page === undefined ? {} : { page }) };
      const several = "several" in m.pick ? thingFrom(m.pick.several) : undefined;
      if (several) return presses.pick(at, { ...head, several });
      return "things" in m.pick
        ? presses.pick(at, {
            ...head,
            things: thingsFrom(m.pick.things),
            ...(m.pick.all === true ? { all: true } : {}),
          })
        : undefined;
    }
    case "answer": {
      const no = await v.several?.answer(m.keep, m.profile);
      if (!no && v.pick !== undefined) session.picked(v.pick, { so: "taken" });
      return no ? presses.sayNo(at, no.no) : undefined;
    }
    case "more": {
      const no = await v.several?.more();
      return no ? presses.sayNo(at, no.no) : undefined;
    }
    case "lookAgain":
      return fillSeveral(v, true);
    case "signIn":
      return presses.signIn(at, String(m.site), m.task === undefined ? undefined : String(m.task));
    case "signInUse":
      return signInWindow.use(v, String(m.site), m.yes === true, listOf(m.domains));
    case "signInMay": {
      const no = await signInWindow.answer(v, m, m.may === true);
      return no ? presses.sayNo(at, no.no) : undefined;
    }
    case "signInAgain": {
      const no = await signIns.again(String(m.site));
      return no ? presses.sayNo(at, no.no) : undefined;
    }
    case "signInOff": {
      const no = await signIns.off(String(m.site));
      return no ? presses.sayNo(at, no.no) : undefined;
    }
  }
  return undefined;
};

// ---- Our own pages come and go.

/** The profiles, for a page that lists them, as soon as Arroxy can tell them. */
const fillProfiles = async (v: View) => {
  if (!listsProfiles.has(v) || v.own.groups) return;
  const read = await desk.profiles(true);
  if (!read || v.ended || v.own.groups) return;
  const { groups, quick } = read;
  v.own = { ...v.own, groups, quick };
  changed();
  const of = listsProfiles.get(v);
  if (!of) return;
  v.sizes?.();
  const from = { page: of.page, whose: v.whose, tab: bound(v)?.tab ?? v.active };
  v.sizes = sizes(desk, { link: of.link, from }, groups, (comes) => {
    v.own = { ...v.own, comes };
    changed();
  });
};
/** The pages that list profiles, and the link whose sizes they show with them, if one. */
const listsProfiles = new WeakMap<View, { readonly link: string; readonly page: string } | null>();
/** The profiles, the one Arroxy gives the link, and as it learns it what each comes to; with no link, no longer. */
const fillChoices = (v: View, link: string | undefined, page: string) => {
  v.sizes?.();
  delete v.sizes;
  const { groups: _, ...own } = v.own;
  v.own = { ...own, comes: {} };
  if (link === undefined) return void listsProfiles.delete(v);
  listsProfiles.set(v, { link, page });
  changed();
  return fillProfiles(v);
};
const fillFrame = async (v: View, b: Binding) => {
  if (v.kind === "button" && b.thing) pointedAt(v);
  if (v.kind === "button" && isPressedFor(v)) v.own = { ...v.own, again: 1 };
  if (v.kind !== "menu" || !b.thing) return changed();
  if (b.at !== undefined) {
    const moment = Number(await toPage(b.tab, { is: "moment", at: b.at }));
    v.own = { ...v.own, moment: Number.isFinite(moment) ? moment : 0 };
  }
  return fillChoices(v, b.thing.link, b.page);
};
/** Looks up what a window's link holds; `opens`: on a press, for which Arroxy is opened. */
const fillSeveral = (v: View, opens: boolean) => {
  const { pick } = v.own;
  if (!pick || !("several" in pick)) return;
  v.several?.end();
  v.several = lookUp(
    desk,
    {
      link: pick.several.link,
      from: { page: v.page, whose: v.whose, tab: v.active },
      opens,
    },
    (several, read) => {
      v.own = { ...v.own, several };
      if (read) views.tell(v, { several, entries: read });
      changed();
    },
  );
};
/** Whose what a window of ours does is, known before it shows anything: the tab it was opened over, or what it picks for. */
const whoseOwn = async (
  kind: View["kind"],
  id: string,
): Promise<{ readonly whose: Whose; readonly over?: Tab }> => {
  if (kind === "window") return { whose: session.pick(id)?.whose };
  if (kind !== "popup") return { whose: undefined };
  const [over] = await browser.tabs.query({ active: true, currentWindow: true });
  return over?.id === undefined
    ? { whose: undefined }
    : { whose: session.meet(over.id, over.incognito), over };
};
const fillOwn = async (v: View, id: string, tab: Tab | undefined) => {
  const [allowed, commands] = await Promise.all([
    browser.extension.isAllowedIncognitoAccess(),
    browser.commands.getAll(),
  ]);
  const shortcut = commands.find((c) => c.name === "download-page")?.shortcut ?? "";
  v.own = { ...v.own, allowed, keys: shortcut };
  changed();
  if (v.kind === "window") {
    const found = session.pick(id);
    if (!found) return;
    const { from, so } = found.pick;
    v.pick = id;
    v.own = { ...v.own, pick: from };
    if (from.page !== undefined) v.page = from.page;
    if (from.tab !== undefined) v.active = from.tab;
    session.picked(id, { so: so ?? "begun", ...(v.tab === undefined ? {} : { tab: v.tab }) });
    if ("signIn" in from) return signInWindow.fill(v, from.signIn.site, from.signIn.task);
    listsProfiles.set(v, null);
    // Loaded anew, as by F5, it is no press again, and what was answered stays so.
    if (so === "taken") v.own = { ...v.own, several: { is: "taken", listed: 0 } };
    else fillSeveral(v, so === undefined);
    changed();
    return fillProfiles(v);
  }
  if (v.kind !== "popup") return;
  // What was asked of the browser before had its answer, heard or not: a yes sets what it was for by itself.
  const { asked: before } = session.get();
  if (before && !(await browser.permissions.contains(before.wants).catch(() => false))) deniedTo(v);
  session.set({ news: false });
  if (tab?.id === undefined) return;
  v.active = tab.id;
  const url = tab.url ?? "";
  v.page = url;
  const host = URL.parse(url)?.hostname ?? "";
  const isIn = /^https?:/.test(url) && (await where.putIn(tab.id).then(Boolean, () => false));
  const page = isIn ? await presses.readPage(tab.id, url) : undefined;
  v.own = page ? { ...v.own, page, host: siteOf(host) } : { ...v.own, page: null };
  // What is listed there says whether Arroxy has it, whether or not a button on the page was pointed at.
  const main = page && mainOf(page.things);
  const isAlone = main !== undefined;
  const listed = main ? [main] : (page?.things ?? []).slice(0, LISTED);
  // Nobody asked about what the page only links to.
  const videos = listed.filter((t) => t.kind === "video" && t.rank !== "linked");
  for (const t of videos) void desk.look(t.link, url, isAlone);
  changed();
};

browser.runtime.onConnect.addListener((port) => {
  const who = whosePort(port, browser.runtime.id, browser.runtime.getURL(""));
  if (who === undefined) return port.disconnect();
  let view: View | undefined;
  let [isKeyed, isGone] = [false, false];
  const open = (kind: View["kind"], tab: number | undefined, whose: Whose, token?: string) =>
    (view = views.open({
      port,
      kind,
      tab,
      whose,
      ...(token === undefined ? {} : { token }),
      // A button alone doesn't keep the line open: it stands on pages for hours.
      release: kind === "button" ? () => {} : channel.hold(),
    }));
  port.onMessage.addListener((raw) => {
    const m = raw as Ask;
    if (typeof m !== "object" || m === null) return;
    if (m.is !== "key") return view ? void asked(view, m).catch(() => {}) : undefined;
    if (isKeyed) return;
    isKeyed = true;
    void ready.then(async () => {
      const key = String(m.key);
      if (typeof who === "string") {
        const { whose, over } = await whoseOwn(who, key);
        return isGone ? undefined : fillOwn(open(who, port.sender?.tab?.id, whose), key, over);
      }
      const x = keys.use(key, who);
      // Without a key it shows nothing.
      if (!x) return port.disconnect();
      const v = open(x.b.kind, who.tab, session.whose(who.tab), x.token);
      views.tell(v, { token: x.token, kind: x.b.kind });
      return fillFrame(v, x.b);
    });
  });
  port.onDisconnect.addListener(() => {
    void browser.runtime.lastError;
    isGone = true;
    if (view) views.lost(view);
    if (view?.kind === "card" && !canUndo()) void where.settled();
  });
});

// ---- The browser's own turns.

const makeMenu = async () => {
  await browser.contextMenus.removeAll();
  for (const [id, title, ...contexts] of [
    ["link", "menuLink", "link", "selection"],
    ["image", "menuImage", "image"],
    ["video", "menuVideo", "video"],
    ["audio", "menuAudio", "audio"],
    ["page", "menuPage", "page"],
  ] as const)
    browser.contextMenus.create({ id, title: browser.i18n.getMessage(title), contexts });
};
browser.contextMenus.onClicked.addListener((c, tab) => {
  void ready.then(() => presses.clicked(c, tab)).catch(() => {});
});
browser.commands.onCommand.addListener((command, tab) => {
  if (command !== "download-page") return;
  void ready
    .then(async () => {
      const [now] = tab ? [tab] : await browser.tabs.query({ active: true, currentWindow: true });
      await presses.keys(now);
    })
    .catch(() => {});
});
browser.tabs.onRemoved.addListener((tab) => {
  untaken.delete(tab);
  void ready.then(() => session.forget(tab));
});
browser.tabs.onUpdated.addListener((tab, change) => {
  void ready.then(() => {
    const { docs } = session.get();
    const doc = docs[tab];
    // A new page: what the last one had is over.  Its own script says what it has.
    if (doc && change.status === "loading" && change.url !== undefined)
      session.set({ docs: { ...docs, [tab]: { ...doc, count: 0 } } });
    // A site turned on in a private window for its tab alone: the browser puts no script there by itself.
    if (change.status === "complete" && session.of(session.whose(tab)).chose.sites?.length)
      void where.putIn(tab).catch(() => {});
  });
});
const starts = async () => {
  await ready;
  await makeMenu();
  await where.starts();
};
browser.runtime.onInstalled.addListener(({ reason }) => {
  void starts().then(async () => {
    // After an install alone: an update, or private windows allowed, loads it anew too.
    if (reason === "install" && !where.now(undefined).answered.length) await views.openFirst();
  });
});
browser.runtime.onStartup.addListener(() => void starts());
