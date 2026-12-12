// The contact sheet `pnpm dev sheet` serves (`dev/catalog/sheet.ts`), on
// stand-in actions: what it shows, how it takes snapshots, and who may open
// a scenario through it.
import * as fs from "node:fs";
import * as http from "node:http";
import type * as net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { expect, onTestFinished, test } from "vitest";
import { areas, scenarios } from "@arroxy/dev/scenarios";
import { sheet, type SheetActions, snapshotTaker } from "../dev/catalog/sheet.ts";

const names = Object.keys(scenarios);

// The sheet on a server of its own over a new folder, its actions `a`.
const serve = async (a: SheetActions, before: (folder: string) => void = () => undefined) => {
  const folder = fs.mkdtempSync(path.join(tmpdir(), "arroxy-sheet-"));
  before(folder);
  const s = sheet(folder, a);
  const server = http.createServer((req, res) => {
    if (!s.handle(req, res)) res.writeHead(418).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const host = `127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  const ask = (method: string, at: string, origin?: string, more: http.OutgoingHttpHeaders = {}) =>
    new Promise<{ status: number; body: string; location?: string }>((done, fail) => {
      const req = http.request(
        `http://${host}${at}`,
        { method, headers: origin === undefined ? more : { origin, ...more } },
        (res) => {
          let body = "";
          res.on("data", (b: Buffer) => (body += b.toString("utf8")));
          res.on("end", () =>
            done({
              status: res.statusCode ?? 0,
              body,
              ...(res.headers.location === undefined ? {} : { location: res.headers.location }),
            }),
          );
        },
      );
      req.on("error", fail);
      req.end();
    });
  return { s, folder, host, ask };
};

// The scenarios each area of the page shows, by its headings.
const shown = (page: string) =>
  page
    .split("<h2>")
    .slice(1)
    .map((part) => [
      part.slice(0, part.indexOf("</h2>")),
      [...part.matchAll(/<b>([\w-]+)<\/b>/g)].map((m) => m[1]),
    ]);

test("the sheet shows every scenario under its area, takes the missing snapshots two at a time as it starts, and shows each once taken", async () => {
  const asked: Array<string> = [];
  const finish = new Map<string, () => void>();
  const { s, ask } = await serve(
    {
      take: (name, png) => {
        asked.push(name);
        return new Promise<void>((done) => {
          finish.set(name, () => {
            fs.writeFileSync(png, "a snapshot");
            done();
          });
        });
      },
      open: () => Promise.resolve({ ok: true }),
    },
    (folder) => fs.writeFileSync(path.join(folder, "fresh.png"), "taken before"),
  );
  s.start();
  const missing = names.filter((n) => n !== "fresh");
  expect(asked).toEqual(missing.slice(0, 2));

  const page = (await ask("GET", "/sheet")).body;
  expect(shown(page)).toEqual(areas.map(([area, ns]) => [area, [...ns]]));
  expect(page).toContain(`Taking snapshots: ${missing.length} left.`);
  expect(page).toMatch(/<img src="\/sheet\/fresh\.png\?[\d.]+" alt="fresh">/);
  expect(page).toContain("Taking its snapshot…");

  const taken = new Promise((done) => setImmediate(done));
  finish.get(missing[0]!)!();
  await taken;
  expect(asked).toEqual(missing.slice(0, 3));
  const later = (await ask("GET", "/sheet")).body;
  expect(later).toMatch(new RegExp(`<img src="/sheet/${missing[0]}\\.png\\?`));
  expect(later).toContain(`Taking snapshots: ${missing.length - 1} left.`);
  expect((await ask("GET", `/sheet/${missing[0]}.png`)).body).toBe("a snapshot");
});

test("a click on a scenario opens it in the app; a post from another site's page, or for no scenario, opens nothing", async () => {
  const opened: Array<string> = [];
  const { ask, host } = await serve({
    take: () => Promise.resolve(),
    open: (name) => {
      opened.push(name);
      return Promise.resolve({ ok: true });
    },
  });
  expect(await ask("POST", "/sheet/open/item-question", `http://${host}`)).toEqual({
    status: 303,
    body: "",
    location: "/sheet",
  });
  expect((await ask("POST", "/sheet/open/item-question", "https://elsewhere.example")).status).toBe(
    403,
  );
  expect((await ask("POST", "/sheet/open/item-question")).status).toBe(403);
  expect((await ask("POST", "/sheet/open/nothing-like-it", `http://${host}`)).status).toBe(404);
  expect(opened).toEqual(["item-question"]);
});

// The sheet's state as its own page polls it.
type State = {
  readonly left: number;
  readonly cards: {
    readonly [name: string]: {
      readonly snapshot: number | null;
      readonly note: string;
      readonly closes: string | null;
    };
  };
};
const stateOf = async (ask: (m: string, at: string) => Promise<{ body: string }>) =>
  JSON.parse((await ask("GET", "/sheet/state")).body) as State;

test("a click on a card tells its card that the scenario is opening, then that it opened, or why it didn't, which stays until the next try; the page that sent it stays where it is", async () => {
  const outcomes = new Map<string, (r: { ok: true } | { ok: false; why: string }) => void>();
  const { ask, host } = await serve({
    take: () => Promise.resolve(),
    open: (name) => new Promise((done) => outcomes.set(name, done)),
  });
  const click = (name: string) =>
    ask("POST", `/sheet/open/${name}`, `http://${host}`, { "x-sheet": "fetch" });

  // The page's own script asks without leaving the page: nothing to go back to.
  expect((await click("busy-queue")).status).toBe(204);
  expect((await stateOf(ask)).cards["busy-queue"]!.note).toBe("Opening…");
  expect((await ask("GET", "/sheet")).body).toMatch(/<div class="note"[^>]*>Opening…<\/div>/);

  outcomes.get("busy-queue")!({ ok: true });
  await new Promise((done) => setImmediate(done));
  expect((await stateOf(ask)).cards["busy-queue"]!.note).toBe("Opened");

  // A scenario that didn't open says what the open said, on the card and in the page.
  await click("failed-download");
  outcomes.get("failed-download")!({
    ok: false,
    why: 'The scenario failed-download didn\'t reach its state: "no <room>"',
  });
  await new Promise((done) => setImmediate(done));
  const note = (await stateOf(ask)).cards["failed-download"]!.note;
  expect(note).toBe(
    "Didn't open: The scenario failed-download didn't reach its state: \"no <room>\"",
  );
  expect((await ask("GET", "/sheet")).body).toContain(
    "Didn&#39;t open: The scenario failed-download didn&#39;t reach its state: &quot;no &lt;room&gt;&quot;",
  );

  // Another try says it is opening again, and a click while it does opens nothing more.
  await click("failed-download");
  await click("failed-download");
  expect((await stateOf(ask)).cards["failed-download"]!.note).toBe("Opening…");
  expect([...outcomes.keys()]).toEqual(["busy-queue", "failed-download"]);
});

test("a snapshot that couldn't be taken again says why on its card while the old one still shows, and a post without the page's script still goes back to the sheet", async () => {
  const folder = (f: string) => fs.writeFileSync(path.join(f, "busy-queue.png"), "the old one");
  let fail = false;
  const { ask, host } = await serve(
    {
      take: () => (fail ? Promise.reject(new Error("the daemon didn't start")) : Promise.resolve()),
      open: () => Promise.resolve({ ok: true }),
    },
    folder,
  );
  fail = true;
  await ask("POST", "/sheet/take/busy-queue", `http://${host}`, { "x-sheet": "fetch" });
  await new Promise((done) => setImmediate(done));
  const card = (await stateOf(ask)).cards["busy-queue"]!;
  expect(card.note).toBe("Its snapshot couldn't be taken: the daemon didn't start");
  expect(card.snapshot).not.toBeNull();
  expect((await ask("GET", "/sheet/busy-queue.png")).body).toBe("the old one");

  // A browser without script sends the form itself, and is sent back to the sheet.
  expect((await ask("POST", "/sheet/take/busy-queue", `http://${host}`)).status).toBe(303);
});

test("the page doesn't reload itself: its own script asks for the sheet's state and changes the cards, so a click or a scroll is never lost to it", async () => {
  const { ask } = await serve({
    take: () => new Promise(() => {}),
    open: () => Promise.resolve({ ok: true }),
  });
  const page = (await ask("GET", "/sheet")).body;
  expect(page).not.toMatch(/http-equiv="refresh"/i);
  expect(page).toContain('fetch("/sheet/state")');
  expect(page).toMatch(/<script>[\s\S]*addEventListener\("submit"/);
});

test("a card says what opening its scenario closes, from the scenarios that run, and nothing when it closes none", async () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: names[i]!, opened: 100 - i }));
  const { ask } = await serve({
    take: () => new Promise(() => {}),
    open: () => Promise.resolve({ ok: true }),
    running: () => nine,
  });
  const { cards } = await stateOf(ask);
  const [oldest, other] = [names[8]!, names[0]!];
  expect(cards[names[9]!]!.closes).toBe(
    `9 scenarios run at once. Opening ${names[9]} closes ${oldest}, opened longest ago.`,
  );
  expect(cards[other]!.closes).toBeNull();
});

test("a card names the screen its snapshot is taken on when the scenario's difference isn't on Downloads, and says nothing when it is", async () => {
  const { ask } = await serve({
    take: () => new Promise(() => {}),
    open: () => Promise.resolve({ ok: true }),
  });
  const page = (await ask("GET", "/sheet")).body;
  const caption = (name: string) =>
    page.split(`<figure data-name="${name}">`)[1]!.split("</figure>")[0]!;
  expect(caption("update-offer")).toContain("Shows Settings, Updates and tools.");
  expect(caption("ended-post")).toContain("Shows Done.");
  expect(caption("done-no-match")).toContain("Shows Done, searched for what nothing matches.");
  expect(caption("done-files")).toContain("Shows Done, with a download&#39;s pane open.");
  expect(caption("item-question")).toContain("Shows the first download&#39;s pane.");
  expect(caption("feedback-intake")).toContain("Shows the Feedback form.");
  expect(caption("busy-queue")).not.toContain("Shows ");
});

test("a browser that can't start fails a take with how to fix it, without ending the process, and the next take starts it again", async () => {
  let launches = 0;
  const taker = snapshotTaker({
    launch: () => {
      launches++;
      return Promise.reject(new Error("Chromium distribution 'chrome' is not found"));
    },
    // The renderer's build is still running when the launch has already failed.
    build: () => new Promise<void>((done) => setImmediate(done)),
  });
  const png = path.join(tmpdir(), "sheet-never-taken.png");
  const fix = /install Chrome.*playwright install chromium/s;
  await expect(taker.take("fresh", png)).rejects.toThrow(fix);
  await expect(taker.take("fresh", png)).rejects.toThrow(fix);
  expect(launches).toBe(2);
});

test("a build that fails fails the take that asked, and the next take builds again", async () => {
  let builds = 0;
  const taker = snapshotTaker({
    launch: () => Promise.resolve({ close: () => Promise.resolve() } as never),
    build: () => {
      builds++;
      return Promise.reject(new Error("the build broke"));
    },
  });
  const png = path.join(tmpdir(), "sheet-never-taken.png");
  await expect(taker.take("fresh", png)).rejects.toThrow("the build broke");
  await expect(taker.take("fresh", png)).rejects.toThrow("the build broke");
  expect(builds).toBe(2);
  await taker.close();
});
