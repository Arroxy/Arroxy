// What a link that leads straight to a file leads to, by the ending of its
// name: the one rule every downloader's offer and the core go by, so a file is
// the same thing whichever tool read its link.  An ending not listed here says
// nothing, and the link stays what its downloader took it for: a site may
// serve a video as bare bytes, or at an address with no ending at all.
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
    "bin rom hex uf2 ttf otf woff woff2 sqlite db sql gguf safetensors onnx parquet stl obj step blend",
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
 * A name without the characters that turn the direction text is shown in
 * (Unicode's embeddings, overrides and isolates), which can show `gpj.exe` as
 * `exe.jpg`.
 */
export const withoutTurns = (name: string): string =>
  name.replace(/[\u202a-\u202e\u2066-\u2069]/g, "");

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

/** A file's name without its ending. */
export const stemOfFile = (file: NamedFile): string =>
  file.name.slice(0, -(file.ending.length + 1));

/** The file the last part of a link's path names; undefined where it names none. */
export const fileOfLink = (link: string): NamedFile | undefined => {
  // The path alone: a query or a fragment may name another file.
  const path = /^https?:\/\/[^/?#]*([^?#]*)/i.exec(link)?.[1];
  const last = path?.split("/").at(-1);
  if (last === undefined) return undefined;
  try {
    return fileOfName(decodeURIComponent(last));
  } catch {
    // An escape that is no text (`%E0%A4%A`): the name as the link has it.
    return fileOfName(last);
  }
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
