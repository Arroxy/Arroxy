// Which release notes a person has not been told, and their words in a
// language (release-notes.ts).

import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { plainNotes, shippedNotes, worded, type ReleaseNotes } from "../src/release-notes.ts";

const full: ReleaseNotes = {
  version: "1.2.0",
  intro: ["Welcome."],
  sections: [
    { kind: "highlight", entries: [{ lead: "News.", text: "It works." }] },
    { kind: "fix", entries: [{ text: "One." }, { text: "Two." }] },
    { kind: "note", entries: [{ text: "Know this." }] },
  ],
};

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

it("has the notes' words for each language it has a catalog file for, so a language shipped can't miss its entry", () => {
  const files = readdirSync(new URL("../src/locales/", import.meta.url))
    .filter((f) => f.endsWith(".json") && !f.endsWith(".source.json"))
    .map((f) => f.slice(0, -".json".length));
  expect(Object.keys(shippedNotes.words).toSorted()).toEqual(files.toSorted());
});
