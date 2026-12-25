/** Where a song's lyrics came from, by the name of the site itself. */
export const lyricsFrom = (source: string): string => (source === "lrclib" ? "lrclib.net" : source);
