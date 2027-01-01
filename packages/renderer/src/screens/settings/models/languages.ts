// A model's languages as its page shows them.
import type { TextModel } from "@/store";

export type ModelLanguage = TextModel["languages"][number];

/** Languages whose files are the same, so they come and go together; `languages` in the model's order. */
export type Shared = Pick<ModelLanguage, "state" | "size" | "failure"> & {
  readonly key: string;
  readonly languages: ReadonlyArray<string>;
};
export const sharing = (all: ReadonlyArray<ModelLanguage>): ReadonlyArray<Shared> => {
  const seen = new Set<string>();
  return all.flatMap(({ language, with: others = [], state, size, failure }) => {
    if (seen.has(language)) return [];
    const languages = [language, ...others];
    for (const l of languages) seen.add(l);
    return [{ key: language, languages, state, size, ...(failure && { failure }) }];
  });
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The languages by name, those whose name or tag holds `query`, accents and case aside; with none asked, those to get, or with `whole` every one. */
export const byName = (
  all: ReadonlyArray<ModelLanguage>,
  name: (tag: string) => string,
  lang: string,
  query: string,
  whole = false,
): ReadonlyArray<{ readonly l: ModelLanguage; readonly name: string }> => {
  const q = fold(query.trim());
  return all
    .filter((l) => whole || q !== "" || l.state === "not_here" || l.state === "failed")
    .map((l) => ({ l, name: name(l.language) }))
    .filter((o) => fold(o.name).includes(q) || o.l.language.toLowerCase().includes(q))
    .toSorted((a, b) => a.name.localeCompare(b.name, lang));
};
