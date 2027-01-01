// Pictures of the window the app ships, for people to see: the README's
// (readme.ts, readme-themes.ts) and arroxy.com's (website.ts).  Each is taken headless, of a
// dev scenario on its own daemon and fixture site, offline, in any of the
// app's languages: the shot is reached in English, whose words find it, and
// the window then changes language in place, as it does when a person picks
// one in Settings.  A picture shows the whole window in its system's frame
// (frame.ts), its sidebar collapsed unless the shot shows it, and where it is
// about one part of the window, that part lit and the rest dimmed, unless the
// caller wants nothing dimmed.

import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import type { Browser, ElementHandle, Locator, Page } from "playwright";
import { preview } from "vite";
import { readme } from "@arroxy/dev/catalog";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { endScenario, openScenario } from "@arroxy/dev/journey";
import { connect } from "@arroxy/client/node/connect";
import { shippedLanguages } from "@arroxy/client/language";
import { newestVersion, oneAtATime, picturesWereTaken } from "../../../scripts/readme-pictures.ts";
import { lay, overlaid } from "../test/screens/overlay.ts";
import { standInScript } from "../test/screens/shell.ts";
import { corePath } from "./core.ts";
import { openFinished } from "./finished.ts";
import { openLibrary } from "./ownLibrary.ts";
import { BUTTONS, framed, type Side } from "./frame.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const README = fileURLToPath(new URL("../../../docs/readme", import.meta.url));

export const schemes = ["light", "dark"] as const;
export type Scheme = (typeof schemes)[number];
export type Size = { readonly width: number; readonly height: number };
export type Rect = Size & { readonly x: number; readonly y: number };

export const sidebar = (p: Page) => p.getByRole("navigation", { name: "Arroxy" });
export const row = (p: Page, title: string) =>
  p.locator("[role=row][data-key]").filter({ hasText: title });

/** A locator's element, which stays the shot's once the window's words, and so its locators, change. */
export const held = async (l: Locator): Promise<ElementHandle<HTMLElement | SVGElement>> => {
  await l.waitFor();
  return (await l.elementHandle())!;
};

/** Hides the sidebar, which a window under 768 pixels wide does by itself. */
export const hideSidebar = async (p: Page) => {
  const hide = p.getByRole("button", { name: "Hide the sidebar" });
  if (await hide.isVisible()) await hide.click();
};

/** Moves the pointer off everything, so nothing is lit and no hint covers the shot. */
export const pointAway = async (p: Page) => {
  await p.mouse.move(0, 0);
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

/**
 * Scrolls the pane `e` is in, as a person would, until it is just below
 * the pane's sticky header, or the pane at its end; and keeps it there until the
 * pane's layout has stood still, since what answers late moves it.
 */
export const scrolledTo = (e: ElementHandle<HTMLElement | SVGElement>) =>
  e.evaluate(async (el) => {
    const scrolls = (x: Element) => /auto|scroll/.test(getComputedStyle(x).overflowY);
    let box = el.parentElement;
    while (box && !scrolls(box)) box = box.parentElement;
    if (!box) throw new Error("the shot's heading is in no pane that scrolls");
    // Where a header with `top: 0` sticks: inside the pane's own padding.
    const edge = box.getBoundingClientRect().top;
    const inside = edge + parseFloat(getComputedStyle(box).paddingTop);
    // The headers that stick over `el`: those of the parts it is in.
    const over = [...box.querySelectorAll<HTMLElement>("*")]
      .filter((x) => x !== el && !x.contains(el) && x.parentElement!.contains(el))
      .map((x) => ({ x, style: getComputedStyle(x) }))
      .filter(({ style }) => style.position === "sticky" && style.top !== "auto")
      .map(({ x, style }) => inside + parseFloat(style.top) + x.offsetHeight);
    const top = Math.max(edge, ...over) + 10;
    for (let still = 0; still < 10;) {
      const before = box.scrollTop;
      box.scrollBy({ top: el.getBoundingClientRect().top - top, behavior: "instant" });
      still = Math.abs(box.scrollTop - before) < 1 ? still + 1 : 0;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });

/** The part of the window all of `parts` cover together, as far as their pane shows them: what a picture lights. */
export const over =
  (...parts: ReadonlyArray<ElementHandle<HTMLElement | SVGElement>>) =>
  async (): Promise<Rect> => {
    const boxes = await Promise.all(
      parts.map((e) =>
        e.evaluate((el) => {
          const r = el.getBoundingClientRect();
          let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom];
          for (let x = el.parentElement; x; x = x.parentElement) {
            if (!/auto|scroll|hidden/.test(getComputedStyle(x).overflowY)) continue;
            const c = x.getBoundingClientRect();
            [left, top] = [Math.max(left, c.left), Math.max(top, c.top)];
            [right, bottom] = [Math.min(right, c.right), Math.min(bottom, c.bottom)];
          }
          return right > left && bottom > top ? [{ left, top, right, bottom }] : [];
        }),
      ),
    ).then((found) => found.flat());
    if (boxes.length === 0) throw new Error("what the picture lights is out of sight");
    const x = Math.min(...boxes.map((r) => r.left));
    const y = Math.min(...boxes.map((r) => r.top));
    return {
      x,
      y,
      width: Math.max(...boxes.map((r) => r.right)) - x,
      height: Math.max(...boxes.map((r) => r.bottom)) - y,
    };
  };

/** The section a heading is of. */
export const sectionOf = async (heading: ElementHandle<HTMLElement | SVGElement>) =>
  (
    await heading.evaluateHandle((e) => e.closest<HTMLElement>("section, [role=group]")!)
  ).asElement()!;

/** The heading that starts `starts`. */
export const headed = (p: Page, starts: string) =>
  held(p.getByRole("heading", { name: new RegExp(`^${starts}`) }).first());

/** A scenario's window, open: its address, and the data folder of its daemon. */
export type Up = { readonly url: string; readonly data: string };

// The states a shot may be of, in the order they are taken in.
const states = ["readme", "readme-asks", "finished-video", "own-library"] as const;
/**
 * What a shot's daemon holds: a dev scenario; `finished-video`, which runs the
 * real tools (finished.ts); or `own-library`, a Library with a person's own
 * folders, whose videos FFmpeg makes (ownLibrary.ts).
 */
export type State = (typeof states)[number];

/**
 * A shot: `to` moves the window to it from Downloads and answers what the
 * picture lights (`over`), nothing where the whole screen is its subject,
 * asked again in each language, so it finds nothing by the window's words;
 * the state it is of (`State`), `readme` unless named; `alone` when it changes what
 * the daemon holds, as Look up does, so it runs on a daemon of its own for
 * each theme, and no other shot sees the change; `sidebar` to show it open;
 * `size`, of the window, where it has its own.  `cut` for a picture that is no
 * window but only the part `to` answers, unframed.
 */
export type Shot = {
  readonly to: (p: Page, up: Up) => Promise<(() => Promise<Rect | void>) | void>;
  readonly scenario?: Exclude<State, "readme">;
  readonly alone?: true;
  readonly sidebar?: true;
  readonly cut?: true;
  readonly size?: Size;
};

/** The links to the built window's stylesheets, for a page of a picture's own drawn in the app's colours and font. */
export const appCss = () =>
  fs
    .readFileSync(path.join(root, "dist", "index.html"), "utf8")
    .match(/<link rel="stylesheet"[^>]*>/g)!
    .join("\n");

/** The languages named, which must be ones the app has; English alone when none. */
export const languagesNamed = (named: ReadonlyArray<string>): ReadonlyArray<string> => {
  const unknown = named.filter((l) => !shippedLanguages.includes(l));
  if (unknown.length > 0)
    throw new Error(
      `Arroxy has no words for ${unknown.join(", ")}; it has ${shippedLanguages.join(", ")}`,
    );
  // English first: the shot is reached in it.
  return named.length === 0 ? ["en"] : named.toSorted((a, b) => +(b === "en") - +(a === "en"));
};

/** Changes the preferences of every device of the daemon on `data`, as a pick in Settings does: its open windows follow. */
export const editDevices = (data: string, patch: object) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "device", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown }>;
        };
        yield* c.call("edit", { batch: found.records.map(({ ref }) => ({ ref, patch })) } as never);
      }),
    ),
  );

// Shows every window of the daemon on `data` in `language`, or in the system's when null.
const setLanguage = (data: string, language: string | null) => editDevices(data, { language });

// Puts what an installed Arroxy's window says where a dev core's says its
// own: the fixture site by its name or its host, where a person's site with
// no name of its own goes by its host, here `readme.host`; and the version.
// The scenario's home folder, a path of this computer's, is cut to `~`.
// Answers the words a picture mustn't show: any other of the fixture's names,
// and this computer's paths.
const asShown = (p: Page, data: string) =>
  p.evaluate(
    (said) => {
      const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const left: Array<string> = [];
      for (let n = all.nextNode(); n; n = all.nextNode()) {
        const e = n.parentElement!;
        if (e.closest("script, style") || !e.checkVisibility()) continue;
        for (const [dev, shown] of said)
          if (n.nodeValue!.includes(dev)) n.nodeValue = n.nodeValue!.replaceAll(dev, shown);
        if (/fixture|localhost|127\.0\.0|\/Users\/|\/home\/|\\Users\\|\.dev\b/i.test(n.nodeValue!))
          left.push(n.nodeValue!);
      }
      return left;
    },
    [
      ...readme.ownNames.map((n) => [n, readme.host] as const),
      [APP_VERSION, newestVersion()] as const,
      [path.join(path.dirname(data), "home"), "~"] as const,
    ],
  );

// Until nothing in the window is on its way: no skeleton, spinner or bare
// tile stands in for an answer or a thumbnail, and every picture is drawn.  A
// list's tile has an icon or its number and stays without one.
export const settled = async (p: Page) => {
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(
    () =>
      ![
        ...document.querySelectorAll(
          "[data-slot=skeleton], .animate-spin, [aria-hidden][style*=linear-gradient]:not(:has(img, svg, span))",
        ),
      ].some((e) => e.checkVisibility()) &&
      [...document.images].every((i) => i.complete && i.naturalWidth > 0),
  );
};

// Has the window say 9:41 for the time of what happened in the last hour, as
// all the demo's downloads have: a picture that nothing changed in is then the
// same file to the byte whenever it is taken, and git keeps no copy of it, but
// for some of the themes, whose edges a graphics card draws a shade otherwise
// now and then.  Runs in the page.
const sameClock = () => {
  const { prototype } = Intl.DateTimeFormat;
  const own = Object.getOwnPropertyDescriptor(prototype, "format")!.get!;
  Object.defineProperty(prototype, "format", {
    get(this: Intl.DateTimeFormat) {
      const format = own.call(this) as (d?: Date | number) => string;
      const { hour, timeStyle } = this.resolvedOptions() as Intl.ResolvedDateTimeFormatOptions & {
        readonly timeStyle?: string;
      };
      if (hour === undefined && timeStyle === undefined) return format;
      return (d: Date | number = Date.now()) => {
        const at = new Date(d);
        if (Math.abs(Date.now() - at.getTime()) < 3_600_000) at.setHours(9, 41, 0, 0);
        return format(at);
      };
    },
  });
};

/** The pixels of a picture for each of the window's, for screens of a high density. */
const SCALE = 2;

// Has macOS's buttons lie over the window's top row on `side`.
const layMac = (p: Page, side: Side) =>
  lay(p, {
    left: side === "left" ? BUTTONS.width : 0,
    right: side === "right" ? BUTTONS.width : 0,
    height: BUTTONS.height,
  });

/**
 * The window on `scheme`, moved to `shot`, in its frame, its `shadow` around
 * it, as a PNG in each of `languages`; what the shot doesn't light dimmed,
 * unless `dim` is false.
 */
export const take = async (
  b: Browser,
  up: Up,
  scheme: Scheme,
  shot: Shot,
  {
    languages = ["en"],
    size,
    shadow = true,
    dim = true,
  }: {
    readonly languages?: ReadonlyArray<string>;
    readonly size: Size;
    readonly shadow?: boolean;
    readonly dim?: boolean;
  },
): Promise<ReadonlyMap<string, Buffer>> => {
  const viewport = shot.size ?? size;
  const context = await b.newContext({
    viewport,
    deviceScaleFactor: SCALE,
    colorScheme: scheme,
    reducedMotion: "reduce",
    locale: "en-US",
  });
  // The desktop app's shell, stood in for as the screen tests do: a window
  // without it is a browser's, which has no Explore and opens no folder.
  await context.addInitScript({ content: standInScript() });
  // Explore's one-time tip seen (its `spareKey`), so it covers none of the page.
  await context.addInitScript(() => localStorage.setItem("arroxy.explore.spareSeen", "1"));
  await context.addInitScript(overlaid);
  // The window has a Mac's buttons, so its keys are a Mac's too, whatever this computer is.
  await context.addInitScript(() =>
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }),
  );
  await context.addInitScript(sameClock);
  const taken = new Map<string, Buffer>();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(up.url);
    await sidebar(page).waitFor();
    await page.waitForLoadState("networkidle");
    // Every scenario's queue holds downloads: until one shows, the window is starting.
    await page.locator("[role=row][data-key]").first().waitFor();
    if (!shot.cut) await layMac(page, "left");
    // Feedback joins an open sidebar once the core says where it goes.
    if (shot.sidebar)
      await sidebar(page).getByRole("button", { name: "Feedback", exact: true }).waitFor();
    else await hideSidebar(page);
    const lights = await shot.to(page, up);
    for (const language of languages) {
      if (language !== "en") {
        await setLanguage(up.data, language);
        await page.waitForFunction((l) => document.documentElement.lang === l, language);
      }
      // As on a Mac in the same language.
      const side = await page.evaluate(() =>
        document.documentElement.dir === "rtl" ? ("right" as const) : ("left" as const),
      );
      if (!shot.cut) await layMac(page, side);
      await settled(page);
      // First, as other words may take another room; then again, for what came since.
      await asShown(page, up.data);
      const lit = (await lights?.()) ?? undefined;
      if (shot.cut && !lit) throw new Error("the part the shot cuts is gone");
      const left = await asShown(page, up.data);
      if (left.length > 0) throw new Error(`the shot shows ${left.join(" | ")}`);
      taken.set(
        language,
        shot.cut
          ? await page.screenshot({ clip: lit!, omitBackground: true })
          : await framed(b, await page.screenshot(), scheme, {
              size: viewport,
              scale: SCALE,
              shadow,
              side,
              ...(lit && dim ? { lit } : {}),
            }),
      );
    }
    return taken;
  } finally {
    await context.close();
    // The next window opens in English again.
    if (languages.some((l) => l !== "en")) await setLanguage(up.data, null);
  }
};

// `png` as lossy WebP of `quality`, which the browser encodes.
const webp = async (b: Browser, png: Buffer, quality: number) => {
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
      [`data:image/png;base64,${png.toString("base64")}`, quality] as const,
    );
    if (!data.startsWith("data:image/webp;base64,")) throw new Error("the browser made no WebP");
    return Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
  } finally {
    await page.close();
  }
};

/** Saves a picture of the README's as docs/readme/<name>.webp, a translation's in its language's folder there. */
export const savePicture = async (
  b: Browser,
  name: string,
  language: string,
  png: Buffer,
  quality = 0.85,
) => {
  const file = path.join(README, language === "en" ? "" : language, `${name}.webp`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await webp(b, png, quality));
  oneAtATime(() => picturesWereTaken([file]));
  console.log(
    `${path.relative(process.cwd(), file)}  ${Math.round(fs.statSync(file).size / 1024)} kB`,
  );
};

// Answers Not now to the ask for feedback, which the `readme` scenario's
// finished downloads bring up over the queue once: no later window has it.
const answerAsk = async (b: Browser, url: string) => {
  const page = await b.newPage({ locale: "en-US" });
  try {
    await page.goto(url);
    const notNow = page.getByRole("button", { name: "Not now" });
    await notNow.click({ timeout: 20_000 });
    await notNow.waitFor({ state: "detached" });
  } finally {
    await page.close();
  }
};

/** `state`'s window, served from the built renderer on a folder of its own while `use` runs. */
export const withWindow = async (b: Browser, state: State, use: (up: Up) => Promise<void>) => {
  const dev = path.join(root, "..", "..", ".dev");
  fs.mkdirSync(dev, { recursive: true });
  const folder = fs.mkdtempSync(path.join(dev, "shots-"));
  let stop = () => endScenario(folder);
  try {
    const opened =
      state === "finished-video"
        ? await openFinished(folder)
        : state === "own-library"
          ? await openLibrary(folder)
          : await openScenario(state, folder);
    ({ stop } = opened);
    const { data } = opened;
    const server = await preview({
      configFile: false,
      root,
      logLevel: "silent",
      build: { outDir: path.join(root, "dist") },
      preview: { port: 0, host: "127.0.0.1", strictPort: false },
      plugins: [corePath(data)],
    });
    try {
      const url = server.resolvedUrls!.local[0]!;
      if (state === "readme") await answerAsk(b, url);
      await use({ url, data });
    } finally {
      await server.close();
    }
  } finally {
    await stop();
    fs.rmSync(folder, { recursive: true, force: true });
  }
};

/**
 * Takes `shots` in each of `themes` and `languages`, handing each to `save`:
 * each state built once for the shots of it that leave it as it was, and
 * once more for each theme of each shot that doesn't; `save` is told the
 * window it is of too.
 */
export const takeAll = async (
  b: Browser,
  shots: ReadonlyArray<readonly [string, Shot]>,
  {
    themes,
    save,
    ...look
  }: {
    readonly themes: ReadonlyArray<Scheme>;
    readonly languages: ReadonlyArray<string>;
    readonly size: Size;
    readonly shadow?: boolean;
    readonly dim?: boolean;
    readonly save: (
      name: string,
      scheme: Scheme,
      language: string,
      png: Buffer,
      up: Up,
    ) => Promise<void>;
  },
) => {
  const scenarioOf = (s: Shot): State => s.scenario ?? "readme";
  const together = states.map((scenario) => ({
    scenario,
    themes,
    its: shots.filter(([, s]) => scenarioOf(s) === scenario && !s.alone),
  }));
  const alone = shots
    .filter(([, s]) => s.alone)
    .flatMap(([n, s]) =>
      themes.map((scheme) => ({
        scenario: scenarioOf(s),
        themes: [scheme],
        its: [[n, s] as const],
      })),
    );
  for (const { scenario, themes: on, its } of [...together, ...alone]) {
    if (its.length === 0) continue;
    await withWindow(b, scenario, async (up) => {
      for (const scheme of on)
        for (const [name, shot] of its)
          for (const [language, png] of await take(b, up, scheme, shot, look))
            await save(name, scheme, language, png, up);
    });
  }
};
