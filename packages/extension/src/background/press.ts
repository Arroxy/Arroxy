// What a press does, wherever it was: on the button beside a video, in what
// hangs from it, in a window of ours, in the browser's own menu or by its
// keys.  Each does one thing or says in words why not, where the press was.
//
// Callers can rely on:
// - **A press in a site's page takes one video or nothing** (`oneVideo`),
//   whatever that page said of it: the site may have tricked the person into
//   the press.  A list and a file are taken in a window of ours.
// - **The link of the browser's own menu is the browser's word,** never the
//   page's, and no page can press it: that very link is taken, a file too, but
//   never a list, which the core refuses.  A video pressed there has only the
//   link the page gives it, so it is taken as by a press in the page.
// - **It does what its words said,** or nothing where they no longer hold.

import type { Clicked as MenuClick, Tab } from "../browser.ts";
import type { Channel } from "../channel.ts";
import {
  mainOf,
  type Hidden,
  type Kind,
  type Mark,
  type Note,
  type PageLook,
  type Picking,
  type Settings,
  type Take,
  type Thing,
  type ToPage,
  type Way,
} from "../kinds.ts";
import { fileKind } from "../page/files.ts";
import { nameOf } from "../page/words.ts";
import { type Desk, isNo } from "./desk.ts";
import { linkFrom, lookFrom, pointedFrom, thingsFrom, wordsFrom } from "./doors.ts";
import type { Binding, Kept, Whose } from "./session.ts";
import { siteOf } from "./settings.ts";
import type { View, Views } from "./views.ts";
import type { Where } from "./where.ts";

/** Where a press was, and whose it is, known before anything is waited for: what answers it goes there. */
export type Place =
  | { readonly view: View }
  | { readonly tab: number; readonly page: string; readonly whose: Whose };

let notes = Date.now();
const noteOf = (
  says: string,
  params: NonNullable<Note["params"]> = {},
  ways: ReadonlyArray<Way> = [],
): Note => ({ id: ++notes, says, params, ways });
const from = (t: Thing) => ({ title: t.title, site: siteOf(new URL(t.link).hostname) });

/** The window that asks for a sign-in, where the download waits for one; never in a private window, whose cookies stay there. */
const signInWay = (m: Mark, task: string | undefined, whose: Whose): ReadonlyArray<Way> =>
  m.is === "person" && m.signIn && task !== undefined && whose === undefined
    ? [{ is: "signIn", task, site: m.signIn.site }]
    : [];

/** Opens Arroxy, at the download where there is one. */
const showOf = (task: string | undefined): Way => ({
  is: "show",
  ...(task === undefined ? {} : { task }),
});
const doneNote = (title: string, task: string | undefined): Note =>
  noteOf("done", { title }, task === undefined ? [showOf(task)] : [{ is: "folder", task }]);

/**
 * What a card that says a download was added (`its.task`) has to say by now, so
 * it never says what no longer holds: how it ended, where it did, and what
 * Arroxy itself calls it (`its.title`), once it knows.  A page may have named
 * another video, and the person sees by that title what is being downloaded.
 */
export const noteNow = (
  { note, thing }: Binding,
  m: Mark | undefined,
  {
    title,
    task,
    whose,
  }: {
    readonly title: string | undefined;
    readonly task: string | undefined;
    readonly whose: Whose;
  },
): Note | undefined => {
  if (!note || !thing || !m) return note;
  const isAdded = ["downloading", "opening", "private"].includes(note.says);
  // Of a download that Arroxy took over from the browser, only that it is there is news.
  if (!isAdded && !(note.says === "took" && m.is === "done")) return note;
  const show = showOf(task);
  switch (m.is) {
    case "done":
      return doneNote(title ?? thing.title, task);
    case "failed":
      return noteOf("failed", { ...from(thing), code: m.code }, [show]);
    case "several":
      return noteOf("several", from(thing), [{ is: "choose", several: thing }]);
    case "person":
      return noteOf("person", { ...from(thing), code: m.code ?? "" }, [
        ...signInWay(m, task, whose),
        show,
      ]);
    default: {
      const { waits: _, ...its } = note;
      return {
        ...its,
        ...(title === undefined ? {} : { params: { ...note.params, title } }),
        ...(title === undefined && (m.is === "opening" || m.is === "looking")
          ? { waits: true as const }
          : {}),
      };
    }
  }
};

export const makePresses = (of: {
  readonly desk: Desk;
  readonly channel: Channel;
  readonly session: Kept;
  readonly where: Where;
  readonly views: Views;
  readonly toPage: (tab: number, m: ToPage) => Promise<unknown>;
  /** Lets a frame say something else. */
  readonly rebind: (token: string, p: Partial<Binding>) => void;
  readonly changed: () => void;
}) => {
  const { desk, channel, session, where, views, toPage, changed } = of;
  const { bound } = views;
  const tabOf = (at: Place) => ("view" in at ? bound(at.view)?.tab : at.tab);
  const whoseOf = (at: Place): Whose => ("view" in at ? at.view.whose : at.whose);
  /** In a site's page, not in a window of ours. */
  const isInPage = (at: Place) => tabOf(at) !== undefined;

  // ---- Short words, and where they show.

  const say = (at: Place, note: Note, thing?: Thing): void => {
    const b = "view" in at ? bound(at.view) : undefined;
    const tab = tabOf(at);
    if (tab === undefined) {
      if ("view" in at) at.view.own = { ...at.view.own, note };
      return changed();
    }
    const its = thing ?? b?.thing;
    const open = [...views.all].find((v) => v.kind === "card" && v.tab === tab);
    const more = {
      note,
      ...(b?.at === undefined ? {} : { at: b.at }),
      ...(its ? { thing: its } : {}),
    };
    if (open?.token !== undefined) {
      of.rebind(open.token, more);
      return changed();
    }
    const doc = session.get().docs[tab]?.id;
    if (doc === undefined) return;
    const page = b?.page ?? ("page" in at ? at.page : "");
    views.hang("card", { kind: "card", tab, doc, page, dark: b?.dark ?? false, ...more });
  };
  /** Why it wasn't done, in words, with the way on. */
  const sayNo = (at: Place, no: string, t?: Thing, task?: string): void => {
    // A button shows by itself what its download has become.
    if (no === "stale" && isInPage(at)) return;
    if (no === "missing") return void views.openFirst();
    const ways: ReadonlyArray<Way> = no === "off" || no === "stale" ? [] : [showOf(task)];
    say(at, noteOf("no", { code: no, title: t?.title ?? "" }, ways));
  };
  const unsure = (at: Place) => say(at, noteOf("unsure", {}, [{ is: "choose" }]));

  // ---- Downloading.

  /** A download of this link was begun on the page a tab shows. */
  const begun = (tab: number, link: string) => {
    const { docs } = session.get();
    const doc = docs[tab];
    if (doc)
      session.set({ docs: { ...docs, [tab]: { ...doc, took: [...doc.took, link].slice(-50) } } });
  };
  interface How extends Take {
    readonly page: string;
    /** What the page said of it may be wrong: one video or nothing. */
    readonly oneVideo?: true;
    readonly again?: true;
    readonly replaces?: string;
  }
  const takeOne = async (at: Place, t: Thing, { replaces, ...how }: How) => {
    const [tab, whose] = [tabOf(at), whoseOf(at)];
    if (replaces !== undefined) await desk.press(replaces, "cancel");
    if (tab !== undefined) {
      begun(tab, t.link);
      if (channel.standing().is !== "ready") say(at, noteOf("opening", from(t)), t);
    }
    const { page, ...takes } = how;
    const from_ = tab ?? ("view" in at ? at.view.active : undefined);
    const r = await desk.take([t], { ...takes, from: { page, whose, tab: from_ } });
    if (how.profile !== undefined) {
      const { profile } = how;
      const { recent } = where.now(whose);
      void where.choose(
        { recent: [profile, ...recent.filter((k) => k !== profile)].slice(0, 3) },
        whose,
      );
    }
    if (isNo(r)) return sayNo(at, r.no, t);
    if (tab === undefined)
      // The toolbar's window shows the download itself.
      return "view" in at && at.view.kind === "window"
        ? say(at, noteOf("added", { count: r.tasks.length, skipped: r.skipped }))
        : undefined;
    const [task] = r.tasks;
    const button = "view" in at ? bound(at.view)?.at : undefined;
    const ways: ReadonlyArray<Way> =
      task === undefined
        ? []
        : [
            ...(button !== undefined ? [{ is: "change" as const, task }] : []),
            { is: "cancel", task },
          ];
    const first = whose !== undefined && !session.get().told;
    if (first) session.set({ told: true });
    return say(at, noteOf(first ? "private" : "downloading", from(t), ways), t);
  };
  /** Downloads what a menu was asked for, or what a window of ours has. */
  const take = async (v: View, m: Take & { readonly things?: unknown; readonly again?: true }) => {
    const b = bound(v);
    const how: Take = {
      ...(typeof m.profile === "string" ? { profile: m.profile } : {}),
      ...(m.part ? { part: m.part } : {}),
      ...(m.subtitles === true ? { subtitles: true } : {}),
    };
    if (b) {
      if (!b.thing || v.kind !== "menu") return;
      const button = views.button(b.tab, b.at);
      views.unhang(b.tab, "menu");
      return takeOne(
        button ? { view: button } : { tab: b.tab, page: b.page, whose: v.whose },
        b.thing,
        {
          ...how,
          page: b.page,
          oneVideo: true,
          ...(b.replaces === undefined ? {} : { replaces: b.replaces }),
        },
      );
    }
    const things = thingsFrom(m.things);
    const page = v.page ?? "";
    const [one] = things;
    if (one && things.length === 1)
      return takeOne({ view: v }, one, {
        ...how,
        page,
        ...(m.again === true
          ? { again: true }
          : one.kind === "video"
            ? { oneVideo: true as const }
            : {}),
      });
    const r = await desk.take(things, { ...how, from: { page, whose: v.whose, tab: v.active } });
    if (isNo(r)) return sayNo({ view: v }, r.no);
    say({ view: v }, noteOf("added", { count: r.tasks.length, skipped: r.skipped }));
  };
  const pick = (at: Place, p: Picking) => {
    const tab = tabOf(at) ?? ("view" in at ? at.view.active : undefined);
    return views.openWindow({ ...p, ...(tab === undefined ? {} : { tab }) }, whoseOf(at));
  };
  /** Opens the window that asks for the sign-in at a site, for a download that waits for it or for any. */
  const signIn = (at: Place, site: string, task: string | undefined) =>
    whoseOf(at) === undefined
      ? pick(at, { title: "", signIn: { site, ...(task === undefined ? {} : { task }) } })
      : undefined;
  const readPage = async (
    tab: number,
    url: string,
    by: Omit<Extract<ToPage, { readonly is: "look" }>, "is"> = {},
  ): Promise<PageLook | undefined> => lookFrom(await toPage(tab, { is: "look", ...by }), url);
  /** What the page has, to pick from in a window of ours, first what stands nearest to the video whose link wasn't sure: its own link at the least, so nothing only where the page is gone. */
  const choose = async (at: Place, button: number | undefined) => {
    const tab = tabOf(at);
    const page = "page" in at ? at.page : "";
    const near = { choose: true as const, ...(button === undefined ? {} : { at: button }) };
    const look = tab === undefined ? undefined : await readPage(tab, page, near);
    if (!look?.things.length) return say(at, noteOf("nothing"));
    const isSaid = look.things.some((t) => t.rank === "likely" || t.rank === "maybe");
    return pick(at, {
      title: look.title,
      page,
      things: look.things,
      ...(isSaid ? {} : { unsaid: true }),
    });
  };

  // ---- The button, and what hangs from it.

  /** The button's press, as its words said (`words`). */
  const press = async (v: View, b: Binding, words: string) => {
    const t = b.thing;
    const at: Place = { view: v };
    if (!t) return unsure(at);
    const m = desk.mark(t.link, v.whose);
    if (m.is !== words) return changed();
    const task = desk.taskOf(t.link, v.whose);
    const does = async (code: string) => {
      const no = task === undefined ? { no: "stale" } : await desk.press(task, code);
      if (no) sayNo(at, no.no, t, task);
    };
    const show = showOf(task);
    const both: ReadonlyArray<Way> = [
      show,
      ...(task === undefined ? [] : [{ is: "cancel" as const, task }]),
    ];
    switch (m.is) {
      case "new":
        return takeOne(at, t, { page: b.page, oneVideo: true });
      case "running":
        return does("pause");
      case "paused":
        return does("resume");
      case "done":
        return does("open_file");
      case "failed":
        return does("retry");
      case "several":
        return pick(at, { title: t.title, page: b.page, several: t });
      case "closed":
        return start(at);
      case "person":
        return say(
          at,
          noteOf("person", { ...from(t), code: m.code ?? "" }, [
            ...signInWay(m, task, v.whose),
            ...both,
          ]),
        );
      case "waits":
        return say(at, noteOf("waits", { ...from(t), code: m.code }, both));
      case "had":
        return say(at, noteOf("had", from(t), [show]));
      case "there":
        return say(at, noteOf("coming", from(t), [show]));
      case "opening":
      case "looking":
      case "line":
        return say(at, noteOf("coming", from(t), both));
    }
  };
  /** Opens what the button's two small parts do, or closes it where it is open. */
  const hang = (v: View, b: Binding, what: "menu" | "hide") => {
    const open = [...views.all].some(
      (x) => x.tab === b.tab && x.kind === what && bound(x)?.at === b.at,
    );
    views.unhang(b.tab, "menu");
    if (open) return;
    if (!b.thing && what === "menu") return unsure({ view: v });
    const { note: _, ...its } = b;
    views.hang("menu", { ...its, kind: what });
  };
  const hide = async (v: View, b: Binding, what: "video" | "site" | "all"): Promise<void> => {
    const { whose } = v;
    const host = siteOf(new URL(b.page).hostname);
    const at: Place = { tab: b.tab, page: b.page, whose };
    views.unhang(b.tab, "menu");
    const hides = async (says: string, from: Hidden) => {
      const isNew = await where.hide(from, whose);
      const note = whose === undefined ? says : `${says}Tab`;
      say(at, noteOf(note, { site: host }, isNew ? [{ is: "unhide", from }] : []));
    };
    if (what === "site") return hides("hiddenSite", { site: host });
    if (what === "all") return hides("hiddenAll", { all: true });
    if (!b.thing) return;
    await hides("hiddenVideo", { video: b.thing.link });
    // Only now, as the page's script may ask for a new button at once.
    if (b.at !== undefined) void toPage(b.tab, { is: "leave", at: b.at });
  };
  /** Cancels the download of the video a frame is for. */
  const cancel = async (v: View, t: Thing, b: Binding) => {
    views.unhang(b.tab, "menu");
    const task = desk.taskOf(t.link, v.whose);
    const no = task === undefined ? undefined : await desk.press(task, "cancel");
    if (no) sayNo({ tab: b.tab, page: b.page, whose: v.whose }, no.no, t, task);
  };

  // ---- A card's ways on.

  const way = async (v: View, id: number, n: number) => {
    const b = bound(v);
    const note = b?.note ?? v.own.note;
    const does = note?.id === id ? note.ways[n] : undefined;
    if (!does) return;
    const at: Place = b ? { tab: b.tab, page: b.page, whose: v.whose } : { view: v };
    const closes = () => {
      if (b) return views.unhang(b.tab, "card");
      v.own = { ...v.own, note: null };
      changed();
    };
    switch (does.is) {
      case "cancel":
      case "folder": {
        const no = await desk.press(does.task, does.is === "cancel" ? "cancel" : "show_folder");
        return no ? sayNo({ view: v }, no.no, undefined, does.task) : closes();
      }
      case "change": {
        closes();
        if (!b) return;
        const { note: _, ...its } = b;
        return views.hang("menu", { ...its, kind: "menu", replaces: does.task });
      }
      case "choose": {
        closes();
        const { several } = does;
        if (!several) return choose(at, b?.at);
        return pick(at, {
          title: several.title,
          several,
          ...(b ? { page: b.page } : {}),
        });
      }
      case "signIn":
        closes();
        return signIn(at, does.site, does.task);
      case "show":
        closes();
        return void channel.show(does.task);
      case "leave": {
        const { big } = where.now(undefined);
        const not = [...new Set([...big.not, does.site])];
        await where.choose({ big: { ...big, not } }, undefined);
        return closes();
      }
      case "unhide":
        await where.undo(does.from, v.whose, b?.tab);
        return closes();
    }
  };
  const start = async (at: Place) => {
    const a = await channel.start();
    if ("failed" in a) sayNo(at, a.failed);
  };
  const show = async (at: Place, task?: string) => {
    const a = await channel.show(task);
    if ("failed" in a) sayNo(at, a.failed);
  };

  // ---- The browser's own menu and keys.

  /** A press there, for a page; `closed` where the browser lets no extension into it. */
  const onPage = async (
    tab: Tab | undefined,
    does: (at: Extract<Place, { readonly tab: number }>) => unknown,
    closed: (whose: Whose, tab: number) => unknown,
  ) => {
    if (tab?.id === undefined) return;
    const whose = session.meet(tab.id, tab.incognito);
    const page = linkFrom(tab.url);
    // The card needs the page's script, and the press lets it in.
    const isIn = page !== undefined && (await where.putIn(tab.id).then(Boolean, () => false));
    if (page === undefined || !isIn) return closed(whose, tab.id);
    await toPage(tab.id, { is: "close", what: "menu" });
    return does({ tab: tab.id, page, whose });
  };
  /** A window of ours that says why there is nothing: no card can stand in such a page. */
  const sayClosed = (whose: Whose) => views.openWindow({ title: "", things: [] }, whose);
  /** The page's one video at once (`one`), or a window to pick from what it has. */
  const wholePage = (tab: Tab | undefined, one: boolean) =>
    onPage(
      tab,
      async (at) => {
        const look = await readPage(at.tab, at.page);
        const main = look && mainOf(look.things);
        if (!look?.things.length) return say(at, noteOf("nothing"));
        if (one && main && look.shape === "some" && main.kind === "video")
          return takeOne(at, main, { page: at.page, oneVideo: true });
        return pick(at, {
          title: look.title,
          page: at.page,
          things: look.things,
          ...(look.shape === "list" ? { all: true } : {}),
        });
      },
      sayClosed,
    );
  const clicked = (c: MenuClick, tab: Tab | undefined) => {
    const named = linkFrom(c.linkUrl);
    const src = linkFrom(c.srcUrl);
    /** A link the browser itself named, wherever it was pressed. */
    const takeNamed = (t: Thing) =>
      onPage(
        tab,
        (at) => takeOne(at, t, { page: at.page }),
        (whose, from_) => views.openWindow({ title: t.title, things: [t], tab: from_ }, whose),
      );
    const file = (kind: Kind) =>
      src === undefined
        ? onPage(tab, (at) => say(at, noteOf("nothing")), sayClosed)
        : takeNamed({ link: src, title: nameOf(src), kind });
    switch (c.menuItemId) {
      case "page":
        return wholePage(tab, false);
      case "image":
        return file("picture");
      case "audio":
        return file("sound");
      case "video":
        return onPage(
          tab,
          async (at) => {
            const frame = (c.frameId ?? 0) === 0 ? undefined : (c.frameUrl ?? "");
            const p = pointedFrom(
              await toPage(at.tab, {
                is: "clicked",
                ...(c.srcUrl === undefined ? {} : { src: c.srcUrl }),
                ...(frame === undefined ? {} : { frame }),
              }),
            );
            return p && "thing" in p
              ? takeOne(at, p.thing, { page: at.page, oneVideo: true })
              : unsure(at);
          },
          sayClosed,
        );
      case "link": {
        if (c.linkUrl === undefined)
          return onPage(
            tab,
            async (at) => {
              const things = thingsFrom(await toPage(at.tab, { is: "selected" }));
              return things.length
                ? pick(at, { title: "", page: at.page, things, all: true })
                : say(at, noteOf("noLinks"));
            },
            sayClosed,
          );
        if (named === undefined) return onPage(tab, (at) => say(at, noteOf("nothing")), sayClosed);
        const kind = fileKind(named) ?? "video";
        return onPage(
          tab,
          async (at) => {
            const title = wordsFrom(await toPage(at.tab, { is: "words", link: named }));
            return takeOne(
              at,
              { link: named, title: title || nameOf(named), kind },
              { page: at.page },
            );
          },
          (whose, from_) =>
            views.openWindow(
              {
                title: nameOf(named),
                things: [{ link: named, title: nameOf(named), kind }],
                tab: from_,
              },
              whose,
            ),
        );
      }
    }
    return undefined;
  };

  return {
    sayNo,
    /** Says on a page that Arroxy has a download begun on it, where a card may stand there, and once it is done says that there. */
    took: (
      at: Extract<Place, { readonly tab: number }>,
      site: string,
      its: { readonly link: string; readonly title: string; readonly task: string },
    ) => {
      const { link, title, task } = its;
      begun(at.tab, link);
      const ways: ReadonlyArray<Way> = [showOf(task), { is: "leave", site }];
      say(at, noteOf("took", { title }, ways), { link, title, kind: "file" });
    },
    /**
     * Says that a download is there, on each page it was begun on, where the
     * card says nothing else; answers the tabs where it stands now.
     */
    ended: (task: string): ReadonlyArray<number> => {
      const its = desk.of(task);
      if (!its) return [];
      const thing: Thing = { ...its, kind: "file" };
      return Object.entries(session.get().docs).flatMap(([id, doc]) => {
        const tab = Number(id);
        if (!doc.took.includes(its.link)) return [];
        const open = [...views.all].find((v) => v.kind === "card" && v.tab === tab);
        if (open && bound(open)?.thing?.link !== its.link) return [];
        const at = { tab, page: doc.page, whose: session.whose(tab) };
        say(at, doneNote(its.title, task), thing);
        return [tab];
      });
    },
    press,
    hang,
    take,
    hide,
    cancel,
    way,
    start,
    show,
    pick,
    signIn,
    readPage,
    /** What a download in a list offers. */
    row: async (v: View, task: string, code: string) => {
      const no = await desk.press(task, code);
      if (no) sayNo({ view: v }, no.no, undefined, task);
    },
    /** The choice that holds from now on: the button only where one points. */
    point: (b: Binding, whose: Whose) => {
      views.unhang(b.tab, "menu");
      return where.choose({ show: "point" } satisfies Partial<Settings>, whose);
    },
    /** A press in the browser's own menu, and one by its keys. */
    clicked,
    keys: (tab: Tab | undefined) => wholePage(tab, true),
  };
};
