import { describe, expect, it } from "@effect/vitest";
import { nfo, showNfo } from "../src/media-text.ts";

describe("the NFO", () => {
  it("writes a show's episode from the catalog, escaped", () => {
    expect(
      nfo({
        libraryType: "shows",
        catalog: {
          title: "Pilot <1>\u0007",
          show: "Tom & Jerry",
          season: 1,
          episode: 2,
          date: "2024-05-01",
          category: "Comedy",
        },
        description: "First line\r\nSecond",
        site: "youtube",
        id: "abc123",
        duration: 1_500_000,
      }),
    ).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        "<episodedetails>",
        "  <title>Pilot &lt;1&gt;</title>",
        "  <showtitle>Tom &amp; Jerry</showtitle>",
        "  <season>1</season>",
        "  <episode>2</episode>",
        "  <aired>2024-05-01</aired>",
        "  <plot>First line\nSecond</plot>",
        "  <year>2024</year>",
        "  <runtime>25</runtime>",
        "  <genre>Comedy</genre>",
        '  <uniqueid type="youtube" default="true">abc123</uniqueid>',
        "</episodedetails>",
        "",
      ].join("\n"),
    );
  });

  it("never names an artist by an email address", () => {
    const song = { libraryType: "music", site: "archive.org", id: "1" };
    const by = (catalog: { artist?: string; uploader?: string }) =>
      /<artist>(.*)<\/artist>/.exec(nfo({ ...song, catalog }))?.[1];
    expect(by({ uploader: "ana@example.com" })).toBeUndefined();
    expect(by({ artist: "ana@example.com", uploader: "Ana" })).toBe("Ana");
    const item = { title: "One", uploader: "ana@example.com" };
    for (const libraryType of ["films", "channels"])
      expect(nfo({ libraryType, catalog: item, site: "archive", id: "x" })).not.toContain("ana@");
    expect(showNfo({ title: "One", catalog: item, site: "archive", id: "x" })).not.toContain(
      "ana@",
    );
  });

  it("dates a song by its file's own year, never beside the day its site got it", () => {
    const out = nfo({
      libraryType: "music",
      catalog: { title: "Turning", date: "2024-05-01", year: 2024 },
      own: { date: "1977" },
      site: "archive.org",
      id: "1",
    });
    expect(out).toContain("<year>1977</year>");
    expect(out).not.toContain("2024");
  });

  it("dates a song by the day it came out, as its file's tags do", () => {
    const out = nfo({
      libraryType: "music",
      catalog: { title: "Safehouse", artist: "Ana", date: "2018-04-02", releaseDate: "2002-05-13" },
      site: "youtube",
      id: "1",
    });
    expect(out).toContain("<year>2002</year>");
    expect(out).toContain("<premiered>2002-05-13</premiered>");
  });

  it("keeps the day an episode with an artist aired", () => {
    const out = nfo({
      libraryType: "podcasts",
      catalog: { title: "Pilot", artist: "Ana", date: "2024-05-01", year: 2020 },
      site: "example",
      id: "1",
    });
    expect(out).toContain("<aired>2024-05-01</aired>");
  });

  it("keeps an episode's day beside its file's year", () => {
    const out = nfo({
      libraryType: "podcasts",
      catalog: { title: "Pilot", date: "2024-05-01" },
      own: { date: "2024" },
      site: "example",
      id: "1",
    });
    expect(out).toContain("<aired>2024-05-01</aired>");
  });

  it("writes a music video with its artist, album and track", () => {
    const out = nfo({
      libraryType: "music",
      catalog: { title: "Song", artist: "Band", album: "LP", track: 3 },
      site: "youtube",
      id: "m",
    });
    expect(out).toContain("<musicvideo>");
    expect(out).toContain("<artist>Band</artist>");
    expect(out).toContain("<album>LP</album>");
    expect(out).toContain("<track>3</track>");
  });
});

// Kodi's wiki, "NFO files/TV shows": a show's `tvshow.nfo` has a `tvshow`
// root with its title, plot, year, premiered date, genre, studio and a
// default `uniqueid` naming the id's source; Jellyfin reads the same file.
describe("a show's tvshow.nfo", () => {
  it("names the show, what the site says of it and its id, escaped", () => {
    expect(
      showNfo({
        title: "Tom & Jerry",
        catalog: { uploader: "A <studio>", category: "Comedy", date: "2026-01-02" },
        description: "One\r\ntwo ",
        site: "youtube",
        id: "PL1",
      }),
    ).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        "<tvshow>",
        "  <title>Tom &amp; Jerry</title>",
        "  <plot>One\ntwo</plot>",
        "  <year>2026</year>",
        "  <premiered>2026-01-02</premiered>",
        "  <genre>Comedy</genre>",
        "  <studio>A &lt;studio&gt;</studio>",
        '  <uniqueid type="youtube" default="true">PL1</uniqueid>',
        "</tvshow>",
        "",
      ].join("\n"),
    );
  });
});
