// Pseudo-locales, offered in a dev build's language setting only: `en-XA`
// shows every string the catalogs give accented and a third longer, so text
// that skips the catalogs stands out plain and text that doesn't fit
// overflows; `ar-XB` shows every string right to left, so a layout that
// doesn't mirror shows. Both read the English catalog and change only what
// it gives, after the ICU has run.

export const pseudoLocales = ["en-XA", "ar-XB"] as const;

const accents: { readonly [c: string]: string } = Object.fromEntries(
  [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c, i) => [
    c,
    [..."åƀçđéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÅƁÇĐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ"][i]!,
  ]),
);
const filler = " one two three four five six seven eight nine ten".repeat(8);

/**
 * `text` as the pseudo-locale `lang` shows it; any other language's as it is.
 * `limit`, the most characters a translation of the string may have (its
 * source's `limit`), caps en-XA's lengthening, brackets included, since no
 * language may pass it; with no room for them, the string is only accented.
 */
export const pseudo = (lang: string, text: string, limit?: number): string => {
  // No text stays none, as a caller that falls back on an empty string expects.
  if (!text) return text;
  if (lang === "en-XA") {
    const accented = [...text].map((c) => accents[c] ?? c).join("");
    const room = limit === undefined ? Infinity : limit - text.length - 2;
    if (room < 0) return accented;
    const pad = filler.slice(0, Math.min(Math.ceil(text.length / 3), room)).trimEnd();
    return `[${accented}${pad}]`;
  }
  // Right-to-left override … pop directional formatting.
  if (lang === "ar-XB") return `‮${text}‬`;
  return text;
};
