import { describe, expect, it } from "@effect/vitest";
import { descriptionText, nfo, nfoRoot, showNfo } from "../src/media-text.ts";

describe("the description", () => {
  it("is the site's text with Unix line breaks, trimmed, ending in one break", () => {
    expect(descriptionText("  Line one  \r\nLine two\r\n\r\n")).toBe("Line one\nLine two\n");
  });
});

describe("the NFO", () => {
  it("is an episode for types built of episodes, a music video for music, a movie otherwise", () => {
    expect(nfoRoot("shows")).toBe("episodedetails");
    expect(nfoRoot("channels")).toBe("episodedetails");
    expect(nfoRoot("podcasts")).toBe("episodedetails");
    expect(nfoRoot("courses")).toBe("episodedetails");
    expect(nfoRoot("music")).toBe("musicvideo");
    expect(nfoRoot("films")).toBe("movie");
    expect(nfoRoot("general")).toBe("movie");
  });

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

  it("writes a channel's video under its uploader, and a movie with its studio", () => {
    const channel = nfo({
      libraryType: "channels",
      catalog: { title: "Vlog", uploader: "Someone" },
      site: "youtube",
      id: "x",
    });
    expect(channel).toContain("<showtitle>Someone</showtitle>");
    const film = nfo({
      libraryType: "films",
      catalog: { title: "Film", year: 1999, uploader: "Studio" },
      site: "vimeo",
      id: "1",
    });
    expect(film).toContain("<movie>");
    expect(film).toContain("<year>1999</year>");
    expect(film).toContain("<studio>Studio</studio>");
    expect(film).not.toContain("<showtitle>");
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
