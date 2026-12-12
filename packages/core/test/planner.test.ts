import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { videoCodec } from "@arroxy/engine/media";
import type { Format, Offer, Part } from "@arroxy/engine/values";
import anonymousListing from "./captured/youtube-anonymous-formats.json" with { type: "json" };
import {
  budgetOf,
  canon,
  changes,
  endsEarly,
  forEntry,
  type Homes,
  isBuilt,
  listFileChoice,
  listPrompts,
  judge,
  type Known,
  type Layers,
  libraryTypes,
  type OriginList,
  listType,
  pickType,
  readerOf,
  readsFrom,
  renderName,
  resolve,
  sampleOffer,
  screen,
  type ScreenRow,
  reversed,
  siteFilters,
  type StepName,
  stopsWalk,
  takesList,
  strip,
  convertCodecOf,
  type ActsWhen,
} from "../src/planner.ts";
import { choiceOptions, profileHolds } from "@arroxy/contract/choices";
import { nameLevels } from "@arroxy/contract/values";
import { fit } from "../src/names.ts";
import { folderAt, shippedFor } from "../src/shipped.ts";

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
const known = (more: More = {}): Known => ({ homes, home: home(), ...more });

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
const choice = (l: Draft, key: string, o?: Offer, k: More = {}) =>
  resolve(layers(l), o, known(k)).choices[key];

describe("layers", () => {
  it("takes the task's layer over the add's, and the add's over the shipped value", () => {
    const kindOf = (l: Draft) => resolve(layers(l), undefined, known()).kind;
    expect(kindOf({ add: { kind: "audio" }, task: { kind: "video" } })).toEqual({
      value: "video",
      layer: "task",
      source: "set",
    });
    expect(kindOf({ add: { kind: "audio" } })).toEqual({
      value: "audio",
      layer: "add",
      source: "set",
    });
    expect(kindOf({})).toEqual({ value: "as_served", layer: "shipped", source: "automatic" });
  });

  it("doesn't count ask or inherit as set", () => {
    expect(choice({ add: { kind: "audio" }, task: { kind: "ask" } }, "kind")?.value).toBe("audio");
    expect(choice({ add: { kind: "ask" } }, "kind")?.layer).toBe("shipped");
    expect(choice({ add: { kind: "inherit" } }, "kind")?.layer).toBe("shipped");
  });

  // Bug: the planner read `os.homedir()`; the home folders come through `known`.
  it("ships the Downloads folder the caller names", () => {
    expect(resolve(layers(), undefined, known()).folder.value).toBe(home("Downloads"));
  });

  // A profile names a place, which each computer has where it has it.
  it.each([
    ["videos", home("Videos")],
    ["videos/Channels/Talks", home("Videos", "Channels", "Talks")],
    ["desktop", home("Desktop")],
    ["/srv/media", "/srv/media"],
  ])("downloads a folder choice of %s into %s", (folder, into) => {
    const l = layers({ profile: { values: { folder }, builtIn: new Set() } });
    expect(resolve(l, undefined, known()).folder.value).toBe(into);
  });

  // Homes as `homesOf` makes them on each OS, planned on any runner.
  it.each([
    ["Windows", "C:\\Users\\ann\\Videos", "C:\\Users\\ann\\Videos\\Channels\\Talks"],
    ["a Windows share", "\\\\nas\\ann\\Videos", "\\\\nas\\ann\\Videos\\Channels\\Talks"],
    ["Windows, with no drive", "\\home\\u\\Videos", "\\home\\u\\Videos\\Channels\\Talks"],
    ["Windows, written with /", "C:/Users/ann/Videos", "C:/Users/ann/Videos/Channels/Talks"],
    ["macOS", "/Users/ann/Movies", "/Users/ann/Movies/Channels/Talks"],
  ])("downloads a place's folders under a home on %s in that home's form", (_, videos, into) => {
    const at = { ...known(), homes: { ...homes, videos } };
    const l = layers({
      profile: { values: { folder: "videos/Channels/Talks" }, builtIn: new Set() },
    });
    expect(resolve(l, undefined, at).folder.value).toBe(into);
    const alone = layers({ profile: { values: { folder: "videos" }, builtIn: new Set() } });
    expect(resolve(alone, undefined, at).folder.value).toBe(videos);
  });

  // A root with no drive, which the contract takes on every OS: where
  // Windows would put it, never on a drive nobody chose.
  it.each([
    ["/tmp/a", "C:\\Users\\ann", "C:/tmp/a"],
    ["\\tmp\\a", "C:\\Users\\ann", "C:\\tmp\\a"],
    ["\\\\nas\\ann\\a", "C:\\Users\\ann", "\\\\nas\\ann\\a"],
    ["D:\\a", "C:\\Users\\ann", "D:\\a"],
    ["/tmp/a", "/Users/ann", "/tmp/a"],
  ])("downloads %s on a computer whose home is %s into %s", (folder, userHome, into) => {
    const l = layers({ profile: { values: { folder }, builtIn: new Set() } });
    expect(resolve(l, undefined, { ...known(), home: userHome }).folder.value).toBe(into);
  });

  // The user's home in its own form, planned on any runner.
  it.each([
    ["Windows", "C:\\Users\\ann", "C:\\Users\\ann\\a\\b"],
    ["macOS", "/Users/ann", "/Users/ann/a/b"],
  ])("downloads ~/a/b and ~\\a\\b under a home on %s in that home's form", (_, userHome, into) => {
    const at = { ...known(), home: userHome };
    for (const folder of ["~/a/b", "~\\a\\b", "~/a//b/"]) {
      const l = layers({ profile: { values: { folder }, builtIn: new Set() } });
      expect(resolve(l, undefined, at).folder.value).toBe(into);
    }
    const alone = layers({ profile: { values: { folder: "~" }, builtIn: new Set() } });
    expect(resolve(alone, undefined, at).folder.value).toBe(userHome);
  });
});

describe("the merge", () => {
  const tv = {
    values: {
      "quality.height": 1080,
      "quality.codec": "h264",
      "convert.missing": true,
      "container.video": "mp4",
    },
    builtIn: new Set(["quality.height", "quality.codec", "convert.missing", "container.video"]),
  };

  it("lets a picked built-in beat the user's defaults, shown as the built-in's", () => {
    const l = { profile: tv, defaults: { "quality.height": 1440, folder: "/media" } };
    expect(choice(l, "quality.height")).toEqual({
      value: 1080,
      layer: "profile",
      source: "built_in",
      reason: { code: "built_in" },
      step: "fetch",
      beneath: { value: 1440, layer: "defaults", source: "set" },
    });
    expect(choice(l, "folder")).toMatchObject({
      value: "/media",
      layer: "defaults",
      source: "set",
    });
  });

  it("leaves the profile's other fields to it when a default sets one", () => {
    const l = { profile: tv, defaults: { "quality.frameRate": 30 } };
    expect(choice(l, "quality.frameRate")?.layer).toBe("defaults");
    expect(choice(l, "quality.codec")).toMatchObject({ value: "h264", source: "built_in" });
    expect(choice(l, "container.video")?.layer).toBe("profile");
  });

  it("reports the user's change to a built-in as set", () => {
    const changed = {
      values: { ...tv.values, "quality.height": 720 },
      builtIn: new Set(["quality.codec"]),
    };
    expect(choice({ profile: changed }, "quality.height")).toMatchObject({
      value: 720,
      source: "set",
      reason: { code: "layer", params: { layer: "profile" } },
    });
  });

  // What `begin` started with stays on top; a type the pick gave stays
  // Automatic, one a layer set stays set.
  it("reports a started library type by where it came from", () => {
    const o = offer([{ id: "sound", kind: "sound" }], [{ id: "a", carries: ["sound"] }], {
      title: "A track",
      artist: "Someone",
    });
    const picked = resolve(layers({ started: { libraryType: "music" } }), o, known());
    expect(picked.choices["libraryType"]).toMatchObject({
      value: "music",
      layer: "started",
      source: "automatic",
      reason: { code: "planner_pick" },
    });
    expect(picked.choices["libraryType"]?.beneath).toBeUndefined();
    const set = resolve(
      layers({ started: { libraryType: "music" }, add: { libraryType: "music" } }),
      o,
      known(),
    );
    expect(set.choices["libraryType"]).toMatchObject({ layer: "started", source: "set" });
  });

  // Unsetting a user's change to a built-in gives the built-in's own value
  // back, so that is what `beneath` names ("Back to Smart TV 1080p's").
  it("names the built-in's own value beneath the user's change to it", () => {
    const changed = {
      values: { ...tv.values, "quality.height": 720 },
      builtIn: new Set(["quality.codec", "container.video"]),
      builtInValues: { "quality.height": 1080 },
    };
    expect(
      choice({ profile: changed, defaults: { "quality.height": 1440 } }, "quality.height"),
    ).toMatchObject({
      value: 720,
      source: "set",
      beneath: { value: 1080, layer: "profile", source: "built_in" },
    });
  });

  it("lets a built-in's value give way with inherit", () => {
    const given = { ...tv, values: { ...tv.values, "quality.height": "inherit" } };
    expect(
      choice({ profile: given, defaults: { "quality.height": 1440 } }, "quality.height"),
    ).toMatchObject({ value: 1440, layer: "defaults", source: "set" });
    expect(choice({ profile: given }, "quality.height")).toMatchObject({
      value: 1080,
      layer: "shipped",
      source: "automatic",
    });
  });

  it("keeps started values on top, with the source they came from", () => {
    const l = { started: { "quality.height": 1080 }, add: { "quality.height": 720 } };
    expect(choice(l, "quality.height")).toEqual({
      value: 1080,
      layer: "started",
      source: "automatic",
      reason: { code: "layer", params: { layer: "started" } },
      step: "fetch",
      // What clearing the add's value, which the started one hides, gives.
      beneath: { value: 1080, layer: "shipped", source: "automatic" },
    });
    expect(choice({ started: { kind: "audio" }, add: { kind: "audio" } }, "kind")?.source).toBe(
      "set",
    );
    expect(choice({ started: { kind: "audio" } }, "kind")?.source).toBe("set");
  });

  it("takes the type's defaults for the resolved type only, under the profile", () => {
    const types = { music: { folder: "/music", "quality.height": 480 } };
    expect(choice({ types }, "folder", undefined, { siteType: "music" })).toMatchObject({
      value: "/music",
      layer: "type_defaults",
      beneath: { value: "music", layer: "shipped", source: "automatic" },
    });
    expect(choice({ types }, "folder", undefined, { siteType: "general" })?.value).toBe(
      "downloads",
    );
    expect(
      choice({ types, add: { folder: "/x" } }, "folder", undefined, { siteType: "music" })?.value,
    ).toBe("/x");
  });

  it("resolves the library type first, from every layer but the types' defaults", () => {
    const types = { general: { libraryType: "music" } };
    expect(choice({ types }, "libraryType", undefined, { siteType: "general" })?.value).toBe(
      "general",
    );
    expect(
      choice({ defaults: { libraryType: "shows" } }, "libraryType", undefined, {
        siteType: "music",
      }),
    ).toEqual({
      value: "shows",
      layer: "defaults",
      source: "set",
      reason: { code: "layer", params: { layer: "defaults" } },
      step: "begin",
      beneath: { value: "music", layer: "shipped", source: "automatic" },
    });
    // The set type's shipped values apply.
    expect(choice({ defaults: { libraryType: "music" } }, "kind")?.value).toBe("audio");
  });
});

describe("pending", () => {
  it("waits on the lookup while nothing gives the library type", () => {
    const p = resolve(
      layers({
        defaults: { folder: "/d" },
        profile: { values: { "quality.height": 720 }, builtIn: new Set() },
      }),
      undefined,
      known(),
    );
    expect(p.libraryType).toEqual({
      value: "general",
      layer: "shipped",
      source: "automatic",
      pending: true,
    });
    expect(p.choices["kind"]?.pending).toBe(true);
    expect(p.choices["folder"]?.pending).toBe(true);
    expect(p.choices["quality.height"]?.pending).toBeUndefined();
  });

  it("doesn't wait when the site rules or a layer give the type", () => {
    expect(choice({}, "kind", undefined, { siteType: "music" })).toMatchObject({
      value: "audio",
      reason: { code: "library_type", params: { libraryType: "music" } },
    });
    expect(choice({}, "kind", undefined, { siteType: "music" })?.pending).toBeUndefined();
    expect(choice({ add: { libraryType: "films" } }, "folder")?.pending).toBeUndefined();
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

  it("has no pick before an offer unless the site rules give one", () => {
    expect(pickType(undefined, {})).toBeUndefined();
    expect(pickType(undefined, { siteType: "music" })).toBe("music");
  });

  it("keeps a stored pick, and reports the pick even when a layer sets the type", () => {
    const song = offer([en], [aac], { artist: "A" });
    expect(resolve(layers(), song, known({ picked: "general" })).libraryType.value).toBe("general");
    const p = resolve(layers({ add: { libraryType: "shows" } }), song, known());
    expect(p.libraryType.value).toBe("shows");
    expect(p.picked).toBe("music");
  });

  it("downloads a music host's video as audio unless a layer sets the kind", () => {
    expect(plan({}, dash).made).toBe("video");
    expect(resolve(layers(), dash, known({ siteType: "music" })).made).toBe("audio");
    expect(
      resolve(layers({ add: { kind: "video" } }), dash, known({ siteType: "music" })).made,
    ).toBe("video");
  });
});

describe("shipped values per type", () => {
  it.each([
    ["general", "as_served", "{title} [{id}]", home("Downloads"), true],
    ["channels", "video", "{uploader}/{date} {title} [{id}]", home("Videos", "Channels"), false],
    ["music", "audio", "{artist}/{album}/{track:02} {title}", home("Music"), true],
    ["podcasts", "audio", "{show}/{date} {title}", home("Music", "Podcasts"), false],
    [
      "shows",
      "video",
      "{show}/Season {season|year}/{show} - {episode|date} - {title}",
      home("Videos", "Shows"),
      false,
    ],
    ["films", "video", "{title} ({year})/{title} ({year})", home("Videos", "Films"), false],
    ["courses", "as_served", "{show|uploader}/{track:02} {title}", home("Videos", "Courses"), true],
    ["manga", "images", "{show|title}/{title}", home("Documents", "Manga"), false],
    ["books", "as_served", "{show|title}/{title}", home("Documents", "Books"), false],
    ["pictures", "images", "{uploader}/{title} [{id}]", home("Pictures"), false],
  ] as const)("%s", (type, kind, names, folder, playlist) => {
    const s = shippedFor(type);
    expect([s["kind"], folderAt(s["folder"] as string, known())]).toEqual([kind, folder]);
    // A list's .m3u, shipped on for General, Music and Courses.
    expect(s["extras.playlist"] === true).toBe(playlist);
    // Its levels' names, outermost first, give an item added alone the
    // path its type's one whole-path template gives it.
    const sample = sampleOffer(type);
    const fields = { ...sample.catalog, id: "abc", site: "fake" } as never;
    const item = { site: "fake", id: "abc" };
    const alone = resolve(layers(), sample, known({ siteType: type, item }));
    const to = { folder: "/out", platform: "linux" } as const;
    expect(fit(alone.name, to)).toEqual(fit(renderName(names, fields), to));
    expect(alone.under).toBeUndefined();
    // Everything else is General's.
    expect(s["embed.chapters"]).toBe(true);
    expect(s["duplicates"]).toBe("skip_present");
    expect(s["quality.height"]).toBe(1080); // Automatic's cap
    const p = resolve(layers(), undefined, known({ siteType: type }));
    expect([p.kind.value, p.folder.value]).toEqual([kind, folder]);
  });

  // Bug: a plan for a profile or your defaults reads a sample offer, which
  // held no subtitle tracks, so `embed.subtitles` was dropped as acting on
  // nothing and its editor row read Automatic where Arroxy ships Off.
  it.each(["general", "channels", "shows", "films", "courses"] as const)(
    "reads embed.subtitles on %s's sample, as shipped and as set",
    (type) => {
      const shipped = resolve(layers(), sampleOffer(type), known({ siteType: type }));
      expect(shipped.choices["embed.subtitles"]).toMatchObject({ value: false });
      const set = resolve(
        layers({ add: { "embed.subtitles": true } }),
        sampleOffer(type),
        known({ siteType: type }),
      );
      expect(set.choices["embed.subtitles"]).toMatchObject({ value: true, layer: "add" });
    },
  );

  // A plan for a profile or your defaults reads a sample offer, which has
  // chapters, so Split into chapters reads Off there, as Arroxy ships it.
  it.each(["general", "channels", "music", "podcasts", "shows", "films", "courses"] as const)(
    "reads split.chapters Off on %s's sample, as shipped",
    (type) => {
      const shipped = resolve(layers(), sampleOffer(type), known({ siteType: type }));
      expect(shipped.choices["split.chapters"]).toMatchObject({ value: false });
      expect(shipped.split).toBeUndefined();
    },
  );

  // A plan for a profile or your defaults reads a sample offer, so the
  // extras and a subtitles kind plan there as over a looked-up video.
  it.each(["general", "channels", "shows", "films", "courses"] as const)(
    "plans the subtitles and thumbnail extras, and a subtitles kind, over %s's sample",
    (type) => {
      const on = resolve(
        layers({ add: { "extras.subtitles": true, "extras.thumbnail": true } }),
        sampleOffer(type),
        known({ siteType: type, language: "en" }),
      );
      expect(on.steps?.map((s) => s.step)).toEqual(
        expect.arrayContaining(["subtitles", "thumbnail"]),
      );
      const subtitles = resolve(
        layers({ add: { kind: "subtitles" } }),
        sampleOffer(type),
        known({ siteType: type, language: "en" }),
      );
      expect(subtitles.wrongKind).toBeUndefined();
      expect(subtitles.steps?.find((s) => s.main)).toMatchObject({ step: "subtitles" });
    },
  );

  it("covers every library type, each with a sample offer of its kind", () => {
    for (const t of libraryTypes) {
      const p = resolve(layers(), sampleOffer(t), known({ siteType: t }));
      expect(p.wrongKind, t).toBeUndefined();
      expect(p.notices, t).toEqual([]);
    }
  });

  it("reads each folder level the contract lists in some library type, its shipped name a value, and in no other type, even set", () => {
    const everyLevel = Object.fromEntries(nameLevels.map((l) => [`names.${l}`, "{title}"]));
    const readBy = (l: Layers) =>
      Object.fromEntries(
        nameLevels.map((n) => [
          n,
          libraryTypes.filter(
            (t) =>
              resolve(l, undefined, known({ siteType: t })).choices[`names.${n}`] !== undefined,
          ),
        ]),
      );
    const expected = {
      list: ["general"],
      channel: ["channels"],
      album: ["music"],
      show: ["podcasts", "shows"],
      season: ["shows"],
      course: ["courses"],
      series: ["manga", "books"],
      uploader: ["pictures"],
      item: [...libraryTypes],
    };
    expect(readBy(layers())).toEqual(expected);
    expect(readBy(layers({ defaults: everyLevel }))).toEqual(expected);
  });

  it("resolves a key the contract doesn't list, a folder level's included, to nothing, whatever a stored layer holds", () => {
    expect(choice({ add: { "names.chapter": "{title}" } }, "names.chapter")).toBeUndefined();
  });

  it("resolves a choice whose feature isn't built with no value", () => {
    expect(choice({}, "extras.transcript")).toEqual({
      layer: "shipped",
      source: "automatic",
      reason: { code: "not_built" },
      step: "own",
    });
    expect(choice({ defaults: { "extras.transcript": true } }, "extras.transcript")).toMatchObject({
      layer: "defaults",
      source: "set",
      reason: { code: "not_built" },
    });
    expect(choice({ defaults: { "names.item": "{title}" } }, "names.item")).toMatchObject({
      value: "{title}",
      layer: "defaults",
      source: "set",
    });
  });

  // Bug: a value whose feature isn't built was accepted and not acted on;
  // `kind: transcript` downloaded the sound.
  it("answers not built per value, and takes no such value from a layer", () => {
    for (const [k, v] of [
      ["kind", "transcript"],
      ["container.documents", "pdf"],
      ["container.documents", "epub"],
    ] as const)
      expect(isBuilt(k, v), `${k}: ${v}`).toBe(false);
    expect(isBuilt("extras.transcript")).toBe(false);
    expect(isBuilt("kind", "audio")).toBe(true);
    const p = plan({ add: { kind: "transcript" } });
    expect(p.kind).toMatchObject({ value: "as_served", layer: "shipped" });
    expect(p.made).toBe("video");
  });

  it("leaves out what nothing acts on for this item", () => {
    const song = offer([en], [aac]);
    const p = plan({ add: { "quality.height": 720 } }, song);
    expect(p.choices["quality.height"]).toBeUndefined();
    expect(p.choices["container.video"]).toBeUndefined();
    expect(p.choices["container.audio"]?.value).toBe("auto");
    expect(p.choices["quality.formats"]).toBeUndefined();
    expect(plan({}).choices["container.audio"]).toBeUndefined();
    // A post's images and documents as served: each container choice acts
    // on the parts it packs, and only on those.
    const post = offer(
      [
        { id: "image:1", kind: "image" },
        { id: "document:1", kind: "document" },
      ],
      [f("1", ["image:1"], { container: "jpg" }), f("2", ["document:1"], { container: "zip" })],
    );
    expect(Object.keys(plan({}, post).choices)).toEqual(
      expect.arrayContaining(["container.images", "container.documents"]),
    );
    expect(plan({ add: { kind: "images" } }, post).choices["container.documents"]).toBeUndefined();
    expect(plan({ add: { kind: "documents" } }, post).choices["container.images"]).toBeUndefined();
  });
});

// ARCHITECTURE.md, Tasks: a choice changes now until its first reader
// starts, and is fixed from then on.
describe("first readers", () => {
  it.each([
    ["kind", "begin"],
    ["folder", "begin"],
    ["libraryType", "begin"],
    ["duplicates", "begin"],
    ["quality.height", "fetch"],
    ["container.video", "fetch"],
    ["soundTracks", "fetch"],
    ["section.range", "fetch"],
    ["extras.subtitles", "subtitles"],
    ["subtitles.languages", "subtitles"],
    ["extras.thumbnail", "thumbnail"],
    ["sponsorBlock.mode", "segments"],
    ["sponsorBlock.categories", "segments"],
    ["extras.nfo", "own"],
    ["embed.cover", "pass"],
    ["cover.shape", "pass"],
    ["loudness", "pass"],
    ["split.chapters", "pass"],
    ["split.keepWhole", "pass"],
    ["names.item", "deliver"],
    ["names.season", "deliver"],
    ["itemOrList", "probe"],
    // A list task's walk reads these when
    // it starts, so they hold while it runs and apply at Retry.
    ["filter.title", "screen"],
    ["filter.position", "screen"],
    ["howMany", "screen"],
    ["entries", "screen"],
    ["order", "screen"],
    ["filter.media", "begin"],
    ["filter.size", "begin"],
    ["filter.language", "begin"],
  ])("fixes %s at the step that first reads it, %s", (key, step) => {
    expect(readerOf(key)).toBe(step);
  });
});

describe("covers", () => {
  it("takes the best available picture and the best plain sound as served", () => {
    const p = plan({ task: { "quality.height": "any" } });
    expect(p.made).toBe("video");
    expect(p.picks).toEqual([
      { format: "313", parts: ["picture"] },
      { format: "251", parts: ["sound:en"] },
    ]);
    expect(p.parts).toEqual(["picture", "sound:en"]);
    expect(p.leftOut).toEqual(["sound:de"]);
    expect(p.notices).toEqual([]);
  });

  it("keeps within a height cap, nearest from above", () => {
    // The site's best at 1080p, its VP9.
    expect(plan({ task: { "quality.height": 1080 } }).picks?.[0]?.format).toBe("248");
    // Bug: a picture that doesn't say its height beat every one above the
    // cap; nothing within it, the nearest above wins.
    const above = offer(
      [picture],
      [
        f("unsaid", ["picture"], { videoCodec: "h264" }),
        f("2160", ["picture"], { height: 2160, videoCodec: "vp9" }),
        f("1440", ["picture"], { height: 1440, videoCodec: "vp9" }),
      ],
    );
    expect(plan({ task: { "quality.height": 1080 } }, above).picks?.[0]?.format).toBe("1440");
  });

  // With nothing set, Arroxy's own cap is 1080, which only steers.
  it("takes Automatic's 1080 with nothing set, and over it, with no notice, where only higher pictures are served", () => {
    const p = plan({});
    expect(p.picks?.[0]?.format).toBe("248");
    expect(p.notices).toEqual([]);
    const above = offer(
      [picture],
      [
        f("2160", ["picture"], { height: 2160, videoCodec: "vp9" }),
        f("1440", ["picture"], { height: 1440, videoCodec: "vp9" }),
      ],
    );
    const steered = plan({}, above);
    expect(steered.picks?.[0]?.format).toBe("1440");
    expect(steered.notices).toEqual([]);
    // Nor under it, where a requirement the user set kept the pick lower.
    const sdrLower = offer(
      [picture],
      [f("hdr", ["picture"], { height: 1080, hdr: true }), f("sdr", ["picture"], { height: 720 })],
    );
    const kept = plan({ task: { "quality.hdr": "avoid" } }, sdrLower);
    expect(kept.picks?.[0]?.format).toBe("sdr");
    expect(kept.notices).toEqual([]);
  });

  it("prefers the codec the rule names, never re-encoding for it", () => {
    const p = plan({ task: { "quality.height": 1080, "quality.codec": "h264" } });
    expect(p.picks?.[0]?.format).toBe("137");
  });

  it("prefers a picture that copies into a container the user set", () => {
    const p = plan({ task: { "container.video": "mp4", "quality.height": 1080 } });
    expect(p.picks?.[0]).toEqual({ format: "137", parts: ["picture"] });
    expect(p.expected).toBe("mp4");
  });

  it("replaces a video container the picture can't copy into, with a notice", () => {
    const p = plan({
      task: { "container.video": "webm", "quality.codec": "h264", "quality.height": 1080 },
    });
    expect(p.picks?.[0]?.format).toBe("137");
    // H.264, with the AAC it takes first, copies best into MP4.
    expect(p.expected).toBe("mp4");
    expect(p.notices).toContainEqual({
      code: "container_replaced",
      params: { asked: "webm", used: "mp4" },
    });
  });

  it("fetches a muxed stream once for both its parts", () => {
    const muxed = offer(
      [picture, { id: "sound:und", kind: "sound" }],
      [f("mp4", ["picture", "sound:und"], { container: "mp4", size: 10 })],
    );
    expect(plan({ task: { kind: "video" } }, muxed).picks).toEqual([
      { format: "mp4", parts: ["picture", "sound:und"] },
    ]);
  });

  it("takes the sound only for audio, from a muxed file when nothing else serves it", () => {
    const muxed = offer(
      [picture, { id: "sound:und", kind: "sound" }],
      [f("mp4", ["picture", "sound:und"], { audioCodec: "aac" })],
    );
    const p = plan({ task: { kind: "audio" } }, muxed);
    expect(p.picks).toEqual([{ format: "mp4", parts: ["sound:und"] }]);
    expect(p.expected).toBe("m4a");
  });

  it("takes the picture alone for picture only", () => {
    expect(plan({ task: { kind: "picture" } }).parts).toEqual(["picture"]);
  });

  it("renders the names choice over the item's fields", () => {
    expect(plan({}).name).toEqual([
      { text: "One", field: "title", state: "present" },
      { text: " [" },
      { text: "", field: "id", state: "missing" },
      { text: "]" },
    ]);
    const named = resolve(
      { types: {}, add: { "names.item": "{uploader|title}/{date} {title} [{id}]" } },
      offer([picture], [f("v", ["picture"])], { title: "One" }),
      known({ item: { site: "fake", id: "abc" } }),
    );
    expect(named.name.map((x) => [x.text, "state" in x ? x.state : "literal"])).toEqual([
      ["One", "present"],
      ["/", "literal"],
      ["", "missing"],
      [" ", "literal"],
      ["One", "present"],
      [" [", "literal"],
      ["abc", "present"],
      ["]", "literal"],
    ]);
  });
});

describe("quality ranking", () => {
  const v = (id: string, rest: Partial<Format>) => f(id, ["picture"], rest);
  const of = (...pics: ReadonlyArray<Format>) => offer([picture, en], [...pics, aac, opus]);
  const pickOf = (l: Draft, o: Offer) => {
    const p = plan(l, o);
    return {
      picture: p.picks?.find((x) => x.parts.includes("picture"))?.format,
      notices: p.notices,
    };
  };
  const tvValues = {
    "quality.height": 1080,
    "quality.codec": "h264",
    "convert.missing": true,
    "container.video": "mp4",
  };
  const smartTv = {
    profile: { values: tvValues, builtIn: new Set(Object.keys(tvValues)) },
  };

  it("under H.264 with Convert, takes the best picture at the height picked to convert, never a lower H.264, the sound as AAC into MP4", () => {
    const o = offer(
      [picture, en],
      [
        v("vp9-1080", { height: 1080, videoCodec: "vp9" }),
        v("h264-720", { height: 720, videoCodec: "h264" }),
        opus,
      ],
    );
    const p = plan(smartTv, o);
    expect(p.picks?.[0]?.format).toBe("vp9-1080");
    expect(p.notices).toEqual([]);
    expect(p.convert).toEqual({ to: "h264", quality: "auto", speed: "auto" });
    // The sound becomes AAC, so the result plays on the TV.
    expect(p.soundCodec).toBe("aac");
    expect(p.expected).toBe("mp4");
    // Served at that height, the H.264 stream wins.
    const served = plan(
      smartTv,
      offer(
        [picture, en],
        [
          v("vp9-1080", { height: 1080, videoCodec: "vp9" }),
          v("h264-1080", { height: 1080, videoCodec: "h264" }),
          opus,
        ],
      ),
    );
    expect(served.picks?.[0]?.format).toBe("h264-1080");
    // A direct file whose sound the site doesn't name becomes AAC too.
    const direct = plan(
      smartTv,
      offer([picture, en], [f("file", ["picture", "sound:en"], { height: 720 })]),
    );
    expect(direct.soundCodec).toBe("aac");
  });

  it("explains each pick by the rule's reasons in order, judged for this offer, marking those that decided, agreeing with its notice", () => {
    const o = offer(
      [picture, en],
      [
        v("vp9-1080", { height: 1080, videoCodec: "vp9", hdr: true }),
        v("h264-720", { height: 720, videoCodec: "h264" }),
        aac,
        opus,
      ],
    );
    const p = plan(
      {
        profile: {
          values: { ...tvValues, "quality.hdr": "avoid" },
          builtIn: new Set(Object.keys(tvValues)),
        },
      },
      o,
    );
    expect(p.why).toEqual([
      {
        part: "picture",
        kind: "picture",
        format: "h264-720",
        by: "ranked",
        reasons: [
          { code: "not_ai_upscaled", choice: "quality.aiUpscaled", verdict: "met" },
          // SDR beat the 1080p HDR, which tied with it on nothing above.
          { code: "sdr_avoiding_hdr", choice: "quality.hdr", verdict: "met", decided: true },
          { code: "height_cap", choice: "quality.height", verdict: "met" },
          // A higher picture was offered, and lost on HDR: the notice says
          // the same.
          {
            code: "height",
            choice: "quality.height",
            verdict: "outranked",
            by: "sdr_avoiding_hdr",
          },
          // Neither format says its frame rate.
          { code: "frame_rate", choice: "quality.frameRate", verdict: "unknown" },
          { code: "codec", choice: "quality.codec", verdict: "met" },
          { code: "container_fit", choice: "container.video", verdict: "met" },
        ],
      },
      {
        part: "sound:en",
        kind: "sound",
        format: "140",
        by: "ranked",
        reasons: [
          { code: "sound_track", choice: "soundTracks", verdict: "met" },
          { code: "compatible", choice: "quality.codec", verdict: "met", decided: true },
          { code: "no_drc", verdict: "met" },
          {
            code: "sound_bitrate",
            choice: "quality.sound",
            verdict: "outranked",
            by: "compatible",
          },
          { code: "container_fit", choice: "container.video", verdict: "met" },
        ],
      },
    ]);
    expect(p.notices).toEqual([
      { code: "not_honored", params: { choice: "quality.height", won: "quality.hdr" } },
    ]);
  });

  it("names, as what outranked a reason, the reason on which the pick beats the format best on it", () => {
    // 1080p is AI-upscaled and 800p is HDR, both avoided: the height lost to
    // the 1080p, which only AI upscaling kept out.
    const o = of(
      v("720", { height: 720 }),
      v("800-hdr", { height: 800, hdr: true }),
      v("1080-ai", { height: 1080, aiUpscaled: true }),
    );
    const p = plan({ task: { "quality.height": 1080, "quality.hdr": "avoid" } }, o);
    const picture = p.why?.find((w) => w.part === "picture");
    expect(picture?.format).toBe("720");
    expect(picture?.reasons.find((r) => r.code === "height")).toEqual({
      code: "height",
      choice: "quality.height",
      verdict: "outranked",
      by: "not_ai_upscaled",
    });
    expect(p.notices).toEqual([
      { code: "not_honored", params: { choice: "quality.height", won: "quality.aiUpscaled" } },
    ]);
  });

  it("explains a format the person picked as their pick, and ranks a part whose pick is gone", () => {
    const o = of(v("248", { height: 1080 }), v("137", { height: 720 }));
    const picked = (format: string, seen?: object) =>
      plan(
        {
          task: { "quality.formats": [{ format, parts: ["picture"], ...(seen ? { seen } : {}) }] },
        },
        o,
      ).why?.find((w) => w.part === "picture");
    expect(picked("137")).toEqual({
      part: "picture",
      kind: "picture",
      format: "137",
      by: "id",
      reasons: [],
    });
    // Gone by id, matched by what the person was shown.
    expect(picked("old", { height: 720 })).toMatchObject({
      format: "137",
      by: "seen",
      reasons: [],
    });
    // Nothing matches: ranked as usual.
    expect(picked("old", { height: 480 })).toMatchObject({ format: "248", by: "ranked" });
  });

  it("explains subtitle tracks and the thumbnail by their own reasons", () => {
    const o = {
      ...offer(
        [
          picture,
          en,
          { id: "sub:en", kind: "subtitle", language: "en", automatic: true },
          { id: "sub:de", kind: "subtitle", language: "de" },
          { id: "sub:de-auto", kind: "subtitle", language: "de", automatic: true },
          { id: "sub:it", kind: "subtitle", language: "it" },
          // A machine translation is never taken, so it is no rival.
          { id: "sub:fr", kind: "subtitle", language: "fr", translated: true },
        ],
        [
          v("v", { height: 720 }),
          aac,
          f("en.json3", ["sub:en"], { container: "json3" }),
          f("en.vtt", ["sub:en"], { container: "vtt" }),
          f("de.vtt", ["sub:de"], { container: "vtt" }),
          f("de.srt", ["sub:de"], { container: "srt" }),
          f("de-auto.srt", ["sub:de-auto"], { container: "srt" }),
          f("it.vtt", ["sub:it"], { container: "vtt" }),
          f("it-2.vtt", ["sub:it"], { container: "vtt" }),
          f("fr.srt", ["sub:fr"], { container: "srt" }),
        ],
      ),
      thumbnails: [
        { id: "small", url: "https://fixture.test/s.jpg" },
        { id: "big", url: "https://fixture.test/b.jpg" },
      ],
    };
    const p = plan(
      {
        task: {
          "extras.subtitles": true,
          "subtitles.languages": ["en", "de", "it"],
          "subtitles.format": "srt",
          "extras.thumbnail": true,
        },
      },
      o,
    );
    expect(p.why?.filter((w) => w.kind !== "picture" && w.kind !== "sound")).toEqual([
      {
        part: "sub:en",
        kind: "subtitle",
        format: "en.vtt",
        by: "ranked",
        reasons: [
          // Every language served is asked: nothing to beat.
          { code: "subtitle_language", choice: "subtitles.languages", verdict: "met" },
          // Automatic, as no uploaded English track is offered.
          { code: "subtitle_source", choice: "subtitles.sources", verdict: "not_offered" },
          // Served as VTT, not the SRT asked: Media converts it.
          { code: "container_fit", choice: "subtitles.format", verdict: "not_offered" },
          // VTT over JSON3, as Arroxy converts it best.
          { code: "converts_best", verdict: "met", decided: true },
        ],
      },
      {
        part: "sub:de",
        kind: "subtitle",
        format: "de.srt",
        by: "ranked",
        reasons: [
          // Every language served is asked: nothing to beat.
          { code: "subtitle_language", choice: "subtitles.languages", verdict: "met" },
          // Uploaded, over the automatic German track.
          {
            code: "subtitle_source",
            choice: "subtitles.sources",
            verdict: "met",
            decided: true,
          },
          // SRT, over the same track as VTT.
          { code: "container_fit", choice: "subtitles.format", verdict: "met", decided: true },
        ],
      },
      {
        part: "sub:it",
        kind: "subtitle",
        format: "it.vtt",
        by: "ranked",
        reasons: [
          { code: "subtitle_language", choice: "subtitles.languages", verdict: "met" },
          { code: "subtitle_source", choice: "subtitles.sources", verdict: "met" },
          // Served only as VTT, twice: Arroxy's order beats no rival.
          { code: "container_fit", choice: "subtitles.format", verdict: "not_offered" },
        ],
      },
      {
        part: "big",
        kind: "image",
        thumbnail: true,
        format: "big",
        by: "ranked",
        // The site lists its best thumbnail last.
        reasons: [{ code: "site_best", verdict: "met", decided: true }],
      },
    ]);
  });

  it("prefers AAC under H.264 with Convert, needing no conversion", () => {
    const p = plan(smartTv, of(v("h264", { height: 1080, videoCodec: "h264" })));
    expect(p.picks?.find((x) => x.parts.includes("sound:en"))?.format).toBe("140");
    expect(p.soundCodec).toBeUndefined();
    expect(p.notices).toEqual([]);
  });

  it("converts every sound track that isn't AAC under H.264 with Convert, not only the first", () => {
    const o = offer(
      [picture, en, de],
      [
        v("h264", { height: 1080, videoCodec: "h264" }),
        aac,
        opus,
        f("de-opus", ["sound:de"], { audioCodec: "opus", audioBitrate: 160_000 }),
      ],
    );
    const p = plan(
      {
        ...smartTv,
        task: { soundTracks: { _tag: "selected", languages: ["en", "de"] } },
      },
      o,
    );
    expect(p.picks?.find((x) => x.parts.includes("sound:de"))?.format).toBe("de-opus");
    // The German track plays on the TV only once it is AAC too.
    expect(p.soundCodec).toBe("aac");
  });

  it("ranks HDR auto above frame rate: SDR at the same height wins", () => {
    const o = of(
      v("hdr60", { height: 1080, frameRate: 60, hdr: true }),
      v("sdr30", { height: 1080, frameRate: 30 }),
      v("sdr720", { height: 720, frameRate: 60 }),
    );
    expect(pickOf({}, o)).toEqual({ picture: "sdr30", notices: [] });
    expect(pickOf({ add: { "quality.hdr": "prefer" } }, o).picture).toBe("hdr60");
    // HDR when no SDR stream has that height.
    const hdrOnly = of(v("hdr", { height: 1080, hdr: true }), v("sdr", { height: 720 }));
    expect(pickOf({}, hdrOnly).picture).toBe("hdr");
  });

  it("avoids an AI-upscaled stream while another serves", () => {
    const o = of(v("fake", { height: 2160, aiUpscaled: true }), v("real", { height: 1080 }));
    expect(pickOf({}, o)).toEqual({ picture: "real", notices: [] });
    expect(pickOf({ add: { "quality.height": 2160 } }, o)).toEqual({
      picture: "real",
      notices: [
        { code: "not_honored", params: { choice: "quality.height", won: "quality.aiUpscaled" } },
      ],
    });
    expect(
      pickOf({ add: { "quality.aiUpscaled": "allow", "quality.height": "any" } }, o).picture,
    ).toBe("fake");
    expect(pickOf({}, of(v("fake", { height: 2160, aiUpscaled: true })))).toEqual({
      picture: "fake",
      notices: [{ code: "not_honored", params: { choice: "quality.aiUpscaled" } }],
    });
  });

  it("takes the lowest stream above a cap only higher streams meet, naming the height", () => {
    const o = of(v("2160", { height: 2160 }), v("1080", { height: 1080 }));
    expect(pickOf({ add: { "quality.height": 720 } }, o)).toEqual({
      picture: "1080",
      notices: [{ code: "not_honored", params: { choice: "quality.height" } }],
    });
  });

  it("keeps the height over a frame-rate cap, naming the height as what won", () => {
    const o = of(
      v("1080p60", { height: 1080, frameRate: 60 }),
      v("720p30", { height: 720, frameRate: 30 }),
    );
    expect(pickOf({ add: { "quality.frameRate": 30 } }, o)).toEqual({
      picture: "1080p60",
      notices: [
        { code: "not_honored", params: { choice: "quality.frameRate", won: "quality.height" } },
      ],
    });
    const both = of(
      v("60", { height: 1080, frameRate: 60 }),
      v("30", { height: 1080, frameRate: 30 }),
    );
    expect(pickOf({ add: { "quality.frameRate": 30 } }, both)).toEqual({
      picture: "30",
      notices: [],
    });
  });

  it("keeps preferences silent", () => {
    const o = of(v("vp9", { height: 1080, videoCodec: "vp9" }));
    expect(pickOf({ add: { "quality.codec": "av1", "quality.hdr": "prefer" } }, o).notices).toEqual(
      [],
    );
  });

  it("ranks the same whatever layer sets a field", () => {
    const values = tvValues;
    const picks = [
      plan({ defaults: values }).picks,
      plan({ add: values }).picks,
      plan(smartTv).picks,
      plan({ types: { general: values } }).picks,
    ];
    for (const p of picks) expect(p).toEqual(picks[0]);
  });

  const soundOf = (l: Draft, o: Offer) =>
    plan(l, o).picks?.find((x) => x.parts.includes("sound:en"))?.format;

  // Bug: with nothing lossless offered, `lossless` kept the offer's order,
  // and yt-dlp lists the worst stream first.
  it("takes the best sound under lossless when nothing lossless is offered", () => {
    const low = f("low", ["sound:en"], { audioCodec: "opus", audioBitrate: 48_000 });
    const high = f("high", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 });
    const flac = f("flac", ["sound:en"], { audioCodec: "flac", audioBitrate: 900_000 });
    const lossless = { add: { "quality.sound": "lossless" } };
    expect(soundOf(lossless, offer([picture, en], [v("v", { height: 1080 }), low, high]))).toBe(
      "high",
    );
    expect(soundOf(lossless, offer([en], [low, flac, high]))).toBe("flac");
    expect(soundOf({ add: { "quality.sound": "smallest" } }, offer([en], [high, low]))).toBe("low");
  });

  // Bug: `smallest` read a sound that doesn't say its bitrate as 0 kbit/s,
  // so YouTube's streamed 233, which says nothing, beat the 48k AAC 139.
  it("takes the smallest sound that says its bitrate under smallest, as under best", () => {
    const hls = f("233", ["sound:en"], { audioCodec: "aac" });
    const low = f("139", ["sound:en"], { audioCodec: "aac", audioBitrate: 48_000 });
    const high = f("140", ["sound:en"], { audioCodec: "aac", audioBitrate: 129_000 });
    const o = offer([en], [hls, low, high]);
    expect(soundOf({ add: { "quality.sound": "smallest" } }, o)).toBe("139");
    expect(soundOf({}, o)).toBe("140");
  });

  // yt-dlp's own listing of a YouTube video for an anonymous user, best
  // last: each picture row's format as the yt-dlp adapter would offer it.
  it("takes the format the site ranks highest where the rule ties, not the higher bitrate, from yt-dlp's real YouTube listing, saying so", () => {
    const pictures = anonymousListing.stdout.flatMap((line): ReadonlyArray<Format> => {
      const m = /^(\d+)\s+(\w+)\s+(\d+)x(\d+)\s+(\d+)\s+\|.*?(\d+)k (https|m3u8)\s+\| (\S+)/.exec(
        line,
      );
      return m === null
        ? []
        : [
            v(m[1]!, {
              container: m[2]!,
              width: Number(m[3]),
              height: Number(m[4]),
              frameRate: Number(m[5]),
              bitrate: Number(m[6]) * 1000,
              videoCodec: videoCodec(m[8])!,
              ...(m[7] === "m3u8" ? { segmented: true as const } : {}),
            }),
          ];
    });
    expect(pictures.find((f) => f.id === "270")).toMatchObject({
      bitrate: 4_688_000,
      segmented: true,
    });
    const o = of(...pictures);
    // The direct 137 at 3 Mbit/s over the streamed 270 at a 4.7 Mbit/s peak.
    const h264 = plan({ task: { "quality.height": 1080, "quality.codec": "h264" } }, o);
    expect(h264.picks?.[0]?.format).toBe("137");
    // It decided the pick; the site's best of all is above the cap.
    expect(h264.why?.[0]?.reasons.at(-1)).toEqual({
      code: "site_best",
      verdict: "outranked",
      by: "height_cap",
      decided: true,
    });
    expect(pickOf({ task: { "quality.height": 1080, "quality.codec": "vp9" } }, o).picture).toBe(
      "248",
    );
    // With no codec or cap asked, the site's best at its top height, never the
    // streamed VP9 625 at twice the bitrate.
    expect(pickOf({ task: { "quality.height": "any" } }, o).picture).toBe("401");
    // Two sounds alike on every reason: the one the site lists last.
    const a = f("a", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 });
    const b = f("b", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 });
    expect(soundOf({}, offer([en], [a, b]))).toBe("b");
  });

  // Modeled on yt-dlp's YouTube extractor, which demotes a damaged stream,
  // and its TikTok one, which demotes every format by 1, a watermarked one
  // by 2.
  it("takes any format before one the site demotes, even over a requirement, the least demoted first, saying so", () => {
    const damaged = v("22", { height: 1080, videoCodec: "h264", demoted: 10, flaw: "damaged" });
    const vp9 = v("247", { height: 720, videoCodec: "vp9", hdr: true });
    const h264 = v("135", { height: 480, videoCodec: "h264" });
    const p = plan({ task: { "quality.hdr": "avoid" } }, of(damaged, vp9, h264));
    expect(p.picks?.[0]?.format).toBe("135");
    expect(p.why?.[0]?.reasons[0]).toEqual({ code: "not_demoted", verdict: "met", decided: true });
    // Without HDR avoided, the 720p VP9 wins over the damaged 1080p.
    expect(pickOf({}, of(damaged, vp9, h264)).picture).toBe("247");
    const clean = v("720", { height: 720, videoCodec: "h264", demoted: 1 });
    const watermarked = v("1080-wm", {
      height: 1080,
      videoCodec: "h264",
      demoted: 2,
      flaw: "watermarked",
    });
    expect(pickOf({}, of(watermarked, clean)).picture).toBe("720");
  });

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

  // Bug: `best` broke ties by bitrate only after container fit, so a worse
  // stream that copied won.  `quality.sound` ranks above container fit.
  it("ranks the sound's quality above its container fit, the fit breaking a tie", () => {
    const o = of(v("h264", { height: 1080, videoCodec: "h264" }));
    const mp4 = { add: { "container.video": "mp4" } };
    expect(soundOf(mp4, o)).toBe("251");
    const equal = offer(
      [picture, en],
      [
        v("h264", { height: 1080, videoCodec: "h264" }),
        f("opus", ["sound:en"], { audioCodec: "opus", audioBitrate: 128_000 }),
        f("aac", ["sound:en"], { audioCodec: "aac", audioBitrate: 128_000 }),
      ],
    );
    expect(soundOf(mp4, equal)).toBe("aac");
  });

  // Bug: `hdr: avoid` ranked as `auto` did.  It asks SDR even at a lower
  // height, and takes HDR only when nothing else serves, with a notice.
  it("takes SDR under hdr avoid even at a lower height, HDR only when nothing else serves", () => {
    const o = of(v("hdr1080", { height: 1080, hdr: true }), v("sdr720", { height: 720 }));
    const avoid = { add: { "quality.hdr": "avoid" } };
    expect(pickOf({}, o).picture).toBe("hdr1080");
    expect(pickOf(avoid, o)).toEqual({ picture: "sdr720", notices: [] });
    expect(pickOf(avoid, of(v("hdr", { height: 1080, hdr: true })))).toEqual({
      picture: "hdr",
      notices: [{ code: "not_honored", params: { choice: "quality.hdr" } }],
    });
  });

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
  });

  // Bug: an equal sound stream muxed with a picture the plan doesn't take
  // won when the offer listed it first, fetching that picture for nothing.
  it("takes sound from its own stream over an equal one muxed with an unused picture", () => {
    const o = offer(
      [picture, en],
      [
        f("muxed", ["picture", "sound:en"], {
          height: 360,
          videoCodec: "h264",
          audioCodec: "aac",
          audioBitrate: 128_000,
        }),
        v("720", { height: 720, videoCodec: "h264" }),
        aac,
      ],
    );
    expect(plan({ add: { "container.video": "mp4" } }, o).picks).toEqual([
      { format: "720", parts: ["picture"] },
      { format: "140", parts: ["sound:en"] },
    ]);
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

  // An older core's `compatible` is H.264 with Convert on, wherever it was
  // stored or sent (the contract's OldCodecPreference).
  it.each([
    ["the user's defaults", { defaults: { "quality.codec": "compatible" } }, true],
    [
      "a profile",
      { profile: { values: { "quality.codec": "compatible" }, builtIn: new Set<string>() } },
      true,
    ],
    [
      "an add, which sets Convert off itself",
      { add: { "quality.codec": "compatible", "convert.missing": false } },
      false,
    ],
    [
      "the defaults, under a profile that sets Convert off",
      {
        defaults: { "quality.codec": "compatible" },
        profile: { values: { "convert.missing": false }, builtIn: new Set<string>() },
      },
      false,
    ],
  ] as const)(
    "reads an older core's compatible in %s as H.264, Convert as that layer gives it",
    (_, l, on) => {
      const p = plan(l as Draft);
      expect(p.choices["quality.codec"]?.value).toBe("h264");
      expect(p.choices["convert.missing"]?.value).toBe(on);
      expect(p.convert === undefined).toBe(!on);
    },
  );

  // Older cores had no Convert: a codec a layer named above `compatible`
  // meant that codec, unconverted.
  it("reads a codec a layer names above an older core's compatible as that codec, converting nothing", () => {
    const old = { defaults: { "quality.codec": "compatible" } };
    const read = (l: Draft) => {
      const p = plan(l);
      return [
        p.choices["quality.codec"]?.value,
        p.choices["convert.missing"]?.value,
        p.convert?.to,
      ];
    };
    expect(
      read({ ...old, profile: { values: { "quality.codec": "av1" }, builtIn: new Set() } }),
    ).toEqual(["av1", false, undefined]);
    expect(read({ ...old, task: { "quality.codec": "h264" } })).toEqual(["h264", false, undefined]);
    // A layer above that names no codec leaves the old one's meaning, and
    // so does what this core's fetch read of it.
    expect(read({ ...old, task: { "quality.height": 720 } })).toEqual(["h264", true, "h264"]);
    expect(read({ ...old, started: { "quality.codec": "h264" } })).toEqual(["h264", true, "h264"]);
    // A layer between that sets Convert ends the old reading.
    expect(
      read({
        ...old,
        types: { general: { "convert.missing": true } },
        task: { "quality.codec": "av1" },
      }),
    ).toEqual(["av1", true, "av1"]);
  });

  it("acts only under a codec it makes, on an output with a picture; its quality and speed only while it's on or asked", () => {
    const keys = (l: Draft) =>
      ["convert.missing", "convert.quality", "convert.speed"].filter(
        (k) => plan(l).choices[k] !== undefined,
      );
    expect(keys({ defaults: { "quality.codec": "any", "convert.missing": true } })).toEqual([]);
    expect(keys({ defaults: { "quality.codec": "vp9", "convert.missing": true } })).toEqual([]);
    expect(keys({ defaults: { "quality.codec": "av1" } })).toEqual(["convert.missing"]);
    expect(
      keys({
        profile: {
          values: { "quality.codec": "h265", "convert.missing": true },
          builtIn: new Set(),
        },
      }),
    ).toEqual(["convert.missing", "convert.quality", "convert.speed"]);
    expect(keys({ add: { "quality.codec": "h264", "convert.missing": "ask" } })).toEqual([
      "convert.missing",
      "convert.quality",
      "convert.speed",
    ]);
    expect(
      keys({
        defaults: { "quality.codec": "h264", "convert.missing": true },
        add: { kind: "audio" },
      }),
    ).toEqual([]);
  });

  it("asks its quality and speed only while the answers give a picture, a codec it makes and Convert on", () => {
    const p = plan({
      profile: { values: { "quality.codec": "av1" }, builtIn: new Set() },
      task: { "*": "ask" },
    });
    const prompt = (k: string) => p.prompts?.find((x) => x.key === k);
    const on = [
      { choice: "kind", values: ["as_served", "video", "picture"] },
      { choice: "quality.codec", values: ["av1", "h264", "h265"] },
      { choice: "convert.missing", values: [true] },
    ];
    expect(prompt("convert.missing")?.actsWhile).toEqual([on.slice(0, 2)]);
    expect(prompt("convert.quality")?.actsWhile).toEqual([on]);
    expect(prompt("convert.speed")?.actsWhile).toEqual([on]);
  });

  it.each([
    ["AV1", "av1", "av1"],
    ["H.265", "h265", "hevc"],
  ] as const)(
    "asks Media for %s in the words a profile set, keeping the file type the streams give",
    (_, codec, to) => {
      const p = plan({
        profile: {
          values: {
            "quality.codec": codec,
            "convert.missing": true,
            "convert.quality": "smaller",
            "convert.speed": "slower",
          },
          builtIn: new Set(),
        },
      });
      expect(p.convert).toEqual({ to, quality: "smaller", speed: "slower" });
      expect(p.soundCodec).toBeUndefined();
    },
  );

  // Keep it unconverted turns Convert off after a download: the Retry
  // must find the same files to deliver.
  it("picks the same formats with Convert on or off, whatever the HDR, sound or file type", () => {
    const o = offer(
      [picture, en],
      [
        f("hdr-2160", ["picture"], { height: 2160, videoCodec: "vp9", hdr: true }),
        f("sdr-2160", ["picture"], { height: 2160, videoCodec: "vp9" }),
        f("h264-1080", ["picture"], { height: 1080, videoCodec: "h264" }),
        aac,
        opus,
      ],
    );
    for (const codec of ["h264", "h265", "av1"])
      for (const more of [{ "quality.hdr": "prefer" }, { "container.video": "mkv" }, {}]) {
        const base = { "quality.codec": codec, ...more };
        const picks = (on: boolean) =>
          plan({ defaults: base, task: { "convert.missing": on } }, o).picks;
        expect(picks(true)).toEqual(picks(false));
      }
  });

  it("makes H.264 with Convert an MP4 unless a layer set the file type, which stays with a notice or is replaced", () => {
    const tv = { defaults: { "quality.codec": "h264", "convert.missing": true } };
    expect(plan(tv).expected).toBe("mp4");
    const mkv = plan({ ...tv, add: { "container.video": "mkv" } });
    expect(mkv.expected).toBe("mkv");
    expect(mkv.notices).toContainEqual({
      code: "container_may_not_play",
      params: { container: "mkv" },
    });
    const webm = plan({ ...tv, add: { "container.video": "webm" } });
    expect(webm.expected).toBe("mp4");
    expect(webm.notices).toContainEqual({
      code: "container_replaced",
      params: { asked: "webm", used: "mp4" },
    });
  });
});

describe("Convert's codec, as having judges by it", () => {
  const c = (codec: string, on: unknown) => ({
    "quality.codec": { value: codec },
    "convert.missing": { value: on },
  });
  it.each([
    ["H.264 with Convert, on a video", c("h264", true), "video", "h264"],
    ["H.265 with Convert, on a picture", c("h265", true), "picture", "hevc"],
    ["AV1 with Convert off", c("av1", false), "video", undefined],
    ["VP9, which Convert never makes", c("vp9", true), "video", undefined],
    ["H.264 with Convert, on audio", c("h264", true), "audio", undefined],
  ] as const)("is %s's", (_, choices, made, codec) => {
    expect(convertCodecOf(choices, made)).toBe(codec);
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

  it("takes the add's language under auto, the original otherwise", () => {
    expect(plan({}, dash, "de-DE").parts).toEqual(["picture", "sound:de"]);
    expect(plan({}, dash, "fr").parts).toEqual(["picture", "sound:en"]);
    expect(plan({}, dubbed).parts).toEqual(["picture", "sound:en"]);
  });

  it("puts the original track first, the one players start with, silently", () => {
    const p = plan({ task: { soundTracks: { _tag: "all" } } }, dubbed);
    expect(p.picks).toEqual([
      { format: "v", parts: ["picture"] },
      { format: "en", parts: ["sound:en"] },
      { format: "de", parts: ["sound:de"] },
      { format: "und", parts: ["sound:und"] },
    ]);
    expect(p.notices).toEqual([]);
  });

  it("takes the original for single, every track for all, and the named ones for selected", () => {
    expect(plan({ task: { soundTracks: { _tag: "single" } } }, dash, "de").parts).toEqual([
      "picture",
      "sound:en",
    ]);
    const single = plan({ task: { soundTracks: { _tag: "single" } } }, dubbed, "de");
    expect([single.parts, single.notices]).toEqual([["picture", "sound:en"], []]);
    expect(plan({ task: { soundTracks: { _tag: "all" } } }).parts).toEqual([
      "picture",
      "sound:de",
      "sound:en",
    ]);
    expect(
      plan({ task: { kind: "audio", soundTracks: { _tag: "selected", languages: ["de"] } } }).parts,
    ).toEqual(["sound:de"]);
  });

  it("falls back to the original with a notice when no selected language is served", () => {
    const p = plan({ task: { soundTracks: { _tag: "selected", languages: ["ja"] } } });
    expect(p.parts).toEqual(["picture", "sound:en"]);
    expect(p.notices).toContainEqual({ code: "not_honored", params: { choice: "soundTracks" } });
  });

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

  // Bug: the notice counted tracks, not the languages they cover.
  it("judges a selection by the languages it covers", () => {
    const regional = offer(
      [
        picture,
        { id: "sound:en-US", kind: "sound", language: "en-US", original: true },
        { id: "sound:en-GB", kind: "sound", language: "en-GB" },
      ],
      [
        f("v", ["picture"], { height: 1080 }),
        f("us", ["sound:en-US"], { audioCodec: "aac" }),
        f("gb", ["sound:en-GB"], { audioCodec: "aac" }),
      ],
    );
    const english = plan(
      { task: { soundTracks: { _tag: "selected", languages: ["en"] } } },
      regional,
    );
    expect(english.parts).toEqual(["picture", "sound:en-GB", "sound:en-US"]);
    expect(english.notices).toEqual([]);
    const withGerman = plan(
      { task: { soundTracks: { _tag: "selected", languages: ["en", "de"] } } },
      regional,
    );
    expect(withGerman.notices).toContainEqual({
      code: "not_honored",
      params: { choice: "soundTracks" },
    });
  });
});

describe("kinds", () => {
  const sound = offer([en], [f("140", ["sound:en"], { audioCodec: "aac" })]);

  it("fails a user-set kind the item has no part of, naming what it has", () => {
    expect(plan({ add: { kind: "video" } }, sound).wrongKind).toEqual({
      kind: "video",
      has: ["audio"],
    });
  });

  it("fails a built-in's kind too: it binds", () => {
    const audioOnly = { values: { kind: "audio" }, builtIn: new Set(["kind"]) };
    const still = offer([picture], [f("v", ["picture"])]);
    expect(plan({ profile: audioOnly }, still).wrongKind).toEqual({
      kind: "audio",
      has: ["picture"],
    });
  });

  it("takes an item without a type's steering kind as served, with a notice", () => {
    const p = resolve(layers(), sound, known({ siteType: "shows" }));
    expect(p.made).toBe("audio");
    expect(p.notices).toContainEqual({ code: "taken_as_served", params: { kind: "video" } });
  });

  it("takes a sound-only item as audio when served", () => {
    expect(plan({}, sound).made).toBe("audio");
  });

  // Bug: as served took only the first kind the item served, so a post's
  // files beside its images were left out (ARCHITECTURE.md, Library, "every
  // media part for as served").
  it("takes every media part as served: a post's images and its files, and only the images when images is chosen", () => {
    const post = offer(
      [
        { id: "image:1", kind: "image" },
        { id: "image:2", kind: "image" },
        { id: "document:1", kind: "document" },
      ],
      [
        f("1", ["image:1"], { container: "jpg" }),
        f("2", ["image:2"], { container: "png" }),
        f("3", ["document:1"], { container: "zip" }),
      ],
    );
    const served = plan({}, post);
    expect(served.parts).toEqual(["document:1", "image:1", "image:2"]);
    expect(served.leftOut).toEqual([]);
    const images = plan({ add: { kind: "images" } }, post);
    expect(images.parts).toEqual(["image:1", "image:2"]);
    expect(images.leftOut).toEqual(["document:1"]);
  });
});

describe("exact formats", () => {
  it("matches a pick whose id the offer lost by what was seen, with a notice", () => {
    const p = plan({
      task: {
        "quality.formats": [
          { format: "gone", parts: ["picture"], seen: { height: 1080, codec: "vp9" } },
        ],
      },
    });
    expect(p.picks).toEqual([
      { format: "248", parts: ["picture"] },
      { format: "251", parts: ["sound:en"] },
    ]);
    expect(p.notices).toContainEqual({
      code: "not_honored",
      params: { choice: "quality.formats" },
    });
  });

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

  // A pick whose id is gone, and two copies tie on its height and codec: a
  // clean copy beats a flawed one, then the labels the client saw break the
  // tie, then the site's own order, its best last.  The offer lists the
  // site's best last, so the first match is its worst.
  const twin = (rest: Partial<Format>) =>
    f("t", ["picture"], { height: 1080, frameRate: 30, videoCodec: "vp9", ...rest });
  it.each([
    [
      "the site's best copy when the labels seen don't tell them apart",
      [twin({ id: "t1" }), twin({ id: "t2" })],
      {},
      "t2",
    ],
    [
      "the direct file over a streamed copy listed after it, when no streamed label was seen",
      [twin({ id: "t1", segmented: true }), twin({ id: "t2" })],
      {},
      "t2",
    ],
    [
      "the streamed copy the client saw labelled so, over the site's better direct file",
      [twin({ id: "t1", segmented: true }), twin({ id: "t2" })],
      { segmented: true },
      "t1",
    ],
    [
      "the premium copy the client saw labelled so, over the plain one listed before it",
      [twin({ id: "t1" }), twin({ id: "t2", enhancedBitrate: true })],
      { enhancedBitrate: true },
      "t2",
    ],
    [
      "a copy the client saw unlabelled over a premium one listed after it",
      [twin({ id: "t1" }), twin({ id: "t2", enhancedBitrate: true })],
      {},
      "t1",
    ],
    [
      "a clean copy over a damaged one the client saw, however the site orders them",
      [twin({ id: "t1", flaw: "damaged", demoted: 2 }), twin({ id: "t2" })],
      { flaw: "damaged" },
      "t2",
    ],
    [
      "a clean copy over a damaged one listed after it",
      [twin({ id: "t1" }), twin({ id: "t2", flaw: "damaged", demoted: 2 })],
      {},
      "t1",
    ],
  ] as const)("lands a pick whose id is gone on %s", (_, formats, seen, expected) => {
    const o = offer([picture, en], [...formats, aac, opus]);
    const p = plan(
      {
        task: {
          "quality.formats": [
            {
              format: "gone",
              parts: ["picture"],
              seen: { height: 1080, frameRate: 30, codec: "vp9", ...seen },
            },
          ],
        },
      },
      o,
    );
    expect((p.picks ?? []).find((x) => x.parts.includes("picture"))?.format).toBe(expected);
  });

  // Bug: exact picks were filtered against the offer's parts, not the kind's.
  it("takes only the kind's parts", () => {
    const p = plan({
      task: {
        kind: "audio",
        "quality.formats": [
          { format: "137", parts: ["picture"] },
          { format: "140", parts: ["sound:en"] },
        ],
      },
    });
    expect(p.picks).toEqual([{ format: "140", parts: ["sound:en"] }]);
    expect(p.parts).toEqual(["sound:en"]);
  });

  // Bug: picked sound formats only added tracks, and the sound tracks
  // choice still took its own beside them.
  const fr: Part = { id: "sound:fr", kind: "sound", language: "fr" };
  const es: Part = { id: "sound:es", kind: "sound", language: "es" };
  const dubs = offer(
    [picture, en, de, fr, es],
    [
      f("v", ["picture"], { height: 1080 }),
      f("en", ["sound:en"], { audioCodec: "opus", audioBitrate: 160_000 }),
      f("de", ["sound:de"], { audioCodec: "opus", audioBitrate: 160_000 }),
      f("fr", ["sound:fr"], { audioCodec: "opus", audioBitrate: 160_000 }),
      f("es", ["sound:es"], { audioCodec: "opus", audioBitrate: 160_000 }),
    ],
  );
  it.each([
    ["Automatic, which would take the original", undefined, ["de"], ["sound:de"]],
    [
      "selected languages the picks swap one of",
      { _tag: "selected", languages: ["de", "fr"] },
      ["de", "es"],
      ["sound:de", "sound:es"],
    ],
    [
      "all, with one track left out",
      { _tag: "all" },
      ["en", "de", "fr"],
      ["sound:de", "sound:en", "sound:fr"],
    ],
    // A picked track whose format is gone is still the track taken.
    ["Automatic, the picked format gone", undefined, ["gone"], ["sound:de"]],
  ] as const)(
    "takes only the sound tracks picked formats carry, over sound tracks %s",
    (_, soundTracks, sounds, expected) => {
      const p = plan(
        {
          profile: {
            values: soundTracks === undefined ? {} : { soundTracks },
            builtIn: new Set<string>(),
          },
          task: {
            "quality.formats": [
              { format: "v", parts: ["picture"] },
              ...sounds.map((s) => ({
                format: s,
                parts: [s === "gone" ? "sound:de" : `sound:${s}`],
              })),
            ],
          },
        },
        dubs,
      );
      expect(p.parts).toEqual(["picture", ...expected]);
      expect((p.notices ?? []).filter((n) => n.params?.["choice"] === "soundTracks")).toEqual([]);
    },
  );
});

// ARCHITECTURE.md, Questions.
describe("questions", () => {
  const subtitled = offer(
    [picture, en, de, { id: "subtitle:fr", kind: "subtitle", language: "fr" }],
    dash.formats,
  );
  const audioOnly = offer([en], [aac]);
  const keysOf = (l: Draft, o: Offer | undefined = dash, k: More = {}) =>
    (resolve(layers(l), o, known(k)).prompts ?? []).map((p) => p.key);

  it("reports an asked choice as asked, its value the preselection the layers below give", () => {
    const l = {
      profile: { values: { "quality.height": 720 }, builtIn: new Set<string>() },
      add: { "quality.height": "ask" },
    };
    const c = choice(l, "quality.height", dash);
    expect(c).toMatchObject({
      value: 720,
      layer: "profile",
      source: "set",
      asked: { layer: "add", why: { code: "layer", params: { layer: "add" } } },
    });
    expect(plan(l).prompts).toEqual([
      {
        key: "quality.height",
        preselected: { value: 720, layer: "profile", source: "set" },
        options: [
          { value: 2160, message: "2160p" },
          { value: 1080, message: "1080p" },
          { value: 360, message: "360p" },
          { value: "any", message: "No cap: the best available" },
        ],
        why: { code: "layer", params: { layer: "add" } },
        step: "fetch",
      },
    ]);
    // Asked by a built-in profile's own value: the built-in is why.
    const builtIn = {
      profile: { values: { "quality.height": "ask" }, builtIn: new Set(["quality.height"]) },
    };
    expect(plan(builtIn).prompts?.[0]?.why).toEqual({ code: "built_in" });
  });

  it("resolves accepted to what the layers below give, keeping their source", () => {
    const builtIn = {
      profile: { values: { "quality.height": 1080 }, builtIn: new Set(["quality.height"]) },
      add: { "quality.height": "accepted" },
    };
    const c = choice(builtIn, "quality.height", dash);
    expect(c).toMatchObject({ value: 1080, layer: "profile", source: "built_in" });
    expect(c?.asked).toBeUndefined();
    expect(choice({ add: { kind: "accepted" } }, "kind")).toMatchObject({
      value: "as_served",
      layer: "shipped",
      source: "automatic",
    });
  });

  it("asks a choice once the probe shows it acts on the item, never one it doesn't", () => {
    const l = { add: { "quality.height": "ask" } };
    expect(choice(l, "quality.height", undefined)?.asked).toMatchObject({ layer: "add" });
    expect(keysOf(l, audioOnly)).toEqual([]);
    expect(keysOf(l, dash)).toEqual(["quality.height"]);
  });

  it("asks under Interactive every choice that acts under a kind the item offers, set or not", () => {
    const l = {
      profile: { values: { "quality.height": 720 }, builtIn: new Set<string>() },
      add: { "*": "ask", kind: "video" },
    };
    const keys = keysOf(l, subtitled);
    for (const k of [
      "kind",
      "quality.height",
      "quality.formats",
      "container.video",
      "container.audio", // audio only is a kind the item offers
      "soundTracks",
      "subtitles.languages",
      "extras.thumbnail",
      "section.range",
      "names.item",
      "folder",
    ])
      expect(keys, k).toContain(k);
    // The standing setup, item or list, how many, which entries, filters,
    // a kind the item doesn't offer, and what this core doesn't act on.
    for (const k of [
      "libraryType",
      "duplicates",
      "itemOrList",
      "howMany",
      "entries",
      "filter.title",
      "container.images",
      "container.documents",
      "extras.transcript",
      "files",
    ])
      expect(keys, k).not.toContain(k);
    const p = plan(l, subtitled).prompts?.find((x) => x.key === "quality.height");
    expect(p?.preselected).toEqual({ value: 720, layer: "profile", source: "set" });
    expect(plan(l, subtitled).interactive).toBe("add");
  });

  it("never asks again under Interactive what accepted settled; an explicit ask still asks", () => {
    expect(keysOf({ add: { "*": "ask", kind: "accepted" } })).not.toContain("kind");
    const answered = { profile: { values: { "*": "ask" }, builtIn: new Set<string>() } };
    expect(keysOf({ ...answered, add: { "*": "accepted", kind: "ask" } })).toEqual(["kind"]);
  });

  it("is Interactive before the probe without asking any one choice yet", () => {
    const p = resolve(
      layers({ profile: { values: { "*": "ask" }, builtIn: new Set() } }),
      undefined,
      known({ names: "both" }), // item or list included
    );
    expect(p.interactive).toBe("profile");
    expect(Object.values(p.choices).filter((c) => c.asked !== undefined)).toEqual([]);
    expect(p.prompts).toBeUndefined();
  });

  it("offers the item's kinds, sound tracks and subtitle languages, a choice's own values, and none for a folder", () => {
    const l = {
      add: {
        kind: "ask",
        soundTracks: "ask",
        "subtitles.languages": "ask",
        "container.video": "ask",
        folder: "ask",
      },
    };
    const options = (key: string) =>
      plan(l, subtitled)
        .prompts?.find((p) => p.key === key)
        ?.options?.map((o) => o.value);
    expect(options("kind")).toEqual(["as_served", "video", "audio", "picture", "subtitles"]);
    expect(options("soundTracks")).toEqual([
      { _tag: "auto" },
      { _tag: "single" },
      { _tag: "selected", languages: ["en"] },
      { _tag: "selected", languages: ["de"] },
      { _tag: "all" },
    ]);
    expect(options("subtitles.languages")).toEqual(["auto", ["fr"]]);
    expect(options("container.video")).toEqual(["auto", "mp4", "mkv", "webm"]);
    expect(plan(l, subtitled).prompts?.find((p) => p.key === "folder")).toBeDefined();
    expect(options("folder")).toBeUndefined();
  });

  // Bug: an ask on a choice whose step was switched off opened a question
  // that held a step no plan ran.
  it("asks a setting only while what it sets is on", () => {
    expect(keysOf({ add: { "subtitles.languages": "ask" } }, subtitled)).toEqual([]);
    expect(
      keysOf({ add: { "subtitles.languages": "ask", "extras.subtitles": true } }, subtitled),
    ).toEqual(["subtitles.languages"]);
    expect(keysOf({ add: { "embed.subtitles": "ask" } }, dash)).toEqual([]);
    expect(keysOf({ add: { "embed.subtitles": "ask" } }, subtitled)).toEqual(["embed.subtitles"]);
    const sb = { sponsorBlock: true };
    expect(keysOf({ add: { "sponsorBlock.categories": "ask" } }, dash, sb)).toEqual([]);
    expect(
      keysOf({ add: { "sponsorBlock.categories": "ask", "sponsorBlock.mode": "mark" } }, dash, sb),
    ).toEqual(["sponsorBlock.categories"]);
  });

  it("says what declining a prompt about an extra writes: that extra off", () => {
    const l = {
      add: { "subtitles.languages": "ask", "extras.subtitles": true, "embed.subtitles": true },
    };
    expect(plan(l, subtitled).prompts?.[0]?.decline).toEqual({
      "extras.subtitles": false,
      "embed.subtitles": false,
    });
    const thumb = plan({ add: { "extras.thumbnail": "ask" } }, dash).prompts?.[0];
    expect(thumb?.decline).toEqual({ "extras.thumbnail": false });
    expect(plan({ add: { "quality.height": "ask" } }, dash).prompts?.[0]?.decline).toBeUndefined();
    const sb = resolve(
      layers({ add: { "sponsorBlock.categories": "ask", "sponsorBlock.mode": "mark" } }),
      dash,
      known({ sponsorBlock: true }),
    ).prompts?.[0];
    expect(sb?.decline).toEqual({ "sponsorBlock.mode": "off" });
  });

  it("is no longer Interactive once a layer above its ask accepts it", () => {
    const l = {
      profile: { values: { "*": "ask" }, builtIn: new Set<string>() },
      add: { "*": "accepted" },
    };
    expect(plan(l).interactive).toBeUndefined();
    expect(keysOf(l)).toEqual([]);
  });

  it("asks a height only of what the task makes: not of a video taken as audio", () => {
    expect(keysOf({ add: { kind: "audio", "quality.height": "ask" } })).toEqual([]);
    // With the kind asked too, any kind the item offers counts.
    expect(keysOf({ add: { kind: "ask", "quality.height": "ask" } })).toEqual([
      "kind",
      "quality.height",
    ]);
    // Bug: Interactive asked it under every kind the item offers, though
    // the kind, accepted, was not asked.
    const audio = { profile: { values: { kind: "audio" }, builtIn: new Set<string>() } };
    expect(keysOf({ ...audio, add: { "*": "ask", kind: "accepted" } })).not.toContain(
      "quality.height",
    );
  });

  it("asks under Interactive how cuts are made, which acts once a section is taken", () => {
    expect(keysOf({ add: { "*": "ask" } })).toContain("cut");
  });

  // Bug: every timed kind counted as having a section, so `cut` was asked
  // with no section taken or asked and SponsorBlock not cutting.
  it("asks how cuts are made only with a section taken or asked, or SponsorBlock cutting", () => {
    expect(keysOf({ add: { cut: "ask" } })).toEqual([]);
    expect(keysOf({ add: { cut: "ask", "section.range": { from: 1 } } })).toEqual(["cut"]);
    expect(keysOf({ add: { cut: "ask", "section.range": "ask" } })).toEqual([
      "section.range",
      "cut",
    ]);
    expect(
      keysOf({ add: { cut: "ask", "sponsorBlock.mode": "cut" } }, dash, { sponsorBlock: true }),
    ).toEqual(["cut"]);
  });

  it("offers no machine-translated subtitle track, by its language or its formats", () => {
    const translated = offer(
      [
        picture,
        en,
        { id: "subtitle:en", kind: "subtitle", language: "en" },
        { id: "subtitle:de-mt", kind: "subtitle", language: "de", translated: true },
      ],
      [
        ...dash.formats,
        f("sub-en-vtt", ["subtitle:en"], { container: "vtt" }),
        f("sub-de-mt-vtt", ["subtitle:de-mt"], { container: "vtt" }),
      ],
    );
    const p = plan({ add: { "subtitles.languages": "ask", "extras.subtitles": true } }, translated);
    expect(p.prompts?.[0]?.options?.map((o) => o.value)).toEqual(["auto", ["en"]]);
    const formats = plan({ add: { "quality.formats": "ask" } }, translated).prompts?.find(
      (x) => x.key === "quality.formats",
    );
    const carried = (formats?.options ?? []).flatMap((o) =>
      (o.value as ReadonlyArray<{ parts: ReadonlyArray<string> }>).flatMap((v) => v.parts),
    );
    expect(carried).toContain("subtitle:en");
    expect(carried).not.toContain("subtitle:de-mt");
  });

  // Bug: a switch asked beside its own settings left the settings unasked
  // while the switch's preselection was off, so they took a second question.
  it("asks a switch's settings beside it, as if it were on", () => {
    expect(
      keysOf({ add: { "extras.subtitles": "ask", "subtitles.languages": "ask" } }, subtitled),
    ).toEqual(["extras.subtitles", "subtitles.languages"]);
    expect(
      keysOf({ add: { "embed.subtitles": "ask", "subtitles.languages": "ask" } }, subtitled),
    ).toEqual(["embed.subtitles", "subtitles.languages"]);
    expect(
      keysOf({ add: { "sponsorBlock.mode": "ask", "sponsorBlock.categories": "ask" } }, dash, {
        sponsorBlock: true,
      }),
    ).toEqual(["sponsorBlock.mode", "sponsorBlock.categories"]);
  });

  describe("says which answers a prompt acts under", () => {
    const actsWhile = (l: Draft, o: Offer = dash, k: More = {}) =>
      Object.fromEntries(
        (resolve(layers(l), o, known(k)).prompts ?? []).map((p) => [
          p.key,
          p.actsWhile?.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        ]),
      );
    it("the subtitles' languages while subtitle files or embedding is on, their files' format only with files", () => {
      const l = {
        add: {
          "embed.subtitles": "ask",
          "extras.subtitles": "ask",
          "subtitles.languages": "ask",
          "subtitles.format": "ask",
        },
      };
      expect(actsWhile(l, subtitled)).toEqual({
        "embed.subtitles": undefined,
        "extras.subtitles": undefined,
        "subtitles.languages": [
          [{ choice: "embed.subtitles", values: [true] }],
          [{ choice: "extras.subtitles", values: [true] }],
        ],
        "subtitles.format": [[{ choice: "extras.subtitles", values: [true] }]],
      });
    });
    it("how cuts are made only while a section is taken or SponsorBlock cuts", () => {
      const l = { add: { "sponsorBlock.mode": "ask", "section.range": "ask", cut: "ask" } };
      expect(actsWhile(l, dash, { sponsorBlock: true }).cut).toEqual([
        [{ choice: "section.range" }],
        [{ choice: "sponsorBlock.mode", values: ["cut"] }],
      ]);
    });
    it("a picture's settings only while the kind keeps the picture, SponsorBlock's categories only while it does and the mode reads Mark or Cut", () => {
      const l = {
        add: {
          kind: "ask",
          "quality.height": "ask",
          "sponsorBlock.mode": "ask",
          "sponsorBlock.categories": "ask",
        },
      };
      const moving = { choice: "kind", values: ["as_served", "video", "picture"] };
      expect(actsWhile(l, dash, { sponsorBlock: true })).toEqual({
        kind: undefined,
        "quality.height": [[moving]],
        "sponsorBlock.mode": [[moving]],
        "sponsorBlock.categories": [
          [moving, { choice: "sponsorBlock.mode", values: ["mark", "cut"] }],
        ],
      });
    });
    it("beside the prompts, when each choice it doesn't ask acts: the picture only while the asked kind keeps it, whether or not a layer sets the height, and under no answer when a layer's kind or filter leaves no picture; nothing asked, nothing said", () => {
      const unasked = (l: Draft) =>
        Object.fromEntries(
          (resolve(layers(l), dash, known()).unasked ?? []).map((u) => [u.choice, u.actsWhile]),
        );
      const moving = { choice: "kind", values: ["as_served", "video", "picture"] };
      const asked = { kind: "ask", "quality.formats": "ask" };
      expect(unasked({ add: asked })["quality.height"]).toEqual([[moving]]);
      expect(
        unasked({ profile: { values: { "quality.height": 720 }, builtIn: new Set() }, add: asked })[
          "quality.height"
        ],
      ).toEqual([[moving]]);
      // The kind isn't asked: what the profile sets stands under every answer.
      const audio = unasked({
        profile: { values: { kind: "audio" }, builtIn: new Set() },
        add: { "quality.formats": "ask" },
      });
      expect(audio["quality.height"]).toEqual([]);
      expect(audio["soundTracks"]).toBeUndefined();
      // A filter that leaves only the sound makes audio of any kind that can be made: the
      // picture acts under no answer, as the plan has it.
      const filtered = unasked({
        profile: {
          values: { "filter.media": ["audio"], "quality.height": 720 },
          builtIn: new Set(),
        },
        add: asked,
      });
      expect(filtered["quality.height"]).toEqual([]);
      // Nothing asked, nothing said.
      expect(resolve(layers({}), dash, known()).unasked).toBeUndefined();
    });
    it("a kind left as its automatic suggestion, which the link lacks, is taken as served, so what acts on the sound acts under it", () => {
      // Shows ships the kind video, automatic; the link has sound alone.
      const p = resolve(
        layers({
          add: {
            libraryType: "shows",
            kind: "ask",
            "quality.formats": "ask",
            "embed.cover": "ask",
          },
        }),
        offer([en], [aac]),
        known(),
      );
      expect(p.prompts?.find((x) => x.key === "kind")?.preselected?.value).toBe("video");
      const metAsSuggested = (terms: ReadonlyArray<ReadonlyArray<ActsWhen>> | undefined) =>
        terms === undefined ||
        terms.some((t) => t.every((c) => c.choice !== "kind" || c.values?.includes("video")));
      for (const k of ["quality.formats", "embed.cover"]) {
        const prompt = p.prompts?.find((x) => x.key === k);
        expect(prompt, k).toBeDefined();
        expect(metAsSuggested(prompt?.actsWhile), k).toBe(true);
      }
      expect(metAsSuggested(p.unasked?.find((u) => u.choice === "soundTracks")?.actsWhile)).toBe(
        true,
      );
    });
    it("SponsorBlock only while no section is taken, the chapters with or without one", () => {
      const l = {
        add: { "section.range": "ask", "embed.chapters": "ask", "sponsorBlock.mode": "ask" },
      };
      const whole = [[{ choice: "section.range", values: [null] }]];
      expect(actsWhile(l, dash, { sponsorBlock: true })).toEqual({
        "section.range": undefined,
        // Asked with the part: a part's cut, or SponsorBlock's.
        cut: [[{ choice: "section.range" }], [{ choice: "sponsorBlock.mode", values: ["cut"] }]],
        "embed.chapters": undefined,
        "sponsorBlock.mode": whole,
      });
    });
    it("the whole file and the cut with Split into chapters, on an item with chapters", () => {
      const l = { add: { "split.chapters": "ask", "split.keepWhole": "ask", cut: "ask" } };
      const splitting = [[{ choice: "split.chapters", values: [true] }]];
      const chaptered: Offer = {
        ...dash,
        chapters: [
          { start: 0, title: "Intro" },
          { start: 60_000, title: "Main" },
        ],
      };
      expect(actsWhile(l, chaptered)).toEqual({
        "split.chapters": undefined,
        "split.keepWhole": splitting,
        cut: splitting,
      });
      // With no chapters nothing of it is asked.
      expect(actsWhile(l, dash)).toEqual({});
      // A part asks it only where it overlaps two of them.
      const part = (range: object) => ({ add: { ...l.add, "section.range": range } });
      expect(actsWhile(part({ from: 70_000, to: 90_000 }), chaptered)).toEqual({});
      // (The cut acts on a part whatever Split says.)
      expect(actsWhile(part({ from: 30_000, to: 90_000 }), chaptered)).toEqual({
        "split.chapters": undefined,
        "split.keepWhole": splitting,
        cut: undefined,
      });
    });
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
    });
    it("names in its conditions only prompts asked before it", () => {
      const prompts =
        resolve(layers({ add: { "*": "ask" } }), subtitled, known({ sponsorBlock: true }))
          .prompts ?? [];
      const at = new Map(prompts.map((p, i) => [p.key, i]));
      const conditioned = prompts.flatMap((p, i) =>
        (p.actsWhile ?? []).flat().map((c) => [p.key, c.choice, (at.get(c.choice) ?? i) < i]),
      );
      expect(conditioned.length).toBeGreaterThan(0);
      for (const [key, choice, earlier] of conditioned)
        expect(earlier, `${key} on ${choice}`).toBe(true);
    });
  });

  it("takes the subtitles' languages and sources, not their files' format, to embed alone", () => {
    const embed = { add: { "embed.subtitles": true } };
    expect(choice(embed, "subtitles.languages", subtitled)).toBeDefined();
    expect(choice(embed, "subtitles.sources", subtitled)).toBeDefined();
    expect(choice(embed, "subtitles.format", subtitled)).toBeUndefined();
  });

  it("never asks what a started step read", () => {
    const l = { add: { "*": "ask" }, started: { "quality.height": 1080 } };
    expect(keysOf(l)).not.toContain("quality.height");
    expect(keysOf(l)).toContain("kind");
  });
});

describe("save as new", () => {
  it("keeps what the profile, add and task set, less one-input choices, asks, accepted and the download's own omitted values, never the profile's", () => {
    const l = {
      profile: {
        values: { "quality.height": 1080, kind: "inherit", folder: "/mine" },
        builtIn: new Set(["quality.height"]),
      },
      add: {
        folder: "/x",
        kind: "ask",
        "quality.frameRate": "accepted",
        files: ["picture"],
        "section.range": { from: 1 },
        cut: "exact",
      },
      task: { "container.video": "mkv" },
    };
    // `omit` drops the download's own folder, never the profile's.
    expect(strip(l, undefined, new Set(["folder"]))).toEqual({
      folder: "/mine",
      "quality.height": 1080,
      cut: "exact",
      "container.video": "mkv",
    });
  });

  it("turns exact formats into the rule that picks them", () => {
    const task = {
      "quality.formats": [
        { format: "248", parts: ["picture"] },
        { format: "251-de", parts: ["sound:de"] },
      ],
    };
    expect(strip({ task }, dash)).toEqual({
      "quality.height": 1080,
      "quality.frameRate": 30,
      "quality.codec": "vp9",
      soundTracks: { _tag: "selected", languages: ["de"] },
      "quality.hdr": "auto",
    });
    // An entry's pick from its list's answer, the nearest layer winning.
    const list = [
      { task: "L", values: { "quality.formats": [{ format: "18", parts: ["picture"] }] } },
    ];
    expect(strip({ list }, dash)["quality.height"]).toBe(360);
    expect(strip({ list, task }, dash)["quality.height"]).toBe(1080);
  });

  // Bug: saving ticks all made by people kept the profile's sources, so
  // a profile saying automatic only took other tracks than the ticks.
  it("turns exact subtitle tracks into their languages and who made them", () => {
    const automatic = { values: { "subtitles.sources": "automatic" }, builtIn: new Set<string>() };
    const saved = (tracks: ReadonlyArray<string>) =>
      strip({ profile: automatic, task: { "subtitles.tracks": tracks } }, subtitled);
    expect(saved([enSub.id, enUs.id])).toEqual({
      "subtitles.languages": ["en", "en-US"],
      "subtitles.sources": "uploaded",
    });
    expect(saved([enGb.id, deAuto.id])).toMatchObject({ "subtitles.sources": "automatic" });
    expect(saved([enSub.id, deAuto.id])).toEqual({
      "subtitles.languages": ["en", "de"],
      "subtitles.sources": "both",
    });
    // A track the offer lost still counts, by what its id says.
    expect(saved(["subtitle:ja-x-auto"])).toEqual({
      "subtitles.languages": ["ja"],
      "subtitles.sources": "automatic",
    });
  });

  // Bug: an H.265 pick saved no codec, as `hevc` named none of the
  // preference's values.
  it("saves an H.265 pick's codec as H.265, and under Convert the codec the layers set", () => {
    const hevc = offer([picture], [f("hevc", ["picture"], { height: 1080, videoCodec: "hevc" })]);
    const task = { "quality.formats": [{ format: "hevc", parts: ["picture"] }] };
    expect(strip({ task }, hevc)["quality.codec"]).toBe("h265");
    const tv = { "quality.codec": "av1", "convert.missing": true };
    expect(strip({ add: tv, task }, hevc)).toMatchObject({
      "quality.codec": "av1",
      "convert.missing": true,
    });
    // An older core's `compatible` is H.264 with Convert, over a profile
    // that sets Convert off, as the plan reads it.
    const off = { values: { "convert.missing": false }, builtIn: new Set<string>() };
    expect(
      strip({ profile: off, add: { "quality.codec": "compatible" }, task }, hevc),
    ).toMatchObject({ "quality.codec": "h264", "convert.missing": true });
  });

  // Bug: an HDR pick was saved as `prefer`, an SDR pick as nothing, so a
  // profile's `prefer` stayed for an SDR pick.
  it("saves an SDR pick's HDR as auto, an HDR pick's as prefer", () => {
    const hdr = offer([picture], [f("hdr", ["picture"], { height: 1080, hdr: true })]);
    const sdr = offer([picture], [f("sdr", ["picture"], { height: 1080 })]);
    const profile = { values: { "quality.hdr": "prefer" }, builtIn: new Set<string>() };
    const pick = (format: string) => ({
      "quality.formats": [{ format, parts: ["picture"] }],
    });
    expect(strip({ profile, task: pick("sdr") }, sdr)["quality.hdr"]).toBe("auto");
    expect(strip({ task: pick("hdr") }, hdr)["quality.hdr"]).toBe("prefer");
  });
});

describe("change list", () => {
  it("counts a value that only matches Automatic, never one equal to the profile's or the defaults' own, nor an asked, inherited or one-input choice; the highest own layer gives the value; the folder and duplicates are left out until ticked", () => {
    const baseline = layers({
      profile: {
        values: { "quality.height": 720, "container.video": "mp4" },
        builtIn: new Set(["container.video"]),
      },
      defaults: { "quality.codec": "vp9" },
    });
    const own = {
      add: {
        "quality.height": 720,
        "container.video": "mp4",
        "quality.frameRate": "any",
        folder: "/once",
        duplicates: "skip_present",
        "section.range": { from: 1 },
        "quality.codec": "vp9",
        "quality.hdr": "prefer",
      },
      task: {
        "quality.hdr": "avoid",
        kind: "ask",
        "container.audio": "inherit",
        "quality.height": 720,
      },
    };
    expect(changes(own, baseline, dash, known())).toEqual([
      // Saving Automatic's own value makes it binding.
      {
        choice: "quality.frameRate",
        before: { value: "any", source: "automatic" },
        after: "any",
        from: "quality.frameRate",
        layer: "add",
      },
      {
        choice: "folder",
        before: { value: "downloads", source: "automatic" },
        after: "/once",
        leftOut: true,
        from: "folder",
        layer: "add",
      },
      {
        choice: "duplicates",
        before: { value: "skip_present", source: "automatic" },
        after: "skip_present",
        leftOut: true,
        from: "duplicates",
        layer: "add",
      },
      {
        choice: "quality.hdr",
        before: { value: "auto", source: "automatic" },
        after: "avoid",
        from: "quality.hdr",
        layer: "task",
      },
    ]);
  });

  // An older core's `compatible` is H.264 with Convert on wherever it was
  // stored or sent, so a download's own layer that holds it changes what the
  // baseline gives only where the baseline reads otherwise, and its rows
  // carry the values this core reads, both from the codec the layer stored.
  it("counts a download's own older-core compatible as H.264 with Convert on, against a baseline read the same way", () => {
    const old = { "quality.codec": "compatible" };
    const rows = (own: Draft, baseline: Draft) =>
      changes(own, layers(baseline), dash, known()).map((r) => [
        r.choice,
        r.before.value,
        r.after,
        r.from,
      ]);
    expect(rows({ add: old }, { defaults: old })).toEqual([]);
    expect(rows({ add: old }, {})).toEqual([
      ["quality.codec", "any", "h264", "quality.codec"],
      ["convert.missing", false, true, "quality.codec"],
    ]);
    // A codec named above it meant that codec, unconverted.
    expect(rows({ task: { "quality.codec": "av1" } }, { defaults: old })).toEqual([
      ["quality.codec", "h264", "av1", "quality.codec"],
      ["convert.missing", true, false, "quality.codec"],
    ]);
  });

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
  });

  it("counts exact subtitle tracks by the languages and makers that differ from what the profile alone takes", () => {
    const baseline = layers({
      profile: {
        values: { "extras.subtitles": true, "subtitles.languages": ["en"] },
        builtIn: new Set<string>(),
      },
    });
    const ticked = (tracks: ReadonlyArray<string>) =>
      changes(
        { task: { "subtitles.tracks": tracks } },
        baseline,
        subtitled,
        known({ language: "en-US" }),
      );
    // What the profile alone takes, ticked again: nothing changed.
    expect(ticked([enSub.id, enUs.id])).toEqual([]);
    expect(ticked([enGb.id, deAuto.id])).toEqual([
      {
        choice: "subtitles.languages",
        before: { value: ["en"], source: "set" },
        after: ["en-GB", "de"],
        from: "subtitles.tracks",
        layer: "task",
      },
      {
        choice: "subtitles.sources",
        before: { value: "uploaded_first", source: "automatic" },
        after: "automatic",
        from: "subtitles.tracks",
        layer: "task",
      },
    ]);
  });
});

// A choice that doesn't act under what the download makes keeps its value
// and says why, and counts as no change: 720p stays changed after Audio
// only.
describe("choices that don't act", () => {
  it("keeps a choice the kind doesn't use with its value and why, out of the choices, Arroxy's own value too", () => {
    const p = plan({ add: { kind: "audio", "quality.height": 720 } });
    expect(p.choices["quality.height"]).toBeUndefined();
    expect(p.inactive?.["quality.height"]).toMatchObject({
      choice: { value: 720, layer: "add", source: "set" },
      why: { code: "not_for_kind", params: { kind: "audio" } },
    });
    // Arroxy's own value says why too, so its row reads as a set one does.
    const own = plan({ add: { kind: "audio" } });
    expect(own.choices["quality.height"]).toBeUndefined();
    expect(own.inactive?.["quality.height"]).toMatchObject({
      choice: { source: "automatic" },
      why: { code: "not_for_kind", params: { kind: "audio" } },
    });
    // Back to video, it acts again.
    expect(
      plan({ add: { kind: "video", "quality.height": 720 } }).choices["quality.height"]?.value,
    ).toBe(720);
  });

  it("says which switch or what of the item a setting waits on", () => {
    const why = (l: Draft, key: string, o?: Offer, k?: More) => extra(l, o, k).inactive?.[key]?.why;
    expect(why({ add: { "subtitles.format": "vtt" } }, "subtitles.format")).toEqual({
      code: "needs_choice",
      params: { choice: "extras.subtitles" },
    });
    expect(why({ add: { "subtitles.languages": ["en"] } }, "subtitles.languages")).toEqual({
      code: "subtitles_off",
    });
    expect(why({ add: { "embed.subtitles": true } }, "embed.subtitles", dash)).toEqual({
      code: "no_subtitles",
    });
    const tracks = { "subtitles.languages": ["de"], "subtitles.tracks": [enSub.id] };
    expect(why({ add: { "extras.subtitles": true, ...tracks } }, "subtitles.languages")).toEqual({
      code: "replaced",
      params: { choice: "subtitles.tracks" },
    });
    // With the subtitles off, that is why, tracks or not.
    expect(why({ add: tracks }, "subtitles.languages")).toEqual({ code: "subtitles_off" });
    const covered: More = { item: { site: "youtube", id: "aaaaaaaaaaa" }, sponsorBlock: true };
    const categories = { "sponsorBlock.categories": ["sponsor"] };
    expect(why({ add: categories }, "sponsorBlock.categories", subtitled, covered)).toEqual({
      code: "needs_choice",
      params: { choice: "sponsorBlock.mode" },
    });
    expect(
      why({ add: { "sponsorBlock.mode": "cut" } }, "sponsorBlock.mode", subtitled, {
        item: { site: "vimeo.com", id: "1" },
        sponsorBlock: false,
      }),
    ).toEqual({ code: "not_covered" });
    expect(why({ add: { cut: "exact" } }, "cut")).toEqual({ code: "no_cut" });
    // Convert: a codec it never makes, Convert off, or no picture to convert.
    expect(
      why({ add: { "quality.codec": "vp9", "convert.missing": true } }, "convert.missing"),
    ).toEqual({ code: "no_convert_codec" });
    expect(
      why(
        { add: { "quality.codec": "av1", "convert.missing": false, "convert.quality": "smaller" } },
        "convert.quality",
      ),
    ).toEqual({ code: "needs_choice", params: { choice: "convert.missing" } });
    expect(
      why(
        { add: { kind: "audio", "quality.codec": "h264", "convert.missing": true } },
        "convert.missing",
      ),
    ).toEqual({ code: "not_for_kind", params: { kind: "audio" } });
    expect(why({ add: { kind: "picture", loudness: "tags" } }, "loudness")).toEqual({
      code: "not_for_kind",
      params: { kind: "picture" },
    });
    expect(why({ add: { "cover.shape": "square" } }, "cover.shape")).toEqual({
      code: "not_for_kind",
      params: { kind: "video" },
    });
    expect(
      why({ add: { kind: "audio", "embed.cover": false, "cover.shape": "square" } }, "cover.shape"),
    ).toEqual({ code: "needs_choice", params: { choice: "embed.cover" } });
    // Split: an item without two chapters, or the whole file without Split.
    expect(why({ add: { "split.chapters": true } }, "split.chapters", dash)).toEqual({
      code: "no_chapters",
    });
    expect(why({ add: { "split.keepWhole": true } }, "split.keepWhole")).toEqual({
      code: "needs_choice",
      params: { choice: "split.chapters" },
    });
  });

  it("counts a choice that doesn't act as no change", () => {
    const baseline = layers({
      profile: { values: { "quality.height": 1080 }, builtIn: new Set<string>() },
    });
    const rows = (own: Draft) => changes(own, baseline, dash, known()).map((r) => r.choice);
    expect(rows({ task: { "quality.height": 720 } })).toEqual(["quality.height"]);
    expect(rows({ task: { kind: "audio", "quality.height": 720 } })).toEqual(["kind"]);
    // What the baseline gives a choice it doesn't act under is still what it gives.
    const audio = layers({
      profile: { values: { kind: "audio" }, builtIn: new Set<string>() },
      defaults: { "quality.height": 1080 },
    });
    expect(
      changes({ task: { kind: "video", "quality.height": 1080 } }, audio, dash, known()).map(
        (r) => r.choice,
      ),
    ).toEqual(["kind"]);
  });
});

describe("judging what arrived", () => {
  it("reports a picture below the picked format's", () => {
    expect(judge(dash, "313", { height: 1080, frameRate: 30 })).toEqual({
      picked: "2160p",
      arrived: "1080p",
    });
    expect(judge(dash, "313", { height: 2160, frameRate: 30 })).toBeUndefined();
  });
});

describe("names", () => {
  // The stem Library fits from the plan's rendered name.
  const stemOf = (title: string) => {
    const fitted = fit(plan({}, offer([picture], [f("v", ["picture"])], { title })).name, {
      folder: "/downloads",
      platform: "linux",
    });
    return fitted._tag === "fits" ? fitted.stem : undefined;
  };

  it("replaces what no file system holds", () => {
    expect(stemOf('a/b\\c:d*e?f"g<h>i|j\u0001k')).toBe("a_b_c_d_e_f_g_h_i_j_k");
  });

  it("never starts with a dot", () => {
    expect(stemOf("..hidden")).toBe("hidden");
  });

  it("falls back to untitled", () => {
    expect(stemOf("   ")).toBe("untitled");
  });

  it("fits a file system's 255-byte name limit, keeping 32 for suffixes", () => {
    expect(Buffer.byteLength(stemOf("日".repeat(200)) ?? "")).toBeLessThanOrEqual(255 - 32);
  });

  it("never names a Windows device", () => {
    expect(stemOf("CON")).not.toBe("CON");
  });

  // Bug: the device check took the whole stem, but Windows reserves the
  // part before the first dot, so `nul.txt.mp4` opened the null device.
  it("never names a Windows device before the first dot", () => {
    for (const title of ["nul.txt", "CON.Live", "com1. Intro", "LPT9 .x"])
      expect(stemOf(title)?.split(".")[0]?.trim().toLowerCase(), title).not.toMatch(
        /^(con|prn|aux|nul|com\d|lpt\d)$/,
      );
  });

  // Bug: trailing spaces and dots were trimmed before the byte cut, so a
  // cut stem could end in one, which Windows can't hold.
  it("never ends a cut stem in a space or a dot", () => {
    for (const filler of [" ", ".", ". "])
      for (let n = 190; n < 230; n++) {
        const stem = stemOf(`${"a".repeat(n)}${filler}${"b".repeat(80)}`) ?? "";
        expect(stem, `${n} ${JSON.stringify(filler)}`).not.toMatch(/[. ]$/);
      }
  });
});

// The merge against a plain model of it, over random layers.
describe("the merge, by property", () => {
  // mulberry32: a small seeded generator, so a failure replays from its seed.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pools: { readonly [k: string]: ReadonlyArray<unknown> } = {
    "quality.height": [480, 720, 1080, "any"],
    folder: ["/a", "/b", "/c"],
    kind: ["video", "audio", "as_served"],
    "container.video": ["mp4", "mkv", "auto"],
  };
  const keys = Object.keys(pools);
  const order = ["started", "task", "add", "profile", "type_defaults", "defaults"] as const;
  const sets = (v: unknown) => v !== undefined && v !== "ask" && v !== "inherit";

  it("takes each key from the highest layer that sets it, with its source and beneath", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const one = <A>(xs: ReadonlyArray<A>) => xs[Math.floor(r() * xs.length)]!;
      const layer = () => {
        const o: Record<string, unknown> = {};
        for (const k of keys) {
          const x = r();
          if (x < 0.4) continue;
          o[k] = x < 0.5 ? "ask" : x < 0.55 ? "inherit" : one(pools[k]!);
        }
        return o;
      };
      const type = one(["general", "music", "shows"]);
      const values = Object.fromEntries(order.map((l) => [l, layer()])) as Record<
        (typeof order)[number],
        Record<string, unknown>
      >;
      const builtIn = new Set(keys.filter(() => r() < 0.5));
      const l: Layers = {
        started: values.started,
        task: values.task,
        add: values.add,
        profile: { values: values.profile, builtIn },
        types: { [type]: values.type_defaults, other: { folder: "/never" } },
        defaults: values.defaults,
      };
      const p = resolve(l, undefined, known({ siteType: type }));
      const shipped = shippedFor(type);
      for (const k of keys) {
        const givers = [
          ...order.flatMap((name) =>
            sets(values[name][k])
              ? [
                  {
                    value: values[name][k],
                    layer: name,
                    source: name === "profile" && builtIn.has(k) ? "built_in" : "set",
                  },
                ]
              : [],
          ),
          { value: shipped[k], layer: "shipped", source: "automatic" },
        ];
        const [top] = givers;
        const c = p.choices[k]!;
        const why = `seed ${seed}, ${k}`;
        expect(c.value, why).toEqual(top!.value);
        expect(c.layer, why).toBe(top!.layer);
        const from = givers.slice(1).find((g) => g.value === top!.value);
        expect(c.source, why).toBe(
          top!.layer === "started" ? (from?.source ?? "set") : top!.source,
        );
        // Beneath the highest layer a person wrote: a started value is none.
        const edited = top!.layer === "started" ? 1 : 0;
        expect(c.beneath, why).toEqual(
          givers[edited]!.layer === "shipped" ? undefined : givers[edited + 1],
        );
      }
    }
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

  it("takes the add's language for auto, every regional variant of it", () => {
    expect(languagesOf({}, { language: "en-AU" })).toEqual(["en", "en-US"]);
    expect(languagesOf({}, { language: "de-AT" })).toEqual(["de"]);
    expect(languagesOf({}, {})).toEqual([]);
  });

  it("fetches the format the files are asked in when served, else the one Media converts best", () => {
    const tracks = (format: string) =>
      extra({
        add: {
          "extras.subtitles": true,
          "subtitles.languages": ["en"],
          "subtitles.sources": "both",
          "subtitles.format": format,
        },
      }).subtitles?.tracks.map((t) => [t.language, t.format]);
    expect(tracks("srt")).toEqual([
      ["en", "en-srt"],
      ["en-US", "en-us"],
      ["en-GB", "en-gb-vtt"],
    ]);
    expect(tracks("vtt")?.[0]).toEqual(["en", "en-vtt"]);
  });

  it("gets the tracks in a step of their own, each an optional output", () => {
    const p = extra({
      add: { "extras.subtitles": true, "subtitles.place": "folder", "embed.cover": false },
    });
    expect(p.steps?.map((s) => s.step)).toEqual(["fetch", "subtitles"]);
    expect(p.steps?.[1]).toEqual({
      step: "subtitles",
      main: false,
      wantedBy: ["extras.subtitles"],
      picks: [
        { format: "en-srt", parts: [enSub.id] },
        { format: "en-us", parts: [enUs.id] },
      ],
    });
    expect(p.outputs).toEqual([
      { output: "media", required: true, from: ["fetch"] },
      { output: "subtitles", required: false, part: enSub.id, language: "en", from: ["subtitles"] },
      {
        output: "subtitles",
        required: false,
        part: enUs.id,
        language: "en-US",
        from: ["subtitles"],
      },
    ]);
    expect(p.subtitles).toMatchObject({
      files: true,
      embed: false,
      format: "srt",
      place: "folder",
    });
    // Embedded tracks aren't among the result's parts.
    expect(p.parts).toEqual(["picture", "sound:en"]);
  });

  it("embeds without files, from the same step", () => {
    const p = extra({ add: { "embed.subtitles": true } });
    expect(p.steps?.[1]).toMatchObject({ step: "subtitles", wantedBy: ["embed.subtitles"] });
    expect(p.outputs?.map((o) => o.output)).toEqual(["media"]);
    expect(p.embed?.subtitles).toBe(true);
    const both = extra({ add: { "embed.subtitles": true, "extras.subtitles": true } });
    expect(both.steps?.[1]?.wantedBy).toEqual(["extras.subtitles", "embed.subtitles"]);
  });

  it("says nothing of subtitles for audio, and plans no step when none is wanted", () => {
    const p = extra({ add: { kind: "audio", "extras.subtitles": true } });
    expect(p.choices["extras.subtitles"]).toBeUndefined();
    expect(p.choices["subtitles.languages"]).toBeUndefined();
    expect(p.steps?.map((s) => s.step)).not.toContain("subtitles");
    expect(extra({}).steps?.map((s) => s.step)).not.toContain("subtitles");
    expect(extra({}).subtitles).toBeUndefined();
  });
});

// ARCHITECTURE.md, Questions: the picker's ticks are one input's exact
// subtitle tracks, each that track.
// The formats prompt's sound tiles, as every client shows them and sends
// their formats.
describe("the formats prompt's sound tiles", () => {
  const enS: Part = { id: "sound:en", kind: "sound", language: "en", original: true };
  const deS: Part = { id: "sound:de", kind: "sound", language: "de" };
  const opus = (id: string, part: string, k: number, more: Partial<Format> = {}) =>
    f(id, [part], { audioCodec: "opus", container: "webm", audioBitrate: k * 1000, ...more });
  const aac = (id: string, part: string, k: number, more: Partial<Format> = {}) =>
    f(id, [part], { audioCodec: "aac", container: "m4a", audioBitrate: k * 1000, ...more });
  const dubbed = offer(
    [picture, enS, deS],
    [
      f("v", ["picture"], { height: 1080, videoCodec: "vp9", demoted: 1 }),
      opus("251", "sound:en", 130),
      opus("251-drc", "sound:en", 129, { drc: true }),
      opus("250", "sound:en", 66),
      opus("200-drc", "sound:en", 100, { drc: true }),
      aac("140", "sound:en", 129, { size: 100 }),
      aac("140-copy", "sound:en", 129),
      aac("234", "sound:en", 128, { segmented: true }),
      aac("139", "sound:en", 49, { channels: 1, sampleRate: 22_050 }),
      opus("251-de", "sound:de", 130),
      aac("140-de", "sound:de", 129),
      aac("233-de", "sound:de", 48, { segmented: true }),
    ],
  );
  const tiles = (l: Draft = {}) => {
    const p = plan({ ...l, add: { "quality.formats": "ask", ...l.add } }, dubbed);
    return (p.prompts?.find((x) => x.key === "quality.formats")?.options ?? []).map((o) => ({
      format: (o.value as ReadonlyArray<{ format: string }>)[0]!.format,
      ...o.detail,
    })) as ReadonlyArray<Record<string, unknown>>;
  };
  const ofPart = (ts: ReadonlyArray<Record<string, unknown>>, part: string) =>
    ts.filter((t) => t["part"] === part);

  it("hides streamed copies, folds identical copies and pairs a levelled twin, per track, a levelled copy with no plain one a tile of its own", () => {
    const ts = tiles();
    // A tile's `drc` is its own format's, never its twin's.
    expect(
      ofPart(ts, "sound:en").map((t) => [t["format"], t["twin"], t["copies"], t["drc"]]),
    ).toEqual([
      ["251", "251-drc", undefined, undefined],
      ["250", undefined, undefined, undefined],
      ["140", undefined, ["140", "140-copy"], undefined],
      ["139", undefined, undefined, undefined],
      ["200-drc", undefined, undefined, true],
    ]);
    expect(ofPart(ts, "sound:de").map((t) => t["format"])).toEqual(["251-de", "140-de"]);
    // The picture's formats as before, the site's own ranking left out.
    expect(ts.find((t) => t["format"] === "v")).not.toHaveProperty("demoted");
  });

  it("names what a pick gives each other track: the same codec at the nearest bitrate, else the nearest", () => {
    const en = ofPart(tiles(), "sound:en");
    const othersOf = (format: string) => en.find((t) => t["format"] === format)?.["others"];
    expect(othersOf("250")).toEqual({ "sound:de": { format: "251-de" } });
    expect(othersOf("139")).toEqual({ "sound:de": { format: "140-de" } });
  });

  it("keeps a streamed copy on show while the person or the plan picks it", () => {
    const picked = tiles({
      add: { "*": "ask" },
      task: { "quality.formats": [{ format: "234", parts: ["sound:en"] }] },
    });
    expect(ofPart(picked, "sound:en").map((t) => t["format"])).toContain("234");
  });
});

describe("exact subtitle tracks", () => {
  const files = { "extras.subtitles": true, "subtitles.languages": ["en"] };
  const tracksOf = (p: ReturnType<typeof extra>) => p.subtitles?.tracks.map((t) => t.part);

  it("takes exactly the tracks picked, in place of the languages and sources, as the person's pick", () => {
    const p = extra({ add: { ...files, "subtitles.tracks": [enGb.id, deAuto.id] } });
    expect(tracksOf(p)).toEqual([enGb.id, deAuto.id]);
    expect(p.choices["subtitles.tracks"]?.value).toEqual([enGb.id, deAuto.id]);
    // The resolved view shows the tracks, not the rule they replace.
    expect(p.choices["subtitles.languages"]).toBeUndefined();
    expect(p.choices["subtitles.sources"]).toBeUndefined();
    expect(p.why?.filter((w) => w.kind === "subtitle").map((w) => [w.part, w.by])).toEqual([
      [enGb.id, "id"],
      [deAuto.id, "id"],
    ]);
    expect(p.notices).toEqual([]);
    // Embedded only, and never without a picture.
    const embed = extra({ add: { "embed.subtitles": true, "subtitles.tracks": [deAuto.id] } });
    expect(tracksOf(embed)).toEqual([deAuto.id]);
    const audio = extra({ add: { ...files, kind: "audio", "subtitles.tracks": [deAuto.id] } });
    expect(audio.choices["subtitles.tracks"]).toBeUndefined();
    expect(audio.subtitles).toBeUndefined();
  });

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

  it("fails a subtitles-only download none of whose picked tracks is served, naming them", () => {
    const p = extra({
      add: { kind: "subtitles", "subtitles.tracks": ["subtitle:ja", "subtitle:ko-x-auto"] },
    });
    expect(p.tracksGone).toEqual({
      tracks: [
        { part: "subtitle:ja", language: "ja" },
        { part: "subtitle:ko-x-auto", language: "ko", automatic: true },
      ],
    });
    expect(p.subtitlesMissing).toBeUndefined();
    expect(p.steps).toBeUndefined();
  });

  it("offers each track the item serves to tick, people's first, never a machine translation", () => {
    const prompt = extra({ add: { "*": "ask", "extras.subtitles": true } }).prompts?.find(
      (x) => x.key === "subtitles.tracks",
    );
    expect(prompt?.options?.map((o) => [o.value, o.message, o.detail])).toEqual([
      [[enSub.id], "en", { part: enSub.id, language: "en" }],
      [[enUs.id], "en-US", { part: enUs.id, language: "en-US" }],
      [
        [enGb.id],
        "en-GB, made automatically",
        { part: enGb.id, language: "en-GB", automatic: true },
      ],
      [[deAuto.id], "de, made automatically", { part: deAuto.id, language: "de", automatic: true }],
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

  it("is about one input: a profile never holds it, an entry never reads its list's", () => {
    expect(profileHolds("subtitles.tracks")).toBe(false);
    const entry = forEntry(layers({ task: { "subtitles.tracks": [enSub.id] } }), "L1");
    expect(entry.list?.[0]?.values).toEqual({});
  });
});

describe("the subtitles kind", () => {
  const only = { values: { kind: "subtitles" }, builtIn: new Set(["kind"]) };

  it("makes the tracks the main output, from a main step of their own, once", () => {
    const p = extra({ profile: only, add: { "extras.subtitles": true } });
    expect(p.made).toBe("subtitles");
    expect(p.parts).toEqual([enSub.id, enUs.id].sort());
    expect(p.steps).toEqual([
      {
        step: "subtitles",
        main: true,
        wantedBy: [],
        picks: [
          { format: "en-srt", parts: [enSub.id] },
          { format: "en-us", parts: [enUs.id] },
        ],
      },
    ]);
    expect(p.outputs).toEqual([{ output: "media", required: true, from: ["subtitles"] }]);
    expect(p.subtitles).toMatchObject({ files: true, embed: false });
    expect(p.choices["extras.subtitles"]).toBeUndefined();
    expect(p.choices["quality.height"]).toBeUndefined();
    expect(p.embed).toBeUndefined();
  });

  it("fails when the item has subtitles but none in its languages, naming those offered", () => {
    const p = extra({ profile: only, add: { "subtitles.languages": ["ja"] } });
    expect(p.subtitlesMissing).toEqual({ offered: ["en", "en-US", "en-GB", "de"] });
    expect(p.steps).toBeUndefined();
  });

  // The languages offered are those the sources asked serve, so taking
  // them takes tracks rather than failing again.
  it("names the languages offered from the sources asked", () => {
    const missing = (sources: string) =>
      extra({
        profile: only,
        add: { "subtitles.languages": ["ja"], "subtitles.sources": sources },
      }).subtitlesMissing;
    expect(missing("uploaded")).toEqual({ offered: ["en", "en-US"] });
    expect(missing("automatic")).toEqual({ offered: ["en-GB", "de"] });
    expect(missing("both")).toEqual({ offered: ["en", "en-US", "en-GB", "de"] });
    const taken = extra({
      profile: only,
      add: { "subtitles.languages": ["en-GB", "de"], "subtitles.sources": "automatic" },
    });
    expect(taken.subtitlesMissing).toBeUndefined();
    expect(taken.subtitles?.tracks.map((t) => t.language)).toEqual(["en-GB", "de"]);
  });

  it("takes what it can with a notice when only some languages are served", () => {
    const p = extra({ profile: only, add: { "subtitles.languages": ["de", "ja"] } });
    expect(p.subtitlesMissing).toBeUndefined();
    expect(p.subtitles?.tracks.map((t) => t.language)).toEqual(["de"]);
    expect(p.notices).toContainEqual({ code: "subtitles_missing", params: { languages: ["ja"] } });
  });

  it("is the wrong kind for an item with no subtitles, or only machine translations", () => {
    expect(extra({ profile: only }, dash).wrongKind).toEqual({
      kind: "subtitles",
      has: ["video", "audio", "picture"],
    });
    const translated = { ...dash, parts: [...dash.parts, frMt] };
    expect(extra({ profile: only }, translated).wrongKind?.kind).toBe("subtitles");
  });
});

describe("the cover's shape", () => {
  it("crops an audio file's cover square under Music and Podcasts or where your defaults say square, and leaves General's, a video's, a picture-only file's, one a profile sets As served and one not embedded as served", () => {
    const squareOf = (l: Draft) => extra(l).embed?.square;
    expect(squareOf({ add: { libraryType: "music" } })).toBe(true);
    expect(squareOf({ add: { libraryType: "podcasts" } })).toBe(true);
    expect(squareOf({ add: { kind: "audio" } })).toBeUndefined();
    expect(squareOf({ add: { libraryType: "music", kind: "video" } })).toBeUndefined();
    expect(squareOf({ add: { libraryType: "music", kind: "picture" } })).toBeUndefined();
    expect(
      squareOf({
        profile: { values: { "cover.shape": "served" }, builtIn: new Set<string>() },
        add: { libraryType: "music" },
      }),
    ).toBeUndefined();
    expect(squareOf({ add: { libraryType: "music", "embed.cover": false } })).toBeUndefined();
    // Set in your defaults, square crops a General audio file's cover too.
    expect(squareOf({ defaults: { "cover.shape": "square" }, add: { kind: "audio" } })).toBe(true);
  });
});

describe("splitting into chapters", () => {
  const splitOf = (l: Draft, o?: Offer) => extra(l, o).split;
  it("splits an item with chapters on the cut choice, with the whole file and the chapters as tracks where a layer or the type says", () => {
    const set = { values: { "split.chapters": true }, builtIn: new Set<string>() };
    expect(splitOf({ profile: set })).toEqual({
      keepWhole: false,
      tracks: false,
      cut: "keyframes",
    });
    expect(
      splitOf({ defaults: { "split.keepWhole": true, cut: "exact" }, profile: set })?.keepWhole,
    ).toBe(true);
    expect(splitOf({ defaults: { cut: "exact" }, profile: set })?.cut).toBe("exact");
    expect(splitOf({ profile: set, add: { libraryType: "music" } })?.tracks).toBe(true);
    expect(splitOf({ profile: set, add: { libraryType: "courses" } })?.tracks).toBe(true);
    expect(splitOf({ profile: set, add: { libraryType: "shows" } })?.tracks).toBe(false);
    // Off as shipped, and nothing to split without two chapters.
    expect(splitOf({})).toBeUndefined();
    expect(splitOf({ profile: set }, dash)).toBeUndefined();
  });

  // The chapters are those the part overlaps: Intro is 0 to 60 s of the
  // item, Main the rest.
  it("splits a part only when it overlaps two chapters, and says it has none otherwise", () => {
    const set = { values: { "split.chapters": true }, builtIn: new Set<string>() };
    const within = { "section.range": { from: 70_000, to: 90_000 } };
    const across = { "section.range": { from: 30_000, to: 90_000 } };
    expect(splitOf({ profile: set, add: within })).toBeUndefined();
    expect(extra({ profile: set, add: within }).inactive?.["split.chapters"]?.why).toEqual({
      code: "no_chapters",
    });
    expect(splitOf({ profile: set, add: across })).toBeDefined();
    expect(extra({ profile: set, add: across }).choices["split.chapters"]).toMatchObject({
      value: true,
    });
  });
});

describe("even loudness", () => {
  it("tags a download's sound under Music, and evens a video's sound or adjusts it where a layer says, never a picture-only file's", () => {
    const loudnessOf = (l: Draft) => extra(l).loudness;
    expect(loudnessOf({ add: { libraryType: "music" } })).toBe("tags");
    expect(loudnessOf({ add: { kind: "audio" } })).toBeUndefined();
    expect(loudnessOf({ defaults: { loudness: "adjust" } })).toBe("adjust");
    expect(
      loudnessOf({
        profile: { values: { loudness: "off" }, builtIn: new Set<string>() },
        add: { libraryType: "music" },
      }),
    ).toBeUndefined();
    expect(loudnessOf({ add: { kind: "picture", loudness: "tags" } })).toBeUndefined();
  });
});

describe("thumbnail, description and NFO", () => {
  it("gets the best thumbnail in a step of its own, for the file and the cover", () => {
    // The cover is embedded by default (General's), so the step serves it.
    const p = extra({});
    expect(p.thumbnail).toBe("best");
    expect(p.steps?.map((s) => s.step)).toEqual(["fetch", "thumbnail"]);
    expect(p.steps?.[1]).toEqual({
      step: "thumbnail",
      main: false,
      wantedBy: ["embed.cover"],
      thumbnail: "best",
    });
    expect(p.embed).toEqual({ subtitles: false, chapters: true, tags: true, cover: true });
    const file = extra({ add: { "extras.thumbnail": true } });
    expect(file.steps?.[1]?.wantedBy).toEqual(["extras.thumbnail", "embed.cover"]);
    expect(file.outputs).toContainEqual({
      output: "thumbnail",
      required: false,
      from: ["thumbnail"],
    });
  });

  it("plans no thumbnail step for an item without thumbnails, nor a cover", () => {
    const p = extra({ add: { "extras.thumbnail": true } }, dash);
    expect(p.steps?.map((s) => s.step)).toEqual(["fetch"]);
    expect(p.embed?.cover).toBe(false);
    expect(p.thumbnail).toBeUndefined();
  });

  it("writes the description and NFO from the offer, with no step", () => {
    const p = extra({
      add: { "extras.description": true, "extras.nfo": true, "embed.cover": false },
    });
    expect(p.steps?.map((s) => s.step)).toEqual(["fetch"]);
    expect(p.outputs).toEqual([
      { output: "media", required: true, from: ["fetch"] },
      { output: "description", required: false, from: [] },
      { output: "metadata", required: false, from: [] },
    ]);
    // An item with no description has none to write.
    expect(
      extra({ add: { "extras.description": true } }, dash).outputs?.map((o) => o.output),
    ).toEqual(["media"]);
  });

  it("embeds chapters only when the item has some, and tags and the cover for audio too", () => {
    expect(extra({}, dash).embed).toEqual({
      subtitles: false,
      chapters: false,
      tags: true,
      cover: false,
    });
    const a = extra({ add: { kind: "audio" } });
    expect(a.embed).toEqual({ subtitles: false, chapters: true, tags: true, cover: true });
    expect(extra({ add: { "embed.chapters": false, "embed.tags": false } }).embed).toMatchObject({
      chapters: false,
      tags: false,
    });
  });
});

describe("SponsorBlock", () => {
  const covered: More = { item: { site: "youtube", id: "aaaaaaaaaaa" }, sponsorBlock: true };
  const sb = { add: { "sponsorBlock.mode": "cut" } };

  it("gets the segments in a step of its own on a site it covers", () => {
    const p = extra(sb, subtitled, covered);
    expect(p.sponsorBlock).toEqual({
      mode: "cut",
      categories: ["sponsor", "selfpromo"],
      cut: "keyframes",
    });
    expect(p.steps?.at(-1)).toEqual({
      step: "segments",
      main: false,
      wantedBy: ["sponsorBlock.mode"],
      categories: ["sponsor", "selfpromo"],
    });
    expect(p.choices["sponsorBlock.mode"]?.value).toBe("cut");
  });

  // One cut choice for every cut.
  it("cuts the segments out as the cut choice says, which only cutting them reads", () => {
    const exact = extra({ add: { ...sb.add, cut: "exact" } }, subtitled, covered);
    expect(exact.sponsorBlock?.cut).toBe("exact");
    expect(exact.choices["cut"]?.value).toBe("exact");
    const marked = extra(
      { add: { "sponsorBlock.mode": "mark", cut: "exact" } },
      subtitled,
      covered,
    );
    expect(marked.sponsorBlock).not.toHaveProperty("cut");
    expect(marked.choices["cut"]).toBeUndefined();
  });

  it("is silent elsewhere, for audio, and on a section", () => {
    const steps = (l: Draft, k: More) => extra(l, subtitled, k).steps?.map((s) => s.step);
    for (const [l, k] of [
      [sb, { item: { site: "vimeo.com", id: "1" }, sponsorBlock: false }],
      [{ add: { ...sb.add, kind: "audio" } }, covered],
      [{ add: { ...sb.add, "section.range": { from: 1000 } } }, covered],
    ] as const) {
      const p = extra(l, subtitled, k);
      expect(p.choices["sponsorBlock.mode"]).toBeUndefined();
      expect(p.sponsorBlock).toBeUndefined();
      expect(steps(l, k)).not.toContain("segments");
    }
    // Off, or with no category, there is nothing to get.
    expect(steps({}, covered)).not.toContain("segments");
    expect(steps({ add: { ...sb.add, "sponsorBlock.categories": [] } }, covered)).not.toContain(
      "segments",
    );
  });
});

describe("sections", () => {
  it("asks the fetch for the range, clamped to the item's length, and the chapters it covers", () => {
    const p = extra(
      { add: { "section.range": { from: 30_000, to: 900_000 }, cut: "exact" } },
      {
        ...subtitled,
        formats: [
          f("137", ["picture"], { height: 1080, videoCodec: "h264", container: "mp4" }),
          aac,
        ],
      },
    );
    expect(p.section).toEqual({ from: 30_000, to: 600_000, cut: "exact" });
    expect(p.steps?.[0]).toMatchObject({ step: "fetch", range: { from: 30_000, to: 600_000 } });
    expect(p.choices["embed.chapters"]).toMatchObject({ value: true });
    expect(p.embed?.chapters).toBe(true);
  });

  it("fails a section that starts past the item's end, naming its length", () => {
    const p = extra({ add: { "section.range": { from: 600_000, to: 700_000 } } });
    expect(p.sectionPastEnd).toEqual({ duration: 600_000 });
    expect(p.steps).toBeUndefined();
    expect(extra({ add: { "section.range": { from: 599_000 } } }).sectionPastEnd).toBeUndefined();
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
    const indexed = f("hls-720", ["picture"], { height: 720, videoCodec: "h264", segmented: true });
    const plain = f("mp4-1080", ["picture"], {
      height: 1080,
      videoCodec: "h264",
      container: "mp4",
      noPart: "no_index",
    });
    const part = { "section.range": { from: 30_000, to: 60_000 } };
    const picked = (l: Draft, formats: ReadonlyArray<Format>) =>
      extra(l, { ...offer([picture, en], formats), duration: 600_000 });

    it("takes the best format that has an index for a part, and the best of all without one", () => {
      const both = [plain, indexed, sound];
      expect(picked({ add: part }, both).picks?.map((p) => p.format)).toEqual(["hls-720", "140"]);
      expect(picked({}, both).picks?.map((p) => p.format)).toEqual(["mp4-1080", "140"]);
    });

    it("leaves out a track only such formats carry, and plans the part from the rest", () => {
      const und: Part = { id: "sound:und", kind: "sound" };
      const hls = f("hls", ["picture", "sound:en"], {
        height: 720,
        videoCodec: "h264",
        audioCodec: "aac",
        segmented: true,
      });
      const progressive = f("prog", ["picture", "sound:und"], {
        height: 1080,
        videoCodec: "h264",
        audioCodec: "aac",
        container: "mp4",
        noPart: "no_index",
      });
      const p = extra(
        { add: part },
        { ...offer([picture, en, und], [progressive, hls]), duration: 600_000 },
      );
      expect(p.refused).toBeUndefined();
      expect(p.picks?.map((x) => x.format)).toEqual(["hls"]);
    });

    it("refuses a part that only such formats can make, with the reason", () => {
      const p = picked({ add: part }, [plain, sound]);
      expect(p.refused?.["section.range"]).toEqual({
        code: "no_part_format",
        params: { reason: "no_index" },
      });
      expect(picked({}, [plain, sound]).refused).toBeUndefined();
    });
  });

  // A part's files are cut from one keyframe and say where they start, so
  // any container takes a part, a separate sound included: the whole is
  // never fetched to cut it.
  it("asks the fetch for the range whatever the containers of the files it makes", () => {
    const rangeOf = (formats: ReadonlyArray<Format>) =>
      extra(
        { add: { "section.range": { from: 30_000, to: 60_000 } } },
        { ...offer([picture, en], formats), duration: 600_000 },
      ).steps?.[0];
    const webm = { container: "webm" } as const;
    const vp9 = f("248", ["picture"], { height: 1080, videoCodec: "vp9", ...webm });
    const avc = f("137", ["picture"], { height: 1080, videoCodec: "h264", container: "mp4" });
    const sound = f("251", ["sound:en"], { audioCodec: "opus", ...webm });
    const both = f("43", ["picture", "sound:en"], {
      videoCodec: "vp8",
      audioCodec: "vorbis",
      ...webm,
    });
    expect(rangeOf([vp9, sound])).toMatchObject({ range: { from: 30_000, to: 60_000 } });
    expect(rangeOf([avc, sound])).toMatchObject({ range: { from: 30_000, to: 60_000 } });
    expect(rangeOf([both])).toMatchObject({ range: { from: 30_000, to: 60_000 } });
  });

  it("cuts on keyframes unless asked, and says nothing of the cut without a range", () => {
    expect(extra({ add: { "section.range": { to: 5000 } } }).section).toEqual({
      to: 5000,
      cut: "keyframes",
    });
    const p = extra({});
    expect(p.section).toBeUndefined();
    expect(p.choices["cut"]).toBeUndefined();
    expect(p.steps?.[0]).not.toHaveProperty("range");
  });
});

// What an answer's picks come to, which every client shows as Picked.
describe("the size of the picks", () => {
  const sub1 = sub("en");
  const sized = (pictureFormat: Partial<Format>, sound: Partial<Format>): Offer => ({
    ...offer(
      [picture, en, sub1],
      [
        f("v", ["picture"], { height: 1080, ...pictureFormat }),
        f("a", ["sound:en"], { audioCodec: "opus", ...sound }),
        f("s", [sub1.id], { container: "srt", size: 7 }),
      ],
    ),
    duration: 600_000,
  });
  const files = { add: { "extras.subtitles": true, "subtitles.languages": ["en"] } };

  it("adds up the picture, the sound and the subtitles as the site sizes them", () => {
    expect(plan(files, sized({ size: 1000 }, { size: 200 })).size).toEqual({ bytes: 1207 });
    // A site's estimate makes the whole an estimate.
    expect(plan(files, sized({ size: 1000 }, { sizeApprox: 200 })).size).toEqual({
      bytes: 1207,
      estimate: true,
    });
    // A picture with no size: at least the rest.
    expect(plan(files, sized({}, { size: 200 })).size).toEqual({ bytes: 207, partial: true });
    // One format carrying both counts once.
    const muxed = offer([picture, en], [f("18", ["picture", "sound:en"], { size: 500 })]);
    expect(plan({}, muxed).size).toEqual({ bytes: 500 });
  });

  it("estimates a part from each format's bitrate over its length, else its size's share", () => {
    const p = plan(
      { add: { "section.range": { from: 60_000, to: 360_000 } } },
      sized({ size: 1000, bitrate: 8000 }, { size: 200 }),
    );
    // 300 s of 8 kbit/s, and half the sound's 200 bytes.
    expect(p.size).toEqual({ bytes: 300_000 + 100, estimate: true });
    // With no length known, the whole, as at most.
    const { duration: _, ...untimed } = sized({ size: 1000 }, { size: 200 });
    expect(plan({ add: { "section.range": { from: 0, to: 60_000 } } }, untimed).size).toEqual({
      bytes: 1200,
      estimate: true,
    });
  });

  it("sizes a subtitles-only download by its tracks", () => {
    expect(
      plan({ add: { kind: "subtitles", "subtitles.languages": ["en"] } }, sized({}, {})).size,
    ).toEqual({
      bytes: 7,
    });
  });
});

describe("ending early", () => {
  const running =
    (...steps: ReadonlyArray<StepName | "pass">) =>
    (s: StepName | "pass") =>
      steps.includes(s);

  it("stops an extra's step that only the choice turned off wants", () => {
    const p = extra({
      add: { "extras.subtitles": true, "embed.cover": false, "extras.thumbnail": true },
    });
    expect(endsEarly(p, "extras.subtitles", running("subtitles"))).toEqual({
      code: "stops_step",
      step: "subtitles",
    });
    expect(endsEarly(p, "extras.thumbnail", running("thumbnail"))).toEqual({
      code: "stops_step",
      step: "thumbnail",
    });
    // Not running: nothing to stop; the first-reader rule applies.
    expect(endsEarly(p, "extras.subtitles", running("fetch"))).toBeUndefined();
  });

  it("drops only the delivery while another choice still wants the step", () => {
    const p = extra({ add: { "extras.thumbnail": true } });
    expect(endsEarly(p, "extras.thumbnail", running("thumbnail"))).toEqual({ code: "changes_now" });
    // Turning embedding off stops a step that only feeds it.
    const cover = extra({});
    expect(endsEarly(cover, "embed.cover", running("thumbnail"))).toEqual({
      code: "stops_step",
      step: "thumbnail",
    });
  });

  it("refuses to turn off what a running pass makes", () => {
    const p = extra({ add: { "embed.subtitles": true } });
    expect(endsEarly(p, "embed.subtitles", running("pass"))).toEqual({ code: "fixed" });
    expect(endsEarly(p, "embed.cover", running("pass"))).toEqual({ code: "fixed" });
    expect(endsEarly(p, "extras.nfo", running("pass"))).toBeUndefined();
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
const away = (filter: string) => ({
  _tag: "turned_away",
  code: "filter",
  params: { filter },
  about: aboutEntry.has(filter) ? "entry" : "item",
});

describe("an entry's layers", () => {
  // Each layer whole, every ask read as its preselection,
  // the choices about one input unset, under a task layer of its own.
  const listTask: Layers = {
    profile: {
      values: { kind: "video", "quality.height": "ask" },
      builtIn: new Set(["kind"]),
    },
    defaults: { "quality.height": 480, "subtitles.languages": "ask" },
    types: { general: { "extras.nfo": "ask", "extras.thumbnail": true } },
    add: {
      "*": "ask",
      folder: "/media/lists",
      "quality.formats": [{ format: "137", parts: ["picture"] }],
      "section.range": { from: 1000 },
      files: ["picture"],
    },
    task: { order: "reversed", folder: "/media/list", "quality.frameRate": 30 },
    started: { "quality.frameRate": 60 },
  };
  const entry = forEntry(listTask, "L1");

  it("never asks, and every ask stands as what the layers below it give", () => {
    const p = resolve(entry, dash, known());
    expect(p.interactive).toBeUndefined();
    expect(p.prompts).toEqual([]);
    expect(Object.values(p.choices).filter((c) => c.asked !== undefined)).toEqual([]);
    expect(p.choices["quality.height"]).toMatchObject({ value: 480, layer: "defaults" });
  });

  it("keeps a built-in profile's own values built-in, so a built-in kind still binds", () => {
    expect(resolve(entry, dash, known()).kind).toEqual({
      value: "video",
      layer: "profile",
      source: "built_in",
    });
  });

  it("reads no choice about one input, nor what the list task's started steps read", () => {
    const p = resolve(entry, dash, known());
    expect(p.formats).toEqual([]);
    expect(p.section).toBeUndefined();
    expect(p.choices["quality.frameRate"]).toMatchObject({ value: 30 });
    expect(entry.task).toBeUndefined();
    expect(entry.started).toBeUndefined();
  });

  it("reads the list task's own layer as `list`, named by that task, between add and task", () => {
    const p = resolve(entry, dash, known());
    expect(p.choices["quality.frameRate"]).toMatchObject({
      layer: "list",
      listTask: "L1",
      source: "set",
    });
    expect(p.choices["folder"]).toMatchObject({ value: "/media/list", layer: "list" });
    expect(p.choices["folder"]?.beneath).toMatchObject({ value: "/media/lists", layer: "add" });
    const own = resolve({ ...entry, task: { "quality.frameRate": 24 } }, dash, known());
    expect(own.choices["quality.frameRate"]).toMatchObject({ value: 24, layer: "task" });
    expect(own.choices["quality.frameRate"]?.beneath).toEqual({
      value: 30,
      layer: "list",
      listTask: "L1",
      source: "set",
    });
  });

  it("gives each nested list task its own list layer, the inner one on top", () => {
    const inner = forEntry({ ...entry, task: { "quality.frameRate": 25, folder: "/x" } }, "L2");
    expect(inner.list?.map((l) => l.task)).toEqual(["L1", "L2"]);
    const p = resolve(inner, dash, known());
    expect(p.choices["quality.frameRate"]).toMatchObject({ value: 25, listTask: "L2" });
    expect(p.choices["order"]).toBeUndefined(); // nothing reads it on an item
    expect(resolve(inner, undefined, known()).choices["order"]).toMatchObject({
      value: "reversed",
      layer: "list",
      listTask: "L1",
    });
  });

  it("has no list layer when its list's task has no layer of its own", () => {
    const { task: _task, ...onlyTask } = listTask;
    expect(forEntry(onlyTask, "L1").list).toBeUndefined();
  });
});

describe("a list's own plan", () => {
  it("makes nothing itself and fails nothing, even under a binding kind", () => {
    const p = resolve(layers({ add: { kind: "audio" } }), playlist, known());
    expect(p.wrongKind).toBeUndefined();
    expect(p.steps).toBeUndefined();
  });

  // Automatic, entries download in list order.
  it("downloads a list's entries in list order unless a layer reverses it", () => {
    expect(reversed(walkOf())).toBe(false);
    expect(reversed(walkOf({ add: { order: "reversed" } }))).toBe(true);
    expect(reversed(walkOf({ defaults: { order: "reversed" }, add: { order: "list" } }))).toBe(
      false,
    );
    expect(walkOf()["order"]).toMatchObject({ value: "list", source: "automatic" });
    expect(walkOf({ add: { order: "reversed" } })["order"]).toMatchObject({
      value: "reversed",
      source: "set",
    });
  });

  it("leaves what a walk reads out of an item's plan", () => {
    const p = plan({ add: { howMany: 5, "filter.title": { matches: ["a"] } } });
    for (const k of ["howMany", "order", "filter.tab", "filter.title"])
      expect(p.choices[k], k).toBeUndefined();
  });

  it("never asks what a walk reads as an item's prompt", () => {
    const p = plan({ add: { howMany: "ask", order: "ask", "filter.tab": "ask" } });
    expect(p.prompts).toEqual([]);
  });
});

describe("item or list", () => {
  // ARCHITECTURE.md, Questions: Automatic, a link naming both takes the item.
  it("takes the list of a link naming a list, or naming both with the list picked", () => {
    const takes = (l: Draft, names?: "item" | "list" | "both") =>
      takesList(
        resolve(layers(l), undefined, known(names === undefined ? {} : { names })).choices,
        names,
      );
    expect(takes({}, "list")).toBe(true);
    expect(takes({}, "both")).toBe(false);
    expect(takes({ add: { itemOrList: "list" } }, "both")).toBe(true);
    expect(takes({ add: { itemOrList: "item" } }, "both")).toBe(false);
    expect(takes({ add: { itemOrList: "list" } }, "item")).toBe(false);
    expect(takes({ add: { itemOrList: "list" } })).toBe(false);
    // Asked, it is its preselection until the answer sets it.
    expect(takes({ defaults: { itemOrList: "list" }, add: { itemOrList: "ask" } }, "both")).toBe(
      true,
    );
  });

  it("acts only on a link that names both, or one recognize couldn't tell", () => {
    const l = { add: { itemOrList: "list" } };
    expect(choice(l, "itemOrList")).toMatchObject({ value: "list" });
    expect(choice(l, "itemOrList", undefined, { names: "both" })).toMatchObject({
      value: "list",
      step: "probe",
    });
    expect(choice(l, "itemOrList", undefined, { names: "item" })).toBeUndefined();
    expect(choice(l, "itemOrList", undefined, { names: "list" })).toBeUndefined();
  });

  // ARCHITECTURE.md, Questions: its answer decides what the probe gets.
  it("is asked before the probe, with the item and the list to pick from", () => {
    const p = resolve(layers({ add: { itemOrList: "ask" } }), undefined, known({ names: "both" }));
    expect(p.prompts).toEqual([
      {
        key: "itemOrList",
        options: choiceOptions["itemOrList"],
        why: { code: "layer", params: { layer: "add" } },
        step: "probe",
      },
    ]);
    expect(p.prompts?.[0]?.options?.map((o) => o.value)).toEqual(["item", "list"]);
    expect(p.choices["itemOrList"]?.asked).toMatchObject({ layer: "add" });
  });
});

describe("screening an entry", () => {
  it("keeps every entry when no filter is set", () => {
    expect(screen(row({ title: "Anything", duration: 1 }), walkOf())).toEqual(kept);
  });

  // A range "51 to 100" keeps both ends, and every bound is inclusive alike,
  // days too, as yt-dlp's own date bounds are.  Titles match as text with
  // case and width folded.  A past stream's recording is no live entry,
  // whether the listing or an offer says so.
  it.each([
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 60_000 }, true],
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 600_000 }, true],
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 59_999 }, false],
    ["filter.duration", { min: 60_000, max: 600_000 }, { duration: 600_001 }, false],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2026-01-01" }, true],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2026-01-31" }, true],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2025-12-31" }, false],
    ["filter.date", { after: "2026-01-01", before: "2026-01-31" }, { date: "2026-02-01" }, false],
    ["filter.views", { min: 1000 }, { views: 1000 }, true],
    ["filter.views", { min: 1000 }, { views: 999 }, false],
    ["filter.views", { max: 10 }, { views: 11 }, false],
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
    ["filter.live", "only", { live: "was_live" }, false],
    ["filter.live", "exclude", { live: "upcoming" }, false],
    ["filter.live", "only", { live: "live" }, true],
    ["filter.live", "include", { live: "live" }, true],
  ] as const)("%s %j: %j kept is %s", (key, value, fields, keeps) => {
    expect(screen(row(fields), walkOf({ add: { [key]: value } }))).toEqual(
      keeps ? kept : away(key),
    );
  });

  it("probes an entry its listing can't judge, and judges it by the offer once probed", () => {
    const choices = walkOf({ add: { "filter.duration": { min: 60_000 } } });
    expect(screen(row(), choices)).toEqual({ _tag: "probe", fields: ["duration"] });
    const short = { ...dash, duration: 30_000 };
    expect(screen(row({ offer: short }), choices)).toEqual(away("filter.duration"));
    expect(screen(row({ offer: { ...dash, duration: 90_000 } }), choices)).toEqual(kept);
  });

  it("asks one probe for every field it lacks", () => {
    const choices = walkOf({
      add: {
        "filter.date": { after: "2026-01-01" },
        "filter.title": { excludes: ["x"] },
        "filter.live": "only",
      },
    });
    expect(screen(row(), choices)).toEqual({ _tag: "probe", fields: ["title", "date", "live"] });
  });

  it("turns an entry away by what it knows before probing for what it lacks", () => {
    const choices = walkOf({
      add: { "filter.title": { excludes: ["x"] }, "filter.live": "exclude" },
    });
    expect(screen(row({ live: "live" }), choices)).toEqual(away("filter.live"));
  });

  it("probes for nothing the site already filtered", () => {
    const choices = walkOf({ add: { "filter.date": { after: "2026-01-01" } } });
    expect(screen(row(), choices, ["date"])).toEqual(kept);
    expect(screen(row({ date: "2025-01-01" }), choices, ["date"])).toEqual(away("filter.date"));
  });

  it("keeps what neither the listing nor an offer says, never guessing", () => {
    const views = walkOf({ add: { "filter.views": { min: 1000 } } });
    expect(screen(row(), views)).toEqual(kept);
    const date = walkOf({ add: { "filter.date": { after: "2026-01-01" } } });
    expect(screen(row({ offer: dash }), date)).toEqual(kept);
  });

  it("judges live by the offer's mark once probed, the listing showing none", () => {
    const exclude = walkOf({ add: { "filter.live": "exclude" } });
    const only = walkOf({ add: { "filter.live": "only" } });
    const premiere = { ...dash, live: "premiere" as const };
    expect(screen(row({ offer: dash }), exclude)).toEqual(kept);
    expect(screen(row({ offer: premiere }), exclude)).toEqual(away("filter.live"));
    expect(screen(row({ offer: dash }), only)).toEqual(away("filter.live"));
    expect(screen(row({ offer: premiere }), only)).toEqual(kept);
  });

  // A binding kind turns away an entry whose item has none
  // of its parts; an Automatic one keeps every entry and steers.
  it("turns away under a binding kind an item without its parts, once probed", () => {
    const choices = walkOf({ add: { kind: "audio" } });
    expect(screen(row(), choices)).toEqual({ _tag: "probe", fields: ["kind"] });
    const images = offer([{ id: "image:1", kind: "image" }], []);
    expect(screen(row({ offer: images }), choices)).toEqual({
      _tag: "turned_away",
      code: "wrong_kind",
      params: { kind: "audio", has: ["images"] },
      about: "item",
    });
    expect(screen(row({ offer: dash }), choices)).toEqual(kept);
  });

  // A post's video row says what it holds, so kind images turns it
  // away with no entry probe, and a video's kind keeps it.
  it("judges a binding kind by the part kinds a row's listing says its item holds", () => {
    const video = row({ holds: ["picture", "sound"] });
    expect(screen(video, walkOf({ add: { kind: "images" } }))).toEqual({
      _tag: "turned_away",
      code: "wrong_kind",
      params: { kind: "images", has: ["video", "audio", "picture"] },
      about: "item",
    });
    expect(screen(video, walkOf({ add: { kind: "video" } }))).toEqual(kept);
    // An offer, once one came, judges it rather than the listing.
    const images = offer([{ id: "image:1", kind: "image" }], []);
    expect(
      screen(
        row({ holds: ["picture", "sound"], offer: images }),
        walkOf({ add: { kind: "images" } }),
      ),
    ).toEqual(kept);
    // A GIF, a picture alone, has no sound to keep.
    expect(screen(row({ holds: ["picture"] }), walkOf({ add: { kind: "audio" } }))).toMatchObject({
      _tag: "turned_away",
      code: "wrong_kind",
    });
  });

  it("keeps every entry under an Automatic kind, probing for none", () => {
    const images = offer([{ id: "image:1", kind: "image" }], []);
    const music = walkOf({}, { siteType: "music" }); // Music ships audio
    expect(music["kind"]).toMatchObject({ value: "audio", source: "automatic" });
    expect(screen(row(), music)).toEqual(kept);
    expect(screen(row({ offer: images }), music)).toEqual(kept);
  });

  it("binds a built-in profile's kind as a set one does", () => {
    const choices = walkOf({ profile: { values: { kind: "audio" }, builtIn: new Set(["kind"]) } });
    expect(screen(row(), choices)).toEqual({ _tag: "probe", fields: ["kind"] });
  });
});

describe("screening a nested list", () => {
  const list = (more: Partial<ScreenRow>) => row({ isList: true, ...more });
  // Automatic, the tab filter judges a channel's tabs and a search's
  // results alone: a channel walks its Videos tab, and a search none of its
  // channels or playlists.  Every other list keeps the lists it holds: a
  // playlist of playlists, an artist's page of albums, a tab.
  it.each([
    [{ inList: "channel", listKind: "tab", tab: "videos" }, true],
    [{ inList: "channel", listKind: "tab", tab: "shorts" }, false],
    [{ inList: "channel", listKind: "tab", tab: "streams" }, false],
    [{ inList: "channel", listKind: "tab", tab: "playlists" }, false],
    [{ inList: "channel", listKind: "playlist" }, false],
    [{ inList: "channel", listKind: "channel" }, false],
    [{ inList: "channel", listKind: "album" }, false],
    [{ inList: "search", listKind: "playlist" }, false],
    [{ inList: "search", listKind: "channel" }, false],
    [{ inList: "playlist", listKind: "playlist" }, true],
    [{ inList: "playlist", listKind: "album" }, true],
    [{ inList: "playlist", listKind: "channel" }, true],
    [{ inList: "tab", inTab: "playlists", listKind: "playlist" }, true],
  ] as const)("Automatic: %j kept is %s", (fields, keeps) => {
    expect(screen(list(fields), walkOf())).toEqual(keeps ? kept : away("filter.tab"));
  });

  // Music ships its own tab filter, still Automatic: an artist's
  // channel walks its Releases tab rather than its videos, and every other
  // list still keeps the lists it holds.
  it.each([
    [{ inList: "channel", listKind: "tab", tab: "releases" }, true],
    [{ inList: "channel", listKind: "tab", tab: "videos" }, false],
    [{ inList: "channel", listKind: "album" }, true],
    [{ inList: "playlist", listKind: "playlist" }, true],
    [{ inList: "tab", inTab: "playlists", listKind: "playlist" }, true],
  ] as const)("Automatic under Music: %j kept is %s", (fields, keeps) => {
    const music = walkOf({}, { siteType: "music" });
    expect(music["filter.tab"]).toMatchObject({ value: ["releases"], source: "automatic" });
    expect(screen(list(fields), music)).toEqual(keeps ? kept : away("filter.tab"));
  });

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

  // A value the user or a built-in profile set is a filter like any other,
  // never the Automatic tab filter's scope of a channel's tabs and a
  // search's results alone.
  it("a tab filter a user or a built-in profile sets judges the lists inside every list, a tab's and a playlist's included", () => {
    const set = walkOf({ add: { "filter.tab": ["streams"] } });
    const inTab = { inList: "tab", inTab: "playlists" } as const;
    expect(screen(list({ ...inTab, listKind: "playlist" }), set)).toEqual(away("filter.tab"));
    expect(screen(list({ inList: "playlist", listKind: "album" }), set)).toEqual(
      away("filter.tab"),
    );
    const builtIn = walkOf({
      profile: { values: { "filter.tab": ["streams"] }, builtIn: new Set(["filter.tab"]) },
    });
    expect(screen(list({ inList: "playlist", listKind: "album" }), builtIn)).toEqual(
      away("filter.tab"),
    );
  });

  // filter.tab composes per level: yt-dlp lists a Podcasts tab's podcasts
  // and a Releases tab's albums as playlists, which are what that tab
  // holds, so a set ["podcasts"] keeps a channel's podcasts.
  it.each([
    ["podcasts", { listKind: "playlist" }],
    ["releases", { listKind: "playlist" }],
  ] as const)("inside a %s tab, judges a %j as that tab's kind", (inTab, fields) => {
    const set = (tabs: ReadonlyArray<string>) => walkOf({ add: { "filter.tab": tabs } });
    expect(screen(list({ ...fields, inTab }), set([inTab]))).toEqual(kept);
    const others = ["videos", "shorts", "streams", "podcasts", "playlists", "releases", "channels"];
    expect(screen(list({ ...fields, inTab }), set(others.filter((t) => t !== inTab)))).toEqual(
      away("filter.tab"),
    );
  });

  it("walks no tab whose kind the listing doesn't say", () => {
    const every = ["videos", "shorts", "streams", "podcasts", "playlists", "releases", "channels"];
    expect(screen(list({ listKind: "tab" }), walkOf({ add: { "filter.tab": every } }))).toEqual(
      away("filter.tab"),
    );
  });

  it("judges a nested list by its kind alone, never by an item filter", () => {
    const choices = walkOf({
      add: { "filter.position": { max: 1 }, "filter.duration": { min: 1 }, kind: "audio" },
    });
    expect(screen(list({ listKind: "tab", tab: "videos", position: 9 }), choices)).toEqual(kept);
  });
});

// On a newest-first list a date filter's lower bound ends the
// walk once five entries in a row, in listing order, are dated before it.
describe("the date stop", () => {
  const after = walkOf({ add: { "filter.date": { after: "2026-01-01" } } });
  const old = (n: number) => Array.from({ length: n }, () => row({ date: "2025-06-01" }));
  const fresh = row({ date: "2026-03-01" });
  // Screens rows in listing order as a walk does, the trail stored as JSON
  // between rows: how many rows it took to stop, or undefined.
  const stopsAt = (rows: ReadonlyArray<ScreenRow>, choices = after, newestFirst = true) => {
    let trail: ReadonlyArray<ScreenRow> = [];
    for (const [i, r] of rows.entries()) {
      const s = stopsWalk(trail, r, choices, newestFirst);
      if (s.stop) return i + 1;
      trail = JSON.parse(JSON.stringify(s.trail)) as ReadonlyArray<ScreenRow>;
    }
    return undefined;
  };

  it("stops at the fifth entry in a row dated before the bound", () => {
    expect(stopsAt([fresh, ...old(4)])).toBeUndefined();
    expect(stopsAt([fresh, ...old(5), fresh])).toBe(6);
  });

  it("never stops for a pinned old trailer at the top", () => {
    expect(stopsAt([row({ date: "2019-01-01" }), fresh, fresh, ...old(4)])).toBeUndefined();
  });

  it("counts an entry dated on the bound as within it", () => {
    const onBound = Array.from({ length: 9 }, () => row({ date: "2026-01-01" }));
    expect(stopsAt(onBound)).toBeUndefined();
    const dayBefore = Array.from({ length: 5 }, () => row({ date: "2025-12-31" }));
    expect(stopsAt(dayBefore)).toBe(5);
  });

  it("breaks the run at an entry its probe left undated, and skips a nested list", () => {
    const undated = row({ offer: offer([en], [aac], { title: "t" }) });
    expect(stopsAt([...old(3), undated, ...old(2)])).toBeUndefined();
    expect(stopsAt([...old(3), row({ isList: true }), ...old(2)])).toBe(6);
  });

  // Commit 2's review: a listing without dates sends each row to an entry
  // probe, and the date stop must still fire once their offers date them.
  it("skips an undated entry waiting on its probe, which counts once its offer dates it", () => {
    expect(stopsAt([...old(3), row(), ...old(2)])).toBe(6);
    const pending = row({ position: 4 });
    const s = stopsWalk(
      [1, 2, 3, 4].map((position) => ({ isList: false, position, date: "2025-06-01" })),
      pending,
      after,
      true,
    );
    expect(s.stop).toBe(false);
    const probed = { ...pending, offer: offer([en], [aac], { title: "t", date: "2025-01-01" }) };
    expect(stopsWalk(s.trail, probed, after, true).stop).toBe(true);
  });

  it("dates an entry by its probe's offer when the listing has none", () => {
    const probed = row({ offer: offer([en], [aac], { title: "t", date: "2025-01-01" }) });
    expect(stopsAt([...old(4), probed])).toBe(5);
  });

  it("never stops a list that isn't newest first, nor without a lower bound", () => {
    expect(stopsAt(old(9), after, false)).toBeUndefined();
    const before = walkOf({ add: { "filter.date": { before: "2026-01-01" } } });
    expect(stopsAt(old(9), before)).toBeUndefined();
  });

  it("keeps a trail of at most five rows of the run, each by its position and date", () => {
    const probed = row({
      position: 7,
      title: "Old",
      offer: offer([en], [aac], { title: "t", date: "2025-01-01" }),
    });
    const before = (position: number) => ({ isList: false, position, date: "2025-06-01" });
    const s = stopsWalk([1, 2, 3, 4, 5].map(before), probed, after, true);
    expect(s).toEqual({
      trail: [...[2, 3, 4, 5].map(before), { isList: false, position: 7, date: "2025-01-01" }],
      stop: true,
    });
    expect(stopsWalk(s.trail, fresh, after, true)).toEqual({ trail: [], stop: false });
  });
});

describe("filters at the site", () => {
  it("asks the site for the position, date, length and view bounds, inclusive", () => {
    const choices = walkOf({
      add: {
        "filter.position": { min: 51, max: 100 },
        "filter.date": { after: "2026-01-01" },
        "filter.duration": { max: 600_000 },
        "filter.views": { min: 10 },
        "filter.title": { matches: ["a"] },
        "filter.live": "exclude",
      },
    });
    expect(siteFilters(choices)).toEqual([
      { field: "position", op: "at_least", value: 51 },
      { field: "position", op: "at_most", value: 100 },
      { field: "date", op: "at_least", value: "2026-01-01" },
      { field: "length", op: "at_most", value: 600_000 },
      { field: "views", op: "at_least", value: 10 },
    ]);
    expect(siteFilters(walkOf())).toEqual([]);
  });
});

// How many of one list an add keeps.
describe("how many", () => {
  const limit = 40; // any load limit

  it("is the load limit when Automatic", () => {
    expect(budgetOf(walkOf(), limit)).toBe(40);
    expect(budgetOf(walkOf(), 7)).toBe(7);
  });

  it("is what a layer sets, a number or all", () => {
    expect(budgetOf(walkOf({ add: { howMany: 30 } }), limit)).toBe(30);
    expect(budgetOf(walkOf({ defaults: { howMany: "all" } }), limit)).toBe("all");
    expect(budgetOf(walkOf({ add: { howMany: 30 } }), limit, true)).toBe(30);
  });

  it("is all when the list's question asks which entries", () => {
    expect(budgetOf(walkOf(), limit, true)).toBe("all");
  });

  // A range with an end names what the user wants.
  it("is all under a set position range with an end, and the limit without one", () => {
    expect(budgetOf(walkOf({ add: { "filter.position": { min: 51, max: 400 } } }), limit)).toBe(
      "all",
    );
    expect(budgetOf(walkOf({ add: { "filter.position": { min: 51 } } }), limit)).toBe(40);
  });
});

// A list's library type.
describe("a list's library type", () => {
  it.each([
    ["channel", undefined, "channels"],
    ["tab", undefined, "channels"],
    ["uploads", undefined, "channels"],
    ["album", undefined, "music"],
    ["feed", undefined, "podcasts"],
    ["show", undefined, "shows"],
    ["playlist", { title: "Season 2", season: 2 }, "shows"],
    ["playlist", undefined, "general"],
    ["search", undefined, "general"],
    ["mix", undefined, "general"],
  ] as const)("a %s %j is %s", (kind, catalog, type) => {
    expect(listType({ kind, ...(catalog === undefined ? {} : { catalog }) }, {})).toBe(type);
  });

  it("takes the site rules' type over the pick from its kind", () => {
    expect(listType({ kind: "playlist" }, { siteType: "music" })).toBe("music");
  });

  it("takes the type Library first delivered the list under over everything", () => {
    expect(listType({ kind: "album" }, { delivered: "general", siteType: "music" })).toBe(
      "general",
    );
  });
});

// The filters on parts judge an item's
// parts when its task plans them at `begin`, never its entry.
describe("filters on parts", () => {
  const images: ReadonlyArray<Part> = [
    { id: "image:1", kind: "image", size: 100 },
    { id: "image:2", kind: "image", size: 200 },
    { id: "image:3", kind: "image" },
  ];
  // A post with images and a video of its own, as a gallery serves one.
  const post = offer(
    [...images, picture, en],
    [
      ...images.map((p) => f(p.id, [p.id], { container: "jpg" })),
      f("v", [picture.id, en.id], { height: 720, videoCodec: "h264", audioCodec: "aac" }),
    ],
  );

  it("make an Automatic kind take only the parts they keep", () => {
    const p = plan({ add: { "filter.media": ["audio"] } });
    expect(p.made).toBe("audio");
    expect(p.parts).toEqual(["sound:en"]);
    expect(p.leftOut).toContain("picture");
    expect(plan({ add: { "filter.media": ["image"] } }, post).made).toBe("images");
    expect(plan({ add: { "filter.media": ["video"] } }, post).made).toBe("video");
  });

  it("keep a video's sound beside its picture, but no picture-less item as a video", () => {
    expect(plan({ add: { "filter.media": ["video"] } }).parts).toEqual(["picture", "sound:en"]);
    const song = plan({ add: { "filter.media": ["video"] } }, offer([en], [aac]));
    expect(song.filteredOut).toEqual({ filters: ["filter.media"] });
    expect(song.steps).toBeUndefined();
  });

  it("keep sound tracks and subtitles in the languages they name, a base code taking its variants", () => {
    const p = extra({
      add: {
        "filter.language": ["de"],
        soundTracks: { _tag: "all" },
        "extras.subtitles": true,
        "subtitles.languages": ["en", "de"],
        "subtitles.sources": "both",
      },
    });
    expect(p.parts).toEqual(["picture", "sound:de"]);
    expect(p.subtitles?.tracks.map((t) => t.language)).toEqual(["de"]);
    const en = extra({
      add: {
        "filter.language": ["en"],
        "extras.subtitles": true,
        "subtitles.languages": ["en"],
        "subtitles.sources": "both",
      },
    });
    expect(en.subtitles?.tracks.map((t) => t.language)).toEqual(["en", "en-US", "en-GB"]);
    const us = extra({
      add: {
        "filter.language": ["en-us"],
        "extras.subtitles": true,
        "subtitles.languages": ["en"],
      },
    });
    expect(us.subtitles?.tracks.map((t) => t.language)).toEqual(["en-US"]);
  });

  it("keep a part the offer says too little of", () => {
    // The picture has no language; image 3 has no size.
    expect(plan({ add: { "filter.language": ["de"] } }).parts).toEqual(["picture", "sound:de"]);
    const sized = (size: object) =>
      plan({ add: { "filter.size": size, "filter.media": ["image"] } }, post).parts;
    expect(sized({ max: 150 })).toEqual(["image:1", "image:3"]);
  });

  // Bounds are inclusive, as every entry filter's are.
  it("keep parts whose size lies within the bounds, both ends included", () => {
    const sized = (size: object) =>
      plan({ add: { "filter.size": size, "filter.media": ["image"] } }, post).parts;
    expect(sized({ min: 100, max: 100 })).toEqual(["image:1", "image:3"]);
    expect(sized({ min: 150 })).toEqual(["image:2", "image:3"]);
    expect(sized({ max: 200 })).toEqual(["image:1", "image:2", "image:3"]);
  });

  it("leave subtitle tracks to the subtitle choices, whatever the media filter", () => {
    const p = extra({
      add: { "filter.media": ["video"], "extras.subtitles": true, "subtitles.languages": ["de"] },
    });
    expect(p.subtitles?.tracks.map((t) => t.language)).toEqual(["de"]);
  });

  // filtered_out, not wrong_kind: the item has the parts; the filters
  // left none, and unsetting them is the fix.
  it("fail a binding kind they leave none of as filtered out, naming only those that matter", () => {
    const p = plan({
      add: { kind: "video", "filter.media": ["audio"], "filter.language": ["en"] },
    });
    expect(p.filteredOut).toEqual({ filters: ["filter.media"] });
    expect(p.wrongKind).toBeUndefined();
    // A kind the item lacks anyway isn't the filters' doing.
    const song = plan({ add: { kind: "video", "filter.language": ["de"] } }, offer([en], [aac]));
    expect(song.wrongKind).toBeDefined();
    expect(song.filteredOut).toBeUndefined();
  });

  it("never judge an entry", () => {
    const choices = walkOf({ add: { "filter.media": ["image"], "filter.language": ["de"] } });
    expect(screen(row({ offer: dash }), choices)).toEqual(kept);
  });
});

// ARCHITECTURE.md, Library types: each type's levels, an entry under the nearest list on its origin
// that fills one, rendering only the levels below it.
describe("names per level", () => {
  const list = (id: string, kind: string, more: Partial<OriginList> = {}) => ({
    list: { site: "fake", id },
    kind,
    newestFirst: false,
    title: `List ${id}`,
    numbers: { place: 7 },
    ...more,
  });
  const to = { folder: "/out", platform: "linux" } as const;
  const pathOf = (segments: Parameters<typeof fit>[0]) => {
    const f = fit(segments, to);
    return f._tag === "fits" ? [...f.dirs, f.stem].join("/") : "too long";
  };
  const entry = (
    type: string,
    origin: ReadonlyArray<ReturnType<typeof list>>,
    l: Draft = {},
    o: Offer = sampleOffer(type),
  ) => resolve(layers(l), o, known({ siteType: type, item: { site: "fake", id: "abc" }, origin }));

  it.each([
    ["general", "playlist", "List L", "A video [abc]"],
    ["channels", "channel", "List L", "2026-01-02 A video [abc]"],
    ["music", "album", "List L", "03 A track"],
    ["podcasts", "feed", "List L", "2026-01-02 An episode"],
    ["shows", "show", "List L", "Season 1/A show - 2 - An episode"],
    ["courses", "playlist", "List L", "04 A lesson"],
    ["manga", "playlist", "List L", "Chapter 1"],
    ["books", "playlist", "List L", "A book"],
    ["pictures", "channel", "List L", "A picture [abc]"],
  ] as const)("%s: an entry of a %s lands under its list's folder", (type, kind, under, name) => {
    const p = entry(type, [list("L", kind)]);
    expect(p.under?.list).toEqual({ site: "fake", id: "L" });
    expect(pathOf(p.under!.name)).toBe(under);
    expect(pathOf(p.name)).toBe(name);
  });

  // The same list gets the same folder whichever entry renders it.
  it("names a list's folder from the list's own fields alone, a field it lacks missing", () => {
    const music = sampleOffer("music");
    const other: Offer = { ...music, catalog: { ...music.catalog, artist: "Another artist" } };
    const bare = [list("L", "album")];
    expect(pathOf(entry("music", bare, {}, other).under!.name)).toBe("List L");
    const own = [list("L", "album", { catalog: { artist: "Their artist" } })];
    expect(pathOf(entry("music", own, {}, other).under!.name)).toBe("Their artist/List L");
    // Before any offer, a field the list lacks is already missing, never
    // unknown: the folder doesn't wait on an entry.
    const early = resolve(layers(), undefined, known({ siteType: "music", origin: bare }));
    expect(early.under!.name.find((g) => g.field === "artist")).toEqual({
      text: "",
      field: "artist",
      state: "missing",
    });
  });

  it("leaves an entry of a list that fills no level where it would go alone", () => {
    const alone = resolve(layers(), sampleOffer("music"), known({ siteType: "music" }));
    const p = entry("music", [list("L", "playlist")]);
    expect(p.under).toBeUndefined();
    expect(pathOf(p.name)).toBe(pathOf(alone.name));
    expect(pathOf(p.name)).toBe("An artist/An album/03 A track");
    // Films name no list level at all.
    expect(entry("films", [list("L", "playlist")]).under).toBeUndefined();
  });

  // A post's videos land with its uploader's other posts, whether or
  // not the post had images.
  it("takes no post for a level, General's included, but the list around it", () => {
    expect(entry("general", [list("L", "post")]).under).toBeUndefined();
    const profile = [list("P", "gallery"), list("S", "post")];
    expect(entry("general", profile).under?.list.id).toBe("P");
    expect(entry("pictures", profile).under?.list.id).toBe("P");
  });

  it("takes the nearest list that fills a level: General's innermost, a channel over its tab", () => {
    const origin = [list("C", "channel"), list("T", "tab")];
    expect(entry("general", origin).under?.list.id).toBe("T");
    expect(entry("channels", origin).under?.list.id).toBe("C");
  });

  it("renders {list}, {list_id} and {place}, padded, in any level", () => {
    const p = entry("general", [list("L1", "playlist")], {
      add: { "names.item": "{place:03} {list_id} {title}", "names.list": "{list} ({list_id})" },
    });
    expect(pathOf(p.under!.name)).toBe("List L1 (L1)");
    expect(pathOf(p.name)).toBe("007 L1 A video");
  });

  it("numbers by date on a newest-first list where the type numbers by place", () => {
    const dated = (count?: number) =>
      list("L", "playlist", {
        newestFirst: true,
        numbers: { date: { day: "2026-01-02", ...(count === undefined ? {} : { count }) } },
      });
    const names = { add: { "names.item": "{place} {title}" } };
    expect(pathOf(entry("courses", [dated(2)], names).name)).toBe("20260102.2 A lesson");
    expect(pathOf(entry("courses", [dated(1)], names).name)).toBe("20260102 A lesson");
    // Never a first count while the day's is open: unknown, which Library's
    // delivery waits on.
    const open = entry("courses", [dated()], names);
    expect(open.name.find((g) => g.field === "place")).toEqual({
      text: "",
      field: "place",
      state: "unknown",
    });
    // General numbers by none: no place on a newest-first list.
    expect(pathOf(entry("general", [dated(2)], names).name)).toBe("A video");
  });

  it("joins the innermost list's playlist where extras.playlist is on, never for subtitles or an item added alone", () => {
    const origin = [list("C", "channel"), list("T", "tab")];
    expect(entry("general", origin).playlist).toEqual({ list: { site: "fake", id: "T" } });
    expect(entry("channels", origin).playlist).toBeUndefined();
    expect(entry("channels", origin, { add: { "extras.playlist": true } }).playlist?.list.id).toBe(
      "T",
    );
    const subtitled = offer(
      [picture, en, { id: "subtitle:en", kind: "subtitle", language: "en" }],
      [f("v", ["picture", "sound:en"]), f("s", ["subtitle:en"])],
    );
    const subtitles = entry(
      "general",
      origin,
      { add: { kind: "subtitles", "subtitles.languages": ["en"] } },
      subtitled,
    );
    expect(subtitles.made).toBe("subtitles");
    expect(subtitles.playlist).toBeUndefined();
    // An item added alone joins no playlist, and isn't asked about one.
    const alone = resolve(layers(), sampleOffer("general"), known());
    expect(alone.playlist).toBeUndefined();
    expect(alone.choices["extras.playlist"]).toBeUndefined();
  });
});

// A list's own files, per library type,
// in its own level's folder (ARCHITECTURE.md, Library types).
describe("a list's own files", () => {
  const listOffer = (kind: string, thumbnails = [{ id: "a" }, { id: "best" }]): Offer => ({
    link: "https://fixture.test/list/L",
    catalog: {},
    parts: [],
    formats: [],
    outputs: [],
    thumbnails,
    list: {
      link: "https://fixture.test/list/L",
      kind: kind as never,
      newestFirst: false,
      title: "The List",
    },
  });
  const of = (type: string, kind: string, l: Draft = {}, o = listOffer(kind)) =>
    resolve(layers(l), o, known({ siteType: type, item: { site: "fake", id: "L" } })).listFiles;
  const to = { folder: "/out", platform: "linux" } as const;

  it.each([
    ["shows", "show", "tvshow", "poster", "The List"],
    ["podcasts", "feed", undefined, "cover", "The List"],
    ["music", "album", undefined, "cover", "The List"],
  ] as const)("%s: a %s's files in its folder", (type, kind, nfo, image, folder) => {
    const lf = of(type, kind);
    expect(lf).toMatchObject({
      list: { site: "fake", id: "L" },
      image: { name: image, thumbnail: "best" },
    });
    expect(lf?.nfo).toBe(nfo);
    const f = fit([...lf!.under, { text: "/" }, { text: "x" }], to);
    expect(f._tag === "fits" ? f.dirs.join("/") : f._tag).toBe(folder);
  });

  // `listFileChoice` is Tasks' list of what they are named and placed by:
  // the plan's list files change with those, and with no choice beside them.
  it("change with the choices listFileChoice names, and with no other", () => {
    const on = { add: { "extras.listFiles": true } };
    const base = canon(of("shows", "show", on));
    expect(canon(of("shows", "show", { add: { "extras.listFiles": false } }))).not.toBe(base);
    expect(canon(of("general", "show", on))).not.toBe(base);
    expect(
      nameLevels.some(
        (l) =>
          canon(
            of("shows", "show", { add: { "extras.listFiles": true, [`names.${l}`]: "{title}" } }),
          ) !== base,
      ),
    ).toBe(true);
    for (const k of ["extras.listFiles", "libraryType", ...nameLevels.map((l) => `names.${l}`)])
      expect(listFileChoice(k)).toBe(true);
    for (const k of ["quality.height", "kind", "extras.thumbnail", "extras.nfo", "container.video"])
      expect(listFileChoice(k)).toBe(false);
    for (const [k, v] of [
      ["quality.height", 480],
      ["extras.thumbnail", true],
      ["container.video", "mkv"],
    ] as const)
      expect(canon(of("shows", "show", { add: { "extras.listFiles": true, [k]: v } }))).toBe(base);
  });

  it("makes none where the type has none, it's off, or no level holds the list", () => {
    const on = { add: { "extras.listFiles": true } };
    expect(of("general", "playlist", on)).toBeUndefined();
    expect(of("channels", "channel", on)).toBeUndefined();
    expect(of("shows", "show", { add: { "extras.listFiles": false } })).toBeUndefined();
    // An album's cover, but a playlist fills no level of Music.
    expect(of("music", "playlist")).toBeUndefined();
    // No picture: a show still has its NFO; an album has nothing to make.
    expect(of("shows", "show", {}, listOffer("show", []))).toEqual({
      list: { site: "fake", id: "L" },
      under: expect.anything(),
      nfo: "tvshow",
    });
    expect(of("music", "album", {}, listOffer("album", []))).toBeUndefined();
  });
});

describe("whether an entry's task reads a choice from its list's layer", () => {
  it("never for a choice about one input or one a layer above it sets; an ask or an answer above sets nothing", () => {
    // An outer list's layer, an inner list's own over it, and the add's.
    const layers = forEntry(
      {
        types: {},
        add: { "quality.height": 480, "quality.formats": [{ format: "1", parts: ["picture"] }] },
        list: [
          {
            task: "outer",
            values: {
              folder: "/outer",
              "quality.height": 720,
              "filter.title": { excludes: ["x"] },
            },
          },
        ],
        task: { folder: "/inner", "quality.codec": "accepted", "quality.hdr": "ask" },
        started: { "quality.height": 360 },
      },
      "inner",
    );
    const onOuter = readsFrom(layers, { layer: "list", inner: new Set(["inner"]) }, false);
    expect(onOuter("folder")).toBe(false);
    // A started value is the task's own record, not a layer's.
    expect(onOuter("quality.height")).toBe(true);
    expect(onOuter("quality.formats")).toBe(false);
    // The inner layer's `accepted` and `ask` set nothing over the outer's.
    expect(onOuter("quality.codec")).toBe(true);
    expect(onOuter("quality.hdr")).toBe(true);
    // An item's task reads no walk choice, a list's does.
    expect(onOuter("filter.title")).toBe(false);
    expect(
      readsFrom(layers, { layer: "list", inner: new Set(["inner"]) }, true)("filter.title"),
    ).toBe(true);
    const onInner = readsFrom(layers, { layer: "list", inner: new Set() }, false);
    expect(onInner("folder")).toBe(true);
    // The add's layer sits below every list's.
    const onAdd = readsFrom(layers, { layer: "add" }, false);
    expect(onAdd("quality.height")).toBe(false);
    expect(onAdd("quality.sound")).toBe(true);
  });
});
