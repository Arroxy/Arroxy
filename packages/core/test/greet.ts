// A client through the handshake's proof and hello, as a real one drives
// it frame by frame: the hello it got, and a way to send and read the
// frames after.

import * as net from "node:net";
import { encodeFrame, proofMac, randomToken } from "@arroxy/contract/proof";

export type Frame = { readonly _tag: string; readonly [k: string]: unknown };

export const greet = async (endpoint: string, token: string) => {
  const socket = net.connect(endpoint);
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
  // Once closed, every read answers that it closed.
  let closed = false;
  socket.on("close", () => {
    closed = true;
    for (const w of waiting.splice(0)) w(undefined);
  });
  const next = () =>
    new Promise<Frame | undefined>((resolve) => {
      if (ready.length > 0) resolve(ready.shift());
      else if (closed) resolve(undefined);
      else waiting.push(resolve);
    });
  const send = (frame: object) => socket.write(encodeFrame(frame));
  const clientNonce = randomToken();
  send({ _tag: "challenge", nonce: clientNonce, kinds: ["token_hmac"] });
  const proof = await next();
  const daemonNonce = String(proof?.["nonce"]);
  send({
    _tag: "proof",
    kind: "token_hmac",
    mac: await proofMac(token, "client", clientNonce, daemonNonce),
  });
  send({ _tag: "hello", versions: { app: "0.0.0", contract: 1 }, capabilities: [], client: "cli" });
  return { hello: await next(), send, next, socket };
};
