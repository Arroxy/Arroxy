// Torrent files of a test's own, and a program in place of the torrent program:
// it does what a test says, when it says so, and notes where it is asked for what
// `swarm.ts` rules out.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Deferred, Effect } from "effect";
import {
  type Compared,
  type PeerNow,
  type Swarm,
  SwarmFailed,
  type SwarmProgram,
  type Torrent,
  type TorrentReading,
  type TorrentTuning,
  type TrackerNow,
} from "@arroxy/engine/swarm";
import { readTorrent } from "@arroxy/engine/torrentFile";

// ---- Torrent files.

type Ben = string | number | Uint8Array | ReadonlyArray<Ben> | { readonly [k: string]: Ben };
export const ben = (v: Ben): Buffer => {
  if (typeof v === "number") return Buffer.from(`i${v}e`);
  if (typeof v === "string") return ben(Buffer.from(v));
  if (v instanceof Uint8Array) return Buffer.concat([Buffer.from(`${v.length}:`), v]);
  if (Array.isArray(v)) return Buffer.concat([Buffer.from("l"), ...v.map(ben), Buffer.from("e")]);
  return Buffer.concat([
    Buffer.from("d"),
    ...Object.entries(v)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([k, x]) => [ben(k), ben(x as Ben)]),
    Buffer.from("e"),
  ]);
};
const PIECE = 16_384;
export const infoOf = (name: string, files: Record<string, number>, isPrivate = false): Ben => {
  const size = Object.values(files).reduce((a, b) => a + b, 0);
  const pieces = Buffer.concat(
    Array.from({ length: Math.ceil(size / PIECE) }, (_, i) =>
      createHash("sha1").update(`${name}${i}`).digest(),
    ),
  );
  return {
    name,
    "piece length": PIECE,
    pieces,
    ...(isPrivate ? { private: 1 } : {}),
    files: Object.entries(files).map(([p, length]) => ({ length, path: p.split("/") })),
  };
};
export const torrentOf = (
  name: string,
  files: Record<string, number>,
  isPrivate = false,
): Uint8Array =>
  ben({
    announce: `https://tracker.example/${encodeURIComponent(name)}`,
    info: infoOf(name, files, isPrivate),
  });
export const hashOf = (name: string, files: Record<string, number>) =>
  createHash("sha1")
    .update(ben(infoOf(name, files)))
    .digest("hex");
export const two = { "a.bin": 10, "b.bin": 20 };

// ---- The program.

export interface Call {
  readonly id: string;
  readonly what: "find" | "download" | "share" | "compare";
  readonly torrent?: Pick<Torrent, "id" | "file" | "folder" | "paths">;
  readonly end: Deferred.Deferred<Uint8Array | void, SwarmFailed>;
  readonly tell: (r: Partial<TorrentReading>) => Effect.Effect<void>;
  readonly tuning?: Torrent["tuning"];
}
export const textOf = (i: number, size: number) => String(i).repeat(size);
export const entriesOf = (file: Uint8Array) => {
  const t = readTorrent(file);
  if (t._tag === "Failure") throw t.failure;
  return t.success.content.entries;
};

export const makeFake = () => {
  const calls = new Map<string, Call>();
  const log: Array<string> = [];
  const forgotten: Array<string> = [];
  // What it noted as there, by torrent: a file of these it never writes again.
  const notes = new Map<string, Set<number>>();
  // Files of which it can tell no more than that their inside fits, by their size.
  const edges = new Set<number>();
  const there = new Map<string, ReadonlyArray<number>>(); // bytes of each file
  let opens = 0;
  const opened: Array<Parameters<SwarmProgram["open"]>[0]> = [];
  let die: Deferred.Deferred<never, SwarmFailed> | undefined;
  let refuses: SwarmFailed | undefined;
  const program: SwarmProgram = {
    tool: "aria2-next",
    leaves: () => [".cafe.parts"],
    forget: (_folder, id) =>
      Effect.sync(() => {
        forgotten.push(id);
        notes.delete(id);
      }),
    open: (o) =>
      Effect.gen(function* () {
        const { way } = o;
        opens++;
        opened.push(o);
        if (refuses !== undefined) return yield* Effect.fail(refuses);
        log.push(`open ${way._tag}`);
        const over = yield* Deferred.make<never, SwarmFailed>();
        die = over;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            log.push("close");
            if (calls.size > 0) log.push("BAD: closed on a call");
          }),
        );
        const call = (
          what: Call["what"],
          id: string,
          t?: Torrent | Pick<Torrent, "id" | "file" | "folder" | "paths">,
        ) =>
          Effect.gen(function* () {
            if (calls.has(id)) log.push(`BAD: two calls on ${id}`);
            const end = yield* Deferred.make<Uint8Array | void, SwarmFailed>();
            const reading: TorrentReading = {
              doing: what === "share" ? "sharing" : "fetching",
              done: 0,
              total: 0,
              down: 1_000_000,
              up: 0,
              received: 0,
              sent: 0,
              seeds: 1,
              peers: 0,
            };
            const full = t !== undefined && "report" in t ? t : undefined;
            const c: Call = {
              id,
              what,
              end,
              ...(t === undefined ? {} : { torrent: t }),
              ...(full === undefined ? {} : { tuning: full.tuning }),
              tell: (r) => full?.report({ ...reading, ...r }) ?? Effect.void,
            };
            calls.set(id, c);
            log.push(`${what} ${id}`);
            return yield* Effect.raceFirst(Deferred.await(end), Deferred.await(over)).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  calls.delete(id);
                  log.push(`end ${id}`);
                }),
              ),
            );
          });
        const swarm = {
          find: (hashes, by) =>
            Effect.suspend(() => {
              fake.asked.push(by);
              return Effect.map(call("find", hashes.v1!), (x) => x as Uint8Array);
            }),
          download: (t) =>
            Effect.gen(function* () {
              const { priorities } = yield* t.tuning.get;
              const given = new Set(priorities.flatMap((p, i) => (p === "off" ? [] : [i])));
              for (const i of given)
                if (!fs.existsSync(path.join(t.folder, t.paths[i]!)))
                  log.push(`BAD: ${t.paths[i]!} isn't made`);
              yield* call("download", t.id, t);
              // As it ends it hears of nothing any more: what was picked since isn't there.
              const last = (yield* t.tuning.get).priorities;
              const has = notes.get(t.id) ?? new Set();
              notes.set(t.id, has);
              for (const [i, e] of entriesOf(t.file).entries()) {
                if (!given.has(i) || last[i] === "off" || has.has(i)) continue;
                const file = path.join(t.folder, t.paths[i]!);
                if (/^(mine|x)/.test(fs.readFileSync(file, "utf8")))
                  log.push(`BAD: wrote over ${t.paths[i]!}`);
                fs.writeFileSync(file, textOf(i, e.size), { flag: "r+" });
                has.add(i);
              }
            }),
          share: (t) => Effect.andThen(call("share", t.id, t), Effect.never),
          compare: (t) =>
            Effect.andThen(
              call("compare", t.id, t),
              Effect.sync(() => {
                const found = entriesOf(t.file).map((e, i): Compared => {
                  const file = path.join(t.folder, t.paths[i]!);
                  if (!fs.existsSync(file) || fs.statSync(file).size !== e.size) return "wrong";
                  if (edges.has(e.size)) return "edges";
                  return fs.readFileSync(file, "utf8") === textOf(i, e.size) ? "right" : "wrong";
                });
                notes.set(t.id, new Set(found.flatMap((c, i) => (c === "right" ? [i] : []))));
                fake.meanwhile?.();
                return found;
              }),
            ),
          files: (id) => Effect.sync(() => there.get(id) ?? []),
          peers: () => (fake.silent ? Effect.never : Effect.succeed(fake.peers)),
          trackers: () => Effect.succeed(fake.trackers),
          pieces: () => Effect.succeed(Uint8Array.of(0b10100000)),
          addPeers: (id, those) => Effect.sync(() => void log.push(`peers ${id} ${those.join()}`)),
          askAgain: (id) => Effect.sync(() => void log.push(`asks ${id}`)),
          ended: Deferred.await(over),
        } as Partial<Swarm> as Swarm;
        return swarm;
      }),
  };
  const fake = {
    // What somebody does just as a read-through ends.
    meanwhile: undefined as (() => void) | undefined,
    peers: [] as ReadonlyArray<PeerNow>,
    trackers: [] as ReadonlyArray<TrackerNow>,
    asked: [] as Array<Pick<TorrentTuning, "trackers" | "dht" | "peerExchange">>, // by what a link's details are
    silent: false, // no answer of whom it is connected to
    program,
    calls,
    log,
    forgotten,
    edges,
    there,
    opens: () => opens,
    opened,
    refuse: (e: SwarmFailed | undefined) => void (refuses = e),
    dies: () =>
      Effect.suspend(() => Deferred.fail(die!, new SwarmFailed({ why: "program", raw: "" }))),
  };
  return fake;
};
