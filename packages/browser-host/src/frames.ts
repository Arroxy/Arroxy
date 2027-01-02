// A browser's native messaging, as Chrome's family and Firefox both speak it:
// each message a length in four bytes, in the computer's own byte order, then
// that many bytes of JSON in UTF-8.

import * as os from "node:os";
import { LONGEST_READ } from "@arroxy/contract/browserHost";

const little = os.endianness() === "LE";

/** One message as its frame. */
export const frame = (json: string): Buffer => {
  const body = Buffer.from(json, "utf8");
  const head = Buffer.alloc(4);
  if (little) head.writeUInt32LE(body.length);
  else head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
};

/**
 * Reads frames out of chunks as they come, each message given to `got`, read
 * from its JSON.  Answers whether it can go on: not once a length is past
 * `LONGEST_READ`, which is judged before a byte of that message is kept, nor
 * once a message isn't JSON, since either way what follows can't be trusted to
 * start a message.
 */
export const frameReader = (got: (message: unknown) => void): ((chunk: Buffer) => boolean) => {
  let parts: Array<Buffer> = [];
  let held = 0;
  // The length of the message being read, or none while its head is.
  let want: number | undefined;
  return (chunk) => {
    parts.push(chunk);
    held += chunk.length;
    for (;;) {
      const need = want ?? 4;
      if (held < need) return true;
      const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts, held);
      const taken = all.subarray(0, need);
      parts = [all.subarray(need)];
      held -= need;
      if (want === undefined) {
        want = little ? taken.readUInt32LE() : taken.readUInt32BE();
        if (want > LONGEST_READ) return false;
        continue;
      }
      want = undefined;
      let message: unknown;
      try {
        message = JSON.parse(taken.toString("utf8"));
      } catch {
        return false;
      }
      got(message);
    }
  };
};
