// The frozen handshake and the discovery file, outside effect/rpc
// (ARCHITECTURE.md, Contract and handshake, "Every connection opens with a
// frozen handshake").  This file imports nothing from the rest of the
// contract: every type it needs is its own frozen copy, so no change to the
// contract can change a frame's shape.  An unknown value decodes as a
// plain string and an unknown frame as `unknown`, the frame the daemon
// answers with `unsupported`.
//
// Order on every connection:
//   C challenge -> D proof -> C proof        mutual proof, the daemon first
//   C hello     -> D hello                   versions, capabilities, state
//   C session | stop | update -> D reply     then effect/rpc, for `session`
// A client holding a session sends `stop` or `update` on a connection of
// its own.

import { Schema, SchemaTransformation } from "effect";

// Every string here is the core's own words or values, never a site's: the
// mark codec.ts's `OwnText` and `OwnJson` carry, frozen with the rest.
const own = { "x-own-text": true } as never;
const OwnText = Schema.String.annotate(own);
const OwnJson = Schema.Json.annotate(own);
// A size, which a client words as one by this name (client, text.ts).
const Bytes = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ identifier: "Bytes" });

// ---- Frozen copies.

const Unknown = Schema.TaggedStruct("unknown", {
  tag: OwnText,
  body: Schema.Record(OwnText, OwnJson),
});
const Wire = Schema.StructWithRest(Schema.Struct({ _tag: OwnText }), [
  Schema.Record(OwnText, OwnJson),
]);
const Kept = Wire.pipe(
  Schema.decodeTo(
    Unknown,
    SchemaTransformation.transform({
      decode: ({ _tag, ...body }: typeof Wire.Type) => ({
        _tag: "unknown" as const,
        tag: _tag,
        body,
      }),
      encode: ({ tag, body }: typeof Unknown.Encoded) => ({ ...body, _tag: tag }),
    }),
  ),
);
const frames = <const M extends ReadonlyArray<Schema.Top>>(members: M) =>
  Schema.Union([...members, Kept]);
const open = <const L extends readonly [string, ...Array<string>]>(values: L) =>
  Schema.Union([Schema.Literals(values), OwnText]);

const Instant = OwnText; // RFC 3339
const Params = Schema.Record(OwnText, OwnJson);
const Progress = Schema.Struct({
  done: Schema.optionalKey(Schema.Number),
  total: Schema.optionalKey(Schema.Number),
  unit: Schema.optionalKey(OwnText),
});
const ClientKind = open(["shell", "renderer", "phone", "cli", "mcp", "extension"]);

// ---- The codes the frames carry, which the served catalog also lists
// (codes.ts reads this table, never the other way round).

interface Entry {
  readonly message: string;
  readonly params: Schema.Struct.Fields;
}
const e = (message: string, params: Schema.Struct.Fields = {}): Entry => ({ message, params });

const keysOf = <T extends object>(t: T) =>
  Object.keys(t) as [keyof T & string, ...Array<keyof T & string>];
const Coded = <T extends object>(t: T) => ({
  code: open(keysOf(t)),
  params: Schema.optionalKey(Params),
  message: OwnText,
});

// Why a daemon that stays up after a failed boot can't serve sessions, and,
// on its `failed` lifecycle line, why one that failed before it listened
// exited with its own exit code.
export const bootFailures = {
  database_newer: e("The database is from a newer Arroxy (database version {schema})", {
    schema: Schema.Int,
  }),
  migration_failed: e("Updating the database failed at version {schema}", {
    schema: Schema.Int,
    backup: OwnText,
  }),
  // An upgrade of the database found too little room on the data folder's
  // drive, and changed nothing; `missing`: about how much more it needs.
  no_room: e(
    "There isn't enough room on the drive to update Arroxy's database. Free up about {missing}, then try again. Your downloads and settings are as they were",
    { path: OwnText, missing: Bytes },
  ),
  // The data folder's drive has no room for what the core writes as it
  // starts, an update's end included.
  disk_full: e(
    "The drive with Arroxy's data is full. Free up some room, then try again. Your downloads and settings are still there",
    { path: OwnText },
  ),
  network_filesystem: e("The data folder is on a network drive", { path: OwnText }),
  data_folder_unwritable: e("Can't write the data folder", { path: OwnText }),
  database_corrupt: e("The database is damaged", { path: OwnText }),
  // Another program held it for longer than the start waits.
  database_in_use: e("Another program is using the database", { path: OwnText }),
  install_broken: e("This install of Arroxy is damaged", { path: OwnText }),
  start_failed: e("Unexpected error: {cause}", { cause: OwnText }),
} satisfies Record<string, Entry>;

/**
 * What failed a daemon's boot: a `bootFailures` code with its parameters and
 * its English message, as a failed hello's state and the `failed` lifecycle
 * line carry it.
 */
export const BootFailure = Schema.Struct(Coded(bootFailures));
export type BootFailure = typeof BootFailure.Type;

export const daemonStates = {
  starting: e("Starting"),
  migrating: e("Updating its database", { from: Schema.Int, to: Schema.Int }),
  ready: e("Ready"),
  failed: e("Failed to start", { reason: BootFailure }),
  // Draining, after `stop`, Quit or a signal: it opens no session and exits.
  stopping: e("Stopping"),
} satisfies Record<string, Entry>;

export const refusals = {
  contract_mismatch: e("Contract {daemon} here, {client} in the client", {
    daemon: Schema.Int,
    client: Schema.Int,
  }),
  not_ready: e("Not ready: {state}", { state: OwnText }),
  proof_failed: e("The proof didn't match"),
} satisfies Record<string, Entry>;

// How this install updates, as the hello's offer says it.  `steps` comes
// as a `command`, with `quit` when Arroxy quits before it runs, or a
// `link` with `move` when moving Arroxy into the Applications folder first
// makes it update from the app; the move outranks the link, which goes
// beside it for clients that predate it, so a client shows the command,
// else the move, else the link.
export const updateHow = {
  through_core: e("Arroxy updates itself"),
  from_app: e("Update from the app"),
  steps: e("Update by hand", {
    command: Schema.optionalKey(OwnText),
    quit: Schema.optionalKey(Schema.Boolean),
    link: Schema.optionalKey(OwnText),
    move: Schema.optionalKey(Schema.Boolean),
  }),
} satisfies Record<string, Entry>;

// What an `update` frame answers; `steps` as in `updateHow`.
export const updates = {
  installing: e("Installing {version}", { version: OwnText }),
  from_app: e("Update from the app"),
  steps: e("Update by hand", {
    command: Schema.optionalKey(OwnText),
    quit: Schema.optionalKey(Schema.Boolean),
    link: Schema.optionalKey(OwnText),
    move: Schema.optionalKey(Schema.Boolean),
  }),
  up_to_date: e("Up to date"),
  failed: e("The update failed", { output: OwnText }),
} satisfies Record<string, Entry>;

// ---- Frames.

// The proof's kind.  `token_hmac`: HMAC-SHA256 with the discovery file's
// token over role label, client nonce and daemon nonce, so a proof never
// replays in the other direction and the token is never sent.  Remote
// transports add their kinds (a paired device's token) here.
const ProofKind = open(["token_hmac"]);
const Nonce = OwnText; // base64, 32 random bytes
const Mac = OwnText;

const Versions = Schema.Struct({
  app: OwnText, // the app version, which decides staleness
  contract: Schema.Int, // matched exactly to open a session
});
// Flags for what an addition can't announce through a field, such as a
// transport or an optional engine; a missing flag reads as the update offer.
const Capabilities = Schema.Array(OwnText);

export const ClientFrame = frames([
  Schema.TaggedStruct("challenge", { nonce: Nonce, kinds: Schema.Array(ProofKind) }),
  Schema.TaggedStruct("proof", { kind: ProofKind, mac: Mac }),
  Schema.TaggedStruct("hello", {
    versions: Versions,
    capabilities: Capabilities,
    client: ClientKind,
  }),
  // `language`: the OS locale of the app that opens the session, which
  // becomes its device's `locale`.  Why: the core's own OS locale is the
  // server's on a NAS, not the user's.
  // `shown`: the language that app shows its words in to a person who picked
  // none, by all their system's languages in order.  Titles follow it where
  // Arroxy has no words for `language`, the first of them.
  // `agent`: the name the agent app gives itself, from the MCP adapter; free
  // text, which the core only matches against the apps it knows (uses.ts).
  Schema.TaggedStruct("session", {
    language: Schema.optionalKey(OwnText),
    shown: Schema.optionalKey(OwnText),
    agent: Schema.optionalKey(OwnText),
  }),
  Schema.TaggedStruct("stop", {}), // drains, as Quit does, and ends the app
  Schema.TaggedStruct("update", {}),
]);

export const DaemonFrame = frames([
  Schema.TaggedStruct("proof", { kind: ProofKind, nonce: Nonce, mac: Mac }),
  Schema.TaggedStruct("hello", {
    versions: Versions,
    capabilities: Capabilities,
    daemon: Schema.Struct({ startId: OwnText, pid: Schema.Int, startedAt: Instant }),
    state: Schema.Struct({ ...Coded(daemonStates), progress: Schema.optionalKey(Progress) }),
    // The update this daemon has available, so a client on another contract
    // version, which can't open a session, still shows the update offer.
    update: Schema.optionalKey(
      Schema.Struct({ version: OwnText, how: Schema.Struct(Coded(updateHow)) }),
    ),
    // Only to a client that proved with the daemon's own token: the shell
    // computes its webview's proofs over this loopback port.
    loopback: Schema.optionalKey(Schema.Struct({ port: Schema.Int })),
  }),
  // The session is open; effect/rpc starts on this connection.  Clients
  // proving with the daemon's own token share one device.
  Schema.TaggedStruct("session", { device: OwnText }),
  Schema.TaggedStruct("refused", {
    ...Coded(refusals),
    older: Schema.optionalKey(open(["client", "daemon"])),
  }),
  Schema.TaggedStruct("stopping", {}),
  // Sent until `done`: progress where the core installs, else the code that
  // says how this install updates (from the app, or steps to show).
  Schema.TaggedStruct("update", {
    ...Coded(updates),
    progress: Schema.optionalKey(Progress),
    done: Schema.Boolean,
  }),
  Schema.TaggedStruct("unsupported", { frame: OwnText }),
]);

// In the data folder (ARCHITECTURE.md, Daemon, "The discovery file").  The
// daemon writes it only once it listens, so a client that reads it can
// connect.  Trusted only once the handshake shows the daemon it names.
export const DiscoveryFile = Schema.Struct({
  format: Schema.Int,
  endpoint: OwnText, // a Unix socket path, or a named pipe named with startId
  pid: Schema.Int,
  // When the daemon's runtime started, after the OS made its process, by
  // its own clock, in whole epoch milliseconds; any other value matches
  // nothing.  The PID is the daemon only while it runs the daemon's image
  // and the OS says it started no later than this plus a tenth of a second
  // for two clocks read apart.  No lower bound: no process that started
  // earlier can hold the PID now.  A stranger that got the PID started after
  // the daemon ended, so only a daemon that died within about a second of
  // starting could leave its PID to one that matches.  A wall-clock step
  // since moves the OS's reading on Linux: forward, the real daemon fails
  // the check; backward, the stranger's window grows by the step.
  pidStartedAt: OwnText,
  startId: OwnText,
  token: OwnText,
});

// The app's version, which every part of one build reports as its own:
// the daemon's hello, the clients' hellos and `--version`, and which the
// core's update check compares the feed's against.  Separate from the
// contract's.  A build that bundles for a package (the app's,
// packages/shell/package/bundle.ts, and the journey's,
// packages/journey/build.ts) puts in the version it gives the package; code
// run from source, as in development and tests, is `0.0.0-next`.
declare const __ARROXY_VERSION__: string | undefined;
export const APP_VERSION: string =
  typeof __ARROXY_VERSION__ === "string" ? __ARROXY_VERSION__ : "0.0.0-next";

/**
 * The exit codes a daemon that never listened ends with, frozen like the
 * handshake (ARCHITECTURE.md, Daemon, "Startup state"): another daemon
 * holds the data folder, or the start failed, which its `failed` lifecycle
 * line names.
 */
export const DAEMON_EXIT = { lockHeld: 3, bootFailed: 4 } as const;

/**
 * How long the handshake may take, in seconds: the daemon drops a
 * connection that hasn't finished it by then, and a client reads a daemon
 * that took the connection but didn't answer in time as hung
 * (ARCHITECTURE.md, Daemon, "Startup state").
 */
export const HANDSHAKE_SECONDS = 10;

/**
 * How long a start may take to answer, in seconds, the rule for each wait on
 * a daemon that is starting, but that the app gives a silent start nobody
 * waits in front of the longer one (packages/shell/src/daemon.ts, `silence`): a handshake's time, or a minute for a
 * program the OS translates from another processor's code, as Rosetta does
 * an x64 app on an Apple Silicon Mac, whose first start can take longer than
 * a handshake does (ARCHITECTURE.md, Daemon, "Startup state").  The shell's
 * limit on a silent start, a client's wait for a hello and a session, a
 * session's limit on a silent core, and the daemon's own limit on a connection that hasn't finished the handshake
 * all read it.
 */
export const startSeconds = (translated: boolean): number => (translated ? 60 : HANDSHAKE_SECONDS);

/**
 * One line the daemon writes to stdout per lifecycle event, for whatever
 * runs it, each naming its process as `pid` and its time as `at`:
 * `lock_taken` once it holds its data folder, before it listens,
 * `listening` once clients can reach it, `lock_held` before it
 * exits 3, `failed` with its `BootFailure` as `reason` (before
 * it exits 4, or, after listening, as its state turns failed), `ready`,
 * `stopping`, `stopped`.  A reader ignores events and fields it doesn't know.
 */
export type LifecycleLine =
  | FailedLine
  | { readonly event: string; readonly [field: string]: unknown };
export interface FailedLine {
  readonly event: "failed";
  readonly reason: BootFailure;
  readonly error?: string;
}

/** A lifecycle line the daemon wrote, or undefined for any other text. */
export const readLifecycle = (text: string): LifecycleLine | undefined => {
  let line: unknown;
  try {
    line = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof line !== "object" || line === null) return undefined;
  const { event } = line as { event?: unknown };
  if (typeof event !== "string") return undefined;
  if (event === "failed" && !Schema.is(BootFailure)((line as { reason?: unknown }).reason))
    return undefined;
  return line as LifecycleLine;
};

/**
 * The renderer's origin in the app: a privileged custom scheme the shell
 * serves the renderer from, the only frame its preload proves for, and the
 * `Origin` the daemon's loopback WebSocket accepts (ARCHITECTURE.md,
 * Security).
 */
export const RENDERER_SCHEME = "arroxy-app";
export const RENDERER_ORIGIN = `${RENDERER_SCHEME}://renderer`;

/** The address the daemon's loopback WebSocket listens on. */
export const LOOPBACK_HOST = "127.0.0.1";
