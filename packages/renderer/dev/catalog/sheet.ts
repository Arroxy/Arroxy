// The contact sheet: every dev scenario under its area
// (@arroxy/dev/scenarios, `areas`), each a snapshot of the real window on
// that scenario's own core, on the screen where the scenario's difference
// shows (`Scenario.shows`), Downloads when it names none.  A click
// on one opens the scenario in the checkout's desktop app (`pnpm dev app`),
// where every screen, the tray and the native dialogs are real.
//
// Snapshots are taken headless, two at a time, each scenario built in a
// folder of its own under `.dev/snapshots/`, so none touches a scenario open
// in an app, and kept there, never committed: the missing ones when the
// server starts, any one again on its Take again.  The page is plain HTML,
// a form per action, and reloads itself while snapshots are being taken.
//
// `pnpm dev sheet` serves it at /sheet on loopback; the dev app's "Show all
// scenarios…" starts it with `--attached` and shows the page in a window of
// its own (packages/shell/src/devMenu.ts), and the server ends with the app.

import { once } from "node:events";
import * as http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { preview } from "vite";
import { buildRenderer, closeWarning, type Running, scenarioCores } from "@arroxy/dev/app";
import type { Shows } from "@arroxy/dev/build";
import { endScenario, openScenario } from "@arroxy/dev/journey";
import { areas, scenarios } from "@arroxy/dev/scenarios";
import { launch } from "../../test/screens/window.ts";
import { corePath, ownPage } from "../core.ts";
import { openApp } from "./openApp.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** Where the snapshots are kept, one `<scenario>.png` each, and the scenarios built for them. */
export const snapshots = path.join(root, "..", "..", ".dev", "snapshots");

/** What the sheet does beyond serving its page. */
export interface SheetActions {
  /** Takes the snapshot of the scenario `name` into the file `png`. */
  readonly take: (name: string, png: string) => Promise<void>;
  /** Opens the scenario `name` in the desktop app; settles once it has, or with why it couldn't. */
  readonly open: (name: string) => Promise<Opened>;
  /** The scenarios that run now, for the cards to say what opening each would close. */
  readonly running?: () => ReadonlyArray<Running>;
}

/** How opening a scenario in the app went. */
export type Opened = { readonly ok: true } | { readonly ok: false; readonly why: string };

// How many snapshots are taken at once, each a daemon, a fixture site and a page.
const AT_ONCE = 2;

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/**
 * The sheet over the snapshots in `folder`: `handle` answers a request
 * under /sheet, and says whether it was one; `start` takes the missing
 * snapshots.
 */
export const sheet = (folder: string, a: SheetActions) => {
  const png = (name: string) => path.join(folder, `${name}.png`);
  const waiting: Array<string> = [];
  const taking = new Set<string>();
  // Why a snapshot couldn't be taken, kept until it is tried again.
  const failed = new Map<string, string>();
  // How each scenario's open stands, kept until it is tried again.
  const opening = new Map<string, "opening" | Opened>();
  const next = () => {
    while (taking.size < AT_ONCE && waiting.length > 0) {
      const name = waiting.shift()!;
      taking.add(name);
      failed.delete(name);
      a.take(name, png(name))
        .catch((e: unknown) => failed.set(name, e instanceof Error ? e.message : String(e)))
        .finally(() => {
          taking.delete(name);
          next();
        });
    }
  };
  const open = (name: string) => {
    if (opening.get(name) === "opening") return;
    opening.set(name, "opening");
    a.open(name).then(
      (r) => opening.set(name, r),
      (e: unknown) =>
        opening.set(name, { ok: false, why: e instanceof Error ? e.message : String(e) }),
    );
  };
  // What a card says beside its snapshot: where its snapshot and its open stand.
  const noteOf = (name: string): string => {
    const o = opening.get(name);
    if (o === "opening") return "Opening…";
    if (o !== undefined) return o.ok ? "Opened" : `Didn't open: ${o.why}`;
    if (taking.has(name)) return "Taking its snapshot…";
    if (waiting.includes(name)) return "Waiting for its snapshot";
    const why = failed.get(name);
    if (why !== undefined) return `Its snapshot couldn't be taken: ${why}`;
    return fs.existsSync(png(name)) ? "" : "No snapshot";
  };
  const mtime = (name: string) =>
    fs.existsSync(png(name)) ? fs.statSync(png(name)).mtimeMs : null;
  const left = () => waiting.length + taking.size;
  const state = () => {
    const running = a.running?.() ?? [];
    return {
      left: left(),
      cards: Object.fromEntries(
        Object.keys(scenarios).map((n) => [
          n,
          { snapshot: mtime(n), note: noteOf(n), closes: closeWarning(running, n) ?? null },
        ]),
      ),
    };
  };
  const queue = (names: ReadonlyArray<string>) => {
    for (const n of names) if (!waiting.includes(n) && !taking.has(n)) waiting.push(n);
    next();
  };
  const shotOf = (name: string) => {
    const at = mtime(name);
    return at === null ? "" : `<img src="/sheet/${name}.png?${at}" alt="${name}">`;
  };
  const where = (name: string) => {
    const shows = scenarios[name]?.shows;
    return shows === undefined
      ? ""
      : ` <span class="where">Shows ${escape(describe(shows))}.</span>`;
  };
  const card = (name: string) => `<figure data-name="${name}">
<form method="post" action="/sheet/open/${name}"><button class="shot" title="Open ${name} in the app">${shotOf(name)}</button></form>
<figcaption><b>${name}</b> ${escape(scenarios[name]?.about ?? "")}${where(name)}
<form method="post" action="/sheet/take/${name}"><button class="again">Take again</button></form>
<div class="note" role="status">${escape(noteOf(name))}</div></figcaption>
</figure>`;
  // The page's own script: a form is sent without leaving the page, and the
  // sheet's state is asked for every two seconds to change what a card
  // shows, so nothing reloads and nothing moves under a click.
  const script = `
const change = (state) => {
  document.getElementById("left").textContent = state.left > 0 ? "Taking snapshots: " + state.left + " left." : "";
  for (const fig of document.querySelectorAll("figure")) {
    const card = state.cards[fig.dataset.name];
    if (!card) continue;
    const btn = fig.querySelector("button.shot");
    if (String(card.snapshot) !== btn.dataset.snapshot) {
      btn.dataset.snapshot = String(card.snapshot);
      btn.replaceChildren();
      if (card.snapshot !== null) {
        const img = document.createElement("img");
        img.src = "/sheet/" + fig.dataset.name + ".png?" + card.snapshot;
        img.alt = fig.dataset.name;
        btn.append(img);
      }
    }
    const note = fig.querySelector(".note");
    if (note.textContent !== card.note) note.textContent = card.note;
  }
};
const poll = () => fetch("/sheet/state").then((r) => r.json()).then(change).catch(() => {});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target;
  const send = () => fetch(form.action, { method: "POST", headers: { "x-sheet": "fetch" } }).then(poll, poll);
  if (!form.action.includes("/sheet/open/")) return send();
  const name = form.closest("figure").dataset.name;
  fetch("/sheet/state").then((r) => r.json()).then((state) => {
    const closes = state.cards[name]?.closes;
    if (!closes || confirm(closes + " Open it?")) send();
  });
});
setInterval(poll, 2000);
poll();`;
  const page = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>All scenarios</title>
<style>
:root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
body { margin: 16px; }
h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 28px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
figure { margin: 0; }
.shot { display: block; width: 100%; aspect-ratio: 1100 / 760; padding: 0; border: 1px solid #8884; border-radius: 6px; overflow: hidden; background: #8881; cursor: pointer; }
.shot img { width: 100%; height: 100%; object-fit: cover; object-position: top left; }
figcaption { margin-top: 6px; color: #888; } figcaption b { color: CanvasText; }
form { display: inline; } .again { margin-left: 6px; font-size: 12px; }
.note { min-height: 1.3em; margin-top: 4px; color: CanvasText; }
.where { color: CanvasText; }
</style></head><body>
<h1>All scenarios</h1>
<p>Click one to open it in a window of its own. <span id="left">${left() > 0 ? `Taking snapshots: ${left()} left.` : ""}</span></p>
${areas.map(([area, names]) => `<h2>${escape(area)}</h2>\n<div class="grid">\n${names.map(card).join("\n")}\n</div>`).join("\n")}
<script>${script}</script>
</body></html>`;
  const back = (req: IncomingMessage, res: ServerResponse) => {
    // The page's own script asks without leaving the page; a browser
    // without script sends the form itself and goes back to the sheet.
    if (req.headers["x-sheet"] === "fetch") res.writeHead(204).end();
    else res.writeHead(303, { location: "/sheet" }).end();
  };
  const handle = (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = new URL(req.url ?? "/", "http://sheet");
    if (url.pathname !== "/sheet" && !url.pathname.startsWith("/sheet/")) return false;
    const [verb, name] = url.pathname.slice("/sheet/".length).split("/");
    if (req.method === "GET" && url.pathname === "/sheet") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
      return true;
    }
    if (req.method === "GET" && url.pathname === "/sheet/state") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(state()));
      return true;
    }
    const shot = /^([\w-]+)\.png$/.exec(verb ?? "")?.[1];
    if (req.method === "GET" && shot !== undefined && scenarios[shot] !== undefined) {
      const file = png(shot);
      if (!fs.existsSync(file)) res.writeHead(404).end();
      else res.writeHead(200, { "content-type": "image/png" }).end(fs.readFileSync(file));
      return true;
    }
    if (req.method === "POST" && name !== undefined && scenarios[name] !== undefined) {
      // Only this sheet's own page acts: another site's could open apps.
      if (!ownPage(req)) {
        res.writeHead(403).end();
        return true;
      }
      if (verb === "open") open(name);
      else if (verb === "take") queue([name]);
      else res.writeHead(404).end();
      if (!res.headersSent) back(req, res);
      return true;
    }
    res.writeHead(404).end();
    return true;
  };
  return {
    handle,
    start: () => queue(Object.keys(scenarios).filter((n) => !fs.existsSync(png(n)))),
  };
};

/** Where a card's snapshot is taken, in words. */
const describe = (shows: Shows): string =>
  "screen" in shows
    ? shows.noMatch !== undefined
      ? "Done, searched for what nothing matches"
      : shows.details !== undefined
        ? "Done, with a download's pane open"
        : shows.screen
    : "settings" in shows
      ? `Settings, ${shows.settings}`
      : "details" in shows
        ? shows.details === 1
          ? "the first download's pane"
          : `the pane of the download in row ${String(shows.details)}`
        : "the Feedback form";

/** Opens the pane of the download in `row` of the screen's list, 1 the top one. */
const openPane = async (page: Page, row: number): Promise<void> => {
  const target = page.locator("#main [role=row][data-key]").nth(row - 1);
  await target.focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("complementary", {
      name: /^(Download details|Choose from the |Download this video)/,
    })
    .waitFor();
};

/** Moves the window to the screen `shows` names; Downloads stays where it is. */
export const show = async (page: Page, shows: Shows | undefined): Promise<void> => {
  if (shows === undefined) return;
  const sidebar = page.getByRole("navigation", { name: "Arroxy" });
  if ("screen" in shows) {
    await sidebar.getByRole("button", { name: new RegExp(`^${shows.screen}`) }).click();
    await page.getByRole("grid", { name: shows.screen }).waitFor();
    if (shows.noMatch !== undefined) {
      await page.getByRole("textbox", { name: "Search Done by title or link" }).fill(shows.noMatch);
      await page.getByText("Nothing in Done matches.").waitFor();
    }
    if (shows.details !== undefined) await openPane(page, shows.details);
  } else if ("settings" in shows) {
    await sidebar.getByRole("button", { name: "Settings" }).click();
    await page
      .getByRole("listbox", { name: "Settings sections" })
      .getByRole("option", { name: shows.settings })
      .click();
  } else if ("details" in shows) {
    await openPane(page, shows.details);
  } else {
    await sidebar.getByRole("button", { name: "Feedback", exact: true }).click();
    await page.getByRole("textbox", { name: "Your message" }).waitFor();
  }
  // What a pane shows while its answer is on its way is a skeleton.
  await page.locator("[data-slot=skeleton]").first().waitFor({ state: "detached" });
};

/** The app's default window size, which the snapshots take. */
const viewport = { width: 1100, height: 760 } as const;

/**
 * Takes snapshots on a browser it starts on the first: builds the scenario
 * in a folder of its own, serves the checkout's built window beside its
 * daemon, and photographs the window once it shows its sidebar and its
 * requests have settled. A browser or a build that can't start fails the
 * take that asked, saying how to fix it, and is asked for again by the next
 * take, never kept as the failure it was. `launch` and `build` are the
 * checkout's; they are parameters for a test that needs one to fail.
 */
export const snapshotTaker = ({
  launch: start = launch,
  build = buildRenderer,
}: { readonly launch?: () => Promise<Browser>; readonly build?: () => Promise<void> } = {}) => {
  let browser: Promise<Browser> | undefined;
  let built: Promise<void> | undefined;
  const runs = path.join(snapshots, "runs");
  // Started together, awaited together: one that fails while the other
  // still runs is never left unobserved, which would end the process.
  const ready = () => {
    built ??= build().catch((e: unknown) => {
      built = undefined;
      throw e;
    });
    browser ??= start().then(
      (b) => b,
      (e: unknown) => {
        browser = undefined;
        throw new Error(
          `the browser didn't start (${(e instanceof Error ? e.message : String(e)).split("\n")[0]}); install Chrome, or run \`pnpm exec playwright install chromium\` in packages/renderer`,
        );
      },
    );
    return Promise.all([built, browser]).then(([, b]) => b);
  };
  return {
    take: async (name: string, png: string) => {
      const chrome = await ready();
      fs.mkdirSync(runs, { recursive: true });
      const folder = fs.mkdtempSync(path.join(runs, `${name}-`));
      try {
        const up = await openScenario(name, folder);
        const server = await preview({
          configFile: false,
          root,
          logLevel: "silent",
          build: { outDir: path.join(root, "dist") },
          preview: { port: 0, host: "127.0.0.1", strictPort: false },
          plugins: [corePath(up.data)],
        });
        const locale = scenarios[name]?.locale;
        const context = await chrome.newContext({
          viewport,
          reducedMotion: "reduce",
          ...(locale === undefined ? {} : { locale }),
        });
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(20_000);
          await page.goto(server.resolvedUrls!.local[0]!);
          await page
            .getByRole("button", { name: "Settings" })
            .or(page.getByRole("link", { name: "Settings" }))
            .first()
            .waitFor();
          await page.waitForLoadState("networkidle");
          await show(page, scenarios[name]?.shows);
          await page.screenshot({ path: png });
        } finally {
          await context.close();
          await server.close();
        }
      } finally {
        await endScenario(folder);
        fs.rmSync(folder, { recursive: true, force: true });
      }
    },
    close: async () => {
      await browser?.then(
        (b) => b.close(),
        () => {},
      );
    },
  };
};

const usage = `usage: pnpm dev sheet
Serves every dev scenario's window, on the screen its difference is on, by its area, at a loopback address it prints:
a click opens the scenario in this checkout's desktop app (pnpm dev app). Snapshots
are taken headless into .dev/snapshots/, the missing ones as it starts.
The dev app's Scenarios menu shows it in a window: Show all scenarios…`;

/**
 * Runs `pnpm dev sheet` with `args`; answers its exit code.  It prints
 * `Every scenario: <address>` once it listens, and serves until stopped,
 * or, with `--attached`, until its standard input ends, as it does when
 * the app that started it ends.
 */
export const sheetCommand = async (
  args: ReadonlyArray<string>,
  wrong: (why: string, help: string) => number,
): Promise<number> => {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage);
    return 0;
  }
  const attached = args.includes("--attached");
  const extra = args.filter((a) => a !== "--attached");
  if (extra.length > 0)
    return wrong(`pnpm dev sheet doesn't take: ${extra.join(" ")}`, "pnpm dev sheet --help");
  const taker = snapshotTaker();
  const s = sheet(snapshots, { take: taker.take, open: openApp, running: scenarioCores });
  const server = http.createServer((req, res) => {
    if (!s.handle(req, res)) res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  console.log(`Every scenario: http://127.0.0.1:${port}/sheet`);
  s.start();
  await new Promise<void>((done) => {
    process.once("SIGINT", () => done());
    process.once("SIGTERM", () => done());
    if (attached) {
      process.stdin.once("end", () => done());
      process.stdin.resume();
    }
  });
  server.close();
  // A snapshot still being taken fails as its browser closes, and stops its scenario.
  await taker.close();
  return 0;
};
