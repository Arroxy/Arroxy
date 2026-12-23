// The release notes this build ships, which of them a person has not been
// told, and their words in a language.  What the build ships is data the core
// imports, so it reaches every package and every client alike, offline: no
// file is read at run time, which the app's bundle has none to read from.
//
// `release-notes.json` holds each release's structure: which notes it has,
// by slug, under which kind.  Their words are strings of the core's own
// catalog (`locales/en.source.json`, with a translation per language as every
// catalog has, made by the same pipeline), at the path `noteKey` gives:
// `notes.v1_2_0.<slug>`, a highlight's lead-in at `<slug>_lead`.  The
// structure is decoded when it is read, and `missingWords` says what of it
// has no English, so what the core serves is what it checked.

import { Schema } from "effect";
import { matchLanguage } from "@arroxy/contract/language";
import { NoteKind, NotesRelease } from "@arroxy/contract/records";
import { isNewerVersion } from "./update.ts";
import structure from "./release-notes.json" with { type: "json" };
import ar from "./locales/ar.json" with { type: "json" };
import en from "./locales/en.json" with { type: "json" };
import uk from "./locales/uk.json" with { type: "json" };
import ko from "./locales/ko.json" with { type: "json" };
import ja from "./locales/ja.json" with { type: "json" };
import it from "./locales/it.json" with { type: "json" };
import nl from "./locales/nl.json" with { type: "json" };
import tr from "./locales/tr.json" with { type: "json" };
import de from "./locales/de.json" with { type: "json" };
import es from "./locales/es.json" with { type: "json" };
import ptBR from "./locales/pt-BR.json" with { type: "json" };
import fr from "./locales/fr.json" with { type: "json" };
import zhHans from "./locales/zh-Hans.json" with { type: "json" };
import ru from "./locales/ru.json" with { type: "json" };
import zhHant from "./locales/zh-Hant.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };

/** One release's notes as the record serves them: paragraphs of news above it all, then each kind's entries. */
export type ReleaseNotes = typeof NotesRelease.strict.Type;

/** The kinds in the order a release lists them. */
export const noteKinds = NoteKind.strict.literals;

/**
 * A note's place in a release, before its words: `intro` is news above the
 * kinds.  `oldArroxyHad` marks one that is news only to people of an earlier
 * release, such as a thing old Arroxy did and 1.0.0 didn't: a person new
 * from old Arroxy isn't told it (`notesSince`).
 */
export const NotesStructure = Schema.Array(
  Schema.Struct({
    version: Schema.String,
    notes: Schema.Array(
      Schema.Struct({
        slug: Schema.String,
        kind: Schema.Literals([...noteKinds, "intro"]),
        oldArroxyHad: Schema.optional(Schema.Literal(true)),
      }),
    ),
  }),
);
export type ReleaseStructure =
  typeof NotesStructure.Type extends ReadonlyArray<infer R> ? R : never;

/** The words of notes, by language: a catalog's plain JSON, each string under `notes.<version>.<slug>`. */
export type Words = { readonly [language: string]: unknown };

/** What a build ships, or a test core is given: releases' structure and their words. */
export type NotesData = {
  readonly structure: ReadonlyArray<ReleaseStructure>;
  readonly words: Words;
};

const decodeAll = Schema.decodeUnknownSync(NotesStructure);

/** Releases' structure as a file holds it, refused when it doesn't fit. */
export const decodeStructure = (json: unknown): ReadonlyArray<ReleaseStructure> => decodeAll(json);

/** Releases as the record serves them, refused when they don't fit: a test core's flag. */
export const decodeReleases = Schema.decodeUnknownSync(Schema.Array(NotesRelease.strict));

/** The build's notes; its words are English's, and a language joins them as its catalog does. */
export const shippedNotes: NotesData = {
  structure: decodeStructure(structure),
  words: {
    en,
    uk,
    ar,
    ru,
    "zh-Hans": zhHans,
    fr,
    "pt-BR": ptBR,
    es,
    de,
    tr,
    nl,
    it,
    ja,
    ko,
    "zh-Hant": zhHant,
    pl,
  },
};

/**
 * The languages Arroxy has words for: the core's catalog's, which every
 * client's catalogs match (scripts/release-notes.test.ts holds them to the
 * client's list), so a language a build adds counts here with no edit.
 */
export const shippedLanguages: ReadonlyArray<string> = Object.keys(shippedNotes.words);

/** A version as a catalog key: its dots can't be, since a key's path is dotted. */
export const versionKey = (version: string) => `v${version.replaceAll(/[.-]/g, "_")}`;

/** Where a note's words are in the catalog: `notes.<version key>.<slug>`, a highlight's lead-in at `<slug>_lead`. */
export const noteKey = (version: string, slug: string, part: "text" | "lead" = "text") =>
  ["notes", versionKey(version), part === "lead" ? `${slug}_lead` : slug] as const;

const wordAt = (words: unknown, key: ReadonlyArray<string>): string | undefined => {
  const text = key.reduce<unknown>(
    (at, k) =>
      typeof at === "object" && at !== null ? (at as { [k: string]: unknown })[k] : undefined,
    words,
  );
  return typeof text === "string" ? text : undefined;
};

/** What of `data`'s structure has no English words: each missing key, as its dotted path. */
export const missingWords = (data: NotesData): ReadonlyArray<string> =>
  data.structure.flatMap((r) =>
    r.notes.flatMap((n) =>
      [
        noteKey(r.version, n.slug),
        ...(n.kind === "highlight" ? [noteKey(r.version, n.slug, "lead")] : []),
      ]
        .filter((key) => wordAt(data.words["en"], key) === undefined)
        .map((key) => key.join(".")),
    ),
  );

/** The language `data` has words in for `language`: the best match, else English. */
export const languageOf = (data: NotesData, language?: string): string =>
  (language === undefined ? undefined : matchLanguage([language], Object.keys(data.words))) ?? "en";

/**
 * `releases` worded in the language `languageOf` names; a string a
 * translation lacks keeps English's, as every catalog's does.
 */
export const worded = (
  data: NotesData,
  releases: ReadonlyArray<ReleaseStructure>,
  language?: string,
): ReadonlyArray<ReleaseNotes> => {
  const chosen = languageOf(data, language);
  const say = (version: string, slug: string, part: "text" | "lead" = "text"): string =>
    wordAt(data.words[chosen], noteKey(version, slug, part)) ??
    wordAt(data.words["en"], noteKey(version, slug, part)) ??
    "";
  return releases.map((r) => ({
    version: r.version,
    intro: r.notes.filter((n) => n.kind === "intro").map((n) => say(r.version, n.slug)),
    sections: noteKinds.flatMap((kind) => {
      const entries = r.notes
        .filter((n) => n.kind === kind)
        .map((n) =>
          kind === "highlight"
            ? { lead: say(r.version, n.slug, "lead"), text: say(r.version, n.slug) }
            : { text: say(r.version, n.slug) },
        );
      return entries.length === 0 ? [] : [{ kind, entries }];
    }),
  }));
};

/** Released notes, already worded in English, as data: for a test core and the host's tests. */
export const plainNotes = (releases: ReadonlyArray<ReleaseNotes>): NotesData => {
  const words: { [version: string]: { [key: string]: string } } = {};
  const structure = releases.map((r) => {
    const at = (words[versionKey(r.version)] = {} as { [key: string]: string });
    const notes: Array<{ slug: string; kind: "intro" | (typeof noteKinds)[number] }> = [];
    r.intro.forEach((text, i) => {
      at[noteKey(r.version, `intro-${i}`)[2]] = text;
      notes.push({ slug: `intro-${i}`, kind: "intro" });
    });
    for (const s of r.sections)
      s.entries.forEach((e, i) => {
        const slug = `${s.kind}-${i}`;
        at[noteKey(r.version, slug)[2]] = e.text;
        if (e.lead !== undefined) at[noteKey(r.version, slug, "lead")[2]] = e.lead;
        notes.push({ slug, kind: s.kind });
      });
    return { version: r.version, notes };
  });
  return { structure, words: { en: { notes: words } } };
};

/**
 * The releases a person who last saw `told`'s has not read, newest first:
 * the running version's own, always (a build that ships none for itself
 * gives none), and every release after `told` and before it, so a jump of
 * several versions misses none.  None `told` is a person new from old
 * Arroxy: to them each earlier release holds its highlights alone, since
 * its fixes mend what they never met and whether its notes still hold
 * nobody records; and no release holds a highlight old Arroxy had.  A
 * release is stable: the notes of a pre-release's changes are its stable
 * release's.
 */
export const notesSince = (
  all: ReadonlyArray<ReleaseStructure>,
  running: string,
  told: string | undefined,
): ReadonlyArray<ReleaseStructure> => {
  const since = all
    .filter(
      (r) =>
        r.version === running ||
        ((told === undefined || isNewerVersion(r.version, told)) &&
          isNewerVersion(running, r.version)),
    )
    .toSorted((a, b) =>
      a.version === b.version ? 0 : isNewerVersion(a.version, b.version) ? -1 : 1,
    );
  if (told !== undefined) return since;
  const isNews = (r: ReleaseStructure, n: ReleaseStructure["notes"][number]) =>
    n.oldArroxyHad !== true && (r.version === running || n.kind === "highlight");
  return since
    .map((r) => ({ ...r, notes: r.notes.filter((n) => isNews(r, n)) }))
    .filter((r) => r.notes.length > 0);
};

/**
 * What What's new shows that person: `notesSince`'s releases worded in
 * `language`, for a person new from old Arroxy as one list under the running
 * version, each kind's entries in the releases' order, since which release
 * brought a thing means nothing to someone who had none of them.
 */
export const unreadNotes = (
  data: NotesData,
  running: string,
  told: string | undefined,
  language?: string,
): ReadonlyArray<ReleaseNotes> => {
  const releases = worded(data, notesSince(data.structure, running, told), language);
  if (told !== undefined || releases.length === 0) return releases;
  return [
    {
      version: running,
      intro: releases.flatMap((r) => r.intro),
      sections: noteKinds.flatMap((kind) => {
        const entries = releases.flatMap((r) =>
          r.sections.filter((s) => s.kind === kind).flatMap((s) => s.entries),
        );
        return entries.length === 0 ? [] : [{ kind, entries }];
      }),
    },
  ];
};
