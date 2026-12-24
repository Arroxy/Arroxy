// DESIGN.md, "No bare-text button": an action that stands on its own is an
// outlined button, and a link-styled one sits only inside a line of text.
// Judged from what the window draws, not from the code, so a bare-text
// control fails however it was made.
import type { Page } from "playwright";

/**
 * Each button the window shows now that is bare text: visible words with no
 * border, ring or fill, standing on their own rather than in a line of text.
 * In a line of text means drawn as a link (the link colour, `text-primary`,
 * or underlined) beside words of its line; a plain or muted button beside a
 * row's words is still bare.  Not bare either: a row (as wide as the list or box that
 * holds it), a disclosure (shows or hides what follows it, opening no
 * popup), a choice in a list, menu, tabs or group of radios, a place in a
 * nav or the sidebar, a name that opens or edits what it names
 * (`data-names`), a part of one filled shape that buttons share, as a main
 * button and its arrow do on glass, and DESIGN.md's one exception, the add bar
 * (`data-add-bar`).  A web link (`<a href>`) isn't a button and isn't
 * judged.  A button the pointer rests on or the keyboard has focused draws
 * its hover fill or focus ring, so it passes in that state.  Each is named
 * by its words and the start of its markup.
 */
export const bareTextButtons = (page: Page): Promise<ReadonlyArray<string>> =>
  page.evaluate(() => {
    const roles =
      /^(option|tab|menuitem|menuitemradio|menuitemcheckbox|radio|checkbox|switch|treeitem|combobox)$/;
    const interactive = "button, [role=button], a[href], input, select, textarea";
    // A colour with nothing to show: an alpha of 0, never a colour channel of 0.
    const clear = (c: string) =>
      c === "transparent" || /^rgba\(.*,\s*0(\.0+)?\)$/.test(c) || /\/\s*0(\.0+)?%?\s*\)$/.test(c);
    const bordered = (s: CSSStyleDeclaration) =>
      ["top", "right", "bottom", "left"].some(
        (side) =>
          parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0 &&
          s.getPropertyValue(`border-${side}-style`) !== "none" &&
          !clear(s.getPropertyValue(`border-${side}-color`)),
      );
    // A shadow or ring draws only where one of its layers has a colour.
    const shadowed = (shadow: string) =>
      shadow !== "none" &&
      shadow.split(/,(?![^()]*\))/).some((layer) => {
        const colour = /^\s*((?:rgba?|oklch|oklab|lab|lch|color)\([^)]*\)|transparent)/.exec(
          layer,
        )?.[1];
        return colour === undefined || !clear(colour);
      });
    const filled = (s: CSSStyleDeclaration) =>
      !clear(s.backgroundColor) || s.backgroundImage !== "none";
    const drawnBox = (s: CSSStyleDeclaration) => bordered(s) || filled(s) || shadowed(s.boxShadow);
    // One fill under several buttons: on a box that holds them alone and whose
    // edges are theirs, so a card or a bar with room around its buttons isn't one.
    const sharesFill = (el: Element) => {
      const host = el.parentElement;
      if (!host || host.children.length < 2 || !filled(getComputedStyle(host))) return false;
      const parts = [...host.children];
      if (!parts.every((p) => p.matches("button, [role=button]"))) return false;
      const own = host.getBoundingClientRect();
      const boxes = parts.map((p) => p.getBoundingClientRect());
      return (
        Math.min(...boxes.map((b) => b.left)) - own.left < 2 &&
        Math.min(...boxes.map((b) => b.top)) - own.top < 2 &&
        own.right - Math.max(...boxes.map((b) => b.right)) < 2 &&
        own.bottom - Math.max(...boxes.map((b) => b.bottom)) < 2
      );
    };
    // Text nodes under `root` that are drawn: not in a box of a pixel or less (`sr-only`).
    const drawn = (root: Element, skip: (n: Text) => boolean) => {
      const out: Text[] = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const box = n.parentElement?.getBoundingClientRect();
        if (n.textContent?.trim() && box && box.width > 1 && box.height > 1 && !skip(n))
          out.push(n);
      }
      return out;
    };
    // Drawn as a link: underlined, or in the link colour.
    const probe = document.createElement("span");
    probe.className = "text-primary";
    document.body.append(probe);
    const linkColour = getComputedStyle(probe).color;
    probe.remove();
    const linkLook = (s: CSSStyleDeclaration) =>
      s.textDecorationLine.includes("underline") || s.color === linkColour;
    const inLine = (el: Element, s: CSSStyleDeclaration) => {
      const parent = el.parentElement;
      if (!parent || !linkLook(s)) return false;
      const own = el.getBoundingClientRect();
      return drawn(parent, (n) => n.parentElement!.closest(interactive) !== null).some((n) => {
        const r = document.createRange();
        r.selectNodeContents(n);
        return [...r.getClientRects()].some(
          (line) => line.bottom > own.top + 1 && line.top < own.bottom - 1,
        );
      });
    };
    // As wide as what holds it: measured against the first box up that holds
    // more than it, past wrappers of it alone and boxes with no width of their own.
    const row = (el: Element) => {
      let host = el.parentElement;
      while (
        host &&
        (host.children.length === 1 || /^(inline|contents)$/.test(getComputedStyle(host).display))
      )
        host = host.parentElement;
      if (!host) return false;
      const s = getComputedStyle(host);
      const inner = host.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      return inner > 0 && el.getBoundingClientRect().width >= inner * 0.9;
    };
    return [...document.querySelectorAll("button, [role=button]")].flatMap((el) => {
      const box = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (box.width === 0 || box.height === 0 || s.visibility === "hidden") return [];
      if (el.closest("[aria-hidden=true], [inert]")) return [];
      if (roles.test(el.getAttribute("role") ?? "")) return [];
      if (el.hasAttribute("aria-current")) return [];
      if (el.closest("nav, [role=navigation], [data-sidebar], [data-add-bar]")) return [];
      if (el.hasAttribute("data-names")) return [];
      if (el.hasAttribute("aria-expanded") && !el.hasAttribute("aria-haspopup")) return [];
      const words = drawn(el, () => false)
        .map((n) => n.textContent)
        .join("")
        .trim();
      if (words === "" || drawnBox(s) || sharesFill(el)) return [];
      if (row(el) || inLine(el, s)) return [];
      return [`"${words}": ${el.outerHTML.slice(0, 140)}`];
    });
  });
