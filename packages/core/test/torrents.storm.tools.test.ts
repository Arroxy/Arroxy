// Torrents by the real aria2-next, each side started as the daemon starts it: files of
// the test's own go from one to the other, which is told where the first one is.

import { createCipheriv, createHash, randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schedule } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { goesWithout, unpackDevTool } from "@arroxy/dev/tools";
import { aria2Swarm } from "@arroxy/engine-aria2/swarm";
import type { FilePriority } from "@arroxy/engine/swarm";
import type { ToolRef } from "@arroxy/engine/values";
import { spawnerWith } from "../../engine-ytdlp/test/tools.ts";
import { ben } from "./torrents.fake.ts";
import { setupWith } from "./torrents.lab.ts";

const without = goesWithout("aria2-next");
let tool: ToolRef;

beforeAll(async () => {
  tool = await unpackDevTool("aria2-next", tempFolder("aria2-next"));
});

const freePort = Effect.promise(
  () =>
    new Promise<number>((done) => {
      const s = net.createServer();
      s.listen(0, "127.0.0.1", () => {
        const { port } = s.address() as net.AddressInfo;
        s.close(() => done(port));
      });
    }),
);

// The same each time for a seed.
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const PIECE = 64 * 1024;
// Small ones lie in one piece with their neighbours, which a program writes apart from
// them while those are off.
const SIZES = [1, 700, 300_000, 16_385, 20, 3_000_000, 65_536, 1_400, 900_000, 5, 0, 40_000];
/**
 * A torrent of files that hold what no other does, and those files.  Its name is no other's
 * either: each side says on the home network what it has, where another machine may run this too.
 */
const made = (of: string, seed: number) => {
  const name = `${of} ${randomUUID()}`;
  const cipher = createCipheriv(
    "aes-128-ctr",
    createHash("md5").update(`${seed}`).digest(),
    Buffer.alloc(16),
  );
  const files = new Map(
    SIZES.map((size, i) => [`part ${i % 3}/${i}.bin`, cipher.update(Buffer.alloc(size))]),
  );
  const all = Buffer.concat([...files.values()]);
  const pieces = Buffer.concat(
    Array.from({ length: Math.ceil(all.length / PIECE) }, (_, i) =>
      createHash("sha1")
        .update(all.subarray(i * PIECE, (i + 1) * PIECE))
        .digest(),
    ),
  );
  const info = {
    name,
    "piece length": PIECE,
    pieces,
    files: [...files].map(([p, b]) => ({ length: b.length, path: p.split("/") })),
  };
  const v1 = createHash("sha1").update(ben(info)).digest("hex");
  return {
    name,
    files,
    bytes: new Uint8Array(ben({ info })),
    link: `magnet:?xt=urn:btih:${v1}`,
  };
};
type Made = ReturnType<typeof made>;

/** One Arroxy's torrents, which look for others on no more than the home network. */
const arroxyAt = (root?: string, from?: number) =>
  Effect.gen(function* () {
    const began: Array<ChildProcess> = [];
    const port = yield* freePort;
    const lab = yield* setupWith({
      tool,
      ...(root === undefined ? {} : { root }),
      program: aria2Swarm,
      spawner: spawnerWith((p) => void began.push(p)),
    });
    for (const [key, value] of [
      ["incoming_port", port],
      ["torrents.home_network", true],
      ["torrents.dht", false],
      ["torrents.peer_exchange", false],
      ["torrents.ask_router", false],
      ["torrents.downloading", 200],
      ["torrents.uploads", 400],
      ["torrents.connections", 1000],
    ] as const)
      if (root === undefined || key === "incoming_port") yield* lab.set(key, value);
    const { torrents } = lab.started;
    const folder = path.join(lab.root, "in");
    // Again and again, as the program forgets it where it begins a torrent anew.  No tracker
    // does: those on this computer are never asked.
    if (from !== undefined)
      yield* torrents.list.pipe(
        Effect.flatMap((all) =>
          Effect.forEach(all, ({ id }) =>
            Effect.ignore(
              torrents.ofRunning(id, undefined, (s) => s.addPeers(id, [`127.0.0.1:${from}`])),
            ),
          ),
        ),
        Effect.ignore,
        Effect.repeat(Schedule.spaced("1 second")),
        Effect.forkScoped,
      );
    /** Which of the torrent's wanted files aren't what they are to be. */
    const wrong = (t: Made, wanted: ReadonlyArray<FilePriority> = []) =>
      [...t.files].flatMap(([p, b], i) => {
        const file = path.join(folder, t.name, p);
        return wanted[i] === "off" || (fs.existsSync(file) && fs.readFileSync(file).equals(b))
          ? []
          : [`${p}: ${fs.existsSync(file) ? fs.statSync(file).size : "not there"} of ${b.length}`];
      });
    const finished = (id: string) =>
      Effect.gen(function* () {
        for (let i = 0; i < 900; i++) {
          const t = yield* torrents.get(id);
          if (t?.stage === "finished") return;
          yield* Effect.sleep("100 millis");
        }
        const t = yield* torrents.get(id);
        return yield* Effect.die(
          new Error(`never finished: ${JSON.stringify([t, torrents.now(id)])}`),
        );
      });
    /** Shares what it has already. */
    const shares = (t: Made) =>
      Effect.gen(function* () {
        for (const [p, b] of t.files) {
          const file = path.join(folder, t.name, p);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, b);
        }
        const { id } = yield* torrents.add({
          given: { _tag: "file", bytes: t.bytes },
          folder,
          there: true,
          rule: { _tag: "ever" },
        });
        yield* finished(id);
        return id;
      });
    return { ...lab, port, torrents, folder, began, wrong, finished, shares };
  });

const MANY = 48;
const PHASES = [150, 150, 150];
const counts: { [what: string]: number } = {};
const bump = (what: string) => void (counts[what] = (counts[what] ?? 0) + 1);
const wrong: Array<unknown> = [];

describe.skipIf(without)("a storm on torrents", () => {
  it.live(
    "whatever is done to them, and however the program and Arroxy end, what is called finished is",
    () =>
      Effect.gen(function* () {
        const began = Date.now();
        const secs = () => Math.round((Date.now() - began) / 1000);
        const a = yield* arroxyAt();
        const all = Array.from({ length: MANY }, (_, k) => {
          const t = made(`Storm ${k}`, k + 1);
          return {
            t,
            r: random(1000 + k),
            id: "",
            did: [] as Array<string>,
            wanted: SIZES.map((): FilePriority => "normal"),
          };
        });
        type One = (typeof all)[number];
        yield* Effect.forEach(all, (o) => a.shares(o.t), { concurrency: 8, discard: true });
        console.log(`${secs()} s: ${MANY} are shared`);
        let b = yield* arroxyAt(undefined, a.port);
        const { root } = b;
        const folders = [b.folder, path.join(root, "else")];
        fs.mkdirSync(folders[1]!);
        const ok = (what: string, e: Effect.Effect<unknown, unknown>) =>
          Effect.map(Effect.exit(e), (x) => {
            bump(what);
            if (x._tag === "Failure") {
              bump(`${what} refused`);
              if ((counts[`${what} refused`] ?? 0) < 4)
                console.log(what, JSON.stringify(x.cause).slice(0, 300));
            }
          });
        // Of one that is called finished and lies still.
        const holds = (o: One, when: string) =>
          Effect.gen(function* () {
            const is = yield* b.torrents.get(o.id);
            if (is === undefined || is.stage !== "finished" || is.moving !== undefined) return;
            const at = (yield* b.torrents.at(o.id))!;
            const placed = new Map((yield* b.torrents.files(o.id)).map((f) => [f.n, f]));
            const bad = [...o.t.files].flatMap(([p, bytes], i) => {
              if (o.wanted[i] === "off") return [];
              const file = path.join(at, placed.get(i)!.name);
              if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return [];
              return [
                `${p}: ${fs.existsSync(file) ? fs.statSync(file).size : "none"}/${bytes.length}`,
              ];
            });
            const then = yield* b.torrents.get(o.id);
            if (
              then?.stage !== "finished" ||
              then.folder !== is.folder ||
              then.moving !== undefined
            )
              return bump("changed as it was read");
            bump("finished right");
            if (bad.length === 0) return;
            bump("WRONG");
            if (counts["WRONG"]! <= 25)
              console.log(
                "WRONG",
                JSON.stringify({
                  at: secs(),
                  when,
                  name: o.t.name,
                  bad,
                  did: o.did.slice(-10),
                  wanted: o.wanted.map((x) => x[0]).join(""),
                  is,
                  beside: fs.existsSync(path.join(is.folder, o.t.name))
                    ? fs.readdirSync(path.join(is.folder, o.t.name), { recursive: true })
                    : "no folder",
                  else: folders.map((f) => fs.existsSync(path.join(f, o.t.name))),
                }),
              );
            wrong.push({
              at: secs(),
              when,
              name: o.t.name,
              bad,
              did: o.did.slice(-8),
              now: b.torrents.now(o.id),
            });
          });
        const needs = (o: One) =>
          Effect.gen(function* () {
            const is = yield* b.torrents.get(o.id);
            if (is?.needs === undefined) return;
            bump(`needs ${is.needs.code}${is.needs.until === undefined ? ", a person" : ""}`);
            if (is.needs.until !== undefined) return;
            const { needs } = is;
            const files = "files" in needs ? (needs.files as ReadonlyArray<number>) : [];
            const at = yield* b.torrents.at(o.id);
            const placed = new Map((yield* b.torrents.files(o.id)).map((f) => [f.n, f]));
            const all = [...o.t.files.values()];
            const same = files.filter((n) => {
              const file = path.join(at ?? "", placed.get(n)!.name);
              return fs.existsSync(file) && fs.readFileSync(file).equals(all[n]!);
            });
            bump(files.length === same.length ? "false alarm" : "true alarm");
            if ((counts["told of a person's"] ?? 0) < 25) {
              bump("told of a person's");
              console.log(
                "NEEDS",
                JSON.stringify({
                  at: secs(),
                  name: o.t.name,
                  stage: is.stage,
                  done: is.done,
                  needs,
                  same,
                  placed: [...placed.values()].map(
                    (f) =>
                      `${f.n}${f.priority[0]}${f.made ? "m" : ""}${f.whole ? "w" : ""}${f.theirs ? "t" : ""}`,
                  ),
                  did: o.did.slice(-10),
                }),
              );
            }
            if (needs.code === "changed" || needs.code === "gone") {
              yield* b.torrents.downloadAgain(o.id);
              return;
            }
            yield* b.torrents.resume([o.id]);
          });
        const addIt = (o: One) =>
          Effect.gen(function* () {
            o.wanted = SIZES.map(() => "normal");
            const { id } = yield* b.torrents.add({
              given: { _tag: "file", bytes: o.t.bytes },
              folder: folders[0]!,
            });
            o.id = id;
            yield* b.torrents.tune(id, { down: 150_000 + Math.floor(o.r() * 1_500_000) });
          });
        const turn = (o: One) =>
          Effect.gen(function* () {
            const { r } = o;
            const wait = (most: number) => Effect.sleep(Math.floor(r() * most));
            const is = r();
            const did = (what: string) => void o.did.push(`${secs()} ${what}`);
            if (is < 0.35) {
              for (let n = r() < 0.5 ? 2 : 1; n > 0; n--) {
                const p = SIZES.map((): FilePriority =>
                  r() < 0.4 ? "off" : r() < 0.2 ? "top" : "normal",
                );
                if (!p.some((x) => x !== "off")) p[1] = "normal";
                o.wanted = p;
                did(`switched ${p.map((x) => x[0]).join("")}`);
                yield* ok(
                  "switched",
                  b.torrents.prefer(
                    o.id,
                    p.map((x, i) => [i, x] as const),
                  ),
                );
                if (n > 1) yield* wait(600);
              }
            } else if (is < 0.55) {
              did("paused");
              yield* ok("paused", b.torrents.pause([o.id]));
              yield* wait(2000);
              yield* ok("resumed", b.torrents.resume([o.id]));
            } else if (is < 0.63) {
              did("removed");
              yield* ok("removed", b.torrents.remove([o.id], "for_good"));
              for (let n = 0; (yield* b.torrents.get(o.id)) !== undefined; n++) {
                if (n === 300) bump("SLOWLY REMOVED");
                yield* Effect.sleep("100 millis");
              }
              const left = folders.filter((f) => fs.existsSync(path.join(f, o.t.name)));
              if (left.length > 0) {
                bump("left behind");
                if (counts["left behind"]! <= 10)
                  console.log(
                    "LEFT",
                    JSON.stringify({
                      at: secs(),
                      left,
                      in: left.map((f) =>
                        fs.readdirSync(path.join(f, o.t.name), { recursive: true }),
                      ),
                      did: o.did.slice(-10),
                    }),
                  );
              }
              yield* addIt(o);
            } else if (is < 0.7) {
              did("checked");
              yield* ok("checked", b.torrents.check(o.id));
            } else if (is < 0.8) {
              const to = folders[r() < 0.5 ? 0 : 1]!;
              did(`moved to ${path.basename(to)}`);
              yield* ok("moved", b.torrents.move(o.id, to));
            } else
              for (let n = 0; n < 200; n++) {
                if ((yield* b.torrents.get(o.id))?.stage === "finished") break;
                yield* Effect.sleep("200 millis");
              }
            yield* holds(o, is.toFixed(2));
            yield* wait(3000);
            yield* holds(o, `${is.toFixed(2)} later`);
            yield* needs(o);
          });
        yield* Effect.forEach(all, addIt, { discard: true });
        for (const [n, long] of PHASES.entries()) {
          const until = Date.now() + long * 1000;
          yield* Effect.raceFirst(
            Effect.forEach(
              all,
              (o) =>
                Effect.gen(function* () {
                  while (Date.now() < until) yield* turn(o);
                }),
              { concurrency: "unbounded", discard: true },
            ),
            Effect.gen(function* () {
              for (;;) {
                yield* Effect.sleep("45 seconds");
                bump("program killed");
                b.began.at(-1)?.kill("SIGKILL");
              }
            }),
          );
          bump(`programs begun in phase ${n}`);
          counts[`programs begun in phase ${n}`] = b.began.length;
          // Arroxy ends in the middle of it: once killed with its program, as far as a test can.
          if (n % 2 === 0) b.began.at(-1)?.kill("SIGKILL");
          yield* b.stop;
          bump("Arroxy began again");
          b = yield* arroxyAt(root, a.port);
          console.log(`${secs()} s: phase ${n} is over`, JSON.stringify(counts));
        }
        // Then all of it, let be.
        const from = Date.now();
        const never = yield* Effect.forEach(
          all,
          (o) =>
            Effect.gen(function* () {
              o.wanted = SIZES.map(() => "normal");
              yield* ok(
                "switched",
                b.torrents.prefer(
                  o.id,
                  SIZES.map((_, i) => [i, "normal"] as const),
                ),
              );
              yield* b.torrents.tune(o.id, {});
              yield* b.torrents.resume([o.id]);
              while (Date.now() - from < 420_000) {
                const is = yield* b.torrents.get(o.id);
                if (is?.stage === "finished" && is.moving === undefined) {
                  const took = (Date.now() - from) / 1000;
                  if (took > 150) bump("waited over 150 s");
                  counts["longest wait, s"] = Math.max(
                    counts["longest wait, s"] ?? 0,
                    Math.round(took),
                  );
                  yield* holds(o, "end");
                  return [];
                }
                if (is?.needs !== undefined && is.needs.until === undefined) yield* needs(o);
                yield* Effect.sleep("500 millis");
              }
              return [
                {
                  is: yield* b.torrents.get(o.id),
                  now: b.torrents.now(o.id),
                  did: o.did.slice(-8),
                },
              ];
            }),
          { concurrency: "unbounded" },
        );
        // The one who shares lost nothing by it.
        const harmed = all.filter((o) => a.wrong(o.t).length > 0).map((o) => o.t.name);
        const beside = all.flatMap((o) =>
          folders.flatMap((f) => {
            const at = path.join(f, o.t.name);
            return fs.existsSync(at) ? fs.readdirSync(at).filter((x) => x.startsWith(".")) : [];
          }),
        );
        console.log(`${secs()} s: THE END`, JSON.stringify({ ...counts, beside: beside.length }));
        expect({ wrong, never: never.flat(), harmed }).toEqual({
          wrong: [],
          never: [],
          harmed: [],
        });
      }),
    1_500_000,
  );
});
