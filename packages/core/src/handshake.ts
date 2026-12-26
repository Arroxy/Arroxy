// The daemon's side of the frozen handshake (contract, handshake.ts), on one
// connection, before effect/rpc starts.  It works in every daemon state, so
// any newer client can always stop an older daemon, broken or not.

import type { Duplex } from "node:stream";
import { Schema } from "effect";
import { type BootFailure, ClientFrame, updates } from "@arroxy/contract/handshake";
import { english } from "./english.ts";
import {
  encodeFrame,
  lineReader,
  MAX_FRAME_LINE,
  proofMac,
  randomToken,
  sameMac,
} from "@arroxy/contract/proof";
import { type AppUpdate, offerOf, type UpdateAnswer } from "./update.ts";

// The daemon's state, which both its hello and its session gate read: only
// a ready daemon opens sessions.  A stopping one still greets a client that
// connected before it stopped listening, saying so, and answers its `stop`.
export type DaemonState =
  | { readonly code: "starting" }
  | { readonly code: "migrating"; readonly params: { readonly from: number; readonly to: number } }
  | { readonly code: "ready" }
  | {
      readonly code: "failed";
      readonly params: { readonly reason: BootFailure };
    }
  | { readonly code: "stopping" };

const messages = {
  starting: "Starting",
  migrating: "Updating its database",
  ready: "Ready",
  failed: "Failed to start",
  stopping: "Stopping",
};

export interface DaemonView {
  readonly versions: { readonly app: string; readonly contract: number };
  readonly daemon: { readonly startId: string; readonly pid: number; readonly startedAt: string };
  readonly token: string;
  // Read when the hello is sent and when a session is asked for.
  readonly state: () => DaemonState;
  // Host's update check (update.ts): the release the hello offers, and
  // what an `update` frame answers.
  readonly update: () => AppUpdate | undefined;
  readonly updateAnswer: () => UpdateAnswer;
  // The loopback WebSocket's port, which the hello gives a client proved
  // with this start's token, such as the shell, whose window connects there.
  readonly loopback?: number;
}

export type Outcome =
  | {
      readonly _tag: "session";
      readonly client: string;
      readonly language?: string;
      readonly shown?: string;
      readonly agent?: string;
    }
  | { readonly _tag: "stop" }
  | { readonly _tag: "closed" };

// What a connection may send before the client proved itself: 64 KB in all,
// and this many unknown frames, each answered `unsupported`, so a newer
// client can still ask for a frame this daemon doesn't know.  Past either
// the connection ends, since any program on the computer can open one, and
// reading its frames would hold the thread that everything else runs on.
const UNPROVED_BYTES = MAX_FRAME_LINE;
const UNPROVED_UNKNOWN = 8;

const decode = Schema.decodeUnknownSync(ClientFrame as unknown as Schema.Codec<unknown, unknown>);

// Reads frames one line at a time; what follows the last frame read goes
// back to the connection for effect/rpc.  `trusted`: the client proved itself.
const lines = (socket: Duplex, trusted: () => boolean) => {
  const reader = lineReader();
  let unproved = 0;
  const onData = (chunk: Buffer) => {
    // Dropped unread: a line already whole is read even once the connection closed.
    if (!trusted() && (unproved += chunk.length) > UNPROVED_BYTES) return void socket.destroy();
    reader.push(chunk);
    if (reader.partial() > MAX_FRAME_LINE) socket.destroy();
  };
  socket.on("data", onData);
  socket.on("end", reader.end);
  socket.on("close", reader.end);
  return {
    next: reader.next,
    detach: () => {
      socket.off("data", onData);
      socket.off("end", reader.end);
      socket.off("close", reader.end);
      socket.pause();
      const rest = reader.rest();
      if (rest.length > 0) socket.unshift(rest);
    },
  };
};

const frameOf = (
  line: string | undefined,
): { readonly _tag: string; readonly [k: string]: unknown } | undefined => {
  if (line === undefined) return undefined;
  try {
    return decode(JSON.parse(line)) as { readonly _tag: string };
  } catch {
    return { _tag: "unknown", tag: "" };
  }
};

// On one connection, a local socket or named pipe, or a loopback
// WebSocket's stream, which carries the same lines.
export const handshake = async (socket: Duplex, view: DaemonView): Promise<Outcome> => {
  let trusted = false;
  const reader = lines(socket, () => trusted);
  const send = (frame: object) => socket.write(encodeFrame(frame));
  // Also once the client hung up: a WebSocket's stream closes only when both
  // its sides ended.
  const close = () => {
    socket.end();
    return { _tag: "closed" } as const;
  };
  const refuse = (code: string, message: string, extra: object = {}) => {
    send({ _tag: "refused", code, message, ...extra });
    return close();
  };
  let unknown = 0;
  const expect = async <T extends string>(tag: T) => {
    for (;;) {
      const f = frameOf(await reader.next());
      if (f === undefined) return undefined;
      if (f._tag === tag) return f;
      // An unknown frame gets `unsupported`; a known one out of order, or one
      // unknown too many before the proof, ends the connection.
      if (f._tag !== "unknown" || (!trusted && ++unknown > UNPROVED_UNKNOWN)) return undefined;
      send({ _tag: "unsupported", frame: String(f["tag"] ?? "") });
    }
  };

  // The mutual proof, the daemon first.
  const challenge = await expect("challenge");
  if (challenge === undefined) return refuse("proof_failed", "The proof didn't match");
  const clientNonce = String(challenge["nonce"]);
  if (!(challenge["kinds"] as ReadonlyArray<string>).includes("token_hmac"))
    return refuse("proof_failed", "The proof didn't match");
  const daemonNonce = randomToken();
  send({
    _tag: "proof",
    kind: "token_hmac",
    nonce: daemonNonce,
    mac: await proofMac(view.token, "daemon", clientNonce, daemonNonce),
  });
  const proof = await expect("proof");
  // The kind the client proved itself by, the token's until the daemon
  // checks another: only a client proved by the token learns the port.
  const proved = "token_hmac" as string;
  const want = await proofMac(view.token, "client", clientNonce, daemonNonce);
  if (proof === undefined || !sameMac(String(proof["mac"]), want))
    return refuse("proof_failed", "The proof didn't match");
  trusted = true;

  const hello = await expect("hello");
  if (hello === undefined) return close();
  const state = view.state();
  const update = view.update();
  send({
    _tag: "hello",
    versions: view.versions,
    capabilities: [],
    daemon: view.daemon,
    // Only the frame's own fields: a ready daemon's state holds its core too.
    state: {
      code: state.code,
      message: messages[state.code],
      ...("params" in state ? { params: state.params } : {}),
    },
    ...(update === undefined ? {} : { update: offerOf(update) }),
    ...(view.loopback === undefined || proved !== "token_hmac"
      ? {}
      : { loopback: { port: view.loopback } }),
  });

  for (;;) {
    const f = frameOf(await reader.next());
    if (f === undefined) return close();
    if (f._tag === "stop") {
      send({ _tag: "stopping" });
      return { _tag: "stop" };
    }
    if (f._tag === "update") {
      // No install updates through the core yet: this says how it updates.
      const answer = view.updateAnswer();
      send({
        _tag: "update",
        code: answer.code,
        ...(answer.params === undefined ? {} : { params: answer.params }),
        message: english(updates[answer.code], answer.params),
        done: true,
      });
      continue;
    }
    if (f._tag === "session") {
      const clientContract = (hello["versions"] as { contract?: unknown } | undefined)?.contract;
      if (clientContract !== view.versions.contract)
        return refuse(
          "contract_mismatch",
          `Contract ${view.versions.contract} here, ${String(clientContract)} in the client`,
          {
            params: { daemon: view.versions.contract, client: clientContract },
            older: Number(clientContract) < view.versions.contract ? "client" : "daemon",
          },
        );
      const current = view.state();
      if (current.code !== "ready")
        return refuse("not_ready", `Not ready: ${current.code}`, {
          params: { state: current.code },
        });
      reader.detach();
      const language = f["language"];
      const shown = f["shown"];
      return {
        _tag: "session",
        client: String(hello["client"]),
        ...(typeof language === "string" ? { language } : {}),
        ...(typeof shown === "string" ? { shown } : {}),
        ...(typeof f["agent"] === "string" ? { agent: f["agent"] } : {}),
      };
    }
    if (f._tag === "unknown") send({ _tag: "unsupported", frame: String(f["tag"] ?? "") });
    else return close();
  }
};
