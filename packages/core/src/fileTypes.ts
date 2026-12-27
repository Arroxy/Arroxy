// The types of files usage reports tell apart (uses.ts): a fixed list of
// well-known endings, so a report says ZIP or PDF and never an ending off it,
// which can be a site's or a person's own words (`letter.anna-2026`).
//
// The endings are of public lists of file formats (Wikipedia's, Wikidata's,
// the IANA media types), and of the files Arroxy itself knows (engine,
// files.ts).  None is of a file that holds a person's keys, sign-ins, contacts
// or mail (`pem`, `kdbx`, `vcf`, `eml`): that they have one is theirs.
// A type is in one group.  To add one, put it on the stats server's list too,
// before the release that sends it.

const groups = {
  archives: "zip zipx rar 7z tar gz tgz bz2 tbz2 xz txz zst lz4 lzma cab lzh wim lz",
  programs:
    "exe msi msix msixbundle appx appxbundle apk apks xapk aab ipa pkg mpkg deb rpm snap flatpak flatpakref appimage jar war xpi vsix dll bat cmd ps1 vbs sh run whl nupkg",
  disk_images: "iso img dmg toast nrg mdf cue",
  virtual_machines: "vhd vhdx vmdk vdi qcow2 ova ovf",
  documents:
    "pdf doc docx odt rtf txt md tex pages xls xlsx xlsm ods numbers ppt pptx odp vsd vsdx log",
  books: "epub mobi azw azw3 kfx fb2 djvu cbz cbr cb7 chm",
  pictures: "jpg jpeg png gif webp avif heic bmp tif tiff svg ico jxl exr hdr",
  design:
    "psd psb ai eps idml xd fig sketch kra afdesign afphoto cdr raw dng cr3 nef arw cube prproj aep mogrt indd xcf cr2",
  models:
    "stl obj 3mf step stp iges igs fbx gltf glb dae ply blend 3ds max skp usdz dwg dxf rvt f3d sldprt gcode scad c4d ifc",
  fonts: "ttf otf ttc woff woff2 eot fon pfb",
  games: "nes sfc gb gbc gba nds cia n64 nsp xci gcm wad chd pak uasset mcpack mcworld rom",
  data: "csv tsv json jsonl xml yaml toml ini sql sqlite sqlite3 db mdb accdb parquet h5 npy npz mat rds pcap geojson kml kmz gpx shp mbtiles hex uf2 bin dat yml",
  ai_models: "gguf safetensors onnx pt pth tflite",
  code: "html htm css js jsx tsx py ipynb java class kt swift c h cpp go rs rb php r patch diff ino cs lua dart",
  subtitles: "srt vtt ass ssa sub idx lrc",
  audio_work: "mid midi sf2 vst als flp",
  torrents: "torrent nzb metalink",
} as const;
export type FileGroup = keyof typeof groups;
export const fileGroups = Object.keys(groups) as ReadonlyArray<FileGroup>;

const groupOf: ReadonlyMap<string, FileGroup> = new Map(
  fileGroups.flatMap((group) => groups[group].split(" ").map((type) => [type, group] as const)),
);
/** Every type there is a name for: the listed endings, `none` for a file without an ending, and `other` for the rest. */
export const fileTypes: ReadonlyArray<string> = [...groupOf.keys(), "none", "other"];

export interface FileType {
  readonly type: string; // one of `fileTypes`
  readonly group?: FileGroup; // none for `none` and `other`
}

/**
 * A saved file's type by its name, which may come with its folders.  Arroxy
 * saves a file it can't tell as `photo.psd.bin`, a second one as
 * `photo.psd (2).bin`, and a shortcut as `site.lnk.download` (engine,
 * `fileServed` and `savedEnding`; names.ts), so what reads as an ending before
 * those two is the type: `other` where it isn't listed, rather than `bin`, as
 * `other` is what says the list lacks one.  So `firmware.v2.bin` is `other`
 * too, and a name without an ending that Arroxy gave its `.bin` is `bin`.
 */
export const fileTypeOf = (name: string): FileType => {
  const [last, numbered] = name
    .split(/[/\\]/)
    .at(-1)!
    .toLowerCase()
    .split(".")
    // What comes before the first dot is the name, even an empty one (`.profile`).
    .slice(1)
    .toReversed();
  const before = numbered?.replace(/ \(\d+\)$/, "");
  const listed = (ending: string | undefined): FileType | undefined => {
    const group = ending === undefined ? undefined : groupOf.get(ending);
    return group === undefined ? undefined : { type: ending!, group };
  };
  const isEnding = (part: string | undefined) => part !== undefined && /^[a-z][\w-]*$/.test(part);
  if (last === "bin" || last === "download")
    return (
      listed(before) ?? (isEnding(before) ? { type: "other" } : (listed(last) ?? { type: "other" }))
    );
  return listed(last) ?? { type: last === undefined || last === "" ? "none" : "other" };
};
