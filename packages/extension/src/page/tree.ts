// The page's own tree, components' trees included: where things stand, what
// holds what, and what of it shows.

import { browser } from "../browser.ts";

/** What is ours in a page: no search of the page's own things looks into it. */
export const OURS = /^arroxy-/;

type Opens = Element & { readonly openOrClosedShadowRoot?: ShadowRoot | null };
/** A component's own tree, a closed one too: browsers open those to an extension. */
export const rootOf = (el: Element): ShadowRoot | null => {
  const its = (el as Opens).openOrClosedShadowRoot ?? el.shadowRoot;
  if (its) return its;
  // Asking costs more in Chrome's family, and a closed tree is as good as always a component's.
  return el.localName.includes("-") && "style" in el
    ? (browser?.dom?.openOrClosedShadowRoot?.(el) ?? null)
    : null;
};
/** One step up, out of a component's own tree too. */
export const up = (el: Element): Element | null => {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  // What was taken out of the page may be a link, which has a `host` too: a site's name.
  return root.nodeType === 11 ? ((root as Partial<ShadowRoot>).host ?? null) : null;
};
export const holds = (box: Element, el: Element): boolean => {
  for (let at: Element | null = el; at; at = up(at)) if (at === box) return true;
  return false;
};
/** The nearest element around `el`, itself included, that `is` says yes to. */
export const around = (
  el: Element,
  is: (x: Element) => boolean | undefined,
): Element | undefined => {
  for (let at: Element | null = el; at; at = up(at)) if (is(at)) return at;
  return undefined;
};

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
export const boxOf = (el: Element): DOMRect => el.getBoundingClientRect();
export const areaOf = (el: Element): number => boxOf(el).width * boxOf(el).height;
/** Has no box of its own (`display: contents`), so its place and what it cuts off mean nothing, whatever its styles say. */
export const isBoxless = (el: Element): boolean => getComputedStyle(el).display === "contents";
export const shows = (el: Element): boolean =>
  el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false;
/** Seen, and at least this large. */
export const visible = (el: Element, width: number, height: number): boolean => {
  const r = boxOf(el);
  return r.width >= width && r.height >= height && shows(el);
};
export const overlap = (a: Element, b: Element): boolean => {
  const [p, q] = [boxOf(a), boxOf(b)];
  return p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
};

/** How long a look for components holds: looking goes through the whole page. */
const KNOWN_MS = 3000;
/** The page's elements by a selector, those inside components included. */
export const makeDeep = (doc: Document) => {
  let roots: ReadonlyArray<ShadowRoot> = [];
  let looked = -KNOWN_MS;
  const inside = (from: ParentNode): ReadonlyArray<ShadowRoot> =>
    [...from.querySelectorAll("*")].flatMap((el) => {
      const root = OURS.test(el.localName) ? null : rootOf(el);
      return root ? [root, ...inside(root)] : [];
    });
  /** Those in `box`, or in the whole page. */
  const all = <T extends Element>(which: string, box?: Element): ReadonlyArray<T> => {
    if (Date.now() - looked > KNOWN_MS) {
      looked = Date.now();
      roots = inside(doc);
    }
    const its = roots.filter((x) => x.host.isConnected && (!box || holds(box, x.host)));
    return [box ?? doc, ...its].flatMap((x) => [...x.querySelectorAll<T>(which)]);
  };
  return {
    all,
    /** Learns of the components that lie at a point, without the wait. */
    meet: (x: number, y: number) => {
      let from: Document | ShadowRoot = doc;
      for (let i = 0; i < 12; i++) {
        const next: ShadowRoot | undefined = from
          .elementsFromPoint(x, y)
          .map((e) => (OURS.test(e.localName) ? null : rootOf(e)))
          .find((r): r is ShadowRoot => r !== null && r !== from);
        if (!next) return;
        if (!roots.includes(next)) roots = [...roots, next];
        from = next;
      }
    },
  };
};
export type Deep = ReturnType<typeof makeDeep>;
