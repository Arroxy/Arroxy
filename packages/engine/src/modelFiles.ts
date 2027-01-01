// Which of a model's files a language needs, from the list its build writes
// (scripts/engines/pins.json, `needs`): data, so a new language needs no release.

/**
 * By use, then by language (BCP 47) or `*` for any: the files' names, each by
 * the part it plays.  Uses and parts are the engine's own; the core passes the list on unread.
 */
export interface ModelNeeds {
  readonly [use: string]: {
    readonly [language: string]: { readonly [part: string]: string };
  };
}
/** A model on this computer: `folder` holds its files under their listed names. */
export interface Model {
  readonly needs: ModelNeeds;
  readonly folder: string;
}

// A language a model may have under another's name: Bokmål and Nynorsk under
// Norwegian, Filipino under Tagalog.
const ALSO: { readonly [language: string]: string } = { nb: "no", nn: "no", fil: "tl", cmn: "zh" };

/**
 * The language of `known` that serves `tag`: itself, or the nearest one
 * (`en` for `en-US`, `zh-Hant` for `zh-TW`, whose script that is).
 */
export const servedBy = (tag: string, known: ReadonlyArray<string>): string | undefined => {
  let l: Intl.Locale;
  try {
    l = new Intl.Locale(tag);
  } catch {
    return undefined;
  }
  return [l.baseName, `${l.language}-${l.maximize().script}`, l.language, ALSO[l.language]].find(
    (t) => t !== undefined && known.includes(t),
  );
};

/** What `use` needs for `language`, and which of the model's languages that is; undefined where it has none. */
export const needsOf = (
  needs: ModelNeeds,
  use: string,
  language = "*",
):
  | { readonly language: string; readonly files: { readonly [part: string]: string } }
  | undefined => {
  const by = needs[use] ?? {};
  const served = language === "*" ? language : servedBy(language, Object.keys(by));
  const files = served === undefined ? undefined : by[served];
  return served === undefined || files === undefined ? undefined : { language: served, files };
};
