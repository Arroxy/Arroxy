// The README's picture of the themes, docs/readme/themes.webp: Downloads in
// Aurora, dark and light, and below it in six more themes, each window cut
// into its dark and its light half, some of them in glass.  Arroxy's own theme
// is left out, as every other picture is in it.  One picture for every
// language and for both of GitHub's themes: its ground is clear, and its words
// are too small to be read.
//
//   node packages/renderer/dev/readme-themes.ts
//
// Aurora's sky and glass are a graphics card's work, which the window refuses
// to have a program do, so it is run on a computer whose headless Chromium
// has one, such as a Mac.

import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright";
import { pageColours } from "@arroxy/client/themes";
import { buildRenderer } from "@arroxy/dev/app";
import { launch } from "../test/screens/window.ts";
import {
  editDevices,
  pointAway,
  type Scheme,
  schemes,
  take,
  type Up,
  webp,
  withWindow,
} from "./shots.ts";

const out = fileURLToPath(new URL("../../../docs/readme/themes.webp", import.meta.url));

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

// The window in `look`, as a PNG.
const wearing = async (b: Browser, up: Up, look: Look, scheme: Scheme) => {
  const taken = await take(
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
        // Aurora's sky is blurred behind the panes a frame after there is glass.
        await p.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        await pointAway(p);
      },
    },
    { size, shadow: false },
  );
  return `data:image/png;base64,${taken.get("en")!.toString("base64")}`;
};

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
  const pair = async (look: Look): Promise<Pair> => {
    const of: Partial<Record<Scheme, string>> = {};
    await withWindow(browser, "readme", async (up) => {
      await editDevices(up.data, {
        lightTheme: look.theme,
        darkTheme: look.theme,
        glass: look.glass ? "maximum" : "off",
      });
      for (const scheme of schemes) of[scheme] = await wearing(browser, up, look, scheme);
    });
    return of as Pair;
  };
  const aurora = await pair({ theme: "aurora", glass: true });
  const others: Array<Pair> = [];
  for (const look of cut) others.push(await pair(look));
  const p = await browser.newPage({ deviceScaleFactor: 2 });
  await p.setContent(page(aurora, others));
  await p.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const png = await p.locator("main").screenshot({ omitBackground: true });
  fs.writeFileSync(out, await webp(browser, png, 0.8));
  console.log(
    `${path.relative(process.cwd(), out)}  ${Math.round(fs.statSync(out).size / 1024)} kB`,
  );
} finally {
  await browser.close();
}
