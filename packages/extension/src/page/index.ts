// The one script that goes into a page: says what stands on it, and gives the
// extension's frames their place.  It runs where the person let the button
// stand, and elsewhere only on a press.  It learns where a button may stand,
// never what Arroxy has or does, and nothing it says starts a download.

import { browser } from "../browser.ts";
import type { FromPage, MayStand, Stood, ToPage } from "../kinds.ts";
import { site } from "../site.ts";
import { makeFloat } from "./float.ts";
import { makeHang } from "./hang.ts";
import { makeLayer } from "./layer.ts";
import { type Click, makeLinks, videoIn } from "./links.ts";
import { up } from "./tree.ts";

/** How often the page is looked at again. */
const BEAT_MS = 1000;
/** The whole page is read often while it is new, then this seldom. */
const SELDOM_MS = 15_000;
/** How long after the browser's menu closed the word of what was pressed there may take, while the pointer goes on. */
const WENT_MS = 1500;

/** How light a colour is, 0 to 1; none for one that lets through what lies behind it. */
const lightness = (css: string): number | undefined => {
  const [, kind = "", rest = ""] = /^([a-z]+)\((.*)\)$/.exec(css) ?? [];
  const [a = 0, b = 0, c = 0, alpha = 1, ...more] = (rest.match(/-?[\d.]+(e-?\d+)?%?/g) ?? []).map(
    (x) => (x.endsWith("%") ? Number.parseFloat(x) / 100 : Number(x)),
  );
  if (rest === "" || more.length > 0 || alpha < 0.9) return undefined;
  if (kind.startsWith("ok")) return a;
  if (kind === "lab" || kind === "lch") return a / 100;
  const sum = a * 0.3 + b * 0.59 + c * 0.11;
  return kind === "color" ? sum : sum / 255;
};
/** Whether the page is a dark one. */
const isDark = (): boolean => {
  for (let el: Element | null = document.body; el; el = up(el)) {
    const l = lightness(getComputedStyle(el).backgroundColor);
    if (l !== undefined) return l < 0.5;
  }
  return matchMedia("(prefers-color-scheme: dark)").matches;
};

const start = () => {
  // `randomUUID` is missing on a page without encryption.
  const doc = [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join("-");
  const links = makeLinks(document, site);
  const layer = makeLayer(document);
  /** Tells the background; answers nothing once this script's extension is gone, whose calls then throw. */
  const say = async (
    m: FromPage extends infer M ? (M extends unknown ? Omit<M, "doc"> : never) : never,
  ): Promise<unknown> => {
    try {
      return await browser.runtime.sendMessage({ ...m, doc });
    } catch {
      return undefined;
    }
  };

  let may: MayStand = { on: false, show: "point" };
  let beat: ReturnType<typeof setInterval> | undefined;
  const float = makeFloat({
    layer,
    standing: links.standing,
    thing: (p) => links.thingOf(p),
    leads: links.leads,
    meet: links.meet,
    stand: async (at, thing, how) => {
      const stood = (await say({
        is: "stand",
        at,
        ...how,
        dark: isDark(),
        ...(thing === undefined ? {} : { thing }),
      })) as Stood | undefined;
      return stood?.frame === undefined ? undefined : browser.runtime.getURL(stood.frame);
    },
    pointed: (at) => void say({ is: "pointed", at }),
    gone: (at) => void say({ is: "gone", at }),
    moved: () => hang.seat(),
  });
  const away = () => void say({ is: "away" });
  const hang = makeHang(layer, float, away);

  // ---- Looking at the page again and again, only where the button may stand.
  let url = location.href;
  let since = Date.now();
  let looked = 0;
  let count = -1;
  /** A video came since the page was read. */
  let stale = false;
  const step = () => {
    // Loaded anew or removed: another script takes over here, or none.
    if (browser.runtime?.id === undefined) return end();
    if (document.hidden) return;
    const now = Date.now();
    if (url !== location.href) {
      url = location.href;
      [since, looked, count] = [now, 0, -1];
    }
    float.beat();
    const every = Math.min(SELDOM_MS, Math.max(BEAT_MS, now - since));
    if (now - looked < (stale ? BEAT_MS : every)) return;
    [looked, stale] = [now, false];
    const has = links.count();
    if (has !== count) void say({ is: "count", count: has });
    count = has;
  };
  let soon: ReturnType<typeof setTimeout> | undefined;
  const comes = (n: Node) =>
    n instanceof Element &&
    (/^(video|iframe)$/.test(n.localName) || n.querySelector("video, iframe") !== null);
  // A video that comes into the page, or a move to another address, is seen at once and not at the next beat.
  const watch = new MutationObserver((changes) => {
    if (soon !== undefined) return;
    const came = changes.some((c) => [...c.addedNodes].some(comes));
    stale ||= came;
    if (!came && url === location.href) return;
    soon = setTimeout(() => {
      soon = undefined;
      step();
    }, 50);
  });
  const wake = () => {
    if (beat !== undefined) return;
    beat = setInterval(step, BEAT_MS);
    addEventListener("popstate", step);
    watch.observe(document.documentElement, { subtree: true, childList: true });
    step();
  };
  const sleep = () => {
    clearInterval(beat);
    beat = undefined;
    removeEventListener("popstate", step);
    watch.disconnect();
  };
  const stands = (now: MayStand) => {
    may = now;
    float.may(now);
    if (now.on) wake();
    else sleep();
  };

  // ---- What the person pressed on the page itself.
  /** The last right-click in the page itself: what it says holds for one use of the menu. */
  let clicked: Click | undefined;
  /** When the pointer went on from there: with the browser's menu open the page hears of no move. */
  let wentOn: number | undefined;
  /** A browser may open its menu without a word to the page, or a site keep the word from it; that the button went down is heard. */
  const menu = (e: MouseEvent) => {
    if (!e.isTrusted || (e.type === "pointerdown" && e.button !== 2)) return;
    const el = e.composedPath()[0];
    clicked = { el: el instanceof Element ? el : undefined, x: e.clientX, y: e.clientY };
    wentOn = undefined;
    addEventListener("pointermove", goesOn, { capture: true, passive: true });
  };
  const goesOn = (e: PointerEvent) => {
    if (clicked && Math.hypot(e.clientX - clicked.x, e.clientY - clicked.y) < 20) return;
    wentOn = performance.now();
    removeEventListener("pointermove", goesOn, true);
  };
  const press = (e: PointerEvent) => {
    if (e.isTrusted && hang.open("menu")) {
      hang.close("menu");
      away();
    }
  };
  // The keys may still go to the page while the menu is open.
  const key = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.key !== "Escape" || !hang.open("menu")) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    hang.close("menu");
    away();
  };
  const hear = (m: ToPage): unknown => {
    switch (m.is) {
      case "may":
        return stands(m);
      case "drawn":
        return float.drawn(m.at);
      case "over":
        return float.over(m.at, m.over);
      case "stay":
        return float.stay(m.at, m.stay);
      case "leave":
        return float.leave(m.at);
      case "hang":
        return hang.hang(m.what, browser.runtime.getURL(m.frame), isDark(), m.at);
      case "height":
        return hang.height(m.what, m.height);
      case "close":
        return hang.close(m.what);
      case "still":
        return m.what === "button" ? m.at !== undefined && float.still(m.at) : hang.still(m.what);
      case "look":
        return links.look(
          m.at === undefined ? (m.choose ? links.unsure() : undefined) : float.of(m.at)?.p,
          { isUnsure: m.choose === true },
        );
      case "words":
        return links.wordsOf(m.link);
      case "clicked": {
        const isLast = wentOn === undefined || performance.now() - wentOn < WENT_MS;
        const click = clicked && { ...clicked, isLast };
        clicked = undefined;
        return links.clicked(m, click);
      }
      case "selected":
        return links.selected();
      case "moment": {
        const v = float.of(m.at);
        return Math.floor((v && videoIn(v.p)?.currentTime) ?? 0);
      }
    }
  };
  const heard = (m: unknown, _: unknown, reply: (answer: unknown) => void) => {
    reply(hear(m as ToPage) ?? true);
    return false;
  };

  /** The browser brings a page back as it was left, but its frames have lost the extension. */
  const back = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    hang.end();
    float.may({ ...may, on: false });
    void here();
  };
  const here = async () => {
    const now = (await say({ is: "here" })) as MayStand | undefined;
    if (now) stands(now);
  };
  const end = () => {
    sleep();
    hang.end();
    float.end();
    layer.end();
    removeEventListener("contextmenu", menu, true);
    removeEventListener("pointerdown", menu, true);
    removeEventListener("pointermove", goesOn, true);
    removeEventListener("pointerdown", press, true);
    removeEventListener("keydown", key, true);
    removeEventListener("pageshow", back);
  };

  // What an earlier load of the extension left.
  for (const el of document.querySelectorAll("arroxy-layer")) el.remove();
  browser.runtime.onMessage.addListener(heard);
  addEventListener("contextmenu", menu, true);
  addEventListener("pointerdown", menu, true);
  addEventListener("pointerdown", press, true);
  addEventListener("keydown", key, true);
  addEventListener("pageshow", back);
  // A page the browser loaded in advance is no tab's own yet, and is heard only once it is shown.
  if ((document as { readonly prerendering?: boolean }).prerendering === true)
    document.addEventListener("prerenderingchange", () => void here(), { once: true });
  else void here();
};

// A page gets the script by itself where the button may stand, and again by a press.
const g = globalThis as { arroxyHere?: boolean };
if (!g.arroxyHere && window.top === window) {
  g.arroxyHere = true;
  start();
}
