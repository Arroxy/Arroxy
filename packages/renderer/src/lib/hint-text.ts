// A hint's box and how much text it shows. A hint is a few lines at most,
// so it never covers the window and the controls under it; a longer one,
// such as a deep path or a long link, is cut in the middle, keeping its
// first lines and its last, which tell it apart.

/** The hint's box, which `Hinted` draws it in: its widest, its padding across, its type size, in px. */
export const hintBox = { width: 288, padding: 24, fontSize: 12 } as const;

// A line holds the box's text width at about half the type size a
// character; a long path or link breaks anywhere, so its lines fill.
const perLine = Math.floor((hintBox.width - hintBox.padding) / (hintBox.fontSize / 2));
const lines = 8;
const headLines = 2;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `hint` as a hint shows it: whole up to `lines` lines, else cut in the
 * middle, between characters as people see them, never inside one.
 */
export function boundedHint(hint: string): string {
  const chars = Array.from(graphemes.segment(hint), (g) => g.segment);
  const most = perLine * lines;
  if (chars.length <= most) return hint;
  const head = perLine * headLines;
  return `${chars.slice(0, head).join("")}…${chars.slice(head + 1 - most).join("")}`;
}
