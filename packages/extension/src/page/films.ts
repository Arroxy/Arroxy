// The videos a page only links to, such as those of a list or beside its own.
// A link is one of them where the page shows that something plays there, and
// never because it stands near a video: a link's address alone may be that of a
// section, and a picture alone that of an article.
//
// Callers can rely on **one look at each picture, link and mark, however many
// there are:** what belongs together is found from each of them a few steps up,
// never by a search through what holds them all.

import { isFilms, isIn, isList, isOneSite, keyOf } from "./address.ts";
import type { Own } from "./own.ts";
import { around, boxOf, type Deep, type Rect, shows, up } from "./tree.ts";
import { LIVE, one, stamp } from "./words.ts";

/** How far up from its picture or its words a card is looked for. */
const STEPS = 7;

const middleOf = (r: Rect): readonly [number, number] => [
  (r.left + r.right) / 2,
  (r.top + r.bottom) / 2,
];
const isOn = (r: Rect, [x, y]: readonly [number, number]) =>
  x > r.left && x < r.right && y > r.top && y < r.bottom;

export const makeFilms = (doc: Document, deep: Deep, own: Own) => {
  /** What stands around `el`, itself first, the nearest first. */
  const upFrom = (el: Element): ReadonlyArray<Element> => {
    const all: Array<Element> = [];
    for (let a: Element | null = el; a && a !== doc.body && all.length < STEPS; a = up(a))
      all.push(a);
    return all;
  };
  /** The links of the films linked to, each once, as they stand on the page; at most `most`. */
  const linked = (most: number): ReadonlyArray<string> => {
    const u = new URL(doc.location.href);
    /** What holds one picture, and where that is: a picture and the video over it count as one. */
    const holds = new Map<Element, Rect | null>();
    const pictures: Array<Element> = [];
    for (const i of deep.all("img, picture, video")) {
      const r = boxOf(i);
      if (r.width < 100 || r.height < 56 || !shows(i)) continue;
      pictures.push(i);
      for (const a of upFrom(i)) {
        const was = holds.get(a);
        holds.set(a, was === undefined || (was && isOn(was, middleOf(r))) ? r : null);
      }
    }
    /** The largest box around `el` that still holds one picture alone. */
    const cardOf = (el: Element): Element | undefined => upFrom(el).findLast((a) => holds.get(a));
    const links = new Map<Element, Array<HTMLAnchorElement>>();
    for (const a of own.linksIn()) {
      const to = new URL(a.href);
      if (!isOneSite(to, u) || isList(to) || to.pathname === "/") continue;
      if (!isList(u) && isIn(to, u)) continue;
      const card = cardOf(a);
      if (card) links.set(card, [...(links.get(card) ?? []), a]);
    }
    const marked = new Set<Element>();
    for (const x of deep.all("span, div, time, p, b, strong, small, label")) {
      // A length, or that it is live, written on the picture itself: beside one it may be the hour of the news.
      if (x.childElementCount > 0 || (x.textContent?.length ?? 0) > 24) continue;
      const words = one(x.textContent);
      if (!stamp.test(words) && !LIVE.test(words)) continue;
      const card = cardOf(x);
      const r = card && holds.get(card);
      if (card && r && boxOf(x).width > 0 && isOn(r, middleOf(boxOf(x)))) marked.add(card);
    }
    const found = new Map<string, string>();
    for (const i of pictures) {
      if (found.size >= most) break;
      const card = cardOf(i);
      const its = (card && links.get(card)) ?? [];
      // One who made it may be named in its card too: the picture's own link is the film's.
      const over = around(i, (x) => x.matches("a[href]"));
      const things = its.filter(own.isThing);
      const a =
        its.find((x) => x === over) ??
        (new Set(things.map((x) => keyOf(new URL(x.href)))).size === 1 ? things[0] : undefined);
      if (!a || !card || (!marked.has(card) && !isFilms(new URL(a.href)))) continue;
      // A menu's picture is that of a section.
      if (around(a, (x) => x.matches("nav, menu, header, footer"))) continue;
      const key = keyOf(new URL(a.href));
      if (!found.has(key)) found.set(key, a.href);
    }
    return [...found.values()];
  };
  return { linked };
};
