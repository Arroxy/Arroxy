import * as fs from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { HOLDER, status, take, type Slot, type World } from "./heavy.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/**
 * One Mac: a folder for the tickets, a process table, a load and a clock the
 * test sets.  `proc` starts a process there; a waiter's sleep moves the clock
 * and yields, so its next read sees what the test changed.
 */
const mac = (env: NodeJS.ProcessEnv = {}) => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "heavy-"));
  dirs.push(dir);
  const table = new Map<number, number>();
  const m = { dir, table, load: 0, clock: 0 };
  const proc = (pid: number, own: Partial<World> = {}) => {
    table.set(pid, 1_700_000_000 + pid);
    const lines: string[] = [];
    let heard: (() => void) | undefined;
    const w: World = {
      dir,
      env: { ...env },
      platform: "darwin",
      inVm: () => false,
      load: () => m.load,
      now: () => m.clock,
      sleep: async (ms) => {
        m.clock += ms;
        await new Promise((r) => setImmediate(r));
      },
      starts: (pids) =>
        new Map(pids.filter((p) => table.has(p)).map((p) => [p, table.get(p) as number])),
      pid,
      cwd: `/code/worktrees/arroxy-${pid}`,
      say: (line) => {
        lines.push(line);
        heard?.();
      },
      ...own,
    };
    /** Resolves once the process has said something more than `lines` holds now. */
    const says = () =>
      new Promise<void>((r) => {
        const n = lines.length;
        heard = () => {
          if (lines.length > n) r();
        };
      });
    return { w, lines, says, end: () => table.delete(pid) };
  };
  return { ...m, m, proc };
};

/** Whether `p` settles while every waiter reads its state a few dozen times more. */
const settled = async (p: Promise<unknown>): Promise<boolean> => {
  let done = false;
  void p.then(
    () => (done = true),
    () => (done = true),
  );
  for (let i = 0; i < 50 && !done; i++) await new Promise((r) => setImmediate(r));
  return done;
};

test("every package's type check runs in a slot, so pnpm -r and a single package's both wait", () => {
  const root = new URL("..", import.meta.url);
  const scripts = (path: string) =>
    (
      JSON.parse(fs.readFileSync(new URL(path, root), "utf8")) as {
        scripts?: Record<string, string>;
      }
    ).scripts ?? {};
  const unlimited = fs
    .readdirSync(new URL("packages/", root))
    .map((p) => [p, scripts(`packages/${p}/package.json`)["typecheck"]] as const)
    .filter(([, t]) => t !== undefined && !t.startsWith("node ../../scripts/heavy.ts run "));
  expect(unlimited).toEqual([]);
  expect(scripts("package.json")["typecheck"]).toMatch(/^node scripts\/heavy\.ts run /);
});

describe("the heavy-work limit", () => {
  test("runs at most ARROXY_HEAVY_SLOTS jobs at once; the next waits, saying who holds them, and starts, in order, as each is freed", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "2" });
    const [a, b, c, d] = [proc(101), proc(102), proc(103), proc(104)];
    const sa = (await take(a.w, "vitest")) as Slot;
    const sb = (await take(b.w, "typecheck")) as Slot;
    expect(sa).toBeDefined();
    expect(sb).toBeDefined();
    const cSays = c.says();
    const tc = take(c.w, "pnpm land");
    await cSays;
    const td = take(d.w, "gate-tart mac-arm64");
    expect(c.lines[0]).toMatch(
      /pnpm land waits for a heavy-work slot: 2 of 2 taken by vitest in arroxy-101 \(pid 101, .*typecheck in arroxy-102 \(pid 102/,
    );
    expect(await settled(tc)).toBe(false);
    sb.release();
    const sc = (await tc) as Slot;
    expect(sc).toBeDefined();
    expect(await settled(td)).toBe(false);
    sa.release();
    expect(await td).toBeDefined();
  });

  test("a job's children run in its slot, taking none of their own; a child of a freed slot takes one", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const land = proc(201);
    const slot = (await take(land.w, "pnpm land")) as Slot;
    expect(land.w.env[HOLDER]).toBe(slot.ticket);
    const tsc = proc(202, { env: { ...land.w.env } });
    expect(await take(tsc.w, "typecheck")).toBeUndefined();
    const vitest = proc(203, { env: { ...land.w.env } });
    expect(await take(vitest.w, "vitest")).toBeUndefined();
    slot.release();
    const orphan = proc(204, { env: { ...tsc.w.env } });
    expect(await take(orphan.w, "typecheck")).toBeDefined();
  });

  test("a slot whose holder is gone, or whose PID now runs a later process, is free at once", async () => {
    const { proc, table } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const killed = proc(301);
    await take(killed.w, "vitest");
    killed.end();
    const next = proc(302);
    expect(await take(next.w, "vitest")).toBeDefined();
    // Its PID taken again after a reboot: the same number, another start.
    table.set(302, table.get(302)! + 60);
    const after = proc(303);
    expect(await take(after.w, "typecheck")).toBeDefined();
  });

  test("a slot handed to another process stays held while that process runs, and is free when it ends", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const script = proc(401);
    const vm = proc(402);
    const slot = (await take(script.w, "gate-tart mac-arm64")) as Slot;
    slot.pass(402);
    script.end();
    const other = proc(403);
    const waiting = take(other.w, "vitest");
    expect(await settled(waiting)).toBe(false);
    vm.end();
    expect(await waiting).toBeDefined();
  });

  test("a slot handed to a process with a higher PID keeps its place ahead of a ticket of the same number", async () => {
    const { proc, dir } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const script = proc(801);
    const slot = (await take(script.w, "gate-tart mac-arm64")) as Slot;
    // 802 numbered at the same moment as 801: the same number, behind it.
    proc(802);
    fs.writeFileSync(join(dir, "tickets", `1-802-${1_700_000_802}`), "{}");
    proc(90_000);
    slot.pass(90_000);
    expect(status(script.w).map((l) => l.split(" ")[0] + " " + /pid (\d+)/.exec(l)?.[1])).toEqual([
      "holds 90000",
      "waits 802",
    ]);
  });

  test("a job waits while the 1-minute load is over ARROXY_HEAVY_LOAD, saying the load, and starts once it falls", async () => {
    const { proc, m } = mac({ ARROXY_HEAVY_LOAD: "12" });
    m.load = 14.25;
    const p = proc(501);
    const heard = p.says();
    const t = take(p.w, "vitest");
    await heard;
    expect(p.lines[0]).toMatch(/1-minute load average is 14\.3, over 12/);
    expect(await settled(t)).toBe(false);
    m.load = 12;
    expect(await t).toBeDefined();
  });

  test("a taker waits while another numbers its ticket, so both count each other", async () => {
    const { proc, dir } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const numbering = proc(601);
    const flag = join(dir, "choosing", `0-601-${1_700_000_601}`);
    fs.mkdirSync(join(dir, "choosing"), { recursive: true });
    fs.mkdirSync(join(dir, "tickets"), { recursive: true });
    fs.writeFileSync(flag, "");
    const late = proc(602);
    const t = take(late.w, "typecheck");
    expect(await settled(t)).toBe(false);
    // 601 read the tickets before the taker wrote its own: the same number,
    // and the tie goes to the lower PID.
    fs.writeFileSync(join(dir, "tickets", `1-601-${1_700_000_601}`), "{}");
    fs.rmSync(flag);
    expect(await settled(t)).toBe(false);
    numbering.end();
    expect(await t).toBeDefined();
  });

  test.each([
    ["Linux", { platform: "linux" as const }],
    ["Windows", { platform: "win32" as const }],
    ["CI", { env: { CI: "true", ARROXY_HEAVY_SLOTS: "1" } }],
    ["a macOS VM", { inVm: () => true }],
  ])("does nothing on %s: no wait, whatever the slots and the load", async (_, own) => {
    const { proc, m, dir } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    await take(proc(701).w, "vitest");
    m.load = 99;
    const here = proc(702, own);
    expect(await take(here.w, "vitest")).toBeUndefined();
    expect(fs.readdirSync(join(dir, "tickets"))).toHaveLength(1);
  });
});
