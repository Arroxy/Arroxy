// A client's names for the core's sites and tools: its own catalog
// first, then the English the core serves, then the key; and what it reads
// them from, the names' own `find` or a whole schema record.
import { expect, it } from "vitest";
import { enumMessages, names, namer, noNames, ownPathsIn, popular } from "../src/names.ts";
import { catalogs } from "../src/catalogs.ts";
import { type Translate, translator } from "../src/text.ts";

// The core's answer to `namesQuery` (hand-written, modeled on
// `find { of: schema, fields: [sites, tools, places] }`).
const served = {
  _tag: "projected",
  projected: [
    {
      type: "schema",
      ref: { _tag: "schema" },
      revision: "1",
      fields: {
        sites: [{ site: "youtube", name: "YouTube" }],
        tools: [{ tool: "ffmpeg", name: "FFmpeg", about: "Merges video and sound" }],
        engines: [{ engine: "share", name: "Arroxy" }],
        places: [
          { place: "videos", path: "/Users/ann/Movies" },
          { place: "music" },
          { place: "pictures", path: "/Users/ann/Pictures" },
        ],
      },
    },
  ],
};

it("reads each value of the listed enums with the core's English, leaving out what it can't read", () => {
  const messages = enumMessages({
    _tag: "projected",
    projected: [
      {
        type: "schema",
        ref: { _tag: "schema" },
        revision: "1",
        fields: {
          enums: [
            {
              enum: "SignInMode",
              values: [
                { value: "auto", message: "The best source with a working sign-in" },
                { value: "passkey", message: "A passkey on this computer" },
                { value: "broken" },
              ],
            },
            { values: [] },
          ],
        },
      },
    ],
  });
  expect([...messages.keys()]).toEqual(["SignInMode"]);
  expect([...messages.get("SignInMode")!]).toEqual([
    ["auto", "The best source with a working sign-in"],
    ["passkey", "A passkey on this computer"],
  ]);
  expect(enumMessages({ _tag: "records", records: [] }).size).toBe(0);
});

it("names a site and a tool from its own catalog first, then the core's English, then the key", () => {
  const en = translator("en", catalogs);
  // A translation naming one of Arroxy's own sites, and a tool's purpose;
  // a brand such as YouTube has no catalog entry.
  const own: Translate = (key, values) =>
    key === "code.site.fixture"
      ? "Тестовий сайт"
      : key === "code.tool.ffmpeg.name"
        ? "ФФмпег"
        : key === "code.tool.ffmpeg.about"
          ? "Склеює відео і звук"
          : en(key, values);
  const n = names({
    ...served,
    projected: [
      {
        ...served.projected[0]!,
        fields: {
          ...served.projected[0]!.fields,
          sites: [
            { site: "youtube", name: "YouTube" },
            { site: "fixture", name: "Fixture site" },
          ],
          // A tool a newer core names, which no catalog here has.
          tools: [
            ...served.projected[0]!.fields.tools,
            { tool: "newtool", name: "New tool", about: "Does new things" },
          ],
        },
      },
    ],
  });
  expect([namer(own, n).site("fixture"), namer(en, n).site("fixture")]).toEqual([
    "Тестовий сайт",
    "Fixture site",
  ]);
  expect(namer(own, n).site("youtube")).toBe("YouTube");
  expect([
    namer(own, n).about("ffmpeg"),
    namer(en, n).about("ffmpeg"),
    namer(en, n).about("newtool"),
  ]).toEqual([
    "Склеює відео і звук",
    "Merges, converts and cuts video and sound",
    "Does new things",
  ]);
  expect([namer(own, n).tool("ffmpeg"), namer(en, n).tool("ffmpeg")]).toEqual(["ФФмпег", "FFmpeg"]);
  // An older core, which serves none, and a site or tool it has no name for.
  expect([namer(en, noNames).site("youtube"), namer(en, n).site("example.org")]).toEqual([
    "youtube",
    "example.org",
  ]);
  expect([namer(en, n).tool("fixture"), namer(en, n).about("fixture")]).toEqual([
    "fixture",
    undefined,
  ]);
});

it("a site's home is the core's for a site with a rule, its host's root for a generic site, and none for a site no person visits", () => {
  const n = namer(
    translator("en", catalogs),
    names({
      _tag: "schema",
      ref: { _tag: "schema" },
      sites: [
        { site: "youtube", name: "YouTube", home: "https://youtube.com/" },
        { site: "sponsorblock", name: "SponsorBlock" },
      ],
    }),
  );
  expect(
    ["youtube", "vimeo.com", "nas.", "sponsorblock", "bittorrent"].map((k) => n.home(k)),
  ).toEqual(["https://youtube.com/", "https://vimeo.com/", "https://nas/", undefined, undefined]);
});

it("reads the popular sites from their own find in the core's order, and none from an answer without them or an entry it can't read", () => {
  // The core's answer to `popularQuery` (hand-written, modeled on
  // `find { of: schema, fields: [popular] }`).
  const answer = (list: unknown) => ({
    _tag: "projected",
    projected: [
      { type: "schema", ref: { _tag: "schema" }, revision: "1", fields: { popular: list } },
    ],
  });
  expect(
    popular(
      answer([
        { site: "youtube", name: "YouTube", home: "https://youtube.com/" },
        { site: "tiktok.com", name: "TikTok" },
        { site: "vimeo.com", name: "Vimeo", home: "https://vimeo.com/" },
      ]),
    ),
  ).toEqual([
    { site: "youtube", name: "YouTube", home: "https://youtube.com/" },
    { site: "vimeo.com", name: "Vimeo", home: "https://vimeo.com/" },
  ]);
  expect(popular(served)).toEqual([]);
  expect(popular(answer("YouTube"))).toEqual([]);
});

it("reads the names from their own find or a whole schema record, leaving out an entry it can't read", () => {
  const whole = {
    _tag: "schema",
    ref: { _tag: "schema" },
    sites: [{ site: "youtube", name: "YouTube" }, { site: "x" }],
    tools: [{ tool: "ffmpeg", name: "FFmpeg", about: "Merges video and sound" }],
  };
  for (const answer of [served, whole]) {
    const n = names(answer);
    expect([...n.sites]).toEqual([["youtube", "YouTube"]]);
    expect(n.tools.get("ffmpeg")?.name).toBe("FFmpeg");
  }
  expect([...names(served).places]).toEqual([
    ["videos", "/Users/ann/Movies"],
    ["pictures", "/Users/ann/Pictures"],
  ]);
  const core = namer(translator("en", catalogs), names(served));
  const home = namer(translator("en", catalogs), names({ ...whole, home: "/Users/ann" })).homeShort;
  expect(
    ["/Users/ann", "/Users/ann/Movies", "/Users/annie/Movies", "/Volumes/x"].map(home),
  ).toEqual(["~", "~/Movies", "/Users/annie/Movies", "/Volumes/x"]);
  expect(core.homeShort("/Users/ann/Movies")).toBe("/Users/ann/Movies");
  expect(["videos", "pictures", "music"].map(core.placeFolder)).toEqual([
    "/Users/ann/Movies",
    "/Users/ann/Pictures",
    undefined,
  ]);
  expect(core.places).toEqual(["videos", "pictures"]);
  expect(namer(translator("en", catalogs), noNames).placeFolder("videos")).toBeUndefined();
  expect(namer(translator("en", catalogs), noNames).places).toEqual([]);
  // A core that serves no `off` turns no area off.
  expect(names({ _tag: "records", records: [] })).toEqual({ ...noNames, off: new Set() });
});

it("shows a folder the core reaches at another path, and what is in it, by its own path everywhere but in what goes back to the core, and a folder beside it as it is", () => {
  const at = "/run/user/1000/doc/1f932f54/FAT";
  const home = "/run/user/1000/doc/ab12/Films";
  const picked = [
    { at, own: "/media/ann/FAT" },
    { at: home, own: "/home/ann/Films" },
  ];
  const name = namer(translator("en", catalogs), { ...noNames, home: "/home/ann", picked });
  expect([at, `${at}/a.mp4`, `${at}2/a.mp4`, `${home}/b.mp4`].map(name.homeShort)).toEqual([
    "/media/ann/FAT",
    "/media/ann/FAT/a.mp4",
    `${at}2/a.mp4`,
    "~/Films/b.mp4",
  ]);
  expect(name.ownPath(`${home}/b.mp4`)).toBe("/home/ann/Films/b.mp4");
  const call = { _tag: "edit", batch: [{ patch: { file: `${at}/a.mp4` } }] };
  expect(
    ownPathsIn(picked)({
      files: [`${at}/a.mp4`, `${at}2/a.mp4`],
      message: `No room in ${at}. Not ${at}2`,
      actions: [{ params: { path: at }, call }],
    }),
  ).toEqual({
    files: ["/media/ann/FAT/a.mp4", `${at}2/a.mp4`],
    message: `No room in /media/ann/FAT. Not ${at}2`,
    actions: [{ params: { path: "/media/ann/FAT" }, call }],
  });
});

it("names the videos place Movies where its served folder is called that, and Videos where it isn't, for every client", () => {
  const en = translator("en", catalogs);
  const on = (path: string) =>
    namer(
      en,
      names({
        ...served,
        projected: [
          {
            ...served.projected[0]!,
            fields: { ...served.projected[0]!.fields, places: [{ place: "videos", path }] },
          },
        ],
      }),
    );
  expect(on("/Users/ann/Movies").place("videos")).toBe("Movies");
  expect(on("C:\\Users\\ann\\Videos").place("videos")).toBe("Videos");
  expect(on("/Users/ann/Movies").place("music")).toBe("Music");
});

it("names a language the runtime has no name for in words that show its tag, alone and as a subtitle track's", () => {
  // `xyz` is well-formed but named by no ICU, as `mfe` is by the desktop
  // app's trimmed one.
  const n = namer(translator("en", catalogs), noNames, "en");
  expect(n.language("de")).toBe("German");
  expect(n.language("xyz")).toBe("Language \u201cxyz\u201d");
  expect(n.track({ language: "xyz", automatic: true })).toBe(
    "Language \u201cxyz\u201d made automatically",
  );
});
