import { nothingOff, partsOff } from "@arroxy/contract/areas";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import type { Format, Offer, Part } from "@arroxy/engine/values";
import { asEntry, fileOfName, partOfFile } from "@arroxy/engine/files";
import { offerOf } from "@arroxy/engine-ytdlp/ytdlp";
import {
  changes,
  planToAsk,
  forEntry,
  type Homes,
  joinLayers,
  listPrompts,
  judge,
  type Known,
  type Layers,
  listType,
  type OriginList,
  pickType,
  type Plan,
  readsFrom,
  resolve,
  screen,
  type ScreenRow,
  transcriptTrack,
} from "../src/planner.ts";
import { landingKind, levelsOf } from "../src/shipped.ts";
import { builtIns, resolveProfile } from "../src/settings.ts";

// Home folders in this OS's own form, as `homesOf` makes them.
const home = (...p: ReadonlyArray<string>) => path.join("/home/u", ...p);
const homes: Homes = {
  downloads: home("Downloads"),
  music: home("Music"),
  videos: home("Videos"),
  pictures: home("Pictures"),
  documents: home("Documents"),
  desktop: home("Desktop"),
};
type Draft = Omit<Layers, "types"> & { readonly types?: Layers["types"] };
const layers = (l: Draft = {}): Layers => ({ types: {}, ...l });
type More = Omit<Partial<Known>, "homes" | "home">;
const known = (more: More = {}): Known => ({
  homes,
  home: home(),
  off: nothingOff,
  ...more,
});

const offer = (
  parts: ReadonlyArray<Part>,
  formats: ReadonlyArray<Format>,
  catalog: Offer["catalog"] = { title: "One" },
): Offer => ({
  link: "https://fixture.test/one",
  catalog,
  parts,
  formats,
  outputs: ["media"],
});
const picture: Part = { id: "picture", kind: "picture" };
const en: Part = { id: "sound:en", kind: "sound", language: "en", original: true };
const de: Part = { id: "sound:de", kind: "sound", language: "de" };
const f = (id: string, carries: ReadonlyArray<string>, rest: Partial<Format> = {}): Format => ({
  id,
  carries,
  ...rest,
});
const aac = f("140", ["sound:en"], { audioCodec: "aac", audioBitrate: 128_000, size: 100 });
const opus = f("251", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 });

// A YouTube-like video: DASH streams, one muxed, two sound tracks, in the
// site's order, its best last, as yt-dlp lists YouTube's: at one height, VP9
// above H.264.
const dash = offer(
  [picture, en, de],
  [
    f("18", ["picture", "sound:en"], {
      height: 360,
      videoCodec: "h264",
      audioCodec: "aac",
      container: "mp4",
    }),
    f("137", ["picture"], { height: 1080, frameRate: 30, videoCodec: "h264", bitrate: 4_000_000 }),
    f("137-sr", ["picture"], { height: 2160, videoCodec: "h264", aiUpscaled: true }),
    f("248", ["picture"], { height: 1080, frameRate: 30, videoCodec: "vp9", bitrate: 3_000_000 }),
    f("313", ["picture"], {
      height: 2160,
      frameRate: 30,
      videoCodec: "vp9",
      bitrate: 15_000_000,
      size: 900,
    }),
    aac,
    opus,
    f("251-drc", ["sound:en"], { audioCodec: "opus", audioBitrate: 170_000, drc: true }),
    f("251-de", ["sound:de"], { audioCodec: "opus", audioBitrate: 160_000 }),
  ],
);
const plan = (l: Draft, o: Offer = dash, language?: string) =>
  resolve(layers(l), o, known(language === undefined ? {} : { language }));

// The offer of a link that leads straight to the file `name`.
const fileOffer = (name: string): Offer => {
  const file = fileOfName(name)!;
  const part = partOfFile(file);
  return {
    ...offer([part], [f("0", [part.id], { container: file.ending })], { title: name }),
    file,
  };
};
const textOf = (p: Plan) => (p.name ?? []).map((s) => s.text).join("");
const profile = (values: Layers["types"][string]) => ({ values, builtIn: new Set<string>() });

it("the largest file a download writes is known only from sizes its site gives exactly, a video's picture and sound as one file", () => {
  const of = (sizes: Partial<Format>, l: Draft = {}) =>
    plan(
      l,
      offer(
        [picture, en],
        [f("137", ["picture"], { height: 1080, videoCodec: "h264", ...sizes }), aac],
      ),
    ).largest;
  // Less a little, as a site may have rounded them.
  expect(of({ size: 900 })).toBe(980);
  // An estimate may refuse a file that fits.
  expect(of({ sizeApprox: 900 })).toBe(98);
  // Which part of it a section takes isn't known.
  expect(of({ size: 900 }, { task: { "section.range": { to: 60_000 } } })).toBeUndefined();
  // An action reads the file where it is: its size says nothing of the new one's.
  const made = offer([picture, en], [f("22", ["picture", "sound:en"], { size: 900 })]);
  expect(resolve(layers({}), made, known({ beside: { stem: "One" } })).largest).toBeUndefined();
});

describe("a link that leads straight to a file", () => {
  const video = profile({
    kind: "video",
    folder: "videos",
    "names.item": "{date} {title} [{id}]",
    "filter.media": ["video"],
  });
  it.each([
    ["harbor-os-2.4.iso", "files", "harbor-os-2.4"],
    ["photo_tools-setup.exe", "files", "photo_tools-setup"],
    ["field-recordings.tar.gz", "files", "field-recordings"],
    ["washing-machine-manual.pdf", "documents", "washing-machine-manual"],
  ])(
    "saves %s under its own name in Downloads, whatever a video profile sets",
    (name, made, stem) => {
      const p = plan({ profile: video, defaults: { kind: "audio" } }, fileOffer(name));
      expect({ made: p.made, name: textOf(p), folder: p.folder.value, notices: p.notices }).toEqual(
        {
          made,
          name: stem,
          folder: homes.downloads,
          notices: [],
        },
      );
      expect(p.inactive?.["kind"]).toMatchObject({
        choice: { value: "video", layer: "profile" },
        why: { code: "not_for_kind", params: { kind: made } },
      });
    },
  );

  it.each([
    ["the folder set for files", { types: { files: { folder: "documents" } } }, homes.documents],
    [
      "the folder set for files over your defaults'",
      { defaults: { folder: "music" }, types: { files: { folder: "documents" } } },
      homes.documents,
    ],
    ["your one folder for everything", { defaults: { folder: "music" } }, homes.music],
    [
      "a profile's that takes everything",
      { profile: profile({ kind: "as_served", folder: "pictures" }) },
      homes.pictures,
    ],
    [
      "a profile's made for files",
      { profile: profile({ kind: "files", folder: "pictures" }) },
      homes.pictures,
    ],
    ["the add's", { profile: video, add: { folder: "desktop" } }, homes.desktop],
  ] as ReadonlyArray<[string, Draft, string]>)("lands in %s", (_, l, folder) => {
    expect(plan(l, fileOffer("one.iso")).folder.value).toBe(folder);
  });

  // Arroxy 1.1 stored General for such a link before it failed, and Retry keeps the type.
  it("is Files, under its own name, though an older Arroxy had picked another type for it", () => {
    const p = resolve(
      layers({ types: { files: { folder: "documents" } } }),
      fileOffer("harbor-os-2.4.iso"),
      known({ picked: "general" }),
    );
    expect({ type: p.libraryType.value, name: textOf(p), folder: p.folder.value }).toEqual({
      type: "files",
      name: "harbor-os-2.4",
      folder: homes.documents,
    });
  });

  it("asks when the add itself wants a kind the file isn't, but takes a document as a file, and an archive as a document", () => {
    expect(plan({ add: { kind: "files" } }, fileOffer("manual.pdf")).made).toBe("documents");
    expect(plan({ add: { kind: "documents" } }, fileOffer("scans.zip"))).toMatchObject({
      made: "files",
      notices: [],
    });
    expect(plan({ add: { kind: "video" } }, fileOffer("one.iso")).wrongKind).toEqual({
      kind: "video",
      has: ["files"],
    });
  });

  it("is judged as any entry in a list, where an archive stays the document it was", () => {
    const documents = { profile: profile({ kind: "documents" }) };
    const kept = plan(documents, asEntry(fileOffer("scans.zip")));
    expect({ made: kept.made, parts: kept.parts }).toEqual({
      made: "documents",
      parts: ["document:1"],
    });
    expect(
      plan({ profile: profile({ kind: "video" }) }, asEntry(fileOffer("one.iso"))).wrongKind,
    ).toEqual({
      kind: "video",
      has: ["files"],
    });
  });
});

describe("the library type's pick", () => {
  const still = (catalog: Offer["catalog"]) => offer([picture, en], [], catalog);
  const sound = (catalog: Offer["catalog"]) => offer([en], [], catalog);
  it.each([
    ["the site rules' type wins", still({ title: "x" }), "music", "music"],
    ["a podcast episode", sound({ show: "S", episode: 3 }), undefined, "podcasts"],
    ["a song", sound({ artist: "A", title: "T" }), undefined, "music"],
    ["a release track with a still", still({ album: "B", track: 3 }), undefined, "music"],
    ["an official music video", still({ artist: "A", title: "T" }), undefined, "general"],
    // YouTube names the album of a music video's song, but no track number.
    ["a music video naming its album", still({ artist: "A", album: "B" }), undefined, "general"],
    ["a show's episode", still({ show: "S", season: 2, episode: 5 }), undefined, "shows"],
    ["a web series' episode, with no season", still({ show: "S", episode: 5 }), undefined, "shows"],
    ["anything else", still({ title: "x" }), undefined, "general"],
  ] as const)("%s", (_, o, siteType, type) => {
    expect(pickType(o, siteType === undefined ? {} : { siteType })).toBe(type);
  });
});

describe("quality ranking", () => {
  const v = (id: string, rest: Partial<Format>) => f(id, ["picture"], rest);

  const soundOf = (l: Draft, o: Offer) =>
    plan(l, o).picks?.find((x) => x.parts.includes("sound:en"))?.format;

  // A lossless stream often doesn't say its bitrate; `lossless` still takes
  // it first ("Lossless when offered").
  it.each(["flac", "alac", "pcm"] as const)(
    "takes %s first under lossless, its bitrate unknown",
    (codec) => {
      const high = f("high", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 });
      const pure = f("pure", ["sound:en"], { audioCodec: codec });
      const lossless = { add: { "quality.sound": "lossless" } };
      expect(soundOf(lossless, offer([en], [high, pure]))).toBe("pure");
    },
  );

  it("takes stereo or surround sound as the rule prefers, silently", () => {
    const o = offer(
      [picture, en],
      [
        v("v", { height: 1080 }),
        f("stereo", ["sound:en"], { audioCodec: "opus", channels: 2, audioBitrate: 160_000 }),
        f("surround", ["sound:en"], { audioCodec: "eac3", channels: 6, audioBitrate: 384_000 }),
      ],
    );
    const sound = (l: Draft) => plan(l, o).picks?.find((x) => x.parts.includes("sound:en"))?.format;
    expect(sound({ add: { "quality.channels": "stereo" } })).toBe("stereo");
    expect(sound({ add: { "quality.channels": "surround" } })).toBe("surround");
    expect(sound({ add: { "quality.sound": "smallest" } })).toBe("stereo");
    // Surround over a higher bitrate, never a stream that doesn't say its
    // channels or has only two.
    const low = offer(
      [en],
      [
        f("stereo", ["sound:en"], { audioCodec: "opus", channels: 2, audioBitrate: 160_000 }),
        f("unsaid", ["sound:en"], { audioCodec: "aac", audioBitrate: 256_000 }),
        f("surround", ["sound:en"], { audioCodec: "aac", channels: 6, audioBitrate: 128_000 }),
      ],
    );
    expect(soundOf({ add: { "quality.channels": "surround" } }, low)).toBe("surround");
    // Dolby before AAC, which receivers often play in stereo, even at a
    // slightly lower bitrate, as YouTube serves them.
    const both = offer(
      [en],
      [
        f("dolby", ["sound:en"], { audioCodec: "eac3", channels: 6, audioBitrate: 384_105 }),
        f("aac", ["sound:en"], { audioCodec: "aac", channels: 6, audioBitrate: 387_853 }),
      ],
    );
    expect(soundOf({ add: { "quality.channels": "surround" } }, both)).toBe("dolby");
    // An M4A holds no Dolby, which would be converted.
    const m4a = { kind: "audio", "quality.channels": "surround", "container.audio": "m4a" };
    expect(soundOf({ add: m4a }, both)).toBe("aac");
  });
});

describe("a built-in profile's pick", () => {
  const under = (code: string) => ({
    profile: resolveProfile(builtIns.get(`builtin.${code}`), {}),
  });
  // Formats yt-dlp 2026.11.23 listed for a YouTube video, as captured in
  // engine-ytdlp/test/captured/youtube-clip.json: at 720p and 1080p, H.264,
  // VP9 and AV1, in the site's order; ids and sizes as captured.
  const youtube = [
    f("136", ["picture"], { height: 720, videoCodec: "h264", size: 15_376_643 }),
    f("247", ["picture"], { height: 720, videoCodec: "vp9", size: 21_351_989 }),
    f("398", ["picture"], { height: 720, videoCodec: "av1", size: 19_627_389 }),
    f("137", ["picture"], { height: 1080, videoCodec: "h264", size: 47_237_354 }),
    f("248", ["picture"], { height: 1080, videoCodec: "vp9", size: 36_592_995 }),
    f("399", ["picture"], { height: 1080, videoCodec: "av1", size: 33_675_928 }),
    aac,
    opus,
  ];
  // The picture picked, its codec, what the pass converts the picture to, and the container.
  const pictureOf = (o: Offer, code: string, defaults: Layers["defaults"] = {}) => {
    const p = plan({ ...under(code), defaults }, o);
    const pick = p.picks?.find((x) => x.parts.includes("picture"))?.format;
    return [pick, o.formats.find((x) => x.id === pick)?.videoCodec, p.convert, p.container.video];
  };
  const toAv1 = { to: "av1", quality: "auto", speed: "auto" };

  it("AV1 video takes the site's AV1 as it is at the height, else converts the best other stream there to AV1, at the user's height and conversion quality", () => {
    const youtubeOffer = offer([picture, en], youtube);
    expect(pictureOf(youtubeOffer, "av1")).toEqual(["399", "av1", toAv1, "auto"]);
    // A site that lists AV1 below its other codecs at a height: AV1 all the same.
    const av1First = offer(
      [picture, en],
      [youtube[5]!, youtube[3]!, youtube[4]!, youtube[2]!, youtube[0]!, youtube[1]!, aac, opus],
    );
    expect(pictureOf(av1First, "best")[0]).toBe("248");
    expect(pictureOf(av1First, "av1")).toEqual(["399", "av1", toAv1, "auto"]);
    // The same video from a site that serves no AV1: the pass converts.
    const noAv1 = offer(
      [picture, en],
      youtube.filter((x) => x.videoCodec !== "av1"),
    );
    expect(pictureOf(noAv1, "av1")).toEqual(["248", "vp9", toAv1, "auto"]);
    // The height, the conversion's quality and speed and the container stay the user's defaults.
    const mine = {
      "quality.height": 720,
      "convert.quality": "smaller",
      "convert.speed": "faster",
      "container.video": "mkv",
    };
    expect(pictureOf(youtubeOffer, "av1", mine)).toEqual([
      "398",
      "av1",
      { ...toAv1, quality: "smaller", speed: "faster" },
      "mkv",
    ]);
  });
});

// Hand-written, modeled on yt-dlp's formats for an Instagram reel: three
// portrait pictures, each with its width, and one sound.
const reel = offer(
  [picture, en],
  [
    f("r360", ["picture"], { width: 360, height: 640, videoCodec: "h264", size: 10 }),
    f("r472", ["picture"], { width: 472, height: 840, videoCodec: "h264", size: 20 }),
    f("r720", ["picture"], { width: 720, height: 1280, videoCodec: "h264", size: 40 }),
    aac,
  ],
);

// A picture's size is the height of the smallest 16:9 frame that holds it,
// turned as it is, as video sites name one, and a cinema's the TV size's.
describe("a picture's size", () => {
  const pictureOf = (l: Draft, o: Offer) =>
    plan(l, o).picks?.find((x) => x.parts.includes("picture"))?.format;
  const v = (id: string, width: number | undefined, height: number) =>
    f(id, ["picture"], { ...(width === undefined ? {} : { width }), height, videoCodec: "h264" });

  it.each([
    ["a portrait picture", reel, "r720"],
    [
      "a landscape picture",
      offer([picture], [v("l720", 1280, 720), v("l1080", 1920, 1080), v("l1440", 2560, 1440)]),
      "l1080",
    ],
    [
      "a square picture",
      offer([picture], [v("s720", 720, 720), v("s1080", 1080, 1080), v("s1440", 1440, 1440)]),
      "s1080",
    ],
    [
      "a wide film",
      offer([picture], [v("w720", 1280, 536), v("w1080", 1920, 804), v("w1440", 2578, 1080)]),
      "w1080",
    ],
    [
      "a cinema's 2K, cropped at its sides",
      offer([picture], [v("c720", 1332, 720), v("c1080", 1998, 1080), v("c4k", 3996, 2160)]),
      "c1080",
    ],
    [
      "a picture an encoder made a little wider than 16:9",
      offer([picture], [v("e720", 1296, 720), v("e1080", 1936, 1080), v("e1440", 2576, 1440)]),
      "e1080",
    ],
    // With no width, the height is all the format says of its size.
    [
      "a picture that doesn't say its width",
      offer([picture], [v("n720", undefined, 720), v("n1280", undefined, 1280)]),
      "n720",
    ],
  ] as const)("caps %s by its size", (_, o, picked) => {
    expect(pictureOf({ add: { "quality.height": 1080 } }, o)).toBe(picked);
  });

  it("names a wide film at 1920 by 804 1080p, one trimmed to 426 by 178 240p and one at 2578 by 1080 1450p", () => {
    const films = offer(
      [picture],
      [v("w240", 426, 178), v("w1080", 1920, 804), v("w1440", 2578, 1080)],
    );
    expect(
      plan({ add: { "quality.height": "ask" } }, films)
        .prompts?.find((p) => p.key === "quality.height")
        ?.options?.map((o) => o.message),
    ).toEqual(["1450p", "1080p", "240p", "No cap: the best available"]);
  });

  it.each([
    [2048, 1080, 1080],
    [1998, 1080, 1080],
    [4096, 2160, 2160],
    [3996, 2160, 2160],
    [4096, 1716, 2160],
    [8192, 4320, 4320],
    // A cinema film's smaller version, and an encoder's rounding.
    [1366, 720, 720],
    [864, 480, 480],
    // Nearer square than a cinema's, and one stood on its side.
    [2048, 1536, 1536],
    [1716, 4096, 2304],
  ])("names a picture at %i by %i %ip", (width, height, size) => {
    const one = offer([picture], [v("one", width, height)], { title: "One" });
    expect(textOf(plan({ add: { "names.item": "{title} {resolution}" } }, one))).toBe(
      `One ${size}p`,
    );
  });

  // The site's best is listed last, and its height is the size seen.
  it("finds a pick whose format is gone by the size seen, before one whose height says the same number", () => {
    const films = offer([picture], [v("w1080", 1920, 804), v("w1440", 2578, 1080)]);
    const pick = (height: number) =>
      pictureOf(
        { add: { "quality.formats": [{ format: "gone", parts: ["picture"], seen: { height } }] } },
        films,
      );
    expect(pick(1080)).toBe("w1080");
    // As an older client saved it.
    expect(pick(804)).toBe("w1080");
  });

  it("names a portrait picture by its size in the height and formats questions, a name's resolution and Convert's files", () => {
    const options = (key: string) =>
      plan({ add: { [key]: "ask" } }, reel)
        .prompts?.find((p) => p.key === key)
        ?.options?.map((o) => o.message);
    expect(options("quality.height")).toEqual([
      "720p",
      "472p",
      "360p",
      "No cap: the best available",
    ]);
    expect(options("quality.formats")).toContain("720p h264");
    const name = plan({ add: { "names.item": "{title} {resolution}" } }, reel).name;
    expect(name?.map((s) => ("text" in s ? s.text : "")).join("")).toBe("One 720p");
    const cards = plan(
      { add: { "quality.codec": "av1", "convert.missing": true } },
      reel,
    ).converted?.cards.map((k) => [k.height, k.source]);
    expect(cards).toEqual([
      [720, "r720"],
      [472, "r472"],
      [360, "r360"],
    ]);
  });
});

describe("a file name of a download's own", () => {
  const one = offer([picture, en], [f("18", ["picture", "sound:en"], { container: "mp4" })], {
    title: "One",
    year: 2020,
  });
  it.each([
    ["as text, never a template", "{title}/{title}", "{title} 100%", "One/{title} 100%"],
    [
      "in the folders the pattern makes",
      "Films/{title} ({year})/{title}",
      "Mine",
      "Films/One (2020)/Mine",
    ],
  ])("names the file %s", (_how, pattern, text, name) => {
    const add = { fileName: { text }, "names.item": pattern };
    const of = known({ item: { site: "fixture", id: "v1" } });
    expect(
      resolve(layers({ add }), one, of)
        .name.map((g) => g.text)
        .join(""),
    ).toBe(name);
  });

  it("is no entry's of a list, whose files would all be called that", () => {
    const own = layers({ add: { fileName: { text: "Mine" }, "quality.height": 720 } });
    expect(forEntry(own, "tlist").add).toEqual({ "quality.height": 720 });
  });
});

describe("Convert under a frame-rate cap", () => {
  // As YouTube serves a 60 fps video: 30 fps only up to 480p.
  const rate = (
    id: string,
    height: number,
    videoCodec: "vp9" | "h264" | "av1",
    frameRate: number,
  ) => f(id, ["picture"], { height, videoCodec, frameRate, size: height });
  const fast = offer(
    [picture, en],
    [
      rate("v480", 480, "vp9", 30),
      rate("h1080", 1080, "h264", 60),
      rate("v1080", 1080, "vp9", 60),
      aac,
    ],
  );
  const cap = { "quality.frameRate": 30 };
  const on = { ...cap, "convert.missing": true };
  const of = (
    choices: NonNullable<Draft["defaults"]>,
    o = fast,
    cards: ReadonlyArray<string> = [],
  ) => resolve(layers({ defaults: choices }), o, known({ cards }));
  const unmet = (p: ReturnType<typeof of>) =>
    (p.notices ?? []).filter((n) => n.code === "not_honored").map((n) => n.params["choice"]);

  it("brings the best picture down to the cap where the site serves none under it at its height, and says so no more as a cap not met", () => {
    const p = of(on);
    expect(p.picks?.[0]?.format).toMatch(/1080$/);
    expect(p.convert).toMatchObject({ frameRate: 30, served: 1080 });
    expect(unmet(p)).toEqual([]);
    // Off, the cap is only a preference, as before.
    expect(of(cap).convert).toBeUndefined();
    expect(unmet(of(cap))).toEqual(["quality.frameRate"]);
  });
  it("takes a served format at the cap as it is, one a little above it too, and says nothing of it", () => {
    const both = offer(
      [picture, en],
      [rate("v30", 1080, "vp9", 30), rate("v60", 1080, "vp9", 60), aac],
    );
    const p = of(on, both);
    expect([p.picks?.[0]?.format, p.converted, p.convert?.served]).toEqual([
      "v30",
      undefined,
      undefined,
    ]);
    const film = of(
      { ...on, "quality.frameRate": 24 },
      offer([picture, en], [rate("film", 1080, "vp9", 24.2), aac]),
    );
    expect([film.converted, unmet(film)]).toEqual([undefined, []]);
  });
  it("shows what a format picked by hand above the cap becomes, where the site has one under it too", () => {
    const both = offer(
      [picture, en],
      [rate("v30", 1080, "vp9", 30), rate("v60", 1080, "vp9", 60), aac],
    );
    const p = of({ ...on, "quality.formats": [{ format: "v60", parts: ["picture"] }] }, both);
    expect(p.picks?.[0]?.format).toBe("v60");
    // Its card, in place of the one the site has at the cap, so the grid shows the pick.
    expect(
      p.converted?.cards.map((c) => [c.source, c.codec ?? p.converted?.codec, c.frameRate]),
    ).toEqual([["v60", "h264", 30]]);
  });
  // What the picker shows: each height's file, its codec where it isn't the
  // others', and the rate it is brought down to.
  const at480 = [480, "vp9", undefined, false];
  it.each([
    ["AV1 on a card that makes it", ["av1", "h264"], {}, ["av1", false]],
    ["else H.264 on the card", ["h264", "hevc"], {}, ["h264", false]],
    ["else H.264 by the processor", [], {}, ["h264", true]],
    ["AV1 where the file type holds no other", [], { "container.video": "webm" }, ["av1", true]],
    ["the codec picked", ["hevc"], { "quality.codec": "h265" }, ["hevc", false]],
  ] as const)("makes a VP9 picture %s", (_, using, more, [codec, slow]) => {
    const only = offer(
      [picture, en],
      [rate("v480", 480, "vp9", 30), rate("v1080", 1080, "vp9", 60), aac],
    );
    const c = of({ ...on, ...more }, only, using).converted;
    expect([c?.codec, c?.slow === true, c?.frameRate]).toEqual([codec, slow, 30]);
    const low = "quality.codec" in more ? [480, undefined, undefined, true] : at480;
    expect(c?.cards.map((k) => [k.height, k.codec, k.frameRate, k.converts === true])).toEqual([
      [1080, undefined, 30, true],
      low,
    ]);
  });
  it("shows its box and its quality wherever a cap is set, whatever the codec", () => {
    expect(of(cap).choices["convert.missing"]).toBeDefined();
    expect(of(cap).choices["convert.quality"]).toBeUndefined();
    expect(of(on).choices["convert.quality"]).toBeDefined();
    expect(of({}).choices["convert.missing"]).toBeUndefined();
  });
});

describe("Convert", () => {
  // As the fixture video serves it: AV1 from 1080p down, with an HDR copy
  // at 1080p, and only VP9 and H.264 at 480p and 240p.
  const served = offer(
    [picture, en],
    [
      f("h240", ["picture"], { height: 240, videoCodec: "h264", size: 20 }),
      f("v480", ["picture"], { height: 480, videoCodec: "vp9", size: 40 }),
      f("h480", ["picture"], { height: 480, videoCodec: "h264", size: 50 }),
      f("a720", ["picture"], { height: 720, videoCodec: "av1", size: 70 }),
      f("a1080", ["picture"], { height: 1080, videoCodec: "av1", size: 90 }),
      f("a1080hdr", ["picture"], { height: 1080, videoCodec: "av1", hdr: true, size: 95 }),
      aac,
    ],
  );
  it("shows the file Convert makes at each height and range, from the stream the rule ranks first among the target's own, else converted, sized with what the picks keep", () => {
    const cards = (codec: string) => {
      const c = plan(
        { defaults: { "quality.codec": codec, "convert.missing": true } },
        served,
      ).converted;
      return {
        codec: c?.codec,
        cards: c?.cards.map((k) => [
          k.height,
          k.hdr === true,
          k.source,
          k.converts === true,
          k.size.bytes,
        ]),
      };
    };
    expect(cards("av1")).toEqual({
      codec: "av1",
      cards: [
        [1080, false, "a1080", false, 190],
        [1080, true, "a1080hdr", false, 195],
        [720, false, "a720", false, 170],
        // No AV1 here: the stream the rule ranks first, the site's best.
        [480, false, "h480", true, 150],
        [240, false, "h240", true, 120],
      ],
    });
    // H.264's file is SDR: no HDR card, an SDR stream before an HDR one.
    expect(cards("h264")).toEqual({
      codec: "h264",
      cards: [
        [1080, false, "a1080", true, 190],
        [720, false, "a720", true, 170],
        [480, false, "h480", false, 150],
        [240, false, "h240", false, 120],
      ],
    });
    // Ranked as the pick is: an SDR stream before an HDR one for H.264, a
    // stream the site upscaled after one it didn't, whatever the site's order.
    const ranked = offer(
      [picture, en],
      [
        f("v720hdr", ["picture"], { height: 720, videoCodec: "vp9", hdr: true, size: 75 }),
        f("v720", ["picture"], { height: 720, videoCodec: "vp9", size: 70 }),
        f("a2160", ["picture"], { height: 2160, videoCodec: "av1", size: 200 }),
        f("a2160up", ["picture"], { height: 2160, videoCodec: "av1", aiUpscaled: true, size: 300 }),
        aac,
      ],
    );
    const sources = (codec: string) =>
      plan(
        { defaults: { "quality.codec": codec, "convert.missing": true } },
        ranked,
      ).converted?.cards.map((k) => [k.height, k.source]);
    expect(sources("h264")).toEqual([
      [2160, "a2160"],
      [720, "v720"],
    ]);
    // A muxed pick: a card's source takes the picture, the muxed format keeps the sound.
    const muxed = offer(
      [picture, en],
      [
        f("m360", ["picture", "sound:en"], { height: 360, videoCodec: "h264", size: 30 }),
        f("a720", ["picture"], { height: 720, videoCodec: "av1", size: 70 }),
      ],
    );
    const card = plan(
      { defaults: { "quality.codec": "av1", "convert.missing": true, "quality.height": 360 } },
      muxed,
    ).converted?.cards.find((k) => k.height === 720);
    expect(card).toMatchObject({ source: "a720", parts: ["picture"], size: { bytes: 100 } });
    // A muxed source elsewhere takes the picture; the sound stays the one
    // the rule ranks first, a better separate track.
    const better = offer(
      [picture, en],
      [
        f("m360", ["picture", "sound:en"], {
          height: 360,
          videoCodec: "h264",
          audioCodec: "aac",
          audioBitrate: 96_000,
          size: 30,
        }),
        aac,
        f("a720", ["picture"], { height: 720, videoCodec: "av1", size: 70 }),
      ],
    );
    const at360 = plan(
      { defaults: { "quality.codec": "av1", "convert.missing": true } },
      better,
    ).converted?.cards.find((k) => k.height === 360);
    expect(at360).toMatchObject({ source: "m360", parts: ["picture"], size: { bytes: 130 } });
    // A sound named by hand stays: H.264 would rank AAC first, the person took Opus.
    const named = offer(
      [picture, en],
      [
        f("h480", ["picture"], { height: 480, videoCodec: "h264", size: 50 }),
        f("v720", ["picture"], { height: 720, videoCodec: "vp9", size: 70 }),
        aac,
        f("251", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000, size: 120 }),
      ],
    );
    const sizes = plan(
      {
        defaults: { "quality.codec": "h264", "convert.missing": true },
        task: { "quality.formats": [{ format: "251", parts: ["sound:en"] }] },
      },
      named,
    ).converted?.cards.map((k) => [k.height, k.size.bytes]);
    expect(sizes).toEqual([
      [720, 190],
      [480, 170],
    ]);
    // The named format as a card's own source takes its named sound with it.
    const own = plan(
      {
        defaults: { "quality.codec": "av1", "convert.missing": true },
        task: { "quality.formats": [{ format: "m360", parts: ["picture", "sound:en"] }] },
      },
      better,
    ).converted?.cards.find((k) => k.height === 360);
    expect(own).toMatchObject({
      source: "m360",
      parts: ["picture", "sound:en"],
      size: { bytes: 30 },
    });
    // Off, Best or a codec Convert never makes: the site's streams, no cards.
    expect(plan({ defaults: { "quality.codec": "av1" } }, served).converted).toBeUndefined();
    expect(
      plan({ defaults: { "quality.codec": "vp9", "convert.missing": true } }, served).converted,
    ).toBeUndefined();
  });
});

describe("sound tracks", () => {
  // A dubbed video whose site lists a dub and a track that names no
  // language before the original.
  const und: Part = { id: "sound:und", kind: "sound" };
  const dubbed = offer(
    [picture, de, und, en],
    [
      f("v", ["picture"], { height: 1080 }),
      f("de", ["sound:de"], { audioCodec: "opus", audioBitrate: 160_000 }),
      f("und", ["sound:und"], { audioCodec: "opus", audioBitrate: 160_000 }),
      f("en", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 }),
    ],
  );

  // The track taken by default is never an AI dub or a described track:
  // the original, else the one the site plays first, else the first
  // plain one; only when every track is one, the first, with a notice.
  it("never takes an AI dub or a described track by default while another serves", () => {
    const ko: Part = { id: "sound:ko", kind: "sound", language: "ko", aiDubbed: true };
    const enDesc: Part = {
      id: "sound:en-desc",
      kind: "sound",
      language: "en",
      audioDescription: true,
    };
    const plainEn: Part = { id: "sound:en", kind: "sound", language: "en" };
    const deDefault: Part = { id: "sound:de", kind: "sound", language: "de", siteDefault: true };
    const sound = (p: Part) => f(p.id, [p.id], { audioCodec: "opus", audioBitrate: 160_000 });
    const of = (...ps: ReadonlyArray<Part>) =>
      offer([picture, ...ps], [f("v", ["picture"], { height: 1080 }), ...ps.map(sound)]);
    const taken = (o: Offer, l: Draft = {}, language?: string) => {
      const p = plan(l, o, language);
      return [p.parts?.filter((x) => x.startsWith("sound")), p.notices];
    };
    // None marked original: not the dub the site lists first.
    expect(taken(of(ko, enDesc, plainEn), {}, "fr")).toEqual([["sound:en"], []]);
    // The site's own first track, before the first plain one, after the original.
    expect(taken(of(ko, plainEn, deDefault), {}, "fr")).toEqual([["sound:de"], []]);
    const enOriginal: Part = { ...plainEn, original: true };
    expect(taken(of(ko, deDefault, enOriginal), {}, "fr")).toEqual([["sound:en"], []]);
    // Single takes the same track, and the add's language never a dub of it.
    expect(taken(of(ko, plainEn), { task: { soundTracks: { _tag: "single" } } })).toEqual([
      ["sound:en"],
      [],
    ]);
    expect(taken(of(ko, plainEn), {}, "ko")).toEqual([["sound:en"], []]);
    // Every track a dub or a description: the first, said.
    expect(taken(of(ko, enDesc), {}, "fr")).toEqual([
      ["sound:ko"],
      [{ code: "only_dubbed_sound", params: { language: "ko" } }],
    ]);
    // One track, a dub: taken, and said; never said when no sound is taken.
    expect(taken(of(ko), {}, "fr")).toEqual([
      ["sound:ko"],
      [{ code: "only_dubbed_sound", params: { language: "ko" } }],
    ]);
    expect(taken(of(ko, enDesc), { task: { kind: "picture" } }, "fr")).toEqual([[], []]);
    // A dub asked for by name is taken.
    expect(
      taken(of(ko, plainEn), { task: { soundTracks: { _tag: "selected", languages: ["ko"] } } }),
    ).toEqual([["sound:ko"], []]);
  });

  const missed = [{ code: "not_honored", params: { choice: "soundTracks" } }];
  it.each([
    ["one region's alone", ["pt-BR"], ["pt-PT", "pt-BR", "en"], ["pt-BR"], []],
    ["every region's for the language", ["pt"], ["pt-PT", "pt-BR", "en"], ["pt-PT", "pt-BR"], []],
    [
      "another region's, said, where it has no other",
      ["pt-BR"],
      ["en", "pt-PT"],
      ["pt-PT"],
      missed,
    ],
    ["the one that names no region first", ["pt-BR"], ["pt-PT", "pt", "en"], ["pt"], []],
    [
      "a plain one before one that describes the picture",
      ["en-US"],
      ["en", "en-US-desc"],
      ["en"],
      [],
    ],
  ] as const)("sound tracks picked by name take %s", (_, languages, served, take, notices) => {
    const sounds = served.map((l): Part => ({
      id: `sound:${l}`,
      kind: "sound",
      language: l.replace("-desc", ""),
      ...(l.endsWith("-desc") ? { audioDescription: true as const } : {}),
    }));
    const o = offer(
      [picture, ...sounds],
      [
        f("v", ["picture"], { height: 1080 }),
        ...sounds.map((p) => f(p.id, [p.id], { audioCodec: "opus", audioBitrate: 160_000 })),
      ],
    );
    const p = plan({ task: { soundTracks: { _tag: "selected", languages } } }, o);
    expect(new Set(p.parts?.filter((x) => x.startsWith("sound")))).toEqual(
      new Set(take.map((l) => `sound:${l}`)),
    );
    expect(p.notices).toEqual(notices);
  });

  // yt-dlp 2026.11.23's real probe of a YouTube lecture, an English original
  // and nine AI dubs, as the engine reads it.
  it("a German add of a YouTube video with AI dubs takes the English original, and a dub only when asked, from a captured probe", () => {
    const capture = JSON.parse(
      fs.readFileSync(
        new URL("../../engine-ytdlp/test/captured/youtube-ai-dubs.json", import.meta.url),
        "utf8",
      ),
    ) as { readonly command: ReadonlyArray<string>; readonly stdout: ReadonlyArray<string> };
    const lecture = offerOf(JSON.parse(capture.stdout.join("\n")), capture.command.at(-1)!, {
      _tag: "direct",
    });
    const taken = (soundTracks?: object) => {
      const p = plan(soundTracks === undefined ? {} : { task: { soundTracks } }, lecture, "de");
      return [p.parts?.filter((x) => x.startsWith("sound")), p.notices];
    };
    expect(taken()).toEqual([["sound:en-us"], []]);
    expect(taken({ _tag: "single" })).toEqual([["sound:en-us"], []]);
    expect(taken({ _tag: "selected", languages: ["de"] })).toEqual([["sound:de-de"], []]);
    expect(taken({ _tag: "all" })?.[0]).toHaveLength(10);
    // MP3 holds one, which FFmpeg refuses to write a second into.
    const mp3 = plan(
      { task: { kind: "audio", soundTracks: { _tag: "all" }, "container.audio": "mp3" } },
      lecture,
      "de",
    );
    expect(mp3.parts).toEqual(["sound:en-us"]);
    expect(mp3.notices).toMatchObject([{ code: "one_sound_track", params: { container: "mp3" } }]);
    // So does the type Automatic comes to, though the other tracks aren't of it.
    const flac = plan(
      { task: { kind: "audio", soundTracks: { _tag: "all" }, "quality.sound": "lossless" } },
      {
        ...lecture,
        formats: lecture.formats.map((f) =>
          f.carries.includes("sound:en-us") ? { ...f, audioCodec: "flac" } : f,
        ),
      },
      "de",
    );
    expect(flac).toMatchObject({ expected: "flac", parts: ["sound:en-us"] });
  });

  // No sound is the picture-only kind: a kind with sound that names no
  // track is refused, before the offer when the kind names sound.
  it("refuses sound tracks that name no language under a kind with sound", () => {
    const none = { _tag: "selected", languages: [] };
    const refused = { soundTracks: { code: "no_sound_track" } };
    expect(plan({ task: { soundTracks: none } }, dubbed).refused).toEqual(refused);
    const profile = { values: { kind: "audio", soundTracks: none }, builtIn: new Set<string>() };
    expect(plan({ profile }).refused).toEqual(refused);
    expect(resolve(layers({ profile }), undefined, known()).refused).toEqual(refused);
    expect(
      resolve(layers({ add: { soundTracks: none } }), undefined, known()).refused,
    ).toBeUndefined();
    expect(plan({ add: { kind: "picture", soundTracks: none } }).refused).toBeUndefined();
    expect(
      plan({ task: { soundTracks: { _tag: "selected", languages: ["de"] } } }).refused,
    ).toBeUndefined();
  });
});

describe("exact formats", () => {
  // ExactFormats: a pick whose id a fresh offer no longer has is matched by
  // what was seen, then by the rule it implies.
  const fresh = offer(
    [picture, en],
    [
      f("a", ["picture"], { height: 1080, frameRate: 60, videoCodec: "vp9" }),
      f("b", ["picture"], { height: 1080, frameRate: 30, videoCodec: "vp9" }),
      f("c", ["picture"], { height: 720, frameRate: 30, videoCodec: "vp9" }),
      f("d", ["picture"], { height: 1080, frameRate: 30, videoCodec: "h264" }),
      aac,
      opus,
    ],
  );
  const byRule = [
    { format: "a", parts: ["picture"] },
    { format: "251", parts: ["sound:en"] },
  ];
  it.each([
    ["its id still offered", { format: "b", parts: ["picture"] }, "b"],
    ["a height", { format: "x", parts: ["picture"], seen: { height: 720 } }, "c"],
    [
      "a frame rate",
      { format: "x", parts: ["picture"], seen: { height: 1080, frameRate: 30 } },
      "d",
    ],
    [
      "a video codec",
      { format: "x", parts: ["picture"], seen: { height: 1080, codec: "h264" } },
      "d",
    ],
    // The labels seen never decide which copies match, only a tie between them.
    [
      "a video codec, whatever the site marked on it",
      {
        format: "x",
        parts: ["picture"],
        seen: { height: 1080, codec: "h264", segmented: true, enhancedBitrate: true },
      },
      "d",
    ],
    ["a sound codec", { format: "x", parts: ["sound:en"], seen: { codec: "aac" } }, "140"],
    [
      "a height no format carrying all its parts has",
      { format: "x", parts: ["picture", "sound:en"], seen: { height: 1080 } },
      undefined,
    ],
    ["nothing seen", { format: "x", parts: ["picture"] }, undefined],
  ] as const)(
    "keeps a picked format by %s, else leaves it to the rule, noting a lost id",
    (_, pick, format) => {
      const p = plan({ task: { "quality.formats": [pick] } }, fresh);
      expect(p.picks).toEqual(
        format === undefined
          ? byRule
          : [{ format, parts: pick.parts }, ...byRule.filter((b) => b.parts[0] !== pick.parts[0])],
      );
      // A lost id is a choice the result couldn't honor.
      const lost = { code: "not_honored", params: { choice: "quality.formats" } };
      expect((p.notices ?? []).filter((n) => n.params?.["choice"] === "quality.formats")).toEqual(
        pick.format === "x" ? [lost] : [],
      );
    },
  );
});

// ARCHITECTURE.md, Questions.
describe("questions", () => {
  describe("says which answers a prompt acts under", () => {
    // An answer never sets a part without how it is cut.
    it("asks how a part is cut whenever it asks the part, right after it", () => {
      const keys = (add: { readonly [k: string]: unknown }) =>
        (resolve(layers({ add }), dash, known()).prompts ?? []).map((p) => p.key);
      expect(keys({ "section.range": "ask" })).toEqual(["section.range", "cut"]);
      const cut = resolve(layers({ add: { "section.range": "ask" } }), dash, known()).prompts?.find(
        (p) => p.key === "cut",
      );
      expect(cut).toMatchObject({
        preselected: { value: "keyframes", source: "automatic" },
        actsWhile: [[{ choice: "section.range" }]],
      });
      // Not when the part is set, nor when the cut was answered or read.
      expect(keys({ "section.range": { from: 1000 } })).toEqual([]);
      expect(keys({ "section.range": "ask", cut: "accepted" })).toEqual(["section.range"]);
      const started = resolve(
        layers({ add: { "section.range": "ask" }, started: { cut: "keyframes" } }),
        dash,
        known(),
      ).prompts?.map((p) => p.key);
      expect(started).toEqual(["section.range"]);
      // A list's question asks neither: each is its items' to ask.
      const items = resolve(layers({ add: { "section.range": "ask" } }), dash, known());
      expect(listPrompts(items, dash, items).map((p) => p.key)).toEqual([]);
      // Interactive too, the cut goes by the part's own `ask`, which leaves a Download to the
      // person; a list asks the cut alone, for splits, and only Interactive asks it there.
      const both = layers({ add: { "*": "ask", "section.range": "ask" } });
      const own = (prompts: Plan["prompts"]) =>
        (prompts ?? []).filter((p) => p.own === true).map((p) => p.key);
      expect(own(resolve(both, dash, known()).prompts)).toEqual(["section.range", "cut"]);
      const listed = resolve(both, dash, { ...known(), list: true });
      const asked = listPrompts(listed, dash, listed);
      expect(asked.map((p) => p.key)).toContain("cut");
      expect(own(asked)).toEqual([]);
    });
  });
});

describe("change list", () => {
  it("counts hand-picked formats by each attribute that differs from what the profile alone picks on the offer and from the profile's own rule", () => {
    // 1080p at most: the profile alone picks the site's best 1080p, its VP9 (248).
    const baseline = layers({
      profile: { values: { "quality.height": 1080 }, builtIn: new Set<string>() },
    });
    const picked = (format: string, parts = ["picture"]) =>
      changes({ task: { "quality.formats": [{ format, parts }] } }, baseline, dash, known());
    expect(picked("248")).toEqual([]);
    // The 1080p H.264: only its codec differs.
    expect(picked("137")).toEqual([
      {
        choice: "quality.codec",
        before: { value: "any", source: "automatic" },
        after: "h264",
        from: "quality.formats",
        layer: "task",
      },
    ]);
    // A 720p VP9 profile alone picks the 360p H.264 here; the 1080p VP9's
    // codec is the profile's own rule all the same, so it is no row.
    expect(
      changes(
        { task: { "quality.formats": [{ format: "248", parts: ["picture"] }] } },
        layers({
          profile: {
            values: { "quality.height": 720, "quality.codec": "vp9" },
            builtIn: new Set<string>(),
          },
        }),
        dash,
        known(),
      ).map((r) => r.choice),
    ).toEqual(["quality.height", "quality.frameRate"]);
    // The 360p muxed with English sound: its height and its H.264; the sound
    // language is the profile's.
    expect(picked("18", ["picture", "sound:en"])).toEqual([
      {
        choice: "quality.height",
        before: { value: 1080, source: "set" },
        after: 360,
        from: "quality.formats",
        layer: "task",
      },
      {
        choice: "quality.codec",
        before: { value: "any", source: "automatic" },
        after: "h264",
        from: "quality.formats",
        layer: "task",
      },
    ]);
    // A portrait picture's height is its size: a 720 by 1280 one under a
    // 480p profile is 720p.
    expect(
      changes(
        { task: { "quality.formats": [{ format: "r720", parts: ["picture"] }] } },
        layers({ profile: { values: { "quality.height": 480 }, builtIn: new Set<string>() } }),
        reel,
        known(),
      ).find((r) => r.choice === "quality.height")?.after,
    ).toBe(720);
  });

  // Bug: a download's none was skipped, so Make default and Save as new
  // carried the own value it turned off.
  it("has no row for a download's none, nor for the own value beneath it", () => {
    const own = {
      add: { "filter.media": ["video"], "filter.duration": { min: 60 } },
      task: { "filter.media": "none", "filter.views": "none" },
    };
    const rows = changes(own, layers({}), dash, known()).map((r) => r.choice);
    expect(rows).toContain("filter.duration");
    expect(rows).not.toContain("filter.media");
    expect(rows).not.toContain("filter.views");
  });
});

describe("judging what arrived", () => {
  it("reports a picture below the picked format's", () => {
    expect(judge(dash, "313", { height: 1080, frameRate: 30 })).toEqual({
      picked: "2160p",
      arrived: "1080p",
    });
    expect(judge(dash, "313", { height: 2160, frameRate: 30 })).toBeUndefined();
    // By their sizes: a portrait 720p picked, 472 by 840 arrived.
    expect(judge(reel, "r720", { width: 472, height: 840 })).toEqual({
      picked: "720p",
      arrived: "472p",
    });
    // A format that doesn't say its width is judged by height alone, so
    // the file of its own height is not below it.
    const unsized = offer([picture], [f("n1280", ["picture"], { height: 1280 })]);
    expect(judge(unsized, "n1280", { width: 720, height: 1280 })).toBeUndefined();
    // Nor is a wide film below its site's "1080p": PeerTube gives a format
    // that name and no width, and the file is 1920 by 804.
    const named = offer([picture], [f("n1080", ["picture"], { height: 1080 })]);
    expect(judge(named, "n1080", { width: 1920, height: 804 })).toBeUndefined();
    expect(judge(named, "n1080", { width: 1280, height: 536 })).toEqual({
      picked: "1080p",
      arrived: "720p",
    });
  });
});

// ---- The extras, embedding, SponsorBlock and sections.

// A video with subtitle tracks as YouTube serves them: uploaded English
// and American English, automatic British English and German, and a
// machine translation, never taken; chapters and two thumbnails.
const sub = (language: string, more: Partial<Part> = {}): Part => ({
  id: `subtitle:${language}${more.automatic === true ? "-x-auto" : ""}${more.translated === true ? "-mt" : ""}`,
  kind: "subtitle",
  language,
  automatic: false,
  ...more,
});
const enSub = sub("en");
const enUs = sub("en-US");
const enGb = sub("en-GB", { automatic: true });
const deAuto = sub("de", { automatic: true });
const frMt = sub("fr", { automatic: true, translated: true });
const subtitled: Offer = {
  ...dash,
  parts: [...dash.parts, enSub, enUs, enGb, deAuto, frMt],
  formats: [
    ...dash.formats,
    f("en-vtt", [enSub.id], { container: "vtt" }),
    f("en-srt", [enSub.id], { container: "srt" }),
    f("en-us", [enUs.id], { container: "vtt" }),
    f("en-gb", [enGb.id], { container: "json3" }),
    f("en-gb-vtt", [enGb.id], { container: "vtt" }),
    f("de", [deAuto.id], { container: "vtt" }),
    f("fr", [frMt.id], { container: "vtt" }),
  ],
  duration: 600_000,
  chapters: [
    { start: 0, title: "Intro" },
    { start: 60_000, title: "Main" },
  ],
  thumbnails: [
    { id: "small", ext: "webp" },
    { id: "best", ext: "jpg" },
  ],
  description: "About it",
};
const extra = (
  l: Draft,
  o: Offer = subtitled,
  k: More = { language: "en-US", item: { site: "youtube", id: "aaaaaaaaaaa" } },
) => resolve(layers(l), o, known(k));
const languagesOf = (l: Draft, k?: More) =>
  (
    extra({ ...l, add: { "extras.subtitles": true, ...l.add } }, subtitled, k).subtitles?.tracks ??
    []
  ).map((t) => t.language);

// Where a video's subtitles go: beside it as files, inside it, both, or none.
const placesOf = (l: Draft) => {
  const s = extra({ ...l, add: { kind: "video", ...l.add } }).subtitles;
  return s === undefined
    ? "none"
    : [s.files && "files", s.embed && "inside"].filter(Boolean).join() || "transcripts";
};
const profileOf = (values: Record<string, unknown>) => ({ values, builtIn: new Set<string>() });
const german = { "subtitles.languages": ["de"] };
const off = { "extras.subtitles": false, "embed.subtitles": false };

describe("naming subtitle languages turns subtitles on", () => {
  it.each<[string, Draft, string]>([
    ["nobody names any", {}, "none"],
    ["the profile names them", { profile: profileOf(german) }, "files"],
    ["the download names exact tracks", { add: { "subtitles.tracks": [deAuto.id] } }, "files"],
    // A switch set where they are named, or above, holds.
    ["the same layer switches them off", { profile: profileOf({ ...german, ...off }) }, "none"],
    [
      "the download only wants them inside",
      { profile: profileOf(german), add: { "embed.subtitles": true } },
      "inside",
    ],
    // An answer shown files on, which leaves them so and also puts them inside.
    [
      "an answer puts them inside and leaves the files its profile's German turned on",
      {
        profile: profileOf(german),
        add: { "embed.subtitles": true, "extras.subtitles": "accepted" },
      },
      "files,inside",
    ],
    // One set below gives way, as any value below does.
    [
      "the profile switches them off, the download names German",
      { profile: profileOf(off), add: german },
      "files",
    ],
    // None is a value too.
    [
      "the download names none",
      { profile: profileOf(german), add: { "subtitles.languages": [] } },
      "none",
    ],
    // What a started step recorded is no choice of the person's.
    [
      "the profile switches them off, a started step recorded German",
      { profile: profileOf(off), started: german },
      "none",
    ],
  ])("%s", (_, l, where) => {
    expect(placesOf(l)).toBe(where);
  });

  // What every client's Subtitles row reads: never worked out from the switches.
  it.each<[string, Draft, Record<string, unknown>]>([
    [
      "a profile that only wants them inside",
      { profile: profileOf({ "embed.subtitles": true }) },
      { value: "auto", layer: "profile" },
    ],
    [
      "German named over nothing",
      { add: german },
      { value: ["de"], layer: "add", beneath: { value: "off", layer: "shipped" } },
    ],
    [
      "German named and put inside over nothing",
      { add: { ...german, "embed.subtitles": true } },
      { value: ["de"], layer: "add", beneath: { value: "off", layer: "shipped" } },
    ],
    [
      "none, over a profile that names German",
      { profile: profileOf(german), add: { "subtitles.languages": [] } },
      { value: "off", layer: "add", beneath: { value: ["de"], layer: "profile" } },
    ],
    [
      "a download that switches off its profile's German",
      { profile: profileOf(german), add: off },
      { value: "off", layer: "add" },
    ],
  ])("the languages say what the subtitles come to: %s", (_, l, got) => {
    const { choices, inactive } = extra({ ...l, add: { kind: "video", ...l.add } });
    const languages = choices["subtitles.languages"] ?? inactive?.["subtitles.languages"]?.choice;
    expect(languages?.subtitles).toMatchObject(got);
  });

  // What every client's row over the switches reads; the plan makes the same.
  const filesOnly = { "extras.subtitles": true, "embed.subtitles": false };
  it.each<[string, Draft, string, Record<string, unknown> | undefined]>([
    [
      "separate files for this download, over a profile that puts them inside, in the defaults' languages",
      { defaults: german, profile: profileOf({ "embed.subtitles": true }), add: filesOnly },
      "files",
      { value: "files", layer: "add", beneath: { value: "inside", layer: "profile" } },
    ],
    [
      "a profile saved with inside alone",
      { profile: profileOf({ ...german, "embed.subtitles": true }) },
      "inside",
      { value: "inside", layer: "profile", beneath: { value: "files", layer: "shipped" } },
    ],
    [
      "a profile saved with files alone, over defaults that put them inside",
      { defaults: { "embed.subtitles": true }, profile: profileOf({ "extras.subtitles": true }) },
      "files,inside",
      { value: "both", layer: "profile", beneath: { value: "inside", layer: "defaults" } },
    ],
    [
      "languages alone",
      { profile: profileOf(german) },
      "files",
      { value: "files", layer: "shipped", source: "automatic" },
    ],
    [
      "files recorded by a started step, taken back for a profile's inside",
      {
        profile: profileOf({ ...german, "embed.subtitles": true }),
        add: filesOnly,
        started: filesOnly,
      },
      "files",
      { value: "files", layer: "add", beneath: { value: "inside", layer: "profile" } },
    ],
    ["languages with both off", { profile: profileOf({ ...german, ...off }) }, "none", undefined],
    [
      "both off in a profile saved before text alone was a place, over defaults that want it",
      { defaults: { "extras.subtitleText": true }, profile: profileOf(off) },
      "none",
      undefined,
    ],
    [
      "German for this download, over a profile that keeps them only in Transcripts",
      { profile: profileOf({ "extras.subtitleText": true }), add: german },
      "transcripts",
      { value: "transcripts", layer: "profile", beneath: { value: "files", layer: "shipped" } },
    ],
  ])("where they go is said as the plan makes them: %s", (_, l, made, got) => {
    expect(placesOf(l)).toBe(made);
    const { choices, inactive } = extra({ ...l, add: { kind: "video", ...l.add } });
    const languages = choices["subtitles.languages"] ?? inactive?.["subtitles.languages"]?.choice;
    expect({ where: languages?.subtitles?.where }).toMatchObject({ where: got });
  });

  // A save writes the rows into one layer, where a switch the profile holds
  // would beat the languages the download named over it.
  it("a save of German named over a profile with subtitles off gives subtitles where it is saved", () => {
    const beneath = { profile: profileOf(off) };
    const saved = Object.fromEntries(
      changes({ add: german }, layers(beneath), subtitled, known({ language: "en-US" })).map(
        (r) => [r.choice, r.after],
      ),
    );
    expect(placesOf({ profile: profileOf({ ...off, ...saved }) })).toBe("files");
  });

  // The window writes files and inside with every place, and text with its own.
  const place = {
    files: { "extras.subtitles": true, "embed.subtitles": false },
    inside: { "extras.subtitles": false, "embed.subtitles": true },
    both: { "extras.subtitles": true, "embed.subtitles": true },
    transcripts: { ...off, "extras.subtitleText": true },
    none: off,
    unticked: { ...off, "extras.subtitleText": false },
  };
  const beneaths = {
    nothing: {},
    ...place,
    "files alone": { "extras.subtitles": true },
    "inside alone": { "embed.subtitles": true },
    "text alone": { "extras.subtitleText": true },
  };
  const names = Object.keys(beneaths) as Array<keyof typeof beneaths>;
  it.each(Object.keys(place) as Array<keyof typeof place>)(
    "a save of where subtitles go, %s, puts them there whatever the profile and your defaults say, and offers nothing once it is saved",
    (to) => {
      for (const defaults of names)
        for (const values of names)
          for (const sound of [false, true]) {
            const l: Draft = { defaults: beneaths[defaults], profile: profileOf(beneaths[values]) };
            const add = { ...(sound ? { kind: "audio" } : {}), ...place[to] };
            const changed = (d: Draft) =>
              changes({ add }, layers(d), subtitled, known({ language: "en-US" })).filter((r) =>
                r.choice.includes("ubtitle"),
              );
            const rows = Object.fromEntries(changed(l).map((r) => [r.choice, r.after]));
            const profile = profileOf({ ...l.profile?.values, ...rows });
            const says = `${defaults}, then ${values}, sound ${String(sound)}`;
            expect([says, placesOf({ ...l, profile })]).toEqual([
              says,
              placesOf({ ...l, add: place[to] }),
            ]);
            expect([says, changed({ ...l, profile })]).toEqual([says, []]);
          }
    },
  );

  it.each<[string, Omit<Draft, "add">, Record<string, unknown>, string]>([
    ["nothing is said", {}, {}, "files"],
    ["the profile has them off", { profile: profileOf(off) }, {}, "files"],
    ["the profile puts them inside", { profile: profileOf(place.inside) }, {}, "files"],
    [
      "the profile keeps their text alone",
      { profile: profileOf(place.transcripts) },
      {},
      "transcripts",
    ],
    [
      "text alone is picked over inside",
      { defaults: place.inside },
      { ...place.transcripts, "embed.subtitles": undefined },
      "transcripts",
    ],
    [
      "text alone is said by itself, with them off",
      { defaults: off },
      { "extras.subtitleText": true },
      "transcripts",
    ],
    [
      "the type's defaults keep their text alone",
      { types: { shows: place.transcripts } },
      {},
      "transcripts",
    ],
  ])("Get subtitles for a finished video, where %s, brings %s", (_, l, given, where) => {
    const { add: _add, ...beneath } = layers(l);
    const p = planToAsk(beneath, given, known({ language: "en-US", picked: "shows" }));
    expect(p.choices["subtitles.languages"]?.subtitles).toMatchObject({
      value: "auto",
      where: { value: where },
    });
  });

  // Add it again carries a download's own layers as one, where a switch the
  // paste set would beat the languages its list named over it.
  const filesOff = { "extras.subtitles": false };
  const inside = { "embed.subtitles": true };
  it.each<[string, Draft & { readonly add: object; readonly task: object }, string]>([
    ["files off, then German", { add: filesOff, task: german }, "files"],
    [
      "files off, then German, under a profile that puts them inside",
      { profile: profileOf(inside), add: filesOff, task: german },
      "inside",
    ],
    [
      "both off, then German, under a profile that puts them inside",
      { profile: profileOf(inside), add: off, task: german },
      "files",
    ],
    [
      "German, then not inside with the files left as they were, under a profile that puts them inside",
      {
        profile: profileOf(inside),
        add: german,
        task: { "embed.subtitles": false, "extras.subtitles": "accepted" },
      },
      "none",
    ],
    [
      "files off, then German, under a profile that wants both",
      { profile: profileOf({ ...inside, "extras.subtitles": true }), add: filesOff, task: german },
      "inside",
    ],
    [
      "German, then not inside with the files left as they were, under a profile whose library type puts them inside",
      {
        profile: profileOf({ libraryType: "shows" }),
        types: { shows: inside },
        add: german,
        task: { "embed.subtitles": false, "extras.subtitles": "accepted" },
      },
      "none",
    ],
    ["both off, then no language", { add: off, task: { "subtitles.languages": [] } }, "none"],
    [
      "German, then inside with the files left as they were",
      { add: german, task: { ...inside, "extras.subtitles": "accepted" } },
      "files,inside",
    ],
  ])("a new add's one layer gives what a download's own gave: %s", (_, l, where) => {
    const { add, task, ...under } = l;
    expect(placesOf(l)).toBe(where);
    expect(placesOf({ ...under, add: joinLayers({ types: {}, ...under, add, task }) })).toBe(where);
  });
});

describe("subtitles", () => {
  it.each([
    // A base code takes every regional variant, each by its full code.
    [["en"], "uploaded_first", ["en", "en-US"], []],
    [["en"], "both", ["en", "en-US", "en-GB"], []],
    [["en"], "uploaded", ["en", "en-US"], []],
    [["en"], "automatic", ["en-GB"], []],
    // Uploaded first falls back to automatic per language.
    [["en", "de"], "uploaded_first", ["en", "en-US", "de"], []],
    [["de"], "uploaded", [], ["de"]],
    // A regional code takes only itself.
    [["en-GB"], "uploaded_first", ["en-GB"], []],
    [["EN-us"], "uploaded_first", ["en-US"], []],
    // A machine translation is never taken.
    [["fr"], "both", [], ["fr"]],
  ] as const)("%j from %s takes %j, missing %j", (languages, sources, taken, missing) => {
    const l = { add: { "subtitles.languages": languages, "subtitles.sources": sources } };
    expect(languagesOf(l)).toEqual(taken);
    const notices = extra({ add: { ...l.add, "extras.subtitles": true } }).notices ?? [];
    expect(notices.filter((n) => n.code === "subtitles_missing")).toEqual(
      missing.length === 0 ? [] : [{ code: "subtitles_missing", params: { languages: missing } }],
    );
  });
});

// Bug: with the subtitles only in the file, a video without any came without a word.
it("a language named for a download to embed is told of as missing where its item lists no subtitles, a profile's isn't", () => {
  const english = { "embed.subtitles": true, "subtitles.languages": ["en"] };
  const missing = [{ code: "subtitles_missing", params: { languages: ["en"] } }];
  const told = (l: Layers) => resolve(l, dash, known()).notices ?? [];
  expect(told(layers({ add: english }))).toEqual(missing);
  // Embedding itself may be the defaults': the language is what was named.
  const { "embed.subtitles": embed, ...language } = english;
  expect(told(layers({ task: language, defaults: { "embed.subtitles": embed } }))).toEqual(missing);
  expect(told(layers({ defaults: english }))).toEqual([]);
  expect(told(layers({ profile: { values: english, builtIn: new Set() } }))).toEqual([]);
  for (const left of ["auto", "spoken"])
    expect(told(layers({ add: { ...english, "subtitles.languages": left } }))).toEqual([]);
});

describe("subtitles on Automatic", () => {
  // `subtitled` has English and automatic German subtitles.
  const heard = (...sounds: ReadonlyArray<Partial<Part>>): Offer => ({
    ...subtitled,
    parts: [
      ...sounds.map((p, i): Part => ({ id: `sound:${i}`, kind: "sound", ...p })),
      ...subtitled.parts.filter((p) => p.kind === "subtitle"),
    ],
  });
  const enUsSound = { language: "en-us" };
  const jaOriginal = { language: "ja", original: true };
  const took = (o: Offer, language: string | undefined, choices: object = {}) => {
    const p = resolve(
      layers({ add: { kind: "subtitles", ...choices } }),
      o,
      known(language === undefined ? {} : { language }),
    );
    return p.subtitles?.tracks.map((t) => t.language) ?? p.subtitlesMissing;
  };
  const failed = { offered: ["en", "en-US", "en-GB", "de"] };
  it.each([
    ["the computer's language when the video has it", heard(enUsSound), "de-DE", ["de"]],
    [
      "the spoken language when it doesn't, every region of it",
      heard(enUsSound),
      "fr",
      ["en", "en-US"],
    ],
    [
      "the original track's language, not a dub's",
      heard({ language: "ja" }, { ...enUsSound, original: true }),
      "fr",
      ["en", "en-US"],
    ],
    [
      "the spoken language where the computer's isn't known",
      heard(enUsSound),
      undefined,
      ["en", "en-US"],
    ],
    [
      "nothing when the spoken language has none either",
      heard(jaOriginal, enUsSound),
      "fr",
      failed,
    ],
    [
      "nothing when tracks in several languages leave the spoken one unknown",
      heard({ language: "ja" }, enUsSound),
      "fr",
      failed,
    ],
    ["nothing when neither the sound nor one automatic language says", heard({}), "fr", failed],
    [
      "no dub's language, whether or not the site marks the original, which names none",
      heard({ original: true }, enUsSound),
      "fr",
      failed,
    ],
    ["nor an AI dub's", heard({}, { ...enUsSound, aiDubbed: true }), "fr", failed],
  ] as const)("takes %s", (_, o, language, want) => {
    expect(took(o, language)).toEqual(want);
  });

  it("says the language asked for isn't offered when it takes the spoken one", () => {
    const verdictIn = (language: string) =>
      resolve(layers({ add: { kind: "subtitles" } }), heard(enUsSound), known({ language }))
        .why?.find((w) => w.kind === "subtitle")
        ?.reasons.find((r) => r.code === "subtitle_language")?.verdict;
    expect([verdictIn("fr"), verdictIn("en")]).toEqual(["not_offered", "met"]);
  });

  it("takes the automatic subtitles' language where no sound track names one", () => {
    const o = heard({});
    const spoken = { ...o, parts: o.parts.filter((p) => p.id !== deAuto.id) };
    expect(took(spoken, "fr")).toEqual(["en", "en-US"]);
  });

  // A video's own subtitles are picked as those downloaded alone are.
  const beside = (o: Offer, language: string, languages: unknown) => {
    const video = {
      ...o,
      parts: [...o.parts, ...subtitled.parts.filter((p) => p.kind === "picture")],
    };
    const p = resolve(
      layers({
        add: { kind: "video", "extras.subtitles": true, "subtitles.languages": languages },
      }),
      video,
      known({ language }),
    );
    return [p.subtitles?.tracks.map((t) => t.language), p.notices?.map((n) => n.params)];
  };
  it.each([
    ["the computer's language beside a video that has it", "de", "auto", ["de"], []],
    ["the spoken one beside a video that doesn't", "fr", "auto", ["en", "en-US"], []],
    ["the spoken one though the video has the computer's", "de", "spoken", ["en", "en-US"], []],
    ["a language named and no other", "de", ["fr"], undefined, [{ languages: ["fr"] }]],
  ] as const)("takes %s", (_, language, languages, tracks, missing) => {
    expect(beside(heard(enUsSound), language, languages)).toEqual([tracks, missing]);
  });

  it("leaves out a video's subtitles, naming the computer's language, where nothing says which is spoken", () => {
    expect(beside(heard({}), "ja", "auto")).toEqual([undefined, [{ languages: ["ja"] }]]);
    expect(took(heard(enUsSound), "fr", { "subtitles.languages": ["fr"] })).toEqual(failed);
  });
});

describe("a language with two codes", () => {
  // The codes a computer or Arroxy's language list has beside the ones
  // yt-dlp's YouTube extractor lists (`_SUPPORTED_LANG_CODES`): `iw`, `no`
  // and `fil`; `ji` and `in` are other sites'.  An offer read before
  // Arroxy gave a part its current code still says `iw`.
  it.each([
    ["he", "iw"],
    ["iw", "he"],
    ["he-IL", "iw-IL"],
    ["nb", "no"],
    ["no", "nb"],
    ["tl", "fil"],
    ["yi", "ji"],
    ["id", "in"],
  ])(
    "asked as %s is taken where the site lists %s: subtitles, a sound track, on Automatic and by name, and what a filter keeps",
    (asked, listed) => {
      const track = sub(listed);
      const sound: Part = { id: `sound:${listed}`, kind: "sound", language: listed };
      const o = offer(
        [...dash.parts, sound, track],
        [
          ...dash.formats,
          f("s", [sound.id], { audioCodec: "opus" }),
          f("t", [track.id], { container: "vtt" }),
        ],
      );
      const on = { "extras.subtitles": true };
      const got = (add: object, language: string) => {
        const p = resolve(layers({ add: { ...on, ...add } }), o, known({ language }));
        return [
          p.subtitles?.tracks.map((t) => t.part),
          p.parts?.filter((x) => x.startsWith("sound")),
        ];
      };
      const both = [[track.id], [sound.id]];
      expect(got({ "subtitles.languages": "auto" }, asked)).toEqual(both);
      const byName = {
        "subtitles.languages": [asked],
        soundTracks: { _tag: "selected", languages: [asked] },
      };
      expect(got(byName, "en")).toEqual(both);
      expect(got({ ...byName, "filter.language": [asked] }, "en")).toEqual(both);
    },
  );

  it("never takes Nynorsk for Bokm\u00e5l", () => {
    const o = offer([...dash.parts, sub("nn")], [...dash.formats, f("t", ["subtitle:nn"])]);
    const l = layers({ add: { "extras.subtitles": true, "subtitles.languages": ["nb"] } });
    expect(resolve(l, o, known()).subtitles).toBeUndefined();
  });
});

describe("exact subtitle tracks", () => {
  const files = { "extras.subtitles": true, "subtitles.languages": ["en"] };
  const tracksOf = (p: ReturnType<typeof extra>) => p.subtitles?.tracks.map((t) => t.part);

  it("takes what remains of the tracks picked, naming the gone ones, and a track named anew by its language and maker", () => {
    const p = extra({
      add: { ...files, "subtitles.tracks": ["subtitle:ja", "subtitle:de-x-auto-v2", enSub.id] },
    });
    expect(tracksOf(p)).toEqual([enSub.id, deAuto.id]);
    expect(p.why?.filter((w) => w.kind === "subtitle").map((w) => [w.part, w.by])).toEqual([
      [enSub.id, "id"],
      [deAuto.id, "seen"],
    ]);
    // A track named anew never takes one another pick names, in either
    // order, nor stands in for a machine translation.
    for (const picked of [
      ["subtitle:en-x-sdh", enSub.id],
      [enSub.id, "subtitle:en-x-sdh"],
    ]) {
      const q = extra({ add: { ...files, "subtitles.tracks": picked } });
      expect(tracksOf(q)).toEqual([enSub.id]);
      expect(q.notices).toEqual([
        {
          code: "subtitle_tracks_gone",
          params: { tracks: [{ part: "subtitle:en-x-sdh", language: "en" }] },
        },
      ]);
    }
    expect(
      tracksOf(
        extra({ add: { ...files, "subtitles.tracks": ["subtitle:de-x-auto-mt", enSub.id] } }),
      ),
    ).toEqual([enSub.id]);
    expect(p.notices).toEqual([
      {
        code: "subtitle_tracks_gone",
        params: { tracks: [{ part: "subtitle:ja", language: "ja" }] },
      },
    ]);
  });

  it("names the tracks picked to embed as gone where the item lists no subtitles at all", () => {
    const add = { "embed.subtitles": true, "subtitles.tracks": [enSub.id] };
    expect(resolve(layers({ add }), dash, known()).notices).toEqual([
      {
        code: "subtitle_tracks_gone",
        params: { tracks: [{ part: enSub.id, language: "en" }] },
      },
    ]);
  });

  it("asks the languages and sources only while no tracks are picked", () => {
    const prompts = extra({ add: { "*": "ask", "extras.subtitles": true } }).prompts ?? [];
    const whileOf = (key: string) => prompts.find((x) => x.key === key)?.actsWhile;
    const unpicked = { choice: "subtitles.tracks", values: [null] };
    for (const key of ["subtitles.languages", "subtitles.sources"]) {
      const terms = whileOf(key) ?? [];
      expect(terms.length).toBeGreaterThan(0);
      for (const t of terms) expect(t).toContainEqual(unpicked);
    }
    for (const t of whileOf("subtitles.format") ?? []) expect(t).not.toContainEqual(unpicked);
    expect(prompts.map((x) => x.key).indexOf("subtitles.tracks")).toBeLessThan(
      prompts.map((x) => x.key).indexOf("subtitles.languages"),
    );
  });
});

describe("sections", () => {
  // A clip's link names a stretch of its video (`Offer.section`): Arroxy's
  // pick for the part, cut exactly, beneath every layer a person sets.
  it("takes a clip's stretch as the part, cut exactly, unless a person sets them; clearing the part gives the whole video", () => {
    const stretch = { from: 29_000, to: 39_700 };
    const clip: Offer = { ...subtitled, duration: 257_000, section: stretch };
    const own = extra({}, clip);
    expect(own.section).toEqual({ ...stretch, cut: "exact" });
    expect(own.choices["section.range"]).toMatchObject({
      value: stretch,
      source: "automatic",
      reason: { code: "planner_pick" },
    });
    expect(own.choices["cut"]).toMatchObject({ value: "exact", source: "automatic" });
    // Cleared, the whole video; a person's own part and cut win.
    expect(extra({ task: { "section.range": "none" } }, clip).section).toBeUndefined();
    expect(
      extra({ add: { "section.range": { from: 0, to: 5_000 }, cut: "keyframes" } }, clip).section,
    ).toEqual({ from: 0, to: 5_000, cut: "keyframes" });
    expect(extra({ defaults: { cut: "keyframes" } }, clip).section).toEqual({
      ...stretch,
      cut: "keyframes",
    });
    // A person's own part is cut as any part is; with none, nothing is cut exactly.
    expect(extra({ task: { "section.range": { from: 0, to: 5_000 } } }, clip).section).toEqual({
      from: 0,
      to: 5_000,
      cut: "keyframes",
    });
    expect(
      extra({ task: { "section.range": "none" } }, clip).inactive?.["cut"]?.choice,
    ).toMatchObject({ value: "keyframes", reason: { code: "library_type" } });
    // An item that is no clip has no part.
    expect(extra({}, subtitled).section).toBeUndefined();
  });

  it("refuses a part past the item's end; an end at its length is the rest", () => {
    const refused = (range: object, o?: Offer) =>
      extra({ add: { "section.range": range } }, o).refused?.["section.range"];
    const past = { code: "part_past_end", params: { duration: 600_000 } };
    expect(refused({ from: 30_000, to: 600_001 })).toEqual(past);
    expect(refused({ from: 600_000 })).toEqual(past);
    expect(refused({ from: 30_000, to: 600_000 })).toBeUndefined();
    expect(refused({ from: 599_000 })).toBeUndefined();
    // With no length known, or a length of 0, nothing is.
    const { duration: _, ...untimed } = subtitled;
    expect(refused({ from: 30_000, to: 99_000_000 }, untimed)).toBeUndefined();
    expect(refused({ from: 30_000 }, { ...subtitled, duration: 0 })).toBeUndefined();
  });

  // A part is never fetched from the whole: a format with no index of its
  // pieces is left out of a plan for a part, never one for the whole.
  describe("formats that can't be fetched in part", () => {
    const sound = f("140", ["sound:en"], { audioCodec: "aac", container: "m4a" });
    const plain = f("mp4-1080", ["picture"], {
      height: 1080,
      videoCodec: "h264",
      container: "mp4",
      noPart: "no_index",
    });
    const part = { "section.range": { from: 30_000, to: 60_000 } };
    const picked = (l: Draft, formats: ReadonlyArray<Format>) =>
      extra(l, { ...offer([picture, en], formats), duration: 600_000 });

    it("refuses a part that only such formats can make, with the reason", () => {
      const p = picked({ add: part }, [plain, sound]);
      expect(p.refused?.["section.range"]).toEqual({
        code: "no_part_format",
        params: { reason: "no_index" },
      });
      // A task planned so fails with it, planning no step.
      expect(p.sectionNoPart).toEqual({ reason: "no_index" });
      expect(p.steps).toBeUndefined();
      expect(picked({}, [plain, sound]).refused).toBeUndefined();
      expect(picked({}, [plain, sound]).sectionNoPart).toBeUndefined();
    });
  });
});

// ---- Lists (ARCHITECTURE.md, Lists).

// A list's offer, as a probe with a walk returns it: the header, and no
// parts of its own.
const playlist: Offer = {
  link: "https://fixture.test/list/p1",
  catalog: { title: "A playlist" },
  parts: [],
  formats: [],
  outputs: [],
  list: { link: "https://fixture.test/list/p1", kind: "playlist", newestFirst: false },
};
// The list task's resolved choices, which the walk screens with.
const walkOf = (l: Draft = {}, k: More = {}) => resolve(layers(l), playlist, known(k)).choices;
const row = (more: Partial<ScreenRow> = {}): ScreenRow => ({
  isList: false,
  position: 1,
  ...more,
});
const kept = { _tag: "kept" };
// A turn-away is about the entry, never its item, for its position
// and for a nested list's kind, which
// depends on where the list sits; about the item for every other filter.
const aboutEntry: ReadonlySet<string> = new Set(["filter.position", "filter.tab"]);
const away = (filter: string, miss?: string) => ({
  _tag: "turned_away",
  code: "filter",
  params: { filter, ...(miss === undefined ? {} : { miss }) },
  about: aboutEntry.has(filter) ? "entry" : "item",
});

describe("screening an entry", () => {
  // A range "51 to 100" keeps both ends, and every bound is inclusive alike,
  // days too, as yt-dlp's own date bounds are.  Titles match as text with
  // case and width folded.  A past stream's recording is no live entry,
  // whether the listing or an offer says so.
  it.each([
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 60_000 }, true],
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 600_000 }, true],
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 59_999 }, "short"],
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 600_001 }, "long"],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2026-01-01" }, true],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2026-01-31" }, true],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2025-12-31" }, "old"],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2026-02-01" }, "new"],
    ["filter.views", { min: 1000 }, { views: 1000 }, true],
    ["filter.views", { min: 1000 }, { views: 999 }, "few"],
    ["filter.views", { max: 10 }, { views: 11 }, "many"],
    ["filter.position", { min: 51, max: 100 }, { position: 50 }, false],
    ["filter.position", { min: 51, max: 100 }, { position: 51 }, true],
    ["filter.position", { min: 51, max: 100 }, { position: 100 }, true],
    ["filter.position", { min: 51, max: 100 }, { position: 101 }, false],
    ["filter.title", { matches: ["live set"] }, { title: "My LIVE Set" }, true],
    ["filter.title", { matches: ["live set"] }, { title: "Studio take" }, false],
    ["filter.title", { matches: ["set"], excludes: ["trailer"] }, { title: "Set trailer" }, false],
    ["filter.title", { excludes: ["trailer"] }, { title: "Episode 1" }, true],
    ["filter.title", { excludes: ["ＴＲＡＩＬＥＲ"] }, { title: "Official trailer" }, false],
    ["filter.live", "exclude", { live: "was_live" }, true],
    ["filter.live", "only", { live: "was_live" }, "recorded"],
    ["filter.live", "exclude", { live: "upcoming" }, "live"],
    ["filter.live", "only", { live: "live" }, true],
    ["filter.live", "include", { live: "live" }, true],
  ] as const)("%s %j: %j kept is %s, or how it misses", (key, value, fields, keeps) => {
    expect(screen(row(fields), walkOf({ add: { [key]: value } }))).toEqual(
      keeps === true ? kept : away(key, keeps === false ? undefined : keeps),
    );
  });
});

// Bug: a video whose listing gave no views passed "at least 1,000 views"
// without a look-up and without a word.
it.each([
  ["filter.duration", { min: 60_000 }, "duration", "length"],
  ["filter.date", { after: "2026-01-01" }, "date", "date"],
  ["filter.views", { min: 1000 }, "views", "views"],
] as const)(
  "an entry whose listing doesn't say what %s reads is looked up for it, unless the site judged it, and kept as unjudged when its look-up doesn't say either",
  (key, value, field, at) => {
    const choices = walkOf({ add: { [key]: value } });
    expect(screen(row(), choices)).toEqual({ _tag: "probe", fields: [field] });
    expect(screen(row(), choices, [at])).toEqual(kept);
    const silent = { ...offer([picture], []), catalog: {} };
    expect(screen(row({ offer: silent }), choices)).toEqual({ ...kept, unsaid: [key] });
  },
);
it("a post of images is never unjudged by a length, which it has none of", () => {
  const post = row({ offer: offer([{ id: "image-1", kind: "image" }], []) });
  expect(screen(post, walkOf({ add: { "filter.duration": { min: 1000 } } }))).toEqual(kept);
});
it("a look-up's views judge an entry whose listing gave none", () => {
  const choices = walkOf({ add: { "filter.views": { min: 1000 } } });
  const seen = (views: number) => row({ offer: { ...offer([picture], []), views } });
  expect([999, 1000].map((n) => screen(seen(n), choices))).toEqual([
    away("filter.views", "few"),
    kept,
  ]);
});

// Bug: a list's row under its title in the user's language passed, and its look-up,
// which gives the video's own title, turned it away; and a filter written while lists
// came in English matched none of their rows any more.
it.each([
  [{ matches: ["огляд"] }, kept],
  [{ matches: ["review"] }, kept],
  [{ excludes: ["review"] }, away("filter.title")],
  [{ matches: ["hands-on"] }, kept],
  [{ excludes: ["hands-on"] }, away("filter.title")],
  [{ matches: ["trailer"] }, away("filter.title")],
])(
  "a title filter, %j, reads a video's title as shown, in English and its own",
  (value, screened) => {
    const looked = row({
      title: "Огляд камери",
      englishTitle: "Camera hands-on",
      offer: { ...offer([picture], []), catalog: { title: "Camera review" } },
    });
    expect(screen(looked, walkOf({ add: { "filter.title": value } }))).toEqual(screened);
  },
);

describe("screening a nested list", () => {
  const list = (more: Partial<ScreenRow>) => row({ isList: true, ...more });

  it.each([
    [{ listKind: "playlist" }, "playlists"],
    [{ listKind: "mix" }, "playlists"],
    [{ listKind: "album" }, "releases"],
    [{ listKind: "tab", tab: "releases" }, "releases"],
    [{ listKind: "channel" }, "channels"],
    [{ listKind: "uploads" }, "videos"],
    [{ listKind: "tab", tab: "podcasts" }, "podcasts"],
  ] as const)("%j is judged as %s", (fields, tab) => {
    expect(screen(list(fields), walkOf({ add: { "filter.tab": [tab] } }))).toEqual(kept);
    const others = ["videos", "shorts", "streams", "podcasts", "playlists", "releases", "channels"];
    const rest = others.filter((t) => t !== tab);
    expect(screen(list(fields), walkOf({ add: { "filter.tab": rest } }))).toEqual(
      away("filter.tab"),
    );
  });

  // gallery-dl lists a post with several images as a list of its own.
  it("keeps a post, one item's parts, whatever tabs the filter takes", () => {
    const post = list({ listKind: "post", inList: "gallery" });
    expect(screen(post, walkOf({ add: { "filter.tab": ["videos"] } }))).toEqual(kept);
  });
});

it("sponsor segments with no type picked say that a type is needed, unless a question asks", () => {
  const none = { "sponsorBlock.mode": "cut", "sponsorBlock.categories": [] };
  for (const mode of ["cut", "mark"]) {
    const why = plan({ add: { ...none, "sponsorBlock.mode": mode } }).inactive;
    expect(why?.["sponsorBlock.mode"]?.why).toEqual({ code: "no_segment_types" });
    // The types stay to be picked.
    expect(why).not.toHaveProperty("sponsorBlock.categories");
  }
  const asked = plan({ profile: profile(none), add: { "*": "ask" } });
  expect(asked.inactive).not.toHaveProperty("sponsorBlock.mode");
  expect(asked.prompts?.map((x) => x.key)).toEqual(
    expect.arrayContaining(["sponsorBlock.mode", "sponsorBlock.categories"]),
  );
});

// The filters that read an item's offer, as its plan judges them.
describe("filters on parts", () => {
  // A video whose one sound is English, under a filter that keeps Ukrainian.
  const film = offer(
    [picture, en],
    [f("v", [picture.id], { height: 720 }), f("s", [en.id], { audioCodec: "aac" })],
  );
  const ukrainian = { "filter.language": ["uk"] };
  const ofList = (l: Draft): Layers => ({ ...layers(l), ofList: true });

  it("Languages judges what a list brings, and neither fails nor changes the sound of an item added by itself", () => {
    const uk: Part = { ...en, id: "sound:uk", language: "uk" };
    const dubbed = offer(
      [picture, { ...en, original: true }, uk],
      [
        f("v", [picture.id], { height: 720 }),
        f("s", [en.id], { audioCodec: "aac" }),
        f("d", [uk.id], { audioCodec: "aac" }),
      ],
    );
    const set = { profile: profile(ukrainian) };
    const parts = (o: Offer, l: Layers) => resolve(l, o, known()).parts;
    expect(parts(film, layers(set))).toEqual([picture.id, en.id]);
    expect(parts(dubbed, layers(set))).toEqual([picture.id, en.id]);
    expect(parts(film, ofList(set))).toBeUndefined();
    expect(parts(dubbed, ofList(set))).toEqual([picture.id, uk.id]);
  });

  // The picture and its sound together, both ends of the bounds included.
  it("a size judges what the download comes to, and one its site gives in part is never called too small, but unjudged where the rest could tell", () => {
    const judged = (sizes: readonly [number, number?], size: object) =>
      plan(
        { add: { kind: "video", "filter.size": size } },
        offer(
          [picture, en],
          [
            f("v", [picture.id], { height: 720, videoCodec: "h264", size: sizes[0] }),
            f("s", [en.id], {
              audioCodec: "aac",
              ...(sizes[1] === undefined ? {} : { size: sizes[1] }),
            }),
          ],
        ),
      );
    const sized = (sizes: readonly [number, number?], size: object) => {
      const { filteredOut, unsaid } = judged(sizes, size);
      return filteredOut === undefined ? (unsaid === undefined ? "in" : "unjudged") : "out";
    };
    expect(sized([90, 10], { min: 100, max: 100 })).toBe("in");
    expect(sized([90, 10], { max: 99 })).toBe("out");
    expect(sized([90, 10], { min: 101 })).toBe("out");
    expect(sized([90], { max: 89 })).toBe("out");
    expect(sized([90], { min: 90 })).toBe("in");
    expect(sized([90], { min: 101 })).toBe("unjudged");
    expect(sized([90], { max: 100 })).toBe("unjudged");
  });

  it.each([
    ["Everything", { add: { kind: "as_served", ...ukrainian } }, ["filter.language"]],
    ["Video", { add: { kind: "video", ...ukrainian } }, ["filter.language"]],
    [
      "Music, sound by itself",
      { add: { libraryType: "music", ...ukrainian } },
      ["filter.language"],
    ],
    [
      "Everything, with images alone to keep",
      { add: { kind: "as_served", "filter.media": ["image"], ...ukrainian } },
      ["filter.media", "filter.language"],
    ],
  ] as const)(
    "a language leaves a video in another out whole, never its picture without sound, naming each filter to take off: %s",
    (_what, layer, filters) => {
      const left = resolve(ofList(layer), film, known());
      expect(left.parts).toBeUndefined();
      expect(left.filteredOut).toEqual({ filters });
    },
  );

  it("an action on a file already here takes it whole, whatever its profile keeps out", () => {
    const action = known({ beside: { stem: "One" } });
    const cut = resolve(layers({ profile: profile(ukrainian) }), film, action);
    expect(cut.parts).toEqual([picture.id, en.id]);
  });
});

// An entry's task reads a choice from its list's layer only where no layer
// above decides it; a `none` there decides it off.
it("an inner list's none turns a walk's filter off over an outer list's layer, so an entry's task no longer reads it from there", () => {
  const layers = forEntry(
    {
      types: {},
      list: [
        { task: "outer", values: { "filter.views": { min: 10 }, "filter.duration": { min: 60 } } },
      ],
      task: { "filter.views": "none" },
    },
    "inner",
  );
  const onOuter = readsFrom(layers, { layer: "list", inner: new Set(["inner"]) }, true);
  expect(onOuter("filter.views")).toBe(false);
  expect(onOuter("filter.duration")).toBe(true);
});

// Bug: a channel's tab picked Channels by its kind, whose level filled only a
// channel's root, so its entries took no list fields (`{place}`).
// The picks by kind are ARCHITECTURE.md's (Library types): a channel, its
// tabs and uploads are Channels, an album Music, a feed Podcasts, a show
// Shows, any other list General; no type's level takes a post.
it.each([
  ["channel", "channels"],
  ["tab", "channels"],
  ["uploads", "channels"],
  ["album", "music"],
  ["feed", "podcasts"],
  ["show", "shows"],
  ["playlist", "general"],
  ["mix", "general"],
  ["liked", "general"],
  ["watch_later", "general"],
  ["gallery", "general"],
] as const)(
  "a list of kind %s picks %s by its kind, whose levels file its entries under it",
  (kind, type) => {
    expect(listType({ kind }, {})).toBe(type);
    const levels = levelsOf(type);
    expect(levels.slice(0, -1).some((l) => l.fills?.includes(kind) === true)).toBe(true);
  },
);

// An entry's name reads its nearest list's fields even where no level of
// its library type files it under that list, which then leaves it where it
// would go alone (ARCHITECTURE.md, Library types).
describe("an entry's name on a list that fills no level", () => {
  const on = (
    libraryType: string,
    list: Partial<OriginList> | "added alone",
    catalog: Offer["catalog"],
    names?: string,
  ) => {
    const plan = resolve(
      layers({
        add: { libraryType, ...(names === undefined ? {} : { "names.item": names }) },
      }),
      offer([picture, en], [f("18", ["picture", "sound:en"], { container: "mp4" })], catalog),
      known({
        item: { site: "fixture", id: "v1" },
        origin:
          list === "added alone"
            ? []
            : [
                {
                  list: { site: "fixture", id: "PL" },
                  kind: "playlist",
                  newestFirst: false,
                  title: "Mixtape",
                  numbers: {},
                  ...list,
                },
              ],
      }),
    );
    return {
      playlist: plan.playlist,
      name: plan.name?.map((g) => g.text).join(""),
      unknown: plan.name?.some((g) => "state" in g && g.state === "unknown"),
      under: plan.under,
    };
  };

  // A playlist's tracks with no track number take its places under Music,
  // as old Arroxy's `%(playlist_index)` numbered them, so a playlist saved
  // as music keeps its order.
  it("under Music, a playlist's track with no track number is named by its place, one with a track number by that", () => {
    const track = on(
      "music",
      { numbers: { place: 1 } },
      { title: "One", artist: "Ana", album: "Hits" },
    );
    expect(track).toMatchObject({ name: "Ana/Hits/01 One", under: undefined });
    expect(
      on(
        "music",
        { numbers: { place: 1 } },
        { title: "One", artist: "Ana", album: "Hits", track: 7 },
      ).name,
    ).toBe("Ana/Hits/07 One");
  });

  // A post's videos land with its uploader's other posts (ARCHITECTURE.md,
  // Engines): General's level of `{list}` alone gains no folder of the post.
  it("under General, a post's video gains no folder of the post, its name its own", () => {
    expect(
      on("general", { kind: "post", title: "A post" }, { title: "One", uploader: "Ana" }),
    ).toMatchObject({ name: "One [v1]", under: undefined });
  });

  // A search's words are no collection a person builds, and a result's place
  // is a rank, no track number.
  it.each(["general", "music"])(
    "under %s, a search's result lands as if added alone: no folder or playlist of the words, its rank not in its name",
    (type) => {
      const song = { title: "One", artist: "Ana", album: "Hits" };
      const search = { kind: "search", title: "ana one", numbers: { place: 1 } };
      const alone = on(type, "added alone", song);
      expect(alone.name).toContain("One");
      expect(on(type, search, song)).toEqual(alone);
    },
  );
  it.each([
    ["youtube", "general"],
    ["x", "pictures"],
  ])(
    "with searching off, a search link pasted from %s lands under %s in a folder of the list, and typed words' results as if added alone",
    (site, type) => {
      const off = partsOff(["search"]);
      const under = (typed: boolean) => {
        const kind = landingKind("search", { site, typed, off })!;
        const plan = on(type, { kind, title: "ana one" }, { title: "One", uploader: "Ana" });
        return plan.under?.name.map((g) => g.text).join("");
      };
      expect([under(false), under(true)]).toEqual(["ana one", undefined]);
    },
  );

  // A creator's uploads elsewhere than YouTube, such as a Twitch channel's
  // videos: a newest-first playlist, which Channels files under the item's
  // own uploader.
  it("under Channels, a newest-first playlist's entry is named by its date number in its uploader's folder, unknown until its day is counted", () => {
    const named = "{place:03} - {title} [{id}]";
    const catalog = { title: "One", uploader: "Ana" };
    const day = (count?: number) => ({
      newestFirst: true,
      numbers: { date: { day: "2026-01-02", ...(count === undefined ? {} : { count }) } },
    });
    expect(on("channels", day(2), catalog, named)).toEqual({
      name: "Ana/20260102.2 - One [v1]",
      unknown: false,
      under: undefined,
    });
    expect(on("channels", day(), catalog, named)).toMatchObject({ unknown: true });
  });

  // The Internet Archive gives an uploader's email address for a name.
  it("no file or folder is named by an email address a site gives for a name: an uploader's, an artist's or a list's own", () => {
    const by = "ana@example.com";
    const song = { title: "One", artist: by, uploader: by, album: "Hits" };
    const names = [
      on("general", { kind: "post" }, song, "{uploader} - {artist} - {title}"),
      on("music", {}, song),
      on("channels", { kind: "channel", title: by, catalog: { uploader: by } }, { title: "One" }),
    ];
    for (const n of names) {
      expect(n.name).toContain("One");
      expect(JSON.stringify(n)).not.toContain(by);
    }
  });
});

describe("the caption track a transcript reads", () => {
  const sub = (id: string, rest: Partial<Part> = {}): Part => ({
    id,
    kind: "subtitle",
    automatic: false,
    ...rest,
  });
  const served = (part: Part, exts: ReadonlyArray<string>) =>
    exts.map((e) => f(`${part.id}:${e}`, [part.id], { container: e }));
  const picked = (parts: ReadonlyArray<Part>, exts = ["vtt", "srv3", "json3"]) => {
    const p = transcriptTrack(
      offer(
        parts,
        parts.flatMap((x) => served(x, exts)),
      ),
    );
    return p._tag === "none"
      ? p
      : { part: p.part.id, format: p.format.container, spoken: p.inSpokenLanguage };
  };

  it("takes the uploader's track in the spoken language over the site's automatic one, in the format with word times", () => {
    expect(
      picked([
        sub("subtitle:en", { language: "en", inSpokenLanguage: true }),
        sub("subtitle:en-x-auto", { language: "en", automatic: true, inSpokenLanguage: true }),
        sub("subtitle:fr-x-auto", { language: "fr", automatic: true, translated: true }),
      ]),
    ).toEqual({ part: "subtitle:en", format: "json3", spoken: true });
  });

  it("takes the spoken language's automatic track over another language's uploaded one, never a translation", () => {
    expect(
      picked([
        sub("subtitle:en", { language: "en" }),
        sub("subtitle:ja-x-auto", { language: "ja", automatic: true, inSpokenLanguage: true }),
        sub("subtitle:en-x-auto", { language: "en", automatic: true, translated: true }),
      ]),
    ).toEqual({ part: "subtitle:ja-x-auto", format: "json3", spoken: true });
  });

  it("takes an item's one uploaded track when none is marked, as not confirmed spoken, and none of several", () => {
    expect(picked([sub("subtitle:x")], ["vtt"])).toEqual({
      part: "subtitle:x",
      format: "vtt",
      spoken: false,
    });
    expect(
      picked([sub("subtitle:en", { language: "en" }), sub("subtitle:de", { language: "de" })]),
    ).toEqual({ _tag: "none", reason: "no_spoken_captions" });
  });

  it("has none with no text caption track, or only translations", () => {
    expect(picked([])).toEqual({ _tag: "none", reason: "no_captions" });
    expect(picked([sub("subtitle:en", { inSpokenLanguage: true })], ["sup"])).toEqual({
      _tag: "none",
      reason: "no_captions",
    });
    expect(picked([sub("subtitle:en", { translated: true })])).toEqual({
      _tag: "none",
      reason: "no_captions",
    });
  });
});

describe("a transcript, from the caption track in the spoken language", () => {
  const track = (rest: Partial<Part> = {}): Part => ({
    id: "subtitle:en",
    kind: "subtitle",
    language: "en",
    automatic: false,
    inSpokenLanguage: true,
    ...rest,
  });
  const vtt = f("en.vtt", ["subtitle:en"], { container: "vtt" });
  const withCaptions = (part: Part = track()) =>
    offer([picture, en, part], [f("v", ["picture"], { height: 720 }), aac, vtt]);
  const captionsOnly = offer([track()], [vtt]);

  it("makes a transcript alone from the track, with no media: the track is the one fetch and the transcript the required output", () => {
    const p = plan({ add: { kind: "transcript" } }, withCaptions());
    expect(p.made).toBe("transcript");
    expect(p.outputs).toEqual([
      {
        output: "transcript",
        required: true,
        part: "subtitle:en",
        language: "en",
        from: ["subtitles"],
      },
    ]);
    expect(p.steps).toEqual([
      {
        step: "subtitles",
        main: true,
        wantedBy: [],
        picks: [{ format: "en.vtt", parts: ["subtitle:en"] }],
      },
    ]);
    // Nothing of the media's acts on it; a section does.
    expect(p.choices["quality.height"]).toBeUndefined();
    expect(p.inactive?.["quality.height"]?.why).toEqual({
      code: "not_for_kind",
      params: { kind: "transcript" },
    });
    expect(p.choices["extras.thumbnail"]).toBeUndefined();
    expect(
      plan({ add: { kind: "transcript", "section.range": { from: 60_000 } } }, withCaptions())
        .section,
    ).toMatchObject({ from: 60_000 });
  });

  it("offers a transcript as a kind an item has only when it lists a caption track to read", () => {
    const wrong = plan({ add: { kind: "transcript" } }, offer([picture, en], [aac]));
    expect(wrong.wrongKind).toEqual({ kind: "transcript", has: ["video", "audio", "picture"] });
    expect(plan({ add: { kind: "video" } }, captionsOnly).wrongKind?.has).toEqual([
      "subtitles",
      "transcript",
    ]);
  });

  it("plans a transcript beside the media for the extra, on the track its subtitles step fetches", () => {
    const p = plan({ add: { "extras.transcript": true } }, withCaptions());
    expect(p.outputs).toContainEqual({
      output: "transcript",
      required: false,
      part: "subtitle:en",
      language: "en",
      from: ["subtitles"],
    });
    expect(p.steps).toContainEqual({
      step: "subtitles",
      main: false,
      wantedBy: ["extras.transcript"],
      picks: [{ format: "en.vtt", parts: ["subtitle:en"] }],
    });
  });

  it("fetches a track the subtitle files take once", () => {
    const p = plan(
      {
        add: { "extras.subtitles": true, "subtitles.languages": ["en"], "extras.transcript": true },
      },
      withCaptions(),
    );
    const step = p.steps?.find((x) => x.step === "subtitles") as {
      picks: ReadonlyArray<unknown>;
      wantedBy: ReadonlyArray<string>;
    };
    expect(step.picks).toEqual([{ format: "en.vtt", parts: ["subtitle:en"] }]);
    expect(step.wantedBy).toEqual(["extras.subtitles", "extras.transcript"]);
  });

  it("says why an item has no transcript on the extra that asked for one, and keeps it for its result", () => {
    const none = plan({ add: { "extras.transcript": true } }, offer([picture, en], [aac]));
    expect(none.transcriptChecked).toBe("no_captions");
    expect(none.inactive?.["extras.transcript"]?.why).toEqual({ code: "no_captions" });
    expect(none.outputs?.map((o) => o.output)).toEqual(["media"]);
    // Tracks nothing says are the spoken language's, among several.
    expect(plan({ add: { "extras.transcript": true } }, unmarked).transcriptChecked).toBe(
      "no_spoken_captions",
    );
    // Asking for nothing asks the site for nothing, and records nothing.
    const quiet = plan({}, offer([picture, en], [aac]));
    expect(quiet.transcriptChecked).toBeUndefined();
  });

  const unmarked = offer(
    [
      picture,
      { id: "sound", kind: "sound" },
      { id: "subtitle:en", kind: "subtitle", language: "en", automatic: false },
      { id: "subtitle:de", kind: "subtitle", language: "de", automatic: false },
    ],
    [
      f("v", ["picture"]),
      f("a", ["sound"], { audioCodec: "aac" }),
      vtt,
      f("de.vtt", ["subtitle:de"], { container: "vtt" }),
    ],
  );
  const inTranscripts = { "extras.subtitleText": true };
  const both = { ...inTranscripts, "subtitles.languages": ["en", "de"] };
  const made = (p: Plan) => p.outputs?.map((o) => o.output);

  it("keeps the text of every subtitle track a download takes, wherever the subtitles go, asking the site for each once", () => {
    for (const [add, outputs] of [
      [{ ...both, "extras.subtitles": true }, ["media", "subtitles", "subtitles", "transcript"]],
      [both, ["media", "transcript"]],
      [{ ...both, "embed.subtitles": true }, ["media", "transcript"]],
    ] as const) {
      const p = plan({ add }, unmarked);
      expect(made(p)).toEqual(outputs);
      expect(p.texts?.map((t) => t.language)).toEqual(["en", "de"]);
      expect(p.steps?.filter((x) => x.step === "subtitles")).toMatchObject([
        { picks: [{ parts: ["subtitle:en"] }, { parts: ["subtitle:de"] }] },
      ]);
    }
  });

  it("subtitles only in Transcripts make no file, so no format acts, and say nothing where the item has none but name each language asked for that it lacks", () => {
    const p = plan({ add: inTranscripts }, withCaptions());
    expect(made(p)).toEqual(["media", "transcript"]);
    expect(p.inactive?.["subtitles.format"]?.why).toEqual({
      code: "needs_choice",
      params: { choice: "extras.subtitles" },
    });
    const none = plan({ add: inTranscripts }, offer([picture, en], [aac]));
    expect(made(none)).toEqual(["media"]);
    expect(none.notices).toEqual([]);
    for (const languages of [["fr"], ["en", "fr"]])
      expect(
        plan({ add: { ...inTranscripts, "subtitles.languages": languages } }, withCaptions())
          .notices,
      ).toEqual([{ code: "subtitles_missing", params: { languages: ["fr"] } }]);
    // The kind Subtitles only is its files, whatever the switches.
    const files = plan({ add: { kind: "subtitles", ...inTranscripts } }, withCaptions());
    expect(files.made).toBe("subtitles");
    expect(files.subtitles?.files).toBe(true);
    expect(files.inactive?.["subtitles.format"]).toBeUndefined();
  });

  it("sound taken alone keeps its subtitles' text and gets no file of them, but a song asks for none: its words are its lyrics", () => {
    const sound = { kind: "audio", "extras.subtitles": true };
    const p = plan({ add: sound }, withCaptions());
    expect(made(p)).toEqual(["media", "transcript"]);
    expect(p.texts).toMatchObject([{ language: "en", inSpokenLanguage: true }]);
    expect(p.inactive?.["subtitles.place"]?.why).toEqual({
      code: "not_for_kind",
      params: { kind: "audio" },
    });
    const song = plan({ add: { ...sound, libraryType: "music" } }, withCaptions());
    expect(made(song)).toEqual(["media"]);
    expect(song.steps?.some((x) => x.step === "subtitles")).toBe(false);
  });

  it("with Subtitles off, or transcripts off in this Arroxy, no text is kept, and subtitles only in Transcripts come to nothing", () => {
    const off = (add: NonNullable<Draft["add"]>) =>
      resolve(layers({ add }), withCaptions(), known({ off: partsOff(["transcripts"]) }));
    for (const p of [plan({}, withCaptions()), off(inTranscripts)]) {
      expect(made(p)).toEqual(["media"]);
      expect(p.steps?.some((x) => x.step === "subtitles")).toBe(false);
    }
    expect(made(off({ ...inTranscripts, "extras.subtitles": true }))).toEqual([
      "media",
      "subtitles",
    ]);
  });
});
