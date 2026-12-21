// The dev renderer's server, as the dev app and anything walking it in a
// language load the window: a language's catalogs, the window's own and
// the client's, load in the browser.
// Shows: no screen folder.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright";
import { createServer } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const renderer = fileURLToPath(new URL("../..", import.meta.url));
const client = fileURLToPath(new URL("../../../client/src/", import.meta.url));

test("the dev renderer loads a language's two catalogs, the window's own and the client's, in the browser", async () => {
  const server = await createServer({
    root: renderer,
    configFile: `${renderer}vite.config.ts`,
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  try {
    const page = await browser.newPage();
    const origin = server.resolvedUrls!.local[0]!;
    // Any page of the server's own, where the window's modules load from.
    await page.goto(`${origin}src/assets/app-icon.svg`);
    // As text, so the test's own transform leaves the page's import alone.
    const loaded = await page.evaluate(
      `import("/src/lib/i18n.ts").then(async (m) => { await m.showLanguage("ar"); return m.i18n.getResourceBundle("ar", "translation"); })`,
    );
    expect(loaded).toEqual({
      ...JSON.parse(readFileSync(`${renderer}src/locales/ar.json`, "utf8")),
      code: JSON.parse(readFileSync(`${client}locales/ar.json`, "utf8")),
    });
  } finally {
    await server.close();
  }
});
