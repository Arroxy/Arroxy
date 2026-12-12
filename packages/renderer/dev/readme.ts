// The README's screenshots and its share card, made from the window the app
// ships: the `readme` and `readme-asks` dev scenarios (@arroxy/dev/scenarios),
// each on its own daemon and fixture site, offline, its window opened
// headless: at the app's default size for the shots, at a smaller one for the
// card's.
//
// Each shot is in light and dark (docs/readme/<shot>-<theme>.webp, lossy
// WebP), which GitHub shows by the reader's theme through <picture>, dark
// where a viewer reads no theme.  A shot is of the window, except the
// download shortcut's (readme-hotkey.html), which lays a row of it beside
// the keys.  The card (readme-banner.html, 1200×630) is the README's banner,
// GitHub's social preview and the site's: the mark, the name and the slogan
// beside two dark windows, as JPEG at build/banners/en-<its hash>.jpg, listed
// in build/banners/manifest.json ({ <language>: { image, slogan, sha256 } }),
// which the site imports; the README's reference to it is updated here.
//
//   node packages/renderer/dev/readme.ts [<shot>...]
//
// It builds the renderer first, and replaces the files of every shot, or of
// the shots named (`shots` below, and `banner`).  Run it again after a
// change to what a shot shows, and commit the files.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Locator, Page } from "playwright";
import { preview } from "vite";
import { buildRenderer } from "@arroxy/dev/app";
import { endScenario, openScenario } from "@arroxy/dev/journey";
import { standInScript } from "../test/screens/shell.ts";
import { launch } from "../test/screens/window.ts";
import { show } from "./catalog/sheet.ts";
import { corePath } from "./core.ts";
import { artwork, palettes } from "@arroxy/dev/artwork";
import { readme, readmeAsked } from "@arroxy/dev/catalog";

const root = fileURLToPath(new URL("..", import.meta.url));
const checkout = path.join(root, "..", "..");
const out = path.join(checkout, "docs", "readme");
const banners = path.join(checkout, "build", "banners");
// The card's words, English until the README has other languages.
const SLOGAN = ["Paste a link,", "or just browse."] as const;
const schemes = ["light", "dark"] as const;
type Scheme = (typeof schemes)[number];
// The app's default window, at its own pixels: a few hundred kB for every
// shot in both themes, where twice its pixels, sharper on a high-density
// screen, came to three times that.
const windowSize = { width: 1100, height: 760 };
const SCALE = 1;
const QUALITY = 0.85;

const sidebar = (p: Page) => p.getByRole("navigation", { name: "Arroxy" });
const row = (p: Page, title: string) =>
  p.locator("[role=row][data-key]").filter({ hasText: title });

type Rect = { x: number; y: number; width: number; height: number };
// Right of the sidebar, which only the Downloads shot shows: the rest are of
// the part beside it, at full size.
const main = (p: Page): Promise<Rect> =>
  sidebar(p)
    .boundingBox()
    .then((s) => ({
      x: s!.width,
      y: 0,
      width: windowSize.width - s!.width,
      height: windowSize.height,
    }));

// Explore on the channel's page, invented (readme-channel.html) and drawn
// where the window asks the app's shell to lay the page, as the shell lays
// its page view; the window opened on the shell's stand-in (`take`'s `shell`).
const explore = async (p: Page) => {
  await sidebar(p).getByRole("button", { name: "Explore" }).first().click();
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill(PAGE);
  await address.press("Enter");
  const page = fs
    .readFileSync(path.join(import.meta.dirname, "readme-channel.html"), "utf8")
    .replace(/\{\{art:([\w-]+):(\w+)\}\}/g, (_, seed: string, sky: keyof typeof palettes) => {
      if (!(sky in palettes)) throw new Error(`readme-channel.html names no such sky: ${sky}`);
      return `data:image/png;base64,${Buffer.from(artwork(seed, palettes[sky])).toString("base64")}`;
    });
  // Where the window last asked the shell to lay the page, once that is
  // where its page's area is now, which settles a frame after a layout change.
  await p.waitForFunction(() => {
    const last = (globalThis as any).standIn.places.at(-1);
    if (last?._tag !== "show") return false;
    const at = last.bounds;
    for (let e = document.elementFromPoint(at.x + 2, at.y + 2); e; e = e.parentElement) {
      const r = e.getBoundingClientRect();
      if (r.x === at.x && r.y === at.y && r.width === at.width && r.height === at.height)
        return true;
    }
    return false;
  });
  await p.evaluate((html) => {
    const at = (globalThis as any).standIn.places.at(-1).bounds;
    const frame = document.createElement("iframe");
    frame.srcdoc = html;
    frame.style.cssText = `position: fixed; left: ${at.x}px; top: ${at.y}px; width: ${at.width}px; height: ${at.height}px; border: 0; z-index: 50`;
    document.body.append(frame);
  }, page);
  await p.frameLocator("iframe").getByText("Slow Sky Films").waitFor();
};

/** A shot: what moves the window from Downloads to it, answering the part
 * of the window it shows, all of it when none; the scenario it is of,
 * `readme` unless named; `alone` when it changes what the daemon holds, as
 * Look up does, so it runs on a daemon of its own for each theme, and no
 * other shot sees the change; `shell` for Explore. */
type Shot = {
  readonly to: (p: Page) => Promise<Rect | void>;
  readonly scenario?: "readme-asks";
  readonly alone?: true;
  readonly shell?: true;
};

// The app's narrowest window: the card's front window, so the pasted row's
// three buttons fit it, and the shortcut picture's row, so it fits beside
// the keys.
const narrow = { width: 640, height: 700 };

// The built window's stylesheet, as its server serves it: for a page of the
// README's own (the card, the shortcut) drawn in the app's colours and font.
const appCss = () =>
  `/assets/${fs.readdirSync(path.join(root, "dist", "assets")).find((f) => /^index-.*\.css$/.test(f))!}`;

// Profiles on `profile`, its group of choices whose heading starts `group` opened.
const editorGroup = async (p: Page, profile: string, group: string) => {
  await sidebar(p)
    .getByRole("button", { name: /^Profiles/ })
    .click();
  await p.getByRole("option", { name: new RegExp(`^${profile}`) }).click();
  await p
    .locator("main")
    .getByRole("button", { name: new RegExp(`^${group}\\b`) })
    .click();
  await scrolledTo(p, group);
};

// The pane of the download `title` asks about, opened on its Choose.
const choose = async (p: Page, title: string) => {
  await row(p, title).getByRole("button", { name: "Choose" }).click();
  await p
    .getByRole("button", { name: /^Download/ })
    .last()
    .waitFor();
};
// The pane scrolled to `to`, a section's heading by how it starts or any
// element, as a person scrolls to it: just below the pane's sticky header.
const scrolledTo = async (p: Page, to: string | Locator) => {
  const h =
    typeof to === "string" ? p.getByRole("heading", { name: new RegExp(`^${to}`) }).first() : to;
  await h.evaluate((e) => {
    let box = e.parentElement;
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
    if (!box) return;
    const over = [...box.querySelectorAll<HTMLElement>("*")]
      .filter((el) => {
        const style = getComputedStyle(el);
        return style.position === "sticky" && style.top !== "auto";
      })
      .map((el) => el.getBoundingClientRect().bottom);
    const top = Math.max(box.getBoundingClientRect().top, ...over);
    box.scrollBy(0, e.getBoundingClientRect().top - top);
  });
};

/** Each shot by its file's name. */
const shots: Record<string, Shot> = {
  downloads: { to: async () => {} },
  list: {
    to: async (p) => {
      await row(p, readme.list).getByRole("button", { name: "Choose" }).click();
      await p.getByText(readme.lessons.at(-1)!).last().waitFor();
      return main(p);
    },
  },
  // Done's rows, opened on their one site, so each row names its channel
  // and not the site, whose name is the fixture's; cut below the toolbar,
  // which names it too.
  done: {
    to: async (p) => {
      await show(p, { screen: "Done" });
      await p.getByRole("button", { name: "Browse by site" }).click();
      await p.getByRole("list", { name: "Sites" }).getByRole("button").first().click();
      const title = readme.done.at(-1)!.title;
      await row(p, title)
        .getByRole("button", { name: `More for ${title}` })
        .click();
      await p.getByRole("menuitem", { name: "Show in folder" }).hover();
      const list = (await p.getByRole("grid").boundingBox())!;
      const menu = (await p.getByRole("menu").boundingBox())!;
      const m = await main(p);
      return { ...m, y: list.y - 8, height: menu.y + menu.height + 16 - (list.y - 8) };
    },
  },
  // The add bar and the picker under it.
  profiles: {
    to: async (p) => {
      await p.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
      const picker = (await p.getByRole("dialog").boundingBox())!;
      return {
        ...(await main(p)),
        height: Math.min(windowSize.height, picker.y + picker.height + 16),
      };
    },
  },
  // Several links: a few links on one site, looked up.
  several: {
    alone: true,
    to: async (p) => {
      await p.getByRole("button", { name: "Several links", exact: true }).click();
      const pane = p.getByRole("complementary", { name: "Add several links" });
      const links = ["r-coast1", "r-coast2", "r-coast3", "r-coast4"].map(
        (id) => `https://${readme.host}/item/${id}`,
      );
      await pane
        .getByRole("textbox", { name: "Links, or any text with links in it" })
        .fill(links.join("\n"));
      await pane.getByRole("button", { name: /^Look up/ }).click();
      await p
        .getByRole("list", { name: "Pasted links" })
        .getByRole("listitem")
        .filter({ hasText: "Tide pools at noon" })
        .waitFor();
      // Off Look up, whose place Download takes, so no hint covers the pane.
      await p.mouse.move(0, 0);
      await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      return main(p);
    },
  },
  // The download shortcut: its keys beside a running row of Downloads, cut
  // from a narrow window, so the row fits beside them (readme-hotkey.html).
  hotkey: {
    to: async (p) => {
      await p.setViewportSize(narrow);
      const running = row(p, readme.running[0].title);
      await running.waitFor();
      await p.mouse.move(0, 0);
      const png = await running.screenshot();
      const html = fs
        .readFileSync(path.join(import.meta.dirname, "readme-hotkey.html"), "utf8")
        .replace("{{CSS}}", appCss())
        .replace("{{ROW}}", `data:image/png;base64,${png.toString("base64")}`);
      // Wide enough for the picture, which takes its own width.
      await p.setViewportSize({ width: 1400, height: windowSize.height });
      await p.setContent(html);
      await p.evaluate(() => document.fonts.ready);
      return (await p.locator(".frame").boundingBox())!;
    },
  },
  // A profile's picture choices: H.265 picked, and converting when the site
  // doesn't have it, which a codec other than Best shows, turned on.
  codec: {
    alone: true,
    to: async (p) => {
      await editorGroup(p, "1080p video", "Picture");
      await p
        .getByRole("group", { name: "Video codec" })
        .getByRole("button", { name: "H.265", exact: true })
        .click();
      await p
        .getByRole("group", { name: "Convert when the site doesn't have it" })
        .getByRole("button", { name: "On", exact: true })
        .click();
      await p.mouse.move(0, 0);
      return main(p);
    },
  },
  // Audio only's library type set to Music, and where its files go then.
  library: {
    alone: true,
    to: async (p) => {
      await editorGroup(p, "Audio only", "Library");
      await p.getByRole("combobox", { name: "Library type" }).click();
      await p.getByRole("option", { name: /^Music/ }).click();
      await p
        .locator("main")
        .getByRole("button", { name: /^Where files go\b/ })
        .click();
      await scrolledTo(p, "Where files go");
      return main(p);
    },
  },
  // The playlist's question, its list choices opened.
  filters: {
    to: async (p) => {
      await choose(p, readme.list);
      await p.getByRole("button", { name: /^Playlists and channels/ }).click();
      // Down to the filters a list's question mostly needs: length, date,
      // size and languages, below where the group starts.
      await scrolledTo(p, p.getByText("Length", { exact: true }).first());
      return main(p);
    },
  },
  // Sites, two of them given a profile of their own, and YouTube a sign-in
  // also used for a better file.
  sites: {
    alone: true,
    to: async (p) => {
      await sidebar(p).getByRole("button", { name: "Sites" }).click();
      for (const [site, profile] of [
        ["Instagram", "Images"],
        ["TikTok", "For sharing"],
      ] as const) {
        await p.getByRole("combobox", { name: new RegExp(`^Profile for ${site}`) }).click();
        await p.getByRole("option", { name: new RegExp(`^${profile}`) }).click();
      }
      await p.getByRole("combobox", { name: "When YouTube's downloads use your sign-in" }).click();
      await p.getByRole("option", { name: /better/i }).click();
      await p.mouse.move(0, 0);
      return main(p);
    },
  },
  // The tools Arroxy uses, below the version, which a dev build names as its own.
  tools: {
    to: async (p) => {
      await sidebar(p).getByRole("button", { name: "Settings" }).click();
      await p.getByRole("option", { name: "Updates and tools" }).click();
      const heading = (await p.getByRole("heading", { name: "Tools Arroxy uses" }).boundingBox())!;
      const x = heading.x - 24;
      const last = (await p.getByText(/tumblr\.com\/oauth\/apps/).boundingBox())!;
      return {
        x,
        y: heading.y - 24,
        width: windowSize.width - x,
        // To below the last row's last line.
        height: last.y + last.height + 32 - (heading.y - 24),
      };
    },
  },
  explore: {
    to: async (p) => {
      await explore(p);
      return main(p);
    },
    shell: true,
  },
  // A playlist's question with a profile for each video: one lesson kept in
  // 4K, two as sound only.
  perItem: {
    to: async (p) => {
      await choose(p, readme.list);
      await p.getByRole("button", { name: "A different profile for some" }).click();
      for (const [lesson, profile] of [
        [0, "4K video"],
        [2, "Audio only"],
        [3, "Audio only"],
      ] as const) {
        await p.getByRole("combobox", { name: `Profile for ${readme.lessons[lesson]}` }).click();
        await p.getByRole("option", { name: profile, exact: true }).click();
      }
      await p.mouse.move(0, 0);
      return main(p);
    },
  },
  // A profile in Profiles, as its editor shows it.
  editor: {
    to: async (p) => {
      await sidebar(p)
        .getByRole("button", { name: /^Profiles/ })
        .click();
      await p.getByRole("button", { name: "New profile" }).waitFor();
      return main(p);
    },
  },
  quality: {
    to: async (p) => {
      await choose(p, readmeAsked.quality.title);
      return main(p);
    },
    scenario: "readme-asks",
  },
  sound: {
    to: async (p) => {
      await choose(p, readmeAsked.sound.title);
      await scrolledTo(p, "Sound");
      return main(p);
    },
    scenario: "readme-asks",
  },
  dolby: {
    to: async (p) => {
      await choose(p, readmeAsked.dolby.title);
      await scrolledTo(p, "Sound");
      return main(p);
    },
    scenario: "readme-asks",
  },
  part: {
    to: async (p) => {
      await choose(p, readmeAsked.part.title);
      await p.getByRole("button", { name: "Pick a part…" }).click();
      await scrolledTo(p, "Part to download");
      return main(p);
    },
    scenario: "readme-asks",
  },
};

// The window on `scheme`, moved to a shot by `to`, as PNG.
const take = async (
  b: Browser,
  url: string,
  scheme: Scheme,
  to: (p: Page) => Promise<Rect | void>,
  { scale = SCALE, edge = true, size = windowSize, shell = false } = {},
) => {
  const context = await b.newContext({
    viewport: size,
    deviceScaleFactor: scale,
    colorScheme: scheme,
    reducedMotion: "reduce",
    locale: "en-US",
  });
  // The desktop app's shell, stood in for as the screen tests do, for Explore.
  if (shell) {
    await context.addInitScript({ content: standInScript() });
    // Explore's one-time tip seen (its `spareKey`), so it covers none of the page.
    await context.addInitScript(() => localStorage.setItem("arroxy.explore.spareSeen", "1"));
  }
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(url);
    await sidebar(page).waitFor();
    await page.waitForLoadState("networkidle");
    const clip = (await to(page)) ?? { x: 0, y: 0, ...size };
    // What a pane shows while its answer is on its way is a skeleton.
    await page.locator("[data-slot=skeleton]").first().waitFor({ state: "detached" });
    // The shot's edge, which the light page's white would lose on a white README.
    if (edge)
      await page.evaluate((r) => {
        const edge = document.createElement("div");
        edge.style.cssText = `position: fixed; left: ${r.x}px; top: ${r.y}px; width: ${r.width}px; height: ${r.height}px;
        box-sizing: border-box; border: 1px solid var(--border); pointer-events: none; z-index: 2147483647`;
        document.body.append(edge);
      }, clip);
    return await page.screenshot({ clip });
  } finally {
    await context.close();
  }
};

// The page the card's Explore is on, and the link its Downloads was pasted:
// a video in that channel's playlist.
const PAGE = `https://${readme.host}/videos`;
const PASTED = `https://${readme.host}/item/r-coast1?list=r-coast`;

// The card, as JPEG: the slogan's two ways in, as two whole dark windows of
// the app, small and with the sidebar hidden, so the card's windows show
// mostly what each is about: Downloads just after a paste of a video in a
// playlist, looked up, its row offering the video and the playlist; and
// Explore on a channel's page, invented (readme-channel.html) and drawn where
// the app's shell lays the page.  Everything is drawn at twice its pixels and the card made from that at its
// own size, so small text stays sharp.
const cardOf = async (b: Browser, url: string) => {
  const dark = (
    to: (p: Page) => Promise<Rect | void>,
    { shell = false, size = { width: 800, height: 600 } } = {},
  ) => take(b, url, "dark", to, { scale: 2, edge: false, size, shell });
  const png = (data: Buffer) => `data:image/png;base64,${data.toString("base64")}`;
  // Under 768 pixels wide the window keeps its sidebar hidden by itself.
  const hideSidebar = async (p: Page) => {
    const hide = p.getByRole("button", { name: "Hide the sidebar" });
    if (await hide.isVisible()) await hide.click();
  };
  const paste = await dark(
    async (p) => {
      await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await p.evaluate((l) => navigator.clipboard.writeText(l), PASTED);
      await p.getByRole("button", { name: "Paste", exact: true }).click();
      await p.getByRole("button", { name: /^Download all 4\b/ }).waitFor();
      // Off Paste, whose hint would cover the window.
      await p.mouse.move(narrow.width - 1, narrow.height - 1);
    },
    { size: narrow },
  );
  const browse = await dark(
    async (p) => {
      await hideSidebar(p);
      await explore(p);
    },
    { shell: true },
  );
  const mascot = fs.readFileSync(path.join(root, "src", "assets", "mascot", "main.png"));
  const html = fs
    .readFileSync(path.join(import.meta.dirname, "readme-banner.html"), "utf8")
    .replace("{{CSS}}", appCss())
    .replace("{{MASCOT}}", png(mascot))
    .replace("{{HEAD}}", `${SLOGAN[0]}<br><em>${SLOGAN[1]}</em>`)
    .replace("{{BROWSE}}", png(browse))
    .replace("{{PASTE}}", png(paste));
  const context = await b.newContext({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 2,
  });
  try {
    const page = await context.newPage();
    // On the window's server, so the card reaches its stylesheet and font.
    await page.goto(new URL("/404", url).href);
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    const big = await page.locator(".frame").screenshot();
    // At its own size, drawn down from twice it.
    const data = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 630;
      const g = canvas.getContext("2d")!;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, 1200, 630);
      return canvas.toDataURL("image/jpeg", 0.88);
    }, png(big));
    return Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
  } finally {
    await context.close();
  }
};

// Writes the card under its hash, drops the one it replaces, lists it in the
// manifest and points the README at it.
const saveCard = (jpg: Buffer) => {
  const sha256 = createHash("sha256").update(jpg).digest("hex");
  const image = `build/banners/en-${sha256.slice(0, 10)}.jpg`;
  const readmeFile = path.join(checkout, "README.md");
  const text = fs.readFileSync(readmeFile, "utf8");
  if (!/build\/banners\/en-[a-f0-9]{10}\.jpg/.test(text))
    throw new Error("README.md shows no card (build/banners/en-<hash>.jpg) to update");
  fs.mkdirSync(banners, { recursive: true });
  for (const f of fs.readdirSync(banners))
    if (/^en-.*\.jpg$/.test(f)) fs.rmSync(path.join(banners, f));
  fs.writeFileSync(path.join(checkout, image), jpg);
  const manifest = { en: { image, slogan: SLOGAN.join("<br>"), sha256 } };
  fs.writeFileSync(path.join(banners, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(readmeFile, text.replace(/build\/banners\/en-[a-f0-9]{10}\.jpg/g, image));
  console.log(`${image}  ${Math.round(jpg.length / 1024)} kB`);
};

// `png` as lossy WebP, which the browser encodes.
const webp = async (b: Browser, png: Buffer) => {
  const page = await b.newPage();
  try {
    const data = await page.evaluate(
      async ([src, q]) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext("2d")!.drawImage(img, 0, 0);
        return canvas.toDataURL("image/webp", q);
      },
      [`data:image/png;base64,${png.toString("base64")}`, QUALITY] as const,
    );
    if (!data.startsWith("data:image/webp;base64,")) throw new Error("the browser made no WebP");
    return Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
  } finally {
    await page.close();
  }
};

const only = process.argv.slice(2);
const unknown = only.filter((n) => !(n in shots) && n !== "banner");
if (unknown.length > 0)
  throw new Error(
    `No such shot: ${unknown.join(", ")}; the shots are ${[...Object.keys(shots), "banner"].join(", ")}`,
  );
await buildRenderer();
const browser = await launch();
const save = async (name: string, png: Buffer) => {
  const file = path.join(out, `${name}.webp`);
  fs.writeFileSync(file, await webp(browser, png));
  console.log(
    `${path.relative(process.cwd(), file)}  ${Math.round(fs.statSync(file).size / 1024)} kB`,
  );
};
const wanted = (n: string) => only.length === 0 || only.includes(n);
fs.mkdirSync(out, { recursive: true });
// Each scenario built once, on a folder of its own, for the shots of it that
// leave it as it was, in every theme, and once more for each theme of each
// shot that doesn't.
const chosen = Object.entries(shots).filter(([n]) => wanted(n));
const runs = [
  ...(["readme", "readme-asks"] as const).map((scenario) => ({
    scenario,
    themes: schemes,
    its: chosen.filter(([, s]) => (s.scenario ?? "readme") === scenario && !s.alone),
    card: scenario === "readme" && wanted("banner"),
  })),
  ...chosen
    .filter(([, s]) => s.alone)
    .flatMap(([n, s]) =>
      schemes.map((scheme) => ({
        scenario: s.scenario ?? "readme",
        themes: [scheme],
        its: [[n, s] as const],
        card: false,
      })),
    ),
];
try {
  for (const { scenario, themes, its, card } of runs) {
    if (its.length === 0 && !card) continue;
    const folder = fs.mkdtempSync(path.join(root, "..", "..", ".dev", "readme-"));
    try {
      const up = await openScenario(scenario, folder);
      const server = await preview({
        configFile: false,
        root,
        logLevel: "silent",
        build: { outDir: path.join(root, "dist") },
        preview: { port: 0, host: "127.0.0.1", strictPort: false },
        plugins: [corePath(up.data)],
      });
      try {
        const url = server.resolvedUrls!.local[0]!;
        for (const scheme of themes)
          for (const [name, s] of its)
            await save(
              `${name}-${scheme}`,
              await take(browser, url, scheme, s.to, s.shell === true ? { shell: true } : {}),
            );
        if (card) saveCard(await cardOf(browser, url));
      } finally {
        await server.close();
      }
    } finally {
      await endScenario(folder);
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
