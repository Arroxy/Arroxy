// Which of a paste's adds hold another option than the one the bar shows
// and what the bar says of them: the bar shows its oldest add's own
// options and writes a change to every add, and one may refuse a write the
// others take. Adds hand-written, modeled on the core's add record
// (contract `AddRecord`).
import { expect, it, vi } from "vitest";
import i18next from "i18next";
import ICU from "i18next-icu";
import { catalogs } from "@arroxy/client/catalogs";
import en from "../src/locales/en.json" with { type: "json" };
import {
  pasteDiffers,
  pasteFolders,
  pasteMixed,
  pasteNotes,
  pasteOffers,
  listDownloadWords,
} from "../src/view/paste.ts";

// The bar's writes need the window's store, which no test here reaches.
vi.mock("../src/view/layer.ts", () => ({}));

const add = (key: string, choices: Record<string, unknown>, profile: string | null = null) =>
  ({
    ref: { _tag: "add", key },
    spec: { inputs: [{ _tag: "link", url: `https://example.org/${key}` }], choices, profile },
  }) as never;

const shown = (differs: ReturnType<typeof pasteDiffers>) =>
  Object.fromEntries([...differs].map(([k, v]) => [k, v.map((d) => [d.add.ref.key, d.value])]));

it("an add that kept another value of an option, or none, than the paste's oldest is named for that option with its value, and the asked link's item or list is never a difference", () => {
  const differs = pasteDiffers([
    add("a", { "*": "ask", kind: "audio", "quality.height": 720, itemOrList: "ask" }),
    add("b", { "*": "ask", kind: "video", "quality.height": 720, itemOrList: "item" }),
    add("c", { "*": "ask", kind: "audio" }),
  ]);
  expect(shown(differs)).toEqual({ kind: [["b", "video"]], "quality.height": [["c", undefined]] });
});

it("an add that resolved another profile than the paste's oldest is named for the profile", () => {
  const differs = pasteDiffers([add("a", {}, "music"), add("b", {}, null), add("c", {}, "music")]);
  expect(shown(differs)).toEqual({ profile: [["b", null]] });
});

it("a paste whose adds all hold the same options differs nowhere", () => {
  // Equal values written apart, their keys in another order.
  const own = (soundTracks: object) => ({
    kind: "audio",
    "subtitles.languages": ["en"],
    soundTracks,
  });
  expect(
    pasteDiffers([
      add("a", own({ _tag: "selected", languages: ["en"] }), "music"),
      add("b", own({ languages: ["en"], _tag: "selected" }), "music"),
    ]).size,
  ).toBe(0);
  expect(pasteDiffers([add("a", { kind: "audio" })]).size).toBe(0);
});

// A question's prompt left as preselected (`accepted`) gives way to the layers
// below it, as no value at all does, so it is no difference between the adds,
// and the bar never has to say it in words.
it("an add that left an option as preselected holds the same as one that holds none", () => {
  const preselected = add("a", { "subtitles.languages": "accepted", kind: "audio" });
  expect(pasteDiffers([preselected, add("b", { kind: "audio" })]).size).toBe(0);
  expect(pasteDiffers([add("b", { kind: "audio" }), preselected]).size).toBe(0);
  const other = add("b", { "subtitles.languages": ["en"], kind: "audio" });
  expect(shown(pasteDiffers([other, preselected]))).toEqual({
    "subtitles.languages": [["a", undefined]],
  });
});

it("the note under an option names the links of each other value, by their rows' titles or else their links, with the value in words, Automatic for none", () => {
  const i18n = i18next.createInstance();
  // As the window mounts them: the client's catalogs under `code`, where a kind's name is.
  const translation = { ...en, code: catalogs.en };
  void i18n.use(ICU).init({ lng: "en", resources: { en: { translation } }, initAsync: false });
  const x = { t: i18n.t, lang: "en", number: (n: number) => String(n) };
  const paste = [
    add("a", { kind: "audio" }),
    add("b", { kind: "video" }, "music"),
    add("c", {}),
    add("d", { kind: "video" }),
  ];
  // b's and d's links are looked up and titled; c's has no row yet.
  const row = (add: string, title: string) =>
    ({ add, name: title, summary: { title }, input: { _tag: "link", url: "" } }) as never;
  const notes = pasteNotes(x, pasteDiffers(paste), [row("b", "Song B"), row("d", "Song D")], (k) =>
    k === "music" ? "Music" : "Your defaults",
  );
  expect(notes).toEqual({
    kind: "Differs for Song B and Song D: Video. Differs for https://example.org/c: Automatic.",
    profile: "Differs for Song B: Music.",
  });
});

// Hand-written plans, modeled on the core's `plan` answer (contract `Planned`): a link's
// folder, its resolved choices and the offers to save what the draft changed.
const plan = (
  folder: string | undefined,
  extra: {
    taken?: boolean;
    repeatOf?: string;
    choices?: Record<string, unknown>;
    changes?: ReadonlyArray<string>;
  } = {},
) =>
  ({
    input: { taken: extra.taken ?? true, repeatOf: extra.repeatOf },
    folder: folder === undefined ? undefined : { path: folder },
    choices: extra.choices ?? {},
    actions: extra.changes
      ? [
          {
            code: "save_as_profile",
            changes: extra.changes.map((choice) => ({ choice, after: 1 })),
          },
        ]
      : [],
  }) as never;
const words = { short: (v: string) => `short ${v}`, full: (v: string) => `full ${v}` };

it("the bar names each folder the paste's links save to once, in the order the links came, from the place a link's task resolved else its plan's path, never counting a repeat or a link left out, each marked a path unless it names a place", () => {
  const resolved = new Map<unknown, string>();
  const a = plan("/music");
  const b = plan("/videos");
  const c = plan("/music");
  resolved.set(b, "videos/Channels");
  const repeat = plan("/elsewhere", { repeatOf: "a" });
  const out = plan("/left", { taken: false });
  expect(
    pasteFolders([a, b, c, repeat, out], (q) => resolved.get(q), words).map((f) => f.full),
  ).toEqual(["/music", "full videos/Channels"]);
  expect(pasteFolders([a, c], () => undefined, words)).toEqual([
    { short: "/music", full: "/music", path: true },
  ]);
  resolved.set(c, "/srv/media");
  expect(
    pasteFolders([b, c], (q) => resolved.get(q), words).map(({ short, path }) => ({ short, path })),
  ).toEqual([
    { short: "short videos/Channels", path: false },
    { short: "short /srv/media", path: true },
  ]);
});

it("a source the links don't share is named mixed, and one they share is not", () => {
  const row = (layer: string, value = 720) => ({ value, layer, source: "set" });
  const same = { height: row("defaults"), kind: row("defaults", 1) };
  expect(
    pasteMixed([
      plan("/a", { choices: same }),
      plan("/b", { choices: { ...same, height: row("type_defaults") } }),
    ]),
  ).toEqual(new Set(["height"]));
  expect(pasteMixed([plan("/a", { choices: same }), plan("/b", { choices: same })]).size).toBe(0);
  // Arroxy's own height acts on a video and not on an audio track: no one reading is true of both.
  const shipped = { value: 1080, layer: "shipped", source: "automatic" };
  const notUsed = { ...shipped, inactive: { code: "not_for_kind", params: { kind: "audio" } } };
  expect(
    pasteMixed([
      plan("/a", { choices: { ...same, "quality.height": shipped } }),
      plan("/b", { choices: { ...same, "quality.height": notUsed } }),
    ]),
  ).toEqual(new Set(["quality.height"]));
});

it("the bar offers saving where every link would save the same, and else names which links would save what", () => {
  const a = plan("/a", { changes: ["kind"] });
  const b = plan("/b", { changes: ["kind"] });
  const c = plan("/c", { changes: ["kind", "quality.height"] });
  expect(pasteOffers([a, b]).plan).toBe(a);
  const split = pasteOffers([a, b, c]);
  expect(split.plan).toBeUndefined();
  expect(split.groups.map((g) => [g.plans.length, g.changes])).toEqual([
    [2, ["kind"]],
    [1, ["kind", "quality.height"]],
  ]);
});

it("a pasted list's Download, its menu's name and Add without starting say all under How many All, never under a number, and under Automatic only while what it keeps reaches every entry its site says it has, or can't be counted; else the downloads it starts", () => {
  const i18n = i18next.createInstance();
  void i18n.use(ICU).init({ lng: "en", resources: { en: { translation: en } }, initAsync: false });
  const words = (
    howMany: number | "all" | undefined,
    kept: number | undefined,
    starts: number | undefined,
    total: number | undefined,
  ) => listDownloadWords(i18n.t, { howMany, kept, starts, total, word: "videos" });
  const all = (n: number) => ({
    download: `Download all ${n}`,
    more: "More ways to download all the videos",
    paused: `Add all ${n} without starting`,
  });
  const some = (download: string) => ({
    download,
    more: "More ways to download",
    paused: "Add without starting",
  });
  // All, though the list lists fewer than its site says it has.
  expect(words("all", 298, 298, 300)).toEqual(all(298));
  // A number, though it keeps every entry, or can't be counted.
  expect(words(10, 3, 3, 3)).toEqual(some("Download 3"));
  expect(words(10, undefined, undefined, 3)).toEqual(some("Download"));
  // Automatic: every entry kept, the had ones skipped from what it starts.
  expect(words(undefined, 5, 4, 5)).toEqual(all(4));
  // Automatic and uncounted: every entry, as far as the core can tell.
  expect(words(undefined, undefined, undefined, undefined)).toEqual({
    download: "Download all",
    more: "More ways to download all the videos",
    paused: "Add all without starting",
  });
  // Automatic keeping the load limit's 1,000 of 5,000, and of a list whose site says no total.
  expect(words(undefined, 1000, 1000, 5000)).toEqual(some("Download 1,000"));
  expect(words(undefined, 10, 10, undefined)).toEqual(some("Download 10"));
});
