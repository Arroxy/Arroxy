// The download button at a video: which video is pointed at, and where the
// button stands.  Above the video, else below it, else at its side, and on
// the picture only where nothing else is free.  The button itself is a frame
// of the extension's own (layer.ts); this finds its place and follows the
// video.
//
// Callers can rely on:
// - **Only the person brings it, where it shows as one points:** by a move of
//   their pointer, by their wheel, or by Tab.  A page can make up any of these
//   events, give a focus itself and put a video under a pointer at rest, of which
//   the browser tells as of a move; none of these counts.  A video that takes the
//   place of one that was pointed at is pointed at too.
// - **It covers nothing of the site's** that is read, seen or pressed, outside
//   the picture; on it, no control.
// - **It doesn't jump:** once it stands it goes only on to a later place, and
//   under the pointer it keeps its place and its video, though the site take the
//   video away.
// - **It belongs to the card under the pointer,** not to the element that plays
//   there: a site may put another in its place, or a picture, for as long as the
//   card still leads to the same film.  Another film there gets its own button.
// - **It is as wide whatever it says:** a page can measure where the button lies,
//   and would learn from its width what Arroxy has of a link the page chose.

import type { MayStand, Thing } from "../kinds.ts";
import { isOneItem } from "./address.ts";
import type { Player } from "./own.ts";
import type { Layer } from "./layer.ts";
import { boxOf, holds, isBoxless, OURS, type Rect, rootOf, shows, up } from "./tree.ts";

/** How high and how wide the button is, and without its words, and the room its frame leaves around it for its edge. */
const H = 34;
const WIDE = 204;
const NARROW = 60;
export const EDGE = 3;
const GAP = 6;
const INSET = 10;
/** A video narrower than this leaves no room for the button's words. */
const SMALL = 280;
/** How long it stays after the pointer left the video. */
const LINGER_MS = 700;
/** How long it lies on the picture with the pointer at rest. */
const REST_MS = 2500;
/** How long after the person's last move a video that comes under it is one pointed at, such as a card's that plays then. */
const COMES_MS = 3000;

type Side =
  | "above"
  | "aboveStart"
  | "below"
  | "belowStart"
  | "end"
  | "start"
  | "in"
  | "inStart"
  | "inDown"
  | "inLow";
const outside: ReadonlyArray<Side> = ["above", "aboveStart", "below", "belowStart", "end", "start"];
const inside: ReadonlyArray<Side> = ["in", "inStart", "inDown", "inLow"];
const isIn = (s: Side) => inside.includes(s);

/** As much of a video as the boxes around it let through: a slider keeps the next one beside, out of sight. */
const seenOf = (p: Player): Rect => {
  const r = boxOf(p);
  let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom];
  let { position } = getComputedStyle(p);
  const doc = p.ownerDocument;
  for (
    let a = up(p);
    a && a !== doc.body && a !== doc.documentElement && position !== "fixed";
    a = up(a)
  ) {
    const s = getComputedStyle(a);
    if (isBoxless(a)) continue;
    if (position === "absolute" && s.position === "static") continue;
    if (s.overflowX !== "visible" || s.overflowY !== "visible") {
      const b = boxOf(a);
      [left, top, right, bottom] = [
        Math.max(left, b.left),
        Math.max(top, b.top),
        Math.min(right, b.right),
        Math.min(bottom, b.bottom),
      ];
    }
    position = s.position;
  }
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) };
};
const placeOf = (r: Rect, w: number, s: Side): readonly [x: number, y: number] => {
  const top = Math.max(r.top, 0) + INSET;
  const right = Math.min(r.right, innerWidth);
  switch (s) {
    case "above":
      return [r.right - w, r.top - GAP - H];
    case "aboveStart":
      return [r.left, r.top - GAP - H];
    case "below":
      return [r.right - w, r.bottom + GAP];
    case "belowStart":
      return [r.left, r.bottom + GAP];
    case "end":
      return [r.right + GAP, Math.max(r.top, 8)];
    case "start":
      return [r.left - GAP - w, Math.max(r.top, 8)];
    case "in":
      return [right - INSET - w, top];
    case "inStart":
      return [Math.max(r.left, 0) + INSET, top];
    // Below a bar of the site's that stays at the top.
    case "inDown":
      return [right - INSET - w, top + 72];
    case "inLow":
      return [right - INSET - w, Math.min(r.bottom, innerHeight) - INSET - H - 48];
  }
};
const inSight = (r: Rect) =>
  Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) >= 60 &&
  Math.min(r.right, innerWidth) - Math.max(r.left, 0) >= 150;

// ---- What lies at a point.

const notOurs = (x: Element) => !OURS.test(x.localName);
/** What the page shows at a point, below what is ours. */
const at = (x: number, y: number): Element | undefined => {
  const first = (root: Document | ShadowRoot) => root.elementsFromPoint(x, y).find(notOurs);
  let e = first(document);
  for (let root = e && rootOf(e); root; root = e ? rootOf(e) : null) {
    const inner = first(root);
    if (!inner || inner === e) break;
    e = inner;
  }
  return e;
};
/** A bar or a window of the site's that stays while the page scrolls, and doesn't hold the video. */
const fixed = (e: Element, p: Player): boolean => {
  for (let a: Element | null = e; a && !holds(a, p); a = up(a))
    if (
      /fixed|sticky/.test(getComputedStyle(a).position) ||
      a.matches("dialog, [role=dialog], [aria-modal=true]")
    )
      return true;
  return false;
};
/** All that lies at a point down to what the video itself lies in: a picture often has a clear link over it. */
const pile = (x: number, y: number, p: Player): ReadonlyArray<Element> => {
  const all: Array<Element> = [];
  const add = (root: Document | ShadowRoot) => {
    for (const e of root.elementsFromPoint(x, y)) {
      if (!notOurs(e) || all.includes(e)) continue;
      if (e === p) return;
      const inner = holds(e, p) ? null : rootOf(e);
      if (inner) add(inner);
      all.push(e);
      // Its own words may still stand there.
      if (holds(e, p)) return;
    }
  };
  add(document);
  return all;
};
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly p: Player;
  /** On the picture. */
  readonly on: boolean;
  /** On the picture best where no words lie, else where no controls do. */
  readonly strict: boolean;
}
/** Whether this one leaves the place free. */
const isBare = (e: Element, { x, y, w, p, on, strict }: Spot): boolean => {
  if (fixed(e, p)) return false;
  const b = e.closest(
    "button, input, select, textarea, [role=button], [role=slider], [role=tab], svg",
  );
  if (b && boxOf(b).width < 600 && !holds(b, p)) return false;
  if (on && !strict) return true;
  if (!on && /^(video|iframe|img|canvas|picture)$/.test(e.localName)) return false;
  if (
    !on &&
    !holds(e, p) &&
    getComputedStyle(e).backgroundImage.startsWith("url") &&
    boxOf(e).width < innerWidth * 0.6
  )
    return false;
  for (const n of e.childNodes) {
    if (n.nodeType !== 3 || !(n as Text).data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const q of range.getClientRects())
      if (q.left < x + w && q.right > x && q.top < y + H && q.bottom > y) return false;
  }
  return true;
};
/** Whether nothing that is read, seen or pressed lies there. */
const isFree = (s: Spot): boolean => {
  if (s.x < 4 || s.y < 4 || s.x + s.w > innerWidth - 4 || s.y + H > innerHeight - 4) return false;
  for (let i = 0; i <= 6; i++)
    for (let j = 0; j <= 2; j++)
      for (const e of pile(s.x + 2 + ((s.w - 4) * i) / 6, s.y + 2 + ((H - 4) * j) / 2, s.p))
        if (!isBare(e, s)) return false;
  return true;
};

// ---- The buttons.

interface Pill {
  readonly at: number;
  /** Its video, or the one that the site put in its place. */
  p: Player;
  readonly thing: Thing | undefined;
  /** What the site shows of its video alone, and where the video and that stood last. */
  card: Element;
  last: { readonly r: Rect; readonly x: number; readonly y: number };
  readonly width: number;
  frame: HTMLIFrameElement | undefined;
  /** Its page has drawn it: one that shows nothing would lie over the page unseen. */
  drawn: boolean;
  side: Side | undefined;
  /** The video's place as the pointer came on the button: a card that plays as it is pointed at stops then. */
  kept: Rect | undefined;
  /** When its place was last tested, and when the pointer was last at it. */
  tested: number;
  near: number;
  /** In use, such as while its download goes. */
  stay: boolean;
  placed: string;
}

export const makeFloat = (of: {
  readonly layer: Layer;
  readonly standing: () => ReadonlyArray<Player>;
  /** What a press downloads; none where the link isn't sure. */
  readonly thing: (p: Player) => Thing | undefined;
  /** Whether what stands in `box`, or what that stands in, leads to this. */
  readonly leads: (box: Element, link: string) => boolean;
  /** Looks into the components at a point. */
  readonly meet: (x: number, y: number) => void;
  /** Asks for the frame of a button: its address, or none where no button may stand. */
  readonly stand: (
    at: number,
    thing: Thing | undefined,
    how: { readonly pointed: boolean; readonly small: boolean },
  ) => Promise<string | undefined>;
  readonly pointed: (at: number) => void;
  readonly gone: (at: number) => void;
  /** The buttons were placed anew. */
  readonly moved: () => void;
}) => {
  const pills = new Map<Player, Pill>();
  let may: MayStand = { on: false, show: "point" };
  let all: ReadonlyArray<Player> = [];
  let pointed: Player | undefined;
  /** The button under the pointer. */
  let over: Pill | undefined;
  /** The button a menu hangs from. */
  let held: Pill | undefined;
  let pointer: { readonly x: number; readonly y: number } | undefined;
  /** When the person last moved it, or what lies under it. */
  let moved = -Infinity;
  let frame = 0;
  let next = 1;

  /** What stands around a video and no other, such as the card it plays in. */
  const cardOf = (p: Player): Element => {
    const { width, height } = boxOf(p);
    let card: Element = p;
    for (let a = up(p); a && a !== document.body; a = up(a)) {
      const r = boxOf(a);
      if (r.width > width * 1.5 || r.height > height * 3) break;
      if (all.some((o) => o !== p && holds(a!, o))) break;
      card = a;
    }
    return card;
  };
  const standsAt = (p: Player, card: Element): Pill["last"] => {
    const { left: x, top: y } = boxOf(card);
    return { r: seenOf(p), x, y };
  };
  const drop = (i: Pill) => {
    if (i.frame) of.layer.take(i.frame);
    if (pills.get(i.p) === i) pills.delete(i.p);
    if (over === i) over = undefined;
    if (held === i) held = undefined;
    of.gone(i.at);
  };
  const make = (p: Player, isPointed: boolean): Pill => {
    const small = boxOf(p).width < SMALL;
    const card = cardOf(p);
    const i: Pill = {
      at: next++,
      p,
      thing: of.thing(p),
      card,
      last: standsAt(p, card),
      width: small ? NARROW : WIDE,
      frame: undefined,
      drawn: false,
      side: undefined,
      kept: undefined,
      tested: 0,
      near: 0,
      stay: false,
      placed: "",
    };
    pills.set(p, i);
    void of.stand(i.at, i.thing, { pointed: isPointed, small }).then((url) => {
      if (pills.get(i.p) !== i || url === undefined) return;
      // Lost with the layer, it is made anew as its video is looked at again.
      i.frame = of.layer.add(url, false, i.p, () => {
        i.frame = undefined;
        drop(i);
      });
      if (i.frame) i.frame.style.height = `${H + 2 * EDGE}px`;
      stir();
    });
    return i;
  };
  /** Finds its place; once it has one it goes only on to a later one. */
  const settle = (i: Pill, r: Rect, now: number) => {
    const w = i.width;
    const fits = (s: Side, strict = true) => {
      const [x, y] = placeOf(r, w, s);
      return isFree({ x, y, w, p: i.p, on: isIn(s), strict });
    };
    i.tested = now;
    if (i.side && (fits(i.side) || (isIn(i.side) && fits(i.side, false)))) return;
    const order = [...outside, ...inside];
    const from = i.side && now - i.near < LINGER_MS ? order.indexOf(i.side) + 1 : 0;
    i.side = order.slice(from).find((s) => fits(s)) ?? inside.find((s) => fits(s, false)) ?? "in";
  };
  /** The video is gone, or hidden and not as one is behind its picture. */
  const left = (i: Pill) =>
    !i.p.isConnected || boxOf(i.p).width < 150 || (!shows(i.p) && !all.includes(i.p));
  const within = (r: Rect, x: number, y: number) =>
    x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  /** Where its video stood last, as its card has moved since; one the site hides has moved nowhere. */
  const lastOf = ({ last: { r, x, y }, card }: Pill): Rect => {
    if (!card.isConnected || boxOf(card).width === 0) return r;
    const to = boxOf(card);
    const [dx, dy] = [to.left - x, to.top - y];
    return { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy };
  };
  /** Where its video stands, or stood until the site took it away. */
  const placeNow = (i: Pill): Rect => (left(i) ? lastOf(i) : seenOf(i.p));
  /** Its video is gone, and the pointer still on the card, which leads to the same film. */
  const waits = (i: Pill): boolean =>
    pointer !== undefined &&
    i.thing !== undefined &&
    i.card !== i.p &&
    i.card.isConnected &&
    shows(i.card) &&
    within(lastOf(i), pointer.x, pointer.y) &&
    of.leads(i.card, i.thing.link);

  const tick = () => {
    frame = 0;
    const now = performance.now();
    let any = false;
    for (const i of pills.values()) {
      const gone = left(i);
      const inUse = i === over || i === held;
      const near = inUse || (gone ? waits(i) : i.p === pointed);
      if (near) i.near = now;
      if (!gone) i.last = standsAt(i.p, i.card);
      // A moment without its video: the site may be putting the next one in its place.
      const keeps = gone && (inUse || now - i.near < LINGER_MS);
      const r = gone ? ((inUse ? i.kept : undefined) ?? lastOf(i)) : i.last.r;
      const calls = near || now - i.near < LINGER_MS || i.stay || may.show === "always";
      let see = i.frame !== undefined && i.drawn && (keeps || !gone) && calls && inSight(r);
      if (see) {
        // While its menu is open it stays where it is.
        if (!gone && i !== held && (!i.side || (now - i.tested > 400 && i !== over)))
          settle(i, r, now);
        // On the picture only while the pointer moves there.
        if (i.side && isIn(i.side))
          see = i === held || i === over || (now - i.near < LINGER_MS && now - moved < REST_MS);
      }
      if (i.frame) {
        if (see && i.side) {
          const [x, y] = placeOf(r, i.width, i.side);
          const to = `${Math.round(x) - EDGE}px ${Math.round(y) - EDGE}px ${i.width + 2 * EDGE}px`;
          if (i.placed !== to) {
            const [left, top, width] = to.split(" ");
            Object.assign(i.frame.style, { left, top, width });
            i.placed = to;
          }
        }
        const visibility = see && i.side ? "visible" : "hidden";
        if (i.frame.style.visibility !== visibility) i.frame.style.visibility = visibility;
      }
      // Out of use, it looks for the best place again the next time.
      if (!calls) i.side = undefined;
      any ||= calls;
    }
    of.moved();
    if (any && may.on) frame = requestAnimationFrame(tick);
  };
  const stir = () => {
    frame ||= requestAnimationFrame(tick);
  };

  /** The video under the pointer, if nothing of the site's lies over it. */
  const under = (x: number, y: number): Player | undefined => {
    const hits = all.filter(
      (p) => p.isConnected && within(boxOf(p), x, y) && within(seenOf(p), x, y),
    );
    const e = hits.length ? at(x, y) : undefined;
    if (!e) return undefined;
    // Several lie there when a viewer stands over a feed: the one meant is nearest to what is seen.
    const far = (p: Player) => {
      let n = 0;
      for (let a: Element | null = p; a && !holds(a, e); a = up(a)) n++;
      return n;
    };
    return hits
      .filter((p) => !fixed(e, p))
      .sort((a, b) => far(a) - far(b) || boxOf(a).width - boxOf(b).width)[0];
  };
  let listed = -Infinity;
  const list = () => {
    listed = performance.now();
    all = of.standing();
  };
  /** Whether `p` lies where that button's video is, or was. */
  const isAt = (i: Pill, p: Player): boolean => {
    const [a, b] = [placeNow(i), seenOf(p)];
    const size = (r: Rect) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);
    const both = size({
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    });
    return both > Math.max(size(a), size(b)) * 0.5;
  };
  /** Gives the button to the video that plays in its card now. */
  const move = (i: Pill, p: Player) => {
    pills.delete(i.p);
    i.p = p;
    pills.set(p, i);
    i.card = cardOf(p);
    i.last = standsAt(p, i.card);
  };
  const look = () => {
    if (!pointer || !may.on) return;
    const was = pointed;
    /** The button that was at this place a moment ago, where `p` now plays. */
    const before = (p: Player) =>
      [...pills.values()]
        .filter((i) => i.p !== p && performance.now() - i.near < LINGER_MS && isAt(i, p))
        .toSorted((a, b) => b.near - a.near)[0];
    /** At rest, the pointer stays at the video it came to, and at what takes its place. */
    const meant = () => {
      const p = under(pointer!.x, pointer!.y);
      const isMeant = p && (p === was || performance.now() - moved < COMES_MS || before(p));
      return isMeant ? p : undefined;
    };
    pointed = meant();
    // One that came since the last look at the page is found as the pointer moves on it.
    if (!pointed && performance.now() - listed > 300) {
      of.meet(pointer.x, pointer.y);
      list();
      pointed = meant();
    }
    if (!pointed) return;
    const old = pills.has(pointed) ? undefined : before(pointed);
    // In use, it stays as it is, and no second one comes to it.
    if (old && (old === over || old === held)) return stir();
    if (old) {
      if (old.thing && isForm(of.thing(pointed)?.link, old.thing.link)) move(old, pointed);
      else if (left(old)) drop(old);
    }
    // Where the layer has to move for it, its button goes, and is made anew.
    if (pills.get(pointed)?.frame && !of.layer.stands(pointed)) of.layer.raise(pointed);
    const i = pills.get(pointed);
    if (!i) make(pointed, true);
    else if (was !== pointed) of.pointed(i.at);
    stir();
  };
  let asked = 0;
  /** The pointer is off the button. */
  const off = (i: Pill) => {
    if (over === i) over = undefined;
    i.near = performance.now();
  };
  /** The pointer is off the page, as it may be from the start, so as it comes it was moved, though the browser may not say by how much. */
  let isOut = document.querySelector(":hover") === null;
  const soon = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      look();
    });
  };
  const point = (e: PointerEvent) => {
    if (!may.on || !e.isTrusted) return;
    // What is heard beside our frames says it too, should the button's own word be lost.
    if (over && e.target instanceof Element && notOurs(e.target)) off(over);
    const [x, y] = [e.clientX, e.clientY];
    const isMove =
      e.type === "pointerdown" ||
      e.movementX !== 0 ||
      e.movementY !== 0 ||
      isOut ||
      (pointer !== undefined && (pointer.x !== x || pointer.y !== y));
    pointer = { x, y };
    isOut = false;
    if (isMove) moved = performance.now();
    // What a scroll brings under the pointer is told of without a move.
    if (isMove || performance.now() - moved < COMES_MS) soon();
  };
  /** As good as a move: what the person scrolls under their pointer, they point at. */
  const wheel = (e: WheelEvent) => {
    if (!may.on || !e.isTrusted) return;
    pointer = { x: e.clientX, y: e.clientY };
    moved = performance.now();
    soon();
  };
  const away = (e: PointerEvent) => {
    if (!e.isTrusted) return;
    isOut = true;
    [pointer, pointed] = [undefined, undefined];
  };
  /** The focus in a player is as good as the pointer, where the Tab key itself brought it. */
  const key = (e: KeyboardEvent) => {
    if (!may.on || !e.isTrusted || e.key !== "Tab") return;
    // The browser moves the focus once the page has heard the key.
    setTimeout(() => {
      if (e.defaultPrevented) return;
      let to = document.activeElement;
      for (let inner = to; inner; inner = rootOf(inner)?.activeElement ?? null) to = inner;
      const p = to && all.find((x) => holds(x, to) || to.closest("video") === x);
      if (!p || !may.on) return;
      moved = performance.now();
      (pills.get(p) ?? make(p, true)).near = moved + 4000;
      stir();
    });
  };
  /** The video the button is at now, or was a moment ago: where it stands the layer has to hang. */
  const current = (): Player | undefined => {
    const now = pointed ?? over?.p ?? held?.p;
    if (now) return now;
    const last = [...pills.values()].toSorted((a, b) => b.near - a.near)[0];
    return last && performance.now() - last.near < LINGER_MS ? last.p : undefined;
  };
  const full = () => {
    if (!may.on || !pills.size) return;
    of.layer.raise(current());
    for (const i of pills.values()) {
      i.side = undefined;
      // It found no place to stand before; it may now.
      if (!i.frame) drop(i);
    }
    look();
    stir();
  };
  // Over another site's player the page hears only that the pointer came.
  const points = ["pointermove", "pointerdown", "pointerover"] as const;
  for (const e of points) addEventListener(e, point, { capture: true, passive: true });
  addEventListener("wheel", wheel, { capture: true, passive: true });
  document.documentElement.addEventListener("pointerleave", away);
  addEventListener("keydown", key, true);
  document.addEventListener("fullscreenchange", full);

  const pill = (n: number) => [...pills.values()].find((i) => i.at === n);
  const clear = () => {
    for (const i of pills.values()) drop(i);
    [pointed, over, held] = [undefined, undefined, undefined];
  };
  /** Whether both are one film's, though the site writes its address in another form now. */
  const isForm = (a: string | undefined, b: string | undefined): boolean =>
    a === b || (a !== undefined && b !== undefined && isOneItem(new URL(a), new URL(b)));
  /** Whether the site turned this video to another film since its button came. */
  const turned = (i: Pill) => !left(i) && !isForm(of.thing(i.p)?.link, i.thing?.link);
  return {
    /** Looks at the page again: what came, what went, what each is. */
    beat: () => {
      if (!may.on) return;
      list();
      of.layer.joined();
      for (const i of pills.values()) {
        if (i === held || i === over) continue;
        if (left(i) ? performance.now() - i.near >= LINGER_MS && !waits(i) : turned(i)) drop(i);
        else if (!left(i) && !all.includes(i.p)) drop(i);
      }
      const at = current();
      const first = [...pills.values()].find((i) => i.frame);
      if (first && !of.layer.stands(at)) of.layer.raise(at);
      // Those elsewhere, as behind a window the site has open, would take the layer away from here.
      const home = of.layer.homeOf(at);
      if (may.show === "always")
        for (const p of all)
          if (!pills.has(p) && of.layer.homeOf(p) === home && inSight(seenOf(p))) make(p, false);
      look();
      if (pills.size) stir();
    },
    may: (now: MayStand) => {
      may = now;
      if (!now.on) clear();
    },
    drawn: (n: number) => {
      const i = pill(n);
      if (i) i.drawn = true;
      stir();
    },
    /** The pointer came on the button or left it: its own page says so, as Chrome's family tells ours nothing of a frame. */
    over: (n: number, on: boolean) => {
      const i = pill(n);
      if (!i) return;
      if (on) {
        over = i;
        i.kept = placeNow(i);
      } else off(i);
      stir();
    },
    stay: (n: number, stay: boolean) => {
      const i = pill(n);
      if (i) i.stay = stay;
      stir();
    },
    leave: (n: number) => {
      const i = pill(n);
      if (i) drop(i);
    },
    /** Its menu is open, so it stays where it is; none: no menu is. */
    hold: (n: number | undefined) => {
      if (held) held.near = performance.now();
      held = n === undefined ? undefined : pill(n);
      if (held) held.kept ??= placeNow(held);
      stir();
    },
    /** The frames of the buttons that are in sight. */
    seen: (): ReadonlyArray<HTMLElement> =>
      [...pills.values()].flatMap(({ frame }) =>
        frame?.style.visibility === "visible" ? [frame] : [],
      ),
    /** The button, its video and its frame. */
    of: (n: number): { readonly p: Player; readonly frame: HTMLElement } | undefined => {
      const i = pill(n);
      return i?.frame && { p: i.p, frame: i.frame };
    },
    /** Whether a press on it means the video its words were drawn for; where the site has turned to another since, a new button takes its place. */
    still: (n: number): boolean => {
      const i = pill(n);
      if (!i?.frame) return false;
      if (!turned(i)) return of.layer.still(i.frame);
      drop(i);
      // Long enough for the pointer, at rest where it was, to be seen on it.
      make(i.p, true).near = performance.now() + REST_MS;
      stir();
      return false;
    },
    end: () => {
      for (const e of points) removeEventListener(e, point, { capture: true });
      removeEventListener("wheel", wheel, { capture: true });
      document.documentElement.removeEventListener("pointerleave", away);
      removeEventListener("keydown", key, true);
      document.removeEventListener("fullscreenchange", full);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(asked);
      clear();
    },
  };
};
export type Float = ReturnType<typeof makeFloat>;
