// A folder of files a web server serves, written by the release workflows
// through the store server (`store-server.ts`), which answers each request
// with `serve`.  Requests:
//
//   list                          a line `<sha256> <size> <name>` per file
//   get <name>                    the file's bytes; exit 3 when there is none
//   put <name> <size> <sha256>    the input becomes the file, whole or not at all
//   remove <name>                 the file is gone, whether it was there or not
//
// A name is a relative path of parts made of letters, digits and `._+-`,
// none starting with a dot, so no name leaves the folder or lands on a file
// the server keeps for itself.  A put whose bytes don't match its size and
// SHA-256 changes nothing, and a reader of the folder sees either the old
// file or the new one, never part of one: the bytes go to a sibling folder
// (`.<folder>.incoming`) and are renamed into place once checked.  Exit 2
// refuses a request.
//
// What the server must give it: Node 24.2 or newer (it runs `.ts` files and
// reads `import.meta.main`); the incoming folder on the folder's own
// filesystem, or a rename fails; the store server's user able to write both.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const NAME = /^(?!\.)[A-Za-z0-9._+-]+(?:\/(?!\.)[A-Za-z0-9._+-]+)*$/;

/** Whether `name` may name a file in a store. */
export const storeName = (name: string): boolean => name.length <= 512 && NAME.test(name);

class Refused extends Error {}

const filesUnder = (root: string): ReadonlyArray<string> =>
  fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter(storeName)
    .toSorted();

const hashFile = async (file: string) => {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
};

const put = async (
  root: string,
  name: string,
  size: number,
  sha256: string,
  input: NodeJS.ReadableStream,
) => {
  const incoming = path.join(path.dirname(root), `.${path.basename(root)}.incoming`);
  fs.mkdirSync(incoming, { recursive: true });
  const temp = path.join(incoming, `${process.pid}-${crypto.randomUUID()}`);
  try {
    const hash = crypto.createHash("sha256");
    let got = 0;
    const out = fs.openSync(temp, "wx", 0o644);
    try {
      for await (const chunk of input) {
        const bytes = chunk as Buffer;
        got += bytes.length;
        if (got > size) throw new Refused(`${name}: more than ${size} bytes`);
        hash.update(bytes);
        fs.writeSync(out, bytes);
      }
      fs.fsyncSync(out);
    } finally {
      fs.closeSync(out);
    }
    if (got !== size) throw new Refused(`${name}: ${got} bytes, not ${size}`);
    if (hash.digest("hex") !== sha256) throw new Refused(`${name}: not the SHA-256 ${sha256}`);
    const file = path.join(root, ...name.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
};

const send = async (output: NodeJS.WritableStream, chunk: Buffer | string) => {
  if (!output.write(chunk)) await new Promise((resolve) => output.once("drain", resolve));
};

/**
 * Answers `request` (the words above) for the store at `root`, reading a
 * put's bytes from `input` and writing its answer to `output`, waiting for
 * `output` to drain whenever it asks; returns the exit code once the last
 * write is handed to `output`, which the caller ends.
 */
export const serve = async (
  root: string,
  request: string,
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  errors: NodeJS.WritableStream,
): Promise<number> => {
  const [verb, name, ...rest] = request.trim().split(/\s+/);
  try {
    if (verb === "list" && name === undefined) {
      for (const n of filesUnder(root)) {
        const file = path.join(root, n);
        await send(output, `${await hashFile(file)} ${fs.statSync(file).size} ${n}\n`);
      }
      return 0;
    }
    if (name === undefined || !storeName(name)) throw new Refused(`usage: ${USAGE}`);
    const file = path.join(root, ...name.split("/"));
    if (verb === "get" && rest.length === 0) {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return 3;
      for await (const chunk of fs.createReadStream(file)) await send(output, chunk as Buffer);
      return 0;
    }
    if (verb === "remove" && rest.length === 0) {
      fs.rmSync(file, { force: true });
      return 0;
    }
    const [size, sha256] = rest;
    if (
      verb === "put" &&
      rest.length === 2 &&
      /^\d+$/.test(size ?? "") &&
      /^[0-9a-f]{64}$/.test(sha256 ?? "")
    ) {
      await put(root, name, Number(size), sha256 ?? "", input);
      return 0;
    }
    throw new Refused(`usage: ${USAGE}`);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    errors.write(`store: ${e.message}\n`);
    return 2;
  }
};

const USAGE = "list | get <name> | put <name> <size> <sha256> | remove <name>";
