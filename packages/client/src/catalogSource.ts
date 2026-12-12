// The English source catalog: each string is written with the note that
// tells a translator where it sits and what it does, and, where its box
// can't grow, the most characters a translation may take.
//
//   "queue": { "pause": { "text": "Pause", "note": "Button in a download's row that holds it.", "limit": 15 } }
//
// A build step (`scripts/i18n.ts`) writes the plain nested JSON the window
// and the client load from it, so a note is seen and changed beside its text
// and never reaches a user's install.  A translation holds only text, in the
// plain shape.  A leaf is an object whose values are all plain; a group's
// values are all objects, so a key named `text` can't be mistaken for one.
// Node and browser safe.

import type { Catalog } from "./catalogCheck.ts";

/** A string with what a translator needs to know about it. */
export type Leaf = {
  readonly text: string;
  readonly note: string;
  /** The most characters a translation may take, where its box can't grow; none for a text with placeholders. */
  readonly limit?: number;
};

/** A source catalog: leaves nested under keys. */
export type Source = { readonly [key: string]: Leaf | Source };

// A value that isn't an object at all (a string, a null) is a malformed leaf, which `problemsOf` names.
const isLeaf = (v: Leaf | Source): v is Leaf =>
  v === null || typeof v !== "object" || Object.values(v).every((x) => typeof x !== "object");

/** One leaf with its dotted path. */
export type Located = { readonly path: string; readonly leaf: Leaf };

/** Every leaf of `source` with its dotted path, in file order. */
export const leaves = (source: Source, prefix = ""): ReadonlyArray<Located> =>
  Object.entries(source).flatMap(([k, v]) =>
    isLeaf(v) ? [{ path: `${prefix}${k}`, leaf: v }] : leaves(v, `${prefix}${k}.`),
  );

/** The plain catalog a source builds: each leaf's text, under the same keys. */
export const plainOf = (source: Source): Catalog =>
  Object.fromEntries(Object.entries(source).map(([k, v]) => [k, isLeaf(v) ? v.text : plainOf(v)]));

/** The shortest note that can say where a string sits and what it does. */
const SHORTEST_NOTE = 12;

/** What is wrong with `source`, each as `path: why`; empty when every string can go to a translator. */
export const problemsOf = (source: Source): ReadonlyArray<string> =>
  leaves(source).flatMap(({ path, leaf }) => {
    const out: Array<string> = [];
    if (typeof leaf !== "object" || leaf === null) return [`${path}: not a text with a note`];
    const extra = Object.keys(leaf).filter((k) => k !== "text" && k !== "note" && k !== "limit");
    if (extra.length) out.push(`${path}: unknown field ${extra.join(", ")}`);
    if (typeof leaf.text !== "string" || leaf.text === "") out.push(`${path}: no text`);
    if (typeof leaf.note !== "string" || leaf.note.trim().length < SHORTEST_NOTE)
      out.push(`${path}: no note, or one too short to say where the text sits`);
    else if (leaf.note.trim() === leaf.text.trim())
      out.push(`${path}: the note only repeats the text`);
    if (leaf.limit !== undefined) {
      if (!Number.isInteger(leaf.limit) || leaf.limit < 1)
        out.push(`${path}: limit is not a count`);
      else if (/[{<]/.test(leaf.text))
        out.push(
          `${path}: a limit counts a text's characters, which a string with placeholders or tags has no fixed count of`,
        );
      else if (leaf.text.length > leaf.limit)
        out.push(
          `${path}: English is ${leaf.text.length} characters, over its limit of ${leaf.limit}`,
        );
    }
    return out;
  });
