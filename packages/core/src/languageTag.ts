/**
 * Whether `tag` is a language's BCP 47 tag, such as `de` or `pt-BR`, and not
 * a language's name (`German`) or a country's code (`jp`), which are as well
 * formed as one.  A language is one the Unicode data has a likely script and
 * region for: every build of ICU carries those, while the desktop app's has
 * no name for some languages, such as Bashkir.
 */
export const isLanguage = (tag: string): boolean => {
  try {
    const { language } = new Intl.Locale(tag);
    const likely = new Intl.Locale(language).maximize();
    return likely.language === language && likely.region !== undefined;
  } catch {
    return false;
  }
};
