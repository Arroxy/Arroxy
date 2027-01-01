// The window's words for what the core names by code, as it mounts the
// client's catalogs (packages/client/test/catalog.test.ts holds their own
// checks): a code the catalog lacks reads as the core's English
// (ARCHITECTURE.md, Contract and handshake), a time as the time it is, an
// action with its site's name and its reach.
import { catalogs } from "@arroxy/client/catalogs";
import { names, namer, noNames } from "@arroxy/client/names";
import { text } from "@arroxy/client/text";
import { globSync, readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { actionLabel, i18n, languages, paramWords, withProfiles } from "../src/lib/i18n.ts";
import { pseudoLocales } from "../src/lib/pseudo.ts";
import { catalogFile } from "./catalogFiles.ts";

vi.stubGlobal("fetch", catalogFile);

it("names a code's time as the time it is, with the day only when it isn't today", () => {
  const t = i18n.t.bind(i18n);
  const today = new Date(2026, 10, 12, 9, 0).getTime();
  const hold = (at: Date) => ({
    code: "not_yet",
    message: "Not available until …",
    params: { at: at.toISOString() },
  });
  const words = (c: { params: unknown }) => paramWords("en", today, c.params);
  // ICU puts a narrow or a plain space before "PM", by its version.
  const read = (c: ReturnType<typeof hold>) => text(t, "hold", c, words(c)).replace(/\s/gu, " ");
  const later = hold(new Date(2026, 10, 12, 14, 30));
  expect(read(later)).toBe("Not available until 2:30 PM");
  const tomorrow = hold(new Date(2026, 10, 13, 14, 30));
  expect(read(tomorrow)).toBe("Not available until Nov 13, 2026, 2:30 PM");
});

it("labels an action with its site's name and its languages by name in English, and one on a set with how many it reaches or, where the window has no words for that set, by its code's own words, and words a notice's list of choices by their names", () => {
  const t = i18n.t.bind(i18n);
  // The names the core serves (hand-written, modeled on its schema's `sites`).
  const name = namer(t, names({ sites: [{ site: "youtube", name: "YouTube" }] }));
  const label = (a: Parameters<typeof actionLabel>[3]) =>
    actionLabel(t, "en", 0, a, undefined, name);
  expect(label({ code: "turn_on_sign_in", message: "", params: { site: "youtube" } })).toBe(
    "Turn on sign-in to YouTube and retry",
  );
  expect(label({ code: "take_languages", message: "", params: { languages: ["en", "fr"] } })).toBe(
    "Download the subtitles in English and French",
  );
  expect(label({ code: "pause", message: "Pause", reach: { count: 3 } })).toBe("Pause 3");
  // Bug: an action on a set with no words of the window's own for its reach,
  // as Resume all, read as the core's English in every language.
  expect(label({ code: "resume_all", message: "the core's words", reach: { count: 2 } })).toBe(
    "Resume all",
  );
  // As the window words a notice, its times worded on top.
  const nothingKept = {
    code: "nothing_kept",
    message: "",
    params: { count: 2, filters: ["filter.language", "quality.height"], entryWord: "items" },
  };
  expect(text(t, "notice", nothingKept, paramWords("en", 0, nothingKept.params), name)).toBe(
    "Nothing kept to download: “Only videos in these languages” and “Highest quality” turned 2 items away",
  );
});

it("lists each language it has a catalog file for, holds only English's words until it turns to another, then that one's, the client's mounted under `code`, so a language shipped can't miss its entry", async () => {
  const files = readdirSync(new URL("../src/locales/", import.meta.url))
    .filter((f) => f.endsWith(".json") && !f.endsWith(".source.json"))
    .map((f) => f.slice(0, -".json".length));
  const real = languages.filter((l) => !(pseudoLocales as ReadonlyArray<string>).includes(l));
  expect(real.toSorted()).toEqual(files.toSorted());
  const held = () => real.filter((l) => i18n.hasResourceBundle(l, "translation"));
  expect(held()).toEqual(["en"]);
  for (const lang of real) {
    await i18n.changeLanguage(lang);
    expect(i18n.resolvedLanguage).toBe(lang);
    const own = JSON.parse(
      readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), "utf8"),
    );
    // Without the unseen marks Arabic's values are isolated by (src/lib/direction.ts).
    const words = JSON.stringify(i18n.getResourceBundle(lang, "translation"));
    expect(JSON.parse(words.replace(/[\u2068\u2069]/gu, ""))).toEqual({
      ...own,
      code: catalogs[lang as keyof typeof catalogs],
    });
  }
  expect(held().toSorted()).toEqual(files.toSorted());
  await i18n.changeLanguage("en");
});

it("words a list's entries by its site's word inside each sentence that names them, one or many, so a translated sentence names them in its own language with the form its count needs", async () => {
  const t = i18n.t.bind(i18n);
  const download = (count: number, entryWord: string) =>
    t("question.addEntries", { count, entryWord });
  expect([download(1, "videos"), download(3, "tracks"), download(2, "posts")]).toEqual([
    "Download 1 video",
    "Download 3 tracks",
    "Download 2 posts",
  ]);
  expect(t("question.entries", { entryWord: "videos" })).toBe("Which videos?");
  expect(t("chooser.rest", { count: 200, entryWord: "posts" })).toBe("The other 200 posts");
  expect(t("chooser.tickAll", { entryWord: "items" })).toBe("Tick every item");
  // Arabic counts with a dual and other forms: a translated sentence reads Arabic throughout.
  const ar = JSON.parse(readFileSync(new URL("../src/locales/ar.json", import.meta.url), "utf8"));
  await i18n.changeLanguage("ar");
  const shown = [
    ...(ar.question?.addEntries
      ? [2, 299].map((count) => i18n.t("question.addEntries", { count, entryWord: "videos" }))
      : []),
    ...(ar.question?.entries ? [i18n.t("question.entries", { entryWord: "tracks" })] : []),
  ];
  await i18n.changeLanguage("en");
  expect(shown.filter((s) => /\p{Script=Latin}/u.test(s))).toEqual([]);
});

it("repeats no device preference's name word for word in the window's own words: Settings, first start and the import's report read it from the client's catalog", () => {
  const source = (url: URL) => JSON.parse(readFileSync(url, "utf8")) as object;
  // Each leaf's English: a node with a note holds its text.
  const texts = (node: object): string[] => {
    const leaf = node as { note?: unknown; text?: unknown };
    return typeof leaf.note === "string" && typeof leaf.text === "string"
      ? [leaf.text]
      : Object.values(node).flatMap((v) => (typeof v === "object" && v !== null ? texts(v) : []));
  };
  const client = source(new URL("../../client/src/locales/en.source.json", import.meta.url)) as {
    value: { DevicePref: object };
  };
  const names = new Set(texts(client.value.DevicePref));
  const own = texts(source(new URL("../src/locales/en.source.json", import.meta.url)));
  expect(own.filter((w) => names.has(w))).toEqual([]);
});

it("words a notice's profiles by the names of the profile records the window watches: a given name, a built-in by the catalog, an unseen key as itself", () => {
  const t = i18n.t.bind(i18n);
  // Hand-written, modeled on the profile records the window watches.
  const record = (key: string, name: string) => ({
    ref: { _tag: "profile", key },
    spec: { name },
    message: name,
  });
  const name = namer(
    t,
    withProfiles(noNames, [record("p_gone", "Old"), record("p_1", "My videos")]),
  );
  const notice = (profile: string, now: string) => ({
    code: "device_profile_removed",
    message: "",
    params: { profile, now },
  });
  expect(text(t, "notice", notice("p_gone", "p_1"), undefined, name)).toBe(
    "Its profile Old was removed, so it uses My videos",
  );
  expect(text(t, "notice", notice("p_gone", "builtin.720p"), undefined, name)).toBe(
    "Its profile Old was removed, so it uses 720p video",
  );
  expect(text(t, "notice", notice("p_x", "p_1"), undefined, name)).toBe(
    "Its profile p_x was removed, so it uses My videos",
  );
});

it("has each text the window asks for by name, where a key it lacks shows as the key itself", () => {
  const src = new URL("../src/", import.meta.url);
  const asked = globSync("**/*.{ts,tsx}", { cwd: src }).flatMap((file) =>
    // What a call of `t` starts with: a key, or the keys a condition picks from.
    [...readFileSync(new URL(file, src), "utf8").matchAll(/\bt\(([^(){}]*)/g)].flatMap(
      ([, first]) =>
        [...first!.matchAll(/(?:^|[?:])\s*"([\w-]+(?:\.[\w-]+)+)"/g)].map(([, key]) => ({
          file,
          key: key!,
        })),
    ),
  );
  expect(asked.length).toBeGreaterThan(1000);
  expect(asked.filter(({ key }) => !i18n.exists(key))).toEqual([]);
});
