// The parts of the source files the hosts already serve, so that a new source
// file takes from them what its pins still name (`packSource`), and asks
// upstream's many servers only for what is new.  A part is known by its file
// name and what SOURCES.txt says of it, which names all its bytes come from:
// its address, commit or hash, and what of it was taken.

import * as fs from "node:fs";
import { pipeline } from "node:stream/promises";

/** A part of a source file: its name in it, and what SOURCES.txt says of it. */
export interface Part {
  readonly file: string;
  readonly what: string;
}

export interface PublishedParts {
  /** Whether a source file holds just this part. */
  readonly has: (part: Part) => boolean;
  /**
   * Copies `part` and each of its submodules' parts into the folder `to`, and
   * answers them, `part` first; none when no source file holds it.
   */
  readonly take: (part: Part, to: string) => Promise<ReadonlyArray<Part>>;
}

const BLOCK = 512;

// Where each file of the tar `tar` lies.  `packTar` wrote it, from a folder of
// plain files.
const filesIn = (tar: string): ReadonlyMap<string, { start: number; size: number }> => {
  const found = new Map<string, { start: number; size: number }>();
  const fd = fs.openSync(tar, "r");
  try {
    const h = Buffer.alloc(BLOCK);
    for (let at = 0; fs.readSync(fd, h, 0, BLOCK, at) === BLOCK && h[0] !== 0;) {
      const text = (from: number, length: number) =>
        h
          .subarray(from, from + length)
          .toString("utf8")
          .replace(/\0.*$/s, "");
      const [prefix, name] = [text(345, 155), text(0, 100)];
      const size = parseInt(text(124, 12), 8);
      found.set(prefix === "" ? name : `${prefix}/${name}`, { start: at + BLOCK, size });
      at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    }
  } finally {
    fs.closeSync(fd);
  }
  return found;
};

// The parts `text`, a SOURCES.txt, lists: under "The parts", each file's name
// on a line of its own, then what it is, then which builds it is the source of.
const partsIn = (text: string): ReadonlyArray<Part> => {
  const lines = text.slice(text.indexOf("\nThe parts\n") + 1).split("\n");
  const parts: Array<Part> = [];
  for (let i = lines.indexOf("") + 1; i > 0 && i < lines.length; i++) {
    const file = lines[i]!;
    if (file === "" || file.startsWith(" ")) continue;
    const end = lines.findIndex((l, j) => j > i && l.startsWith("  The source of "));
    if (end === -1) break;
    parts.push({
      file,
      what: lines
        .slice(i + 1, end)
        .join("\n")
        .slice(2),
    });
    i = end;
  }
  return parts;
};

/** The line of SOURCES.txt that says which way its parts were packed. */
export const wayLine = (way: number) => `Each part is packed the way Arroxy numbers ${way}.`;

/**
 * The parts of `tars`, source files `packSource` wrote, each already checked
 * against the signed list; none of a file whose parts were packed another way
 * than `way`.  A file that doesn't say is from before the ways were numbered,
 * all of them packed the first.
 */
export const publishedParts = (tars: ReadonlyArray<string>, way: number): PublishedParts => {
  const all = tars.flatMap((tar) => {
    const files = filesIn(tar);
    const at = files.get("SOURCES.txt");
    const text = Buffer.alloc(at?.size ?? 0);
    if (at !== undefined) {
      const fd = fs.openSync(tar, "r");
      fs.readSync(fd, text, 0, at.size, at.start);
      fs.closeSync(fd);
    }
    const said = text.toString("utf8");
    const packed = Number(
      /^Each part is packed the way Arroxy numbers (\d+)\.$/m.exec(said)?.[1] ?? 1,
    );
    return packed === way ? [{ tar, files, parts: partsIn(said) }] : [];
  });
  const holding = ({ file, what }: Part) =>
    all.find((s) => s.files.has(file) && s.parts.some((p) => p.file === file && p.what === what));
  return {
    has: (part) => holding(part) !== undefined,
    take: async (part, to) => {
      const from = holding(part);
      if (from === undefined) return [];
      const taken: Array<Part> = [part];
      // A submodule is listed after the part it is of.
      for (const p of from.parts)
        if (taken.some((t) => p.what.endsWith(` of ${t.file}`) && / submodule /.test(p.what)))
          taken.push(p);
      for (const { file } of taken) {
        const f = from.files.get(file);
        if (f === undefined) throw new Error(`${from.tar} lists ${file}, but doesn't hold it`);
        const out = fs.createWriteStream(`${to}/${file}`);
        if (f.size === 0) out.end();
        else
          await pipeline(
            fs.createReadStream(from.tar, { start: f.start, end: f.start + f.size - 1 }),
            out,
          );
      }
      return taken;
    },
  };
};
