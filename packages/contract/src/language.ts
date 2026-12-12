// Which of the languages a program ships words for a person's languages ask
// for: their Language setting when it has words, else the best match for
// their system's languages, in order, among the shipped ones, and English
// when none matches (ARCHITECTURE.md, Languages).  Every client that words
// things and the core's release notes use the one rule.
//
// A language matches when it is the same language in the same script, in any
// region: `pt` and `pt-PT` get `pt-BR`; `zh`, `zh-CN` and `zh-SG` get
// Simplified Chinese.  Another script is no match: `zh-TW`, `zh-HK` and
// `zh-Hant` match no shipped language, since a different script isn't the
// language their system asked for, so they read English unless another of
// the person's languages has words.  A language added later matches with no edit here.
// Node and browser safe.

type Parts = { readonly language: string; readonly script: string; readonly region: string };

/** A tag's language, script and region, the script and region filled in as the language usually has them (`zh` is `zh-Hans-CN`). */
const partsOf = (tag: string): Parts | undefined => {
  try {
    // A system's own spelling (`pt_BR`) is a tag too; `und` is no language.
    const given = new Intl.Locale(tag.replaceAll("_", "-"));
    if (!given.language || given.language === "und") return undefined;
    const m = given.maximize();
    return { language: m.language, script: m.script ?? "", region: m.region ?? "" };
  } catch {
    return undefined;
  }
};

/**
 * The first of `shipped` that fits one of `preferred`, taking `preferred` in
 * order; undefined when none does.  Among several that fit a tag, the one
 * with its exact tag, then its region, then the first listed.
 */
export const matchLanguage = (
  preferred: ReadonlyArray<string>,
  shipped: ReadonlyArray<string>,
): string | undefined => {
  const have = shipped.flatMap((tag) => {
    const p = partsOf(tag);
    return p === undefined ? [] : [{ tag, ...p }];
  });
  for (const want of preferred) {
    const w = partsOf(want);
    if (w === undefined) continue;
    const fits = have.filter((h) => h.language === w.language && h.script === w.script);
    const best =
      fits.find((h) => h.tag.toLowerCase() === want.toLowerCase()) ??
      fits.find((h) => h.region === w.region) ??
      fits[0];
    if (best !== undefined) return best.tag;
  }
  return undefined;
};

/**
 * The language a client words things in, and the language asked for that
 * it has no words for when that is why it shows another.
 */
export type Shown = { readonly shown: string; readonly lacking?: string };

/**
 * What to show for a Language `setting` (`""` or none: follow the system)
 * and the system's languages in order: the setting's language when it has
 * words, else the first of the system's that has, else English.  So a
 * setting with no words, such as one old Arroxy kept, gives way to the
 * system's languages, not straight to English.
 *
 * `lacking` is the language asked for that has no words, in its script and
 * without its region, since a region of a language with words would match:
 * the setting's, or with no setting the system's first language when none
 * of the system's has words.
 * Absent when the language shown is the one asked for, and when nothing
 * names a language (no setting, and a system list that is empty or names
 * none, as `C` doesn't).
 */
export const languageShown = (
  setting: string | undefined,
  system: ReadonlyArray<string>,
  shipped: ReadonlyArray<string>,
): Shown => {
  const asked = setting === undefined || setting === "" ? undefined : setting;
  const own = asked === undefined ? undefined : matchLanguage([asked], shipped);
  if (own !== undefined) return { shown: own };
  const fromSystem = matchLanguage(system, shipped);
  const tag =
    asked ?? (fromSystem === undefined ? system.find((t) => partsOf(t) !== undefined) : undefined);
  const lacking = tag === undefined ? undefined : (languageOnly(tag) ?? tag);
  return { shown: fromSystem ?? "en", ...(lacking === undefined ? {} : { lacking }) };
};

/** A tag's language without its region, and with its script only where the language usually has another (`pl-PL` is `pl`, `zh-TW` is `zh-Hant`). */
const languageOnly = (tag: string): string | undefined => {
  const p = partsOf(tag);
  if (p === undefined) return undefined;
  return p.script === "" || partsOf(p.language)?.script === p.script
    ? p.language
    : `${p.language}-${p.script}`;
};
