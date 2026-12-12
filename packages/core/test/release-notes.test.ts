// Which release notes a person has not been told, and their words in a
// language (release-notes.ts).

import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import {
  decodeReleases,
  decodeStructure,
  missingWords,
  notesSince,
  plainNotes,
  shippedNotes,
  worded,
  type ReleaseNotes,
} from "../src/release-notes.ts";

const release = (version: string): ReleaseNotes => ({
  version,
  intro: [],
  sections: [{ kind: "fix", entries: [{ text: `Fixed in ${version}.` }] }],
});
const all = plainNotes(["1.3.0", "1.2.0", "1.1.0", "1.0.0", "0.9.0"].map(release));
const versions = (told: string, running: string) =>
  notesSince(all.structure, running, told).map((r) => r.version);

it.each([
  // every release the person missed, newest first, the running one included
  ["1.0.0", "1.3.0", ["1.3.0", "1.2.0", "1.1.0"]],
  // one step
  ["1.2.0", "1.3.0", ["1.3.0"]],
  // dismissed: the running version's own notes stay, the way back to them
  ["1.3.0", "1.3.0", ["1.3.0"]],
  // a pre-release told is a version before its release
  ["1.2.0-beta.1", "1.3.0", ["1.3.0", "1.2.0"]],
  // told no version, as a new install or an upgrade from old Arroxy is
  ["predecessor", "1.3.0", ["1.3.0"]],
  // a running pre-release is after the releases before it, and shows none of its release's
  ["1.0.0", "1.2.0-beta.1", ["1.1.0"]],
  // a build that ships no notes for itself still lists the releases it follows
  ["1.0.0", "1.2.5", ["1.2.0", "1.1.0"]],
  // a core older than the one that told is never shown later releases
  ["1.3.0", "1.1.0", ["1.1.0"]],
])("a person who last saw %s on %s is shown %j", (told, running, shown) => {
  expect(versions(told, running)).toEqual(shown);
});

const full: ReleaseNotes = {
  version: "1.2.0",
  intro: ["Welcome."],
  sections: [
    { kind: "highlight", entries: [{ lead: "News.", text: "It works." }] },
    { kind: "fix", entries: [{ text: "One." }, { text: "Two." }] },
    { kind: "note", entries: [{ text: "Know this." }] },
  ],
};

it("notes are worded from the catalog by their slugs, kinds in order, a highlight's lead-in with its text", () => {
  const data = plainNotes([full]);
  expect(worded(data, data.structure)).toEqual([full]);
});

it("notes come in the best language the build has them in for the one asked, and a string a translation lacks keeps English's", () => {
  const data = plainNotes([full]);
  const en = data.words["en"] as { notes: { v1_2_0: Record<string, string> } };
  const de = {
    notes: { v1_2_0: { "fix-0": "Eins.", "highlight-0": "Es geht.", "highlight-0_lead": "Neu." } },
  };
  const both = { structure: data.structure, words: { en, de } };
  const german = worded(both, both.structure, "de-AT")[0]!;
  expect(german.sections[0]).toEqual({
    kind: "highlight",
    entries: [{ lead: "Neu.", text: "Es geht." }],
  });
  expect(german.sections[1]!.entries).toEqual([{ text: "Eins." }, { text: "Two." }]);
  expect(german.intro).toEqual(["Welcome."]);
  // Not a language the build has, and none asked: English.
  for (const asked of ["fr", undefined])
    expect(worded(both, both.structure, asked)).toEqual([full]);
});

it("a language matches by the catalogs' rule: any region of its script, never another script", () => {
  const data = plainNotes([full]);
  const en = data.words["en"];
  const zh = { notes: { v1_2_0: { "fix-0": "一。", "fix-1": "二。" } } };
  const both = { structure: data.structure, words: { en, "zh-Hans": zh } };
  const fixes = (asked: string) => worded(both, both.structure, asked)[0]!.sections[1]!.entries;
  expect(fixes("zh-CN")).toEqual([{ text: "一。" }, { text: "二。" }]);
  expect(fixes("zh")).toEqual([{ text: "一。" }, { text: "二。" }]);
  expect(fixes("zh-Hant")).toEqual([{ text: "One." }, { text: "Two." }]);
});

it("what the structure lists and the catalog lacks is named, a highlight's lead-in too", () => {
  const data = plainNotes([full]);
  expect(missingWords(data)).toEqual([]);
  const lacking = {
    structure: data.structure,
    words: { en: { notes: { v1_2_0: { "fix-0": "One." } } } },
  };
  expect(missingWords(lacking)).toEqual([
    "notes.v1_2_0.intro-0",
    "notes.v1_2_0.highlight-0",
    "notes.v1_2_0.highlight-0_lead",
    "notes.v1_2_0.fix-1",
    "notes.v1_2_0.note-0",
  ]);
});

it("notes that don't fit the record's releases are refused, so a bad file stops where it is read", () => {
  expect(decodeReleases([release("1.0.0")])).toEqual([release("1.0.0")]);
  expect(() =>
    decodeReleases([{ version: "1.0.0", intro: [], sections: [{ kind: "bug", entries: [] }] }]),
  ).toThrow(/kind/);
  expect(() =>
    decodeStructure([{ version: "1.0.0", notes: [{ slug: "a", kind: "bug" }] }]),
  ).toThrow(/kind/);
});

it("the notes the build ships are releases, each with its English words, once", () => {
  expect(missingWords(shippedNotes)).toEqual([]);
  for (const r of shippedNotes.structure) {
    expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(r.notes.length).toBeGreaterThan(0);
  }
  expect(new Set(shippedNotes.structure.map((r) => r.version)).size).toBe(
    shippedNotes.structure.length,
  );
});

it("has the notes' words for each language it has a catalog file for, so a language shipped can't miss its entry", () => {
  const files = readdirSync(new URL("../src/locales/", import.meta.url))
    .filter((f) => f.endsWith(".json") && !f.endsWith(".source.json"))
    .map((f) => f.slice(0, -".json".length));
  expect(Object.keys(shippedNotes.words).toSorted()).toEqual(files.toSorted());
});
