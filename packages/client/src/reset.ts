// Reset Arroxy's words, the same in the window, the CLI and an agent's form:
// each part the core's record lists (contract `ResetRecord`), what goes with it
// and how many.  And the yes a client sends back: to the record it showed.

import { codeKey, type Translate } from "./text.ts";

/** A part as the core's record lists it. */
export interface ResetPart {
  readonly part: string;
  readonly count: number;
  readonly running?: number;
  readonly unfinished?: number;
  readonly settings?: number;
  readonly services?: number;
  readonly telegram?: true;
  readonly webAddress?: true;
}

/** The order the question lists them in: the harmless first.  One a newer core has and this client has no words for is left out, so it is never reset unasked. */
const ORDER = ["settings", "profiles", "sign_ins", "downloads"];
export const inOrder = <P extends ResetPart>(parts: ReadonlyArray<P>): ReadonlyArray<P> =>
  parts
    .filter((p) => ORDER.includes(p.part))
    .toSorted((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part));

/** Reset Arroxy's own words by their key (catalog block `reset`), such as `title`. */
export const resetText = (
  t: Translate,
  key: string,
  values?: Readonly<Record<string, unknown>>,
): string => t(codeKey("reset", key), { ...values, defaultValue: key });

/** What the question says of a part: its name with how many go, and what that means. */
export const resetPartText = (
  t: Translate,
  p: ResetPart,
): { readonly label: string; readonly hint: string } => {
  const settings = p.settings ?? 0;
  const services = p.services ?? 0;
  const telegram = p.telegram === true;
  const webAddress = p.webAddress === true;
  const sites = p.count - settings - services - Number(telegram) - Number(webAddress);
  return {
    label: resetText(t, `part.${p.part}`, { count: sites, services }),
    hint: resetText(t, p.count === 0 ? "hint.none" : `hint.${p.part}`, {
      running: p.running ?? 0,
      unfinished: p.unfinished ?? 0,
      settings,
      services,
      sites,
      telegram: String(telegram),
      webAddress: String(webAddress),
    }).trim(),
  };
};

/** The parts named one after another, in `language`: "settings and downloads list". */
export const resetNames = (t: Translate, language: string, parts: ReadonlyArray<string>): string =>
  new Intl.ListFormat(language, { type: "conjunction" }).format(
    parts.map((part) => resetText(t, `name.${part}`)),
  );

/** The button's words for the parts ticked. */
export const resetButton = (t: Translate, language: string, parts: ReadonlyArray<string>): string =>
  parts.length === 0
    ? resetText(t, "button_none")
    : parts.length === ORDER.length
      ? resetText(t, "button_all")
      : resetText(t, "button", { what: resetNames(t, language, parts) });

/** The slot's value for `picked`, of the parts of the record the person was `shown`: their yes to what it had. */
export const resetYes = (
  shown: { readonly revision: string; readonly parts: ReadonlyArray<ResetPart> },
  picked: ReadonlyArray<string>,
) => ({
  parts: shown.parts.map((p) => p.part).filter((part) => picked.includes(part)),
  shown: shown.revision,
});
