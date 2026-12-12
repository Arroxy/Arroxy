// What each row of the choice editor says lies beneath the layer it edits,
// from the choices the core resolved (contract ResolvedChoices; ARCHITECTURE.md,
// Choices, profiles and settings): whose value applies, and whether a user
// set it, a built-in gives it or it is Automatic.
import { Result } from "effect";
import {
  DefaultsLayer,
  Layer,
  ProfileLayer,
  ResolvedChoices,
  profileFields,
} from "@arroxy/contract/choices";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { describe, expect, it } from "vitest";
import i18next from "i18next";
import ICU from "i18next-icu";
import { catalogs } from "@arroxy/client/catalogs";
import en from "../src/locales/en.json" with { type: "json" };
import { beneathFrom, beneathOf, choiceGroups } from "../src/view/choices.ts";
import { exactText, valueText } from "../src/view/value.ts";
import { isSection } from "../src/screens/choices/SectionIcon.tsx";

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

  it("for a built-in's own value in the profile being edited, shows that value, not what lies under it", () => {
    const profile = beneathOf(
      resolved({
        "quality.height": {
          value: 720,
          layer: "profile",
          source: "built_in",
          reason: { code: "built_in", message: "What the built-in profile ships" },
          beneath: { value: 1080, layer: "defaults", source: "set" },
        },
      }),
      "profile",
      name,
    );
    expect(profile["quality.height"]).toMatchObject({ value: 720, source: "built_in" });
  });

  it("over a download's own layer, for a choice it sets under a started value, says what clearing it gives; for its add's, that value", () => {
    // An entry's task: its own layer sets the height a started fetch
    // hides; its add, a layer beneath, sets the folder.
    const own = beneathOf(
      resolved({
        "quality.height": {
          value: 1080,
          layer: "started",
          source: "set",
          reason: reason("started"),
          own: { later: 720 },
          beneath: { value: "any", layer: "shipped", source: "automatic" },
        },
        folder: { value: "~/x", layer: "add", source: "set", reason: reason("add") },
      }),
      null,
      name,
    );
    expect(own["quality.height"]).toMatchObject({ value: "any", source: "automatic" });
    expect(own.folder).toMatchObject({ value: "~/x", layer: "add" });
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

  // A folder stored by its place's name.
  it("reads a folder named by its place as the place's words and the folders under it, and a path as written", () => {
    expect(valueText(x, "folder", "videos")).toBe("Videos folder");
    expect(valueText(x, "folder", "videos/Channels")).toBe("Videos folder / Channels");
    expect(valueText(x, "folder", "/srv/media")).toBe("/srv/media");
    expect(valueText(x, "folder", "~/Films")).toBe("~/Films");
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
      "Videos folder (\u2066/Users/ann/Movies\u2069)",
    );
    expect(valueText(served, "folder", "videos/Channels/Talks")).toBe(
      "Videos folder (\u2066/Users/ann/Movies\u2069) / Channels / Talks",
    );
    // A place this core serves none for reads as its words, and a path as written.
    expect(valueText(served, "folder", "music")).toBe("Music folder");
    expect(valueText(served, "folder", "/srv/media")).toBe("/srv/media");
  });

  // Exact formats read as the format grid words the same height, codec and
  // bitrate, whether the task's offer still has them or only what was seen.
  it("reads exact formats as the grid words them, leaving out what isn't known, and a format nothing is known of as its id", () => {
    const picture = { id: "1080-vp9", carries: ["picture"], height: 1080, videoCodec: "vp9" };
    const sound = { id: "251", carries: ["sound:en"], audioCodec: "opus", audioBitrate: 160_000 };
    expect(
      exactText(
        x,
        [
          { format: "1080-vp9", parts: ["picture"] },
          { format: "251", parts: ["sound:en"] },
        ],
        [picture, sound],
      ),
    ).toBe("1080p VP9, Opus 160 kbit/s");
    expect(
      valueText(x, "quality.formats", [
        { format: "gone", parts: ["picture"], seen: { height: 1080, codec: "vp9" } },
        { format: "gone2", parts: ["sound:en"], seen: { codec: "opus", bitrate: 160_000 } },
      ]),
    ).toBe("1080p VP9, Opus 160 kbit/s");
    expect(
      valueText(x, "quality.formats", [
        { format: "gone", parts: ["picture"], seen: { height: 1080 } },
        { format: "251", parts: ["sound:en"] },
      ]),
    ).toBe("1080p, 251");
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

  // Hand-written, modeled on the offer the core makes of the fixture site's
  // opaque file (`packages/fixture-site/src/site.ts`): its one format has a
  // file type and a size, and nothing else.
  it("reads a format its offer knows only the file type of, such as a document's, as that type", () => {
    const document = { id: "original", carries: ["document:1"], container: "mp4", size: 262_144 };
    expect(exactText(x, [{ format: "original", parts: ["document:1"] }], [document])).toBe("MP4");
  });

  it("reads a name template as its fields' names, never as the template", () => {
    expect(valueText(x, "names.item", "{title} [{id}]")).toBe("‹title› [‹site id›]");
    expect(valueText(x, "names.list", "{list}")).toBe("‹list title›");
    expect(valueText(x, "names.item", "{track|place:02} {title}")).toBe(
      "‹track number or place in the list› ‹title›",
    );
  });
});

// Every value the editor offers is one the contract takes where it is written.
// A choice of several values sets a list of them, so each is offered as one.
describe("the choice editor", () => {
  const offered = choiceGroups.flatMap((g) =>
    g.rows.flatMap((r) =>
      [...r.values.map((v) => (r.control === "several" ? [v] : v)), "ask"].map(
        (v) => [r.key, v] as const,
      ),
    ),
  );

  it.each(choiceGroups.map((g) => g.id))("gives the %s group an icon for its heading", (id) => {
    expect(isSection(id)).toBe(true);
  });

  it.each(offered)("offers %s: %j, which an add's layer accepts", (key, value) => {
    expect(Result.isSuccess(decodeStrict(Layer, { [key]: value }))).toBe(true);
  });

  it.each(offered.filter(([k]) => k in profileFields))(
    "offers %s: %j, which a profile and the defaults accept",
    (key, value) => {
      expect(Result.isSuccess(decodeStrict(ProfileLayer, { [key]: value }))).toBe(true);
      expect(Result.isSuccess(decodeStrict(DefaultsLayer, { [key]: value }))).toBe(true);
    },
  );
});
