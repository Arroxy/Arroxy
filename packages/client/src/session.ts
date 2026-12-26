// The client's side of the protocol: the frozen handshake (the daemon proves
// itself first), the hellos, a session or `stop`, then effect/rpc on the
// same connection (ARCHITECTURE.md, Contract and handshake).
//
// The `client` package has a browser-safe root and a Node part.  The root,
// this file above all, speaks the protocol: the frames, the proof's order,
// hello, session and `stop`, and the packing of calls, over any frame
// channel with any prover, which checks the daemon's proof itself and gives
// only the client's.  Its node part (`src/node`) reads the data folder and
// handles processes: the discovery file, the lock, the token, PID identity,
// Force stop, and `connect()`, which composes the discovery file, the
// socket and a token prover in front of the root.  Lint keeps Node,
// `@arroxy/os` and `@effect/platform-node` out of the root.  Why: the
// renderer and the phone web app run the same protocol code as the CLI,
// and a webview never holds the token.

import { Cause, Data, Deferred, Effect, Layer, Schema, type Scope, Stream } from "effect";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";
import { CONTRACT_VERSION, Contract, serialization } from "@arroxy/contract/calls";
import {
  APP_VERSION,
  BootFailure,
  bootFailures,
  DaemonFrame,
  HANDSHAKE_SECONDS,
  startSeconds,
} from "@arroxy/contract/handshake";
import { proofMac, randomToken, sameMac } from "@arroxy/contract/proof";
import {
  catalogWords,
  type Coded,
  type CodedWords,
  type CodeKind,
  type Translate,
} from "./text.ts";

/**
 * Every reason a client has no session with a core: a `ConnectError`'s
 * code, or `no_display`, a start that found no desktop to show the app in,
 * or `quarantined`, one macOS held to ask whether to open the app.
 * Each has the catalog's words under `connect_failure`, which a test holds
 * it to, so a new one never reaches a person as the client's English.
 */
export const connectFailureCodes = [
  // `none_running` and `not_started` come only from a client that reads a
  // data folder: no daemon wrote its discovery file, or the one started
  // for it ended without proving itself.
  "none_running",
  "not_started",
  "unreachable",
  "not_answering",
  "proof_failed",
  "refused",
  // The daemon sent a frame out of turn, one the client can't read, or a
  // line too long to be one: a broken peer, which no wait mends.
  // `closed` means only that the connection ended.
  "unexpected_frame",
  // A frame the contract can't decode, after the handshake: the daemon and
  // this client don't agree, and the session ended on it.
  "unreadable_frame",
  "closed",
  "no_display",
  "quarantined",
] as const;

export class ConnectError extends Data.TaggedError("ConnectError")<{
  readonly code: Exclude<(typeof connectFailureCodes)[number], "no_display" | "quarantined">;
  readonly message: string;
  readonly refused?: {
    readonly code: string;
    readonly message: string;
    readonly params?: { readonly [k: string]: unknown };
    readonly older?: string;
  };
  // What failed a daemon's boot: on `not_started`, when the daemon named it
  // before it exited; on a `not_ready` refusal, the failed daemon's own.
  readonly failure?: BootFailure;
  // On `not_started` from opening the app: it found no display to show
  // itself on, as on a Linux computer with no desktop session, so the person
  // must open Arroxy themselves.
  readonly noDisplay?: true;
  // On `not_started` from opening the app on macOS: the app still carries
  // the quarantine of a download, so macOS asks whether to open it, in a
  // window of its own, before the app starts.
  readonly quarantined?: true;
  // On a `not_ready` refusal, the refusing daemon's app version, which
  // `open` always sets from its hello.
  readonly appVersion?: string;
  // On `unreachable` and `closed` from a client that reads a data folder:
  // the start its discovery file named, whose endpoint didn't answer or
  // closed the connection (`node/connect.ts` `local`).
  readonly startId?: string;
}> {}

// Whether `message` says `value` as a whole word, not inside a longer one.
const says = (message: string, value: string) =>
  value !== "" &&
  new RegExp(
    `(?<![\\p{L}\\p{N}])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`,
    "u",
  ).test(message);
// Whether a code's words name this parameter, whatever they show for it, as
// "630 MB" for a number of bytes.
const named = (failure: Coded, param: string) =>
  Object.hasOwn(bootFailures, failure.code) &&
  bootFailures[failure.code as keyof typeof bootFailures].message.includes(`{${param}}`);
/**
 * A failed boot, for a person: its code's words as `words` word it, then
 * each parameter those words don't already say, such as a failed
 * migration's backup, one per line: a path, the failure's own file or folder,
 * by itself.
 */
export const bootFailureText = (failure: Coded, words: CodedWords): string => {
  const said = words("boot_failure", failure);
  return [
    said,
    ...Object.entries((failure.params ?? {}) as object)
      .filter(([name, value]) => !(named(failure, name) || says(said, String(value))))
      .map(([name, value]) => (name === "path" ? String(value) : `${name}: ${String(value)}`)),
  ].join("\n");
};

/**
 * Why a client has no session with a core, as one coded line under its
 * catalog kind, which a client words (`text`) where it shows it: a failed
 * boot's, a handshake refusal's, a start that found no desktop to show the
 * app in or that macOS held to ask about it, else the connection's code; a
 * code the catalog doesn't word reads as its message.  A failed boot's
 * details beyond its words, such as a failed migration's backup, are
 * `failureLineText`'s.
 */
export const connectFailureLine = (
  e: ConnectError,
): Coded & { readonly kind: "boot_failure" | "handshake_refusal" | "connect_failure" } =>
  e.failure !== undefined
    ? { kind: "boot_failure", ...e.failure }
    : e.refused !== undefined
      ? { kind: "handshake_refusal", ...e.refused }
      : {
          kind: "connect_failure",
          code:
            e.noDisplay === true ? "no_display" : e.quarantined === true ? "quarantined" : e.code,
          message: e.message,
        };

/**
 * A coded line of why something failed, as `words` word it: a failed boot's
 * with each detail its words don't already say (`bootFailureText`).
 */
export const failureLineText = (
  l: Coded & { readonly kind: CodeKind },
  words: CodedWords,
): string => (l.kind === "boot_failure" ? bootFailureText(l, words) : words(l.kind, l));

/** Why a client has no session with a core, for a person: its line (`connectFailureLine`) in `t`'s words (`failureLineText`). */
export const connectFailureText = (t: Translate, e: ConnectError): string =>
  failureLineText(connectFailureLine(e), catalogWords(t));

/** How a channel's `next` fails once it cut off a daemon's over-long line. */
export const lineTooLong = () =>
  new ConnectError({
    code: "unexpected_frame",
    message: "The daemon sent a line longer than a frame can be",
  });

// One connection to a daemon, carrying the handshake's frames one at a time
// and then, handed over, effect/rpc's bytes.
export interface FrameChannel {
  // Each frame is its JSON text, which the channel only delimits.
  readonly send: (text: string) => Effect.Effect<void>;
  // The next frame, or undefined once the connection closed; fails
  // `unexpected_frame` once the channel cut off a daemon whose line grew
  // past `MAX_FRAME_LINE` (`lineTooLong`).
  readonly next: Effect.Effect<string | undefined, ConnectError>;
  // Ends the frames and hands every byte after the last one read to
  // effect/rpc, open for the scope.
  readonly rpc: Effect.Effect<Socket.Socket, ConnectError, Scope.Scope>;
  // Succeeds once the connection has closed, whichever side closed it.
  readonly closed: Effect.Effect<void>;
  // Closes the connection from this side: `closed` succeeds at once, never
  // waiting on the daemon, which may be hung.
  readonly close: Effect.Effect<void>;
}

// Proves the client to the daemon, after checking the daemon's proof
// itself: whoever holds the secret holds both proofs, so a webview's prover
// gives it only the client's.  Kinds are the contract's open set, so a
// newer daemon's kind reaches a prover as a plain string.
export interface Prover {
  // The proof kinds it can make, as the challenge offers them.
  readonly kinds: ReadonlyArray<string>;
  // `kind` is the daemon's, one of `kinds`.  A prover that can't reach its
  // secret rejects.
  readonly prove: (proof: {
    readonly kind: string;
    readonly clientNonce: string;
    readonly daemonNonce: string;
    readonly daemonMac: string;
  }) => Promise<{ readonly kind: string; readonly mac: string } | "proof_failed">;
}

// The `token_hmac` prover for a client that knows the daemon's token.
export const tokenProver = (token: string): Prover => ({
  kinds: ["token_hmac"],
  prove: async ({ clientNonce, daemonNonce, daemonMac }) =>
    // The root passes only an offered kind, and this one offers one.
    sameMac(daemonMac, await proofMac(token, "daemon", clientNonce, daemonNonce))
      ? { kind: "token_hmac", mac: await proofMac(token, "client", clientNonce, daemonNonce) }
      : "proof_failed",
});

const decodeFrame = Schema.decodeUnknownSync(
  DaemonFrame as unknown as Schema.Codec<unknown, unknown>,
);
type Frame = { readonly _tag: string; readonly [k: string]: unknown };
const frameOf = (text: string): Frame => {
  try {
    return decodeFrame(JSON.parse(text)) as Frame;
  } catch {
    return { _tag: "unknown" };
  }
};

export interface Hello {
  readonly versions: { readonly app: string; readonly contract: number };
  readonly daemon: { readonly startId: string; readonly pid: number; readonly startedAt: string };
  readonly state: {
    readonly code: string;
    readonly message: string;
    readonly params?: { readonly [k: string]: unknown };
  };
  readonly update?: { readonly version: string; readonly how: { readonly code: string } };
  // The loopback WebSocket's port, for a client proved with the daemon's
  // token: the shell gives its window this endpoint (`websocket.ts`).
  readonly loopback?: { readonly port: number };
}

/**
 * How long a client waits, in seconds, for a daemon that took its
 * connection to finish the handshake before it reads that daemon as hung:
 * `startSeconds`, the time the daemon itself gives a client, longer when
 * `translated`, the client's program running translated, whose daemon's
 * first start is slow too.  That is what every user gets.  Only a test that
 * waits out a hung daemon shortens it, by setting
 * `ARROXY_TEST_HANDSHAKE_SECONDS` in the client's environment to a number
 * from 1 to `HANDSHAKE_SECONDS`; any other value is ignored.  It bounds
 * every hello, a start's among them: a start waits for its daemon to
 * listen as long as `HANDSHAKE_SECONDS`, but each hello it sends then
 * has only this long.
 */
export const clientHandshakeSeconds = (
  env: { readonly [k: string]: string | undefined } | undefined = (
    globalThis as { readonly process?: { readonly env?: { [k: string]: string | undefined } } }
  ).process?.env,
  translated = false,
): number => {
  const asked = Number(env?.["ARROXY_TEST_HANDSHAKE_SECONDS"] ?? "");
  return asked >= 1 && asked <= HANDSHAKE_SECONDS ? asked : startSeconds(translated);
};
const handshakeWait = (translated: boolean) =>
  `${clientHandshakeSeconds(undefined, translated)} seconds` as const;

// Opens a channel and runs the proof and the hellos; `not_answering` when
// the daemon takes the connection and never finishes them.
const greet = <R>(
  channel: Effect.Effect<FrameChannel, ConnectError, R>,
  prover: Prover,
  client: string,
  translated = false,
) =>
  Effect.gen(function* () {
    const c = yield* channel;
    const send = (frame: object) => c.send(JSON.stringify(frame));
    const closed = new ConnectError({
      code: "closed",
      message: "The daemon closed the connection",
    });
    const expect = (tag: string) =>
      Effect.flatMap(c.next, (text) => {
        if (text === undefined) return Effect.fail(closed);
        const frame = frameOf(text);
        return frame._tag === "refused"
          ? Effect.fail(
              new ConnectError({
                code: "refused",
                message: String(frame["message"]),
                refused: frame as never,
              }),
            )
          : frame._tag === tag
            ? Effect.succeed(frame)
            : Effect.fail(
                new ConnectError({
                  code: "unexpected_frame",
                  message: `Expected ${tag}, got ${frame._tag}`,
                }),
              );
      });

    const clientNonce = randomToken();
    yield* send({ _tag: "challenge", nonce: clientNonce, kinds: prover.kinds });
    const proof = yield* expect("proof");
    const failed = (message: string) =>
      Effect.fail(new ConnectError({ code: "proof_failed", message }));
    const kind = String(proof["kind"]);
    // A daemon that can't prove it knows the secret is not ours: send nothing more.
    if (!prover.kinds.includes(kind))
      return yield* failed(`The daemon proved itself by ${kind}, which this client didn't offer`);
    const proved = yield* Effect.tryPromise({
      try: () =>
        prover.prove({
          kind,
          clientNonce,
          daemonNonce: String(proof["nonce"]),
          daemonMac: String(proof["mac"]),
        }),
      catch: (e) =>
        new ConnectError({
          code: "proof_failed",
          message: `This client couldn't check the daemon's proof: ${String(e)}`,
        }),
    });
    if (proved === "proof_failed") return yield* failed("The daemon's proof didn't match");
    yield* send({ _tag: "proof", kind: proved.kind, mac: proved.mac });
    yield* send({
      _tag: "hello",
      versions: { app: APP_VERSION, contract: CONTRACT_VERSION },
      capabilities: [],
      client,
    });
    const hello = (yield* expect("hello")) as unknown as Hello;
    return { channel: c, send, expect, hello };
  }).pipe(
    Effect.timeoutOrElse({
      duration: handshakeWait(translated),
      orElse: () =>
        Effect.fail(
          new ConnectError({
            code: "not_answering",
            message: `The daemon took the connection but didn't prove itself within ${handshakeWait(translated)}`,
          }),
        ),
    }),
  );

export interface Session {
  // The greeting's, taken before the session was asked for: its `state` may
  // say `starting` for a daemon that was ready by the time the session opened.
  readonly hello: Hello;
  readonly device: string;
  // A contract call: its answer as JSON, the core's refusal, `closed`
  // when the connection drops, or `unreadable_frame`.
  readonly call: (
    method: string,
    payload: unknown,
  ) => Effect.Effect<unknown, Refused | ConnectError>;
  // A contract watch's events.  Its consumer may call over this same session
  // from inside the stream and take its time: no other call's answer waits
  // on it.  The events it hasn't read yet are held without bound, so a
  // consumer that stops reading must end the stream.
  readonly watch: (payload: unknown) => Stream.Stream<unknown, Refused | ConnectError>;
  // Succeeds once the connection has closed: the daemon stopped or went
  // away, or the session's scope ended.
  readonly closed: Effect.Effect<void>;
  // Why the session ended, when it ended on a frame this client can't read
  // (`unreadable_frame`): no new session with the same daemon mends that.
  readonly broken?: () => ConnectError | undefined;
}

export class Refused extends Data.TaggedError("Refused")<{
  readonly refusal: { readonly [k: string]: unknown };
}> {}

// A session over the channel `channel` opens, for the scope.  A daemon
// whose boot failed refuses it `not_ready`, with the failure its hello named;
// one that never answers it is `not_answering` after a handshake's wait.
// `language`: the locale of the app or browser that opens it, which becomes
// its device's `locale` (contract handshake.ts); a command line or an
// agent's tool names none.  `agent`: the agent app's own name, from the MCP
// adapter.  `shown`: the language the app shows its words in, as that frame
// says.
export const open = <R>(
  channel: Effect.Effect<FrameChannel, ConnectError, R>,
  prover: Prover,
  client: string,
  translated = false,
  language?: string,
  agent?: string,
  shown?: string,
): Effect.Effect<Session, ConnectError, Scope.Scope | R> =>
  Effect.gen(function* () {
    const g = yield* greet(channel, prover, client, translated);
    yield* g.send({
      _tag: "session",
      ...(language === undefined ? {} : { language }),
      ...(agent === undefined ? {} : { agent }),
      ...(shown === undefined ? {} : { shown }),
    });
    const reason = g.hello.state.code === "failed" ? g.hello.state.params?.["reason"] : undefined;
    const failure = Schema.is(BootFailure)(reason) ? reason : undefined;
    const session = yield* Effect.mapError(g.expect("session"), (e) =>
      e.refused?.code !== "not_ready"
        ? e
        : new ConnectError({
            code: e.code,
            message: e.message,
            refused: e.refused,
            ...(failure === undefined ? {} : { failure }),
            appVersion: g.hello.versions.app,
          }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: handshakeWait(translated),
        orElse: () =>
          Effect.fail(
            new ConnectError({
              code: "not_answering",
              message: `The daemon said hello but didn't open the session within ${handshakeWait(translated)}`,
            }),
          ),
      }),
    );
    return {
      hello: g.hello,
      device: String(session["device"]),
      closed: g.channel.closed,
      ...(yield* rpcOver(g.channel, translated)),
    } satisfies Session;
  });

// The contract's calls over the bytes the handshake handed over on
// `channel`, open for the scope, packed as rpc.test.ts pins them
// (ARCHITECTURE.md, Contract and handshake, "One integer contract
// version").  effect/rpc pings the core every 5 s, and once the core has
// sent nothing for a start's time (`startSeconds`: a handshake's 10 s, or a
// minute for a `translated` client, whose core can stall while the OS
// translates its code for the first time) the channel closes: the session
// ends 10 to 15 s into a hang, 60 to 65 s for a translated client
// (ARCHITECTURE.md, Daemon, "A core that sends nothing for a start's time").
// Once the session ended, every call and watch, in flight or made after, fails
// with why: `not_answering` for a hung core, `unreadable_frame` for a frame it
// can't read, else `closed`.  One made after is refused before it is sent:
// effect/rpc reads the same socket again, and a write to it could wait forever.
export const rpcOver = (
  channel: Pick<FrameChannel, "rpc" | "close" | "closed">,
  translated = false,
): Effect.Effect<Pick<Session, "call" | "watch" | "broken">, ConnectError, Scope.Scope> =>
  Effect.gen(function* () {
    const raw = yield* channel.rpc;
    // Why the session ended, set once.
    let why: ConnectError | undefined;
    const ended = (e: ConnectError) => Effect.sync(() => void (why ??= e));
    yield* Effect.forkScoped(
      Effect.andThen(
        channel.closed,
        ended(new ConnectError({ code: "closed", message: "The daemon closed the connection" })),
      ),
    );
    // A frame this contract can't read is a daemon and a client that don't agree,
    // which no retry mends: the session ends, as `unreadable_frame`, for every call
    // and watch, even when the daemon's own close came first.  `effect/rpc` reports
    // a frame that is JSON but not the contract's as a defect of the request it
    // answers; a line that isn't JSON or isn't a frame it can fail no request with,
    // so `vetted` and `telling` see those first.
    // Settles once the session ended on a frame it can't read, for a call that
    // `effect/rpc` was not told about (its read loop may die first).
    const unreadableSeen = yield* Deferred.make<void>();
    const endUnreadable = Effect.andThen(
      Effect.sync(() => {
        if (why === undefined || why.code === "closed")
          why = new ConnectError({
            code: "unreadable_frame",
            message: "The daemon sent a frame this client can't read",
          });
      }),
      channel.close,
    ).pipe(
      // After the close, so what waits on it finds the channel closed.
      Effect.tap(() => Effect.sync(() => void Deferred.doneUnsafe(unreadableSeen, Effect.void))),
      Effect.map(() => why!),
    );
    // Every line the daemon writes is an object, as the contract's frames are: a
    // line that isn't ends the session at once, before `effect/rpc` reads it, since a
    // request it can fail may never come (a call left waiting on a daemon that goes on
    // answering pings).  Only a line's first and last characters are looked at, once
    // each, as the bytes come, so it costs a scan of them whatever a line's length.
    const vetted = (raw: Socket.Socket): Socket.Socket => {
      const decoder = new TextDecoder();
      // Whether the line being read has a character, and its latest.
      let started = false;
      let last = "";
      const scan = (piece: string): boolean => {
        let bad = false;
        for (let i = 0; i < piece.length;) {
          const nl = piece.indexOf("\n", i);
          const end = nl < 0 ? piece.length : nl;
          // A CR before the newline is the line's end, as `effect/rpc` takes it.
          const to = piece[end - 1] === "\r" ? end - 1 : end;
          if (to > i) {
            if (!started) bad ||= piece[i] !== "{";
            started = true;
            last = piece[to - 1]!;
          }
          if (nl < 0) break;
          if (started && last !== "}") bad = true;
          started = false;
          i = nl + 1;
        }
        return bad;
      };
      const check = (frames: ReadonlyArray<string | Uint8Array>) => {
        let bad = false;
        for (const f of frames)
          bad = scan(typeof f === "string" ? f : decoder.decode(f, { stream: true })) || bad;
        return bad ? Effect.asVoid(endUnreadable) : Effect.void;
      };
      return {
        ...raw,
        reader: Effect.map(raw.reader, (reader) => ({
          ...reader,
          pull: Effect.tap(reader.pull, check),
        })),
      };
    };
    // NDJSON as `effect/rpc` reads it, but a line it can't parse, which it fails only
    // the requests it can reach with, ends the session first, whatever is waiting.
    const telling = Layer.effect(
      RpcSerialization.RpcSerialization,
      Effect.map(RpcSerialization.RpcSerialization, (base) => ({
        ...base,
        makeUnsafe: () => {
          const parser = base.makeUnsafe();
          return {
            ...parser,
            decode: (data: Uint8Array | string) => {
              try {
                return parser.decode(data);
              } catch (e) {
                Effect.runFork(endUnreadable);
                throw e;
              }
            },
          };
        },
      })),
    ).pipe(Layer.provide(serialization));
    const silence = `${startSeconds(translated)} seconds` as const;
    const protocol = RpcClient.layerProtocolSocket({
      retryTransientErrors: false,
      pingTimeout: silence,
      onPingTimeout: Effect.andThen(
        ended(
          new ConnectError({
            code: "not_answering",
            message: `The daemon sent nothing for ${silence}`,
          }),
        ),
        channel.close,
      ),
    }).pipe(Layer.provide(Layer.succeed(Socket.Socket, vetted(raw))), Layer.provide(telling));
    // Built in the caller's scope: `Effect.provide` would close the protocol
    // as soon as the client is made.
    const services = yield* Layer.build(protocol);
    const rpc = yield* RpcClient.make(Contract).pipe(Effect.provide(services));
    // The scope ending is the session ending: `effect/rpc` then resumes each
    // request still waiting with an interruption, which is no caller's own,
    // so `endedUnder` reads it as why the session ended.  Added after the
    // client, so it runs before the client's finalizer.
    yield* Effect.addFinalizer(() =>
      ended(new ConnectError({ code: "closed", message: "The session ended" })),
    );
    const endedUnder = (cause: Cause.Cause<Refused | ConnectError>) =>
      why !== undefined && Cause.hasInterruptsOnly(cause) ? why : undefined;
    // A dropped connection is no refusal: the core is gone, not saying no.
    // `effect/rpc` fails a broken read as an `RpcClientError`, but its
    // socket protocol dies on a write error (`orDie`), and the read that
    // reports the close may come later: a write's socket error is that same
    // lost connection.  It also covers a write the socket refuses
    // synchronously, which only a client already tearing down makes.
    const lost = (message: string) => why ?? new ConnectError({ code: "closed", message });
    const writeBroke = (d: unknown): d is Socket.SocketError =>
      Socket.isSocketError(d) && d.reason._tag === "SocketWriteError";
    const asRefused = (e: unknown): Refused | ConnectError =>
      e instanceof ConnectError
        ? e
        : typeof e === "object" && e !== null && (e as { _tag?: unknown })._tag === "RpcClientError"
          ? lost(String((e as Error).message))
          : new Refused({
              refusal: (typeof e === "object" && e !== null
                ? e
                : { _tag: "error", message: String(e) }) as never,
            });
    return {
      broken: () => (why?.code === "unreadable_frame" ? why : undefined),
      call: (method, payload) =>
        Effect.suspend(() =>
          why !== undefined
            ? Effect.fail(why)
            : Effect.raceFirst(
                Effect.flatMap(Deferred.await(unreadableSeen), () => Effect.fail(why!)),
                rpc.call({ method, payload: payload as never }),
              ).pipe(
                Effect.mapError(asRefused),
                Effect.catchDefect((d) =>
                  writeBroke(d)
                    ? Effect.fail(lost(d.message))
                    : Schema.isSchemaError(d)
                      ? Effect.flatMap(endUnreadable, Effect.fail)
                      : Effect.die(d),
                ),
                Effect.catchCause((c) => {
                  const e = endedUnder(c);
                  return e === undefined ? Effect.failCause(c) : Effect.fail(e);
                }),
              ),
        ),
      watch: (payload) =>
        Stream.suspend(() =>
          why !== undefined
            ? Stream.fail(why)
            : (rpc.watch({ payload: payload as never }) as Stream.Stream<unknown, unknown>).pipe(
                // `effect/rpc` puts each chunk in the watch's queue of 16
                // from the session's one read loop, which waits while that
                // queue is full: a consumer awaiting a call's answer would
                // never get it.  Draining it into a buffer of the watch's own
                // keeps the read loop going.
                Stream.buffer({ capacity: "unbounded" }),
                Stream.mapError(asRefused),
                Stream.catchDefect((d) =>
                  writeBroke(d)
                    ? Stream.fail(lost(d.message))
                    : Schema.isSchemaError(d)
                      ? Stream.unwrap(Effect.map(endUnreadable, Stream.fail))
                      : Stream.die(d),
                ),
                Stream.catchCause((c) => {
                  const e = endedUnder(c);
                  return e === undefined ? Stream.failCause(c) : Stream.fail(e);
                }),
              ),
        ),
    };
  });

// The daemon's hello alone, on a connection of its own: works in every
// daemon state, a contract mismatch included, since the daemon refuses only
// the session.
export const hello = <R>(
  channel: Effect.Effect<FrameChannel, ConnectError, R>,
  prover: Prover,
  client: string,
  translated = false,
): Effect.Effect<Hello, ConnectError, Exclude<R, Scope.Scope>> =>
  Effect.scoped(Effect.map(greet(channel, prover, client, translated), (g) => g.hello));

// `stop`, on a connection of its own: works in every daemon state, and
// answers once the daemon has started to drain.
export const stop = <R>(
  channel: Effect.Effect<FrameChannel, ConnectError, R>,
  prover: Prover,
  client: string,
  translated = false,
): Effect.Effect<Hello, ConnectError, Exclude<R, Scope.Scope>> =>
  Effect.scoped(
    Effect.gen(function* () {
      const g = yield* greet(channel, prover, client, translated);
      yield* g.send({ _tag: "stop" });
      yield* g.expect("stopping");
      return g.hello;
    }),
  );
