// A program that runs all torrents at once.
//
// It is no downloader: a torrent's files are written where they stay, people
// fetch them from there for months, and most of it can be changed as it runs.
// Yet its calls are like a downloader's.  Each torrent is one call at a time,
// `download` or `share`, which the core ends by interrupting it, so what a
// person wants of a torrent is the core's alone to know (ARCHITECTURE.md,
// Engines, "Engines own no task's state").
//
// What every program behind this interface keeps to, whether by itself or by
// its adapter's doing:
// - It begins empty.  No torrent runs, and nothing goes to the network, but by a
//   call made since `open`.
// - It writes only to the paths a call names, those of files that are off left out,
//   and to its `leaves`.  The core makes each file that is wanted first, in a way
//   that fails where anything has the name, so nothing of anyone's is ever there.
// - What is shared is never written to.  A file that went missing or was changed
//   is not fetched again.
// - Nothing leaves but by its `Way`.  Where the way is gone, nothing leaves.
// - A tracker that leads into the home network, by its name or by sending the
//   program on, is not asked, unless others are looked for there (`homeNetwork`).
// - No error and no line for a log holds another person's address, or a
//   tracker's address past its host: many carry a key of the user's own.
//
// What it can't promise is the core's to see to: it sends whatever lies at a
// shared path, so the core looks that each file is still the one that was
// finished, before it shares and while it does.
//
// Nothing a stranger wrote reaches it as it came.  The core reads torrent files
// itself (`torrentFile.ts`) and hands on what it let through.

import { Data, type Effect, type FileSystem, type Scope } from "effect";
import type { Live, Spawner, ToolName, ToolRef } from "./values.ts";

/** The core's name for a torrent: 16 hex digits, the same for its whole life. */
export type TorrentId = string;

/**
 * How everything leaves.  Fixed while the program runs: for another way the core
 * closes it and opens one anew.
 *
 * `only`: by this one network connection, by the system's name for it.  Names,
 * such as a tracker's, may still be looked up over another one.  `socks5`: by
 * this proxy, which looks names up too.  The two don't go together, and no other
 * kind of proxy is a way: past each of them something would leave.
 */
export type Way =
  | { readonly _tag: "any" }
  | { readonly _tag: "only"; readonly connection: string }
  | { readonly _tag: "socks5"; readonly url: string };

/** What holds for all torrents.  A change is taken up as it runs. */
export interface SwarmSettings {
  readonly port: number;
  readonly askRouter: boolean; // to let others reach the port
  readonly transport: "both" | "tcp" | "utp";
  readonly encryption: "preferred" | "required" | "disabled";
  readonly anonymous: boolean; // doesn't say which app this is
  readonly dht: boolean;
  readonly peerExchange: boolean;
  // Looks for others on it, which lets trackers lead there too: the program tells
  // the two apart by nothing.
  readonly homeNetwork: boolean;
  readonly connections: number; // in all
  readonly uploads: number; // sent to at once, in all
  // Bytes a second for all torrents together; absent, as fast as it goes.
  readonly down?: number;
  readonly up?: number;
  readonly countOverhead: boolean; // the limits hold for the protocol's own bytes too
  // Addresses, blocks and ranges no part of a torrent is exchanged with.
  readonly blocked: ReadonlyArray<string>;
  // Nor anything else, as with a tracker or DHT.  So it always is where the home
  // network is left alone, which is blocked the same way.
  readonly blockTrackers: boolean;
  // What trackers are told instead of what was found.  Taken back, it holds until
  // the program is opened anew.
  readonly told?: { readonly address?: string; readonly port?: number };
}

export interface TorrentHashes {
  readonly v1?: string; // hex
  readonly v2?: string;
}

export interface Tracker {
  readonly url: string;
  readonly tier: number;
}

export type FilePriority = "off" | "normal" | "high" | "top";

/** How one torrent runs.  A change is taken up as it runs. */
export interface TorrentTuning {
  // One an entry of the torrent, in its order; `share` passes over it.  `off` for
  // each that is empty or a link: the core makes the empty ones itself.  One that
  // is switched on as it runs was made before.
  readonly priorities: ReadonlyArray<FilePriority>;
  readonly down?: number; // bytes/s, as in `SwarmSettings`
  readonly up?: number;
  readonly connections?: number;
  readonly uploads?: number;
  readonly inOrder: boolean;
  readonly endsFirst: boolean; // each file's first and last piece before the rest
  readonly superSeed: boolean;
  readonly dht: boolean;
  readonly peerExchange: boolean;
  // All of them: nothing else is asked.
  readonly trackers: ReadonlyArray<Tracker>;
  readonly webSeeds: ReadonlyArray<string>;
}

/** A torrent, and where its files are. */
export interface Torrent {
  readonly id: TorrentId;
  // Its torrent file, as the core wrote it (`torrentFile.ts`).
  readonly file: Uint8Array;
  readonly folder: string;
  // Each entry's path in `folder`, also of the ones that are off, where nothing
  // need be: it makes none there.  A piece that
  // reaches into one that is off goes to `leaves`.  A program that counts other
  // entries than these, or other sizes, is given none of it (`refused_it`).
  readonly paths: ReadonlyArray<string>;
  readonly tuning: Live<TorrentTuning>;
  readonly report: (r: TorrentReading) => Effect.Effect<void>; // about twice a second
}

/** How a running torrent is doing. */
export interface TorrentReading {
  // `reading`: it reads through the files that are there.
  readonly doing: "starting" | "reading" | "fetching" | "sharing";
  readonly done: number; // bytes of the files wanted
  readonly total: number;
  readonly down: number; // bytes/s
  readonly up: number;
  // Of this call alone; the core adds up a torrent's calls.
  readonly received: number;
  readonly sent: number;
  // Connected now, and, where a tracker says, there in all.
  readonly seeds: number;
  readonly peers: number;
  readonly seedsInAll?: number;
  readonly peersInAll?: number;
  readonly copies?: number; // of the whole torrent among those connected
}

export interface PeerNow {
  readonly address: string;
  readonly port: number;
  readonly app: string; // a stranger's word
  readonly came: boolean; // it connected to us, which proves that others can
  readonly has: number; // 0 to 1
  readonly down: number; // bytes/s, from it
  readonly up: number;
  readonly received: number;
  readonly sent: number;
  readonly transport: "tcp" | "utp";
  readonly encrypted: boolean;
  readonly flags: string; // the letters other torrent apps use
  readonly foundBy: ReadonlyArray<
    "tracker" | "dht" | "exchange" | "home_network" | "earlier" | "it_came"
  >;
}
export interface TrackerNow extends Tracker {
  readonly is: "working" | "asking" | "failed" | "not_asked";
  readonly says?: string; // a stranger's words
  readonly seeds?: number;
  readonly peers?: number;
  readonly downloads?: number;
  readonly next?: number; // seconds until it is asked again
}
/** What the program knows of its own place in the network. */
export interface SwarmPlace {
  readonly port?: number; // it listens at; absent where it can't
  readonly address?: string; // as others see this computer
  // `unknown` also where the router only says yes: that proves nothing.
  readonly reached: "yes" | "unknown";
  readonly router?: "opened" | "refused";
}

/**
 * Why a torrent's call, or the program, ended.  `refused_it`: the program doesn't
 * take this torrent; `twice`: another one that runs is the same; `gone`: a file it
 * shares isn't there; `no_room`, `not_allowed` and `drive`: a file couldn't be
 * written or read, for want of room, of leave, or for anything else; `way`: it
 * can't leave by its way, as where the connection isn't there; `program`: it ended
 * or gave no answer, and so does every call on it; `tool`: there is no program to
 * open, or none that may be.
 */
export class SwarmFailed extends Data.TaggedError("SwarmFailed")<{
  readonly why:
    | "refused_it"
    | "twice"
    | "gone"
    | "no_room"
    | "not_allowed"
    | "drive"
    | "way"
    | "program"
    | "tool";
  readonly raw: string;
}> {}

/**
 * Whether a file that was there already is the torrent's.  `edges`: all that can
 * be told is right, but a piece at its start or end is shared with a file that
 * isn't.
 */
export type Compared = "right" | "edges" | "wrong";

/** The program, running. */
export interface Swarm {
  /**
   * What the torrent of these hashes holds, asked of others for as long as it
   * takes: its `info` as it came, which the core holds to the hashes.  Writes
   * nothing in any folder of the user's, and keeps nothing.  Nobody else is asked
   * than `by` says, for all of the call.
   */
  readonly find: (
    hashes: TorrentHashes,
    by: Pick<TorrentTuning, "trackers" | "dht" | "peerExchange">,
  ) => Effect.Effect<Uint8Array, SwarmFailed>;
  /**
   * Fetches what is wanted and shares it meanwhile.  Succeeds once all that is
   * wanted is there, right, and safely on its drive, so at once where all of it is
   * empty.
   *
   * It goes on from what it noted of the torrent only where the last call on it
   * ended well, whatever ended since: the program, Arroxy or the power.  Else it
   * reads the files through first, and shares nothing before it has.
   */
  readonly download: (t: Torrent) => Effect.Effect<void, SwarmFailed>;
  /**
   * Shares what is there, until it is interrupted, and writes to no file.  Reads
   * the files through first where `download` would.
   */
  readonly share: (t: Torrent) => Effect.Effect<never, SwarmFailed>;
  /**
   * Which files at `paths` are the torrent's: one answer an entry.  For files that
   * were there already, or may have been changed.  Writes nothing and asks nobody.
   * What it finds is noted, so a call after it needn't read them again.
   */
  readonly compare: (
    t: Pick<Torrent, "id" | "file" | "folder" | "paths">,
    progress: (done: number) => Effect.Effect<void>,
  ) => Effect.Effect<ReadonlyArray<Compared>, SwarmFailed>;

  // Of a torrent a call runs for; empty for any other.
  readonly peers: (id: TorrentId) => Effect.Effect<ReadonlyArray<PeerNow>, SwarmFailed>;
  readonly trackers: (id: TorrentId) => Effect.Effect<ReadonlyArray<TrackerNow>, SwarmFailed>;
  /** The bytes there of each entry, by whole pieces. */
  readonly files: (id: TorrentId) => Effect.Effect<ReadonlyArray<number>, SwarmFailed>;
  /** A bit a piece that is there, the first one highest. */
  readonly pieces: (id: TorrentId) => Effect.Effect<Uint8Array, SwarmFailed>;
  /** Connects to these, each `address:port`, as the user typed them. */
  readonly addPeers: (
    id: TorrentId,
    peers: ReadonlyArray<string>,
  ) => Effect.Effect<void, SwarmFailed>;
  /** Asks its trackers and the others for more people now. */
  readonly askAgain: (id: TorrentId) => Effect.Effect<void, SwarmFailed>;

  readonly place: Effect.Effect<SwarmPlace, SwarmFailed>;
  /** The computer's network changed: takes up the new one now, by the same way. */
  readonly networkChanged: Effect.Effect<void, SwarmFailed>;
  /** Fails when the program ends by itself, and never succeeds. */
  readonly ended: Effect.Effect<never, SwarmFailed>;
}

export interface SwarmProgram {
  readonly tool: ToolName;
  /**
   * Starts the program, tied to `way`.  It runs until the scope closes, which
   * ends its calls as an interruption does.
   */
  readonly open: (o: {
    readonly tool: ToolRef;
    // Its notes, kept from one run to the next.  No other program uses it.  No
    // secret stays in it once the program runs.
    readonly folder: string;
    readonly way: Way;
    readonly settings: Live<SwarmSettings>;
    readonly app: { readonly name: string; readonly version: string }; // as others are told
  }) => Effect.Effect<Swarm, SwarmFailed, Spawner | FileSystem.FileSystem | Scope.Scope>;
  /**
   * Forgets all it noted in its `folder` of a torrent no call runs for, whether it
   * runs or not.  Touches no file of the torrent.
   */
  readonly forget: (
    folder: string,
    id: TorrentId,
  ) => Effect.Effect<void, SwarmFailed, FileSystem.FileSystem>;
  /**
   * The names of what the program may leave in a torrent's `folder` beside its
   * files.  The core makes sure of them as of a path, and they move and go with the
   * files.
   */
  readonly leaves: (hashes: TorrentHashes) => ReadonlyArray<string>;
}
