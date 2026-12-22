// The little of the websocket protocol that a fake of an app's debugging port
// needs (take.test.ts, screens.test.ts).  Hand-written, after RFC 6455.

import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** One text frame, unmasked, as a server sends it. */
export const frame = (text: string) => {
  const body = Buffer.from(text);
  const head =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([head, body]);
};

/** The text of one masked client frame. */
export const unframe = (data: Buffer) => {
  let length = data[1]! & 127;
  let at = 2;
  if (length === 126) {
    length = data.readUInt16BE(2);
    at = 4;
  }
  const mask = data.subarray(at, at + 4);
  const body = data.subarray(at + 4, at + 4 + length);
  return Buffer.from(body.map((b, i) => b ^ mask[i % 4]!)).toString();
};

/** Answers a websocket's opening request, so `socket` carries frames from here on. */
export const accept = (req: IncomingMessage, socket: Duplex): void => {
  const key = createHash("sha1")
    .update(`${String(req.headers["sec-websocket-key"])}${GUID}`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`,
  );
};
