// Release notes written as fragments and assembled at a release
// (release-notes.ts).

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { shippedLanguages } from "../packages/client/src/language.ts";
import { shippedNotes } from "../packages/core/src/release-notes.ts";
import { pnpmSync } from "./launch.ts";
import {
  addRelease,
  assemble,
  notesProblem,
  parseFragment,
  readFragments,
  release,
  withWords,
  type Fragment,
} from "./release-notes.ts";

const fragment = (file: string, content: string): Fragment => {
  const f = parseFragment(file, content);
  if (typeof f === "string") throw new Error(f);
  return f;
};

it("a fragment is plain text, a highlight's first line its lead-in", () => {
  expect(
    parseFragment("cookies-profile.highlight.txt", "Pick a profile.\nCookies come from it.\n"),
  ).toEqual({
    slug: "cookies-profile",
    kind: "highlight",
    lead: "Pick a profile.",
    text: "Cookies come from it.",
  });
  expect(parseFragment("spaced.highlight.txt", "Spaced.\r\nOne.  Two.\n\nThree.")).toEqual({
    slug: "spaced",
    kind: "highlight",
    lead: "Spaced.",
    text: "One. Two. Three.",
  });
  expect(parseFragment("stalled.fix.txt", "A stalled download\nfails.")).toEqual({
    slug: "stalled",
    kind: "fix",
    text: "A stalled download fails.",
  });
  expect(parseFragment("welcome.intro.txt", "This is the new Arroxy.")).toEqual({
    slug: "welcome",
    kind: "intro",
    text: "This is the new Arroxy.",
  });
});

it.each([
  ["a name with no kind", "stalled.txt", "Fixed."],
  ["a kind no release lists", "stalled.bug.txt", "Fixed."],
  ["a name that isn't kebab-case", "Stalled_one.fix.txt", "Fixed."],
  ["an empty note", "stalled.fix.txt", "\n"],
  ["a highlight with no lead-in", "wide.highlight.txt", "Only one line."],
  ["bold", "stalled.fix.txt", "**Fixed.** A stall."],
  ["a bullet", "stalled.fix.txt", "- Fixed."],
  ["a heading", "stalled.fix.txt", "# Fixed"],
  ["a code span", "stalled.fix.txt", "The `x` setting."],
  ["a link", "stalled.fix.txt", "See [here](https://example.test)."],
  ["a brace, which a catalog reads as a placeholder", "stalled.fix.txt", "The {name} setting."],
  ["an angle bracket, which a catalog reads as a tag", "stalled.fix.txt", "Press <Enter>."],
])("a fragment is refused for %s", (_why, file, content) => {
  expect(typeof parseFragment(file, content)).toBe("string");
});

const mixed = [
  fragment("a.note.txt", "Know this."),
  fragment("b.fix.txt", "Mended."),
  fragment("c.highlight.txt", "News.\nIt works."),
  fragment("d.intro.txt", "Welcome."),
];

it("a release's structure lists its notes by slug and kind, in file order", () => {
  expect(assemble("1.0.0", mixed)).toEqual({
    version: "1.0.0",
    notes: [
      { slug: "a", kind: "note" },
      { slug: "b", kind: "fix" },
      { slug: "c", kind: "highlight" },
      { slug: "d", kind: "intro" },
    ],
  });
});

it("a release's words join the catalog under its version, each with a note for the translator, a highlight's lead-in apart", () => {
  const source = withWords(
    { other: { text: "Kept", note: "Another string that is kept as it was." } },
    "1.2.0-rc.1",
    mixed,
  );
  expect(Object.keys(source)).toEqual(["other", "notes"]);
  const leaves = (
    source["notes"] as Record<string, Record<string, { text: string; note: string }>>
  )["v1_2_0_rc_1"]!;
  expect(Object.keys(leaves)).toEqual(["a", "b", "c_lead", "c", "d"]);
  expect(leaves["c_lead"]!.text).toBe("News.");
  expect(leaves["c"]!.text).toBe("It works.");
  for (const leaf of Object.values(leaves)) expect(leaf.note.length).toBeGreaterThan(30);
});

it("a release goes on top of the file, once, and only with notes", () => {
  const first = addRelease([], "1.0.0", mixed);
  if (typeof first === "string") throw new Error(first);
  expect(addRelease(first, "1.1.0", mixed)).toMatchObject([
    { version: "1.1.0" },
    { version: "1.0.0" },
  ]);
  expect(typeof addRelease(first, "1.0.0", mixed)).toBe("string");
  expect(typeof addRelease(first, "1.1.0", [])).toBe("string");
  expect(typeof addRelease(first, "v1.1", mixed)).toBe("string");
  // A pre-release's changes are its release's notes, never an entry of their own.
  expect(typeof addRelease(first, "1.1.0-beta.1", mixed)).toBe("string");
  expect(typeof addRelease(first, "01.1.0", mixed)).toBe("string");
});

it("fragments are read in file order, a bad one is named, and a slug names one note", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-"));
  try {
    fs.writeFileSync(path.join(dir, "b.fix.txt"), "Second.");
    fs.writeFileSync(path.join(dir, "a.fix.txt"), "First.");
    fs.writeFileSync(path.join(dir, "bad.fix.txt"), "- bullet");
    // A file that isn't named as a fragment is refused, never dropped; a dotfile is no note.
    fs.writeFileSync(path.join(dir, "stalled.fix.md"), "Markdown.");
    fs.writeFileSync(path.join(dir, ".gitkeep"), "");
    fs.writeFileSync(path.join(dir, "a.note.txt"), "Same slug as a fix.");
    const { files, fragments, problems } = readFragments(dir);
    expect(files).toEqual([
      "a.fix.txt",
      "a.note.txt",
      "b.fix.txt",
      "bad.fix.txt",
      "stalled.fix.md",
    ]);
    expect(fragments.map((f) => f.text)).toEqual(["First.", "Same slug as a fix.", "Second."]);
    expect(problems).toHaveLength(3);
    expect(problems.join("\n")).toContain("bad.fix.txt");
    expect(problems.join("\n")).toContain("stalled.fix.md");
    expect(problems.join("\n")).toContain("a: two notes share this slug");
    expect(readFragments(path.join(dir, "none"))).toEqual({
      files: [],
      fragments: [],
      problems: [],
    });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

it("a release writes the structure and the catalog formatted as the repository formats them and then deletes the fragments, and a refused one touches nothing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-"));
  try {
    const at = {
      fragments: path.join(dir, "next"),
      structure: path.join(dir, "release-notes.json"),
      source: path.join(dir, "en.source.json"),
      built: path.join(dir, "en.json"),
    };
    fs.mkdirSync(at.fragments);
    fs.writeFileSync(at.structure, "[]\n");
    fs.writeFileSync(at.source, "{}\n");
    fs.writeFileSync(at.built, "{}\n");
    fs.writeFileSync(path.join(at.fragments, "welcome.intro.txt"), "Welcome.");
    fs.writeFileSync(path.join(at.fragments, "stalled.fix.txt"), "A stalled download fails.");
    fs.writeFileSync(
      path.join(at.fragments, "profile.highlight.txt"),
      "Pick a profile.\nIt keeps its choices.",
    );
    const untouched = () => {
      expect(fs.readdirSync(at.fragments)).toHaveLength(3);
      expect([at.structure, at.source, at.built].map((f) => fs.readFileSync(f, "utf8"))).toEqual([
        "[]\n",
        "{}\n",
        "{}\n",
      ]);
    };
    // Refused for a pre-release, a bad fragment or a file that isn't notes: nothing changes.
    expect(release("1.2.0-beta.1", at)).toContain("pre-release");
    untouched();
    fs.writeFileSync(path.join(at.fragments, "bad.fix.md"), "Markdown.");
    expect(release("1.2.0", at)).toContain("bad.fix.md");
    fs.rmSync(path.join(at.fragments, "bad.fix.md"));
    fs.writeFileSync(at.structure, '{"not":"notes"}');
    expect(release("1.2.0", at)).toContain("don't hold release notes");
    fs.writeFileSync(at.structure, "[]\n");
    untouched();

    expect(release("1.2.0", at)).toBeUndefined();
    expect(fs.readdirSync(at.fragments)).toEqual([]);
    expect(fs.readdirSync(dir).toSorted()).toEqual([
      "en.json",
      "en.source.json",
      "next",
      "release-notes.json",
    ]);
    expect(JSON.parse(fs.readFileSync(at.structure, "utf8"))).toEqual([
      {
        version: "1.2.0",
        notes: [
          { slug: "profile", kind: "highlight" },
          { slug: "stalled", kind: "fix" },
          { slug: "welcome", kind: "intro" },
        ],
      },
    ]);
    // The plain catalog is the source's build, which the core loads.
    expect(JSON.parse(fs.readFileSync(at.built, "utf8"))).toEqual({
      notes: {
        v1_2_0: {
          profile_lead: "Pick a profile.",
          profile: "It keeps its choices.",
          stalled: "A stalled download fails.",
          welcome: "Welcome.",
        },
      },
    });
    const root = path.join(import.meta.dirname, "..");
    for (const f of [at.structure, at.source, at.built])
      expect(pnpmSync(["exec", "oxfmt", "--check", f], root).status).toBe(0);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

it("a version the build has no notes for is refused by `check <version>`, with the way to write them", () => {
  const run = spawnSync(process.execPath, ["scripts/release-notes.ts", "check", "0.0.1"], {
    cwd: path.join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain("0.0.1 has no release notes");
  expect(run.stderr).toContain("release-notes.ts release 0.0.1");
});

it("a release is taggable only with a note, each worded in English", () => {
  const data = (
    structure: ReadonlyArray<{
      version: string;
      notes: Array<{ slug: string; kind: "fix" | "highlight" }>;
    }>,
    en: object,
  ) => ({
    structure,
    words: { en },
  });
  const ok = data([{ version: "1.0.0", notes: [{ slug: "a", kind: "fix" }] }], {
    notes: { v1_0_0: { a: "Mended." } },
  });
  expect(notesProblem("1.0.0", ok)).toBeUndefined();
  expect(notesProblem("1.0.1", ok)).toContain("1.0.1 has no release notes");
  expect(notesProblem("1.0.0", data([{ version: "1.0.0", notes: [] }], {}))).toContain(
    "1.0.0 has no release notes",
  );
  const unworded = data([{ version: "1.0.0", notes: [{ slug: "a", kind: "highlight" }] }], {
    notes: { v1_0_0: { a: "It works." } },
  });
  expect(notesProblem("1.0.0", unworded)).toBe(
    "1.0.0's notes lack English words: notes.v1_0_0.a_lead",
  );
});

it("a release isn't taggable while release-notes/next holds a note it doesn't list, which the tag would ship without", () => {
  const ok = {
    structure: [{ version: "1.0.0", notes: [{ slug: "a", kind: "fix" as const }] }],
    words: { en: { notes: { v1_0_0: { a: "Mended." } } } },
  };
  expect(notesProblem("1.0.0", ok, [])).toBeUndefined();
  expect(notesProblem("1.0.0", ok, ["b.fix.txt", "c.note.txt"])).toMatch(
    /^release-notes\/next holds notes 1\.0\.0 doesn't list: b\.fix\.txt, c\.note\.txt; /,
  );
});

it("the release notes and the client ship the same languages, so none reads the notes in English by omission", () => {
  expect(Object.keys(shippedNotes.words).toSorted()).toEqual([...shippedLanguages].toSorted());
});
