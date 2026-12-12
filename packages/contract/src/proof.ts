// The handshake's frames as bytes, and the `token_hmac` proof both sides
// compute (handshake.ts).  Frozen with the frames: a test pins the bytes.
//
// On a byte stream (the local socket or named pipe) a frame is one line of
// JSON, UTF-8, ended by "\n".  The proof is
// HMAC-SHA256, keyed by the discovery file's token (base64), over
// `arroxy-proof-v1\n<role>\n<client nonce>\n<daemon nonce>`, sent as base64.
// The role label keeps a proof from replaying in the other direction.
// Web Crypto, so the shell's webview and Node compute it the same way.

interface Subtle {
  importKey(
    format: "raw",
    key: Uint8Array,
    algorithm: { name: "HMAC"; hash: "SHA-256" },
    extractable: false,
    usages: ReadonlyArray<"sign">,
  ): Promise<unknown>;
  sign(algorithm: "HMAC", key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
}
interface Globals {
  readonly crypto: { readonly subtle: Subtle; getRandomValues(a: Uint8Array): Uint8Array };
  btoa(s: string): string;
  atob(s: string): string;
  readonly TextEncoder: new () => { encode(s: string): Uint8Array };
  readonly TextDecoder: new (
    label: "utf-8",
    options: { ignoreBOM: true },
  ) => { decode(b: Uint8Array): string };
}
const g = globalThis as unknown as Globals;

const toBase64 = (bytes: Uint8Array) => g.btoa(String.fromCharCode(...bytes));
const fromBase64 = (s: string) => Uint8Array.from(g.atob(s), (c) => c.charCodeAt(0));

export type Role = "daemon" | "client";

export const proofMac = async (
  token: string,
  role: Role,
  clientNonce: string,
  daemonNonce: string,
): Promise<string> => {
  const key = await g.crypto.subtle.importKey(
    "raw",
    fromBase64(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const data = new g.TextEncoder().encode(
    `arroxy-proof-v1\n${role}\n${clientNonce}\n${daemonNonce}`,
  );
  return toBase64(new Uint8Array(await g.crypto.subtle.sign("HMAC", key, data)));
};

// 32 random bytes, base64: a nonce, or a token.
export const randomToken = (): string => toBase64(g.crypto.getRandomValues(new Uint8Array(32)));

// Constant-time, so a wrong proof leaks nothing about the right one.
export const sameMac = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

// The longest handshake line either side reads: one that grows past it
// without ending closes the connection, so an endpoint that never proves
// itself can't make the other side buffer without limit.
export const MAX_FRAME_LINE = 64 * 1024;

// One frame on a byte stream: its JSON text ended by "\n".
export const frameLine = (text: string): string => `${text}\n`;

export const encodeFrame = (frame: object): string => frameLine(JSON.stringify(frame));

// Splits a byte stream into frames' lines, both sides' reader of the
// handshake.  Bytes become text only as whole lines, so a character a chunk
// boundary cuts stays whole.  A line is taken only when asked for, so
// `rest()` hands effect/rpc every byte the handshake didn't read.
export interface LineReader {
  readonly push: (chunk: Uint8Array) => void;
  // The stream ended: every read after the lines already whole answers undefined.
  readonly end: () => void;
  // The next whole line without its "\n", or undefined once the stream
  // ended without one.
  readonly next: () => Promise<string | undefined>;
  // How many bytes of the line still arriving it holds, for a reader that
  // caps a line's length.
  readonly partial: () => number;
  // Every byte not read, whole lines included.
  readonly rest: () => Uint8Array;
}

export const lineReader = (): LineReader => {
  // Chunks are joined only when a line is taken, not on every push.
  let chunks: Array<Uint8Array> = [];
  let lines = 0;
  let partial = 0;
  let ended = false;
  const waiting: Array<(line: string | undefined) => void> = [];
  const joined = () => {
    if (chunks.length > 1) {
      const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      chunks = [all];
    }
    return chunks[0] ?? new Uint8Array(0);
  };
  const take = () => {
    const buffer = joined();
    const i = buffer.indexOf(0x0a);
    lines--;
    chunks = [buffer.subarray(i + 1)];
    return new g.TextDecoder("utf-8", { ignoreBOM: true }).decode(buffer.subarray(0, i));
  };
  const wake = () => {
    while (waiting.length > 0 && (lines > 0 || ended))
      waiting.shift()!(lines > 0 ? take() : undefined);
  };
  return {
    push: (chunk) => {
      chunks.push(chunk);
      const last = chunk.lastIndexOf(0x0a);
      if (last < 0) partial += chunk.length;
      else {
        partial = chunk.length - last - 1;
        for (const b of chunk) if (b === 0x0a) lines++;
      }
      wake();
    },
    end: () => {
      ended = true;
      wake();
    },
    next: () =>
      new Promise((resolve) => {
        waiting.push(resolve);
        wake();
      }),
    partial: () => partial,
    rest: () => joined(),
  };
};
