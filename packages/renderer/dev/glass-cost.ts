// What glass and Aurora's sky cost this computer, to settle the sky's limits
// (src/view/sky/pace.ts) and to measure again after a change to its shaders.
//
//   node packages/renderer/dev/glass-cost.ts paces                the pace the sky takes, and when it gives up
//   node packages/renderer/dev/glass-cost.ts window dark|light    the window idle and scrolling, flat and in glass
//
// `paces` draws each sky at three window sizes with its share of the card cut
// to a tenth and so on, as if the card were that much slower: it proves the
// steps down, not what a slow card does.  `window` opens the built window on
// a queue of 150 downloads, headless, and reads what every process of its
// browser used: processor time by Chromium's count, graphics time by macOS's,
// so that column is macOS's alone.  A card runs slower while it has little to
// do, so its share says how one look compares with another, not how much a
// card could do.  Each case runs twice, in opposite order, so what else the
// computer does falls on all alike, and is printed with the computer's load
// average, since a busy one's numbers say little.  Run it through scripts/heavy.ts, with
// nothing else running; the two never at once, since they share the card.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { createServer, preview } from "vite";
import { buildRenderer } from "@arroxy/dev/app";
import { endScenario, openScenario } from "@arroxy/dev/journey";
import { withoutBanners } from "../../../scripts/mac-banners.ts";
import { standInScript } from "../test/screens/shell.ts";
import { corePath } from "./core.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const sizes = [
  { name: "1100x760 at 2x", width: 1100, height: 760, density: 2 },
  { name: "1920x1080", width: 1920, height: 1080, density: 1 },
  { name: "3840x2160", width: 3840, height: 2160, density: 1 },
] as const;
type Size = (typeof sizes)[number];
const modes = ["dark", "light"] as const;
const SECONDS = 2;

// The computer's own browser, on its graphics card: a headless one draws on the processor unless told.
const browser = await chromium.launch({
  ...(process.platform === "win32" ? { channel: "msedge" } : { channel: "chrome" }),
  args: [
    "--enable-gpu",
    ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
    ...(await withoutBanners(chromium)),
  ],
});
const cdp = await browser.newBrowserCDPSession();
const processes = async () => (await cdp.send("SystemInfo.getProcessInfo")).processInfo;

/** Seconds of processor and graphics time the browser's processes have used so far; no graphics time off macOS. */
const used = async () => {
  const all = await processes();
  const cpu = all.reduce((n, p) => n + p.cpuTime, 0);
  if (process.platform !== "darwin") return { cpu, gpu: undefined };
  const pids = new Set(all.map((p) => p.id));
  const out = execFileSync("ioreg", ["-r", "-d", "1", "-w", "0", "-c", "AGXDeviceUserClient"], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  let ns = 0;
  for (const client of out.split("+-o ")) {
    if (!pids.has(Number(/"IOUserClientCreator" = "pid (\d+)/.exec(client)?.[1]))) continue;
    for (const m of client.matchAll(/"accumulatedGPUTime"=(\d+)/g)) ns += Number(m[1]);
  }
  return { cpu, gpu: ns / 1e9 };
};

const opened = (size: Size, mode: (typeof modes)[number]) =>
  browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.density,
    colorScheme: mode,
    locale: "en-US",
  });

const paces = async () => {
  const server = await createServer({ root, logLevel: "silent", server: { port: 0 } });
  await server.listen();
  const url = server.resolvedUrls!.local[0]!;
  for (const mode of modes)
    for (const size of sizes) {
      const context = await opened(size, mode);
      const page = await context.newPage();
      // The page's own document, so the sky's modules load as the window's do, with none of the window.
      await page.route(url, (r) =>
        r.fulfill({ contentType: "text/html", body: "<!doctype html><canvas></canvas>" }),
      );
      for (const slower of [1, 10, 40, 160]) {
        await page.goto(url);
        const said = await page.evaluate(
          async ([mode, slower]) => {
            const { drawSky } = await import("/src/view/sky/sky.ts" as string);
            const { FINEST: finest, LIMITS } = await import("/src/view/sky/pace.ts" as string);
            const limits = { share: LIMITS.share / slower, beat: LIMITS.beat / slower };
            const canvas = document.querySelector("canvas")!;
            canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%";
            const heard: Array<string> = [];
            // The finest pace is settled at once; any other after the second look, two seconds later.
            await new Promise<void>((done) => {
              setTimeout(done, 2_600);
              drawSky(
                canvas,
                mode,
                {
                  drawn: (p: { seconds: number; scale: number }) => {
                    heard.push(`a picture each ${p.seconds} s at ${p.scale.toFixed(2)}`);
                    if (p.seconds === finest) done();
                  },
                  gaveUp: (why: string, detail: string) => {
                    heard.push(`none: ${why}, ${detail}`);
                    done();
                  },
                },
                () => [],
                limits,
              );
            });
            return heard;
          },
          [mode, slower] as const,
        );
        console.log(`${mode} ${size.name}, a card ${slower}x slower: ${said.join("; then ")}`);
      }
      await context.close();
    }
  await server.close();
};

interface Look {
  readonly name: string;
  readonly theme: string;
  readonly glass: "Off" | "Maximum";
}
const looks: ReadonlyArray<Look> = [
  { name: "Arroxy, flat", theme: "Arroxy", glass: "Off" },
  { name: "Ocean, still glass", theme: "Ocean", glass: "Maximum" },
  { name: "Aurora", theme: "Aurora", glass: "Maximum" },
];

const windowCosts = async (mode: (typeof modes)[number]) => {
  await buildRenderer();
  const folder = fs.mkdtempSync(path.join(root, "..", "..", ".dev", "glass-cost-"));
  const up = await openScenario("queue-at-scale", folder);
  try {
    const server = await preview({
      configFile: false,
      root,
      logLevel: "silent",
      build: { outDir: path.join(root, "dist") },
      preview: { port: 0, host: "127.0.0.1" },
      plugins: [corePath(up.data)],
    });
    const got = new Map<string, Array<string>>();
    const wear = async (page: Page, look: Look) => {
      const nav = page.getByRole("navigation", { name: "Arroxy" });
      await nav.getByRole("button", { name: "Settings" }).click();
      await page.getByRole("button", { name: `${look.theme} in light and dark` }).click();
      const slider = page.getByRole("slider", { name: "Glass" });
      await slider.press(look.glass === "Off" ? "Home" : "End");
      await page
        .locator(look.glass === "Off" ? "html:not([data-glass])" : "html[data-glass]")
        .waitFor();
      await nav.getByRole("button", { name: /^Downloads/ }).click();
    };
    const measured = async (what: string, during: () => Promise<unknown>) => {
      const [before, from] = [await used(), performance.now()];
      await during();
      const [after, seconds] = [await used(), (performance.now() - from) / 1000];
      const share = (a: number, b: number) => `${(((b - a) / seconds) * 100).toFixed(1)}%`;
      const graphics =
        before.gpu === undefined || after.gpu === undefined
          ? ""
          : `, graphics ${share(before.gpu, after.gpu)}`;
      const costs = `processor ${share(before.cpu, after.cpu)}${graphics} (load ${os.loadavg()[0]!.toFixed(1)})`;
      got.set(what, [...(got.get(what) ?? []), costs]);
    };
    const pass = async (order: ReadonlyArray<Look>, all: ReadonlyArray<Size>) => {
      for (const size of all) {
        const context = await opened(size, mode);
        await context.addInitScript({ content: standInScript() });
        const page = await context.newPage();
        await page.goto(server.resolvedUrls!.local[0]!);
        for (const look of order) {
          await wear(page, look);
          const list = page.getByRole("grid", { name: "Downloads" });
          // Every trouble opened, so there is a list to scroll.
          for (const closed = list.getByRole("button", { name: "Show these downloads" }); ;) {
            if ((await closed.count()) === 0) break;
            await closed.first().click();
          }
          await list.hover();
          const name = `${mode} ${size.name} ${look.name}`;
          // What opening them started is over before anything is measured.
          await page.waitForTimeout(800);
          await measured(`${name}, idle`, () => page.waitForTimeout(SECONDS * 1000));
          const top = () =>
            list.evaluate((el) => {
              let at = 0;
              for (let e: Element | null = el; e !== null; e = e.parentElement)
                at = Math.max(at, e.scrollTop);
              for (const e of el.querySelectorAll("*")) at = Math.max(at, e.scrollTop);
              return at;
            });
          const from = await top();
          await measured(`${name}, scrolling`, async () => {
            const until = performance.now() + SECONDS * 1000;
            for (let i = 0; performance.now() < until; i++) {
              await page.mouse.wheel(0, i % 60 < 40 ? 80 : -80);
              await page.waitForTimeout(16);
            }
          });
          if ((await top()) === from) throw new Error(`${name}: the list didn't scroll`);
        }
        await context.close();
      }
    };
    const both = [sizes[0], sizes[2]];
    await pass(looks, both);
    await pass(looks.toReversed(), both.toReversed());
    for (const [name, costs] of got) console.log(`${name}: ${costs.join(" and ")}`);
    await server.close();
  } finally {
    await endScenario(folder);
    fs.rmSync(folder, { recursive: true, force: true });
  }
};

const what = process.argv[2];
try {
  if (what === "paces") await paces();
  else if (what === "window" && (process.argv[3] === "dark" || process.argv[3] === "light"))
    await windowCosts(process.argv[3]);
  else throw new Error("Say what to measure: paces, window dark or window light");
} finally {
  await browser.close();
}
// Vite's server can outlive its close, which would hold the heavy slot.
process.exit(0);
