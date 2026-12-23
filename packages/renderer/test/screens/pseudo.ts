// What the layout holds under a pseudo-locale (src/lib/pseudo.ts), on the
// dev scenarios' windows, live: `en-XA` shows each string a third longer,
// `ar-XB` right to left.  Text that spills out of its box with no ellipsis,
// or a page that scrolls sideways, fails.  Every screen and every kind of
// pane the window has is walked once in a scenario that fills it (`SCENARIOS`),
// not every scenario in turn, which would start a daemon, a fixture site and
// a browser context for each and take minutes a locale; six files a locale
// (pseudoXA1…6, pseudoXB1…6) keep each within a file's 60 s.  Nothing here
// finds anything by its English words, which a pseudo-locale changes.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { scenarios } from "@arroxy/dev/scenarios";
import { MOBILE_BREAKPOINT } from "../../src/hooks/use-mobile.ts";
import { journey } from "./journey.ts";
import { launch } from "./window.ts";

/**
 * What spills, as the page measures it: each piece of text whose own box
 * reaches past an ancestor that clips it (`overflow` hidden or clip) with no
 * ellipsis on the way, a scroller that scrolls sideways, and the page itself
 * when it does.  Each comes with the text it spills.  A clipping box of a
 * pixel or none is screen-reader text, and text wrapped wholly above or below
 * its clipping box is out of sight, each hidden on purpose; that holds while
 * nothing positioned escapes the box that clips it, as nothing in the window
 * does (an absolute child sits under a relative one inside it).
 *
 * A placeholder is no text node, so each empty field's is measured in its own
 * font against the field's content box, and one wider than its box spills,
 * ellipsis or not: Chromium shows no ellipsis while the field is focused, as
 * it is while empty under the caret.  One hidden at rest, as a closed search
 * circle's, is measured while its field is focused.  `placeholders` measures
 * only those.
 */
export const spills = (page: Page, placeholders = false) =>
  page.evaluate(async (placeholders) => {
    await document.fonts.ready;
    const out: Array<string> = [];
    const root = document.documentElement;
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 40)}`;
    if (!placeholders && root.scrollWidth > root.clientWidth + 1)
      out.push("the page scrolls sideways");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = placeholders ? null : walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.trim() ?? "";
      const own = n.parentElement;
      if (text === "" || !own) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const at = range.getBoundingClientRect();
      if (at.width === 0) continue;
      let ellipsis = false;
      for (let a: Element | null = own; a && a !== root; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (style.display === "none" || style.visibility === "hidden") break;
        if (style.textOverflow === "ellipsis") ellipsis = true;
        const box = a.getBoundingClientRect();
        if (/auto|scroll/.test(style.overflowX)) {
          if (a.scrollWidth > a.clientWidth + 1 && !seen.has(a)) {
            seen.add(a);
            out.push(`${name(a)} scrolls sideways: "${text.slice(0, 40)}"`);
          }
        } else if (/hidden|clip/.test(style.overflowX)) {
          if (box.width <= 1) break;
          // Wrapped wholly past its top or bottom, it is out of sight on
          // purpose, as a row's uploader that doesn't fit is.
          if (
            /hidden|clip/.test(style.overflowY) &&
            (at.top >= box.top + a.clientTop + a.clientHeight - 1 ||
              at.bottom <= box.top + a.clientTop + 1)
          )
            break;
          if (ellipsis) continue;
          const left = box.left + a.clientLeft;
          if (at.right > left + a.clientWidth + 1 || at.left < left - 1) {
            out.push(`${name(own)} in ${name(a)}: "${text.slice(0, 40)}"`);
            break;
          }
        }
      }
    }
    // A placeholder hidden at rest, such as a closed search circle's, is
    // measured as it shows: while its field is focused, its width settled.
    const ruler = document.createElement("canvas").getContext("2d")!;
    const still = document.createElement("style");
    still.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.append(still);
    const hidden = (field: HTMLInputElement) =>
      /^rgba\(.*, 0\)$|^transparent$/.test(getComputedStyle(field, "::placeholder").color);
    const frame = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    for (const field of document.querySelectorAll("input")) {
      if (field.placeholder === "" || field.value !== "") continue;
      if (field.getBoundingClientRect().width === 0) continue;
      const was = document.activeElement;
      if (hidden(field)) {
        field.focus({ preventScroll: true });
        await frame();
      }
      const own = getComputedStyle(field);
      const shown = getComputedStyle(field, "::placeholder");
      ruler.font = `${shown.fontStyle} ${shown.fontWeight} ${shown.fontSize} ${shown.fontFamily}`;
      ruler.letterSpacing = shown.letterSpacing === "normal" ? "0px" : shown.letterSpacing;
      // From the border box: a field's `clientWidth` is its padding box up to
      // Chromium 156 and its content box from 158 (Chrome on the Mac runner).
      const sides = [own.borderLeftWidth, own.paddingLeft, own.paddingRight, own.borderRightWidth];
      const room = field.offsetWidth - sides.reduce((sum, px) => sum + parseFloat(px), 0);
      const needs = ruler.measureText(field.placeholder).width;
      if (!hidden(field) && needs > room + 1)
        out.push(
          `${name(field)} placeholder "${field.placeholder.slice(0, 40)}" needs ${Math.ceil(needs)} px, has ${Math.floor(room)} (${field.getAttribute("aria-label") ?? ""})`,
        );
      if (document.activeElement !== was) {
        if (was instanceof HTMLElement && was !== document.body) was.focus({ preventScroll: true });
        else field.blur();
        await frame();
      }
    }
    still.remove();
    return out;
  }, placeholders);

/**
 * What a screen's bars hold (each `@container/bar`): at rest each control
 * lies whole inside its bar and on no other, and its title shows at least
 * its first word, a search circle
 * (`components/find-box.tsx`) counting as one; and each search circle opened
 * (focused) stays inside its bar, on its own ground, leaving no control of
 * the bar showing.  Focus goes back where it was.  With `circles` the checks
 * at rest are left out: only the circles opened are checked.
 */
export const barsHold = (page: Page, circles = false) =>
  page.evaluate(async (circles) => {
    const out: Array<string> = [];
    const frame = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const still = document.createElement("style");
    still.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.append(still);
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 40)}`;
    const ruler = document.createElement("canvas").getContext("2d")!;
    // At rest, in every bar: each control whole inside it, none on another;
    // a search circle counts as one control.
    for (const bar of circles ? [] : document.querySelectorAll('[class*="@container/bar"]')) {
      const edges = bar.getBoundingClientRect();
      if (edges.width === 0) continue;
      const boxes = [...bar.querySelectorAll("[data-slot=find-box]")];
      const controls = [
        ...boxes,
        ...bar.querySelectorAll(
          ":is(button, input, select, [role=combobox], h1, h2):not([aria-hidden=true])",
        ),
      ]
        .filter((c) => boxes.includes(c) || !boxes.some((x) => x.contains(c)))
        .filter(
          (c) => c.getBoundingClientRect().width > 0 && getComputedStyle(c).visibility !== "hidden",
        );
      for (const c of controls) {
        const r = c.getBoundingClientRect();
        if (r.left < edges.left - 1 || r.right > edges.right + 1)
          out.push(`${name(c)} reaches past its bar (${name(bar)}) at rest`);
      }
      // A title, unless it is for screen readers alone, shows at least its
      // first word.
      for (const title of bar.querySelectorAll<HTMLElement>("h1, h2")) {
        const style = getComputedStyle(title);
        const word = (title.textContent ?? "").trim().split(/\s+/)[0] ?? "";
        if (word === "" || style.position === "absolute" || style.display === "none") continue;
        ruler.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        ruler.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
        const needs = ruler.measureText(word).width;
        if (title.clientWidth + 1 < needs)
          out.push(`${name(title)} shows less than its first word "${word}" at rest`);
      }
      for (let i = 0; i < controls.length; i++)
        for (let k = i + 1; k < controls.length; k++) {
          const a = controls[i]!.getBoundingClientRect();
          const b = controls[k]!.getBoundingClientRect();
          const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (
            across > 1 &&
            down > 1 &&
            !controls[i]!.contains(controls[k]!) &&
            !controls[k]!.contains(controls[i]!)
          )
            out.push(`${name(controls[i]!)} overlaps ${name(controls[k]!)} at rest`);
        }
    }
    for (const box of document.querySelectorAll<HTMLElement>("[data-slot=find-box]")) {
      const field = box.querySelector("input");
      if (!field || box.getBoundingClientRect().width === 0) continue;
      const was = document.activeElement;
      field.focus({ preventScroll: true });
      await frame();
      let bar: Element | null = box.parentElement;
      while (bar && getComputedStyle(bar).containerName !== "bar") bar = bar.parentElement;
      const at = box.getBoundingClientRect();
      if (bar) {
        const room = bar.getBoundingClientRect();
        if (at.left < room.left - 1 || at.right > room.right + 1)
          out.push(`${name(box)} opens past ${name(bar)}`);
        // Where the bar has room the field opens in place, beside its controls.
        if (getComputedStyle(box).position === "absolute") {
          if (/^rgba\(.*, 0\)$|^transparent$/.test(getComputedStyle(box).backgroundColor))
            out.push(`${name(box)} opens with no ground of its own`);
          for (const c of bar.querySelectorAll(
            ":is(button, input, select, [role=combobox], h1, h2):not([aria-hidden=true])",
          )) {
            if (box.contains(c)) continue;
            const r = c.getBoundingClientRect();
            // One past the bar's edges is a bar too narrow, which the check at
            // rest names when it overlaps another.
            const inside = r.left >= room.left - 1 && r.right <= room.right + 1;
            if (!inside || r.width === 0) continue;
            const xs = [r.left + 2, (r.left + r.right) / 2, r.right - 2];
            const ys = [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2];
            const shows = xs.some((x) =>
              ys.some((y) => c.contains(document.elementFromPoint(x, y))),
            );
            const at4 = (q: DOMRect) =>
              `${Math.round(q.left)}..${Math.round(q.right)} × ${Math.round(q.top)}..${Math.round(q.bottom)}`;
            if (shows)
              out.push(`${name(box)} open (${at4(at)}) leaves ${name(c)} (${at4(r)}) showing`);
          }
        }
      }
      if (was instanceof HTMLElement && was !== document.body) was.focus({ preventScroll: true });
      else field.blur();
      await frame();
    }
    still.remove();
    return out;
  }, circles);

/**
 * The scenarios walked: each fills a screen or a pane the others leave
 * empty.  `fresh` is every sidebar screen with nothing in it and, as every
 * scenario's Settings, each of its sections; the question scenarios are each
 * a different pane (formats and sound, Dolby, parts, a list's entries, how many
 * to keep); the rest are rows in a state, Done, and the notices the queue shows.
 */
export const SCENARIOS = [
  "fresh",
  "busy-queue",
  "failed-download",
  "sign-in-wall",
  "pasted",
  "item-question",
  "no-video-question",
  "no-video-list",
  "labelled-question",
  "dubbed-question",
  "dolby-question",
  "part-picker",
  "list-question",
  "channel-how-many",
  "ended-downloads",
  "tool-notices",
  "own-tools",
  "update-offer",
  "upgrade",
  "usage-reports-ask",
  "usage-reports-ask-again",
  "usage-reports-told",
  "feedback-intake",
  "feedback-asked",
  "update-command",
  "update-move",
  "kept-first",
  "held-step",
  "paused-add",
  "tool-updating",
  "uploads-question",
] as const;

/**
 * The narrower windows each step's placeholders are also measured in, since
 * a field's placeholder must fit wherever its field is narrowest: the
 * desktop window's minimum (shell/src/window.ts) and a phone's width, where
 * the phone web app runs the same renderer.  Only placeholders and the
 * bars' search circles are held there (the placeholders in en-XA alone, whose
 * words are the longer in the same boxes): the rest of a screen isn't yet
 * held to this rule at those widths.  A field measured once in the walk, as
 * its placeholder and label name it, is not measured again in a narrower bar
 * later in the walk, since each resize lays the whole window out again.
 */
const NARROW = [640, 360];
// A search circle lies open over its bar only where the bar is under 32rem
// (`@max-lg/bar`): the bars of a 640 px window are 592 px wide, a phone's 312.
const PHONE = 360;

// Each empty field with a placeholder the page shows, by its words; with
// `circles`, only search circles' fields.
const fieldsShown = (circles: boolean) =>
  [...document.querySelectorAll(circles ? "[data-slot=find-box] input" : "input")]
    .filter(
      (f): f is HTMLInputElement =>
        f instanceof HTMLInputElement &&
        f.placeholder !== "" &&
        f.value === "" &&
        f.getBoundingClientRect().width > 0,
    )
    .map((f) => `${f.placeholder} ${f.getAttribute("aria-label") ?? ""}`);

/** What the layout holds, to come back to once the window is wide again. */
const layoutOf = (page: Page) =>
  page.evaluate(() => ({
    sidebar: document.querySelector("[data-slot=sidebar][data-state]")?.getAttribute("data-state"),
    beside: document.querySelectorAll("aside").length,
    pages: document.querySelectorAll("[data-page]").length,
  }));

/**
 * Resizes the window and waits for the layout to have followed, by what the
 * layout shows: the page laid out at the width, the sidebar collapsed under
 * the mobile breakpoint and as it was above it, an open pane beside the
 * screen as it was or, in less than its room, a page, and then a frame in
 * which the page changes no more, for the state that follows the width and
 * nothing else shows, such as a bar's room for its buttons.  The sidebar
 * follows the width through a media query, an effect and a second render, and
 * a pane through a resize observer and a render that moves focus, so no count
 * of frames is the end.  Panes are pages below the mobile breakpoint at the
 * walk's zoom.
 */
const resized = async (page: Page, width: number, was: Awaited<ReturnType<typeof layoutOf>>) => {
  await page.evaluate((width) => {
    (window as unknown as { laidOut: Promise<void> }).laidOut = new Promise<void>((done) => {
      const watch = new ResizeObserver(() => {
        if (window.innerWidth !== width) return;
        watch.disconnect();
        done();
      });
      watch.observe(document.documentElement);
    });
  }, width);
  await page.setViewportSize({ ...page.viewportSize()!, width });
  await page.evaluate(() => (window as unknown as { laidOut: Promise<void> }).laidOut);
  await page.waitForFunction(
    ({ narrow, was }) => {
      const sidebar = document.querySelector("[data-slot=sidebar][data-state]");
      if (sidebar?.getAttribute("data-state") !== (narrow ? "collapsed" : was.sidebar))
        return false;
      const beside = document.querySelectorAll("aside").length;
      const pages = document.querySelectorAll("[data-page]").length;
      return narrow
        ? beside === 0 && pages >= was.pages
        : beside === was.beside && pages === was.pages;
    },
    { narrow: width < MOBILE_BREAKPOINT, was },
  );
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let changed = false;
        const watch = new MutationObserver(() => (changed = true));
        watch.observe(document.body, {
          attributes: true,
          characterData: true,
          childList: true,
          subtree: true,
        });
        const frame = () => {
          if (changed) {
            changed = false;
            requestAnimationFrame(frame);
          } else {
            watch.disconnect();
            done();
          }
        };
        requestAnimationFrame(frame);
      }),
  );
};

/** Resizes the window to `width` and waits for the layout to have followed, as the walks do. */
export const resizeTo = async (page: Page, width: number) =>
  resized(page, width, await layoutOf(page));

/** How many files each locale's scenarios are split over. */
export const SHARDS = 6;

// What the screen shows once its answers are in and it has painted: no
// placeholders, every picture loaded, and `QUIET` frames in a row with no
// change to the page.  The window's calls go over a socket no page event
// counts, so a screen's data is waited for by the page going still.
const QUIET = 10;
const settled = async (page: Page) => {
  await page.locator("[data-slot=skeleton]").first().waitFor({ state: "detached" });
  await page.evaluate(
    (quiet) =>
      new Promise<void>((done) => {
        let still = 0;
        const changes = new MutationObserver(() => (still = 0));
        changes.observe(document.body, {
          attributes: true,
          characterData: true,
          childList: true,
          subtree: true,
        });
        const frame = () => {
          still++;
          if (still >= quiet && [...document.images].every((i) => i.complete)) {
            changes.disconnect();
            done();
          } else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    QUIET,
  );
};

// Closes the pane that is open beside the screen, if one is: a form the
// sidebar opened stays across screens and leaves Settings less room.
const closePane = async (page: Page) => {
  const close = page.locator("[data-slot=pane-close]").first();
  if ((await close.count()) > 0) {
    await close.click();
    await page.locator("aside").first().waitFor({ state: "detached" });
  }
};

/** At most this many downloads' panes per scenario: the first ones the list shows. */
const PANES = 4;

/** The window's sidebar and its screens' buttons once they are drawn, without Coming soon's and the update's, which opens Settings. */
const sidebarOf = async (page: Page) => {
  await page.locator("#main").waitFor();
  const sidebar = page.locator("[data-slot=sidebar]").first();
  const buttons = sidebar.locator(
    "[data-sidebar=menu-button]:not([data-coming-menu], [data-update-item])",
  );
  await buttons.first().waitFor();
  return { sidebar, buttons };
};

/** Calls `at` with where the window is, once it is settled. */
const stepOf = (page: Page, at: (where: string) => Promise<void>) => async (where: string) => {
  await settled(page);
  await at(where);
};

/** Walks Settings' sections, its page being the one that marks them, as `step` takes each. */
const walkSections = async (page: Page, step: (where: string) => Promise<void>, at: string) => {
  // Not one in a pane that stays open beside it, such as the feedback form's.
  const sections = page
    .locator("#main [role=listbox]:not(aside *, [data-pane] *)")
    .first()
    .getByRole("option");
  const sectionCount = await sections.count();
  for (let k = 0; k < sectionCount; k++) {
    await sections.nth(k).click();
    await step(`${at}, section ${k + 1}`);
  }
};

/**
 * Walks every sidebar screen of the window `page` shows but the first,
 * calling `at` once each is settled with where it is, and each section of
 * Settings; with `coming`, the pages of Coming soon's menu too.  The first screen
 * is `walkFirstScreen`'s.
 */
export async function walkScreens(
  page: Page,
  at: (where: string) => Promise<void>,
  coming = false,
): Promise<void> {
  const { sidebar, buttons } = await sidebarOf(page);
  const step = stepOf(page, at);
  const count = await buttons.count();
  for (let i = 1; i < count; i++) {
    const button = buttons.nth(i);
    await closePane(page);
    await button.click();
    await button.locator("xpath=self::*[@data-active]").waitFor();
    await step(`screen ${i + 1}`);
    // Settings lists its sections, each a screen of its own; its page marks them.
    if ((await page.locator("#main [data-section]").count()) > 0)
      await walkSections(page, step, `screen ${i + 1}`);
  }
  // Coming soon's pages are walked only where `coming` says (they read the same
  // in every scenario), so no other scenario pays for a screen a feature.
  if (coming) {
    await closePane(page);
    const menu = sidebar.locator("[data-coming-menu]");
    const entries = page.getByRole("menu").locator("[data-coming]");
    await menu.click();
    const entryCount = await entries.count();
    await page.keyboard.press("Escape");
    for (let i = 0; i < entryCount; i++) {
      await menu.click();
      const entry = entries.nth(i);
      await entry.click();
      await page.getByRole("menu").waitFor({ state: "detached" });
      await menu.locator("xpath=self::*[@data-active]").waitFor();
      await step(`coming ${i + 1}`);
    }
  }
}

/**
 * Walks the first sidebar screen of the window `page` shows and the panes
 * of its first downloads' rows, calling `at` once each is settled with where
 * it is.
 */
export async function walkFirstScreen(
  page: Page,
  at: (where: string) => Promise<void>,
): Promise<void> {
  const { buttons } = await sidebarOf(page);
  const step = stepOf(page, at);
  const first = buttons.first();
  await closePane(page);
  await first.click();
  await first.locator("xpath=self::*[@data-active]").waitFor();
  await step("screen 1");
  // Counted once its troubles have come and folded their rows. A trouble's
  // row opens no pane; its words were measured on the screen it is on.
  const rows = page.locator("#main [role=row][data-key]:not([data-trouble])");
  const n = Math.min(await rows.count(), PANES);
  for (let i = 0; i < n; i++) {
    await rows.nth(i).focus();
    await page.keyboard.press("Enter");
    await page.locator("aside").first().waitFor();
    await step(`pane ${i + 1}`);
    await closePane(page);
  }
}

/**
 * Registers the locale's journeys for one shard of `SCENARIOS`: each
 * scenario's window, walked in the locale in two tests, its first screen
 * with its panes and then the rest, since a whole walk took a loaded runner
 * past 40% of the screens budget.
 */
export function pseudoJourney(locale: "en-XA" | "ar-XB", shard: number) {
  let browser: Browser;
  beforeAll(async () => {
    browser = await launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  const parts = [
    { part: "first", shows: "on its first screen and its first downloads' panes" },
    { part: "rest", shows: "on every other screen and section of Settings it shows" },
  ] as const;
  test.each(
    SCENARIOS.filter((_, i) => i % SHARDS === shard).flatMap((name) =>
      parts.map((p) => ({ name, ...p })),
    ),
  )(
    "$name's window in " + locale + " keeps its text in its boxes $shows",
    async ({ name, part }) => {
      expect(scenarios[name]).toBeDefined();
      const { page } = await journey(browser, name, { locale });
      const found: Array<string> = [];
      const narrowed = new Set<string>();
      const at = async (where: string) => {
        found.push(...(await spills(page)).map((s) => `${where}: ${s}`));
        // Narrower only for a field this walk hasn't measured yet, since
        // each resize lays the whole window out again; in ar-XB, only for a
        // search circle's field: there only circles are held (`barsHold`).
        const fresh = (await page.evaluate(fieldsShown, locale !== "en-XA")).filter(
          (f) => !narrowed.has(f),
        );
        if (fresh.length === 0) return;
        for (const f of fresh) narrowed.add(f);
        const wide = page.viewportSize()!;
        const was = await layoutOf(page);
        for (const width of locale === "en-XA" ? NARROW : [PHONE]) {
          await resized(page, width, was);
          // Only en-XA's longer words are held to the placeholders and the
          // bars at rest here; every language holds its search circles
          // open, whose cover is laid out from the start of the line, at the
          // phone's width, where the cover is in force.
          if (locale === "en-XA")
            for (const s of await spills(page, true)) found.push(`${where} at ${width} px: ${s}`);
          for (const s of await barsHold(page, locale !== "en-XA"))
            found.push(`${where} at ${width} px: ${s}`);
        }
        await resized(page, wide.width, was);
      };
      if (part === "first") await walkFirstScreen(page, at);
      // Where the core takes feedback, so each page's vote shows too.
      else await walkScreens(page, at, name === "feedback-intake");
      expect(await page.evaluate(() => document.documentElement.lang)).toBe(locale);
      // The sidebar stands at the start of the line, though the setting only follows the system.
      expect(await page.locator("[data-slot=sidebar]").first().getAttribute("data-side")).toBe(
        locale === "ar-XB" ? "right" : "left",
      );
      // The language is really in force: its marks are on the page (bracketed
      // accented letters, or the right-to-left control).
      expect(await page.evaluate(() => document.body.textContent ?? "")).toMatch(
        locale === "en-XA" ? /\[[^\]]*[À-ÿĀ-ſƀ-ɏẀ-ỿ][^\]]*\]/ : /\u202e/,
      );
      expect(found).toEqual([]);
    },
  );
}
