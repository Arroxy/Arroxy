// What makes a simulated story play the same way each time: a clock only the
// story moves, chance from its seed, and file calls that answer in the order
// they were made.  All else a core does runs in one thread, so with these
// held the same seed gives the same story to the last write.

import * as fs from "node:fs";
import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { Clock, Duration, Effect, Scheduler } from "effect";
import { fileOps } from "../../src/files.ts";
import { pathOps } from "../../src/host.ts";

/** Numbers from 0 up to 1, the same for the same seed (mulberry32). */
export const chance = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The random bytes the core's ids are made of, while a story plays; a test file puts them in `node:crypto`'s place. */
export const idBytes: { next?: (n: number) => Buffer } = {};

/** Fibers' work, counted, so that a story can wait until none is left. */
const countedScheduler = () => {
  const count = { due: 0, ran: 0 };
  const later = (f: () => void) => {
    count.due++;
    let gone = false;
    const over = () => {
      if (gone) return false;
      gone = true;
      count.due--;
      return true;
    };
    const t = setImmediate(() => {
      if (over()) {
        count.ran++;
        f();
      }
    });
    return () => {
      over();
      clearImmediate(t);
    };
  };
  return { count, scheduler: new Scheduler.MixedScheduler("async", later) };
};

interface Alarm {
  readonly at: number; // microseconds
  readonly n: number;
  readonly ring: () => void;
}

// Each file call the core makes, done at once: its promise is kept by the time
// it is asked for, so two calls end in the order they began.
// Calls `changed` after each that changes what the drive holds.
const atOnce = (changed: () => void) => {
  const p = fs.promises as unknown as Record<string, unknown>;
  const was = new Map<string, unknown>();
  const put = (name: string, f: (...a: ReadonlyArray<any>) => unknown) => {
    was.set(name, p[name]);
    p[name] = async (...a: ReadonlyArray<unknown>) => f(...a);
  };
  const sync = fs as unknown as Record<string, (...a: ReadonlyArray<unknown>) => unknown>;
  for (const name of [
    ..."access chmod link lstat mkdir mkdtemp readdir readlink realpath rename rm rmdir".split(" "),
    ..."stat statfs truncate writeFile readFile unlink utimes copyFile".split(" "),
  ])
    put(name, (...a) => {
      const answer = sync[`${name}Sync`]!(...a);
      if (/^(?:link|rename|rm|rmdir|truncate|writeFile|unlink|copyFile)$/.test(name)) changed();
      return answer;
    });
  put("open", (file: string, flags?: string, mode?: number) => {
    const fd = fs.openSync(file, flags ?? "r", mode);
    return {
      fd,
      stat: async (o?: never) => fs.fstatSync(fd, o),
      // Nothing here outlives the machine, so a flush has nothing to do.
      sync: async () => {},
      datasync: async () => {},
      truncate: async (n?: number) => fs.ftruncateSync(fd, n),
      read: async (b: Buffer, off: number, len: number, at: number | null) => ({
        bytesRead: fs.readSync(fd, b, off, len, at),
        buffer: b,
      }),
      write: async (b: Buffer, off?: number, len?: number, at?: number | null) => ({
        bytesWritten: fs.writeSync(fd, b, off, len, at),
        buffer: b,
      }),
      writeFile: async (text: string) => fs.writeFileSync(fd, text),
      readFile: async (o?: never) => fs.readFileSync(fd, o),
      close: async () => fs.closeSync(fd),
    };
  });
  // Whoever imported one by its name, as the downloaders' adapters do, calls these too.
  syncBuiltinESMExports();
  const ops = { hash: fileOps.hash, copy: fileOps.copy, pause: fileOps.pause };
  fileOps.hash = async (file, _alive, digest = "sha256") =>
    createHash(digest)
      .update(fs.readFileSync(file))
      .digest(digest === "sha512" ? "base64" : "hex");
  fileOps.copy = async (from: string, dest: string) => {
    fs.copyFileSync(from, dest);
    changed();
  };
  return () => {
    for (const [name, f] of was) p[name] = f;
    syncBuiltinESMExports();
    Object.assign(fileOps, ops);
  };
};

// Each write the database keeps, as it is kept: a crash can come between any two.
const onKept = (f: () => void) => {
  const proto = DatabaseSync.prototype;
  const { prepare } = proto;
  proto.prepare = function (this: DatabaseSync, ...a: Parameters<typeof prepare>) {
    const statement = prepare.apply(this, a);
    if (!/^\s*(INSERT|UPDATE|DELETE|REPLACE|WITH|COMMIT)\b/i.test(a[0])) return statement;
    for (const name of ["all", "run", "get"] as const) {
      const real = statement[name].bind(statement) as (...x: ReadonlyArray<unknown>) => unknown;
      Object.assign(statement, {
        [name]: (...x: ReadonlyArray<unknown>) => {
          const answer = real(...x);
          if (!this.isTransaction) f();
          return answer;
        },
      });
    }
    return statement;
  };
  return () => void (proto.prepare = prepare);
};

/** One seed's still world: what is held is given back by `restore`. */
export const makeStill = (seed: number, startAt: number) => {
  const { count, scheduler } = countedScheduler();
  let now = startAt;
  let n = 0;
  const alarms: Array<Alarm> = [];
  const alarm = (ms: number, ring: () => void) => {
    const a: Alarm = { at: now + Math.max(0, Math.round(ms * 1000)), n: n++, ring };
    const i = alarms.findIndex((b) => b.at > a.at);
    if (i === -1) alarms.push(a);
    else alarms.splice(i, 0, a);
    return () => {
      const at = alarms.indexOf(a);
      if (at !== -1) alarms.splice(at, 1);
    };
  };
  let rung = 0;
  const ring = () => {
    rung++;
    alarms.shift()!.ring();
  };
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => Math.floor(now / 1000),
    currentTimeMillis: Effect.sync(() => Math.floor(now / 1000)),
    currentTimeNanosUnsafe: () => BigInt(now) * 1000n,
    currentTimeNanos: Effect.sync(() => BigInt(now) * 1000n),
    monotonicTimeNanosUnsafe: () => BigInt(now) * 1000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(now) * 1000n),
    sleep: (d) => {
      const ms = Duration.toMillis(d);
      return ms === Infinity
        ? Effect.never
        : Effect.callback<void>((resume) => {
            const off = alarm(ms, () => resume(Effect.void));
            return Effect.sync(off);
          });
    },
  };
  const ids = chance(seed ^ 0x1d5);
  idBytes.next = (len) => Buffer.from(Array.from({ length: len }, () => Math.floor(ids() * 256)));
  const random = Math.random;
  Math.random = chance(seed ^ 0xa11);
  const timer = pathOps.timer;
  pathOps.timer = alarm;
  let kept = 0;
  let changed = 0;
  let strike: { readonly at: number; readonly f: () => void; readonly files: boolean } | undefined;
  const strikes = (isFile: boolean) => {
    if (isFile) changed++;
    else kept++;
    if (strike === undefined || (isFile && !strike.files)) return;
    if (kept + (strike.files ? changed : 0) !== strike.at) return;
    const { f } = strike;
    strike = undefined;
    halted = true;
    f();
  };
  const files = atOnce(() => strikes(true));
  const writes = onKept(() => strikes(false));
  // Set once struck: time stands still from then on.
  let halted = false;
  fileOps.pause = (ms) => new Promise((done) => void alarm(ms, done));
  // Work under way that takes real time.
  let real = 0;
  /** `work`, which takes real time, such as a file call this holds no hand over: no time passes until it is done. */
  const awaited = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      real++;
      return Effect.ensuring(
        work,
        Effect.sync(() => void real--),
      );
    });
  /** Waits until nothing is left to do before time moves on. */
  const settled = Effect.promise(async () => {
    const turn = () => new Promise<void>((next) => setImmediate(next));
    // A promise kept in one turn may start a fiber's work in the next.
    for (let quiet = 0, turns = 0; quiet < 3; turns++) {
      const ran = count.ran;
      do await turn();
      while (real > 0);
      quiet = count.due === 0 && count.ran === ran ? quiet + 1 : 0;
      if (turns > 3_000) throw new Error("the core never came to rest while time stood still");
    }
  });
  /** Lets the work go on for `n` turns, wherever that leaves it. */
  const turns = (n: number) =>
    Effect.promise(async () => {
      for (let i = 0; i < n; i++) await new Promise<void>((next) => setImmediate(next));
    });
  return {
    clock,
    scheduler,
    settled,
    awaited,
    turns,
    /** Calls `f` as the `n`th write from now is kept, or, with `files`, a file changed, before anything else runs, and stops the clock. */
    strikeAt: (n: number, f: () => void, files = false) => {
      strike = { at: kept + (files ? changed : 0) + n, f, files };
    },
    /** How many writes the database kept and files were changed so far. */
    changes: () => kept + changed,
    /** Whether it struck since last asked, which lets the clock go on. */
    struck: () => {
      const was = halted;
      halted = false;
      return was;
    },
    /** How much work was done so far, what a timer set off at once included: the same number twice, and nothing ran between. */
    work: () => count.ran + rung,
    /** Moves time on to the next thing due, if it is within `ms`, and sets it off without waiting for what it does. */
    next: (ms: number) =>
      Effect.gen(function* () {
        yield* settled;
        const due = alarms[0]?.at ?? Infinity;
        if (due > now + ms * 1000) return;
        now = Math.max(now, due);
        while (alarms.length > 0 && alarms[0]!.at <= now) ring();
      }),
    now: () => now,
    /** Moves time on by `ms`, stopping at each thing due on the way until all it set off is done. */
    pass: (ms: number) =>
      Effect.gen(function* () {
        const until = now + Math.round(ms * 1000);
        yield* settled;
        while (!halted && alarms.length > 0 && alarms[0]!.at <= until) {
          now = Math.max(now, alarms[0]!.at);
          while (alarms.length > 0 && alarms[0]!.at <= now) ring();
          yield* settled;
        }
        if (!halted) now = until;
      }),
    restore: () => {
      files();
      writes();
      Math.random = random;
      pathOps.timer = timer;
      delete idBytes.next;
    },
  };
};
export type Still = ReturnType<typeof makeStill>;
