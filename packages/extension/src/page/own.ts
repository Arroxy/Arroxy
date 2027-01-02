// Which link is a video's own.  One that isn't downloads someone else's video,
// so a link is sure only on proof, and everything starts out unsure.
//
// What is proof, and nothing else is:
// 1. **A frame's address,** where it names a video itself and not only how it
//    is played, as by a file of the player's settings.
// 2. **The word of the video's own card or post:** the smallest box around this
//    video, and no other, that names anything names exactly one item.  (A post
//    with several videos names them all, by the link around its time.)
// 3. **The page's address,** where the page is about one thing, by its address
//    or by markup written for it, and this video is its player: the page's
//    title stands in a box with it alone, or no other video is left that
//    nothing else accounts for.  It is none where someone is named over it, as
//    over a reply, in a list whose other cards lead somewhere, or docked in a
//    corner.  On a film's page that player fills the window, its maker may be
//    named over it.  Of films that fill the window in turn, it is the one that
//    the address came to name (`watch`): standing in the middle proves nothing.
//    And a silent loop as wide as the window is a page's background, unless the
//    page is a film's.
//
// What a box names are its links to single things of this site, components'
// included.  None is a link in the middle of a text or after one, in a list or a
// menu, in a post, a quote or a card beside the video, next to a picture of its
// own, among the player's controls, or beyond a heading that stands with the
// video; nor one that isn't laid out, one of a row that leads to subjects, or a
// button's (`#`) by any video but the page's main one.  And where several videos
// each link to a place in one page, the page's address names none of them.
//
// On a page about one thing, a link to the next one may stand beside its player as
// a card's own link does beside a film.  So under the page's title a link that only
// stands beside a video proves nothing against the page's address, and neither is
// sure.
//
// A video's words are shown beside its link, and never decide it: those that
// stand at links to other things too, such as "Play", are a control's.

import type { SiteRule } from "../siteRule.ts";
import {
  isBeside,
  isFilms,
  isHouse,
  isIn,
  isItem,
  isList,
  isOneSite,
  isPeople,
  isPlace,
  isSame,
  keyOf,
  namesPlay,
} from "./address.ts";
import { feedOf } from "./feeds.ts";
import {
  areaOf,
  around,
  boxOf,
  type Deep,
  holds,
  isBoxless,
  type Rect,
  shows,
  up,
} from "./tree.ts";
import { isName, one, TEXT } from "./words.ts";

/** What stands for a video on the page: a video, the box around one, or another site's player in a frame. */
export type Player = HTMLElement;
/** `page`: the page is about this video; `card`: the post or card around it says so; `frame`: another site's player. */
export interface Found {
  readonly how: "page" | "card" | "frame";
  readonly link: string;
  /** What a frame calls it. */
  readonly words?: string;
  /** By no more than a link that stands beside the video: on a story's page it may as well be the next story's. */
  readonly isBeside?: true;
}
/** What stands around a video says of it: whose it is, that it isn't the page's, that it is one of several with a place in the page, that someone is named over it, or that the page's title is its own. */
type Word = Found | "another's" | "one of several" | "someone's" | "titled" | undefined;

export const POST = "article, [role=article]";
const QUOTE = "[role=link]:not(a), .embedded-tweet-frame";
const HEADING = "h1, h2, h3, h4, h5, h6";
const WINDOW = "[role=dialog], dialog";
/** What lies in one of these speaks of it alone. */
const UNIT = `${POST}, ${QUOTE}, ${WINDOW}`;
/** A page's player is at least this large, in pixels, or takes this much of the window's width; with the title beside it a smaller one is. */
const LARGE = 130_000;
const TITLED = 80_000;
const SHARE = 0.6;
/** A film longer in the middle than this, as the address changes, isn't the one it came to name; a page has as long to go to the film it was opened at. */
const TURN_MS = 1500;
/** So much more text around a link makes it a word in a sentence. */
const SENTENCE = 40;
/** Nothing in these is a title. */
const CONTROL =
  "button, [role=button], [role=menu], [inert], [hidden], time, svg, script, style, noscript";
/** How long the words of the page's links are known: a look for them goes through each. */
const KNOWN_MS = 1000;
/** And how long where one isn't among them: its card may have come since. */
const SOUGHT_MS = 200;

const shared = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
/** `a` covers most of `b`. */
const covers = (a: Element, b: Element): boolean =>
  areaOf(b) > 0 && shared(boxOf(a), boxOf(b)) > areaOf(b) * 0.6;
const isAlike = (x: number, y: number) => Math.min(x, y) > Math.max(x, y) * 0.8;

export const makeOwn = (
  doc: Document,
  /** The one site's own rule, where this is its page. */
  rule: () => SiteRule | undefined,
  deep: Deep,
  clean: (href: string) => string,
) => {
  const view = doc.defaultView!;
  const here = () => new URL(doc.location.href);
  const feed = () => feedOf(here().hostname);
  const to = (a: HTMLAnchorElement) => new URL(a.href);
  const linksIn = (box?: Element): ReadonlyArray<HTMLAnchorElement> =>
    deep
      .all<HTMLAnchorElement>("a[href]", box)
      .filter((a) => typeof a.href === "string" && /^https?:/.test(a.href) && URL.canParse(a.href));

  // ---- What a link is to a video.

  /** Laid out, though it may be out of sight; what a site keeps for a phone, or for the end of the film, isn't. */
  const isLaidOut = (a: HTMLAnchorElement): boolean =>
    a.checkVisibility?.() !== false || isBoxless(a);
  /** One of a row of links into one folder, others of which name no single thing: a subject's, however long its name. */
  const isOfRow = (a: HTMLAnchorElement, links: ReadonlyArray<HTMLAnchorElement>): boolean =>
    links.some(
      (b) =>
        b !== a &&
        (b.parentElement === a.parentElement ||
          (a.className !== "" && a.className === b.className)) &&
        isBeside(to(a), to(b)) &&
        !isItem(to(b)),
    );
  /** In a text of its own, or after one: such a link speaks of something else. */
  const isMention = (a: HTMLAnchorElement): boolean => {
    const text = around(
      a,
      (x) => x !== a && !view.getComputedStyle(x).display.startsWith("inline"),
    );
    if (!text || !holds(text, a)) return false;
    /** The text there that is no link's, less lengths and days. */
    const bare = (from: Node, end: (r: Range) => void): string => {
      const r = doc.createRange();
      r.selectNodeContents(from);
      end(r);
      const copy = r.cloneContents();
      for (const x of copy.querySelectorAll("a, button, time")) x.remove();
      return one(copy.textContent).replace(/\d+\s*\p{L}+/gu, "");
    };
    const after = bare(text, (r) => r.setStartAfter(a));
    // A sentence may begin with a link, and goes on to others.
    const isOne = (b: HTMLAnchorElement) =>
      b === a || !isItem(to(b)) || keyOf(to(b)) === keyOf(to(a));
    return (
      TEXT.test(bare(text, (r) => r.setEndBefore(a))) ||
      (TEXT.test(after) && !linksIn(text).every(isOne)) ||
      after.length > SENTENCE
    );
  };
  /** A card of its own beside the video's, in the same list: of one class and of one size. */
  const isNextCard = (mine: Element, other: Element): boolean => {
    const [a, b] = [boxOf(mine), boxOf(other)];
    return (
      mine !== other &&
      mine.className !== "" &&
      mine.className === other.className &&
      isAlike(a.width, b.width) &&
      isAlike(a.height, b.height)
    );
  };
  /** Stands at a picture that isn't the video's: that is what it names. */
  const hasPicture = (x: Element, p: Player): boolean =>
    [...x.querySelectorAll("img, picture, video")].some(
      (i) => boxOf(i).width >= 100 && boxOf(i).height >= 56 && !(covers(p, i) && covers(i, p)),
    );
  /** How high what lies in a box is: a column may be stretched to the height of its neighbour. */
  const heightOf = (box: Element): number => {
    const inside = [...box.children].map(boxOf).filter((r) => r.height > 0);
    if (!inside.length) return boxOf(box).height;
    return Math.max(...inside.map((r) => r.bottom)) - Math.min(...inside.map((r) => r.top));
  };
  const branchOf = (box: Element, x: Element) => around(x, (y) => up(y) === box) ?? x;
  /** Whether `a`, in a box around `p`, is a word of that box about `p`. */
  const speaks = (a: HTMLAnchorElement, p: Player): boolean => {
    if (holds(p, a) || holds(a, p)) return false;
    if (!isSame(to(a), here()) && !isLaidOut(a)) return false;
    // In full screen the rest of the page lies under the video, whatever it is to it.
    if (!doc.fullscreenElement || holds(doc.fullscreenElement, a)) {
      if (covers(a, p)) return true;
      // A part of the player: its controls.
      if (covers(p, a) && !a.querySelector("time")) return false;
    }
    const box = around(p, (x) => holds(x, a))!;
    if (isNextCard(branchOf(box, p), branchOf(box, a))) return false;
    for (let x: Element | null = a; x && x !== box; x = up(x))
      if (x.matches(`${UNIT}, ul, ol, nav, menu`) || hasPicture(x, p)) return false;
    return a.querySelector("time") !== null || !isMention(a);
  };
  const isHeading = (a: Element) =>
    a.closest(HEADING) !== null || a.querySelector(HEADING) !== null;
  /** A heading under another that stands below the video, as a story's under "Up next": it speaks of that part of the page. */
  const isInPart = (a: HTMLAnchorElement, p: Player, heads: ReadonlyArray<Element>): boolean =>
    isHeading(a) &&
    heads.some((h) => !h.contains(a) && !a.contains(h) && isBefore(p, h) && isBefore(h, a));

  /** What `el` shows in words: its longest line, without its controls. */
  const lineOf = (el: Element): string => {
    const lines = new Map<Element, string>();
    const walk = doc.createTreeWalker(el, view.NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = n.parentElement;
      const control = at?.closest(CONTROL);
      if (!at || (control && control !== el && el.contains(control)) || !shows(at)) continue;
      const line =
        around(at, (x) => x === el || !view.getComputedStyle(x).display.startsWith("inline")) ?? el;
      lines.set(line, (lines.get(line) ?? "") + (n as Text).data);
    }
    return [...lines.values()].map(one).toSorted((a, b) => b.length - a.length)[0] ?? "";
  };
  /** The page's links by what they lead to, and the words that stand at links to different things, such as "Play video": a control's. */
  let known: {
    readonly to: ReadonlyMap<string, ReadonlyArray<HTMLAnchorElement>>;
    readonly labels: ReadonlySet<string>;
  } = { to: new Map(), labels: new Set() };
  let knownAt = -KNOWN_MS;
  const linksKnown = (since = KNOWN_MS) => {
    if (Date.now() - knownAt <= since) return known;
    knownAt = Date.now();
    const leads = new Map<string, Array<HTMLAnchorElement>>();
    const by = new Map<string, string>();
    const labels = new Set<string>();
    for (const a of linksIn()) {
      const key = keyOf(new URL(clean(a.href)));
      const its = leads.get(key);
      if (its) its.push(a);
      else leads.set(key, [a]);
      for (const w of [one(a.textContent), one(a.title)]) {
        if ((by.get(w) ?? key) !== key) labels.add(w);
        by.set(w, key);
      }
    }
    known = { to: leads, labels };
    return known;
  };
  /** What the page's links to this call it; none where they say no more than what a press on them does. */
  const wordsFor = (link: string): string | undefined => {
    const key = keyOf(new URL(clean(link)));
    const { to: links, labels } = linksKnown().to.has(key) ? known : linksKnown(SOUGHT_MS);
    const shown = (links.get(key) ?? []).filter((a) => !a.closest(CONTROL));
    const heads = shown.flatMap((a) => a.closest(HEADING) ?? a.querySelector(HEADING) ?? []);
    const best = (all: ReadonlyArray<string>) =>
      all.filter((w) => isName(w) && !labels.has(w)).toSorted((a, b) => b.length - a.length)[0];
    const pictures = shown.flatMap((a) => [...a.querySelectorAll("img")]);
    return (
      best(heads.map(lineOf)) ??
      best(shown.flatMap((a) => [lineOf(a), one(a.title)])) ??
      best(pictures.map((i) => one(i.alt)))
    );
  };
  /** Only the name of who is linked there, such as the one who wrote a post. */
  const isSomeonesName = (el: Element): boolean => {
    const a = el.closest<HTMLAnchorElement>("a[href]") ?? linksIn(el)[0];
    return (
      a !== undefined &&
      one(a.textContent).includes(one(el.textContent)) &&
      URL.canParse(a.href) &&
      !isItem(to(a))
    );
  };
  /** The words that stand with `p`, and with no other video, in a card that is no post by its markup. */
  const wordsBy = (p: Player, all: ReadonlyArray<Player>): string | undefined => {
    const most = Math.max(420, boxOf(p).height * 2.5);
    for (let box = up(p); box && box !== doc.body && heightOf(box) <= most; box = up(box)) {
      if (all.some((o) => o !== p && holds(box!, o))) return undefined;
      for (const el of box.querySelectorAll("h1, h2, h3, h4, p, [dir=auto], [lang]")) {
        if (holds(p, el) || covers(p, el) || el.contains(p) || isSomeonesName(el)) continue;
        const words = lineOf(el);
        if (isName(words)) return words;
      }
    }
    return undefined;
  };
  /** The one thing these links lead to, by its shortest address. */
  const only = (links: ReadonlyArray<HTMLAnchorElement>): Found | undefined => {
    const [first, ...others] = links.toSorted((a, b) => a.href.length - b.href.length);
    if (!first || isHouse(to(first)) || !others.every((a) => isIn(to(a), to(first))))
      return undefined;
    return { how: "card", link: clean(first.href) };
  };
  /** What the link that the video lies in, or under, says; an advert's leads to no one thing of this site's. */
  const byCover = (a: HTMLAnchorElement): Word => {
    const u = to(a);
    if (isSame(u, here())) return undefined;
    return isOneSite(u, here()) && (isItem(u) || isPlace(u)) ? only([a]) : "another's";
  };

  // ---- What stands around a video.

  /** The page says that it is about one thing: by its address, or by markup, which a site that turns its page over may leave from the last. */
  const first = here();
  const isAboutOne = (u: URL): boolean => {
    if (isItem(u)) return true;
    const meta = (p: string) =>
      doc.querySelector<HTMLMetaElement>(`meta[property='${p}']`)?.content ?? "";
    return (
      !isList(u) &&
      isSame(URL.parse(meta("og:url")) ?? first, u) &&
      (/^(?:video|article)/.test(meta("og:type")) || meta("og:video") !== "")
    );
  };
  /** The page's title, which leads nowhere else. */
  const hasTitle = (box: Element, u: URL): boolean =>
    deep.all("h1", box).some((h) => linksIn(h).every((a) => isIn(to(a), u) && !a.contains(h)));

  const isBefore = (a: Element, b: Element): boolean =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  /** One of a list's cards, where the others lead somewhere. */
  const isListed = (box: Element): boolean =>
    [...(up(box)?.children ?? [])].some((x) => isNextCard(box, x) && linksIn(x).length > 0);

  /** Stands with others of its class where someone is named too, and nothing plays. */
  const isInTalk = (box: Element, all: ReadonlyArray<Player>): boolean => {
    for (let x: Element | null = box; x && x !== doc.body; x = up(x)) {
      const mine = x;
      const others = [...(up(x)?.children ?? [])].filter(
        (o) => o !== mine && mine.className !== "" && o.className === mine.className,
      );
      const says = (o: Element) =>
        linksIn(o).some((a) => isPeople(to(a))) && !all.some((p) => holds(o, p));
      if (others.some(says)) return true;
    }
    return false;
  };
  /**
   * Of several videos, each with a link like this to a place in this page, its
   * own or the one the address has now: the page's address is that of no one of
   * them.
   */
  const isPlaceOfEach = (a: HTMLAnchorElement, p: Player, all: ReadonlyArray<Player>): boolean => {
    const [u, mine] = [here(), to(a).hash];
    // A site that has all its pages in one, after the #.
    if (mine === "" || !isSame(to(a), u)) return false;
    if (/^#!?\//.test(mine)) return true;
    // A site may write one place in two ways: `#clip-12` and `#clip-12:0`.
    const kind = (hash: string) => /^#\p{L}*/u.exec(hash)?.[0];
    const isLike = (b: HTMLAnchorElement) =>
      b !== a && isSame(to(b), u) && kind(to(b).hash) === kind(mine);
    return all.some((o) => {
      const its = o === p ? undefined : around(o, (x) => linksIn(x).some(isLike));
      return its !== undefined && !holds(its, p);
    });
  };
  /** Whether the page's title stands with `p`, which is no small one, and with no other video, also in a lower heading that has its words: then `p` may be the page's, whatever link is nearer. */
  const isUnderTitle = (p: Player, all: ReadonlyArray<Player>, u: URL): boolean => {
    const isTitles = (h: Element) => {
      const words = one(h.textContent);
      return words.length > 9 && doc.title.includes(words) && linksIn(h).length === 0;
    };
    for (let box = isLarge(p, TITLED) ? up(p) : null; box; box = up(box)) {
      if (all.some((o) => o !== p && holds(box!, o))) return false;
      if (hasTitle(box, u) || deep.all(HEADING, box).some(isTitles)) return true;
      if (box.matches(UNIT) || isListed(box)) return false;
    }
    return false;
  };
  /** No small one, and no other comes near its size. */
  const isMost = (p: Player, all: ReadonlyArray<Player>): boolean =>
    isLarge(p, TITLED) && all.every((o) => o === p || areaOf(o) * 2 <= areaOf(p));
  const wordOf = (p: Player, all: ReadonlyArray<Player>): Word => {
    const u = here();
    const isAbout = isAboutOne(u);
    const most = Math.max(420, boxOf(p).height * 2.5);
    /** A heading that leads nowhere stands with it, so a link further off is another thing's. */
    let isHeaded = false;
    /** Someone is named over it, as over a reply. */
    let isSomeones = false;
    /** A card that says nothing of itself. */
    let isAnothers = false;
    const end = () => (isAnothers ? "another's" : isSomeones ? "someone's" : undefined);
    for (let box = up(p); box; box = up(box)) {
      if (box.localName === "a" && box.hasAttribute("href")) {
        const a = box as HTMLAnchorElement;
        const said = /^https?:/.test(a.href) ? byCover(a) : undefined;
        if (said) return said;
        continue;
      }
      const isPost = box.matches(POST);
      const isShared = all.some((o) => o !== p && holds(box!, o));
      if (isShared && !isPost) return end();
      if (isAbout && !isShared && hasTitle(box, u)) return end() ?? "titled";
      if (isPost || heightOf(box) <= most) {
        // To the top of whatever page it is on: a button's, which names the page for its main video alone.
        const isOnlyButton = (a: HTMLAnchorElement) => a.href.endsWith("#") && !isMost(p, all);
        const links = linksIn(box).filter((a) => speaks(a, p) && !isOnlyButton(a));
        const over = links.find((a) => covers(a, p));
        const cover = over && byCover(over);
        if (cover) return cover;
        const ours = links.filter((a) => isOneSite(to(a), u));
        // A post's own address is the link around its time, above its media where it has several.
        const timed = ours.filter(
          (a) => a.querySelector("time") !== null && (!isShared || isBefore(a, p)),
        );
        // One to a place in this page: a comment's.
        if (timed.some((a) => to(a).hash !== "" && isSame(to(a), u))) return "another's";
        const heads = deep.all(HEADING, box);
        const isOurs = (a: HTMLAnchorElement) =>
          isItem(to(a)) && !isOfRow(a, ours) && !(isAbout && isInPart(a, p, heads));
        const items = isShared || isHeaded ? [] : ours.filter(isOurs);
        const named = isPost ? (feed().posts?.(items) ?? items.filter(isHeading)) : items;
        const said = timed.length ? timed : named;
        if (said.some((a) => isPlaceOfEach(a, p, all))) return "one of several";
        if (said.length) {
          const its = only(said);
          if (!its) return "another's";
          return isPost || timed.length ? its : { ...its, isBeside: true };
        }
        isHeaded ||= heads.length > 0;
        if (!isSomeones && ours.some((a) => isPeople(to(a)) && isBefore(a, p))) {
          isSomeones = true;
          // Others named so beside it, with no film of theirs: the words of a talk, and this is one.
          isAnothers ||= isInTalk(box, all);
        }
      }
      if (box.matches(QUOTE)) return "another's";
      if (isPost) return end();
      isAnothers ||= isListed(box);
    }
    return end();
  };

  // ---- The page's own player.

  // The address whose own post was seen on the page: it may be scrolled out of it since.
  let homed = "";
  /** The page's own post stands elsewhere on it, so what has no address here is a reply's; a viewer over the page shows that post itself. */
  const isAwayFromHome = (p: Player, u: URL): boolean => {
    const mine = around(p, (x) => x.matches(UNIT));
    if (mine?.matches(WINDOW)) return false;
    for (const t of deep.all("a time")) {
      const own = to(t.closest("a")!);
      if (own.hash === "" && isSame(own, u) && !(mine && holds(mine, t))) homed = clean(u.href);
    }
    return homed === clean(u.href);
  };
  /** Goes on in a corner while the page is about something else. */
  const isDocked = (p: Player): boolean => {
    const fixed = around(p, (x) => view.getComputedStyle(x).position === "fixed" && !isBoxless(x));
    return fixed !== undefined && areaOf(fixed) * 2 < view.innerWidth * view.innerHeight;
  };
  /** The nearest links around it lead to some other place. */
  const isElse = (p: Player, all: ReadonlyArray<Player>, u: URL): boolean => {
    const leads = (x: URL) => !isIn(x, u) && (isPlace(x) || (!isItem(u) && isBeside(u, x)));
    for (let box = up(p); box && !all.some((o) => o !== p && holds(box!, o)); box = up(box)) {
      const links = linksIn(box).filter((a) => !covers(p, a) && isOneSite(to(a), u));
      if (links.length) return links.some((a) => leads(to(a)));
    }
    return false;
  };
  const isLarge = (p: Player, least = LARGE): boolean =>
    areaOf(p) >= least || boxOf(p).width >= view.innerWidth * SHARE;
  /** In the middle, where of several that fill the window in turn one is at a time. */
  const isTurnedTo = (p: Player): boolean => {
    const r = boxOf(p);
    const off = (r.top + r.bottom - view.innerHeight) / 2;
    return r.height > view.innerHeight * SHARE && Math.abs(off) < r.height * 0.15;
  };

  /** What plays in it: a site may turn one player to the next film. */
  const sourceOf = (p: Player): string => {
    if (p.localName === "iframe") return (p as HTMLIFrameElement).src;
    const v = p.localName === "video" ? (p as HTMLVideoElement) : p.querySelector("video");
    return v?.currentSrc ?? "";
  };
  interface Film {
    readonly p: Player;
    readonly source: string;
  }
  const isFilm = (f: Film | undefined, p: Player | undefined): boolean => {
    if (!f || f.p !== p) return false;
    const now = sourceOf(p);
    // It may have been seen before its film came.
    return f.source === now || f.source === "" || now === "";
  };
  /** The film in the middle as the page was last looked at, and since when. */
  let middle: (Film & { readonly since: number }) | undefined;
  /** While one address stands: since when, whether it can name a film, the one it came to name, and the one that it can't be. */
  let stay:
    | {
        readonly link: string;
        readonly since: number;
        readonly isFirst: boolean;
        readonly names: boolean;
        readonly last: Film | undefined;
        film?: Film;
      }
    | undefined;
  /**
   * Looks which film the address came to name, of several that fill the window
   * in turn; called each time the page is looked at.  The first in the middle
   * while an address stands is the one, and it alone: another that comes there
   * meanwhile has no address.  The address a page was opened at names a film
   * only where it is a film's, and the page may take a moment to go to it; one
   * with a place in its page names none.
   */
  const watch = (all: ReadonlyArray<Player>) => {
    const now = Date.now();
    const link = clean(doc.location.href);
    const p = all.find(isTurnedTo);
    const film = p && { p, source: sourceOf(p) };
    const stays = isFilm(middle, p);
    if (stay?.link !== link) {
      const u = here();
      const isFirst = stay === undefined;
      // A site may write the address before the next film has come: then the last one is still there.
      const isLast = isFilm(stay?.film, p) || (stays && now - middle!.since > TURN_MS);
      stay = {
        link,
        since: now,
        isFirst,
        names: (!isFirst || isFilms(u)) && new URL(link).hash === u.hash,
        last: !isFirst && isLast ? film : undefined,
      };
    }
    const isOpen = !stay.film || (stay.isFirst && now - stay.since < TURN_MS);
    if (film && stay.names && isOpen && !isFilm(stay.last, p)) stay.film = film;
    if (!stays) middle = film && { ...film, since: now };
  };
  /** The film the address came to name, wherever the page has been scrolled since. */
  const isNamed = (p: Player): boolean => isFilm(stay?.film, p);
  /** Plays without a sound or an end behind the page's own words: no film of the page's. */
  const isBackground = (p: Player, u: URL): boolean => {
    if (p.localName !== "video" || doc.fullscreenElement || isFilms(u)) return false;
    const v = p as HTMLVideoElement;
    const isWide = view.innerWidth > view.innerHeight && boxOf(p).width > view.innerWidth * 0.9;
    return isWide && v.muted && v.loop && !v.controls;
  };

  /** Takes most of the window one way: a page's own, and none of the films below it. */
  const isMain = (p: Player): boolean =>
    isTurnedTo(p) || areaOf(p) > view.innerWidth * view.innerHeight * 0.3;

  /** The page is about one thing, and nothing says that this isn't it. */
  const isOfPage = (p: Player, u: URL): boolean =>
    isAboutOne(u) && !isBackground(p, u) && !isDocked(p) && !isAwayFromHome(p, u);
  const isPagesPlayer = (p: Player, all: ReadonlyArray<Player>, word: Word): boolean => {
    const u = here();
    if (word === "another's" || word === "one of several" || !isOfPage(p, u)) return false;
    if (word === "titled") return isLarge(p, TITLED);
    if (word === "someone's") {
      // Its maker's name: only where the page is a film's, which nothing else there can be.
      const isTwin = (o: Player) => wordOf(o, all) === "someone's" && isAlike(areaOf(o), areaOf(p));
      const rest = all.filter((o) => o !== p);
      return (
        isFilms(u) &&
        !doc.fullscreenElement &&
        isMain(p) &&
        (rest.every((o) => areaOf(o) * 2 <= areaOf(p)) || (isNamed(p) && rest.every(isTwin)))
      );
    }
    if (!isLarge(p) || isElse(p, all, u)) return false;
    const others = all.filter((o) => o !== p).map((o) => ({ o, word: wordOf(o, all) }));
    if (others.some((x) => x.word === "titled")) return false;
    const rivals = others.filter((x) => x.word === undefined || x.word === "one of several");
    return rivals.every((x) => areaOf(x.o) * 2 <= areaOf(p)) || isNamed(p);
  };

  /** What a frame calls its film, less the player's own name: `Kites player - A kite` and `Kites video player`. */
  const titleOf = (f: HTMLIFrameElement): string =>
    one(f.title)
      .replace(/^.{0,30}\bplayer\s*[-–—:|]+\s*(?=\S)/i, "")
      .replace(/^.{0,30}\b(?:player|iframe|embed|video)$/i, "");
  /**
   * The link of the video `p`, one of `all` on the page; none where nothing
   * proves it.  `frame`: the address the browser itself names for the frame that
   * `p` is, which may have moved on since the page made it.
   */
  const linkOf = (p: Player, all: ReadonlyArray<Player>, frame?: string): Found | undefined => {
    watch(all);
    const page = (): Found => ({ how: "page", link: clean(doc.location.href) });
    const its = rule();
    if (its?.page(here()) === "video" && its.box(doc) === p) return page();
    if (p.localName === "iframe") {
      const src = URL.parse(frame ?? (p as HTMLIFrameElement).src);
      if (src && namesPlay(src)) {
        const known = clean(src.href);
        // Its place in the page may be what names the video there.
        const link = isSame(new URL(known), src) ? src.href : known;
        const words = titleOf(p as HTMLIFrameElement);
        return { how: "frame", link, ...(words === "" ? {} : { words }) };
      }
    }
    const numbered = feed().numbered?.(p);
    if (numbered !== undefined) {
      if (!isItem(here())) return { how: "card", link: numbered };
      // Beside the page's own film may stand who wrote of it.
      if (isSame(new URL(numbered), here())) return page();
    }
    const word = wordOf(p, all);
    if (typeof word === "object") {
      const its = new URL(word.link);
      if (isSame(its, here())) return page();
      // Where it may be the page's own player, one of the two is wrong; an address that the page's only begins is the nearer one.
      const isEither =
        word.isBeside && !isIn(its, here()) && isOfPage(p, here()) && isUnderTitle(p, all, here());
      return isEither ? undefined : word;
    }
    return isPagesPlayer(p, all, word) ? page() : undefined;
  };
  /** May be the page of who makes something: a name alone, which no word calls a list's or a subject's. */
  const isMakers = (u: URL): boolean =>
    isOneSite(u, here()) && /^\/[^/]+\/?$/.test(u.pathname) && !isList(u) && !isHouse(u);
  /** A link to some one thing and not to a list, a person or a subject. */
  const isThing = (a: HTMLAnchorElement): boolean => isOneSite(to(a), here()) && isItem(to(a));
  /**
   * What `p` may be, where its link isn't sure, as far as the page says: for a
   * person to pick from, never to download by itself.  The page's own address
   * comes first where the page is about one thing, then the links that stand with
   * the video, the nearest first.  `likely`: nothing on the page speaks for
   * another, as where the video lies in a link that only isn't an item's by its
   * shape.  At most one is.  `isLive`: it plays now, which a site may show at
   * the page of who makes it, so the nearest such link may be its own too.
   */
  const mayBe = (
    p: Player,
    all: ReadonlyArray<Player>,
    isLive = false,
  ): ReadonlyArray<{ readonly link: string; readonly likely: boolean }> => {
    const u = here();
    const isAbout = isAboutOne(u);
    const others = all.filter((o) => o !== p);
    const near = new Set<string>();
    let over: HTMLAnchorElement | undefined;
    let maker: string | undefined;
    const most = Math.max(420, boxOf(p).height * 2.5);
    for (let box = up(p); box && box !== doc.body; box = up(box)) {
      if (others.some((o) => holds(box!, o))) break;
      if (box.matches("a[href]")) {
        over ??= box as HTMLAnchorElement;
        continue;
      }
      if (heightOf(box) > most) break;
      const links = linksIn(box);
      for (const a of links) {
        // A part of the page, such as who liked it, is no other thing.
        if (!speaks(a, p) || (isAbout && isIn(to(a), u))) continue;
        if (covers(a, p)) over ??= a;
        else if (isThing(a) && !isOfRow(a, links) && wordsFor(a.href) !== undefined)
          near.add(clean(a.href));
        else if (isLive && isMakers(to(a)) && wordsFor(a.href) !== undefined)
          maker ??= clean(a.href);
      }
    }
    if (near.size === 0 && maker !== undefined) near.add(maker);
    const maybe = [...near].map((link) => ({ link, likely: false }));
    const isLink = over !== undefined && /^https?:/.test(over.href) && !isSame(to(over), u);
    // Under a link to another site it is an advert.
    if (isLink && !isOneSite(to(over!), u)) return maybe;
    if (isLink && !isList(to(over!))) return [{ link: clean(over!.href), likely: true }, ...maybe];
    const page = clean(u.href);
    if (isList(u) || others.some((o) => linkOf(o, all)?.link === page)) return maybe;
    const word = wordOf(p, all);
    const its = {
      link: page,
      likely:
        isAbout &&
        maybe.length === 0 &&
        (word === undefined || word === "titled") &&
        isLarge(p) &&
        !isDocked(p) &&
        !isAwayFromHome(p, u) &&
        others.every((o) => areaOf(o) * 2 <= areaOf(p)),
    };
    return isAbout ? [its, ...maybe] : [...maybe, its];
  };
  return {
    watch,
    linkOf,
    mayBe,
    isAboutOne,
    isThing,
    linksIn,
    wordsFor,
    wordsBy,
    lineOf,
    isSomeonesName,
  };
};
export type Own = ReturnType<typeof makeOwn>;
