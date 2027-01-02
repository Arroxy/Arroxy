// The one place in a page where the extension's frames lie: a layer of its
// own above the page, in the browser's top layer, outside the site's markup,
// so a site may rebuild its page as it likes and nothing of the site's moves.
//
// Callers can rely on:
// - **The site can't read or press what lies here:** each frame is a page of
//   the extension's own, in a closed tree, run apart from the site.
// - **A frame that stands works.**  A browser loads a frame anew as it is moved
//   to another place in the page, and its one-time key is spent by then.  So as
//   the layer has to hang elsewhere, such as in the element in full screen, all
//   that lies here goes, and each owner hears it (`lost`).
// - **`still` is a witness, never a permission:** it says whether a frame stood
//   where it is, in view and with nothing over it, for the last half second, in
//   a window that stood still and in front as long.  A press counts only where
//   the frame's own page says so too (frame/press.ts).  A cover that lets clicks
//   through is seen by neither in Firefox.

import { around, boxOf, rootOf } from "./tree.ts";

/** How long a frame must have stood still before a press in it counts. */
export const STILL_MS = 500;

const HOST_STYLE =
  "all: initial !important; position: fixed !important; inset: 0 auto auto 0 !important; width: 0 !important; height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; overflow: visible !important; display: block !important; opacity: 1 !important; transform: none !important; filter: none !important; visibility: visible !important; pointer-events: auto !important;";

export const makeLayer = (doc: Document) => {
  const view = doc.defaultView!;
  const host = doc.createElement("arroxy-layer");
  host.popover = "manual";
  // The browser's own style for a popover gives it a box and a border, and the site's may name any element.
  host.style.cssText = HOST_STYLE;
  const root = host.attachShadow({ mode: "closed" });

  interface Stands {
    at: string;
    since: number;
    readonly lost: () => void;
  }
  /** Each frame, where it stood last, and since when. */
  const frames = new Map<HTMLElement, Stands>();
  let loop = 0;
  /** What else lies in the top layer. */
  let others: ReadonlyArray<Element> = [];
  /** Something of the site's came on top since the layer was raised. */
  let under = false;
  const stir = () => {
    for (const f of frames.values()) f.since = performance.now();
  };
  /** Where the browser's window stands on the screen, and whether it is the one in front. */
  let window_ = { at: "", front: false };
  const watchWindow = () => {
    const now = { at: `${view.screenX} ${view.screenY}`, front: doc.hasFocus() };
    // A site may move a small window of its own, or raise it, under the pointer.
    if (now.at !== window_.at || (now.front && !window_.front)) stir();
    window_ = now;
  };
  const look = () => {
    loop = 0;
    const now = performance.now();
    watchWindow();
    if (host.style.cssText !== kept) {
      host.style.cssText = HOST_STYLE;
      stir();
    }
    for (const [el, f] of frames) {
      const r = boxOf(el);
      const at = `${r.left} ${r.top} ${r.width} ${r.height} ${el.style.visibility}`;
      if (f.at !== at) {
        f.at = at;
        f.since = now;
      }
    }
    if (frames.size) loop = view.requestAnimationFrame(look);
  };
  const kept = host.style.cssText;

  /**
   * Where the layer has to hang: a browser lets nothing outside the element
   * in full screen, or outside a window the site has open, be pressed.  None
   * for a bare video or another site's player in full screen, which show only
   * themselves.
   */
  const homeOf = (p?: Element): Element | undefined => {
    let full = doc.fullscreenElement;
    // Inside a component the page names only the component.
    for (
      let inner = full && rootOf(full)?.fullscreenElement;
      inner && inner !== full;
      inner = rootOf(inner)?.fullscreenElement
    )
      full = inner;
    if (full) return /^(video|iframe)$/.test(full.localName) ? undefined : full;
    return (
      (p && around(p, (x) => x.localName === "dialog" && x.matches(":modal"))) ??
      doc.documentElement
    );
  };
  /** What is seen at a point: of what lies in a component, as the layer may with a window of the site's, the page names only the component. */
  const topAt = (x: number, y: number): Element | null => {
    let top = doc.elementFromPoint(x, y);
    for (let root = top && rootOf(top); root && top !== host; root = top && rootOf(top)) {
      const inner = root.elementFromPoint(x, y);
      if (!inner || inner === top) break;
      top = inner;
    }
    return top;
  };
  const empty = () => {
    const all = [...frames];
    frames.clear();
    for (const [f, { lost }] of all) {
      f.remove();
      lost();
    }
  };
  /** Puts the layer above whatever the site has put on top since; where nothing came, what stands here stands on.  False where nothing of ours can stand. */
  const raise = (p?: Element): boolean => {
    joined();
    if (!under && stands(p)) return true;
    const to = homeOf(p);
    if (!to) {
      empty();
      host.remove();
      return false;
    }
    if (host.parentElement !== to) {
      empty();
      to.append(host);
    }
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
    under = false;
    stir();
    return true;
  };
  /** Hangs where `p` needs it, and open. */
  const stands = (p?: Element): boolean =>
    host.isConnected && host.parentElement === homeOf(p) && host.matches(":popover-open");
  const joined = () => {
    const now = [...doc.querySelectorAll(":modal, :popover-open")].filter((x) => x !== host);
    // Something of the site's came on top: what lies here has to stand its time anew.
    if (now.some((x) => !others.includes(x))) {
      under = true;
      stir();
    }
    others = now;
  };
  const toggled = (e: Event) => {
    if (e.target !== host) joined();
  };
  doc.addEventListener("toggle", toggled, true);

  return {
    /**
     * Lays a frame here for `p`, or for the page, out of sight until its place
     * is set; none where nothing of ours can stand.  `lost`: it is gone again,
     * though nobody took it.
     */
    add: (
      url: string,
      dark: boolean,
      p: Element | undefined,
      lost: () => void,
    ): HTMLIFrameElement | undefined => {
      if (!raise(p)) return undefined;
      const f = doc.createElement("iframe");
      f.src = url;
      f.title = "Arroxy";
      // A site that keeps itself apart from others lets in only frames marked so; ours keeps nothing in the browser's storage for a site.
      f.setAttribute("credentialless", "");
      // A frame is see-through only while its page and its element agree on light or dark.
      f.style.cssText = `position: fixed; border: 0; margin: 0; padding: 0; background: transparent; visibility: hidden; color-scheme: ${dark ? "dark" : "light"};`;
      root.append(f);
      frames.set(f, { at: "", since: performance.now(), lost });
      loop ||= view.requestAnimationFrame(look);
      return f;
    },
    take: (f: HTMLElement) => {
      // A frame that goes with the keyboard leaves the page without it, and the next press would
      // then seem to bring the window to the front (`watchWindow`).
      const typed = doc.hasFocus() && root.activeElement === f;
      frames.delete(f);
      f.remove();
      if (!frames.size) host.remove();
      if (typed) view.focus();
    },
    raise,
    homeOf,
    stands,
    joined,
    still: (f: HTMLElement): boolean => {
      watchWindow();
      const was = frames.get(f);
      if (!was || !host.isConnected || performance.now() - was.since < STILL_MS) return false;
      const r = boxOf(f);
      // Moved since the last picture was drawn.
      if (was.at !== `${r.left} ${r.top} ${r.width} ${r.height} ${f.style.visibility}`)
        return false;
      const inset = Math.min(r.width, r.height) / 4;
      return [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + inset, r.top + inset],
        [r.right - inset, r.top + inset],
        [r.left + inset, r.bottom - inset],
        [r.right - inset, r.bottom - inset],
      ].every(([x, y]) => topAt(x!, y!) === host);
    },
    end: () => {
      view.cancelAnimationFrame(loop);
      doc.removeEventListener("toggle", toggled, true);
      frames.clear();
      host.remove();
    },
  };
};
export type Layer = ReturnType<typeof makeLayer>;
