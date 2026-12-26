import { expect, it } from "vitest";
import { linesOf, lyricsIn, wordsOf } from "../src/lyrics.ts";

// Every song and line here is made up.
const ask = { title: "Été d'or", artist: "Someone", seconds: 180 };
const answer = {
  id: 1,
  trackName: "ete dor",
  artistName: "SOMEONE",
  duration: 181.2,
  instrumental: false,
  plainLyrics: "One line\r\n\r\nTwo lines",
  syncedLyrics: "[00:10.00] One line\r\n[00:20.50] Two lines",
};

it("an answer is the song's only for its title, artist and length, with no time past its end", () => {
  const read = (more: object) => lyricsIn({ ...answer, ...more }, ask);
  expect(read({})).toEqual({
    state: "timed",
    id: 1,
    text: "[00:10.00] One line\n[00:20.50] Two lines\n",
  });
  expect(read({ syncedLyrics: null })).toEqual({
    state: "plain",
    id: 1,
    text: "One line\n\nTwo lines\n",
  });
  expect(read({ instrumental: true, syncedLyrics: null, plainLyrics: null })).toEqual({
    state: "instrumental",
    id: 1,
  });
  for (const other of [
    { trackName: "Another" },
    { artistName: "Another" },
    { duration: 190 },
    { duration: undefined },
    { syncedLyrics: "[03:30.00] Of a longer recording" },
    { syncedLyrics: "", plainLyrics: "" },
  ])
    expect(read(other)).toBeUndefined();
});

it("words lose their times and header as text, and are read line by line as they are sung", () => {
  const lrc =
    "[ar:Someone]\n[00:10.00]One line\n[00:20.50][01:00.00] Two <00:21.00>lines\n\n[x] stays";
  expect(wordsOf(lrc)).toBe("One line\nTwo lines\n\n[x] stays");
  expect(linesOf(lrc)).toEqual([
    { at: 10_000, text: "One line" },
    { at: 20_500, text: "Two lines" },
    { at: 60_000, text: "Two lines" },
    { text: "" },
    { text: "[x] stays" },
  ]);
  expect(linesOf("One\r\nTwo")).toEqual([{ text: "One" }, { text: "Two" }]);
  expect(wordsOf("[Chorus]\nA line\n")).toBe("[Chorus]\nA line");
});
