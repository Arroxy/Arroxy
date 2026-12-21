// The window's fonts (DESIGN.md, Typography): Inter, bundled, draws Latin,
// Cyrillic, Greek and Vietnamese; Chinese, Japanese, Korean and Arabic take
// their own language's system fonts, so a Han character gets its language's
// shape.  Shown in a scenario's window, whose `<html lang>` the window sets
// from its language.
// Shows: no screen folder.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { journey } from "./journey.ts";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(async () => {
  await browser?.close();
});

/** The family list the window draws `text` in when its language is `lang`, and the Inter files that drew it. */
const drawn = async (page: Page, lang: string, text: string) =>
  page.evaluate(
    async ([l, t]) => {
      document.documentElement.lang = l!;
      const p = document.createElement("p");
      p.className = "font-sans";
      p.textContent = t!;
      document.body.append(p);
      await document.fonts.load('16px "Inter Variable"', t!);
      await document.fonts.ready;
      const loaded = [...document.fonts]
        .filter((f) => f.family.includes("Inter") && f.status === "loaded")
        .map((f) => f.unicodeRange);
      return { family: getComputedStyle(p).fontFamily, loaded };
    },
    [lang, text] as const,
  );

const page = async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.locator("#main").waitFor();
  return p;
};

test.each([
  ["en", "Download", "U+0-FF"],
  ["ru", "Загрузить", "U+400-45F"],
  ["uk", "Завантажити", "U+400-45F"],
  ["el", "Λήψη", "U+370-377"],
  ["vi", "Tải xuống", "U+102-103"],
])("%s is drawn in Inter, whose file for its script loads", async (lang, text, range) => {
  const { family, loaded } = await drawn(await page(), lang, text);
  expect(family.startsWith('"Inter Variable"')).toBe(true);
  expect(loaded.join(" ")).toContain(range);
});

const none = (family: string, fonts: ReadonlyArray<string>) =>
  fonts.filter((f) => family.includes(`"${f}"`));

test.each([
  ["ja", "ダウンロード", "Hiragino Sans", ["PingFang SC", "Microsoft YaHei", "Noto Sans SC"]],
  ["ko", "다운로드", "Apple SD Gothic Neo", ["Hiragino Sans", "PingFang SC", "Yu Gothic"]],
  ["zh-Hans", "下载", "PingFang SC", ["PingFang TC", "Hiragino Sans", "Yu Gothic"]],
  ["zh-Hant", "下載", "PingFang TC", ["PingFang SC", "Microsoft YaHei", "Hiragino Sans"]],
  ["ar", "تنزيل", "Geeza Pro", ["Hiragino Sans", "PingFang SC", "Apple SD Gothic Neo"]],
])(
  "%s takes its own language's system fonts after Inter, and none of the other CJK languages'",
  async (lang, text, own, others) => {
    const { family } = await drawn(await page(), lang, text);
    const list = family.split(", ").map((f) => f.replaceAll('"', ""));
    expect(list[0]).toBe("Inter Variable");
    expect(list.indexOf(own)).toBeGreaterThan(0);
    expect(list.indexOf(own)).toBeLessThan(list.indexOf("system-ui"));
    expect(none(family, others)).toEqual([]);
  },
);
