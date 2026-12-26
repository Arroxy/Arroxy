// Which of a paste's adds hold another option than the one the bar shows
// and what the bar says of them: the bar shows its oldest add's own
// options and writes a change to every add, and one may refuse a write the
// others take. Adds hand-written, modeled on the core's add record
// (contract `AddRecord`).
import { expect, it, vi } from "vitest";
import i18next from "i18next";
import ICU from "i18next-icu";
import { catalogs } from "@arroxy/client/catalogs";
import type { Task } from "@arroxy/client/status";
import en from "../src/locales/en.json" with { type: "json" };
import {
  pasteDiffers,
  pasteFolders,
  pasteChoices,
  pasteMixed,
  pasteNotAdded,
  pasteNotes,
  pasteOffers,
  pasteVaried,
  standIns,
} from "../src/view/paste.ts";

// The bar's writes need the window's store, which no test here reaches.
vi.mock("../src/view/layer.ts", () => ({}));

const add = (key: string, choices: Record<string, unknown>, profile: string | null = null) =>
  ({
    ref: { _tag: "add", key },
    spec: { inputs: [{ _tag: "link", url: `https://example.org/${key}` }], choices, profile },
  }) as never;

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
  // A song has no use for a height, so the video's stands for both, whichever comes first.
  const shipped = { value: 1080, layer: "shipped", source: "automatic" };
  const notUsed = { ...shipped, inactive: { code: "not_for_kind", params: { kind: "audio" } } };
  const film = plan("/a", { choices: { ...same, "quality.height": shipped } });
  const song = plan("/b", { choices: { ...same, "quality.height": notUsed } });
  for (const both of [
    [film, song],
    [song, film],
  ]) {
    expect(pasteMixed(both).size).toBe(0);
    expect(pasteChoices(both)["quality.height"]).toEqual(shipped);
  }
});

// Bug: the last subtitle language unticked equals the first link's own Off, so the line dropped it
// as no change, and a second link whose profile names a language still got its subtitles.
it("a setting that the profiles of the paste's links give different values is told apart, whatever the paste itself sets, and one they give alike isn't", () => {
  const link = (languages: unknown, on: boolean, own?: unknown) => {
    const beneath = { value: on ? languages : "off" };
    return plan("/a", {
      choices: {
        "quality.height": { value: 720, layer: "defaults" },
        "subtitles.languages":
          own === undefined
            ? { value: languages, layer: "profile", subtitles: beneath }
            : {
                value: own,
                layer: "add",
                own: {},
                beneath: { value: languages },
                subtitles: { value: own, layer: "add", beneath },
              },
      },
    });
  };
  const varied = (...plans: ReadonlyArray<ReturnType<typeof link>>) =>
    pasteVaried(plans, () => undefined)("subtitles.languages");
  expect(varied(link([], false), link(["fr"], true))).toBe(true);
  expect(varied(link([], false, ["de"]), link(["fr"], true, ["de"]))).toBe(true);
  // The same languages, which only one of the two profiles turns on.
  expect(varied(link(["fr"], false), link(["fr"], true))).toBe(true);
  expect(varied(link(["fr"], true, []), link(["fr"], true, []))).toBe(false);
  // Off either way.
  expect(varied(link("auto", false), link([], false))).toBe(false);
  // A song takes none whatever is picked.
  const song = plan("/b", {
    choices: {
      "subtitles.languages": {
        value: ["fr"],
        layer: "profile",
        inactive: { code: "not_for_kind", params: { kind: "audio" } },
        subtitles: { value: "off", layer: "profile" },
      },
    },
  });
  expect(varied(link(["fr"], true), song)).toBe(false);
  // Music saves elsewhere, which only its look-up tells.
  const two = [link([], false), link([], false)];
  const folder = (value: string) => ({ folder: { value, layer: "type_defaults" } });
  const looked = [folder("music"), folder("videos")];
  expect(
    pasteVaried(two, (q) => looked[(two as ReadonlyArray<unknown>).indexOf(q)])("folder"),
  ).toBe(true);
  // One link read for several has no chapters, which says nothing of the others' videos.
  const split = (value: string, more: object = {}) => ({
    "split.chapters": { value, layer: "shipped", source: "automatic", ...more },
  });
  const [by, not] = [plan("/a", { choices: split("on") }), split("off")];
  const none = split("off", { inactive: { code: "no_chapters" } });
  const others = [plan("/b", { choices: not }), plan("/c", { choices: not })];
  const splits = (...links: ReadonlyArray<ReturnType<typeof plan>>) =>
    pasteVaried(links, (q) => (q === by ? undefined : none))("split.chapters");
  expect(splits(by, ...others)).toBe(true);
  // A link read for itself alone has no use for it.
  expect(splits(by, others[0]!)).toBe(false);
});

it("of a paste's thousands of links a few are read for all, never one for another whose add, library type or own choices differ, and one not looked up for none", () => {
  const row = (id: string, more: object = {}) =>
    ({
      ref: { _tag: "task", id },
      add: "one",
      site: "youtube",
      readsProfile: "p",
      kind: "video",
      summary: {},
      spec: { choices: {} },
      state: { _tag: "queued" },
      rowChoices: { folder: { value: "all" }, libraryType: { value: "video" } },
      ...more,
    }) as unknown as Task;
  const rows = [
    row("a"),
    row("b", { rowChoices: { folder: { value: "all" }, libraryType: { value: "music" } } }),
    row("c"),
    row("d", { spec: { choices: { folder: "x" } } }),
    row("e", { add: "two" }),
    row("f", { summary: undefined }),
  ];
  expect(Object.fromEntries(standIns(rows))).toEqual({ a: "a", b: "b", c: "a", d: "d", e: "e" });
  // The one read goes on standing as links join before it, so nothing is read twice.
  expect(standIns([row("z"), ...rows], standIns(rows)).get("z" as Task["ref"]["id"])).toBe("a");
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

// Bug: a link of a paste that started while the rest stayed, its row gone
// from the window's look-ups, was listed as one Arroxy can't download.
it("the links not added are those the core says the add left out, numbered by their place in the paste, a repeat naming the link it repeats, never a link the window holds no row of", () => {
  const link = (url: string) => ({ _tag: "link", url });
  const paste = [
    {
      ref: { _tag: "add", key: "a" },
      spec: {
        inputs: [
          link("https://example.org/started"),
          link("https://example.org/waiting"),
          link("https://example.org/started"),
          link("magnet:?xt=urn:btih:0123"),
        ],
      },
      repeats: [{ input: 2, of: 0, task: "t_started" }],
      paste: { notAddedInputs: [2, 3] },
    },
  ] as never;
  expect(pasteNotAdded(paste)).toEqual([
    { n: 3, link: "https://example.org/started", repeat: { of: 1 } },
    { n: 4, link: "magnet:?xt=urn:btih:0123" },
  ]);
});
