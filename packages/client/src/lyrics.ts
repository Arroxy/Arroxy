/** Where a song's lyrics came from, by the name of the site itself: `own`, the song's, where it served them. */
export const lyricsFrom = (source: string, own: string): string =>
  source === "lrclib" ? "lrclib.net" : source === "site" ? own : source;
