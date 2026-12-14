// A journey: the built renderer on a real dev daemon in a state a dev
// scenario built (9S, `@arroxy/dev/journey`), with the fixture site beside
// it, offline, as a user meets it. Each journey has its own daemon, folder
// and server. It waits on what the window shows (Playwright's web-first
// `expect`), never on time; a journey that sets the renderer's own times
// runs them on `page.clock`.
// Every state a journey reaches gets an accessibility check, and a
// failed journey keeps its trace in `reports/traces/` and its daemon's and
// fixture site's logs in `reports/logs/`, which a red CI job uploads
// (scripts/ci-evidence.ts).
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { Effect } from "effect";
import { type PreviewServer, preview } from "vite";
import { inject, onTestFinished } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { endScenario, keepLogs, type OpenScenario, openScenario } from "@arroxy/dev/journey";
import { finishFirstStart, scenarios } from "@arroxy/dev/scenarios";
import { corePath } from "../../dev/core.ts";
import { bareTextButtons } from "./bareText.ts";
import { standInScript } from "./shell.ts";
import { expect, WAIT_MS } from "./window.ts";
import { unformattable } from "../../src/lib/unformattable.ts";

// WCAG 2.2 AA, every level up to it, and axe's best practices.
const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const portal = "[data-base-ui-portal]";
const reports = fileURLToPath(new URL("../../../../reports/", import.meta.url));

/**
 * Records, in the page, each request that asks the core to list more of a
 * list and how the core answered it (`ok`, `refused`: a write report that
 * refused, `failed`: a refused or failed call), for the failure dump.
 */
const listMoreLog = `(() => {
  const log = [];
  window.__listMore = log;
  const asked = new Map();
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    try {
      const to = typeof d === "string" ? /"list":\\{"to":(\\d+)\\}/.exec(d)?.[1] : undefined;
      const id = typeof d === "string" ? JSON.parse(d).id : undefined;
      if (to !== undefined && id !== undefined) {
        const e = { to: Number(to), answer: "none yet" };
        asked.set(String(id), e);
        log.push(e);
      }
    } catch {}
    return send.call(this, d);
  };
  const add = EventTarget.prototype.addEventListener;
  const decoder = new TextDecoder();
  WebSocket.prototype.addEventListener = function (t, f, o) {
    if (t !== "message") return add.call(this, t, f, o);
    let rest = "";
    return add.call(this, t, (ev) => {
      try {
        const text = rest + (typeof ev.data === "string" ? ev.data : decoder.decode(ev.data));
        const lines = text.split("\\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.includes('"Exit"')) continue;
          const m = JSON.parse(line);
          const e = asked.get(String(m.requestId));
          if (e)
            e.answer = m.exit?._tag === "Success"
              ? line.includes('"outcome":"refused"') ? "refused" : "ok"
              : "failed";
        }
      } catch {}
      return f(ev);
    }, o);
  };
})();`;

/** Each task's revision and the `looked` of its list question as the daemon holds them, for the failure dump. */
const tasksAt = (data: string) =>
  Promise.race([
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(data, "cli");
          const found = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          const ids = (
            found as { readonly records: ReadonlyArray<{ readonly ref: { readonly id: string } }> }
          ).records.map((t) => t.ref.id);
          const out: Array<unknown> = [];
          for (const id of ids) {
            const t = (yield* c.call("get", { ref: { _tag: "task", id } } as never)) as {
              readonly revision: string;
            };
            // Wherever the record keeps its question, the list's count of the listing requests taken.
            const looked = /"looked":(\{[^}]*\}|\d+)/.exec(JSON.stringify(t))?.[1];
            out.push({ task: id, revision: t.revision, looked });
          }
          return out;
        }),
      ),
    ),
    new Promise<string>((r) => setTimeout(() => r("no answer in 3 s"), 3000)),
  ]).catch(String);

/** A daemon a journey opens the window on: its data folder, and how it stops. */
export type Opened = Pick<OpenScenario, "data" | "stop">;

export type Journey<S extends Opened = OpenScenario> = {
  readonly page: Page;
  readonly scenario: S;
  /**
   * Fails on any accessibility violation in what the window shows now,
   * WCAG 2.2 AA and axe's best practices, naming `state` and each rule,
   * and on any button there that is bare text (`bareText.ts`).
   */
  readonly a11y: (state: string) => Promise<void>;
};

type Size = {
  width?: number;
  height?: number;
  permissions?: ReadonlyArray<string>;
  /** Opens the window as the desktop app does: its real preload, on a stand-in for the shell (`shell.ts`). */
  shell?: boolean;
  /** The browser's language, as the window reads it: a pseudo-locale shows the window in it.  A scenario's own (`Scenario.locale`) by default. */
  locale?: string;
  /** The OS the window reads from `navigator.platform`, such as `Linux x86_64`, in place of this computer's. */
  platform?: string;
  /**
   * The device uses Everything, not the 1080p video it starts with: the
   * fixture site's files, which download whole with no tool, are no video,
   * and a video profile asks what to make of them.
   */
  everything?: boolean;
  /** A phone's screen: touch, no hover and no fine pointer, as a phone's browser reports them. */
  touch?: boolean;
};

/**
 * Opens the window on a fresh daemon in scenario `name`, or on the daemon
 * `open` starts on `<folder>/data` in an empty folder of the journey's own,
 * inside the running test; everything it opened ends with the test, whose
 * trace is kept if it fails.  When `open` rejects, the journey stops
 * whatever daemon runs on `<folder>/data`.
 */
export async function journey(browser: Browser, name: string, o?: Size): Promise<Journey>;
export async function journey<S extends Opened>(
  browser: Browser,
  open: {
    readonly name: string;
    readonly open: (folder: string) => Promise<S>;
    /** The core isn't one a window can finish first start on: it never starts or never answers. */
    readonly broken?: true;
  },
  o?: Size,
): Promise<Journey<S>>;
export async function journey(
  browser: Browser,
  which:
    | string
    | {
        readonly name: string;
        readonly open: (folder: string) => Promise<Opened>;
        readonly broken?: true;
      },
  {
    width = 1100,
    height = 760,
    permissions = [],
    shell = false,
    locale,
    platform,
    everything = false,
    touch = false,
  }: Size = {},
): Promise<Journey<Opened>> {
  const name = typeof which === "string" ? which : which.name;
  const language = locale ?? (typeof which === "string" ? scenarios[which]?.locale : undefined);
  const folder = mkdtempSync(path.join(inject("journeys"), `${name}-`));
  const kept = path.join(reports, "logs", path.basename(folder));
  // Registered before anything opens, and waiting for all of it to open or
  // fail first, so a test that ends sooner, as one that runs out of time
  // while its scenario builds, still ends the daemon its scenario started,
  // which outlives the test's process; what opened ends in reverse, each
  // close whatever the one before it did.
  let scenario: Opened | undefined;
  let context: BrowserContext | undefined;
  let traced = false;
  let server: PreviewServer | undefined;
  const errors: Array<string> = [];
  // What the window logged as an error, such as a crash its guard caught, which
  // throws nothing the page reports.
  const logged: Array<string> = [];
  let opening: Promise<unknown> = Promise.resolve();
  onTestFinished(async ({ task }) => {
    await opening.catch(() => {});
    // The window's own errors fail it too, once it ends, so they keep its evidence.
    const failed = task.result?.state === "fail" || errors.length > 0;
    try {
      try {
        try {
          // What the window showed reaches the run's log, readable without
          // fetching the trace the run keeps (scripts/ci-evidence.ts).
          if (failed)
            for (const page of context?.pages() ?? [])
              console.error(
                `The window at the failure:\n${(await page.locator("body").innerText({ timeout: 2000 }).catch(String)).slice(0, 4000)}`,
              );
          if (failed && logged.length)
            console.error(`The window's errors:\n${logged.join("\n").slice(0, 4000)}`);
          if (failed && scenario !== undefined)
            console.error(
              `The core's tasks at the failure: ${JSON.stringify(await tasksAt(scenario.data))}`,
            );
          if (failed)
            for (const page of context?.pages() ?? [])
              console.error(
                `List more as the window sent it and the core answered: ${JSON.stringify(
                  await page
                    .evaluate(() => (window as unknown as { __listMore?: unknown }).__listMore)
                    .catch(String),
                )}`,
              );
          if (failed && traced && context !== undefined) {
            mkdirSync(path.join(reports, "traces"), { recursive: true });
            const trace = path.join(reports, "traces", `${path.basename(folder)}.zip`);
            await context.tracing.stop({ path: trace });
            console.error(`The journey's trace: ${trace}; its daemon's logs: ${kept}`);
          }
        } finally {
          await context?.close();
        }
      } finally {
        // Closes its connections too, which a page left open would hold.
        await server?.close();
      }
    } finally {
      await (scenario?.stop() ?? endScenario(folder)).catch((e: unknown) => {
        keepLogs(folder, kept);
        throw e;
      });
    }
    if (failed) keepLogs(folder, kept);
    else rmSync(folder, { recursive: true, force: true });
    if (errors.length) throw new Error(`The page threw: ${errors.join("; ")}`);
  });
  const open = async (): Promise<Journey<Opened>> => {
    const up =
      typeof which === "string"
        ? await openScenario(which, folder, inject("programs"))
        : await which.open(folder);
    // A core a test starts itself is one whose person has been through first
    // start, as a scenario's is (dev `runScenario`).
    if (typeof which !== "string" && which.broken !== true)
      await Effect.runPromise(finishFirstStart(up.data));
    scenario = up;
    if (everything) await useEverything(up.data);
    server = await preview({
      configFile: false,
      root: fileURLToPath(new URL("../..", import.meta.url)),
      logLevel: "silent",
      build: { outDir: inject("rendererBuild") },
      preview: { port: 0, host: "127.0.0.1", strictPort: false },
      plugins: [corePath(up.data)],
    });
    // Reduced motion, so no check reads a colour halfway through its change
    // (a button fading in as it is enabled); index.css turns transitions off.
    context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      permissions: [...permissions],
      ...(touch ? { hasTouch: true, isMobile: true } : {}),
      ...(language === undefined ? {} : { locale: language }),
    });
    await context.tracing.start({ screenshots: true, snapshots: true });
    traced = true;
    if (platform !== undefined)
      await context.addInitScript({
        content: `Object.defineProperty(navigator, "platform", { get: () => ${JSON.stringify(platform)} });`,
      });
    if (shell) await context.addInitScript({ content: standInScript() });
    await context.addInitScript({ content: listMoreLog });
    const page = await context.newPage();
    page.setDefaultTimeout(WAIT_MS);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      logged.push(m.text());
      // A message the window couldn't format fails the journey wherever it shows,
      // even in a part the test never reads.
      if (m.text().includes(unformattable)) errors.push(m.text());
    });
    const url = server.resolvedUrls?.local[0];
    if (!url) throw new Error("The journey's renderer has no address");
    await page.goto(url);
    return {
      page,
      scenario: up,
      a11y: async (state) => {
        // axe.run in the window itself: the default mode finishes each check in
        // a blank page it opens and loads axe into, over half the check's time.
        // It checks no cross-origin frame, and no screen a journey checks has one.
        const axe = () => new AxeBuilder({ page }).withTags(tags).setLegacyMode();
        // Popups (tooltips, menus, dialogs) sit in portals outside the landmarks,
        // as everywhere: checked for every rule but that one.
        const popups = page.locator(portal);
        const violations = [
          ...(await axe().exclude(portal).analyze()).violations,
          ...((await popups.count()) > 0
            ? (await axe().include(portal).disableRules(["region"]).analyze()).violations
            : []),
        ];
        if (violations.length)
          throw new Error(
            `Accessibility, ${state}:\n${violations
              .map(
                (v) =>
                  `- ${v.id} (${v.impact}): ${v.help}\n${v.nodes
                    .slice(0, 3)
                    .map(
                      (n) =>
                        `    ${n.target.join(" ")}: ${n.html.slice(0, 160)}\n      ${n.failureSummary?.split("\n").at(-1)?.trim() ?? ""}`,
                    )
                    .join("\n")}`,
              )
              .join("\n")}`,
          );
        const bare = await bareTextButtons(page);
        if (bare.length)
          throw new Error(
            `Bare-text buttons, ${state} (DESIGN.md: outline it, or keep it in a line of text):\n${bare.map((b) => `- ${b}`).join("\n")}`,
          );
      },
    };
  };
  opening = open();
  return opening as Promise<Journey<Opened>>;
}

/** Presses Tab until `target` has focus, as a keyboard user reaches it. */
export async function tabTo(page: Page, target: Locator, what: string) {
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${what}`);
}

/** Opens a download's details by keys, as a keyboard user does: the first, unless `row` is given. */
export async function openDetails(page: Page, row = page.locator("[role=row][data-key]").first()) {
  // A row that comes later, such as a download just added, may come above
  // the one Home focuses, out of the arrows' reach: wait for it first.
  await row.waitFor();
  // The list is one tab stop; Home and the arrows move inside it.
  await tabTo(page, page.locator("[role=row][data-key][tabindex='0']"), "the downloads");
  await page.keyboard.press("Home");
  for (let i = 0; i < 10 && !(await row.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("ArrowDown");
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details).toBeVisible();
  return details;
}

/** The paste bar's settings line: its profile, the values the paste changes and Save. */
export const settingsLine = (page: Page) => page.getByRole("group", { name: "Download settings" });

/** Opens the settings line's picker, with the paste's one-time changes beside the profiles. */
export async function openPicker(page: Page) {
  await settingsLine(page)
    .getByRole("button", { name: /^Profile: .*Switch profile$/ })
    .click();
  // A pick there is for the paste's downloads only.
  const picker = page.getByRole("dialog", {
    name: /^Profile for (this download|these (\d+ )?downloads)$/,
  });
  await expect(picker).toBeVisible();
  return picker;
}

/** Opens every choice of the paste, or of the next look-up, in the side pane: the picker's All choices…. */
export async function allChoices(page: Page) {
  await (await openPicker(page)).getByRole("button", { name: "All choices…" }).click();
}

/**
 * The paste's line for a link, by its title once looked up, else its link:
 * the add bar's card for a paste of one link, a row of the paste's pane for
 * a paste of several.
 */
export const pasteRow = (page: Page, text: string | RegExp) =>
  page
    .getByRole("list", { name: "Pasted links" })
    .getByRole("listitem")
    .or(page.getByRole("group", { name: "Pasted link" }))
    .filter({ hasText: text });

/** The add bar's box for links. */
export const linkBox = (page: Page) => page.getByRole("textbox", { name: "Links to download" });

/**
 * Pastes `text` into the add bar's box, as Cmd+V there does: one link fills
 * the box and is looked up at once, several are looked up as one paste.
 */
export async function pasteLinks(page: Page, text: string) {
  const box = linkBox(page);
  await box.focus();
  await box.evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}

/**
 * The core's answers, or its watches' events, a journey holds back, until it
 * lets them through in order.  `asked` counts the requests held, or for
 * events the frames held so far.
 */
export type Hold = {
  readonly asked: number;
  /** What the hold has caught: the requests it holds and the frames held, for a failure's evidence. */
  describe(): string;
  release(): void;
};

/**
 * A rewrite for `routeCore`: each device record ships `hotkey` as its
 * shortcut, on or off, as a newer core whose shortcuts may use keys this
 * window doesn't know sends it; the device's own choice stays the core's.
 */
export const shippedShortcut =
  (hotkey: unknown, on: boolean) =>
  (frame: string): string => {
    if (!frame.includes('"shipped"')) return frame;
    const walk = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(walk);
      if (v === null || typeof v !== "object") return v;
      const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
      return o["_tag"] === "device" && typeof o["shipped"] === "object"
        ? { ...o, shipped: { ...(o["shipped"] as object), hotkey, hotkeyOn: on } }
        : o;
    };
    // A frame is one line of the core's NDJSON, its newline kept.
    return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
  };

/**
 * Routes the window's connection to the core through the test and reloads
 * the page, so the connection goes through the route. `hold` keeps the
 * core's answers from reaching the window from then on: all of them, or
 * those to requests whose payload `asks` picks; `holdEvents`, the events of
 * every watch, which `asked` then counts; `holdWatch`, the events of the
 * watches already open whose payload `asks` picks (with a filter, just the frames it matches),
 * which `asked` counts; `holdRecord`, the records `match` picks out of the frames no other hold
 * keeps, the rest of each frame going on, which `asked` counts. `refuse` answers the next
 * request `asks` picks, never sent to the core, with `refusal` as the core
 * refuses a call, in the frame the core sends one (captured from a dev core
 * refusing a relative folder, 2026-11-18); with `always`, every request it picks
 * until `lift`, since a window's reading may ask twice before it settles.
 * With `latency`, each ping is answered that much later, as a loaded machine does.
 */
export async function routeCore(
  page: Page,
  latency?: { readonly pongMs: number },
  /** Changes each frame the core sends the window, as a core that answered otherwise would; a frame a hold keeps goes out as the core sent it. */
  rewrite?: (frame: string) => string,
) {
  type Held = {
    asks?: (payload: string) => boolean;
    events?: true;
    /** For events, or a watch: holds only the frames this matches. */
    only?: (frame: string) => boolean;
    watch?: true;
    ids: Set<number>;
    frames: Array<string | Buffer>;
    open: boolean;
  };
  const holds: Held[] = [];
  // `holdRecord`'s holds: what each picks, and the values it kept, by watch, in order, with the
  // refs of the records among them.
  type RecordHold = {
    match: (record: unknown) => boolean;
    open: boolean;
    kept: Map<number, Array<unknown>>;
    refs: Map<number, Set<string>>;
  };
  const recordHolds: RecordHold[] = [];
  // The core sends a watch's next frame once the window acks the last, so a frame `holdRecord`
  // keeps whole the route acks itself, and drops the window's ack of it when it goes out late:
  // by request, how many such acks are still to come.
  const ackedFor = new Map<number, number>();
  let toCore: (m: string) => void = () => {};
  // Each request the window sent, by its id, for `holdWatch`.
  const sent = new Map<number, string>();
  let refusing:
    | { asks: (payload: string) => boolean; refusal: unknown; always: boolean; seen: () => void }
    | undefined;
  let toPage: (m: string | Buffer) => void = () => {};
  // The window's pings the core hasn't answered to it yet, and who waits for none.
  let pings = 0;
  let quiet: Array<() => void> = [];
  // The connection open now, which `drop` ends.
  let current: { readonly end: () => Promise<void> } | undefined;
  await page.routeWebSocket(/\/core\/socket/, (ws) => {
    const core = ws.connectToServer();
    current = { end: () => Promise.all([ws.close(), core.close()]).then(() => {}) };
    toPage = (m) => ws.send(m);
    toCore = (m) => core.send(m);
    // A ping a closed connection never answers is no longer waited for.
    ws.onClose(() => {
      pings = 0;
      for (const done of quiet.splice(0)) done();
      // The window's next connection asks its watches again, under new request ids.
      ackedFor.clear();
      for (const h of recordHolds) {
        h.kept.clear();
        h.refs.clear();
      }
    });
    ws.onMessage((m) => {
      const f = JSON.parse(String(m)) as {
        _tag: string;
        id?: number;
        requestId?: number;
        payload?: unknown;
      };
      if (f._tag === "Request" && refusing?.asks(JSON.stringify(f.payload))) {
        const exit = { _tag: "Failure", cause: [{ _tag: "Fail", error: refusing.refusal }] };
        const { seen } = refusing;
        if (!refusing.always) refusing = undefined;
        // One line of the core's NDJSON.
        ws.send(`${JSON.stringify({ _tag: "Exit", requestId: f.id, exit })}\n`);
        return seen();
      }
      // The window's ack of a frame `holdRecord` sent late, which the route acked for it.
      const owed = f._tag === "Ack" ? (ackedFor.get(f.requestId!) ?? 0) : 0;
      if (owed > 0) return void ackedFor.set(f.requestId!, owed - 1);
      if (f._tag === "Ping") pings++;
      if (f._tag === "Request") sent.set(f.id!, JSON.stringify(f.payload));
      if (f._tag === "Request")
        for (const h of holds) if (h.open && h.asks?.(JSON.stringify(f.payload))) h.ids.add(f.id!);
      core.send(m);
    });
    core.onMessage((m) => {
      const f = JSON.parse(String(m)) as { _tag?: string; requestId?: number };
      const id = f.requestId;
      const h = holds.find(
        (x) =>
          x.open &&
          (x.events
            ? f._tag === "Chunk" && (x.only?.(String(m)) ?? true)
            : (!x.asks || (id !== undefined && x.ids.has(id))) &&
              (!x.watch || (x.only?.(String(m)) ?? true))),
      );
      if (h) h.frames.push(m);
      else if (f._tag === "Pong") {
        const answer = () => {
          ws.send(m);
          if (--pings <= 0) for (const done of quiet.splice(0)) done();
        };
        if (latency) setTimeout(answer, latency.pongMs);
        else answer();
      } else {
        const out = keepRecords(m);
        if (out !== undefined) ws.send(rewrite === undefined ? out : rewrite(String(out)));
      }
    });
  });
  await page.reload();
  return {
    refuse(asks: (payload: string) => boolean, refusal: unknown, o?: { always?: true }) {
      let seen: () => void = () => {};
      const refused = new Promise<void>((resolve) => (seen = resolve));
      refusing = { asks, refusal, always: o?.always === true, seen: () => seen() };
      return {
        /** Resolves once the first refusal has been sent to the window. */
        refused,
        /** Lets the requests `asks` picks through again, for `always`. */
        lift() {
          refusing = undefined;
        },
      };
    },
    /**
     * Resolves once the core has answered every ping the window has sent and the window has
     * read the answers: the window ends its connection when a ping waits and the core has sent
     * nothing for a handshake's time by its clock, which a test that moves the clock must not
     * leave to real time.
     */
    async answered() {
      // A ping the window wrote a moment ago reaches the route first.
      await page.evaluate(() => 0);
      if (pings > 0) await new Promise<void>((done) => quiet.push(done));
      await page.evaluate(() => 0);
    },
    /**
     * Ends the window's connection on both sides, as a network that drops it does: the core ends
     * that session, and the window connects again in a new one.
     */
    drop: () => current?.end() ?? Promise.resolve(),
    /** The requests the window has sent, as the core received them, in order. */
    requests: (): ReadonlyArray<string> => [...sent.values()],
    hold(asks?: (payload: string) => boolean): Hold {
      return held({ ...(asks ? { asks } : {}), ids: new Set(), frames: [], open: true });
    },
    /** Holds the watches' events, or with `only` just the frames it matches, such as one record's. */
    holdEvents(only?: (frame: string) => boolean): Hold {
      return held({
        events: true,
        ...(only ? { only } : {}),
        ids: new Set(),
        frames: [],
        open: true,
      });
    },
    /**
     * Holds back each record `match` picks, of any watch, until `release`, which sends them on in
     * the order the core sent them; the frame's other values go on, as when the core sends one
     * set's records in separate frames. A record's `left` is kept with it, after it, once the
     * hold has kept that record from that watch, so the window never reads a removed record as
     * back. A watch's `live` is never kept: a record kept from a watch's first answer would leave
     * that answer short, so hold such a watch with `hold`. What a connection that ended had kept
     * goes with it, as the frames it would have sent do.
     */
    holdRecord(match: (record: unknown) => boolean): Hold {
      const h: RecordHold = { match, open: true, kept: new Map(), refs: new Map() };
      recordHolds.push(h);
      return {
        get asked() {
          return [...h.kept.values()].reduce((n, v) => n + v.length, 0);
        },
        describe() {
          return `records held by watch: ${[...h.kept].map(([id, v]) => `#${id}×${v.length}`).join(" ")}`;
        },
        release() {
          h.open = false;
          for (const [requestId, values] of h.kept) {
            ackedFor.set(requestId, (ackedFor.get(requestId) ?? 0) + 1);
            toPage(`${JSON.stringify({ _tag: "Chunk", requestId, values })}\n`);
          }
          h.kept.clear();
          h.refs.clear();
        },
      };
    },
    /** With `only`, holds just the frames of those watches it matches, such as the one that carries a change. */
    holdWatch(asks: (payload: string) => boolean, only?: (frame: string) => boolean): Hold {
      const ids = new Set([...sent].filter(([, p]) => asks(p)).map(([id]) => id));
      return held({ asks, watch: true, ...(only ? { only } : {}), ids, frames: [], open: true });
    },
  };
  // What of a frame goes to the window now, `holdRecord`'s records taken out: none when it kept
  // every value.
  function keepRecords(m: string | Buffer): string | Buffer | undefined {
    const open = recordHolds.filter((h) => h.open);
    const line = String(m);
    if (!open.length || !line.startsWith('{"_tag":"Chunk"')) return m;
    const f = JSON.parse(line) as {
      requestId: number;
      values: Array<{ _tag?: string; record?: { ref?: unknown }; ref?: unknown }>;
    };
    const values = f.values.filter((v) => {
      const ref = JSON.stringify(v._tag === "record" ? v.record?.ref : v.ref);
      const h =
        v._tag === "record"
          ? open.find((x) => x.match(v.record))
          : v._tag === "left"
            ? open.find((x) => x.refs.get(f.requestId)?.has(ref))
            : undefined;
      if (h === undefined) return true;
      h.kept.set(f.requestId, [...(h.kept.get(f.requestId) ?? []), v]);
      if (v._tag === "record")
        h.refs.set(f.requestId, (h.refs.get(f.requestId) ?? new Set()).add(ref));
      return false;
    });
    if (values.length === f.values.length) return m;
    if (!values.length) {
      toCore(`${JSON.stringify({ _tag: "Ack", requestId: f.requestId })}\n`);
      return undefined;
    }
    return `${JSON.stringify({ ...f, values })}${line.endsWith("\n") ? "\n" : ""}`;
  }
  function held(h: Held): Hold {
    holds.push(h);
    return {
      get asked() {
        return h.events || h.watch ? h.frames.length : h.ids.size;
      },
      describe() {
        const tag = (m: string | Buffer) => {
          try {
            const f = JSON.parse(String(m)) as { _tag?: string; requestId?: number };
            return `${f._tag ?? "?"}#${f.requestId ?? "?"}`;
          } catch {
            return "?";
          }
        };
        return `held requests [${[...h.ids].join(", ")}], ${h.frames.length} frames held: ${h.frames.map(tag).join(" ")}`;
      },
      release() {
        h.open = false;
        for (const m of h.frames.splice(0)) toPage(m);
      },
    };
  }
}

/** Makes the scenario's device use the Everything built-in profile, which takes the fixture's files. */
export const useEverything = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", {
          of: { _tag: "device", where: {} },
        } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly revision: string }>;
        };
        const device = found.records[0]!;
        yield* c.call("edit", {
          batch: [
            {
              ref: device.ref,
              patch: { activeProfile: "builtin.everything" },
              revision: device.revision,
            },
          ],
        } as never);
      }),
    ),
  );

/**
 * Makes the scenario's device use a profile named Plain that sets nothing, so
 * every row of a download reads the user's defaults until the download
 * changes it: a device's profile is otherwise 1080p video, which sets rows
 * of its own.
 */
export const usePlainProfile = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const made = (yield* c.call("edit", {
          batch: [{ ref: { _tag: "profile" }, patch: { name: "Plain", choices: {} } }],
        } as never)) as {
          readonly results: ReadonlyArray<{ readonly created?: { readonly key?: string } }>;
        };
        const key = made.results[0]!.created!.key!;
        const found = (yield* c.call("find", {
          of: { _tag: "device", where: {} },
        } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly revision: string }>;
        };
        const device = found.records[0]!;
        yield* c.call("edit", {
          batch: [{ ref: device.ref, patch: { activeProfile: key }, revision: device.revision }],
        } as never);
      }),
    ),
  );

/**
 * Reads the feedback record for as many other reports as the core keeps, so
 * a send that names one shown before is refused if anything in it changed.
 */
export const showOtherReports = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        for (let n = 0; n < 16; n++)
          yield* c.call("get", { ref: { _tag: "feedback", about: `gone-${n}` } } as never);
      }),
    ),
  );

/** Sets the scenario's device's language as a user's agent does, through the contract. */
export const setDeviceLanguage = (data: string, language: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", {
          of: { _tag: "device", where: {} },
        } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly revision: string }>;
        };
        const device = found.records[0]!;
        yield* c.call("edit", {
          batch: [{ ref: device.ref, patch: { language }, revision: device.revision }],
        } as never);
      }),
    ),
  );

/** The own choices of the scenario's add whose inputs include `link`, as the contract gives them. */
export const choicesOfAddWith = (data: string, link: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "add", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{
            readonly spec?: {
              readonly inputs?: ReadonlyArray<{ readonly url?: string }>;
              readonly choices?: Readonly<Record<string, unknown>>;
            };
          }>;
        };
        return found.records.find((r) => r.spec?.inputs?.some((i) => i.url === link))?.spec
          ?.choices;
      }),
    ),
  );

/** Sets the choices of the scenario's first add as a user's agent does, through the contract: the paste's own. */
export const editAddChoices = (data: string, choices: Record<string, unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "add", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly revision: string }>;
        };
        const add = found.records[0]!;
        yield* c.call("edit", {
          batch: [{ ref: add.ref, patch: { choices }, revision: add.revision }],
        } as never);
      }),
    ),
  );

/** Sets a built-in profile's choices as a user's agent does, through the contract. */
export const setBuiltInChoices = (
  data: string,
  builtIn: string,
  choices: Record<string, unknown>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const page = (yield* c.call("find", { of: { _tag: "profile", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
        };
        const ref = page.records.find((r) => r.builtIn === builtIn)!.ref;
        yield* c.call("edit", { batch: [{ ref, patch: { choices } }] } as never);
      }),
    ),
  );

/** Adds `link` as a user's agent does, through the contract, with these choices, so it asks what they say it asks. */
export const addAsking = (data: string, link: string, choices: Record<string, unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }], choices } as never);
      }),
    ),
  );

/** The side pane that edits a profile or your defaults: beside the screen a complementary pane, over it a region. */
export const editPane = (page: Page) => page.locator('[aria-label="Edit choices"]');

/** Leaves the open editor on its Open in Profiles, which is on Done's arrow. */
export async function openInProfiles(page: Page) {
  await editPane(page).getByRole("button", { name: "More ways to leave the editor" }).click();
  await page.getByRole("menuitem", { name: "Open in Profiles" }).click();
}
