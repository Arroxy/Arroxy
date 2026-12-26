// What a link that leads straight to a file leads to, by the ending of its
// name: the one rule every downloader's offer and the core go by, so a file is
// the same thing whichever tool read its link.  An ending of an address that
// isn't listed here says nothing, and the link stays what its downloader took
// it for unless its site says more (`fileServed`): a site may serve a video as
// bare bytes, or at an address with no ending at all.
//
// Never listed: endings of video, sound and pictures, which are media, and of
// the pages, playlists and subtitles a downloader reads as such.

import { partId } from "./media.ts";
import type { Offer, Part } from "./values.ts";

/** What sort of file it is, as a person tells files apart. */
export type FileSort = "document" | "disk_image" | "app" | "archive" | "other";

const endings: Readonly<Record<FileSort, string>> = {
  document:
    "pdf epub mobi azw azw3 djvu cbz cbr cb7 txt md rtf doc docx odt xls xlsx ods csv ppt pptx odp",
  disk_image: "iso img dmg vhd vhdx vmdk vdi qcow2",
  app: "exe msi msix appx msixbundle appxbundle pkg mpkg apk xapk apks aab ipa deb rpm appimage flatpak flatpakref snap jar bat cmd ps1 sh run",
  archive: "zip 7z rar tar gz tgz bz2 tbz2 xz txz zst lz lz4 lzma cab",
  other:
    "bin rom hex uf2 ttf otf woff woff2 sqlite db sql gpx kml webloc gguf safetensors onnx parquet stl obj step blend",
};
const sorts: ReadonlyMap<string, FileSort> = new Map(
  (Object.keys(endings) as ReadonlyArray<FileSort>).flatMap((sort) =>
    endings[sort].split(" ").map((ending) => [ending, sort] as const),
  ),
);

/** A link's file, as its address names it. */
export interface NamedFile {
  readonly name: string; // with its ending: `harbor-os-2.4.iso`
  readonly ending: string; // as the name has it (`AppImage`), without the dot
  readonly sort: FileSort;
}

/**
 * A name without control characters and those that turn the direction text is
 * shown in (Unicode's bidirectional controls), which can show `gpj.exe` as
 * `exe.jpg`.
 */
export const withoutTurns = (name: string): string =>
  name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "");

/**
 * The file a name says it is; undefined where its ending says nothing.  A
 * packed tar's ending is both its own (`tar.gz`), so a number for a name
 * already taken goes before them.
 */
export const fileOfName = (given: string): NamedFile | undefined => {
  const name = withoutTurns(given);
  const [, tar = "", last = ""] = /[^.](\.tar)?\.([a-z0-9]+)$/i.exec(name) ?? [];
  const sort = sorts.get(last.toLowerCase());
  if (sort === undefined) return undefined;
  return { name, ending: `${tar.slice(1)}${tar && "."}${last}`, sort };
};

// Endings of files that stand for another place: a file manager may read one
// as soon as it shows its folder, for its icon, and follow what it names.  Not
// `desktop.ini`: Windows reads one only in a folder marked for it, which has
// one already, so a download there gets another name.
const shortcuts =
  /^(?:lnk|url|website|pif|scf|local|desktop|(?:web|inet|file|afp|ftp|mail|vnc)loc)$/i;
/**
 * The ending a downloaded file is saved with: its own, and after a shortcut's
 * `.download`, as browsers save one, so nothing reads it as a shortcut unless a
 * person renames it.  The same on every system, since a drive may be shared.
 */
export const savedEnding = (ending: string): string =>
  shortcuts.test(ending) ? `${ending}.download` : ending;

// The endings of files that only show, play or hold something: what Arroxy
// makes, and the media, pictures, subtitles, documents and archives a site
// serves.  Any other counts as a program's, one nobody listed included.
const harmless: ReadonlySet<string> = new Set(
  (
    `${endings.document} ${endings.archive} ` +
    "mp4 m4v mov mkv webm ogv ogm avi divx flv f4v ts mts m2ts mpg mpeg m2v vob 3gp 3g2 wmv asf mxf rm rmvb " +
    "m4a m4b mka weba aac mp2 mp3 opus ogg oga flac wav aif aiff wma ac3 eac3 " +
    "jpg jpeg jpe png gif webp avif heic heif bmp tif tiff jxl " +
    "srt vtt ttml ass ssa sbv sub idx sup pgs json3 srv1 srv2 srv3 lrc nfo m3u m3u8"
  ).split(" "),
);
/**
 * Whether a file with `ending` only shows, plays or holds something: its last
 * part says so, as Windows reads it, which leaves out the dots and spaces after
 * it.  One with a colon isn't, since Windows takes the name to end there.
 */
export const isHarmless = (ending: string): boolean => {
  const read = ending.replace(/[. ]+$/, "").toLowerCase();
  return !read.includes(":") && harmless.has(read.slice(read.lastIndexOf(".") + 1));
};
/**
 * The ending a file is saved with in a folder whose programs run by their
 * name: its own where it is harmless, and any other with `.download` after it,
 * so nothing runs it unless a person renames it.
 */
export const endingAmongTools = (ending: string): string =>
  isHarmless(ending) || /(?:^|\.)download$/i.test(ending)
    ? ending
    : `${ending}${ending === "" ? "" : "."}download`;

/** A file's name without its ending. */
export const stemOfFile = (file: NamedFile): string =>
  file.name.slice(0, -(file.ending.length + 1));

// The last part of a link's path alone, `withoutTurns`, since a query or a
// fragment may name another file; undefined where there is none.
const lastOf = (link: string): string | undefined => {
  const last = /^https?:\/\/[^/?#]*([^?#]*)/i.exec(link)?.[1]?.split("/").at(-1);
  if (last === undefined || last === "") return undefined;
  try {
    return withoutTurns(decodeURIComponent(last)) || undefined;
  } catch {
    // An escape that is no text (`%E0%A4%A`): the name as the link has it.
    return withoutTurns(last) || undefined;
  }
};

/** The file the last part of a link's path names; undefined where it names none. */
export const fileOfLink = (link: string): NamedFile | undefined => {
  const last = lastOf(link);
  return last === undefined ? undefined : fileOfName(last);
};

// The ending of a file by the type its site gives it, for the types that name
// one sort of file; `application/octet-stream` and its like say nothing.
const typed: ReadonlyMap<string, string> = new Map([
  ["application/pdf", "pdf"],
  ["application/epub+zip", "epub"],
  ["application/rtf", "rtf"],
  ["text/csv", "csv"],
  ["application/msword", "doc"],
  ["application/vnd.ms-excel", "xls"],
  ["application/vnd.ms-powerpoint", "ppt"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
  ["application/vnd.oasis.opendocument.text", "odt"],
  ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
  ["application/vnd.oasis.opendocument.presentation", "odp"],
  ["application/vnd.comicbook+zip", "cbz"],
  ["application/x-iso9660-image", "iso"],
  ["application/x-cd-image", "iso"],
  ["application/x-apple-diskimage", "dmg"],
  ["application/x-msi", "msi"],
  ["application/x-ms-installer", "msi"],
  ["application/vnd.microsoft.portable-executable", "exe"],
  ["application/x-msdownload", "exe"],
  ["application/vnd.android.package-archive", "apk"],
  ["application/vnd.debian.binary-package", "deb"],
  ["application/x-debian-package", "deb"],
  ["application/x-rpm", "rpm"],
  ["application/java-archive", "jar"],
  ["application/zip", "zip"],
  ["application/x-zip-compressed", "zip"],
  ["application/x-7z-compressed", "7z"],
  ["application/vnd.rar", "rar"],
  ["application/x-rar-compressed", "rar"],
  ["application/x-tar", "tar"],
  ["application/gzip", "gz"],
  ["application/x-gzip", "gz"],
  ["application/x-bzip2", "bz2"],
  ["application/x-xz", "xz"],
  ["application/zstd", "zst"],
]);
// A picture's, which no downloader reads at an address that doesn't name one.
const pictures: ReadonlyMap<string, string> = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/heic", "heic"],
  ["image/bmp", "bmp"],
  ["image/tiff", "tiff"],
  ["image/svg+xml", "svg"],
]);

// Bytes a header holds, which arrive one to a character: text where they are
// UTF-8, as most servers send a name, else as they came.
const textOf = (raw: string): string => {
  try {
    return decodeURIComponent(
      raw.replace(/[%\u0080-\u00ff]/g, (c) => `%${c.charCodeAt(0).toString(16)}`),
    );
  } catch {
    return raw;
  }
};

/**
 * The file name a `Content-Disposition` header gives (RFC 6266), without any
 * folder it names and `withoutTurns`; undefined where it gives none.
 */
export const nameInHeader = (header: string): string | undefined => {
  const [, charset, coded] = /filename\*\s*=\s*([\w-]*)'[^']*'([^;\s]+)/i.exec(header) ?? [];
  // A name with spaces often comes without its quotes.
  const [, quoted, bare] = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;"]+))/i.exec(header) ?? [];
  const plain = quoted?.replace(/\\(.)/g, "$1") ?? bare;
  let name = plain === undefined ? undefined : textOf(plain);
  if (coded !== undefined && /^utf-8$/i.test(charset ?? ""))
    try {
      name = decodeURIComponent(coded);
    } catch {
      // Not what it says: the plain name stands.
    }
  const last = withoutTurns(name?.split(/[/\\]/).at(-1) ?? "").trim();
  return /^\.*$/.test(last) ? undefined : last;
};

/**
 * The ending of a file by its first few kilobytes, for the formats that begin
 * with bytes no video, sound or picture does; undefined for any other, which
 * may still be no media.
 */
export const endingOfBytes = (start: Uint8Array): string | undefined => {
  const text = String.fromCharCode(...start);
  if (text.startsWith("PK\x03\x04")) return zipped(text);
  // A Windows program: the header the old one points to.
  if (text.startsWith("MZ") && start.length >= 64) {
    const at = new DataView(start.buffer, start.byteOffset, start.length).getUint32(60, true);
    return text.startsWith("PE\0\0", at) ? "exe" : undefined;
  }
  if (text.startsWith("ustar", 257)) return "tar";
  return begins.find(([bytes]) => text.startsWith(bytes))?.[1];
};
// What a zip is, by the names of its first entries, which some kinds of file
// put in a fixed order.
const zipped = (text: string): string => {
  // A name comes 26 bytes after an entry's signature.
  const entries = text.split("PK\x03\x04").map((e) => e.slice(26));
  const first = entries[1] ?? "";
  const has = (name: string) => entries.some((e) => e.startsWith(name));
  const said = /^mimetype(application\/(?:epub\+zip|vnd\.oasis\.opendocument\.[a-z]+))/.exec(first);
  if (said !== null) return typed.get(said[1]!) ?? "zip";
  if (first.startsWith("[Content_Types].xml"))
    return has("word/") ? "docx" : has("xl/") ? "xlsx" : has("ppt/") ? "pptx" : "zip";
  return has("AndroidManifest.xml") ? "apk" : first.startsWith("META-INF/") ? "jar" : "zip";
};
// Whether a file may be a video or a sound by its first bytes: rather once too
// often, since such a file is looked at whole once it is here, and any other is
// saved as it is.
const mayBeMedia = (start: Uint8Array): boolean => {
  const text = String.fromCharCode(...start.subarray(0, 1024));
  return (
    (mediaBegins.some((b) => text.startsWith(b)) && !/^RIFF.{4}WEBP/s.test(text)) ||
    // The first box of an MP4 or a MOV.  A picture may begin as one, but for
    // its brand.
    (/^(?:ftyp|moov|mdat|wide|free|skip|pnot)$/.test(text.slice(4, 8)) &&
      !/^ftyp(?:hei|hev|mif1|msf1|avi)/.test(text.slice(4, 12))) ||
    // MPEG's and H.264's start code, and what a stream has first after it: many
    // a file of data begins with a plain 1.
    ["\0\0\x01", "\0\0\0\x01"].some(
      (code) => text.startsWith(code) && streamBegins.has(start[code.length]!),
    ) ||
    // An MP3's or an AAC's frame.
    (start[0] === 0xff && (start[1]! & 0xe0) === 0xe0) ||
    // An MPEG transport stream's packets, cut anywhere, a Blu-ray's longer ones
    // too.
    [188, 192].some((packet) =>
      Array.from({ length: packet }, (_, at) => at).some((at) =>
        [0, 1, 2, 3].every((n) => text[at + n * packet] === "G"),
      ),
    )
  );
};
// Of H.264 and H.265 an access unit, its parameters or a note; of MPEG a pack, a
// sequence or an object.
const streamBegins: ReadonlySet<number> = new Set([
  0x06, 0x09, 0x27, 0x40, 0x42, 0x46, 0x47, 0x67, 0xb0, 0xb3, 0xb5, 0xba,
]);
const mediaBegins = [
  "\x1aE\xdf\xa3", // Matroska and WebM
  "RIFF", // AVI and WAV
  "RF64",
  "FORM", // AIFF
  "OggS",
  "fLaC",
  "ID3",
  "FLV",
  "#!AMR",
  "0&\xb2u", // ASF
  "\x0bw", // AC-3
  "\x7f\xfe\x80\x01", // DTS
  ".RMF",
  ".snd",
  "caff",
  "wvpk",
  "MAC ",
  "TTA1",
  "DSD ",
  "DKIF",
  "\x06\x0e+4", // MXF
];
const begins: ReadonlyArray<readonly [bytes: string, ending: string]> = [
  ["%PDF-", "pdf"],
  ["{\\rtf", "rtf"],
  ["7z\xbc\xaf\x27\x1c", "7z"],
  ["Rar!\x1a\x07", "rar"],
  ["\x1f\x8b\x08", "gz"],
  ["\xfd7zXZ\0", "xz"],
  ["\x28\xb5\x2f\xfd", "zst"],
  ["!<arch>\ndebian-binary", "deb"],
  ["\xed\xab\xee\xdb", "rpm"],
  ["SQLite format 3\0", "sqlite"],
];

/**
 * The file a link leads to, by what its site says of it: the name it gives,
 * else the last part of the address (`links`, the first that names one), else
 * its type, else its first bytes (`start`).  A name the site gives keeps its
 * ending whatever the type says, and one nobody knows is still a file, a
 * picture's included, unless it is a video or a sound: by the ending (`media`),
 * the type or the first bytes.  One or two digits are a version (`Setup 1.2`),
 * not an ending, where anything else tells.  Bytes nothing names, which begin
 * as no video or sound does, are a file all the same (`bin`).  Undefined where
 * it may be a video or a sound, or its site gave nothing to tell by.
 */
export const fileServed = (o: {
  readonly name?: string;
  readonly type?: string;
  readonly start?: Uint8Array;
  readonly links: ReadonlyArray<string>;
  readonly media: (ending: string) => boolean;
}): NamedFile | undefined => {
  const given = withoutTurns(o.name ?? "") || undefined;
  const last = given === undefined ? undefined : /[^.]\.([a-z0-9]{1,16})$/i.exec(given)?.[1];
  if (last !== undefined && o.media(last.toLowerCase())) return undefined;
  const known =
    (given === undefined ? undefined : fileOfName(given)) ??
    o.links.map(fileOfLink).find((f) => f !== undefined);
  if (known !== undefined) return known;
  const type = (o.type ?? "").split(";")[0]!.trim().toLowerCase();
  if (/^(?:video|audio)\//.test(type) || (o.start !== undefined && mayBeMedia(o.start)))
    return undefined;
  const ending =
    last === undefined || /^\d{1,2}$/.test(last)
      ? (typed.get(type) ?? (o.start === undefined ? undefined : endingOfBytes(o.start)))
      : undefined;
  // A script's own ending is none of the file it sends.
  const address = lastOf(o.links.at(-1) ?? "")?.replace(/\.(?:php|aspx?|ashx|jsp|cgi)$/i, "");
  const stem = given ?? address ?? "download";
  if (ending !== undefined) return fileOfName(`${stem}.${ending}`);
  if (given !== undefined && last !== undefined)
    return { name: given, ending: last, sort: "other" };
  const picture = pictures.get(type);
  if (picture !== undefined) return { name: `${stem}.${picture}`, ending: picture, sort: "other" };
  return o.start === undefined || o.start.length === 0 ? undefined : fileOfName(`${stem}.bin`);
};

/** The one part an offer of `file` holds: a document, or else a file saved as it is. */
export const partOfFile = (file: NamedFile, size?: number): Part => {
  const kind = file.sort === "document" ? "document" : "file";
  return { id: partId(kind), kind, ...(size === undefined ? {} : { size }) };
};

/**
 * The offer of a link's file as a list's entry takes it, any other offer as
 * it is.  Among entries an archive is a document, as a post's attached one is,
 * so a profile or a subscription that keeps documents keeps getting its
 * archives; any other file stays a file, which only a list that takes
 * everything keeps.
 */
export const asEntry = <O extends Offer>(offer: O): O => {
  if (offer.file === undefined) return offer;
  const listed = { ...offer, file: { ...offer.file, listed: true as const } };
  if (offer.file.sort !== "archive") return listed;
  const file = partId("file");
  const document = partId("document");
  return {
    ...listed,
    parts: offer.parts.map((p) =>
      p.id === file ? { ...p, id: document, kind: "document" as const } : p,
    ),
    formats: offer.formats.map((f) => ({
      ...f,
      carries: f.carries.map((id) => (id === file ? document : id)),
    })),
  };
};
