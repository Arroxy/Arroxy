// Where the button may stand.  What decides it lies here alone: what the
// person chose, for good or in a private window's tab, what the browser
// allows, the videos it was hidden on, and whether there is an Arroxy at all.
// It keeps the page's script where that says, and tells each open page.
//
// Callers can rely on:
// - **Every open page hears each change at once,** whoever made it: the person
//   here, or in the browser's own page for the extension.
// - **The browser's permission goes back** as soon as nothing needs it
//   (permits.ts): no choice, and no card that could still bring the button back.
// - **What was picked stays picked:** a site whose permission is gone keeps its
//   place in the list, without a button, until the browser is asked again.
// - **Undo takes back one hiding and nothing else:** not another tab's, not what
//   was chosen since, and it answers no question for the person.
// - **One choice after another:** each is done, with what the browser allows
//   after it, before the next begins.
// - **A choice made in a private window** holds for its tab, asks the browser
//   for nothing and is kept nowhere.  What it says nothing of goes by the
//   settings as they are now.

import type { Browser } from "../browser.ts";
import type { Hidden, MayStand, OnYes, Settings } from "../kinds.ts";
import type { Permits } from "./permits.ts";
import type { Kept, Whose } from "./session.ts";
import {
  chosen,
  EVERY,
  isIn,
  type KeptSettings,
  originsOf,
  readSettings,
  standsAt,
} from "./settings.ts";

/** How long a card that lost the background may take to come back before what it could undo is settled. */
const BACK_MS = 10_000;
/** The page's script, as the browser knows it by. */
const SCRIPT = "page";
const PAGE_SCRIPT = "page.js";

export const makeWhere = (of: {
  readonly browser: Pick<Browser, "permissions" | "scripting" | "tabs">;
  readonly session: Kept;
  readonly settings: KeptSettings;
  readonly permits: Permits;
  /** Whether there is an Arroxy for a button to speak to. */
  readonly reached: () => boolean;
  /** Tells a tab's page whether the button may stand there. */
  readonly tell: (tab: number, may: MayStand) => void;
  /** Whether a card that can bring the button back is still open. */
  readonly canUndo: () => boolean;
  /** Something our own pages show changed. */
  readonly changed: () => void;
}) => {
  const { session, settings, permits } = of;
  const { permissions, scripting, tabs } = of.browser;
  const allows = (origins: ReadonlyArray<string>) => permissions.contains({ origins });
  /** Whether the browser lets the extension into every site, and into which of those picked. */
  let every = false;
  let held: ReadonlyArray<string> = [];

  /** What the choices need of the browser, and a card that could bring the button back. */
  const origins = (): ReadonlyArray<string> => {
    const { where, sites } = settings.get();
    const wants = [where, session.of(undefined).back?.where];
    return [
      ...(wants.includes("all") ? EVERY : []),
      ...(wants.includes("all") || wants.includes("picked") ? sites.flatMap(originsOf) : []),
    ];
  };
  permits.neededBy({ ready: Promise.all([settings.ready, session.ready]), origins });
  const now = (whose: Whose): Settings => {
    const s = settings.get();
    const { chose, hides } = session.of(whose);
    const hidden = new Set(s.hidden);
    for (const [site, is] of Object.entries(hides)) hidden[is ? "add" : "delete"](site);
    return { ...s, ...chose, hidden: [...hidden] };
  };
  /** The sites hidden from now on; a private tab keeps only how its own differ. */
  const setHidden = (sites: ReadonlyArray<string>, whose: Whose) => {
    if (whose === undefined) return settings.set({ hidden: sites });
    const { hidden } = settings.get();
    const differ = [...new Set([...sites, ...hidden])].filter(
      (x) => sites.includes(x) !== hidden.includes(x),
    );
    session.keep(whose, { hides: Object.fromEntries(differ.map((x) => [x, sites.includes(x)])) });
  };
  const lost = (s: Settings) => s.where === "all" && !every;
  const shut = () => (every ? [] : settings.get().sites.filter((x) => !held.includes(x)));
  const may = (tab: number): MayStand => {
    const whose = session.whose(tab);
    const s = now(whose);
    const doc = session.get().docs[tab];
    /** The browser is asked nothing for what a private tab picked: it let the script in with the press. */
    const own = (whose === undefined ? undefined : session.of(whose).chose.sites) ?? [];
    const isLet = (host: string) =>
      every || (s.where === "picked" && isIn([...held, ...own], host));
    return {
      on: doc !== undefined && of.reached() && standsAt(s, doc.host) && isLet(doc.host),
      show: s.show,
    };
  };
  const tell = () => {
    for (const tab of Object.keys(session.get().docs)) of.tell(Number(tab), may(Number(tab)));
    of.changed();
  };
  const putIn = (tab: number) =>
    scripting.executeScript({
      target: { tabId: tab, frameIds: [0] },
      files: [PAGE_SCRIPT],
    });
  const spreadNow = async () => {
    const s = settings.get();
    const wanted =
      s.where === "all" ? EVERY : s.where === "picked" ? s.sites.flatMap(originsOf) : [];
    const matches: Array<string> = [];
    for (const o of wanted) if (await allows([o])) matches.push(o);
    await scripting.unregisterContentScripts({ ids: [SCRIPT] }).catch(() => {});
    if (!matches.length) return;
    await scripting
      .registerContentScripts([{ id: SCRIPT, js: [PAGE_SCRIPT], matches, runAt: "document_idle" }])
      .catch(() => {});
    // Pages open now get it too, after an update as well, whose old script has lost the extension.
    for (const t of await tabs.query({ url: matches }))
      if (t.id !== undefined) void putIn(t.id).catch(() => {});
  };
  let spreading = Promise.resolve();
  /** Has the browser put the script into the pages where the button may stand, those open now included; one after another. */
  const spread = () => (spreading = spreading.then(spreadNow, spreadNow));
  const learn = async () => {
    every = await allows(EVERY);
    const { sites } = settings.get();
    const are = await Promise.all(sites.map((x) => allows(originsOf(x))));
    held = sites.filter((_, i) => are[i]);
  };
  /** Goes by what the browser allows now. */
  const look = async () => {
    await learn();
    tell();
    await spread();
  };
  /** Gives the browser back what nothing needs any more; `also`: sites that were picked until now. */
  const giveBack = (also: ReadonlyArray<string> = []) =>
    permits.giveBack([...EVERY, ...new Set([...settings.get().sites, ...also].flatMap(originsOf))]);
  let last: Promise<unknown> = Promise.resolve();
  /** Does each choice after the one before it. */
  const inTurn =
    <A extends ReadonlyArray<unknown>, R>(does: (...a: A) => Promise<R>) =>
    (...a: A): Promise<R> => {
      const its = last.then(() => does(...a));
      last = its.catch(() => {});
      return its;
    };
  const choose = inTurn(async (p: Partial<Settings>, whose: Whose): Promise<void> => {
    const isPlace = p.where !== undefined || p.sites !== undefined;
    if (isPlace) session.keep(whose, { back: null });
    if (whose !== undefined) {
      const { hidden, ...chose } = p;
      if (hidden) setHidden(hidden, whose);
      session.keep(whose, { chose: { ...session.of(whose).chose, ...chose } });
      return tell();
    }
    const was = settings.get();
    settings.set(readSettings(chosen(was, p)));
    // Only these change what the browser has to allow, and where the script goes.
    if (!isPlace) return tell();
    tell();
    await giveBack(was.sites);
    await look();
  });

  // ---- Taking the button away, and bringing it back.

  const hides = (link: string, whose: Whose): boolean =>
    session.of(undefined).videos.includes(link) || session.of(whose).videos.includes(link);
  const hide = inTurn(async (from: Hidden, whose: Whose): Promise<boolean> => {
    const m = session.of(whose);
    const { where, hidden } = now(whose);
    if ("video" in from) {
      if (hides(from.video, whose)) return false;
      session.keep(whose, { videos: [...m.videos, from.video] });
    } else if ("site" in from) {
      if (isIn(hidden, from.site)) return false;
      setHidden([...hidden, from.site], whose);
    } else {
      if (where === "off") return false;
      if (whose === undefined) {
        session.keep(whose, { back: { where } });
        settings.set({ where: "off" });
        void spread();
      } else {
        const { where: was } = m.chose;
        session.keep(whose, {
          back: was === undefined ? {} : { where: was },
          chose: { ...m.chose, where: "off" },
        });
      }
    }
    tell();
    return true;
  });
  /** Brings the button back where `hide` took it from; `tab`: where that was pressed. */
  const undo = inTurn(
    async (from: Hidden, whose: Whose, tab: number | undefined): Promise<void> => {
      const m = session.of(whose);
      if ("video" in from) {
        session.keep(whose, { videos: m.videos.filter((l) => l !== from.video) });
        // The page's script asks again only for what it forgot.
        if (tab !== undefined) of.tell(tab, { ...may(tab), on: false });
      } else if ("site" in from)
        setHidden(
          now(whose).hidden.filter((x) => x !== from.site),
          whose,
        );
      else {
        // Something else was chosen since.
        if (m.back === null) return;
        session.keep(whose, { back: null });
        if (whose === undefined) {
          settings.set(m.back);
          return look();
        }
        const { where: _, ...chose } = m.chose;
        session.keep(whose, { chose: { ...chose, ...m.back } });
      }
      tell();
    },
  );
  /** No card can bring the button back any more. */
  const settled = inTurn(async (): Promise<void> => {
    if (session.of(undefined).back === null) return;
    session.keep(undefined, { back: null });
    await giveBack();
    await look();
  });

  permissions.onAdded.addListener(() => {
    void ready.then(async () => {
      // The browser may have closed the window that asked, so the yes is heard here too.
      const { asked } = session.get();
      if (asked === null || !(await permissions.contains(asked.wants))) return look();
      session.set({ asked: null });
      await choose(asked.settings, undefined);
    });
  });
  permissions.onRemoved.addListener(() => void ready.then(look));

  const ready = Promise.all([session.ready, settings.ready]).then(async () => {
    await learn();
    // The card went, or comes back, with the background's last life.
    if (session.of(undefined).back !== null)
      setTimeout(() => {
        if (!of.canUndo()) void settled();
      }, BACK_MS);
  });
  /** As the browser or the extension starts: no card is left that could bring the button back, so what only that needed goes, and the script goes where it belongs. */
  const starts = inTurn(async (): Promise<void> => {
    if (session.of(undefined).back === null && session.get().asked === null) await giveBack();
    await spread();
  });
  return {
    ready,
    /** The settings as they hold there. */
    now,
    may,
    /** Tells every open page again, as Arroxy came or went. */
    tell,
    choose,
    /** What to set if the browser says yes to what it is asked now; none once it said no. */
    asks: (asked: OnYes | null) => session.set({ asked }),
    starts,
    putIn,
    /** What the browser allows of what was chosen: every site, whether it took that back, and the picked sites it is to be asked for again. */
    allows: (whose: Whose) => ({ every, lost: lost(now(whose)), shut: shut() }),
    hides,
    /** Takes the button away; answers whether it stood there until now, so that there is something to undo. */
    hide,
    undo,
    settled,
  };
};
export type Where = ReturnType<typeof makeWhere>;
