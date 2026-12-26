// A trial, not for keeping: the memory of the core while a paste of thousands of links has one-time changes made.
// Shows: queue.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as v8 from "node:v8";
import { DatabaseSync } from "node:sqlite";
import type { Browser } from "playwright";
import { connect } from "@arroxy/client/node/connect";
import { startDaemon, stopDaemon } from "@arroxy/dev/daemon";
import * as fixture from "../../../fixture-site/src/site.ts";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteLinks } from "./journey.ts";
import { launch } from "./window.ts";

const say = (s: string) => console.log(`TRY ${s}`);
const many = Number(process.env["MANY"] ?? 5000);
let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("TRY the add panel with a long paste", async () => {
  const site: any = await fixture.start(Array.from({ length: 3 }, (_, i) => fixture.item(`many-${i}`, 1024)));
  let data = "";
  const cli = (f: (c: any) => Effect.Effect<any, any, any>) =>
    Effect.runPromise(Effect.scoped(Effect.flatMap(connect(data, "cli") as any, f)) as Effect.Effect<any, any>);
  try {
    const { page } = await journey(browser, {
      name: "paste-panel",
      open: async (folder: string) => {
        data = path.join(folder, "data");
        fs.mkdirSync(data, { recursive: true });
        await startDaemon(data, []);
        await cli((c) => c.call("edit", { batch: [{ ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "proxy", url: site.proxy } } }] }));
        return { data, stop: () => stopDaemon(data) } as any;
      },
    } as any);
    await page.context().tracing.stop();
    page.setDefaultTimeout(150_000);
    const url = page.url();
    await page.waitForTimeout(1500);
    await pasteLinks(page, Array.from({ length: 3 }, (_, i) => fixture.link(`many-${i}`)).join("\n"));
    await cli((c) =>
      Effect.gen(function* () {
        for (;;) {
          const r: any = yield* c.call("find", { of: { _tag: "add", where: { offersDownload: true } } });
          if (r.records[0]?.paste?.lookingUp === 0) return;
          yield* Effect.sleep("300 millis");
        }
      }),
    );
    await page.goto("about:blank");
    await stopDaemon(data);
    const db = new DatabaseSync(path.join(data, "arroxy.db"));
    db.exec("PRAGMA foreign_keys = OFF; BEGIN");
    const all = (q: string, ...p: any[]) => db.prepare(q).all(...p) as any[];
    const cols = (t: string) => all(`PRAGMA table_info(${t})`).map((c) => c.name as string);
    const tpl = all("SELECT id, add_key, input_index FROM tasks_tasks ORDER BY input_index DESC LIMIT 1")[0];
    const tables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name as string)
      .filter((t) => { try { return cols(t).includes("task") && all(`SELECT 1 FROM ${t} WHERE task = ? LIMIT 1`, tpl.id).length > 0; } catch { return false; } });
    say(`copied with each task: ${tables.join(", ")}`);
    const T = cols("tasks_tasks").join(", ");
    db.exec(`CREATE TEMP TABLE t AS SELECT ${T} FROM tasks_tasks WHERE id = '${tpl.id}'`);
    for (const x of tables) db.exec(`CREATE TEMP TABLE c_${x} AS SELECT ${cols(x).join(", ")} FROM ${x} WHERE task = '${tpl.id}'`);
    for (let i = 3; i < many; i++) {
      const to = `${String(tpl.id).slice(0, 8)}${String(i).padStart(10, "0")}`;
      db.prepare("UPDATE t SET id = ?, input_index = ?, item_id = ?, input = json_set(input, '$.url', ?), added = added + 1, turn_order = turn_order + 1").run(to, i, `many-${i}`, fixture.link(`many-${i}`));
      db.exec(`INSERT INTO tasks_tasks (${T}) SELECT * FROM t`);
      for (const x of tables) {
        db.prepare(`UPDATE c_${x} SET task = ?`).run(to);
        db.exec(`INSERT INTO ${x} (${cols(x).join(", ")}) SELECT * FROM c_${x}`);
      }
    }
    db.prepare("UPDATE tasks_adds SET inputs = ? WHERE key = ?").run(JSON.stringify(Array.from({ length: many }, (_, i) => ({ ...JSON.parse(all("SELECT inputs FROM tasks_adds WHERE key = ?", tpl.add_key)[0].inputs)[0], url: fixture.link(`many-${i}`) }))), tpl.add_key);
    db.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    // The core's memory from here on, every 2 s, and when it ended.
    const began = performance.now(); const sec = () => Math.round((performance.now() - began) / 1000);
    const core: any = await startDaemon(data, []);
    const mem: Array<[number, number]> = []; let died: number | undefined;
    const look = setInterval(() => {
      if (died !== undefined) return;
      try {
        const kb = /VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${core.pid}/status`, "utf8"))?.[1];
        if (kb === undefined) throw new Error("ended");
        mem.push([sec(), Math.round(Number(kb) / 1024)]);
      } catch { died = sec(); say(`THE CORE ENDED ${died} s after its start, last seen with ${mem.at(-1)?.[1]} MB`); }
    }, 2000);
    say(`machine ${os.totalmem() / 2 ** 30 | 0} GB, ${os.cpus().length} cores, heap limit ${v8.getHeapStatistics().heap_size_limit / 2 ** 20 | 0} MB, Node ${process.version}`);
    const told = () => {
      clearInterval(look);
      say(`MEMORY (s MB): ${mem.filter((_, i) => i % 5 === 0 || i === mem.length - 1).map(([t, m]) => `${t} ${m}`).join(", ")}`);
      say(`PEAK ${Math.max(...mem.map((m) => m[1]))} MB; ${died === undefined ? `alive after ${sec()} s` : `died at ${died} s`}`);
      const log = fs.readFileSync(core.log, "utf8").split("\n").filter((l) => /FATAL|heap out of memory|Mark-Compact/.test(l)).slice(-4);
      for (const l of log) say(`LOG ${l.slice(0, 220)}`);
    };
    try {
    await page.addInitScript(() => {
      const w = globalThis as any;
      w.got = 0; w.long = []; w.at = {};
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.long.push([e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true });
      const WS = w.WebSocket;
      w.WebSocket = class extends WS {
        constructor(...a: any[]) { super(...a); (this as any).addEventListener("message", (e: any) => { w.got += typeof e.data === "string" ? e.data.length : (e.data.byteLength ?? e.data.size); }); }
      };
      w.count = false; w.drawn = { all: 0, rows: new Set() };
      const walk = (first: any) => {
        for (let f = first; f !== null; f = f.sibling) {
          if ((f.flags & 1) !== 0 && (f.tag === 0 || f.tag === 11 || f.tag === 14 || f.tag === 15)) {
            w.drawn.all++;
            let at = f; while (at !== null && typeof at.type !== "string") at = at.child;
            const li = at?.stateNode?.closest?.('[aria-label="Pasted links"] li, [aria-label="Pasted links"] [role=row]');
            if (li) w.drawn.rows.add(li);
          }
          if (f.child !== f.alternate?.child) walk(f.child);
        }
      };
      w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, inject: () => 1, onCommitFiberRoot: (_: number, root: any) => { if (w.count) walk(root.current); } };
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const quiet = () => page.evaluate(async () => {
      const w = globalThis as any;
      const began = performance.now(); let was = -1, since = began;
      for (;;) {
        await new Promise((r) => setTimeout(r, 100));
        const now = w.got + w.long.length;
        if (now !== was) { was = now; since = performance.now(); }
        if (performance.now() - since > 700 || performance.now() - began > 12_000) return since;
      }
    });
    await page.goto(url);
    await page.waitForFunction((n) => new RegExp(`${n} links you pasted`).test((document.querySelector("[data-add-bar]") as HTMLElement | null)?.innerText ?? ""), many.toLocaleString("en"), { timeout: 420_000 });
    say(`at ${sec()} s: the window shows the paste, ${mem.at(-1)?.[1]} MB`);
    await quiet();
    // The pane of its links, and one link unticked.
    const timed = async (what: string, act: () => Promise<unknown>, ready: string) => {
      await page.evaluate(() => { const w = globalThis as any; w.long = []; w.got = 0; w.pressed = undefined; for (const t of ["pointerdown", "keydown"]) addEventListener(t, (e) => (w.pressed ??= e.timeStamp), { capture: true }); });
      const seen = page.evaluate((src) => new Promise<number>((done, no) => {
        const f = new Function(`return (${src})`); const stop = performance.now() + 90_000;
        const look = () => { if ((globalThis as any).pressed !== undefined && f()) requestAnimationFrame(() => done(performance.now() - (globalThis as any).pressed)); else if (performance.now() > stop) no(new Error("never: " + src)); else requestAnimationFrame(look); };
        look();
      }), ready);
      await act();
      const ms = await seen.catch((e) => { say(String(e).slice(0, 200)); return NaN; });
      await quiet();
      const o = await page.evaluate(() => { const w = globalThis as any; return { got: w.got, worst: Math.max(0, ...w.long.map((l: any) => l[1])) }; });
      say(`at ${sec()} s: ${what}: ${ms.toFixed(0)} ms, longest task ${o.worst.toFixed(0)} ms, ${(o.got / 1e6).toFixed(2)} MB received`);
    };
    const rows = `document.querySelectorAll('[aria-label="Pasted links"] li, [aria-label="Pasted links"] [role=row]').length`;
    if ((await page.evaluate(`${rows}`)) === 0)
      await timed("the links' pane", () => page.getByRole("button", { name: /^Choose|links you pasted/ }).last().click(), `${rows} > 0`);
    say(`rows ${await page.evaluate(rows)}, checkboxes ${await page.getByRole("checkbox").count()}`);
    const bar = page.locator("[data-add-bar]");
    const once = bar.getByRole("button", { name: /^Just this once/ });
    const now = (await once.count()) > 0;
    const opener = now ? once : bar.getByRole("button", { name: /^Profile: .*Switch profile$/ });
    const pop = page.locator("[data-slot=popover-content]");
    const shown = `document.querySelector("[data-slot=popover-content]") !== null`;
    const text = `document.querySelector("[data-add-bar]").innerText`;
    say(now ? "Just this once has its own button" : "one-time changes are in the profile's menu");
    const step = async (what: string, act: () => Promise<unknown>, ready: string, count: boolean) => {
      if (!count) return timed(what, act, ready);
      await page.evaluate(() => { const w = globalThis as any; w.count = true; w.drawn = { all: 0, rows: new Set() }; });
      await act(); await page.waitForFunction(ready); await quiet();
      const o = await page.evaluate(() => { const w = globalThis as any; w.count = false; return { all: w.drawn.all, rows: w.drawn.rows.size }; });
      say(`COUNT ${what}: ${o.all} components drawn, ${o.rows} rows of the links among them`);
    };
    // Until the core ends, for 12 rounds or 11 minutes.
    let missed = 0;
    for (let i = 0; i < 12 && died === undefined && sec() < 660 && missed < 3; i++) {
      const to = i % 2 === 0 ? "720p" : "480p";
      try {
        await step("open", () => opener.click(), shown, false);
        await step("a row opened", () => pop.getByRole("button", { name: /^Highest quality(?!:)/ }).click(), `document.querySelectorAll("[data-slot=popover-content] [role=radio]").length > 3`, false);
        await step(`round ${i + 1}, a value picked`, () => pop.getByRole("radio", { name: new RegExp(to) }).first().click(), `/${to}/.test(${text})`, false);
        await step("closed", () => page.keyboard.press("Escape"), `!(${shown})`, false);
      } catch (e) { missed++; say(`at ${sec()} s: a step failed: ${String(e).slice(0, 200)}`); await page.keyboard.press("Escape").catch(() => {}); }
    }
    // What is left to be sent or freed.
    if (died === undefined) await page.waitForTimeout(40_000);
    } catch (e) { say(`stopped: ${String(e).slice(0, 300)}`); } finally { told(); }
    await page.context().tracing.start();
  } finally {
    await site.close();
  }
}, 1_500_000);
