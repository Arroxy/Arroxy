// The `.tar.br` archives the manifest points at: a ustar archive
// compressed with Brotli, read and written with `node:zlib` alone.
// The reader takes only what a tool's folder holds,
// regular files, folders and symlinks, and refuses anything that could
// reach outside the target: an absolute path, a `..` step, any write
// through a symlink, and a symlink whose target isn't `safeLink`.  Links
// are judged by their text alone, never by resolving them, since a path
// library resolves `..` after substituting a link and the kernel after
// following it.  On Windows, whose tools folders hold no links and where
// only some users may make one, every link is refused.  The writer is
// deterministic, so the same folder always packs to the same bytes with the
// same zlib: sorted entries, a fixed mtime, owner 0, modes 0755 or 0644.
// It refuses links the reader would on the package's platform.  It also
// writes a tool's source as a plain, uncompressed tar the same way.

import * as fs from "node:fs";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as zlib from "node:zlib";
import { isInsidePath } from "./manifest.ts";

const BLOCK = 512;

// Whether a link at `at` (a path inside the archive) to `target` stays
// inside: a relative target of zero or more leading `..` steps, no more
// than `at` has folders above it, then plain names.  Since nothing is ever
// written through a link, every folder a leading `..` climbs is a real
// one, and each plain name either is a real entry or a link judged the
// same way, so no chain of links leads out.
export const safeLink = (at: string, target: string): boolean => {
  if (target === "" || target.includes("\\") || /^[A-Za-z]:/.test(target)) return false;
  const parts = target.split("/");
  const plain = parts.findIndex((p) => p !== "..");
  const ups = plain === -1 ? parts.length : plain;
  const rest = parts.slice(ups);
  if (rest.some((p) => p === "" || p === "." || p === "..")) return false;
  return ups <= at.split("/").length - 1;
};

export type TarEntry =
  | {
      readonly path: string;
      readonly kind: "file";
      readonly executable: boolean;
      readonly from: string | Uint8Array; // a file to copy, or the bytes
    }
  | { readonly path: string; readonly kind: "dir" }
  | { readonly path: string; readonly kind: "symlink"; readonly target: string };

// ---- Writing

const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, "0")}\0`;

const splitName = (name: string): readonly [prefix: string, name: string] => {
  if (Buffer.byteLength(name) <= 100) return ["", name];
  for (let i = name.indexOf("/"); i !== -1; i = name.indexOf("/", i + 1)) {
    const prefix = name.slice(0, i);
    const rest = name.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) return [prefix, rest];
  }
  throw new Error(`path too long for ustar: ${name}`);
};

const header = (e: TarEntry, size: number): Buffer => {
  const h = Buffer.alloc(BLOCK);
  const [prefix, name] = splitName(e.kind === "dir" ? `${e.path}/` : e.path);
  const mode =
    e.kind === "file" ? (e.executable ? 0o755 : 0o644) : e.kind === "dir" ? 0o755 : 0o777;
  h.write(name, 0, 100, "utf8");
  h.write(octal(mode, 8), 100, "ascii");
  h.write(octal(0, 8), 108, "ascii"); // uid
  h.write(octal(0, 8), 116, "ascii"); // gid
  h.write(octal(size, 12), 124, "ascii");
  h.write(octal(0, 12), 136, "ascii"); // mtime
  h.write("        ", 148, "ascii"); // checksum, counted as spaces
  h.write(e.kind === "file" ? "0" : e.kind === "dir" ? "5" : "2", 156, "ascii");
  if (e.kind === "symlink") {
    if (Buffer.byteLength(e.target) > 100) throw new Error(`link too long: ${e.target}`);
    h.write(e.target, 157, 100, "utf8");
  }
  h.write("ustar\u000000", 257, "ascii");
  h.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return h;
};

async function* blocks(entries: ReadonlyArray<TarEntry>): AsyncGenerator<Uint8Array> {
  for (const e of entries) {
    if (e.kind !== "file") {
      yield header(e, 0);
      continue;
    }
    const size = typeof e.from === "string" ? fs.statSync(e.from).size : e.from.length;
    yield header(e, size);
    let written = 0;
    if (typeof e.from === "string")
      for await (const chunk of fs.createReadStream(e.from) as AsyncIterable<Buffer>) {
        written += chunk.length;
        yield chunk;
      }
    else {
      written = e.from.length;
      yield e.from;
    }
    if (written !== size) throw new Error(`${e.path} changed while packing`);
    if (size % BLOCK !== 0) yield Buffer.alloc(BLOCK - (size % BLOCK));
  }
  yield Buffer.alloc(2 * BLOCK);
}

// How hard Brotli works: `best` for what users download, once per release
// (single-threaded, minutes per tool); `quick` for dev and CI caches,
// which only tests unpack.
export type Packing = "best" | "quick";

// Writes `entries` as they are, in their order, checking nothing but
// ustar's limits.  Tests use it to make archives the reader must refuse.
export const packEntries = async (
  entries: ReadonlyArray<TarEntry>,
  archive: string,
  packing: Packing = "best",
): Promise<void> =>
  pipeline(
    Readable.from(blocks(entries)),
    zlib.createBrotliCompress({
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: packing === "best" ? 11 : 4,
        [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      },
    }),
    fs.createWriteStream(archive),
  );

// Every entry under `folder`, sorted by path, each under `prefix`.  Symlinks
// stay links, unless `links` is false.
const folderEntries = (folder: string, links: boolean, prefix = ""): Array<TarEntry> => {
  const entries: Array<TarEntry> = [];
  const walk = (rel: string) => {
    for (const name of fs.readdirSync(path.join(folder, rel))) {
      const r = rel === "" ? name : `${rel}/${name}`;
      const full = path.join(folder, r);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        const target = fs.readlinkSync(full);
        if (!links || !safeLink(r, target)) throw new Error(`refused link: ${r} -> ${target}`);
        entries.push({ path: prefix + r, kind: "symlink", target });
      } else if (st.isDirectory()) {
        entries.push({ path: prefix + r, kind: "dir" });
        walk(r);
      } else if (st.isFile())
        entries.push({
          path: prefix + r,
          kind: "file",
          executable: (st.mode & 0o111) !== 0,
          from: full,
        });
      else throw new Error(`not a file, folder or link: ${full}`);
    }
  };
  walk("");
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
};

// Packs everything under `folder`, sorted by path.  Symlinks stay links,
// unless `links` is false, as for a Windows package, whose reader refuses
// them all.
export const packTarBr = async (
  folder: string,
  archive: string,
  packing: Packing = "best",
  links = true,
): Promise<void> => packEntries(folderEntries(folder, links), archive, packing);

// Packs everything under `folder` as an uncompressed tar, as `packTarBr`
// does but each path under `prefix` (`""`, or a folder name ending in
// `/`): for files people unpack with any tar, such as a tool's source.
export const packTar = async (folder: string, archive: string, prefix = ""): Promise<void> =>
  pipeline(
    Readable.from(
      blocks(
        prefix === ""
          ? folderEntries(folder, true)
          : [
              { path: prefix.replace(/\/$/, ""), kind: "dir" as const },
              ...folderEntries(folder, true, prefix),
            ],
      ),
    ),
    fs.createWriteStream(archive),
  );

// ---- Reading

// Pulls exact byte counts out of a chunked stream.
const puller = (source: AsyncIterator<Buffer>) => {
  let buf: Buffer = Buffer.alloc(0);
  let ended = false;
  const more = async () => {
    const r = await source.next();
    if (r.done === true) ended = true;
    else buf = buf.length === 0 ? r.value : Buffer.concat([buf, r.value]);
  };
  return {
    // `n` bytes, or undefined at a clean end.
    take: async (n: number): Promise<Buffer | undefined> => {
      while (buf.length < n && !ended) await more();
      if (buf.length < n) {
        if (buf.length === 0) return undefined;
        throw new Error("archive cut short");
      }
      const out = buf.subarray(0, n);
      buf = buf.subarray(n);
      return out;
    },
    // Up to `n` bytes, at least one.
    some: async (n: number): Promise<Buffer> => {
      while (buf.length === 0 && !ended) await more();
      if (buf.length === 0) throw new Error("archive cut short");
      const out = buf.subarray(0, Math.min(n, buf.length));
      buf = buf.subarray(out.length);
      return out;
    },
  };
};

const field = (h: Buffer, at: number, len: number) => {
  const raw = h.subarray(at, at + len);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? len : end).toString("utf8");
};
const number = (h: Buffer, at: number, len: number) => {
  const s = field(h, at, len).trim();
  if (!/^[0-7]*$/.test(s)) throw new Error("bad number in a tar header");
  return s === "" ? 0 : parseInt(s, 8);
};

// Makes each folder of `rel` below `root` that is missing, refusing any
// that exists as anything but a real folder, a link above all; checked
// before anything is made.
const folders = (root: string, rel: ReadonlyArray<string>) => {
  let at = root;
  for (const part of rel) {
    at = path.join(at, part);
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (st === undefined) fs.mkdirSync(at);
    else if (!st.isDirectory()) throw new Error(`refused: ${at} isn't a folder`);
  }
  return at;
};

const unpack = async (source: AsyncIterable<Buffer>, root: string) => {
  const input = puller(source[Symbol.asyncIterator]());
  for (;;) {
    const h = await input.take(BLOCK);
    if (h === undefined || h.every((b) => b === 0)) return;
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : (h[i] ?? 0);
    if (sum !== number(h, 148, 8)) throw new Error("bad tar header checksum");
    const prefix = field(h, 345, 155);
    const name = (prefix === "" ? "" : `${prefix}/`) + field(h, 0, 100);
    const rel = name.replace(/^\.\//, "").replace(/\/$/, "");
    if (!isInsidePath(rel) || rel.split("/").includes("."))
      throw new Error(`refused path: ${name}`);
    const parts = rel.split("/");
    const type = field(h, 156, 1);
    const size = number(h, 124, 12);
    if (type !== "0" && type !== "" && size !== 0) throw new Error(`${name} has data`);
    if (type === "5") {
      folders(root, parts);
      continue;
    }
    const dest = path.join(folders(root, parts.slice(0, -1)), parts.at(-1) ?? "");
    if (type === "0" || type === "") {
      // `wx` fails on anything already there, a link included, never following it.
      const fd = fs.openSync(dest, "wx", (number(h, 100, 8) & 0o111) !== 0 ? 0o755 : 0o644);
      try {
        for (let left = size; left > 0;) {
          const chunk = await input.some(left);
          fs.writeSync(fd, chunk);
          left -= chunk.length;
        }
      } finally {
        fs.closeSync(fd);
      }
      if (size % BLOCK !== 0) await input.take(BLOCK - (size % BLOCK));
    } else if (type === "2") {
      const link = field(h, 157, 100);
      if (process.platform === "win32" || !safeLink(rel, link))
        throw new Error(`refused link: ${name} -> ${link}`);
      fs.symlinkSync(link, dest);
    } else throw new Error(`refused entry type ${JSON.stringify(type)}: ${name}`);
  }
};

// Unpacks `archive` into `target`, an empty folder that exists.  Rejects
// on anything it refuses or can't read, leaving what it wrote for the
// caller to delete.
export const unpackTarBr = async (
  archive: string,
  target: string,
  signal?: AbortSignal,
): Promise<void> => {
  const root = fs.realpathSync.native(target);
  await pipeline(
    fs.createReadStream(archive),
    zlib.createBrotliDecompress(),
    async (source: AsyncIterable<Buffer>) => unpack(source, root),
    signal === undefined ? {} : { signal },
  );
};

// The room what `archive` holds takes: its tar's size, a little over its files'.
export const unpackedSize = async (archive: string, signal?: AbortSignal): Promise<number> => {
  let size = 0;
  await pipeline(
    fs.createReadStream(archive),
    zlib.createBrotliDecompress(),
    async (source: AsyncIterable<Buffer>) => {
      for await (const chunk of source) size += chunk.length;
    },
    signal === undefined ? {} : { signal },
  );
  return size;
};
