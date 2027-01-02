// Which videos a page shows, and what a press on each downloads.
//
// Callers can rely on:
// - **A video has a link only where the page proves it** (`own.ts`).  A wrong
//   one downloads someone else's video, so anywhere else nothing is said and the
//   person picks from what stands around it, the nearest first (`look`).  Then
//   there is always something to pick, the page's own link at the least.
// - **A video is called by its own words,** and by the page's title only where
//   the page is about it: the title of a list, or of what was searched for, is
//   no video's.
// - **What the browser itself names comes before what the page says,** for a
//   right-click: the video's file, and the address of the frame it is in.  It
//   says which video is meant; a click the page heard says so only where it
//   agrees.
// - **Reading changes nothing on the page** and asks nothing of its site.

import type { Clicked, Kind, PageLook, Pointed, Rank, Thing } from "../kinds.ts";
import type { SiteRule } from "../siteRule.ts";
import { fileKind } from "./files.ts";
import { calls, isItem, isLetPlay, isOneItem, isPlayerAt, names } from "./address.ts";
import { makeFilms } from "./films.ts";
import { makeOwn, type Player, POST } from "./own.ts";
import { around, boxOf, type Deep, holds, makeDeep, overlap, shows, up, visible } from "./tree.ts";
import { isName, LIVE, nameOf, one } from "./words.ts";

/** Where the page itself heard a right-click. */
export interface Click {
  readonly el: Element | undefined;
  readonly x: number;
  readonly y: number;
  /** Nothing was done on the page since, so it is the one the browser's menu opened for. */
  readonly isLast?: boolean;
}

const isVideo = (p: Element): p is HTMLVideoElement => p.localName === "video";
/** The video of a player, which may be the box around it. */
export const videoIn = (p: Player | undefined): HTMLVideoElement | null =>
  p === undefined || isVideo(p) ? (p ?? null) : p.querySelector("video");

/** Frames put into a page as a player is, which hold a map, a post or a form. */
const NO_PLAYER =
  /\/maps\b|\/\/(platform\.(twitter|x)\.com|([^/]+\.)?(spotify|codepen|codesandbox|figma|datawrapper|infogram|typeform|airtable|calendly|canva)\.(com|io|de|dwcdn\.net)|docs\.google\.com|calendar\.google\.com)\//i;

const isPlayerFrame = (f: HTMLIFrameElement): boolean => {
  const u = URL.parse(f.src);
  const { width, height } = boxOf(f);
  return (
    u !== null &&
    /^https?:$/.test(u.protocol) &&
    !NO_PLAYER.test(u.href) &&
    (isPlayerAt(u) || isLetPlay(f, width, height))
  );
};

/** The most a page is read for, so a page of a million links costs no more than one of a thousand. */
const MOST_THINGS = 500;
/** More silent loops than this, each with a link of its own, are no decoration. */
const WALL = 2;
/** No film is this long, in seconds: a player may write a great number for a film without an end. */
const ENDLESS = 864_000;
/** As long as a title is ever shown. */
const TITLE = 200;

/** Reads the page of `doc`; `site`: the one site's own rule. */
export const makeLinks = (doc: Document, site: SiteRule, deep: Deep = makeDeep(doc)) => {
  const view = doc.defaultView!;
  const here = () => new URL(doc.location.href);
  const its = () => (site.at(here().hostname) ? site : undefined);

  /** A link as it is kept: whole, less the place in its page; a known site's by its one address. */
  const clean = (href: string): string => {
    const u = new URL(href, doc.baseURI);
    const known = site.video(u);
    if (known !== undefined) return known;
    u.hash = "";
    return u.href;
  };
  const own = makeOwn(doc, its, deep, clean);
  const films = makeFilms(doc, deep, own);
  const meta = (property: string): string =>
    doc.querySelector<HTMLMetaElement>(`meta[property='${property}']`)?.content ?? "";
  const [first, firstTitle] = [new URL(doc.location.href), doc.title];
  const pageTitle = (): string => {
    // A site that turned its page over may have left the last one's title; one
    // that only dropped a word from the address it was opened at has not.
    if (doc.title === firstTitle && !isOneItem(first, new URL(doc.location.href))) {
      const its = own.wordsFor(doc.location.href);
      if (its !== undefined) return its;
    }
    let t = one(doc.title).replace(/^\(\d+\)\s*/, "");
    for (const end of [one(meta("og:site_name")), its()?.name ?? ""])
      if (end !== "" && t.toLowerCase().endsWith(end.toLowerCase()))
        t = t.slice(0, -end.length).replace(/[\s\-–—|·:]+$/, "");
    return t || here().hostname.replace(/^www\./, "");
  };

  // ---- Players.

  /**
   * Kept out of sight until it plays, itself or with its player, with its
   * picture or the site's words drawn in its place: a box around it, no larger,
   * is seen.  What is hidden with words or a link of its own is another card.
   */
  const isBehind = (p: Player): boolean => {
    const r = boxOf(p);
    if (r.width < 200 || r.height < 110 || shows(p)) return false;
    for (let a = up(p); a; a = up(a)) {
      const b = boxOf(a);
      if (b.width > r.width * 1.1 || b.height > r.height * 1.1) return false;
      if (visible(a, r.width * 0.9, r.height * 0.9)) return true;
      if (a.matches("a") || a.querySelector("a[href], h1, h2, h3, h4")) return false;
    }
    return false;
  };
  const players = (): ReadonlyArray<Player> => {
    const rule = its();
    const own = (v: HTMLVideoElement): Player => rule?.box(doc, v) ?? v;
    const films = deep.all<HTMLVideoElement>("video");
    const isFull = (v: HTMLVideoElement) =>
      Boolean(v.currentSrc || v.srcObject || v.duration || v.poster || v.querySelector("source"));
    const all: Array<Player> = films.filter(isFull).map(own);
    const box = rule?.page(here()) === "video" ? rule.box(doc) : undefined;
    if (box) all.push(box);
    const seen = all.filter((p) => visible(p, 200, 110));
    // A player may get its film only as it is played; beside one with a film, an empty one is there for adverts.
    for (const v of films)
      if (!isFull(v) && visible(v, 200, 110) && !seen.some((o) => overlap(o, v))) seen.push(own(v));
    return [
      ...new Set([
        ...seen,
        ...all.filter((p) => isBehind(p) && !seen.some((o) => overlap(o, p))),
        ...deep
          .all<HTMLIFrameElement>("iframe")
          .filter((f) => visible(f, 300, 160) && isPlayerFrame(f)),
      ]),
    ];
  };

  // ---- What a video is, in words.

  const lengthOf = (p: Player | undefined): Pick<Thing, "secs" | "live"> => {
    const v = p && videoIn(p);
    if (!v || its()?.advert(doc)) return {};
    if (v.duration > ENDLESS) return v.paused ? {} : { live: true };
    return Number.isFinite(v.duration) && v.duration > 0 ? { secs: Math.round(v.duration) } : {};
  };
  const thing = (link: string, title: string, kind: Kind, more: Partial<Thing> = {}): Thing => ({
    link,
    title: (one(title) || (kind === "video" ? calls(new URL(link)) : nameOf(link))).slice(0, TITLE),
    kind,
    ...more,
  });
  const postWords = (p: Player): string => {
    const post = around(p, (x) => x.matches(POST));
    const among = ["[data-testid=tweetText], [lang]", "h1, h2, h3", "p, [dir=auto]"];
    for (const which of post ? among : [])
      for (const el of post!.querySelectorAll(which)) {
        const words = own.isSomeonesName(el) ? "" : own.lineOf(el);
        if (isName(words)) return words;
      }
    return "";
  };
  /** What the page shows of the video before anything is asked of its site. */
  const shownOf = (p: Player | undefined): Partial<Thing> => ({
    ...lengthOf(p),
    ...(videoIn(p)?.mediaKeys ? { locked: true } : {}),
  });
  /** What a press on this video downloads; none where its link isn't sure. */
  const thingOf = (p: Player, all?: ReadonlyArray<Player>, frame?: string): Thing | undefined => {
    const among = all ?? players();
    const f = own.linkOf(p, among, frame);
    if (!f) return undefined;
    const words = (): string => {
      if (f.how === "page") return pageTitle();
      // A frame's own title speaks of its film, a post's words of all that is in it.
      if (f.how === "card")
        return postWords(p) || own.wordsFor(f.link) || own.wordsBy(p, among) || "";
      // The one film of a story is what the story is about.
      const isAbout = among.length === 1 && own.isAboutOne(here());
      return f.words || postWords(p) || (isAbout ? pageTitle() : "");
    };
    return thing(f.link, words(), "video", shownOf(p));
  };
  /** The page itself, as a video: what it is about, though its player may not show yet. */
  const pageThing = (p?: Player): Thing =>
    thing(clean(here().href), pageTitle(), "video", shownOf(p));

  /** A moving background, not something to watch; one that hasn't said its length yet counts as one. */
  const isDecor = (p: Player): boolean =>
    isVideo(p) && p.muted && p.loop && !p.controls && !(p.duration > 15);
  /** The videos a button may stand at: no moving background. */
  const standing = (): ReadonlyArray<Player> => {
    const all = players();
    own.watch(all);
    if (names(here())) return all;
    const links = new Map(
      all.filter(isDecor).map((p) => {
        const f = own.linkOf(p, all);
        return [p, f?.how === "card" && isItem(new URL(f.link)) ? f.link : undefined] as const;
      }),
    );
    // A wall of clips that all play so: they are what the page is for, whatever its links look like.
    const isWall = new Set(links.values()).size > WALL;
    return all.filter((p) => {
      const link = links.get(p);
      return !links.has(p) || (link !== undefined && (isWall || names(new URL(link))));
    });
  };

  const placeOf = (p: Player | undefined): Pick<PageLook, "at"> => {
    const r = p && boxOf(p);
    if (!r || r.top >= view.innerHeight || r.bottom <= 0) return {};
    const [x, y] = [Math.max(0, r.left), Math.max(0, r.top)];
    return {
      at: {
        x,
        y,
        width: Math.min(r.right, view.innerWidth) - x,
        height: Math.min(r.bottom, view.innerHeight) - y,
        wide: view.innerWidth,
      },
    };
  };
  /** Whether a link in `box`, or the one it lies in, leads to `link`. */
  const leads = (box: Element, link: string): boolean => {
    const over = around(box, (x) => x.matches("a[href]")) as HTMLAnchorElement | undefined;
    return [...own.linksIn(box), ...(over ? [over] : [])].some((a) => clean(a.href) === link);
  };
  /** That it plays now is written on it. */
  const saysLive = (p: Player): boolean => {
    const r = boxOf(p);
    return deep.all("span, div, p, b, strong, small").some((x) => {
      if (x.childElementCount > 0 || !LIVE.test(one(x.textContent)) || !shows(x)) return false;
      const b = boxOf(x);
      const [left, top] = [(b.left + b.right) / 2, (b.top + b.bottom) / 2];
      return left > r.left && left < r.right && top > r.top && top < r.bottom;
    });
  };
  /**
   * The whole page, as the extension's own windows list it.  `isUnsure`: a
   * person pointed at a video whose own link wasn't sure, which is `by` while it
   * still stands there; so the page's own link is among what is offered, unless its own is sure by now.
   */
  const look = (
    by?: Player,
    { isUnsure = by !== undefined, wantsLinked = true } = {},
  ): PageLook => {
    const all = players();
    const u = here();
    const head = { url: u.href, title: pageTitle(), player: all.length > 0 };
    const rule = its();
    if (rule) {
      const kind = rule.page(u);
      if (kind !== "video") {
        const whole = isUnsure ? [{ ...pageThing(), rank: "whole" as const }] : [];
        return {
          ...head,
          shape: kind === "list" ? "list" : "some",
          things: [...whole, ...rule.listed(doc, u)],
        };
      }
      const box = rule.box(doc);
      const beside = rule.beside(doc, u);
      const p = all.find((x) => x === box) ?? all[0];
      return {
        ...head,
        shape: "some",
        things: [{ ...pageThing(p), rank: "likely" }],
        ...(beside ? { beside } : {}),
        ...placeOf(p),
      };
    }
    const found = new Map<string, Thing>();
    const add = (t: Thing | undefined, rank?: Rank) => {
      if (t && !found.has(t.link) && found.size < MOST_THINGS)
        found.set(t.link, rank === undefined ? t : { ...t, rank });
    };
    const page = clean(u.href);
    const named = (link: string): Thing =>
      link === page
        ? pageThing()
        : thing(link, own.wordsFor(link) ?? "", fileKind(link) ?? "video");
    const mine = all.map((p) => ({ p, t: thingOf(p, all) }));
    const about = mine.find((x) => x.t?.link === page);
    const sure = mine.find((x) => x.p === by)?.t;
    if (by) {
      if (sure) add(sure, "likely");
      else
        for (const x of own.mayBe(by, all, lengthOf(by).live === true || saysLive(by)))
          add({ ...named(x.link), ...shownOf(by) }, x.likely ? "likely" : "maybe");
    } else if (about) add(about.t, "likely");
    // The page may be one video's though no player shows yet, or its player's link isn't sure: here the person picks.
    else if (own.isAboutOne(u) && (all.length === 0 || mine.some((x) => !x.t)))
      add(pageThing(), all.length === 0 ? "likely" : "maybe");
    else if (all.length === 1) add(mine[0]!.t, "likely");
    if (isUnsure && !sure && !about) add(pageThing(), "whole");
    for (const x of mine) add(x.t);
    const files = own.linksIn().flatMap((a) => {
      const kind = fileKind(a.href);
      return kind && clean(a.href) !== page ? [{ a, kind }] : [];
    });
    const addFile = ({ a, kind }: (typeof files)[number]) =>
      add(thing(clean(a.href), own.wordsFor(a.href) ?? one(a.textContent), kind));
    files.filter((x) => x.kind === "video").forEach(addFile);
    // Where nothing plays, a page's links are a list's, which Arroxy reads better whole.
    if (wantsLinked && (by || all.length > 0))
      for (const href of films.linked(MOST_THINGS - found.size)) {
        const words = own.wordsFor(href);
        // One with no name is nothing to pick.
        if (words !== undefined) add(thing(clean(href), words, "video"), "linked");
      }
    const offered = () => ({
      ...head,
      shape: "some" as const,
      things: [...found.values()],
      ...placeOf(about?.p ?? (all.length === 1 ? all[0] : undefined)),
    });
    // Who points at a video wants one.
    if (by) return offered();
    for (const a of doc.querySelectorAll("audio"))
      if (a.currentSrc.startsWith("http"))
        add(thing(clean(a.currentSrc), nameOf(a.currentSrc), "sound"));
    files.forEach(addFile);
    for (const i of doc.images) {
      const a = i.closest<HTMLAnchorElement>("a[href]");
      const isOfFilm = a !== null && /^https?:/.test(a.href) && found.has(clean(a.href));
      if (i.naturalWidth >= 600 && i.currentSrc.startsWith("http") && visible(i, 240, 140))
        if (!isOfFilm) add(thing(clean(i.currentSrc), one(i.alt), "picture"));
    }
    return offered();
  };
  /** How many things the page itself has, without those it only links to. */
  const count = (): number => look(undefined, { wantsLinked: false }).things.length;
  /** The player that was right-clicked: a site often lays its own controls over it. */
  const playerAt = ({ el, x, y }: Click): Player | undefined => {
    const all = players();
    const own = el && all.find((p) => p === el || holds(p, el) || el === videoIn(p));
    if (own) return own;
    return all
      .filter((p) => {
        const r = boxOf(p);
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      })
      .toSorted((a, b) => boxOf(a).width - boxOf(b).width)[0];
  };
  let missed: Player | undefined;
  /** The frame the browser names: by its whole address, or as the only one of that player's, which may have gone on to another video. */
  const frameAt = (named: string): HTMLIFrameElement | undefined => {
    const to = URL.parse(named);
    if (!to) return undefined;
    const same = (f: HTMLIFrameElement) => {
      const u = URL.parse(f.src);
      return u !== null && u.origin + u.pathname === to.origin + to.pathname;
    };
    const fits = deep.all<HTMLIFrameElement>("iframe").filter((f) => same(f) && isPlayerFrame(f));
    return fits.find((f) => f.src === named) ?? (fits.length === 1 ? fits[0] : undefined);
  };
  /**
   * The video that was right-clicked.  The browser names the file, or the frame
   * the video is in; `click` is where the page itself heard a right-click last,
   * which may be an older one, since a browser can open its menu without a word
   * to the page.  So that one only picks among the videos with that file; with
   * no file named, it has to be the last thing done there, on a video whose file
   * a browser has no name for.
   */
  const clicked = (by: Clicked, click: Click | undefined): Pointed => {
    const fits = deep
      .all<HTMLVideoElement>("video")
      .filter((v) => (v.currentSrc || "") === (by.src ?? ""));
    const meant = (): Player | undefined => {
      if (by.frame !== undefined) return frameAt(by.frame);
      const at = click && (by.src || click.isLast) ? playerAt(click) : undefined;
      const film = at && videoIn(at);
      if (at && !by.src) return film && !/^https?:/.test(film.currentSrc) ? at : undefined;
      if (at) return fits.includes(film!) ? at : undefined;
      return fits.length === 1 ? players().find((p) => videoIn(p) === fits[0]) : undefined;
    };
    const p = meant();
    missed = p;
    const its = p && thingOf(p, undefined, by.frame);
    return its ? { thing: its } : { unsure: true };
  };
  /** The video right-clicked last, which a person may be asked to pick the link of. */
  const unsure = () => missed;
  /** The links in what the person selected, each once. */
  const selected = (): ReadonlyArray<Thing> => {
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed) return [];
    const by = new Map<string, Thing>();
    for (const a of own.linksIn()) {
      if (by.size >= MOST_THINGS) break;
      const link = clean(a.href);
      if (!by.has(link) && sel.containsNode(a, true))
        by.set(link, thing(link, one(a.textContent), fileKind(link) ?? "video"));
    }
    return [...by.values()];
  };
  /** What the page calls the thing that `href` leads to; a link within the page names a part of it. */
  const wordsOf = (href: string): string =>
    clean(href) === clean(here().href) ? pageTitle() : (own.wordsFor(href) ?? "");

  return {
    players,
    standing,
    thingOf,
    leads,
    pageThing,
    look,
    count,
    clicked,
    unsure,
    selected,
    wordsOf,
    meet: deep.meet,
  };
};
export type Links = ReturnType<typeof makeLinks>;
