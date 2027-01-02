// The toolbar's icon: grey while Arroxy can't be reached, a bar under it
// while something downloads, and a number of what the page has, or a tick once
// a download ended unseen, or "!" when one waits for the person.  Its hint says
// the bar and the tick in words.

import type { Browser } from "../browser.ts";

const SIZE = 48;
const FULL = "icons/48.png";
const GREY = "icons/48-grey.png";

export const makeIcon = (browser: Browser) => {
  let was = "";
  let art: Promise<ImageBitmap> | undefined;
  const drawn = async (share: number): Promise<ImageData> => {
    art ??= fetch(browser.runtime.getURL(FULL))
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b));
    const c = new OffscreenCanvas(SIZE, SIZE).getContext("2d")!;
    c.drawImage(await art, 0, 0, SIZE, SIZE);
    const bar = (width: number, color: string, inset: number) => {
      c.fillStyle = color;
      c.beginPath();
      c.roundRect(inset, SIZE - 12 + inset, Math.max(6, width - 2 * inset), 12 - 2 * inset, 6);
      c.fill();
    };
    bar(SIZE, "#ffffff", 0);
    bar(Math.max(10, SIZE * share), "#16a34a", 2);
    return c.getImageData(0, 0, SIZE, SIZE);
  };
  return (s: {
    readonly reached: boolean;
    readonly share: number | undefined;
    readonly asks: boolean;
    readonly news: boolean;
    readonly counts: ReadonlyMap<number, number>;
  }) => {
    const share = s.share === undefined ? undefined : Math.round(s.share * 20) / 20;
    const now = JSON.stringify([s.reached, share, s.asks, s.news, [...s.counts]]);
    if (now === was) return;
    was = now;
    const { action } = browser;
    const quiet = () => {};
    if (share === undefined) void action.setIcon({ path: s.reached ? FULL : GREY }).catch(quiet);
    else
      void drawn(share)
        .then((imageData) => action.setIcon({ imageData }))
        .catch(quiet);
    const over = s.asks ? "!" : s.news ? "✓" : "";
    const color = s.asks ? "#b45309" : s.news ? "#15803d" : "#2a3fb8";
    void action.setBadgeBackgroundColor({ color }).catch(quiet);
    void action.setBadgeTextColor?.({ color: "#ffffff" }).catch(quiet);
    void action.setBadgeText({ text: over }).catch(quiet);
    for (const [tabId, n] of s.counts)
      void action.setBadgeText({ tabId, text: over || (n > 0 ? String(n) : "") }).catch(quiet);
    const says = share !== undefined ? "barGetting" : s.news ? "barGot" : "name";
    void action.setTitle({ title: browser.i18n.getMessage(says) }).catch(quiet);
  };
};
