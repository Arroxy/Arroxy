// Release notes are written as changes land and assembled at a release.
//
// A change a person will notice adds one file to `release-notes/next/`,
// named `<slug>.<kind>.txt` (`release-notes/README.md` says how to write it),
// so no two open branches touch the same file.  At a release,
//
//   node scripts/release-notes.ts release <version>
//
// puts every such file into the version's structure at the top of
// `packages/core/src/release-notes.json` and its words into the core's
// catalog (`packages/core/src/locales/en.source.json`, with the plain
// `en.json` its build writes), where the translation pipeline finds them
// pending like any catalog's new strings, and deletes the files;
//
//   node scripts/release-notes.ts check [<version>]
//
// reads them and says which is malformed, as `check:static` does; with a
// version it also refuses one the build has no notes for, or a note still
// in `release-notes/next` that the version doesn't list, which the release
// build runs before it makes the draft of a tag.  No model
// is called here: `pnpm i18n all <language> --run` translates what is pending.

import * as fs from "node:fs";
import * as path from "node:path";
import { format } from "oxfmt";
import { builtFrom, jsonText, localesOf } from "./i18n.ts";
import { type Leaf, type Source } from "../packages/client/src/catalogSource.ts";
import {
  decodeStructure,
  missingWords,
  noteKey,
  noteKinds,
  shippedNotes,
  type NotesData,
  type ReleaseStructure,
} from "../packages/core/src/release-notes.ts";

const root = path.join(import.meta.dirname, "..");
const FRAGMENTS = path.join(root, "release-notes", "next");
const STRUCTURE = path.join(root, "packages", "core", "src", "release-notes.json");
const CATALOG = localesOf("core");

type Kind = (typeof noteKinds)[number];

/** A fragment's kinds: the notes' own, and `intro`, a paragraph above them all. */
const kinds: ReadonlyArray<string> = [...noteKinds, "intro"];

/** One note: its slug, its kind, and its words, a highlight's lead-in apart. */
export type Fragment = {
  readonly slug: string;
  readonly kind: Kind | "intro";
  readonly text: string;
  readonly lead?: string;
};

const squeeze = (lines: ReadonlyArray<string>) => lines.join(" ").replace(/\s+/g, " ").trim();

/**
 * One fragment's note, or the reason its file is refused.  A file is plain
 * text, since every client shows it as it is and a catalog holds it as ICU:
 * no heading, bullet, emphasis, code or link markup, and no brace or angle
 * bracket.  A highlight is its lead-in on the first line, then its
 * sentences; the other kinds are sentences only.
 */
export const parseFragment = (file: string, content: string): Fragment | string => {
  const m = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.([a-z]+)\.txt$/.exec(file);
  const slug = m?.[1];
  const kind = m?.[2];
  if (slug === undefined || kind === undefined || !kinds.includes(kind))
    return `${file}: name it <slug>.<kind>.txt, a kebab-case slug and a kind of ${kinds.join(", ")}`;
  const lines = content
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (lines.some((l) => /^(#|[-*+] |\d+\. |>)|\*\*|`|\]\(|[{}<]/.test(l.trim())))
    return `${file}: write plain text, with no heading, bullet, bold, code or link markup and no { } or <`;
  if (kind === "highlight") {
    const [lead, ...rest] = lines;
    const text = squeeze(rest);
    return lead === undefined || lead.trim() === "" || text === ""
      ? `${file}: a highlight is its lead-in on the first line, then its sentences`
      : { slug, kind, lead: lead.trim(), text };
  }
  const text = squeeze(lines);
  if (text === "") return `${file}: it says nothing`;
  return { slug, kind: kind as Kind | "intro", text };
};

/** One release's structure from its fragments, which come in file-name order. */
export const assemble = (
  version: string,
  fragments: ReadonlyArray<Fragment>,
): ReleaseStructure => ({
  version,
  notes: fragments.map((f) => ({ slug: f.slug, kind: f.kind })),
});

/** What a translator is told about a note: which release and kind it is, and where it shows. */
const noteOf = (version: string, kind: Fragment["kind"], lead: boolean): string =>
  lead
    ? `The lead-in of a highlight in Arroxy ${version}'s release notes, shown in medium weight before its sentences in What's new: a short phrase.`
    : kind === "intro"
      ? `News about the whole of Arroxy ${version}, a paragraph above its changes in What's new.`
      : `${{ highlight: "A highlight", fix: "A fix", note: "A thing worth knowing" }[kind]} in Arroxy ${version}'s release notes, shown in What's new as one bullet under its heading: one or two plain sentences.`;

/** The catalog source with `version`'s notes added under `notes.<version>`. */
export const withWords = (
  source: Source,
  version: string,
  fragments: ReadonlyArray<Fragment>,
): Source => {
  const leaves: { [key: string]: Leaf } = {};
  for (const f of fragments) {
    if (f.lead !== undefined)
      leaves[noteKey(version, f.slug, "lead")[2]] = {
        text: f.lead,
        note: noteOf(version, f.kind, true),
      };
    leaves[noteKey(version, f.slug)[2]] = { text: f.text, note: noteOf(version, f.kind, false) };
  }
  const [root, at] = noteKey(version, "");
  const notes = (source[root] ?? {}) as Source;
  return { ...source, [root]: { ...notes, [at]: leaves } };
};

/**
 * Each entry of `dir` by name, a dotfile aside: the fragments read, the
 * refusal of each file that isn't one, so none is dropped without a word.
 * A slug names one note, whatever its kind.
 */
export const readFragments = (
  dir: string,
): {
  readonly files: ReadonlyArray<string>;
  readonly fragments: ReadonlyArray<Fragment>;
  readonly problems: ReadonlyArray<string>;
} => {
  const entries = fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith("."))
        .toSorted((a, b) => (a.name < b.name ? -1 : 1))
    : [];
  const read = entries.map((e) =>
    e.isFile()
      ? parseFragment(e.name, fs.readFileSync(path.join(dir, e.name), "utf8"))
      : `${e.name}: only files of notes belong in ${path.basename(dir)}`,
  );
  const fragments = read.filter((r): r is Fragment => typeof r !== "string");
  const twice = fragments
    .filter((f, i) => fragments.findIndex((g) => g.slug === f.slug) !== i)
    .map((f) => `${f.slug}: two notes share this slug; a slug names one note`);
  return {
    files: entries.map((e) => e.name),
    fragments,
    problems: [...read.filter((r): r is string => typeof r === "string"), ...twice],
  };
};

/** The file's releases with `version`'s on top, or why it can't be added. */
export const addRelease = (
  existing: ReadonlyArray<ReleaseStructure>,
  version: string,
  fragments: ReadonlyArray<Fragment>,
): ReadonlyArray<ReleaseStructure> | string => {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    return `${version} isn't a release such as 1.2.0: a pre-release's changes are its release's notes`;
  if (existing.some((r) => r.version === version)) return `${version} already has its notes`;
  if (fragments.length === 0) return `release-notes/next holds no note for ${version}`;
  return [assemble(version, fragments), ...existing];
};

/**
 * Why `version` can't be tagged for want of notes, or nothing: `data` must
 * hold a release of that version with at least one note, each with its
 * English words, which `release` writes and the release build checks; and
 * `left`, the files still in `release-notes/next`, must be none, since the
 * tag would ship without the notes they hold.
 */
export const notesProblem = (
  version: string,
  data: NotesData = shippedNotes,
  left: ReadonlyArray<string> = [],
): string | undefined => {
  const found = data.structure.find((r) => r.version === version);
  if (found === undefined || found.notes.length === 0)
    return `${version} has no release notes: write them in release-notes/next, then run node scripts/release-notes.ts release ${version}`;
  const missing = missingWords({ structure: [found], words: data.words });
  if (missing.length > 0) return `${version}'s notes lack English words: ${missing.join(", ")}`;
  return left.length === 0
    ? undefined
    : `release-notes/next holds notes ${version} doesn't list: ${left.join(", ")}; add each to ${version} by hand (release-notes/README.md, Releasing) or move it out until the next release`;
};

/** Where a release reads and writes. */
export type Places = {
  readonly fragments: string;
  readonly structure: string;
  readonly source: string;
  readonly built: string;
};

const places: Places = {
  fragments: FRAGMENTS,
  structure: STRUCTURE,
  source: path.join(CATALOG, "en.source.json"),
  built: path.join(CATALOG, "en.json"),
};

/**
 * Releases `version` from the fragments, and says why not, or nothing: the
 * three files are formatted as the repository formats them before any is
 * replaced, and the fragments go only once they all stand.
 */
export const release = async (
  version: string,
  at: Places = places,
): Promise<string | undefined> => {
  const { files, fragments, problems } = readFragments(at.fragments);
  if (problems.length > 0) return problems.join("\n");
  let structure: ReadonlyArray<ReleaseStructure>;
  let source: Source;
  try {
    structure = decodeStructure(
      JSON.parse(fs.readFileSync(at.structure, "utf8").replace(/^\uFEFF/, "")),
    );
    source = JSON.parse(fs.readFileSync(at.source, "utf8").replace(/^\uFEFF/, "")) as Source;
  } catch (e) {
    return `the notes' files don't hold release notes: ${String(e)}`;
  }
  const added = addRelease(structure, version, fragments);
  if (typeof added === "string") return added;
  const words = withWords(source, version, fragments);
  // The structure goes last: a run that stops between the renames leaves a
  // version with words and no structure, which running it again writes anew.
  const writes: ReadonlyArray<readonly [string, string]> = [
    [at.source, jsonText(words)],
    [at.built, builtFrom(words)],
    [at.structure, `${JSON.stringify(added, null, 2)}\n`],
  ];
  const next = (file: string) => path.join(path.dirname(file), `.${path.basename(file)}.next.json`);
  try {
    for (const [file, text] of writes) {
      // `format` discovers no config; the test holds its output to `oxfmt
      // --check`, so a config added later shows there.
      const formatted = await format(file, text);
      if (formatted.errors.length > 0)
        return `oxfmt refused ${path.basename(file)}: ${formatted.errors.map((e) => e.message).join("; ")}`;
      fs.writeFileSync(next(file), formatted.code);
    }
    for (const [file] of writes) fs.renameSync(next(file), file);
  } finally {
    for (const [file] of writes) fs.rmSync(next(file), { force: true });
  }
  for (const n of files) fs.rmSync(path.join(at.fragments, n));
  return undefined;
};

/** Runs the command line `argv` names, saying any refusal on stderr; the exit code. */
export const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const [command, version] = argv;
  if (command === "check") {
    const { files, problems } = readFragments(FRAGMENTS);
    const missing = missingWords(shippedNotes).map(
      (k) => `${k}: a note the structure lists has no English words`,
    );
    const empty = version === undefined ? undefined : notesProblem(version, shippedNotes, files);
    const found = [...problems, ...missing, ...(empty === undefined ? [] : [empty])];
    if (found.length > 0) console.error(found.join("\n"));
    return found.length > 0 ? 1 : 0;
  }
  if (command !== "release" || version === undefined) {
    console.error("usage: node scripts/release-notes.ts release <version> | check [<version>]");
    return 2;
  }
  const refused = await release(version);
  if (refused !== undefined) console.error(refused);
  return refused === undefined ? 0 : 1;
};

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
