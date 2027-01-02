// What Arroxy is for and what is up to the person: the text that has to be read
// once before anything added in the window downloads (the core's terms.ts), the
// same there, in `arroxy terms` and in an agent's form.  A change of its meaning raises the
// core's `TERMS`, whose comment says what else it needs; a typo or a translation
// doesn't.

import { APP_LINKS } from "./appLinks.ts";
import { codeKey, type Translate } from "./text.ts";

/** Its points, in the order they are read. */
export const termsPoints = ["for", "you", "unchecked"] as const;
export type TermsPoint = (typeof termsPoints)[number];

/** A word of it by its key (catalog block `terms`), such as `full`. */
export const termsText = (t: Translate, key: string): string =>
  t(codeKey("terms", key), { defaultValue: key });

/** One point: its short line and the sentence under it. */
export const termsPoint = (
  t: Translate,
  p: TermsPoint,
): { readonly title: string; readonly text: string } => ({
  title: termsText(t, `point.${p}`),
  text: termsText(t, `point.${p}_text`),
});

/** Its heading and the line under it.  `updated`: for a person who used Arroxy before it was asked. */
export const termsHeading = (
  t: Translate,
  updated: boolean,
): { readonly title: string; readonly lead: string } => ({
  title: termsText(t, updated ? "title_updated" : "title"),
  lead: termsText(t, updated ? "lead_updated" : "lead"),
});

/** The whole of it as plain text, for a terminal or a form, which hold nothing up. */
export const termsPlain = (t: Translate): string => {
  const { title, lead } = termsHeading(t, false);
  return [
    title,
    lead,
    ...termsPoints.map((p) => {
      const point = termsPoint(t, p);
      return `${point.title}\n${point.text}`;
    }),
    `${termsText(t, "full")}: ${APP_LINKS.terms}`,
  ].join("\n\n");
};
