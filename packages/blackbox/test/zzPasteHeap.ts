// paste-heap.ts <n>: a looked-up paste of n links, its quality changed again and again by a client that watches and plans as the window does: the core's heap after
// each change, whether the core lives, and what holds the heap at its fullest. A trial, not for keeping.
// ROUNDS (8), GAP ms between changes (1500), BUSY ms the client is blocked in every second (0), NOPLAN=1, NOWATCH=1, KEEP=1: a plan is never cancelled.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { connect } from "@arroxy/client/node/connect";
import { startDaemon, stopDaemon } from "@arroxy/dev/daemon";
import * as fixture from "@arroxy/fixture-site/site";
import { readDiscovery } from "@arroxy/os/discovery";
import { Effect, Fiber, Stream } from "effect";

const n = Number(process.argv[2]), env = (k: string, d: number) => Number(process.env[k] ?? d);
const ROUNDS = env("ROUNDS", 8), GAP = env("GAP", 1500), BUSY = env("BUSY", 0);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "heap-try-")), data = path.join(folder, "data");
fs.mkdirSync(data);
const site: any = await fixture.start(Array.from({ length: 3 }, (_, i) => fixture.item(`many-${i}`, 1024)));
const end = async (code: number) => {
  await stopDaemon(data).catch(() => undefined);
  await Promise.race([site.close(), new Promise((ok) => setTimeout(ok, 2000))]);
  process.exit(code);
};
setTimeout(() => { console.log("gave up"); void end(1); }, env("LIMIT", 220_000)).unref();
const mb = (x: number) => (x / 1e6).toFixed(0);
const use = (f: (c: any) => Effect.Effect<any, any, any>) =>
  Effect.runPromise(Effect.scoped(Effect.flatMap(connect(data, "cli") as any, f)) as Effect.Effect<any, any>);
try {
  await startDaemon(data, ["--no-tool-search"]);
  await use((c) =>
    Effect.gen(function* () {
      yield* c.call("edit", { batch: [{ ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "proxy", url: site.proxy } } }] });
      yield* c.call("add", { key: "paste", inputs: Array.from({ length: 3 }, (_, i) => ({ _tag: "link", url: fixture.link(`many-${i}`) })), facts: { lookUp: true } });
      for (;;) {
        const r: any = yield* c.call("find", { of: { _tag: "add", where: { offersDownload: true } } });
        if (r.records[0]?.paste?.lookingUp === 0) return;
        yield* Effect.sleep("300 millis");
      }
    }),
  );
  await stopDaemon(data);
  // The third link's rows, once more for each link of the paste.
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  db.exec("PRAGMA foreign_keys = OFF; BEGIN");
  const all = (q: string, ...p: any[]) => db.prepare(q).all(...p) as any[];
  const cols = (t: string) => all(`PRAGMA table_info(${t})`).map((c) => c.name as string);
  const tpl = all("SELECT id, add_key FROM tasks_tasks ORDER BY input_index DESC LIMIT 1")[0];
  const tables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name as string)
    .filter((t) => { try { return cols(t).includes("task") && all(`SELECT 1 FROM ${t} WHERE task = ? LIMIT 1`, tpl.id).length > 0; } catch { return false; } });
  const T = cols("tasks_tasks").join(", ");
  db.exec(`CREATE TEMP TABLE t AS SELECT ${T} FROM tasks_tasks WHERE id = '${tpl.id}'`);
  for (const x of tables) db.exec(`CREATE TEMP TABLE c_${x} AS SELECT ${cols(x).join(", ")} FROM ${x} WHERE task = '${tpl.id}'`);
  for (let i = 3; i < n; i++) {
    const to = `${String(tpl.id).slice(0, 8)}${String(i).padStart(10, "0")}`;
    db.prepare("UPDATE t SET id = ?, input_index = ?, item_id = ?, input = json_set(input, '$.url', ?), added = added + 1, turn_order = turn_order + 1").run(to, i, `many-${i}`, fixture.link(`many-${i}`));
    db.exec(`INSERT INTO tasks_tasks (${T}) SELECT * FROM t`);
    for (const x of tables) { db.prepare(`UPDATE c_${x} SET task = ?`).run(to); db.exec(`INSERT INTO ${x} (${cols(x).join(", ")}) SELECT * FROM c_${x}`); }
  }
  const inputs = Array.from({ length: n }, (_, i) => ({ _tag: "link", url: fixture.link(`many-${i}`) }));
  db.prepare("UPDATE tasks_adds SET inputs = ? WHERE key = ?").run(JSON.stringify(inputs), tpl.add_key);
  db.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)"); db.close();
  await startDaemon(data, ["--no-tool-search"]);
  const pid = readDiscovery(data)!.pid, alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const rss = () => { try { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" })) * 1024; } catch { return 0; } };
  process.kill(pid, "SIGUSR1");
  let at: any;
  for (let i = 0; i < 100 && at === undefined; i++) { at = await fetch("http://127.0.0.1:9229/json/list").then((x) => x.json() as any, () => undefined); if (at === undefined) await new Promise((ok) => setTimeout(ok, 50)); }
  const ws = new WebSocket(at[0].webSocketDebuggerUrl); await new Promise((ok) => (ws.onopen = ok));
  let k = 0; const to = new Map<number, (x: any) => void>(); ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); to.get(m.id)?.(m.result); };
  const cdp = (method: string, params = {}) => new Promise<any>((ok) => { to.set(++k, ok); ws.send(JSON.stringify({ id: k, method, params })); setTimeout(() => ok(undefined), 60_000).unref(); });
  await cdp("HeapProfiler.enable"); await cdp("HeapProfiler.startSampling", { samplingInterval: 262_144 });
  const t0 = performance.now(), s = () => ((performance.now() - t0) / 1000).toFixed(1);
  let highest = 0, fullest: any; const got = new Map<string, { events: number; bytes: number }>();
  // What the heap held when it was fullest, by who made it.
  const held = (p: any) => {
    const own = new Map<string, number>(), through = new Map<string, number>(); let sum = 0;
    const name = (f: any) => `${f.functionName || "(anon)"} ${String(f.url).split("/").slice(-1)}:${f.lineNumber + 1}`;
    const walk = (x: any, on: ReadonlySet<string>): number => {
      const key = name(x.callFrame), next = new Set(on).add(key); let size = x.selfSize; sum += x.selfSize;
      own.set(key, (own.get(key) ?? 0) + x.selfSize);
      for (const c of x.children) size += walk(c, next);
      if (!on.has(key) && /core\/src|contract\/src|\.ts$/.test(x.callFrame.url) && !/node_modules/.test(x.callFrame.url)) through.set(key, (through.get(key) ?? 0) + size);
      return size;
    };
    walk(p.head, new Set());
    const top = (m: Map<string, number>, c: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, c).map(([a, b]) => `    ${mb(b).padStart(6)} MB ${a}`).join("\n");
    return `  ${mb(sum)} MB sampled; made in\n${top(own, 14)}\n  under, of the core's own\n${top(through, 30)}`;
  };
  let looking = true;
  const look = (async () => {
    while (looking && alive()) {
      const u = await cdp("Runtime.getHeapUsage"); if (u === undefined) break;
      const full = u.usedSize + (u.externalMemory ?? 0) + (u.embedderHeapUsedSize ?? 0);
      if (full > highest * 1.25 && full > 300e6) { fullest = (await cdp("HeapProfiler.getSamplingProfile"))?.profile ?? fullest; highest = full; console.log(`${s()} s  heap ${mb(u.usedSize)} MB, beside it ${mb(u.externalMemory ?? 0)} MB, process ${mb(rss())} MB`); }
      await new Promise((ok) => setTimeout(ok, 250));
    }
  })();
  await use((c) =>
    Effect.gen(function* () {
      if (BUSY > 0) setInterval(() => { const until = performance.now() + BUSY; while (performance.now() < until); }, 1000).unref();
      const sets: Record<string, object> = {
        paste: { _tag: "add", where: { offersDownload: true } }, quiet: { _tag: "task", where: { quietLookUp: true } }, tasks: { _tag: "task", where: { quietLookUp: false } },
        queue: { _tag: "queue" }, profiles: { _tag: "profile", where: { state: ["active", "removed"] } }, sites: { _tag: "site", where: {} }, settings: { _tag: "setting", where: {} },
      };
      let last = performance.now();
      if (!process.env["NOWATCH"]) for (const [name, of] of Object.entries(sets))
        yield* Effect.forkScoped(Effect.ignore(Stream.runForEach(c.watch({ of }) as Stream.Stream<any, any>, (x) => Effect.sync(() => { const g = got.get(name) ?? { events: 0, bytes: 0 }; g.events++; g.bytes += JSON.stringify(x).length; got.set(name, g); last = performance.now(); }))));
      const quiet = (most: number) => Effect.gen(function* () { const from = performance.now(); while (performance.now() - last < 1500 && performance.now() - from < most) yield* Effect.sleep("100 millis"); });
      yield* Effect.sleep("1 second"); yield* quiet(60_000);
      console.log(`${s()} s  all rows read: ${[...got].map(([a, g]) => `${a} ${g.events} (${mb(g.bytes)} MB)`).join(", ")}`);
      const rec: any = (yield* c.call("find", { of: { _tag: "add", where: { offersDownload: true } } })).records[0];
      let plan: Fiber.Fiber<any, any> | undefined, answered = 0, cancelled = 0;
      for (let i = 0; i < ROUNDS && alive(); i++) {
        const choices = { "quality.height": i % 2 === 0 ? 720 : 480 }, began = performance.now();
        const e: any = yield* Effect.exit(c.call("edit", { batch: [{ ref: rec.ref, patch: { choices } }] }));
        console.log(`${s()} s  change ${i + 1}: ${(performance.now() - began).toFixed(0)} ms ${e._tag === "Success" ? JSON.stringify(e.value).slice(0, 90) : JSON.stringify(e).slice(0, 300)}`);
        if (!process.env["NOPLAN"]) {
          if (plan !== undefined && !process.env["KEEP"]) { const p = plan; if (p.pollUnsafe() === undefined) cancelled++; yield* Fiber.interrupt(p); }
          plan = yield* Effect.forkScoped(Effect.exit(Effect.tap(c.call("plan", { of: { _tag: "add", inputs, choices } }), () => Effect.sync(() => void answered++))));
        }
        yield* Effect.sleep(`${GAP} millis`);
      }
      const rest = performance.now(); yield* quiet(60_000); if (plan !== undefined) yield* Fiber.await(plan);
      console.log(`${s()} s  quiet again ${((performance.now() - rest) / 1000).toFixed(1)} s after the last change; plans answered ${answered}, cancelled ${cancelled}; got ${[...got].map(([a, g]) => `${a} ${g.events} (${mb(g.bytes)} MB)`).join(", ")}`);
    }),
  ).catch((e) => console.log(`${s()} s  the client: ${String(e).slice(0, 200)}`));
  console.log(alive() ? `THE CORE LIVES; fullest ${mb(highest)} MB, process ${mb(rss())} MB` : `THE CORE DIED after ${s()} s; fullest seen ${mb(highest)} MB`);
  looking = false; await look;
  if (alive()) { await cdp("HeapProfiler.collectGarbage"); const u = await cdp("Runtime.getHeapUsage"); console.log(`after a collection: ${mb(u?.usedSize ?? 0)} MB, beside it ${mb(u?.externalMemory ?? 0)} MB`); }
  else { const log = path.join(data, "daemon.log"); console.log(fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter((l) => /FATAL|Mark-Compact/.test(l)).slice(-3).join("\n").slice(0, 600) : "no log"); }
  if (fullest) console.log(`at its fullest seen:\n${held(fullest)}`);
  await end(0);
} catch (e) {
  console.log(String((e as Error)?.stack ?? e).slice(0, 900));
  await end(1);
}
