// What the window shows while it can't reach a ready core (ARCHITECTURE.md,
// Daemon, "Startup state"), on a real daemon: in the theme and size the user
// picked, which the core gives only once it answers, so the window keeps its
// own copy; and, in the app, its Restart, Force stop and Quit, which the app answers.
// Shows: startup.
import { mkdirSync } from "node:fs";
import * as net from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Browser } from "playwright";
import { themeColours } from "@arroxy/client/themes";
import { afterAll, beforeAll, onTestFinished, test } from "vitest";
import { startDaemon, stopDaemon } from "@arroxy/dev/daemon";
import { nothingRuns } from "@arroxy/dev/scenarios";
import { journey, routeCore, tabTo } from "./journey.ts";
import { answer, appAsked, restartedToUpdate } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("once its core is stopped, the window in a browser says Arroxy was stopped and how to start it again, offering no Restart, and opened again with no core it says Arroxy isn't running and how to start it, in the dark look and the theme for it picked by keys alone in Settings, and at the 125% size picked there", async () => {
  const { page, scenario, a11y } = await journey(browser, "item-question");
  await tabTo(page, page.getByRole("button", { name: "Settings", exact: true }), "Settings");
  await page.keyboard.press("Enter");
  // Each group of choices is one Tab stop; the arrow keys pick within it.
  const pick = (name: string) => page.getByRole("radio", { name, exact: true });
  await tabTo(page, pick("Like the system"), "Light or dark");
  await page.keyboard.press("ArrowRight");
  await expect(pick("Light")).toBeChecked();
  await page.keyboard.press("ArrowRight");
  await expect(pick("Dark")).toBeChecked();
  const html = page.locator("html");
  await expect(html).toHaveClass(/\bdark\b/);
  await tabTo(page, pick("Arroxy when dark"), "the themes for dark");
  await page.keyboard.press("ArrowDown");
  await expect(pick("Aurora when dark")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(pick("Graphite when dark")).toBeChecked();
  await expect(pick("Arroxy when light")).toBeChecked();
  await page.getByRole("combobox", { name: "Zoom" }).click();
  await page.getByRole("option", { name: "125%" }).click();
  // 125% of the browser's 16px.
  await expect(html).toHaveCSS("font-size", "20px");

  // A clean stop, as Quit or `arroxy daemon stop`: the core says so before it hangs up.
  await scenario.stop();
  await expect(page.getByRole("heading", { name: "Arroxy was stopped" })).toBeVisible();
  await expect(
    page.getByText("Start Arroxy again where it runs; downloads pick up where they left off."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Restart" })).toHaveCount(0);
  await a11y("the core was stopped, in dark");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Arroxy isn't running" })).toBeVisible();
  await expect(
    page.getByText("Open Arroxy on the computer it runs on. This page connects once it answers."),
  ).toBeVisible();
  await expect(page.getByText("Starting Arroxy…")).toHaveCount(0);
  await expect(html).toHaveClass(/\bdark\b/);
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    themeColours("graphite", "dark")["background"]!,
  );
  await expect(html).toHaveCSS("font-size", "20px");
  await a11y("no core running, in dark");
});

test("a core that can't start because a newer Arroxy wrote its database says so, what to do and its error code, which Copy details copies, saying so; in the app it offers nothing until the app asks about it, then the Try again and Quit the app's question offers", async () => {
  let why = "";
  const { page, a11y } = await journey(
    browser,
    {
      name: "database-newer",
      broken: true,
      // A database a newer Arroxy wrote: its schema is past any this core knows.
      open: async (folder) => {
        const data = path.join(folder, "data");
        mkdirSync(data, { recursive: true });
        const db = new DatabaseSync(path.join(data, "arroxy.db"));
        db.exec("PRAGMA user_version = 9999");
        db.close();
        const started = await startDaemon(data);
        if (started._tag !== "cant_work")
          throw new Error(`The core should have failed to start, but: ${JSON.stringify(started)}`);
        why = started.why;
        return {
          data,
          stop: async () => {
            const stopped = await stopDaemon(data);
            if (!nothingRuns(stopped))
              throw new Error(`The failed core's daemon didn't stop: ${JSON.stringify(stopped)}`);
          },
        };
      },
    },
    // In the app, where its Copy details once did nothing.
    { shell: true, permissions: ["clipboard-read", "clipboard-write"] },
  );
  await expect(page.getByRole("heading", { name: "Arroxy couldn't start" })).toBeVisible();
  await expect(page.getByText(why)).toBeVisible();
  await expect(page.getByText("Install the latest Arroxy to open it.")).toBeVisible();
  await expect(page.getByText("database_newer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Quit" })).toHaveCount(0);
  await answer(page, { question: { answers: ["restart", "quit"] } });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quit" })).toBeVisible();
  await a11y("a failed start");
  // No core answers to gather diagnostics: what the window knows of the failure.
  await page.getByRole("button", { name: "Copy details" }).click();
  await expect(page.getByText("Copied. Paste it where you ask for help.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("database_newer");
});

test("in the app, once its core dies, the window says Arroxy stopped unexpectedly and offers nothing until the app asks about it, then the Restart and Quit its question offers: Restart answers it, saying why when the app can't and that Arroxy starts again when it did, offering only Quit until the app asks again, and Quit answers it", async () => {
  let pid = 0;
  const { page, a11y } = await journey(
    browser,
    {
      name: "core-dies",
      open: async (folder) => {
        const data = path.join(folder, "data");
        mkdirSync(data, { recursive: true });
        const started = await startDaemon(data);
        if (started._tag !== "ready")
          throw new Error(`The core should have started, but: ${JSON.stringify(started)}`);
        pid = started.pid;
        return {
          data,
          stop: async () => {
            const stopped = await stopDaemon(data);
            if (!nothingRuns(stopped))
              throw new Error(`The dead core's daemon still runs: ${JSON.stringify(stopped)}`);
          },
        };
      },
    },
    { shell: true },
  );
  // Ready: the add box shows only once the window has its core.
  await expect(page.getByRole("textbox", { name: "Links to download" })).toBeVisible();
  // Dies without draining, saying nothing first.
  process.kill(pid, "SIGKILL");
  const lost = page.getByRole("heading", { name: "Arroxy stopped unexpectedly" });
  await expect(lost).toBeVisible();
  await expect(page.getByText("Restart it; downloads pick up where they left off.")).toBeVisible();
  const restart = page.getByRole("button", { name: "Restart", exact: true });
  const quit = page.getByRole("button", { name: "Quit", exact: true });
  await expect(restart).toHaveCount(0);
  await answer(page, { question: { answers: ["restart", "quit"] } });
  await expect(quit).toBeVisible();
  await a11y("the core stopped, in the app");
  await answer(page, { appRefused: "The app is quitting" });
  await restart.click();
  await expect(page.getByRole("alert")).toHaveText("Arroxy couldn't do that: The app is quitting");
  await a11y("a Restart the app refused");
  await answer(page, { appRefused: undefined });
  await restart.click();
  const again = page.getByRole("heading", { name: "Starting Arroxy again…" });
  await expect(again).toBeVisible();
  await expect(restart).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(quit).toBeVisible();
  // The new core died too: the app asks again, and that answer was about the last time.
  await answer(page, { question: { answers: ["restart", "quit"] } });
  await expect(lost).toBeVisible();
  await expect(again).toHaveCount(0);
  await expect(restart).toBeVisible();
  await quit.click();
  expect(await appAsked(page, 3)).toEqual(["restart", "restart", "quit"]);
});

test("in a browser, once its core dies, the window says Arroxy stopped unexpectedly and to start it again where it runs, which may be this computer, offering no Restart", async () => {
  let pid = 0;
  const { page } = await journey(browser, {
    name: "core-dies",
    open: async (folder) => {
      const data = path.join(folder, "data");
      mkdirSync(data, { recursive: true });
      const started = await startDaemon(data);
      if (started._tag !== "ready")
        throw new Error(`The core should have started, but: ${JSON.stringify(started)}`);
      pid = started.pid;
      return {
        data,
        stop: async () => {
          const stopped = await stopDaemon(data);
          if (!nothingRuns(stopped))
            throw new Error(`The dead core's daemon still runs: ${JSON.stringify(stopped)}`);
        },
      };
    },
  });
  await expect(page.getByRole("textbox", { name: "Links to download" })).toBeVisible();
  process.kill(pid, "SIGKILL");
  await expect(page.getByRole("heading", { name: "Arroxy stopped unexpectedly" })).toBeVisible();
  await expect(
    page.getByText("Start Arroxy again where it runs; downloads pick up where they left off."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Restart" })).toHaveCount(0);
});

test("in the app, while no core answers yet the window says Arroxy is starting, never that it isn't running, as the app starts its own", async () => {
  const { page } = await journey(
    browser,
    {
      name: "no-core",
      broken: true,
      // No daemon at all: the window starts, finding none.
      open: async (folder) => {
        const data = path.join(folder, "data");
        mkdirSync(data, { recursive: true });
        return { data, stop: async () => {} };
      },
    },
    { shell: true },
  );
  // A try that found no core: the app starts its own, so it is starting. The
  // window tries again only once it has said how the last try went.
  let tries = 0;
  await page.waitForEvent("websocket", (ws) => ws.url().endsWith("/core/socket") && ++tries === 2);
  await expect(page.getByRole("heading", { name: "Starting Arroxy…" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Arroxy isn't running" })).toHaveCount(0);
});

test("in the app, a core that takes the connection but never answers offers nothing until the app asks about it, then the Force stop and Quit its question offers: Force stop says why it couldn't end it, naming its process, as the app's question asked again after its own Force stop says, and once it did, says Arroxy starts again, offering only Quit", async () => {
  // A core that took the connection and never proves itself, as a hung
  // daemon does: the window reaches it in place of the dev server's path.
  const held: Array<net.Socket> = [];
  const silent = net.createServer((socket) => void held.push(socket));
  await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
  onTestFinished(async () => {
    for (const socket of held) socket.destroy();
    await new Promise<void>((done) => silent.close(() => done()));
  });
  const { port } = silent.address() as net.AddressInfo;
  const { page, a11y } = await journey(
    browser,
    {
      name: "no-core",
      broken: true,
      // No daemon at all: the window starts, finding none, until it reaches the silent one.
      open: async (folder) => {
        const data = path.join(folder, "data");
        mkdirSync(data, { recursive: true });
        return { data, stop: async () => {} };
      },
    },
    { shell: true },
  );
  await answer(page, { endpoint: `ws://127.0.0.1:${port}` });
  // The window calls a core hung only once a handshake's time (10 s) passed.
  await expect(page.getByRole("heading", { name: "Arroxy isn't answering" })).toBeVisible();
  // Only the app asks about its core.
  await expect(page.getByRole("button", { name: "Force stop" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Quit" })).toHaveCount(0);
  await answer(page, {
    question: { answers: ["force_stop", "quit"] },
    forceStop: { _tag: "not_killed", reason: "kill_refused", pid: 4242 },
  });
  await expect(page.getByRole("button", { name: "Quit" })).toBeVisible();
  await page.getByRole("button", { name: "Force stop" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Your computer didn't let Force stop end Arroxy, process 4242. End that process yourself in your system's task manager, then choose Force stop again.",
  );
  await a11y("a Force stop that couldn't end the core");
  // The app's dialog's Force stop failed too, and it asks again, saying why.
  await answer(page, {
    question: {
      answers: ["force_stop", "quit"],
      notKilled: { _tag: "not_killed", reason: "still_held", pid: 4242 },
    },
  });
  await expect(page.getByRole("alert")).toHaveText(
    "Arroxy, process 4242, was ended but still holds its data folder. Choose Force stop again in a moment; if it still holds it, restart your computer.",
  );

  await answer(page, { forceStop: { _tag: "restarting" } });
  await page.getByRole("button", { name: "Force stop" }).click();
  await expect(page.getByRole("heading", { name: "Starting Arroxy again…" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Force stop" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Quit" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await appAsked(page, 2)).toEqual(["forceStop", "forceStop"]);
});

test("in a browser, a core that sends a frame the window can't read makes the window say Arroxy and it don't agree and how to start it again, not keep starting", async () => {
  const { page } = await journey(browser, "fresh");
  // The first chunk of the first watch comes empty, which the contract never sends.
  let sent = false;
  await page.routeWebSocket(/\/core\/socket/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((m) => core.send(m));
    core.onMessage((m) => {
      const f = JSON.parse(String(m).trim().split("\n")[0]!) as { _tag?: string };
      if (f._tag === "Chunk" && !sent) {
        sent = true;
        ws.send(`${JSON.stringify({ ...f, values: [] })}\n`);
      } else ws.send(m);
    });
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Arroxy and this window don't agree" }),
  ).toBeVisible();
  await expect(
    page.getByText("Reload this page. If this stays, start Arroxy again where it runs"),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Links to download" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Starting Arroxy…" })).toHaveCount(0);
});

// Bug: a record the core couldn't send kept the window here, and nothing in it
// told of the newer Arroxy that mended that.  A Mac build without a Developer
// ID signature, as a dev one is, updates by hand.
test.skipIf(process.platform === "darwin")(
  "a start that never gets the downloads list offers the newer Arroxy once it takes too long, and updates from there: Download the update, then Restart to update",
  async () => {
    const { page: p, a11y } = await journey(browser, "update-offer", { shell: true });
    const core = await routeCore(p);
    core.hold((payload) => payload.includes('"of":{"_tag":"task","where":{}}'));
    await p.reload();
    await expect(p.getByRole("heading", { name: "Starting Arroxy…" })).toBeVisible();
    const newer = p.getByRole("region", { name: "Update", exact: true });
    await expect(newer).toContainText("Version 99.0.0 is out.");
    await a11y("a start that takes too long, a newer Arroxy offered");
    await newer.getByRole("button", { name: "Download the update" }).click();
    await expect(newer).toContainText("Version 99.0.0 is downloaded.");
    await newer.getByRole("button", { name: "Restart to update" }).click();
    await restartedToUpdate(p, 1);
  },
);
