// What each row of the choice editor says lies beneath the layer it edits,
// from the choices the core resolved (contract ResolvedChoices; ARCHITECTURE.md,
// Choices, profiles and settings): whose value applies, and whether a user
// set it, a built-in gives it or it is Automatic.
import { Result } from "effect";
import { ResolvedChoices } from "@arroxy/contract/choices";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { describe, expect, it } from "vitest";
import i18next from "i18next";
import ICU from "i18next-icu";
import { catalogs } from "@arroxy/client/catalogs";
import { withPin } from "@arroxy/client/pins";
import { nothingOff, offInRelease, partsOff } from "@arroxy/contract/areas";
import en from "../src/locales/en.json" with { type: "json" };
import { editorOf } from "../src/view/choiceEditor.ts";
import {
  beneathFrom,
  beneathOf,
  type Draft,
  typedValue,
  withSubtitles,
} from "../src/view/choices.ts";
import { exactText, valueText } from "../src/view/value.ts";

// Hand-written resolved choices, modeled on what `plan` answers for a draft add.
const reason = (layer: string) => ({ code: "layer", message: "Set", params: { layer } });
/** Resolved choices, refused unless the contract accepts them as the core would send them. */
const resolved = (raw: object) => {
  expect(Result.isSuccess(decodeStrict(ResolvedChoices, raw))).toBe(true);
  return read(ResolvedChoices, raw) as never;
};
const name = (layer: string) => `<${layer}>`;

describe("what the choice editor shows beneath a layer", () => {
  const choices = resolved({
    // Set in the add being edited, over the profile's 720p.
    "quality.height": {
      value: 1080,
      layer: "add",
      source: "set",
      reason: reason("add"),
      beneath: { value: 720, layer: "profile", source: "built_in" },
    },
    // From the user's defaults, beneath the add.
    "subtitles.languages": {
      value: ["en"],
      layer: "defaults",
      source: "set",
      reason: reason("defaults"),
    },
    // Automatic, waiting on the probe.
    kind: {
      layer: "shipped",
      source: "automatic",
      reason: { code: "planner_pick", message: "Arroxy's pick for this item" },
      pending: true,
    },
  });
  const below = beneathOf(choices, "add", name);

  it("for a choice this layer sets, says what unsetting it would give, and whose that is", () => {
    expect(below["quality.height"]).toMatchObject({
      value: 720,
      source: "built_in",
      name: "<profile>",
    });
  });

  it("for a choice a lower layer sets, says its value and which layer set it", () => {
    expect(below["subtitles.languages"]).toMatchObject({
      value: ["en"],
      source: "set",
      layer: "defaults",
      name: "<defaults>",
    });
  });

  it("for an Automatic choice, keeps the core's reason and that it waits on the link's lookup", () => {
    expect(below.kind).toMatchObject({
      source: "automatic",
      reason: { code: "planner_pick" },
      pending: true,
    });
  });

  it("for a choice this layer sets with nothing beneath, reads Automatic", () => {
    const only = beneathOf(
      resolved({ folder: { value: "~/x", layer: "add", source: "set", reason: reason("add") } }),
      "add",
      name,
    );
    expect(only.folder).toMatchObject({ source: "automatic" });
    expect(only.folder?.value).toBeUndefined();
  });

  // What the editor shows while the core's plan is on its way, refused, or
  // answered (DESIGN.md, a wait shows by how long it lasts): never a wait
  // without end, and never a guess while the answer is on its way.
  it("is on its way until the core answers, and known once it answers, even with nothing planned for the layer; refused, it says so over what an answer standing in said", () => {
    const retry = () => {};
    const plan = { planned: [] };
    const problems = [
      { kind: "problem" as const, code: "invalid", message: "Not a value this core accepts" },
    ];
    expect(
      beneathFrom({ plan: undefined, failed: undefined, retry }, undefined, "add", name),
    ).toEqual({ _tag: "waiting" });
    expect(beneathFrom({ plan, failed: undefined, retry }, undefined, "add", name)).toEqual({
      _tag: "known",
      below: {},
    });
    expect(beneathFrom({ plan, failed: undefined, retry }, choices, "add", name)).toEqual({
      _tag: "known",
      below,
    });
    expect(
      beneathFrom({ plan: undefined, failed: { problems }, retry }, undefined, "add", name),
    ).toEqual({ _tag: "failed", problems, retry, below: {} });
    // A refusal of the draft asked about wins over the last answer standing in.
    expect(
      beneathFrom({ plan, failed: { problems: undefined }, retry }, choices, "add", name),
    ).toEqual({ _tag: "failed", problems: undefined, retry, below });
  });
});

describe("how a choice's value reads", () => {
  // The window's English catalog, as the window loads it.
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({
    lng: "en",
    resources: { en: { translation: { ...en, code: catalogs.en } } },
    initAsync: false,
  });
  const x = { t: i18n.t.bind(i18n), lang: "en", number: (n: number) => String(n) };
  it("reads a task's none as off, whatever kind of value the choice holds, and a section's as the whole item; a value that only reads as none stays itself", () => {
    for (const k of ["filter.media", "filter.live", "subtitles.tracks"] as const)
      expect(valueText(x, k, "none")).toBe("Off");
    expect(valueText(x, "section.range", "none")).toBe(valueText(x, "section.range", {}));
    // A name template that reads "none" is a template: a name level takes no none.
    expect(valueText(x, "names.show", "none")).not.toBe("Off");
  });
  it("reads a tagged value, such as which sound tracks, as words with its numbers, its languages by name", () => {
    expect(valueText(x, "soundTracks", { _tag: "single" })).toBe("The original only");
    expect(valueText(x, "seedLimit", { _tag: "ratio", ratio: 2 })).toBe(
      "Until it has shared 2 times its size",
    );
    expect(valueText(x, "seedLimit", { _tag: "ratio", ratio: 1 })).toBe(
      "Until it has shared as much as its size",
    );
    expect(valueText(x, "seedLimit", { _tag: "seeded", seeded: 3 * 3_600_000 })).toBe(
      "For 3 hours",
    );
    // Whole days read in days, never as 168 hours.
    expect(valueText(x, "seedLimit", { _tag: "seeded", seeded: 7 * 86_400_000 })).toBe(
      "For 7 days",
    );
    expect(valueText(x, "soundTracks", { _tag: "selected", languages: ["en", "fr"] })).toBe(
      "English and French",
    );
    // One no ICU names (`xyz`, as the app's trimmed one has none for `mfe`) in words that show its tag.
    expect(valueText(x, "soundTracks", { _tag: "selected", languages: ["en", "xyz"] })).toBe(
      "English and Language \u201cxyz\u201d",
    );
  });

  it("reads a list of values, such as which segment types, as each one's words, and an empty one as None", () => {
    expect(valueText(x, "sponsorBlock.categories", ["sponsor", "selfpromo"])).toBe(
      "Sponsors and Self-promotion",
    );
    expect(valueText(x, "sponsorBlock.categories", [])).toBe("None");
    expect(valueText(x, "filter.tab", ["videos", "streams"])).toBe("Videos and Past live streams");
    expect(valueText(x, "filter.media", ["audio"])).toBe("Audio");
    // Languages by name, as a sound track's are.
    expect(valueText(x, "filter.language", ["en", "uk"])).toBe("English and Ukrainian");
  });

  // An entry filter's range reads each end in the unit a person types it in.
  it("reads a range by its ends in their units: a length as a time, a size with its unit, a day by its date, a place in the list, and no ends as no limit", () => {
    expect(valueText(x, "filter.duration", { max: 600_000 })).toBe("At most 10:00");
    expect(valueText(x, "filter.duration", { min: 90_000, max: 3_600_000 })).toBe(
      "1:30 to 1:00:00",
    );
    expect(valueText(x, "filter.size", { min: 500_000_000 })).toBe("At least 500 MB");
    expect(valueText(x, "filter.views", { min: 1000 })).toBe("At least 1000");
    expect(valueText(x, "filter.date", { after: "2024-03-01" })).toBe("From Mar 1, 2024");
    expect(valueText(x, "filter.position", { min: 51, max: 100 })).toBe("Places 51 to 100");
    expect(valueText(x, "filter.position", { max: 10 })).toBe("Up to place 10");
    expect(valueText(x, "filter.duration", {})).toBe("No limit");
  });

  // On a Mac the videos place is the Movies folder, so the words
  // alone say too little, and the client never joins the place with the
  // folders under it: the core's folder reads as served, then the folders as typed.
  it("shows a place's folder as the core serves it between its words and the folders under it", () => {
    const served = {
      ...x,
      name: { placeFolder: (p: string) => (p === "videos" ? "/Users/ann/Movies" : undefined) },
    };
    expect(valueText(served, "folder", "videos")).toBe(
      "\u2066Videos folder (/Users/ann/Movies)\u2069",
    );
    expect(valueText(served, "folder", "videos/Channels/Talks")).toBe(
      "\u2066Videos folder (/Users/ann/Movies) / Channels / Talks\u2069",
    );
    // A place this core serves none for reads as its words, and a path as written.
    expect(valueText(served, "folder", "music")).toBe("Music folder");
    expect(valueText(served, "folder", "/srv/media")).toBe("/srv/media");
  });

  // Hand-written, modeled on YouTube's premium 1080p (616) beside its plain
  // file (137), whose height and codec are the same (the offer's format labels).
  it("reads two copies of one picture apart by what the site marks on them, whether the task's offer still has them or only what was seen, and a flaw it has no words for, which a newer core may name, by its code", () => {
    const plain = { id: "137", carries: ["picture"], height: 1080, videoCodec: "h264" };
    const premium = {
      ...plain,
      id: "616",
      segmented: true as const,
      enhancedBitrate: true as const,
    };
    const odd = { ...plain, id: "odd", flaw: "smudged" };
    const words = (format: string) =>
      exactText(x, [{ format, parts: ["picture"] }], [plain, premium, odd]);
    expect(words("137")).toBe("1080p H.264");
    expect(words("616")).toBe("1080p H.264 (Streamed, Enhanced bitrate)");
    expect(words("odd")).toBe("1080p H.264 (smudged)");
    // The offer gone, what was seen of each reads the same.
    const seen = (f: typeof premium | typeof odd | typeof plain) => {
      const { id, carries, height, videoCodec, ...marks } = f;
      return exactText(x, [
        { format: id, parts: carries, seen: { height, codec: videoCodec, ...marks } as never },
      ]);
    };
    expect(seen(plain)).toBe("1080p H.264");
    expect(seen(premium)).toBe("1080p H.264 (Streamed, Enhanced bitrate)");
    expect(seen(odd)).toBe("1080p H.264 (smudged)");
  });

  it("reads a name template as its fields' names, never as the template", () => {
    expect(valueText(x, "names.item", "{title} [{id}]")).toBe("‹title› [‹site id›]");
    expect(valueText(x, "names.list", "{list}")).toBe("‹list title›");
    expect(valueText(x, "names.item", "{track|place:02} {title}")).toBe(
      "‹track number or place in the list› ‹title›",
    );
  });
});

describe("where subtitles go is one row over its switches", () => {
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({
    lng: "en",
    resources: { en: { translation: { ...en, code: catalogs.en } } },
    initAsync: false,
  });
  const x = {
    t: i18n.t.bind(i18n),
    has: (k: string) => i18n.exists(k),
    lang: "en",
    number: String,
    code: (kind: string, c: { readonly code: string }) => `${kind}.${c.code}`,
    name: { profile: (p: string) => p },
  } as never;
  const given = (layer: string, value: unknown) => ({
    value,
    layer,
    source: layer === "shipped" ? "automatic" : "set",
    reason: reason(layer),
  });
  /** What the core resolves: whether the subtitles come, what the switches read, and what they come to. */
  const core = (
    files: object,
    inside: object,
    subtitles: {
      readonly value: unknown;
      readonly layer: string;
      readonly where?: object;
      readonly beneath?: object;
    },
    languages: object = {},
  ) =>
    resolved({
      kind: given("shipped", "video"),
      "extras.subtitles": files,
      "embed.subtitles": inside,
      "subtitles.languages": {
        ...given("defaults", ["de"]),
        ...languages,
        subtitles: { source: "set", ...subtitles },
      },
    });
  const editor = (values: object, choices: never, layer: "add" | "profile", query?: string) => {
    const written: Array<object> = [];
    const e = editorOf(x, {
      values: values as Draft,
      off: nothingOff,
      onChange: (v) => written.push(v),
      below: beneathOf(choices, layer, name),
      here: layer === "add" ? "download" : "profile",
      edit: () => {},
      query,
    });
    const lines = [...e.lead, ...e.sections.flatMap((s) => s.lines)];
    const at = (label: string) => lines.find((l) => l.label === label);
    return { e, at, written, place: at("Where subtitles go") };
  };
  const place = (value: string, layer: string, beneath?: object) => ({
    value,
    layer,
    source: layer === "shipped" ? "automatic" : "set",
    ...(beneath && { beneath }),
  });

  // Separate files for this download alone, over a profile that puts them inside, in your
  // defaults' German.
  const filesHere = core(
    given("add", true),
    { ...given("add", false), beneath: { value: true, layer: "profile", source: "set" } },
    {
      value: ["de"],
      layer: "add",
      where: place("files", "add", place("inside", "profile")),
    },
  );
  it("says what they come to over every layer, marks it as the layer's that set any, and names what lies beneath", () => {
    const here = editor({ "extras.subtitles": true, "embed.subtitles": false }, filesHere, "add");
    expect(here.place).toMatchObject({
      text: "As separate files",
      tone: "download",
      unset: { text: "Inside the video" },
    });
    // A profile saved with files alone, over defaults that put them inside.
    const one = editor(
      { "extras.subtitles": true },
      core(given("profile", true), given("defaults", true), {
        value: ["de"],
        layer: "profile",
        where: place("both", "profile", place("inside", "defaults")),
      }),
      "profile",
    );
    expect(one.place).toMatchObject({ text: "Both", tone: "profile" });
    for (const r of [here, one])
      for (const label of ["Subtitles inside the video file", "Subtitles as separate files"])
        expect(r.at(label)).toBeUndefined();
  });

  it("is named by its own words where a setting made for one place says why it does nothing", () => {
    const needs = (choice: string) => ({
      inactive: { code: "needs_choice", message: "", params: { choice } },
    });
    const { at } = editor(
      { "embed.showSubtitles": true, "subtitles.format": "vtt" },
      {
        ...(filesHere as object),
        "embed.showSubtitles": { ...given("add", true), ...needs("embed.subtitles") },
        "subtitles.format": { ...given("add", "vtt"), ...needs("extras.subtitles") },
      } as never,
      "add",
    );
    expect(at("Play with subtitles on")!.inactiveText).toBe("Used only with “Inside the video” on");
    expect(at("Subtitle format")!.inactiveText).toBe("Used only with “As separate files” on");
  });

  it("writes every switch at once, takes them all back, and shows a pick before the core has read it", () => {
    const { place: row, written } = editor({}, filesHere, "add");
    for (const v of ["files", "inside", "both", "transcripts", undefined]) row!.set(v);
    expect(written).toEqual([
      { "extras.subtitles": true, "embed.subtitles": false },
      { "extras.subtitles": false, "embed.subtitles": true },
      { "extras.subtitles": true, "embed.subtitles": true },
      { "extras.subtitles": false, "embed.subtitles": false, "extras.subtitleText": true },
      {},
    ]);
    for (const [i, text] of [
      [1, "Inside the video"],
      [3, "Only in Transcripts"],
    ] as const)
      expect(editor(written[i]!, filesHere, "add").place).toMatchObject({ text });
  });

  it("is gone while subtitles are off, which the Subtitles row says and turns round, though the switches say it: a search for either's name finds that row", () => {
    const off = { "extras.subtitles": false, "embed.subtitles": false };
    const {
      place: row,
      at,
      written,
    } = editor(
      off,
      core(given("add", false), given("add", false), { value: "off", layer: "add" }),
      "add",
    );
    expect(row).toBeUndefined();
    expect(at("Subtitles")).toMatchObject({ text: "Off" });
    at("Subtitles")!
      .acts.find((a) => a.code === "undo")!
      .run();
    at("Subtitles")!.set(["de"]);
    expect(written).toEqual([{}, { "subtitles.languages": ["de"] }]);
    const found = editor(
      off,
      core(given("add", false), given("add", false), { value: "off", layer: "add" }),
      "add",
      "inside the video file",
    ).e.found!.lines.map((l) => l.label);
    expect(found).toContain("Subtitles");
    expect(found).not.toContain("Where subtitles go");
  });

  it("stands aside on a finished file, whose Embed is the one switch", () => {
    const e = editorOf(x, {
      values: {},
      off: nothingOff,
      onChange: () => {},
      below: beneathOf(filesHere, "add", name, [], true),
      lead: ["embed.subtitles"],
      edit: () => {},
    });
    expect(e.lead.map((l) => l.label)).toEqual(["Subtitles inside the video file"]);
  });

  it("keeps separate files alone as languages are picked, so an inside beneath doesn't come back, also where the layer only says not inside", () => {
    const files = { "extras.subtitles": true, "embed.subtitles": false };
    for (const values of [files, { "embed.subtitles": false }]) {
      const { at, written } = editor(values, filesHere, "add");
      at("Subtitles")!.set(["en"]);
      expect(written).toEqual([{ ...files, "subtitles.languages": ["en"] }]);
    }
  });

  it("goes back to off as the subtitles picked here are undone, though this layer says where they go", () => {
    const values = {
      "subtitles.languages": ["de"],
      "extras.subtitles": false,
      "embed.subtitles": true,
    };
    const { at, written } = editor(
      values,
      core(given("add", false), given("add", true), {
        value: ["de"],
        layer: "add",
        beneath: { value: "off", layer: "shipped", source: "automatic" },
        where: place("inside", "add", place("files", "shipped")),
      }),
      "add",
    );
    at("Subtitles")!
      .acts.find((a) => a.code === "undo")!
      .run();
    expect(written).toEqual([{}]);
  });

  // Just this once's Off over a profile that has none: German inside, picked before, goes whole.
  it("is off once Off is picked where the profile has none, though the switches said inside", () => {
    const paste = {
      "subtitles.languages": ["de"],
      "extras.subtitles": false,
      "embed.subtitles": true,
    } as Draft;
    expect(withSubtitles(paste, [], { where: "inside", under: "off", inherits: true })).toEqual({});
  });

  it("stays in sight in a profile that makes audio, as a value it keeps for videos, also once its languages are undone", () => {
    const no = { inactive: { code: "not_for_kind", message: "", params: { kind: "audio" } } };
    const files = { kind: "audio", "extras.subtitles": true, "embed.subtitles": false };
    const { e, written } = editor(
      { ...files, "subtitles.languages": ["de"] },
      core(
        { ...given("profile", true), ...no },
        { ...given("profile", false), ...no },
        {
          value: "off",
          layer: "profile",
          beneath: { value: "off", layer: "defaults", source: "set" },
        },
        no,
      ),
      "profile",
    );
    expect(e.kept.map((l) => [l.label, l.text])).toContainEqual([
      "Where subtitles go",
      "As separate files",
    ]);
    e.kept.find((l) => l.label === "Subtitles")!.set(undefined);
    expect(written).toEqual([files]);
  });

  it("takes a pin of either switch as its own, and unpinning it takes both off", () => {
    const old = { pinned: ["embed.subtitles", "loudness"] };
    const e = editorOf(x, {
      values: {},
      off: nothingOff,
      onChange: () => {},
      below: beneathOf(filesHere, "add", name),
      pins: { pins: old, pin: () => {} },
      edit: () => {},
    });
    expect(e.lead.map((l) => l.label)).toContain("Where subtitles go");
    expect(withPin(old, { choice: "extras.subtitles", on: false, kind: "video" }).pinned).toEqual([
      "loudness",
    ]);
  });
});

describe("typing in Title contains", () => {
  const typed = (text: string, held?: object, beneath?: object) =>
    typedValue("filter.title", text, held, beneath);

  it("keeps the words that turn a video away, which the row can't show, whether they are set here or beneath", () => {
    const held = { matches: ["cats"], excludes: ["trailer"] };
    expect(typed("dogs", held)).toEqual({ matches: ["dogs"], excludes: ["trailer"] });
    expect(typed("", held)).toEqual({ excludes: ["trailer"] });
    expect(typed("dogs", undefined, held)).toEqual({ matches: ["dogs"], excludes: ["trailer"] });
    expect(typed("", undefined, held)).toBeUndefined();
  });

  it("keeps several words several, whether they are set here or beneath, and one word with a comma one", () => {
    const held = { matches: ["cats", "dogs"] };
    expect(typed("cats, dogs, birds", held)).toEqual({ matches: ["cats", "dogs", "birds"] });
    expect(typed("cats, ", held)).toEqual({ matches: ["cats"] });
    expect(typed("cats, birds", undefined, held)).toEqual({ matches: ["cats", "birds"] });
    expect(typed("Hello, world", { matches: ["Hello"] })).toEqual({ matches: ["Hello, world"] });
  });
});

// A release turns off the comic books and the PDFs, which leaves each of the two
// "As the site serves it" alone.
it("a choice a release leaves nothing to pick for has no row and isn't found, but one someone set keeps its row, so it can be undone", () => {
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({
    lng: "en",
    resources: { en: { translation: { ...en, code: catalogs.en } } },
    initAsync: false,
  });
  const x = { t: i18n.t.bind(i18n), lang: "en", number: String } as never;
  const rows = (values: object, below: object = {}, query?: string, applied?: object) => {
    const e = editorOf(x, {
      values: values as Draft,
      off: partsOff(offInRelease),
      onChange: () => {},
      below: below as never,
      here: "defaults",
      edit: () => {},
      query,
      applied: applied as Draft | undefined,
    });
    const lines =
      query === undefined
        ? [...e.lead, ...e.sections.flatMap((s) => s.lines)]
        : (e.found?.lines ?? []);
    return lines.map((l) => l.key).filter((k) => k.startsWith("container."));
  };
  expect(rows({})).toEqual(["container.video", "container.audio"]);
  expect(rows({}, {}, "Document file type")).not.toContain("container.documents");
  expect(rows({ "container.images": "ask" })).toContain("container.images");
  expect(
    rows(
      {},
      { "container.documents": { value: "auto", source: "automatic", askedBy: "defaults" } },
    ),
  ).toContain("container.documents");
  // Taken back, it stays until that is applied.
  expect(rows({}, {}, undefined, { "container.images": "ask" })).toContain("container.images");
});
