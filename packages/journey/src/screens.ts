// What a person sees in the app's window: the rows of Done, Downloads and
// Sites, read there after clicking each in the sidebar, as they would.
// The window's language is English when it is read (`journey.ts`).

import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { type Clock, evaluate, pagesAt, realClock, until } from "./window.ts";

/** What the screens are to show, by the words a person reads there. */
export interface Expected {
  /**
   * Finished downloads, each a row of Done with its title, which says their
   * files are missing only where `missing`; left out, that isn't checked.
   */
  readonly done: ReadonlyArray<{ readonly title: string; readonly missing?: boolean }>;
  /** Titles of downloads each a row of Downloads that says it is paused. */
  readonly paused: ReadonlyArray<string>;
  /** Names of sites Sites says are signed in. */
  readonly signedIn: ReadonlyArray<string>;
  /** Titles and names no row holds; what `done` names shows that the rows are in. */
  readonly absent: ReadonlyArray<string>;
}

/** The text of each row, by screen. */
export interface Rows {
  readonly done: ReadonlyArray<string>;
  readonly downloads: ReadonlyArray<string>;
  readonly sites: ReadonlyArray<string>;
}

// Reads the three screens in the page, or answers what it did instead: went
// on through first start, which stands in place of them until it is
// finished, or found no sidebar yet.
const READ = `(async () => {
  const visible = (e) => e.getClientRects().length > 0;
  const button = (name) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === name && visible(b));
  const onward = button("Start downloading") ?? button("Skip the rest");
  if (onward) {
    onward.click();
    return "first start";
  }
  const entry = (name) =>
    [...document.querySelectorAll("[data-sidebar=menu-button]")].find(
      (b) => b.querySelector("span")?.textContent === name,
    );
  if (!entry("Downloads")) return "no sidebar";
  const rows = async (name, of) => {
    entry(name).click();
    await new Promise((r) => setTimeout(r, 300));
    return [...document.querySelectorAll(of)].map((e) =>
      e.innerText.replace(/[\\u2066-\\u2069]/g, "").replace(/\\s+/g, " ").trim(),
    );
  };
  return {
    done: await rows("Done", "[data-key]"),
    sites: await rows("Sites", "main ul > li"),
    downloads: await rows("Downloads", "[data-key]"),
  };
})()`;

/** What `rows` lacks of `expected`, or shows against it, each in words; empty when it is all as expected. */
export const wrong = (expected: Expected, rows: Rows): ReadonlyArray<string> => {
  const has = (of: ReadonlyArray<string>, ...words: ReadonlyArray<string>) =>
    of.some((r) => words.every((w) => r.includes(w)));
  const all = [...rows.done, ...rows.downloads, ...rows.sites];
  return [
    ...expected.done.flatMap(({ title, missing }) =>
      !has(rows.done, title)
        ? [`Done has no ${title}`]
        : missing === undefined || has(rows.done, title, "Files missing") === missing
          ? []
          : [`Done says ${title}'s files are ${missing ? "there" : "missing"}`],
    ),
    ...expected.paused
      .filter((t) => !has(rows.downloads, t, "Paused"))
      .map((t) => `Downloads has no paused ${t}`),
    ...expected.signedIn
      .filter((s) => !has(rows.sites, s, "Signed in"))
      .map((s) => `Sites has no sign-in at ${s}`),
    ...expected.absent.filter((t) => has(all, t)).map((t) => `${t} is there`),
  ];
};

/**
 * Reads the window of the app with debugging port `port` until it shows
 * what is `expected` or `limit` ms pass; answers what is still wrong then,
 * and the rows last read, none when the window never showed its screens.
 */
export const readScreens = async (
  port: number,
  expected: Expected,
  limit: number,
  clock: Clock = realClock,
): Promise<{ readonly wrong: ReadonlyArray<string>; readonly rows?: Rows }> => {
  let last: { readonly wrong: ReadonlyArray<string>; readonly rows?: Rows } = {
    wrong: ["its debugging port never answered"],
  };
  await until(
    clock,
    async (wait) => {
      let pages: ReadonlyArray<string>;
      try {
        pages = await pagesAt(port, `${RENDERER_ORIGIN}/`);
      } catch {
        return undefined;
      }
      if (pages.length === 0 && last.rows === undefined)
        last = { wrong: ["the app opened no window"] };
      // Its toasts are a page of their own; only its window has the screens.
      for (const page of pages) {
        const e = await evaluate(page, READ, Math.min(wait, 10_000));
        if (e._tag !== "value") {
          if (last.rows === undefined)
            last = { wrong: [e._tag === "thrown" ? e.message : `the window's answer: ${e._tag}`] };
        } else if (typeof e.value === "string") {
          if (last.rows === undefined) last = { wrong: [`the window shows ${e.value}`] };
        } else {
          const rows = e.value as Rows;
          last = { wrong: wrong(expected, rows), rows };
          return last.wrong.length === 0 ? true : undefined;
        }
      }
      return undefined;
    },
    limit,
    500,
  );
  return last;
};
