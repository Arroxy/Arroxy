// A client's names for the core's sites and tools: its own catalog
// first, then the English the core serves, then the key; and what it reads
// them from, the names' own `find` or a whole schema record.
import { expect, it } from "vitest";
import { Effect } from "effect";
import {
  enumMessages,
  everyProfileName,
  names,
  namer,
  noNames,
  popular,
  profileName,
  profileNames,
} from "../src/names.ts";
import { catalogs } from "../src/catalogs.ts";
import { text, type Translate, translator } from "../src/text.ts";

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

it("a site's home is the core's for a site with a rule, its host's root for a generic site, and none for a site no person visits or one an older core serves no home for", () => {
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
  // `served` is an older core's answer, which names YouTube but serves no home.
  expect(namer(translator("en", catalogs), names(served)).home("youtube")).toBeUndefined();
});

it("reads the popular sites from their own find in the core's order, and none from a core that serves none or an entry it can't read", () => {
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
  expect(names({ _tag: "records", records: [] })).toEqual(noNames);
});

it("a code's site, tool and engine read by name in the client's words, an engine that is no tool by the core's name for it, else by its site's", () => {
  const t = translator("en", catalogs);
  const n = namer(t, names(served));
  expect(
    text(
      t,
      "hold",
      { code: "sign_in", message: "", params: { site: "youtube", why: "unknown", tried: [] } },
      undefined,
      n,
    ),
  ).toBe("Waiting for a sign-in to YouTube");
  expect(
    text(
      t,
      "action",
      { code: "retry_tool", message: "", params: { tool: "ffmpeg" } },
      undefined,
      n,
    ),
  ).toBe("Set up FFmpeg again");
  expect(
    text(
      t,
      "failure",
      { code: "engine_error", message: "", params: { engine: "ffmpeg", output: "" } },
      undefined,
      n,
    ),
  ).toBe("FFmpeg failed");
  expect(
    text(
      t,
      "failure",
      { code: "engine_error", message: "", params: { engine: "share", output: "" } },
      undefined,
      n,
    ),
  ).toBe("Arroxy failed");
  expect(
    text(
      t,
      "failure",
      { code: "engine_error", message: "", params: { engine: "youtube", output: "" } },
      undefined,
      n,
    ),
  ).toBe("YouTube failed");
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

// A profile record as a `find` of profiles returns it (hand-written,
// modeled on the core's profile record).
const profile = (key: string, more: object) => ({
  _tag: "profile",
  ref: { _tag: "profile", key },
  message: "the core's English",
  ...more,
});

// Bug: a newer core's built-in read by its key where a client named it by
// key.
it.each([
  { case: "a user's own profile", r: profile("mine", { spec: { name: "Mine" } }), shown: "Mine" },
  {
    case: "a shipped built-in",
    r: profile("builtin.best", { builtIn: "best" }),
    shown: "Best quality",
  },
  {
    case: "a built-in its user renamed",
    r: profile("builtin.best", { builtIn: "best", spec: { name: "Top" } }),
    shown: "Top",
  },
  {
    case: "a newer core's built-in",
    r: profile("builtin.future", { builtIn: "future", message: "Future picks" }),
    shown: "Future picks",
  },
  {
    case: "a user's profile an older core kept with no name",
    r: profile("p2", { message: "New profile" }),
    shown: "New profile",
  },
])("names $case the same by its record and by its key", ({ r, shown }) => {
  const t = translator("en", catalogs);
  expect(profileName(r, t)).toBe(shown);
  const byKey = namer(t, { ...noNames, profiles: profileNames({ records: [r] }) });
  expect(byKey.profile(r.ref.key)).toBe(shown);
});

// Bug: the CLI read the first page of profiles alone, so a profile past it
// read by its key.
it("names every profile a core has, past its first page", async () => {
  const pages: Record<string, object> = {
    first: { _tag: "records", records: [profile("a", { spec: { name: "A" } })], next: "p2" },
    p2: { _tag: "records", records: [profile("b", { spec: { name: "B" } })] },
  };
  const got = await Effect.runPromise(
    everyProfileName((q: { readonly page?: { readonly after?: string } }) =>
      Effect.succeed(pages[q.page?.after ?? "first"]),
    ),
  );
  const n = namer(translator("en", catalogs), { ...noNames, profiles: got });
  expect([n.profile("a"), n.profile("b")]).toEqual(["A", "B"]);
});
