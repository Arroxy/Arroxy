// The files of a torrent as a person picks among them: by kind, by folder and
// one by one.  A torrent's own names tell its folders, with `/` between them.
import type { Torrent } from "@/store";

export type TorrentFile = NonNullable<Torrent["files"]>[number];
export type Priority = TorrentFile["priority"];

const ends = {
  video: "mkv mp4 m4v mov avi webm wmv flv mpg mpeg ts m2ts vob ogv 3gp",
  audio: "mp3 flac m4a aac ogg opus wav wma alac aiff ape m4b",
  subtitles: "srt ass ssa vtt sub idx",
  pictures: "jpg jpeg png gif webp bmp tif tiff svg heic avif",
  documents: "pdf epub mobi azw3 djvu txt md rtf doc docx odt xls xlsx ppt pptx cbz cbr nfo html",
} as const;
export const fileKinds = ["video", "audio", "subtitles", "pictures", "documents", "other"] as const;
export type FileKind = (typeof fileKinds)[number];
const kindBy = new Map<string, FileKind>(
  (Object.keys(ends) as Array<keyof typeof ends>).flatMap((k) =>
    ends[k].split(" ").map((e) => [e, k] as const),
  ),
);
export const kindOf = (name: string): FileKind =>
  kindBy.get(/\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? "") ?? "other";

/** The folder a file lies in, "" for none, and its name there. */
export const placeOf = (name: string): readonly [folder: string, file: string] => {
  const at = name.lastIndexOf("/");
  return at < 0 ? ["", name] : [name.slice(0, at), name.slice(at + 1)];
};

/** Where a file lies on the core's computer; none before anything of it came. */
export const pathOf = (t: Torrent | undefined, f: TorrentFile): string | undefined => {
  if (t?.lies === undefined || !f.there) return undefined;
  const { at, alone } = t.lies;
  const between = /^(?:[A-Za-z]:|\\\\)/.test(at) ? "\\" : "/";
  return alone ? at : [at.replace(/[\\/]$/, ""), ...f.name.split("/")].join(between);
};

/** The files by folder, each folder where its first file stands. */
export const byFolder = (files: ReadonlyArray<TorrentFile>) =>
  [...Map.groupBy(files, (f) => placeOf(f.name)[0])].map(([folder, its]) => ({ folder, its }));

/** What each file is to be, by its number: what a person picked over what the torrent has. */
export type Picks = ReadonlyMap<number, Priority>;
export const priorityOf = (f: TorrentFile, picks: Picks): Priority => picks.get(f.n) ?? f.priority;
export const isOn = (f: TorrentFile, picks: Picks) => priorityOf(f, picks) !== "off";
/** Those among `its` all on or all off, `some` where it is neither. */
export const standing = (
  its: ReadonlyArray<TorrentFile>,
  picks: Picks,
): "all" | "some" | "none" => {
  const on = its.filter((f) => isOn(f, picks)).length;
  return on === 0 ? "none" : on === its.length ? "all" : "some";
};
/** `picks` with `its` turned on, or off where all of them were on. */
export const turned = (its: ReadonlyArray<TorrentFile>, picks: Picks): Picks => {
  const to = standing(its, picks) === "all" ? "off" : "normal";
  return new Map([...picks, ...its.map((f) => [f.n, to] as const)]);
};
/**
 * What a write has to say: those that are no longer as the torrent has them, or as
 * they showed (`was`), where an earlier write may still be on its way.
 */
export const changesOf = (
  files: ReadonlyArray<TorrentFile>,
  picks: Picks,
  was: Picks = new Map(),
) =>
  files.flatMap((f) =>
    priorityOf(f, picks) === priorityOf(f, was) ? [] : [{ n: f.n, priority: priorityOf(f, picks) }],
  );
export const sizeOf = (its: ReadonlyArray<TorrentFile>) => its.reduce((n, f) => n + f.size, 0);
