// What goes for good with a removal: the transcripts Arroxy made of the files,
// which may come back themselves, and the summaries and chats about them.  The core counts
// them, in a dry run too (contract `RefReport.forgets`), and a client says so
// before the yes that takes them, in these words.

import { codeKey, type Translate } from "./text.ts";

type Obj = { readonly [k: string]: unknown };
export interface Forgets {
  readonly texts: number;
  readonly summaries: number;
  readonly chats: number;
}
export const nothingForgotten: Forgets = { texts: 0, summaries: 0, chats: 0 };
export const forgetsAny = (f: Forgets): boolean => f.texts + f.summaries + f.chats > 0;

export const bothForget = (a: Forgets, b: Forgets | undefined): Forgets =>
  b === undefined
    ? a
    : {
        texts: a.texts + b.texts,
        summaries: a.summaries + b.summaries,
        chats: a.chats + b.chats,
      };
/** As the core says it; one that doesn't tell them apart calls a summary a chat. */
const told = (f: Obj): Forgets => {
  const { summaries, chats } = (f["apart"] ?? f) as Partial<Forgets>;
  return { texts: Number(f["texts"] ?? 0), summaries: summaries ?? 0, chats: chats ?? 0 };
};
/**
 * What `report`, a removal's or its dry run's, says goes for good, over all it
 * was asked; `onYes`: what goes along only on that other yes, by itself.
 */
export const forgetsIn = (report: Obj | undefined, onYes?: "forGood" | "unknownToo"): Forgets =>
  ((report?.["results"] ?? []) as ReadonlyArray<Obj>).reduce<Forgets>((n, r) => {
    const all = r["forgets"] as Obj | undefined;
    const f = onYes === undefined ? all : (all?.[onYes] as Obj | undefined);
    return bothForget(n, f && told(f));
  }, nothingForgotten);

/** What goes, such as "2 transcripts Arroxy made, 1 summary and 1 chat"; undefined for nothing. */
export const forgetsWhat = (
  t: Translate,
  language: string,
  { texts, summaries, chats }: Forgets,
): string | undefined => {
  const words = (key: string, count: number) =>
    count === 0 ? [] : [t(codeKey("forgets", key), { count, defaultValue: key })];
  const what = [
    ...words("texts", texts),
    ...words("summaries", summaries),
    ...words("chats", chats),
  ];
  return what.length === 0
    ? undefined
    : new Intl.ListFormat(language, { type: "conjunction" }).format(what);
};
/** The line that says so; undefined for nothing. */
export const forgetsText = (t: Translate, language: string, of: Forgets): string | undefined => {
  const what = forgetsWhat(t, language, of);
  return what && t(codeKey("forgets", "line"), { what, defaultValue: "line" });
};
