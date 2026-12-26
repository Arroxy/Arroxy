// The rules are hand-written, in the ad lists' own form.
import { ElectronBlocker } from "@ghostery/adblocker-electron";
import { expect, it } from "vitest";
import { adBoxes } from "../src/adBoxes.ts";

it("a page's ad boxes are hidden by the lists' general rules and its site's own, on every host of the site, but for those the lists except there", () => {
  const css = adBoxes(
    ElectronBlocker.parse(
      [
        "##.ad-banner",
        "###ad_top > div",
        '##a[href^="https://ads.test/go"]',
        "news.test##.sponsored",
        "news.test##+js(set, ads, false)",
        "shop.test#@#.ad-banner",
        "@@||player.test^$generichide",
      ].join("\n"),
    ),
  );
  const hides = (url: string) =>
    [".ad-banner", "#ad_top > div", "https://ads.test/go", ".sponsored"].filter((s) =>
      css(url).includes(s),
    );
  expect(hides("https://blog.test/a")).toEqual([
    ".ad-banner",
    "#ad_top > div",
    "https://ads.test/go",
  ]);
  expect(hides("https://m.news.test/")).toEqual([
    ".ad-banner",
    "#ad_top > div",
    "https://ads.test/go",
    ".sponsored",
  ]);
  expect(hides("https://shop.test/")).toEqual(["#ad_top > div", "https://ads.test/go"]);
  expect(css("https://player.test/")).toBe("");
  expect(css("about:blank")).toBe("");
});
