// What a link leads to, where its ending says it, as a file's does.

import type { Kind } from "../kinds.ts";

const FILES: Readonly<Record<string, Kind>> = Object.fromEntries(
  (
    [
      ["video", "mp4 webm mkv mov m3u8 mpd"],
      ["sound", "mp3 m4a flac ogg wav opus"],
      ["file", "pdf zip 7z rar gz iso dmg exe apk csv epub docx xlsx"],
    ] as const
  ).flatMap(([kind, ends]) => ends.split(" ").map((end) => [end, kind])),
);
/** What a link's ending says it is, if it ends as a file does.  A wiki's page about a file is named like the file, with a colon in its name. */
export const fileKind = (link: string): Kind | undefined => {
  const path = URL.parse(link)?.pathname ?? "";
  const end = /:|%3A/i.test(path) ? undefined : /\.([a-z0-9]{2,5})$/i.exec(path)?.[1];
  return end === undefined ? undefined : FILES[end.toLowerCase()];
};
