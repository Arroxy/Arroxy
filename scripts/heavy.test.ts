import * as fs from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { HOLDER, OPT_IN, status, take, type Slot, type World } from "./heavy.ts";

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
  const cpu = new Map<number, { parent: number; cpu: number }>();
  const m = { dir, table, cpu, load: 0, memory: 80, clock: 0 };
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
      memory: () => m.memory,
      now: () => m.clock,
      sleep: async (ms) => {
        m.clock += ms;
        await new Promise((r) => setImmediate(r));
      },
      starts: (pids) =>
        new Map(pids.filter((p) => table.has(p)).map((p) => [p, table.get(p) as number])),
      processes: () => cpu,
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

/** For a process whose waiting leaves the clock where the test put it. */
const stands: Partial<World> = { sleep: () => new Promise((r) => setImmediate(r)) };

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

test("every package's type check is scripts/typecheck.ts, which takes half a slot, and the root's runs them all in one", () => {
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
    .filter(([, t]) => t !== undefined && t !== "node ../../scripts/typecheck.ts");
  expect(unlimited).toEqual([]);
  expect(scripts("package.json")["typecheck"]).toMatch(/^node scripts\/heavy\.ts run /);
});

describe("the heavy-work limit", () => {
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

  test("a small job takes half a slot: two share one, and a whole job waits for both", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const one = await take(proc(301).w, "typecheck", { small: true });
    const two = await take(proc(302).w, "typecheck", { small: true });
    const whole = take(proc(303).w, "vitest");
    const third = take(proc(304).w, "typecheck", { small: true });
    one?.release();
    expect(await settled(whole)).toBe(false);
    // Half a slot is free, and the small job behind the whole one leaves it.
    expect(await settled(third)).toBe(false);
    two?.release();
    (await whole)?.release();
    expect(await third).toBeDefined();
  });

  test("a job that goes first passes those that wait, never one that runs", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const runs = await take(proc(401).w, "vitest");
    const waits = take(proc(402).w, "vitest");
    expect(await settled(waits)).toBe(false);
    const release = proc(403);
    const first = take(release.w, "release", { first: true });
    expect(await settled(first)).toBe(false);
    expect(status(release.w).map((l) => l.split(" ")[0] + " " + /pid (\d+)/.exec(l)?.[1])).toEqual([
      "waits 403",
      "holds 401",
      "waits 402",
    ]);
    runs?.release();
    const held = await first;
    expect(await settled(waits)).toBe(false);
    held?.release();
    expect(await waits).toBeDefined();
  });

  test("a timing run runs alone: it waits for a small job that runs, and a small one behind it waits for its end", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "2" });
    const small = await take(proc(461, stands).w, "typecheck", { small: true });
    const timing = take(proc(462, stands).w, "5,000 rows", { timing: true });
    const behind = take(proc(463, stands).w, "typecheck", { small: true });
    expect(await settled(timing)).toBe(false);
    small?.release();
    const alone = await timing;
    expect(await settled(behind)).toBe(false);
    alone?.release();
    expect(await behind).toBeDefined();
  });

  test.each([{ first: false }, { first: true }])(
    "a timing run stuck behind a job that runs for long lets the others past until that job ends, and then comes before them (it asked to go first: $first)",
    async ({ first }) => {
      const { proc, m } = mac({ ARROXY_HEAVY_SLOTS: "2" });
      const long = await take(proc(511, stands).w, "virtual machine");
      m.clock += 1_000;
      const timing = take(proc(512, stands).w, "5,000 rows", { timing: true, first });
      const one = take(proc(513, stands).w, "vitest");
      expect(await settled(one)).toBe(false);
      m.clock += 10 * 60_000;
      const past = await one;
      expect(await settled(timing)).toBe(false);
      // However long that one runs, only the machine lets others past.
      const next = take(proc(514, stands).w, "vitest");
      m.clock += 10 * 60_000;
      long?.release();
      expect(await settled(Promise.race([timing, next]))).toBe(false);
      past?.release();
      const alone = await timing;
      expect(await settled(next)).toBe(false);
      alone?.release();
      expect(await next).toBeDefined();
    },
  );

  test("three short jobs pass one that waits, and a fourth only once that has started", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const runs = await take(proc(471).w, "vitest");
    const waits = take(proc(472).w, "vitest");
    expect(await settled(waits)).toBe(false);
    const started: Array<Slot> = [];
    const short = [473, 474, 475, 476].map(async (pid) => {
      const slot = await take(proc(pid).w, "lint", { short: true });
      if (slot) started.push(slot);
    });
    expect(await settled(Promise.race(short))).toBe(false);
    runs?.release();
    // Half a slot each: two run beside each other, then the third.
    expect(await settled(waits)).toBe(false);
    expect(started).toHaveLength(2);
    for (const slot of started.splice(0)) slot.release();
    expect(await settled(waits)).toBe(false);
    expect(started).toHaveLength(1);
    started.pop()?.release();
    const whole = await waits;
    expect(await settled(Promise.all(short))).toBe(false);
    expect(started).toHaveLength(0);
    whole?.release();
    await Promise.all(short);
  });

  test("a short job passes none that goes first, though it came before it", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const runs = await take(proc(491).w, "vitest");
    const waits = take(proc(492).w, "vitest");
    const short = take(proc(493).w, "lint", { short: true });
    expect(await settled(short)).toBe(false);
    const release = take(proc(494).w, "release", { first: true });
    expect(await settled(release)).toBe(false);
    runs?.release();
    const first = await release;
    expect(await settled(short)).toBe(false);
    first?.release();
    // Then it may pass the one that waits, or not.
    await Promise.all([short, waits].map(async (job) => (await job)?.release()));
  });

  test("status names a job that did no work for ten minutes, and not one whose child's child works", async () => {
    const { proc, m } = mac();
    const hangs = proc(481);
    await take(hangs.w, "hangs", { small: true });
    await take(proc(482).w, "works", { small: true });
    m.cpu.set(481, { parent: 1, cpu: 5 });
    m.cpu.set(482, { parent: 1, cpu: 5 });
    m.cpu.set(1482, { parent: 482, cpu: 0 });
    for (let minute = 0; minute <= 11; minute++) {
      m.clock = minute * 60_000;
      m.cpu.set(2482, { parent: 1482, cpu: minute * 3 });
      status(hangs.w);
    }
    expect(status(hangs.w).map((l) => /no work for \d+ min/.exec(l)?.[0])).toEqual([
      "no work for 11 min",
      undefined,
    ]);
  });

  test("two days on, a job that runs still counts as running, its slot handed on or not, and the mark of one that ended is gone", async () => {
    const { m, proc, dir } = mac();
    const small = { small: true };
    await take(proc(421).w, "sandbox", small);
    const boots = (await take(proc(422).w, "VM", small)) as Slot;
    proc(423);
    boots.pass(423);
    const ended = proc(424);
    await take(ended.w, "sandbox", small);
    ended.end();
    m.clock = Date.now() + 2 * 24 * 60 * 60_000;
    const next = proc(425);
    await take(next.w, "vitest", small);
    expect(status(next.w).map((l) => l.split(" ")[0] + " " + /pid (\d+)/.exec(l)?.[1])).toEqual([
      "holds 421",
      "holds 423",
      "holds 425",
    ]);
    expect(fs.readdirSync(join(dir, "running"))).toHaveLength(3);
  });

  test("a job about to start gives way to one that goes first and came in as it looked, so both never run", async () => {
    const { proc, dir } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const release = proc(412);
    const ticket = join(dir, "tickets", `9-412-${1_700_000_412}`);
    let came = false;
    const late = proc(411, {
      // Read after the tickets, before the job starts.
      load: () => {
        if (!came) fs.writeFileSync(ticket, JSON.stringify({ halves: 2, first: true }));
        came = true;
        return 0;
      },
    });
    const t = take(late.w, "vitest");
    expect(await settled(t)).toBe(false);
    release.end();
    expect(await t).toBeDefined();
  });

  test("a job waits behind no younger one, so jobs with more slots of their own that start behind it never keep it waiting", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const runs = await take(proc(431).w, "vitest");
    const waits = take(proc(432).w, "vitest");
    expect(await settled(waits)).toBe(false);
    const more = proc(433, { env: { ARROXY_HEAVY_SLOTS: "30" } });
    expect(await take(more.w, "pnpm land")).toBeDefined();
    runs?.release();
    expect(await waits).toBeDefined();
  });

  test("a job that waited for the load counts every job that runs once one that goes first has passed it", async () => {
    const { proc, m } = mac({ ARROXY_HEAVY_SLOTS: "2", ARROXY_HEAVY_LOAD: "18" });
    m.load = 19;
    const waits = take(proc(451).w, "vitest");
    expect(await settled(waits)).toBe(false);
    // The load falls for one that looks just then, and is up again.
    const beside = await take(proc(452, { load: () => 17 }).w, "vitest");
    const first = await take(proc(453, { load: () => 17 }).w, "release", { first: true });
    m.load = 0;
    expect(await settled(waits)).toBe(false);
    beside?.release();
    expect(await waits).toBeDefined();
    first?.release();
  });

  test("a slot handed on as another reads the line still counts as running, so a job that goes first waits for it", async () => {
    const { proc } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const script = proc(441);
    const slot = (await take(script.w, "a VM")) as Slot;
    const vm = proc(442);
    let handed = false;
    const reader = proc(443);
    const starts = reader.w.starts;
    const reads = proc(444, {
      // The tickets are listed; before their holders are looked up, the script
      // hands its slot on and ends.
      starts: (pids) => {
        if (!handed && pids.includes(441)) {
          handed = true;
          slot.pass(442);
          script.end();
        }
        return starts(pids);
      },
    });
    const first = take(reads.w, "release", { first: true });
    expect(await settled(first)).toBe(false);
    expect(handed).toBe(true);
    vm.end();
    expect(await first).toBeDefined();
  });

  test("behind a ticket of a checkout that knows no sizes, a job that goes first keeps its place, so neither waits for the other", async () => {
    const { proc, dir } = mac({ ARROXY_HEAVY_SLOTS: "1" });
    const small = await take(proc(421).w, "typecheck", { small: true });
    const old = proc(422);
    fs.writeFileSync(join(dir, "tickets", `2-422-${1_700_000_422}`), "{}");
    const first = take(proc(423).w, "release", { first: true });
    small?.release();
    expect(await settled(first)).toBe(false);
    old.end();
    expect(await first).toBeDefined();
  });

  test.each([
    [
      "the 1-minute load is over ARROXY_HEAVY_LOAD",
      { load: 14.25 },
      /1-minute load average is 14\.3, over 12/,
      { load: 12 },
    ],
    [
      "less memory is available than ARROXY_HEAVY_MEMORY",
      { memory: 9 },
      /9% of it is available, under 15%/,
      { memory: 15 },
    ],
  ])(
    "a job waits while %s, saying so, and starts once that is over",
    async (_, bad, said, good) => {
      const { proc, m } = mac({ ARROXY_HEAVY_LOAD: "12", ARROXY_HEAVY_MEMORY: "15" });
      Object.assign(m, bad);
      const p = proc(501);
      const heard = p.says();
      const t = take(p.w, "vitest");
      await heard;
      expect(p.lines[0]).toMatch(said);
      expect(await settled(t)).toBe(false);
      Object.assign(m, good);
      expect(await t).toBeDefined();
    },
  );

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
    ["a macOS VM", { inVm: () => true }],
  ])(
    "holds on %s whose folder has the machine's opt-in, as on a Mac, but never in CI",
    async (_, own) => {
      const { proc, dir } = mac({ ARROXY_HEAVY_SLOTS: "1" });
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(join(dir, OPT_IN), "");
      const held = await take(proc(701, own).w, "vitest");
      const waits = take(proc(702, own).w, "vitest");
      expect(await settled(waits)).toBe(false);
      held?.release();
      (await waits)?.release();
      const ci = proc(703, { ...own, env: { CI: "true", ARROXY_HEAVY_SLOTS: "1" } });
      expect(await take(ci.w, "vitest")).toBeUndefined();
    },
  );
});
