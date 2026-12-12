// Picking sound and subtitle tracks from what the core composes. Hand-written
// options, modeled on the core's formats prompt for a YouTube video with an
// English original (Opus 251 and its Stable volume twin 251-drc, Opus 250,
// AAC 140 with a twin, two identical AAC 139 copies) and a German dub with
// no Opus 250 and no twin of 251.
import { describe, expect, it } from "vitest";
import {
  pickTile,
  placed,
  repickedSound,
  setStable,
  sizeWord,
  soundOrder,
  soundTilesOf,
  subtitleTracksOf,
  tickSound,
  tickTracks,
  tickedTracks,
  tileOf,
  unusualSound,
  withSound,
} from "../src/view/picker";

const option = (part: string, format: string, detail: Record<string, unknown> = {}) => ({
  value: [{ format, parts: [part] }],
  detail: { id: format, part, ...detail },
});
const options = [
  // A picture's option has no `part`: it is no sound tile.
  { value: [{ format: "1080-vp9", parts: ["picture"] }], detail: { id: "1080-vp9" } },
  option("sound:en", "251-en", {
    twin: "251-drc-en",
    others: { "sound:de": { format: "251-de" } },
  }),
  option("sound:en", "250-en", { others: { "sound:de": { format: "251-de" } } }),
  option("sound:en", "140-en", {
    twin: "140-drc-en",
    others: { "sound:de": { format: "140-de", drc: "140-drc-de" } },
  }),
  option("sound:en", "139-en", { copies: ["139-en", "139b-en"] }),
  option("sound:de", "251-de", { others: { "sound:en": { format: "251-en", drc: "251-drc-en" } } }),
  option("sound:de", "140-de", {
    twin: "140-drc-de",
    others: { "sound:en": { format: "140-en", drc: "140-drc-en" } },
  }),
];
const tiles = soundTilesOf(options);

describe("the sound tiles", () => {
  it("are the formats prompt's sound options, each with its twin, its copies and what it gives the other tracks", () => {
    expect(tiles.map((t) => `${t.part}=${t.format}`)).toEqual([
      "sound:en=251-en",
      "sound:en=250-en",
      "sound:en=140-en",
      "sound:en=139-en",
      "sound:de=251-de",
      "sound:de=140-de",
    ]);
    // A twin, an identical copy and a plain format each find their tile; another track's never does.
    expect(tileOf(tiles, "sound:en", "251-drc-en")?.format).toBe("251-en");
    expect(tileOf(tiles, "sound:en", "139b-en")?.format).toBe("139-en");
    expect(tileOf(tiles, "sound:de", "251-en")).toBeUndefined();
  });
});

describe("a pick of a tile", () => {
  it("gives every other ticked track what the core says it gives it, and Stable volume each its twin where it has one", () => {
    const sound = { "sound:en": "251-en", "sound:de": "251-de" };
    const aac = tileOf(tiles, "sound:en", "140-en")!;
    expect(pickTile(sound, aac, false)).toEqual({ "sound:en": "140-en", "sound:de": "140-de" });
    expect(pickTile(sound, aac, true)).toEqual({
      "sound:en": "140-drc-en",
      "sound:de": "140-drc-de",
    });
    // Opus 251 has no twin in German: it keeps the plain one.
    expect(pickTile(sound, tileOf(tiles, "sound:en", "251-en")!, true)).toEqual({
      "sound:en": "251-drc-en",
      "sound:de": "251-de",
    });
  });
});

describe("ticking a sound track", () => {
  it("gives a newly ticked track what the shown track's tile gives it, levelled while the shown track is, and leaves every other track's format alone", () => {
    expect(tickSound({ "sound:en": "140-drc-en" }, "sound:de", true, tiles, "sound:en")).toEqual({
      "sound:en": "140-drc-en",
      "sound:de": "140-drc-de",
    });
    expect(tickSound({ "sound:en": "250-en" }, "sound:de", true, tiles, "sound:en")).toEqual({
      "sound:en": "250-en",
      "sound:de": "251-de",
    });
    expect(
      tickSound(
        { "sound:en": "250-en", "sound:de": "140-de" },
        "sound:en",
        false,
        tiles,
        "sound:en",
      ),
    ).toEqual({ "sound:de": "140-de" });
  });

  it("gives a track its first tile when the shown track's tile names nothing for it", () => {
    expect(tickSound({ "sound:en": "139-en" }, "sound:de", true, tiles, "sound:en")).toEqual({
      "sound:en": "139-en",
      "sound:de": "251-de",
    });
  });
});

describe("Stable volume", () => {
  it("takes each ticked track's twin where its tile has one and its plain format where it doesn't, and off takes the plain ones back", () => {
    const on = setStable({ "sound:en": "140-en", "sound:de": "251-de" }, tiles, true);
    expect(on).toEqual({ "sound:en": "140-drc-en", "sound:de": "251-de" });
    expect(setStable(on, tiles, false)).toEqual({ "sound:en": "140-en", "sound:de": "251-de" });
  });
});

describe("the exact formats with new sound picks", () => {
  const carries = (id: string) =>
    ({ "360-muxed": ["picture", "sound:en"], "1080-vp9": ["picture"], "720-vp9": ["picture"] })[id];
  it("keep the picture's format, and give back the suggested picture where a muxed format carried a sound track", () => {
    const sounds = ["sound:en", "sound:de"];
    expect(
      withSound(
        { picture: "1080-vp9", "sound:en": "251-en" },
        { "sound:de": "140-de" },
        sounds,
        carries,
        {},
      ),
    ).toEqual({ picture: "1080-vp9", "sound:de": "140-de" });
    expect(
      withSound(
        { picture: "360-muxed", "sound:en": "360-muxed" },
        { "sound:en": "251-en" },
        sounds,
        carries,
        { picture: "720-vp9" },
      ),
    ).toEqual({ picture: "720-vp9", "sound:en": "251-en" });
  });
});

describe("a picture repick", () => {
  it("drops the picture's exact format and keeps each sound track's while its track still has it, naming the tracks that don't", () => {
    expect(
      repickedSound(
        { picture: "1080-vp9", "sound:en": "251-drc-en", "sound:de": "999-de" },
        tiles,
        ["sound:en", "sound:de"],
      ),
    ).toEqual({ kept: { "sound:en": "251-drc-en" }, dropped: ["sound:de"] });
  });
});

describe("the language menu's order", () => {
  it("lists the original first, then the window's language, then the offer's order, never an AI dub first for being listed first", () => {
    const sounds = [
      { id: "sound:ko", language: "ko" },
      { id: "sound:de", language: "de" },
      { id: "sound:fr", language: "fr", original: true },
      { id: "sound:en-GB", language: "en-GB" },
    ];
    expect(soundOrder(sounds, "en-US").map((p) => p.id)).toEqual([
      "sound:fr",
      "sound:en-GB",
      "sound:ko",
      "sound:de",
    ]);
  });
});

describe("the subtitle tracks", () => {
  it("are the tracks prompt's options, each with who made it", () => {
    expect(
      subtitleTracksOf([
        { value: ["subtitle:de"], detail: { part: "subtitle:de", language: "de" } },
        {
          value: ["subtitle:en-x-auto"],
          detail: { part: "subtitle:en-x-auto", language: "en", automatic: true },
        },
      ]),
    ).toEqual([
      { part: "subtitle:de", language: "de", automatic: false },
      { part: "subtitle:en-x-auto", language: "en", automatic: true },
    ]);
  });

  it("start ticked at what the core's plan takes only while they go somewhere", () => {
    const off = { inside: { on: false }, files: { on: false } };
    expect(tickedTracks(undefined, ["subtitle:en"], off)).toEqual([]);
    expect(tickedTracks(undefined, ["subtitle:en"], { ...off, inside: { on: true } })).toEqual([
      "subtitle:en",
    ]);
    // Subtitles only has no place to choose: they always go somewhere.
    expect(placed({})).toBe(true);
    expect(tickedTracks(undefined, ["subtitle:en"], {})).toEqual(["subtitle:en"]);
    expect(tickedTracks(["subtitle:de"], ["subtitle:en"], off)).toEqual(["subtitle:de"]);
  });

  it("ticked with nowhere to go, are put in files, never inside the video; untick the last and both places go off", () => {
    const off = { inside: { on: false }, files: { on: false } };
    expect(tickTracks(["subtitle:en"], off)).toEqual({
      "subtitles.tracks": ["subtitle:en"],
      "extras.subtitles": true,
    });
    expect(tickTracks(["subtitle:en"], { ...off, inside: { on: true } })).toEqual({
      "subtitles.tracks": ["subtitle:en"],
    });
    expect(tickTracks([], { inside: { on: true }, files: { on: true } })).toEqual({
      "subtitles.tracks": undefined,
      "embed.subtitles": false,
      "extras.subtitles": false,
    });
    expect(tickTracks(["subtitle:en"], {})).toEqual({ "subtitles.tracks": ["subtitle:en"] });
  });
});

describe("a planned size", () => {
  it("reads at least when a picked format has no size, about when the site estimates one, else as it is", () => {
    expect(sizeWord({ partial: true, estimate: true })).toBe("atLeast");
    expect(sizeWord({ estimate: true })).toBe("about");
    expect(sizeWord({})).toBe("exact");
  });
});

describe("a sound format's channels and rate", () => {
  it("say only what is unusual: mono, 5.1, other counts above two, and rates other than 44.1 and 48 kHz", () => {
    expect(unusualSound({ channels: 2, sampleRate: 48_000 })).toEqual({});
    expect(unusualSound({ channels: 2, sampleRate: 44_100 })).toEqual({});
    expect(unusualSound({ channels: 1, sampleRate: 22_050 })).toEqual({
      channels: "mono",
      kHz: 22.05,
    });
    expect(unusualSound({ channels: 6 })).toEqual({ channels: "surround" });
    expect(unusualSound({ channels: 8 })).toEqual({ channels: 8 });
  });
});
