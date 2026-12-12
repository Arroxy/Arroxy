// A zip archive of a few small files, written whole, as a file another app
// opens as a bundle (an MCPB is one).  Files are stored, not compressed: a
// bundle of a manifest and an icon gains nothing from deflate, and every
// reader takes stored entries.  Names are UTF-8 (flag bit 11); dates are
// the format's earliest, 1980-01-01, so the same files make the same bytes.
// The layout is PKWARE's APPNOTE.TXT, sections 4.3.7, 4.3.12 and 4.3.16.

import { crc32 } from "node:zlib";

/** One file of the archive: its path inside it, with `/` between folders, and its bytes. */
export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
}

const UTF8 = 0x0800;
const VERSION = 20;
const DATE_1980_01_01 = (0 << 9) | (1 << 5) | 1;

/** The archive's bytes; it holds at most 65535 files of under 4 GiB, which this never meets. */
export const zip = (files: ReadonlyArray<ZipFile>): Buffer => {
  const locals: Array<Buffer> = [];
  const centrals: Array<Buffer> = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data);
    const size = f.data.byteLength;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(UTF8, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(DATE_1980_01_01, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(UTF8, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DATE_1980_01_01, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, Buffer.from(f.data));
    centrals.push(central, name);
    offset += local.length + name.length + size;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
};
