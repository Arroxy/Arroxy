// Runs all torrents in one aria2-next (3.1.5), as `@arroxy/engine/swarm` asks.
//
// The program holds a torrent only while a call runs for it.  A call adds it, and
// takes it out again when it ends, so nothing is ever resumed by the program's own
// doing, and where a torrent's files are is said anew each time.
//
// What the program noted of a torrent's pieces can claim some that never reached
// the drive, once it ended any other way than by being paused.  So its notes are
// kept apart, in `ended`, and only notes of a torrent that was paused and whose
// files are flushed since.  A download takes them away as it begins: where there
// are none, its files are read through first.  Sharing writes nothing, so it
// leaves them as they are.
//
// What they say of a file that was off is in the program's leftover file beside the
// torrent's own, and gets into its place only where that file is switched on as the
// torrent runs.  So which were off is kept with them, and a torrent begins that way.
//
// Of its own accord the program also
// - writes over whatever lies at a path, and has no option against it: the core
//   made what lies there;
// - says that a torrent is finished before its last bytes are written, and nothing
//   of a write that fails after that: it is paused and flushed, and then what it
//   may still have held back is read and held to the torrent's hashes;
// - fetches again what is missing of a finished torrent: to share, every file of it
//   is off, which only sending survives;
// - answers OK to a way out it is given as it runs, and goes on by the old one: the
//   way is given at its start.

import { createHash, randomBytes } from "node:crypto";
import * as path from "node:path";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  PubSub,
  Result,
  Schedule,
  Scope,
  Stream,
} from "effect";
import { writePrivate } from "@arroxy/engine/privateFile";
import {
  type Compared,
  type FilePriority,
  type PeerNow,
  type Swarm,
  SwarmFailed,
  type SwarmPlace,
  type SwarmProgram,
  type SwarmSettings,
  type Torrent,
  type TorrentId,
  type TorrentReading,
  type TorrentTuning,
  type Tracker,
  type TrackerNow,
  type Way,
} from "@arroxy/engine/swarm";
import {
  infoIn,
  notedPieces,
  notesWith,
  pieceHashes,
  readTorrent,
  type TorrentFile,
} from "@arroxy/engine/torrentFile";
import { homeRanges } from "@arroxy/engine/torrentLinks";
import { Spawner } from "@arroxy/engine/values";
import { asking, freePort } from "./program.ts";

type Why = SwarmFailed["why"];
const failed = (why: Why, e: unknown) =>
  new SwarmFailed({ why, raw: e instanceof Error ? e.message : String(e) });

// By its error codes (base/Error.h).
const WHY: { readonly [code: string]: Why } = {
  9: "no_room",
  12: "twice",
  15: "not_allowed",
  16: "not_allowed",
  17: "drive",
  18: "not_allowed",
  26: "refused_it",
  28: "refused_it",
};
const whyOf = (code: string | undefined, said: string): Why =>
  /no such file|cannot find the (?:file|path)/i.test(said) ? "gone" : (WHY[code ?? ""] ?? "drive");

// What it is asked of every torrent that runs, twice a second.  Never `files`,
// which is long for a torrent of many.
const KEYS = [
  "gid",
  "status",
  "completedLength",
  "totalLength",
  "verifiedLength",
  "downloadSpeed",
  "uploadSpeed",
  "uploadLength",
  "connections",
  "numSeeders",
  "seeder",
  "bittorrent",
  "errorCode",
  "errorMessage",
] as const;
interface Status {
  readonly gid: string;
  readonly status: "active" | "waiting" | "paused" | "error" | "complete" | "removed";
  readonly completedLength: string;
  readonly totalLength: string;
  readonly verifiedLength?: string;
  readonly downloadSpeed: string;
  readonly uploadSpeed: string;
  readonly uploadLength: string;
  readonly connections: string;
  readonly numSeeders?: string;
  readonly seeder?: string;
  readonly bitfield?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly bittorrent?: {
    readonly state?: string;
    readonly fileSelectionState?: string;
    readonly numComplete?: string;
    readonly numIncomplete?: string;
    readonly availability?: string;
  };
}

const ASKED = "500 millis";
// It opens its control channel at once, or not at all.
const OPENS = "30 seconds";
// How long a slow drive may take to be given the last of a torrent, after which
// it isn't known to have it.
const PAUSES = "2 minutes";
// With its goodbyes to trackers, for which it takes 2 seconds at most.
const ENDS = "10 seconds";
// Taking one out is at once; one that stays ends the program, since nothing may
// run that no call is for.
const LEAVES = "15 seconds";
const FLUSHED_AT_ONCE = 8;
// More than it holds unwritten, 64 MB for all torrents, before it takes no more.
const HELD_BACK = 128 * 1024 * 1024;
// As much is read again as a download is broken off, and no more: the next one
// reads it all through instead.
const READ_AT_END = 1024 * 1024 * 1024;
// Paused, the program drops a piece it hasn't written.  Most can be read again, but
// not one that reaches into a file that is off: for how many ticks its notes, which
// it writes every 10 seconds, are waited for to have it.  A round each, before the
// drive is at fault.
const ROUNDS = [60, 120, 240];
// How often its pieces are looked at, in ticks, to know which came last.
const LOOKED = 4;
// How long it may take to listen at the one connection it is given.
const LISTENS = 20;
// Room for the largest torrent file that is read, as the text it is sent in.
const LARGEST_CALL = 32 * 1024 * 1024;
// The most it runs at once.
const MOST = 1000;

// Where it first asks for others without a tracker, as numbers: a name would be
// looked up past the way.  They are its own four, as they were on 1 January 2027.
const FIRST_NODES = [
  "185.157.221.247:25401",
  "87.98.162.88:6881",
  "67.215.246.10:6881",
  "82.221.103.244:6881",
].join(",");

const wayOptions = (way: Way): Result.Result<ReadonlyArray<string>, SwarmFailed> => {
  switch (way._tag) {
    case "any":
      return Result.succeed([]);
    case "only":
      // Several, or none, by its way of writing them.
      return /^[^,\p{Cc}]*[^,\s\p{Cc}][^,\p{Cc}]*$/u.test(way.connection)
        ? Result.succeed([`bt-interface=${way.connection}`])
        : Result.fail(failed("way", "no name of a connection"));
    case "socks5":
      // One it can't read it goes without, and only says so in its log.
      return /^socks5h?:\/\/(?:[^\s/@\p{Cc}]+@)?(?:\[[\da-f:.]+\]|[^\s/:@[\]\p{Cc}]+):\d{1,5}\/?$/iu.test(
        way.url,
      )
        ? Result.succeed([`bt-proxy=${way.url.replace(/\/$/, "")}`])
        : Result.fail(failed("way", "no SOCKS5 proxy"));
  }
};

const limit = (rate: number | undefined) =>
  String(rate === undefined ? 0 : Math.max(1, Math.floor(rate)));
const options = (s: SwarmSettings, way: Way): { readonly [name: string]: string } => ({
  "listen-port": String(s.port),
  "bt-port-mapping": String(s.askRouter && way._tag !== "socks5"),
  "bt-transport": s.transport,
  "bt-encryption": s.encryption,
  "bt-anonymous-mode": String(s.anonymous),
  "enable-dht": String(s.dht),
  "enable-peer-exchange": String(s.peerExchange),
  "bt-enable-lpd": String(s.homeNetwork),
  "bt-max-connections": String(Math.max(2, s.connections)),
  "bt-max-uploads": String(Math.max(1, s.uploads)),
  "max-overall-download-limit": limit(s.down),
  "max-overall-upload-limit": limit(s.up),
  "bt-rate-limit-overhead": String(s.countOverhead),
  // One list for everything, or for people alone.
  "bt-blocklist-scope": s.blockTrackers || !s.homeNetwork ? "all" : "peers",
  "bt-external-ip": s.told?.address ?? "",
  "bt-external-port": String(s.told?.port ?? 0),
});
const blocked = (s: SwarmSettings): ReadonlyArray<string> => [
  ...s.blocked,
  ...(s.homeNetwork ? [] : homeRanges),
];

const PRIORITY: { readonly [p in FilePriority]: string } = {
  off: "off",
  normal: "normal",
  high: "high",
  top: "top",
};

/** A torrent as the program is to have it. */
interface Entered {
  readonly read: TorrentFile;
  // The program's number of each entry.
  readonly numbers: ReadonlyArray<number>;
}
const at = (pieces: Uint8Array, p: number) => ((pieces[p >> 3] ?? 0) & (0x80 >> (p & 7))) !== 0;
/** The pieces of an entry, first and last; none of an empty one. */
const piecesOf = (e: Entered, i: number): readonly [number, number] => {
  const { entries, pieces } = e.read.content;
  const { at: from, size } = entries[i]!;
  return size === 0
    ? [0, -1]
    : [Math.floor(from / pieces.size), Math.floor((from + size - 1) / pieces.size)];
};
/** Whether all pieces of the entries `is` names are there. */
const covers = (e: Entered, has: (p: number) => boolean, is: (i: number) => boolean) =>
  e.numbers.every((_, i) => {
    if (!is(i)) return true;
    const [first, last] = piecesOf(e, i);
    for (let p = first; p <= last; p++) if (!has(p)) return false;
    return true;
  });
// What the user may not write to, or what isn't there, has nothing to flush.
const nothingToFlush = (x: unknown) => {
  const { why } = ofDrive(x);
  return why === "gone" || why === "not_allowed";
};
const ofDrive = (x: unknown) => {
  const tag = (x as { readonly reason?: { readonly _tag?: string } }).reason?._tag;
  const code = (x as { readonly reason?: { readonly cause?: { readonly code?: string } } }).reason
    ?.cause?.code;
  return failed(
    tag === "NotFound"
      ? "gone"
      : code === "ENOSPC"
        ? "no_room"
        : tag === "PermissionDenied" || code === "EROFS"
          ? "not_allowed"
          : "drive",
    x,
  );
};
type Ask = ReturnType<typeof asking>;

// Where in its folder it keeps notes of a torrent: the program while it runs, and
// the adapter of those that ended well.
const stateOf = (folder: string) => path.join(folder, "state");
const notesOf = (folder: string) => path.join(stateOf(folder), "bittorrent", "torrents");
const endedIn = (folder: string) => path.join(folder, "ended");

export const aria2Swarm: SwarmProgram = {
  tool: "aria2-next",
  forget: (folder, id) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      // What a run that ended badly left of it too.
      for (const dir of [notesOf(folder), endedIn(folder)]) {
        const names = yield* Effect.orElseSucceed(fs.readDirectory(dir), () => []);
        for (const name of names)
          if (name === id || name.startsWith(`${id}.`))
            yield* fs.remove(path.join(dir, name), { force: true });
      }
    }).pipe(Effect.mapError((x) => failed("program", x))),
  leaves: ({ v1, v2 }) => {
    // By the hash its storage goes by: as much of the second version's, where there
    // is one, as the first's is long.
    const hash = v2?.slice(0, 40) ?? v1;
    return hash === undefined ? [] : [`.${hash}.parts`];
  },
  open: ({ tool, folder, way, settings, app }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* Spawner;
      const scope = yield* Effect.scope;
      const byWay = yield* Effect.fromResult(wayOptions(way));

      const state = stateOf(folder);
      const running = notesOf(folder);
      const ended = endedIn(folder);
      const scratch = path.join(folder, "looks");
      const conf = path.join(folder, "aria2-next.conf");
      const list = path.join(folder, "blocked.txt");
      const own = <A, E>(e: Effect.Effect<A, E>) => Effect.mapError(e, (x) => failed("program", x));

      const secret = randomBytes(24).toString("hex");
      const port = yield* own(freePort);
      let now = yield* settings.get;
      yield* own(
        Effect.gen(function* () {
          // What a run that was cut off left, a secret among it.
          yield* fs.remove(conf, { force: true });
          yield* fs.remove(running, { recursive: true, force: true });
          yield* fs.remove(scratch, { recursive: true, force: true });
          for (const d of [folder, running, ended, scratch])
            yield* fs.makeDirectory(d, { recursive: true, mode: 0o700 });
          yield* fs.writeFileString(
            list,
            blocked(now)
              .map((r) => `${r}\n`)
              .join(""),
          );
          yield* writePrivate(conf, [`rpc-secret=${secret}`, ...byWay, ""].join("\n"));
        }),
      );
      const forget = Effect.ignore(fs.remove(conf, { force: true }));
      yield* Effect.addFinalizer(() => forget);

      const alive = yield* Scope.make();
      yield* Effect.addFinalizer((exit) => Scope.close(alive, exit));
      const program = yield* spawner
        .spawn({
          tool,
          cwd: folder,
          needsNoPrograms: true,
          args: [
            `--conf-path=${conf}`,
            "--enable-rpc",
            `--rpc-listen-port=${port}`,
            `--rpc-max-request-size=${LARGEST_CALL}`,
            `--state-dir=${state}`,
            "--state-save-interval=10",
            `--stop-with-process=${process.pid}`,
            `--max-concurrent-downloads=${MOST}`,
            "--max-download-result=1000",
            `--dir=${scratch}`,
            "--no-proxy=none.invalid",
            "--no-netrc",
            "--follow-torrent=false",
            "--follow-metalink=false",
            `--bt-user-agent=${app.name}/${app.version}`,
            `--bt-peer-id-prefix=${peerId(app)}`,
            `--bt-peer-blocklist=${list}`,
            ...(way._tag === "any" ? [] : [`--bt-dht-bootstrap-nodes=${FIRST_NODES}`]),
            ...Object.entries(options(now, way)).map(([k, v]) => `--${k}=${v}`),
            "--console-log-level=notice",
            "--show-console-readout=false",
            "--enable-color=false",
            "--summary-interval=0",
          ],
        })
        .pipe(
          Effect.mapError((e) => failed("program", e.reason)),
          Scope.provide(alive),
        );

      const gone = yield* Deferred.make<never, SwarmFailed>();
      const ask: Ask = asking(port, secret);
      const call = <A>(method: string, ...params: ReadonlyArray<unknown>) =>
        own(ask<A>(method, ...params));
      // What it says is read for this one line and kept nowhere: it names trackers
      // and people.
      const listening = yield* Deferred.make<void>();
      for (const s of [program.stdout, program.stderr])
        yield* Effect.forkScoped(
          Effect.ignore(
            Stream.runForEach(s, (line) =>
              /RPC: listening on 127\.0\.0\.1 /.test(line)
                ? Effect.asVoid(Deferred.succeed(listening, undefined))
                : Effect.void,
            ),
          ),
        );

      // ---- What runs, and how it is doing.

      // Taken before anything of a call is done, so two never touch one torrent.
      const busy = new Set<TorrentId>();
      const alone = <A>(id: TorrentId, e: Effect.Effect<A, SwarmFailed>) =>
        Effect.suspend(() => {
          if (closing) return Effect.fail(failed("program", "it is closing"));
          if (busy.has(id)) return Effect.fail(failed("twice", "a call runs for it"));
          busy.add(id);
          return Effect.ensuring(
            e,
            Effect.sync(() => void busy.delete(id)),
          );
        });
      // How to end each torrent's call.
      const calls = new Map<TorrentId, Effect.Effect<void>>();
      // Those the program has now, and how to have one go through a pause.
      const here = new Map<TorrentId, { readonly e: Entered; readonly nudge: () => void }>();
      let closing = false;
      // The newest alone: an older one would tell of what was wanted before.
      const ticks = yield* PubSub.sliding<ReadonlyMap<string, Status>>(1);

      const statusOf = (gid: string, keys: ReadonlyArray<string> = KEYS) =>
        call<Status>("tellStatus", gid, keys);
      const piecesNow = (gid: string) =>
        Effect.map(call<Pick<Status, "bitfield">>("tellStatus", gid, ["bitfield"]), (s) =>
          Buffer.from(s.bitfield ?? "", "hex"),
        );
      const until = (gid: string, is: (s: Status) => boolean) =>
        Effect.gen(function* () {
          for (;;) {
            const s = yield* statusOf(gid);
            if (is(s)) return s;
            yield* Effect.sleep("50 millis");
          }
        });
      const over = (s: Status) => ["error", "complete", "removed"].includes(s.status);

      // `e` in a fiber of its own, and no longer than that: it is asked as a call ends,
      // where nothing can be interrupted any more.
      const within = <A>(ms: "2 minutes" | "15 seconds", e: Effect.Effect<A, SwarmFailed>) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<A, SwarmFailed>();
          const going = yield* Effect.forkDetach(
            Effect.flatMap(Effect.exit(e), (x) => Deferred.done(done, x)),
          );
          const timer = yield* Effect.forkDetach(
            Effect.andThen(
              Effect.sleep(ms),
              Deferred.fail(done, failed("drive", "it took too long")),
            ),
          );
          const x = yield* Effect.exit(Deferred.await(done));
          // Nobody waits for it: a drive that hangs would hold this up as well.
          yield* Effect.forkDetach(Fiber.interruptAll([going, timer]));
          return yield* x;
        });
      // `e` in a fiber of its own, which is left to itself as this one is interrupted:
      // a file call on a drive that hangs ends at no one's asking.
      const apart = <A>(e: Effect.Effect<A, SwarmFailed>) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<A, SwarmFailed>();
          const going = yield* Effect.forkDetach(
            Effect.flatMap(Effect.exit(e), (x) => Deferred.done(done, x)),
          );
          return yield* Effect.onInterrupt(Deferred.await(done), () =>
            Effect.asVoid(Effect.forkDetach(Fiber.interrupt(going))),
          );
        });
      // Where a torrent can't be seen to have left, the program goes, once the others
      // are on their drives.
      const giveUp = (gid: string) =>
        Effect.suspend(() => {
          if (closing) return Effect.void;
          closing = true;
          const others = [...calls].flatMap(([id, end]) => (id === gid ? [] : [end]));
          return Effect.asVoid(
            Effect.forkIn(
              Effect.forEach(others, (end) => end, {
                concurrency: "unbounded",
                discard: true,
              }).pipe(
                Effect.andThen(Deferred.fail(gone, failed("program", "a torrent would not end"))),
                Effect.andThen(Scope.close(alive, Exit.void)),
              ),
              scope,
            ),
          );
        });
      // Takes a torrent out of the program, its notes with it.
      const drop = (gid: string): Effect.Effect<void> =>
        within(
          LEAVES,
          Effect.gen(function* () {
            // What it answers may be of a moment before, so it is asked until it is so.
            while (!(yield* Deferred.isDone(gone))) {
              const s = yield* Effect.result(statusOf(gid));
              if (Result.isSuccess(s))
                yield* Effect.ignore(
                  call(over(s.success) ? "removeDownloadResult" : "forceRemove", gid),
                );
              else if (/is not found/i.test(s.failure.raw)) return;
              yield* Effect.sleep("20 millis");
            }
          }),
        ).pipe(Effect.catch(() => giveUp(gid)));

      const notes = (id: TorrentId) => path.join(running, `${id}.fastresume`);
      const kept = (id: TorrentId) => path.join(ended, id);
      const flush = (file: string) =>
        Effect.scoped(Effect.flatMap(fs.open(file, { flag: "r+" }), (f) => f.sync));
      // Notes that claim nothing but what is on the drive, whole or not there, and
      // which files were off.
      const keep = (id: TorrentId, off: ReadonlyArray<number>, all: Uint8Array) =>
        Effect.gen(function* () {
          const part = `${kept(id)}.part`;
          yield* fs.writeFile(part, Buffer.concat([Buffer.from(`${JSON.stringify(off)}\n`), all]), {
            mode: 0o600,
          });
          yield* flush(part);
          yield* fs.rename(part, kept(id));
        });
      /** What is kept of a torrent; none where that makes no sense. */
      const keptOf = (id: TorrentId) =>
        Effect.gen(function* () {
          if (!(yield* own(fs.exists(kept(id))))) return undefined;
          const all = Buffer.from(yield* own(fs.readFile(kept(id))));
          const line = all.indexOf(0x0a);
          const had = all.subarray(line + 1);
          const claims = notedPieces(had);
          try {
            const off = JSON.parse(all.toString("utf8", 0, line)) as unknown;
            return claims === undefined || !Array.isArray(off)
              ? undefined
              : { notes: had, claims, off: new Set(off as ReadonlyArray<number>) };
          } catch {
            return undefined;
          }
        });

      const filesOf = (t: Pick<Torrent, "folder" | "paths">, is: (i: number) => boolean) =>
        t.paths.flatMap((p, i) => (is(i) ? [path.join(t.folder, p)] : []));

      // ---- Adding one.

      const enter = (t: Pick<Torrent, "id" | "file" | "paths">) =>
        Effect.gen(function* () {
          const read = yield* Effect.mapError(Effect.fromResult(readTorrent(t.file)), (e) =>
            failed("refused_it", e.raw),
          );
          const { entries } = read.content;
          const seen = yield* Effect.mapError(
            ask<{
              readonly files: ReadonlyArray<{ readonly index: string; readonly length: string }>;
            }>("inspectTorrent", Buffer.from(t.file).toString("base64")),
            (e) => failed("refused_it", e),
          );
          if (
            entries.length !== t.paths.length ||
            entries.length !== seen.files.length ||
            entries.some((e, i) => e.size !== Number(seen.files[i]!.length))
          )
            return yield* failed("refused_it", "it counts other files");
          // `index-out` holds a line for each.
          if (t.paths.some((p) => p === "" || /\p{Cc}/u.test(p) || path.isAbsolute(p)))
            return yield* failed("refused_it", "a path that can't be");
          return { read, numbers: seen.files.map((f) => Number(f.index)) } satisfies Entered;
        });
      /**
       * Flushes a torrent's files and what is left beside them.  `lenient`: files that
       * the user had there, of which some may be missing or not to be written to.  One
       * that is off need not be there either.
       */
      const flushAll = (
        t: Pick<Torrent, "folder" | "paths"> & Partial<Pick<Torrent, "tuning">>,
        e: Entered,
        lenient?: true,
      ) =>
        Effect.gen(function* () {
          const { entries, hashes } = e.read.content;
          const beside = aria2Swarm.leaves(hashes).map((n) => path.join(t.folder, n));
          const of = t.tuning === undefined ? [] : (yield* t.tuning.get).priorities;
          const all = filesOf(
            t,
            (i) => entries[i]!.size > 0 && !entries[i]!.link && of[i] !== "off",
          );
          for (const f of [...filesOf(t, (i) => of[i] === "off"), ...beside])
            if (yield* fs.exists(f)) all.push(f);
          yield* Effect.forEach(
            all,
            (f) =>
              Effect.catch(flush(f), (x) =>
                lenient === true && nothingToFlush(x) ? Effect.void : Effect.fail(x),
              ),
            { concurrency: FLUSHED_AT_ONCE, discard: true },
          );
        }).pipe(Effect.mapError(ofDrive));
      // Links are never made, and the core makes what is empty.
      const unmade = (e: Entered) =>
        e.read.content.entries.flatMap((f, i) => (f.link || f.size === 0 ? [i] : []));
      const priorities = (e: Entered, tuning: TorrentTuning | undefined) =>
        e.numbers.map((n, i) => `${n}=${PRIORITY[tuning?.priorities[i] ?? "off"]}`).join(",");
      const inProgram = (e: Entered, tuning: TorrentTuning, sharing: boolean) => ({
        "bt-file-priority": priorities(e, sharing ? undefined : tuning),
        "max-download-limit": limit(tuning.down),
        "max-upload-limit": limit(tuning.up),
        "bt-max-peers": String(tuning.connections ?? 0),
        "bt-max-uploads-per-torrent": String(Math.max(1, tuning.uploads ?? 65535)),
        "force-sequential": String(tuning.inOrder),
        "bt-first-last-piece-first": String(tuning.endsFirst),
        "bt-super-seeding": String(tuning.superSeed),
      });
      // Taken up only as it is added or goes on after a pause.
      const atStart = (e: Entered, tuning: TorrentTuning) => {
        const open = !e.read.content.private;
        return {
          "enable-dht": String(open && tuning.dht && now.dht),
          "enable-peer-exchange": String(open && tuning.peerExchange && now.peerExchange),
          "bt-enable-lpd": String(open && now.homeNetwork),
        };
      };
      const add = (
        t: Pick<Torrent, "id" | "file" | "folder" | "paths">,
        e: Entered,
        more: { readonly [option: string]: string },
      ) =>
        // Never given up halfway: the program might take it after it was asked to let go.
        Effect.mapError(
          ask<string>("addTorrent", Buffer.from(t.file).toString("base64"), [], {
            gid: t.id,
            dir: t.folder,
            "index-out": t.paths.map((p, i) => `${e.numbers[i]}=${p}`).join("\n"),
            // None of its own: the core ends the sharing.
            "seed-ratio": "0",
            ...more,
          }),
          (x) => failed(/already being downloaded/i.test(x.message) ? "twice" : "refused_it", x),
        );

      /** Reads the files of a torrent through, and keeps what it finds as its notes. */
      const through = (
        t: Pick<Torrent, "id" | "file" | "folder" | "paths">,
        e: Entered,
        off: ReadonlyArray<number>,
        progress: (done: number) => Effect.Effect<void>,
      ) =>
        Effect.gen(function* () {
          yield* own(fs.remove(notes(t.id), { force: true }));
          return yield* Effect.gen(function* () {
            // By nobody: no tracker is in the file, and every other way to find
            // someone is off.
            yield* Effect.uninterruptible(
              add(t, e, {
                "hash-check-only": "true",
                "bt-file-priority": off.map((i) => `${e.numbers[i]}=off`).join(","),
                "enable-dht": "false",
                "enable-peer-exchange": "false",
                "bt-enable-lpd": "false",
              }),
            );
            for (;;) {
              const s = yield* statusOf(t.id, [...KEYS, "bitfield"]);
              if (s.status === "complete") {
                // It may have read from memory what the drive hasn't yet.
                yield* apart(flushAll(t, e, true));
                const found = yield* own(fs.readFile(notes(t.id)));
                const all = notesWith(found, { trackers: [], webSeeds: [] });
                if (all === undefined) return yield* failed("program", "its notes make no sense");
                yield* own(keep(t.id, off, all));
                return Buffer.from(s.bitfield ?? "", "hex");
              }
              if (over(s)) {
                const said = s.errorMessage ?? s.status;
                return yield* failed(whyOf(s.errorCode, said), said);
              }
              yield* progress(Number(s.verifiedLength ?? 0));
              yield* Effect.sleep(ASKED);
            }
          }).pipe(Effect.ensuring(drop(t.id)));
        });

      /**
       * Where the program's leftover file holds each piece of the files that are off:
       * their count, their size, and the place of each, all in 4 bytes (libtorrent,
       * `part_file.cpp`).
       */
      const besideOf = (t: Pick<Torrent, "folder">, e: Entered) =>
        Effect.gen(function* () {
          const { hashes, pieces } = e.read.content;
          const file = path.join(t.folder, aria2Swarm.leaves(hashes)[0] ?? "");
          if (file === t.folder || !(yield* fs.exists(file))) return undefined;
          const begins = Math.ceil((8 + 4 * pieces.count) / 1024) * 1024;
          const head = Buffer.concat([
            ...(yield* Stream.runCollect(fs.stream(file, { bytesToRead: begins }))),
          ]);
          if (
            head.length < begins ||
            head.readUInt32BE(0) !== pieces.count ||
            head.readUInt32BE(4) !== pieces.size
          )
            return undefined;
          return {
            file,
            at: (p: number) => {
              const place = head.readInt32BE(8 + 4 * p);
              return place < 0 ? undefined : begins + place * pieces.size;
            },
          };
        });

      /**
       * What the files hold of `pieces`, since a write that failed as the program let go
       * of the torrent is told nowhere.  `untold`: it reaches into a file that is off,
       * and what is beside the files for that one doesn't show it right.  None in a
       * torrent of version 2 alone.
       */
      const judge = (
        t: Pick<Torrent, "file" | "folder" | "paths">,
        e: Entered,
        off: ReadonlySet<number>,
        pieces: ReadonlyArray<number>,
        progress: (pieces: number) => Effect.Effect<void>,
      ) =>
        Effect.gen(function* () {
          const hashes = pieceHashes(t.file);
          if (hashes === undefined) return undefined;
          const { entries, pieces: cut } = e.read.content;
          const filled = entries.flatMap((f, i) => (f.size > 0 ? [{ ...f, i }] : []));
          const end = filled.at(-1)!.at + filled.at(-1)!.size;
          const is = new Map<number, "right" | "wrong" | "untold">();
          const beside = yield* besideOf(t, e);
          const some = (file: string, offset: number, bytesToRead: number) =>
            Effect.map(Stream.runCollect(fs.stream(file, { offset, bytesToRead })), (read) =>
              Buffer.concat([...read]),
            );
          let from = 0;
          for (const p of pieces) {
            const begins = p * cut.size;
            while (from < filled.length && filled[from]!.at + filled[from]!.size <= begins) from++;
            const parts = [];
            for (let k = from; k < filled.length && filled[k]!.at < begins + cut.size; k++)
              parts.push(filled[k]!);
            const isPartOff = parts.some((f) => off.has(f.i));
            const inBeside = isPartOff ? beside?.at(p) : undefined;
            const held = Buffer.alloc(cut.size);
            if (inBeside !== undefined) (yield* some(beside!.file, inBeside, cut.size)).copy(held);
            let upTo = begins;
            for (const f of parts) {
              // Between files there are only fillers, whose bytes are all zero.
              if (f.at > upTo) held.fill(0, upTo - begins, f.at - begins);
              upTo = f.at + f.size;
              const offset = Math.max(0, begins - f.at);
              const to = Math.max(0, f.at - begins);
              const file = path.join(t.folder, t.paths[f.i]!);
              // One that was on before it was off keeps its own, but where it is empty:
              // then the program goes by what is beside it.
              if (off.has(f.i)) {
                const own = f.link ? Option.none() : yield* Effect.option(fs.stat(file));
                if (Option.isNone(own) || Number(own.value.size) === 0) continue;
              }
              const size = Math.min(f.size - offset, cut.size - to);
              held.fill(0, to, to + size);
              (yield* some(file, offset, size)).copy(held, to);
            }
            if (upTo < begins + cut.size) held.fill(0, upTo - begins);
            const fits = (n: number) =>
              createHash("sha1")
                .update(held.subarray(0, n))
                .digest()
                .equals(hashes.subarray(p * 20, p * 20 + 20));
            // The last piece ends with the last file, or with a filler after it.
            const last = p === cut.count - 1 && begins + cut.size > end;
            const isRight = fits(cut.size) || (last && fits(end - begins));
            is.set(p, isRight ? "right" : isPartOff ? "untold" : "wrong");
            yield* progress(is.size);
          }
          return is;
        }).pipe(Effect.mapError(ofDrive));

      // ---- The two calls a torrent runs by.

      const reading = (
        s: Status,
        first: Status,
        sharing: boolean,
        base: number,
      ): TorrentReading => {
        const b = s.bittorrent ?? {};
        const done = Number(s.completedLength);
        const copies = Number(b.availability);
        const here = Number(s.numSeeders ?? 0);
        return {
          doing:
            b.state === "checking"
              ? "reading"
              : b.state === "adding" || s.status !== "active"
                ? "starting"
                : sharing || s.seeder === "true"
                  ? "sharing"
                  : "fetching",
          done,
          total: Number(s.totalLength),
          down: Number(s.downloadSpeed),
          up: Number(s.uploadSpeed),
          received: Math.max(0, done - base),
          sent: Math.max(0, Number(s.uploadLength) - Number(first.uploadLength)),
          seeds: here,
          peers: Math.max(0, Number(s.connections) - here),
          ...(Number(b.numComplete) > 0 ? { seedsInAll: Number(b.numComplete) } : {}),
          ...(Number(b.numIncomplete) > 0 ? { peersInAll: Number(b.numIncomplete) } : {}),
          ...(copies > 0 ? { copies } : {}),
        };
      };

      const run = (t: Torrent, sharing: boolean): Effect.Effect<void, SwarmFailed> =>
        Effect.gen(function* () {
          let tuning = yield* t.tuning.get;
          const e = yield* enter(t);
          const { entries, pieces } = e.read.content;
          const unwanted = (o: TorrentTuning) =>
            entries.flatMap((f, i) =>
              f.size === 0 || f.link || (o.priorities[i] ?? "off") === "off" ? [i] : [],
            );
          let off: ReadonlySet<number> = new Set(unwanted(tuning));
          if (!sharing && off.size === entries.length) return;

          const ending = yield* Deferred.make<void>();
          const ends = yield* Deferred.make<void>();
          calls.set(
            t.id,
            Effect.andThen(Deferred.succeed(ending, undefined), Deferred.await(ends)),
          );

          const watched = <A>(e: Effect.Effect<A, SwarmFailed, Scope.Scope>) =>
            Effect.scoped(
              Effect.raceFirst(
                Effect.raceFirst(e, Deferred.await(gone)),
                Effect.andThen(
                  Deferred.await(ending),
                  Effect.fail(failed("program", "it is closing")),
                ),
              ),
            );
          const isReading = (done: number, total: number) =>
            t.report({
              doing: "reading",
              done,
              total,
              down: 0,
              up: 0,
              received: 0,
              sent: 0,
              seeds: 0,
              peers: 0,
            });
          const readThrough = Effect.suspend(() =>
            through(t, e, [...off], (done) => isReading(done, e.read.content.size)),
          );
          // What each piece holds of the files.  Fillers are in no file, and the
          // program never holds them.
          const weighs = new Float64Array(pieces.count);
          for (const [i, { at: from, size }] of entries.entries()) {
            const [first, last] = piecesOf(e, i);
            for (let p = first; p <= last; p++)
              weighs[p]! +=
                Math.min(from + size, (p + 1) * pieces.size) - Math.max(from, p * pieces.size);
          }

          // The program has the torrent for one round, which is mostly all there is.
          // Answers whether what is wanted is there.
          const round = (longest: number) =>
            Effect.gen(function* () {
              // Whether the program has it, and so may have written to its files.
              let inside = false;
              // Whether its notes are kept, or are not to be.
              let settled = sharing;
              let reread = false;
              let start: Uint8Array = new Uint8Array();
              // What was there before the last `HELD_BACK` bytes came, and the looks after.
              let looks: Array<Uint8Array> = [];
              let live: Uint8Array = new Uint8Array();
              // The pieces of files that were switched on: moving what was beside the files
              // into them may have failed.
              const moved = new Set<number>();
              const look = (has: Uint8Array) => {
                looks.push(has);
                const since = (had: Uint8Array) => {
                  let n = 0;
                  for (let p = 0; p < pieces.count; p++)
                    if (at(has, p) && !at(had, p)) n += weighs[p]!;
                  return n;
                };
                while (looks.length > 1 && since(looks[1]!) >= HELD_BACK) looks.shift();
              };

              // The pieces of what is wanted that reach into a file that is off.
              const untoldOf = () => {
                const beside = new Set<number>();
                const wanted = new Set<number>();
                for (const [i, f] of entries.entries()) {
                  if (f.size === 0) continue;
                  const [first, last] = piecesOf(e, i);
                  const into = off.has(i) ? beside : wanted;
                  // Only its ends can be another's too.
                  into.add(first).add(last);
                }
                return [...wanted].filter((p) => beside.has(p));
              };

              // Ends a download so that its notes can be believed.
              const settle = (finished: boolean): Effect.Effect<boolean, SwarmFailed> =>
                Effect.gen(function* () {
                  const before = yield* statusOf(t.id);
                  if (before.status === "active") live = yield* piecesNow(t.id);
                  if (!over(before) && before.status !== "paused") yield* call("pause", t.id);
                  const s = yield* until(t.id, (x) => x.status === "paused" || over(x));
                  if (s.status !== "paused") {
                    const said = s.errorMessage ?? s.status;
                    return yield* failed(whyOf(s.errorCode, said), said);
                  }
                  yield* flushAll(t, e);
                  const found = yield* own(fs.readFile(notes(t.id)));
                  const noted = notedPieces(found);
                  if (noted === undefined)
                    return yield* failed("program", "its notes make no sense");
                  const claims = Buffer.alloc(Math.ceil(pieces.count / 8));
                  claims.set(noted.subarray(0, claims.length));
                  // Its notes leave out what it hadn't written as it was asked to stop.
                  const had = looks[0] ?? start;
                  const came: Array<number> = [];
                  let bytes = 0;
                  for (let p = 0; p < pieces.count; p++)
                    if ((at(claims, p) || at(live, p)) && (!at(had, p) || moved.has(p))) {
                      came.push(p);
                      bytes += weighs[p]!;
                    }
                  let wrong = false;
                  if (came.length > 0) {
                    if (
                      !finished &&
                      (bytes > READ_AT_END || e.read.content.hashes.v1 === undefined)
                    )
                      return false;
                    const is = yield* judge(t, e, off, came, (n) =>
                      finished ? isReading(n, came.length) : Effect.void,
                    );
                    if (is === undefined) {
                      reread = true;
                      return false;
                    }
                    for (const [p, x] of is) {
                      if (x === "right") claims[p >> 3]! |= 0x80 >> (p & 7);
                      // One of a file that was switched on may have been cut off halfway into
                      // it, and nobody moves the rest: it is fetched again.
                      if (x === "wrong" || (x === "untold" && moved.has(p)))
                        claims[p >> 3]! &= ~(0x80 >> (p & 7));
                      wrong ||= x === "wrong";
                    }
                  }
                  const all = notesWith(found, { pieces: claims, trackers: [], webSeeds: [] });
                  if (all === undefined) return yield* failed("program", "its notes make no sense");
                  yield* own(keep(t.id, [...off], all));
                  if (wrong) return yield* failed("drive", "what was written isn't there");
                  return covers(
                    e,
                    (p) => at(claims, p),
                    (i) => !off.has(i),
                  );
                });
              const leave = Effect.suspend(() =>
                !inside
                  ? Effect.void
                  : Effect.andThen(
                      settled ? Effect.void : Effect.ignore(within(PAUSES, settle(false))),
                      drop(t.id),
                    ),
              );

              const body = Effect.gen(function* () {
                let had = yield* keptOf(t.id);
                if (had === undefined) {
                  yield* readThrough;
                  had = yield* keptOf(t.id);
                }
                let wanted = yield* t.tuning.get;
                const given =
                  had &&
                  notesWith(had.notes, { trackers: wanted.trackers, webSeeds: wanted.webSeeds });
                if (had === undefined || given === undefined)
                  return yield* failed("program", "its notes make no sense");
                yield* own(fs.writeFile(notes(t.id), given, { mode: 0o600 }));
                start = had.claims;
                looks = [start];
                // One that was off is switched on only as it runs (the top of this file).
                const were = had.off;
                tuning = {
                  ...wanted,
                  priorities: wanted.priorities.map((p, i) => (were.has(i) ? "off" : p)),
                };
                off = new Set(unwanted(tuning));
                // All that is unwanted is off, so as many say that none is to be switched on.
                if (sharing || unwanted(wanted).length === off.size) tuning = wanted;
                const tick = yield* PubSub.subscribe(ticks);
                inside = true;
                if (!sharing) yield* own(fs.remove(kept(t.id)));
                yield* Effect.uninterruptible(
                  add(t, e, { ...inProgram(e, tuning, sharing), ...atStart(e, tuning) }),
                );
                const first = yield* statusOf(t.id);
                let again = false;
                here.set(t.id, { e, nudge: () => void (again = true) });
                yield* Effect.addFinalizer(() => Effect.sync(() => void here.delete(t.id)));
                yield* Effect.forkScoped(
                  Stream.runForEach(t.tuning.changes, (next) =>
                    Effect.sync(() => {
                      if (JSON.stringify(next) !== JSON.stringify(wanted)) wanted = next;
                    }),
                  ),
                );

                let base: number | undefined;
                let deaf = 0;
                let waited = 0;

                for (let n = 0; ; n++) {
                  const s = (yield* PubSub.take(tick)).get(t.id) ?? (yield* statusOf(t.id));
                  if (over(s)) {
                    const said = s.errorMessage ?? s.status;
                    return yield* failed(whyOf(s.errorCode, said), said);
                  }
                  const going =
                    s.status === "active" &&
                    !["adding", "checking", "stopping"].includes(s.bittorrent?.state ?? "adding");
                  if (going) base ??= Number(s.completedLength);
                  yield* t.report(reading(s, first, sharing, base ?? Number(s.completedLength)));
                  if (!going) continue;

                  if (way._tag === "only" && n % LOOKED === 0) {
                    const { listenPort } = yield* call<Session>("getBtSessionStatus");
                    deaf = Number(listenPort) > 0 ? 0 : deaf + 1;
                    if (deaf * LOOKED * 0.5 >= LISTENS)
                      return yield* failed("way", "it can't listen at the connection");
                  }
                  if (wanted !== tuning) {
                    const before = tuning;
                    const next = wanted;
                    const was = off;
                    const then = new Set(unwanted(next));
                    // Until it has answered, either may be so.
                    off = new Set([...was, ...then]);
                    for (const i of was) {
                      if (then.has(i)) continue;
                      const [from, to] = piecesOf(e, i);
                      for (let p = from; p <= to; p++) moved.add(p);
                    }
                    // While it moves them it holds back more than usual, so what comes from
                    // here on isn't taken for written by what comes after it.
                    if (then.size !== was.size || [...then].some((i) => !was.has(i)))
                      looks = [looks[0] ?? start];
                    yield* Effect.uninterruptible(
                      Effect.gen(function* () {
                        yield* call("changeOption", t.id, {
                          ...inProgram(e, next, sharing),
                          ...atStart(e, next),
                        });
                        off = then;
                        tuning = next;
                      }),
                    );
                    if (
                      JSON.stringify([before.trackers, before.webSeeds]) !==
                      JSON.stringify([next.trackers, next.webSeeds])
                    ) {
                      yield* call("replaceBtTrackers", t.id, next.trackers);
                      yield* call("replaceBtWebSeeds", t.id, next.webSeeds);
                    }
                    if (before.dht !== next.dht || before.peerExchange !== next.peerExchange)
                      again = true;
                    continue;
                  }
                  if (again) {
                    again = false;
                    yield* call("pause", t.id);
                    yield* until(t.id, (x) => x.status === "paused" || over(x));
                    yield* call("unpause", t.id);
                    // It fetches again what it hadn't written.
                    looks = [looks[0] ?? start];
                    continue;
                  }
                  if (sharing || (s.seeder !== "true" && n % LOOKED !== 0)) continue;
                  const has = yield* piecesNow(t.id);
                  // By the pieces of what is wanted now: its own word may be of before.
                  if (
                    s.seeder === "true" &&
                    covers(
                      e,
                      (p) => at(has, p),
                      (i) => !off.has(i),
                    )
                  ) {
                    const untold = untoldOf();
                    if (untold.length > 0 && ++waited < longest) {
                      if (waited % LOOKED !== 1) continue;
                      const noted = yield* Effect.option(fs.readFile(notes(t.id)));
                      const claims = noted._tag === "Some" ? notedPieces(noted.value) : undefined;
                      if (claims === undefined || !untold.every((p) => at(claims, p))) continue;
                    }
                    // Not where it is broken off: then it is settled as any other is.
                    const whole = yield* Effect.tapError(apart(settle(true)), () =>
                      Effect.sync(() => void (settled = true)),
                    );
                    settled = true;
                    return whole;
                  }
                  look(has);
                }
              });
              const whole = yield* Effect.ensuring(watched(body), leave);
              if (!reread) return whole;
              const has = yield* watched(readThrough);
              return covers(
                e,
                (p) => at(has, p),
                (i) => !off.has(i),
              );
            });

          yield* Effect.gen(function* () {
            for (const longest of ROUNDS) if (yield* round(longest)) return;
            return yield* failed("drive", "what was written isn't there");
          }).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                calls.delete(t.id);
                return Deferred.succeed(ends, undefined);
              }),
            ),
          );
        });

      // ---- The program's start and its end.

      yield* Effect.forkScoped(
        program.exit.pipe(
          Effect.exit,
          Effect.flatMap((x) =>
            Deferred.fail(
              gone,
              failed(
                "program",
                Exit.isSuccess(x) ? `it ended with ${x.value}` : Cause.pretty(x.cause),
              ),
            ),
          ),
        ),
      );
      yield* Effect.raceFirst(
        Deferred.await(gone),
        Effect.timeoutOrElse(Deferred.await(listening), {
          duration: OPENS,
          orElse: () => Effect.fail(failed("program", "it didn't start")),
        }),
      );
      yield* forget;
      // Before the program is stopped: each torrent gets to its drive first.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          closing = true;
          yield* Effect.forEach([...calls.values()], (end) => end, {
            concurrency: "unbounded",
            discard: true,
          });
          yield* ask("shutdown").pipe(
            Effect.andThen(program.exit),
            Effect.timeout(ENDS),
            Effect.ignore,
          );
        }),
      );

      yield* Effect.forkScoped(
        Effect.gen(function* () {
          for (;;) {
            yield* Effect.sleep(ASKED);
            if (here.size === 0) continue;
            const all = yield* Effect.result(call<ReadonlyArray<Status>>("tellActive", KEYS));
            // Without an answer each asks for its own, and hears why.
            yield* PubSub.publish(
              ticks,
              new Map(Result.isSuccess(all) ? all.success.map((s) => [s.gid, s]) : []),
            );
          }
        }),
      );
      // What it was last told and took, each by itself: one of them may fail.
      const told = new Map(Object.entries(options(now, way)));
      let rulesTold = blocked(now).join();
      const takeUp = Effect.gen(function* () {
        const before = now;
        const next = yield* settings.get;
        // Blocked first, so nothing gets through as the rest changes.
        const rules = blocked(next);
        if (rules.join() !== rulesTold) {
          yield* fs.writeFileString(`${list}.part`, rules.map((r) => `${r}\n`).join(""));
          yield* fs.rename(`${list}.part`, list);
          yield* call("changeGlobalOption", { "bt-peer-blocklist": list });
          rulesTold = rules.join();
        }
        const changed = Object.entries(options(next, way)).filter(([k, v]) => told.get(k) !== v);
        if (changed.length > 0) {
          yield* call("changeGlobalOption", Object.fromEntries(changed));
          for (const [k, v] of changed) told.set(k, v);
        }
        now = next;
        // Which of them it asks is each torrent's, taken up as it goes on.
        if (
          before.dht !== next.dht ||
          before.peerExchange !== next.peerExchange ||
          before.homeNetwork !== next.homeNetwork
        )
          for (const { nudge } of here.values()) nudge();
      });
      // Each time anew from what is set then, until it is so.
      yield* Effect.forkScoped(
        Stream.runForEach(settings.changes, () =>
          Effect.ignore(Effect.retry(takeUp, Schedule.spaced("1 second"))),
        ),
      );

      // ---- What is asked of it meanwhile.

      const ofRunning = <A>(
        id: TorrentId,
        none: A,
        of: (e: Entered) => Effect.Effect<A, SwarmFailed>,
      ) =>
        Effect.suspend(() => {
          const one = here.get(id);
          return one === undefined ? Effect.succeed(none) : of(one.e);
        });

      const peersOf = (id: TorrentId) =>
        Effect.map(call<ReadonlyArray<Peer>>("getPeers", id), (all) => all.map(peerOf));

      let reached = false;
      const place: Effect.Effect<SwarmPlace, SwarmFailed> = Effect.gen(function* () {
        // Asked before a torrent runs, it would open its port for the answer.
        if (here.size === 0) return { reached: reached ? "yes" : "unknown" } as const;
        const s = yield* call<Session>("getBtSessionStatus");
        for (const id of here.keys()) {
          if (reached) break;
          reached = (yield* peersOf(id)).some((p) => p.came);
        }
        return {
          ...(Number(s.listenPort) > 0 ? { port: Number(s.listenPort) } : {}),
          ...(s.externalIp === "" ? {} : { address: s.externalIp }),
          reached: reached ? "yes" : "unknown",
          ...(Number(s.mappedTcpPort) > 0
            ? { router: "opened" as const }
            : s.portMappingError === undefined
              ? {}
              : { router: "refused" as const }),
        } as const;
      });

      const swarm: Swarm = {
        find: (hashes, by) =>
          Effect.gen(function* () {
            const gid = randomBytes(8).toString("hex");
            const link = [
              ...(hashes.v1 === undefined ? [] : [`xt=urn:btih:${hashes.v1}`]),
              ...(hashes.v2 === undefined ? [] : [`xt=urn:btmh:1220${hashes.v2}`]),
              ...by.trackers.map((t) => `tr=${encodeURIComponent(t.url)}`),
            ].join("&");
            return yield* Effect.gen(function* () {
              yield* Effect.uninterruptible(
                Effect.mapError(
                  ask("addUri", [`magnet:?${link}`], {
                    gid,
                    dir: scratch,
                    "pause-metadata": "true",
                    "seed-ratio": "0",
                    // By what the call says alone: what is set may reach it before this.
                    "enable-dht": String(by.dht),
                    "enable-peer-exchange": String(by.peerExchange),
                    "bt-enable-lpd": String(now.homeNetwork),
                  }),
                  (x) =>
                    failed(/already being downloaded/i.test(x.message) ? "twice" : "refused_it", x),
                ),
              );
              for (;;) {
                const s = yield* statusOf(gid);
                if (over(s))
                  return yield* failed(
                    whyOf(s.errorCode, s.errorMessage ?? ""),
                    s.errorMessage ?? s.status,
                  );
                if (s.status === "paused" && s.bittorrent?.fileSelectionState === "awaiting") break;
                yield* Effect.sleep(ASKED);
              }
              const info = infoIn(yield* own(fs.readFile(notes(gid))));
              return info ?? (yield* failed("refused_it", "its contents can't be read"));
            }).pipe(Effect.raceFirst(Deferred.await(gone)), Effect.ensuring(drop(gid)));
          }),
        download: (t) => alone(t.id, run(t, false)),
        share: (t) =>
          Effect.andThen(
            alone(t.id, run(t, true)),
            Effect.fail(failed("program", "the sharing ended")),
          ),
        compare: (t, progress) =>
          alone(
            t.id,
            Effect.gen(function* () {
              const e = yield* enter(t);
              yield* own(fs.remove(kept(t.id), { force: true }));
              const has = yield* Effect.raceFirst(
                through(t, e, unmade(e), progress),
                Deferred.await(gone),
              );
              return yield* Effect.forEach(compared(e, has), (c, i) =>
                Effect.gen(function* () {
                  const { size, link } = e.read.content.entries[i]!;
                  if (link) return "wrong" as const;
                  // It looks no further than the torrent's own bytes.
                  const s = yield* Effect.option(fs.stat(path.join(t.folder, t.paths[i]!)));
                  return s._tag === "Some" && Number(s.value.size) === size
                    ? c
                    : ("wrong" as const);
                }),
              );
            }),
          ),
        peers: (id) => ofRunning(id, [], () => peersOf(id)),
        trackers: (id) =>
          ofRunning(id, [], () =>
            Effect.map(call<ReadonlyArray<TrackerSaid>>("getBtTrackers", id), (all) =>
              all.map(trackerNow),
            ),
          ),
        // By its pieces: of its own accord it says nothing of a file that is off.
        files: (id) =>
          ofRunning(id, [], (e) => Effect.map(piecesNow(id), (has) => bytesThere(e, has))),
        pieces: (id) =>
          ofRunning(id, new Uint8Array(), () =>
            Effect.map(piecesNow(id), (has) => new Uint8Array(has)),
          ),
        addPeers: (id, peers) =>
          ofRunning(id, undefined, () => Effect.asVoid(call("addBtPeers", id, peers))),
        askAgain: (id) =>
          ofRunning(id, undefined, () => Effect.asVoid(call("forceBtAnnounce", id))),
        place,
        networkChanged: Effect.sync(() => {
          for (const { nudge } of here.values()) nudge();
        }),
        ended: Deferred.await(gone),
      };
      return swarm;
    }) as Effect.Effect<Swarm, SwarmFailed, Spawner | FileSystem.FileSystem | Scope.Scope>,
};

// Eight characters by custom: two letters for the app, four digits for its version.
const peerId = ({ name, version }: { readonly name: string; readonly version: string }) => {
  const [a = 0, b = 0, c = 0] = version.split(/[^\d]+/).map(Number);
  const digit = (n: number) => Math.min(35, n).toString(36).toUpperCase();
  return `-${name.slice(0, 2).toUpperCase()}${digit(a)}${digit(b)}${digit(c)}0-`;
};

/** Of each entry, by the pieces that are right. */
const compared = (e: Entered, has: Buffer): ReadonlyArray<Compared> => {
  const { entries, pieces } = e.read.content;
  const right = (piece: number) => at(has, piece);
  const filled = entries.filter((f) => f.size > 0);
  const answers = new Map<number, Compared>();
  for (const [i, { at: from, size }] of filled.entries()) {
    const before = filled[i - 1];
    const ends = before === undefined ? 0 : before.at + before.size;
    const next = filled[i + 1]?.at ?? Infinity;
    let is: Compared = "right";
    const last = Math.floor((from + size - 1) / pieces.size);
    for (let p = Math.floor(from / pieces.size); p <= last; p++) {
      if (right(p)) continue;
      const shared = p * pieces.size < ends || (p + 1) * pieces.size > next;
      if (!shared) {
        is = "wrong";
        break;
      }
      is = "edges";
    }
    answers.set(from, is);
  }
  return entries.map((f) => (f.size === 0 ? "right" : answers.get(f.at)!));
};

/** The bytes of each entry that are in whole pieces. */
const bytesThere = (e: Entered, has: Buffer): ReadonlyArray<number> =>
  e.read.content.entries.map(({ at: from, size }, i) => {
    const cut = e.read.content.pieces.size;
    const [first, last] = piecesOf(e, i);
    let n = 0;
    for (let p = first; p <= last; p++)
      if (at(has, p)) n += Math.min(from + size, (p + 1) * cut) - Math.max(from, p * cut);
    return n;
  });

interface Session {
  readonly listenPort: string;
  readonly externalIp: string;
  readonly mappedTcpPort: string;
  readonly portMappingError?: string;
}
interface Peer {
  readonly ip: string;
  readonly port: string;
  readonly peerClientName: string;
  readonly incoming: string;
  readonly progress: string;
  readonly downloadSpeed: string;
  readonly uploadSpeed: string;
  readonly downloaded: string;
  readonly uploaded: string;
  readonly transport: "tcp" | "utp";
  readonly encryption: string;
  readonly flags: string;
  readonly sources: ReadonlyArray<string>;
}
const FOUND: { readonly [source: string]: PeerNow["foundBy"][number] } = {
  tracker: "tracker",
  dht: "dht",
  pex: "exchange",
  lsd: "home_network",
  resume: "earlier",
  incoming: "it_came",
};
const peerOf = (p: Peer): PeerNow => ({
  address: p.ip,
  port: Number(p.port),
  app: p.peerClientName,
  came: p.incoming === "true",
  has: Number(p.progress),
  down: Number(p.downloadSpeed),
  up: Number(p.uploadSpeed),
  received: Number(p.downloaded),
  sent: Number(p.uploaded),
  transport: p.transport,
  encrypted: p.encryption === "rc4" || p.encryption === "tls",
  flags: p.flags,
  foundBy: p.sources.flatMap((s) => FOUND[s] ?? []),
});

interface TrackerSaid extends Tracker {
  readonly status: string;
  readonly message?: string;
  readonly seeders?: string | number;
  readonly leechers?: string | number;
  readonly downloads?: string | number;
  readonly nextAnnounce?: string | number;
}
const counted = (n: string | number | undefined) =>
  n === undefined || !(Number(n) >= 0) ? undefined : Number(n);
const IS: { readonly [status: string]: TrackerNow["is"] } = {
  working: "working",
  updating: "asking",
  error: "failed",
};
const trackerNow = (t: TrackerSaid): TrackerNow => {
  const seeds = counted(t.seeders);
  const peers = counted(t.leechers);
  const downloads = counted(t.downloads);
  const next = counted(t.nextAnnounce);
  return {
    url: t.url,
    tier: Number(t.tier),
    is: IS[t.status] ?? "not_asked",
    ...(t.message === undefined || t.message === "" ? {} : { says: t.message }),
    ...(seeds === undefined ? {} : { seeds }),
    ...(peers === undefined ? {} : { peers }),
    ...(downloads === undefined ? {} : { downloads }),
    ...(next === undefined ? {} : { next }),
  };
};
