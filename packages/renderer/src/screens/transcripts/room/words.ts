// A line cut into words, by the rules of its language, so that Chinese,
// Japanese and Thai, which put no spaces between them, have words too.
export interface Piece {
  readonly from: number;
  readonly to: number;
  /** A word, not the space or the mark between two. */
  readonly word: boolean;
}
const segmenters = new Map<string, Intl.Segmenter>();
const segmenterOf = (language: string | undefined): Intl.Segmenter => {
  const key = language ?? "";
  let s = segmenters.get(key);
  if (s === undefined) {
    try {
      s = new Intl.Segmenter(language, { granularity: "word" });
    } catch {
      // A site's own word for a language, which is no tag.
      s = new Intl.Segmenter(undefined, { granularity: "word" });
    }
    segmenters.set(key, s);
  }
  return s;
};
export const piecesOf = (text: string, language: string | undefined): ReadonlyArray<Piece> =>
  Array.from(segmenterOf(language).segment(text), (p) => ({
    from: p.index,
    to: p.index + p.segment.length,
    word: p.isWordLike === true,
  }));
