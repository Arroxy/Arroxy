// The contact sheet's page in a browser: opening a scenario that closes
// another asks first, and a refusal opens nothing.
// Shows: no screen folder.
import * as fs from "node:fs";
import * as http from "node:http";
import type * as net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { scenarios } from "@arroxy/dev/scenarios";
import { sheet } from "../../dev/catalog/sheet.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("opening a scenario past the nine that run asks first, naming the one it closes, and a refusal opens nothing", async () => {
  const [first, ...rest] = Object.keys(scenarios);
  const nine = rest.slice(0, 9).map((name, i) => ({ name, opened: 100 - i }));
  const opened: Array<string> = [];
  const folder = fs.mkdtempSync(path.join(tmpdir(), "arroxy-sheet-"));
  const s = sheet(folder, {
    take: () => new Promise(() => {}),
    open: (name) => {
      opened.push(name);
      return Promise.resolve({ ok: true });
    },
    running: () => nine,
  });
  const server = http.createServer((req, res) => {
    if (!s.handle(req, res)) res.writeHead(418).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const page = await browser.newPage();
  try {
    const at = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/sheet`;
    const asked: Array<string> = [];
    let answer = false;
    page.on("dialog", (d) => {
      asked.push(d.message());
      void (answer ? d.accept() : d.dismiss());
    });
    await page.goto(at);
    const card = (name: string) => page.locator(`figure[data-name="${name}"]`);
    const closed = `9 scenarios run at once. Opening ${first} closes ${nine.at(-1)!.name}, opened longest ago. Open it?`;

    await card(first!).locator("button.shot").click();
    await expect.poll(() => asked).toEqual([closed]);
    expect(opened).toEqual([]);

    answer = true;
    await card(first!).locator("button.shot").click();
    await expect.poll(() => opened).toEqual([first]);

    // One that runs, or none past the nine, closes nothing: no question.
    const running = nine[0]!.name;
    await card(running).locator("button.shot").click();
    await expect.poll(() => opened).toEqual([first, running]);
    expect(asked).toEqual([closed, closed]);
  } finally {
    await page.close();
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
