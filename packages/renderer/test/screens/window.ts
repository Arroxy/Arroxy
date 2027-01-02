// The screen checks' browser: a real Chromium driven by Playwright, the
// keyboard alone where a check says so, on the journeys' windows
// (journey.ts). Every check waits on what the window
// shows, through Playwright's own waits, never on time.
import { existsSync } from "node:fs";
import { type Browser, chromium, type Locator, type Page } from "playwright";
import { expect as playwrightExpect } from "playwright/test";
import { withoutBanners } from "../../../../scripts/mac-banners.ts";

/**
 * How long a screen check, a journey's action (journey.ts) and a wait on the
 * core (atScale.ts) may take, in ms.  It guards against a hang, as a test's
 * own limit does (vitest.config.ts, `screens`): a check ends as soon as it
 * holds, and a slow machine needs the time.  It is a third of the test's
 * limit, so a check that never holds fails saying what the window showed
 * before that limit ends the test without a word.  A check of what would
 * also come or go by itself in that time takes a shorter one, as `SOON_MS`.
 */
export const WAIT_MS = 40_000;

/** Playwright's `expect` for every screen check, its waits up to `WAIT_MS`. */
export const expect = playwrightExpect.configure({ timeout: WAIT_MS });

/**
 * The wait of a check that a message is not there, or not any more, because
 * of what the window did.  A message that gives reasons or has a button
 * leaves by itself after 12 s or more (`toastDuration`), so in `WAIT_MS` the
 * check would hold for a window that never took it away.  One without
 * leaves after 4 s, which no wait this long tells apart.
 */
export const SOON_MS = 10_000;

// Playwright's own Chromium where it is installed (`pnpm exec playwright
// install chromium`); else the system's: CI's runners reach no Playwright
// download, so the Linux one installs Debian's `chromium` and Windows has Edge.
export async function launch(more: ReadonlyArray<string> = []): Promise<Browser> {
  // A Linux runner's container has Docker's 64 MB /dev/shm, which several
  // Chromium pages fill ("Target crashed"): Chromium keeps that memory in /tmp.
  const args = [...(process.platform === "linux" ? ["--disable-dev-shm-usage"] : []), ...more];
  if (existsSync(chromium.executablePath())) return chromium.launch({ args });
  if (process.platform === "linux" && existsSync("/usr/bin/chromium"))
    return chromium.launch({ executablePath: "/usr/bin/chromium", args });
  if (process.platform === "win32") return chromium.launch({ channel: "msedge", args });
  if (process.platform === "darwin")
    return chromium.launch({
      channel: "chrome",
      args: [...args, ...(await withoutBanners(chromium))],
    });
  throw new Error(
    "The screen checks need Chromium: run `pnpm exec playwright install chromium` in packages/renderer",
  );
}

/**
 * A person's double-click at one point of the page: the pointer stays where
 * it is, and the second click comes once `shown`, what the first one changed,
 * is there.  `dblclick` sends both before the window has drawn anything, so
 * it can't see a second click land on something else.
 */
export async function doubleClickAt(
  page: Page,
  at: { readonly x: number; readonly y: number },
  shown: () => Promise<void>,
) {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await shown();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}

/** The middle of an element, as the window draws it now. */
export const middleOf = async (el: Locator) => {
  const b = (await el.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Describes the focused element, for a check's message. */
export const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "nothing (the page's body)";
    const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
    return `${el.getAttribute("role") ?? el.tagName.toLowerCase()} "${name}"`;
  });

/** Waits until focus is on this element, found again as the page redraws it, or fails naming where it is. */
export async function expectFocus(page: Page, el: Locator, what: string) {
  try {
    await expect(el).toBeFocused();
  } catch (e) {
    // Only a wait that ran out says where focus is; any other error, such as a
    // locator matching two elements, is the one to read.
    if ((e as { matcherResult?: { timeout?: number } }).matcherResult?.timeout === undefined)
      throw e;
    throw new Error(`Focus should be on ${what}, but is on ${await focused(page)}`);
  }
}
