// The README's picture of the themes, docs/readme/themes.webp, and in each
// other language named docs/readme/<language>/themes.webp: Downloads in
// Aurora, dark and light, and below it in six more themes, each window cut
// into its dark and its light half, some of them in glass.  Arroxy's own theme
// is left out, as every other picture is in it.  One picture for both of
// GitHub's themes, since its ground is clear.
//
//   node packages/renderer/dev/readme-themes.ts [--lang <language>,...|all]
//
// Aurora's sky and glass are a graphics card's work, which the window refuses
// to have a program do, so it is run on a computer whose headless Chromium
// has one, such as a Mac.

import { parseArgs } from "node:util";
import type { Browser } from "playwright";
import { pageColours } from "@arroxy/client/themes";
import { shippedLanguages } from "@arroxy/client/language";
import { buildRenderer } from "@arroxy/dev/app";
import { launch } from "../test/screens/window.ts";
import { pictureUrl } from "./readme-pages.ts";
import {
  editDevices,
  languagesNamed,
  pointAway,
  savePicture,
  type Scheme,
  schemes,
  take,
  type Up,
  withWindow,
} from "./shots.ts";

const { values } = parseArgs({ options: { lang: { type: "string", default: "en" } } });
const languages = languagesNamed(
  values.lang === "all" ? shippedLanguages : values.lang.split(",").filter((l) => l !== ""),
);

/** The themes below Aurora, in their order, and whether each is in glass. */
const cut = [
  { theme: "ocean", glass: true },
  { theme: "rose", glass: true },
  { theme: "forest", glass: false },
  { theme: "lavender", glass: true },
  { theme: "sand", glass: false },
  { theme: "graphite", glass: false },
] as const;
type Look = { readonly theme: "aurora" | (typeof cut)[number]["theme"]; readonly glass: boolean };

/** The windows' size, with every running download in sight. */
const size = { width: 900, height: 600 };
/** The picture's width, as wide as GitHub shows a README, at twice its pixels. */
const WIDTH = 830;

// The window in `look`, in each language, as the PNG `take` answers.
const wearing = (b: Browser, up: Up, look: Look, scheme: Scheme) =>
  take(
    b,
    up,
    scheme,
    {
      sidebar: true,
      to: async (p) => {
        // The theme's colour, which the window sets last, and its glass, which may come later.
        const { background } = pageColours(look.theme, scheme);
        await p
          .locator(`meta[name="theme-color"][content="${background}"]`)
          .waitFor({ state: "attached" });
        await p.locator(`html${look.glass ? "[data-glass]" : ":not([data-glass])"}`).waitFor();
        await pointAway(p);
        // Aurora's sky is blurred behind the panes a frame after there is
        // glass, or after other words have moved them.
        return () =>
          p.evaluate(
            () =>
              new Promise<void>((r) =>
                requestAnimationFrame(() => requestAnimationFrame(() => r())),
              ),
          );
      },
    },
    { size, shadow: false, languages },
  );

/** A look in one language, dark and light, as addresses a page can show it from. */
type Pair = Readonly<Record<Scheme, string>>;
const whole = (src: string) => `<div class="two"><img src="${src}"></div>`;
const halves = ({ dark, light }: Pair) =>
  `<div><img class="dark" src="${dark}"><img class="light" src="${light}"></div>`;
const page = (aurora: Pair, others: ReadonlyArray<Pair>) => `<style>
  body { margin: 0; width: ${WIDTH}px; }
  main { display: grid; gap: 12px; grid-template-columns: repeat(6, 1fr); }
  div { position: relative; grid-column: span 2; }
  div.two { grid-column: span 3; }
  img { display: block; width: 100%; }
  .dark { clip-path: polygon(0 0, 60% 0, 40% 100%, 0 100%); }
  .light { position: absolute; inset: 0; clip-path: polygon(60.6% 0, 100% 0, 100% 100%, 40.6% 100%); }
  /* An edge, which a light window lacks on a light page. */
  div::after { content: ""; position: absolute; inset: 0; border-radius: calc(1600% / ${size.width}) / calc(1600% / ${size.height}); box-shadow: inset 0 0 0 1px rgb(128 128 128 / 45%); }
</style><main>${whole(aurora.dark)}${whole(aurora.light)}${others.map(halves).join("")}</main>`;

await buildRenderer();
// A headless Chromium draws on the processor unless told, and the window then has no glass.
const browser = await launch([
  "--enable-gpu",
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
]);
try {
  // Each theme on a daemon of its own: the demo's stopped downloads go on after some minutes.
  const pairs = async (look: Look): Promise<ReadonlyMap<string, Pair>> => {
    const of = {} as Record<Scheme, ReadonlyMap<string, Buffer>>;
    await withWindow(browser, "readme", async (up) => {
      await editDevices(up.data, {
        lightTheme: look.theme,
        darkTheme: look.theme,
        glass: look.glass ? "maximum" : "off",
      });
      for (const scheme of schemes) of[scheme] = await wearing(browser, up, look, scheme);
    });
    const url = (scheme: Scheme, l: string) => pictureUrl("png", of[scheme].get(l)!);
    return new Map(languages.map((l) => [l, { dark: url("dark", l), light: url("light", l) }]));
  };
  const aurora = await pairs({ theme: "aurora", glass: true });
  const others: Array<ReadonlyMap<string, Pair>> = [];
  for (const look of cut) others.push(await pairs(look));
  const p = await browser.newPage({ deviceScaleFactor: 2 });
  for (const language of languages) {
    await p.setContent(
      page(
        aurora.get(language)!,
        others.map((o) => o.get(language)!),
      ),
    );
    await p.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
    const png = await p.locator("main").screenshot({ omitBackground: true });
    await savePicture(browser, "themes", language, png, 0.8);
  }
} finally {
  await browser.close();
}
