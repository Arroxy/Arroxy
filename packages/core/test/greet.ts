// A client of the handshake, driven frame by frame as a real one drives
// it: `connect` sends nothing of its own; `greet` goes through the proof and
// hello, and gives the hello it got, with a way to send and read the frames
// after.

import * as net from "node:net";
import type { Duplex } from "node:stream";
import { encodeFrame, proofMac, randomToken } from "@arroxy/contract/proof";

export type Frame = { readonly _tag: string; readonly [k: string]: unknown };

/** `to`: the private socket's path or pipe, or a stream of its own, such as a WebSocket's. */
export const connect = (to: string | Duplex) => {
  const socket: Duplex = typeof to === "string" ? net.connect(to) : to;
  let buffer = "";
  const waiting: Array<(f: Frame | undefined) => void> = [];
  const ready: Array<Frame | undefined> = [];
  const push = (f: Frame | undefined) => {
    const w = waiting.shift();
    if (w !== undefined) w(f);
    else ready.push(f);
  };
  socket.on("data", (b: Buffer) => {
    buffer += b.toString("utf8");
    let i: number;
    while ((i = buffer.indexOf("\n")) >= 0) {
      push(JSON.parse(buffer.slice(0, i)) as Frame);
      buffer = buffer.slice(i + 1);
    }
  });
  // Once the daemon ended it, every read answers that it closed; a
  // WebSocket's stream ends without closing.
  let closed = false;
  const over = () => {
    closed = true;
    for (const w of waiting.splice(0)) w(undefined);
  };
  socket.on("end", over);
  socket.on("close", over);
  const next = () =>
    new Promise<Frame | undefined>((resolve) => {
      if (ready.length > 0) resolve(ready.shift());
      else if (closed) resolve(undefined);
      else waiting.push(resolve);
    });
  const send = (frame: object) => socket.write(encodeFrame(frame));
  return { send, next, socket };
};

export const greet = async (to: string | Duplex, token: string, client = "cli") => {
  const { send, next, socket } = connect(to);
  const clientNonce = randomToken();
  send({ _tag: "challenge", nonce: clientNonce, kinds: ["token_hmac"] });
  const proof = await next();
  const daemonNonce = String(proof?.["nonce"]);
  send({
    _tag: "proof",
    kind: "token_hmac",
    mac: await proofMac(token, "client", clientNonce, daemonNonce),
  });
  send({ _tag: "hello", versions: { app: "0.0.0", contract: 1 }, capabilities: [], client });
  return { hello: await next(), send, next, socket };
};
