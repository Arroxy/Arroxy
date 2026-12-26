// A paragraph's text where a search matched it, for every client that marks
// the words found.  Which words match is the core's.

/** `text` in pieces, each saying whether a search matched it (`matches`); matches that touch or overlap are one piece. */
export const matchPieces = (
  text: string,
  matches: ReadonlyArray<{ readonly from: number; readonly to: number }> = [],
): ReadonlyArray<{ readonly text: string; readonly hit: boolean }> => {
  const joined: Array<{ from: number; to: number }> = [];
  for (const m of [...matches].sort((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last !== undefined && m.from <= last.to) last.to = Math.max(last.to, m.to);
    else if (m.to > m.from) joined.push({ from: m.from, to: m.to });
  }
  const pieces: Array<{ text: string; hit: boolean }> = [];
  let at = 0;
  for (const m of joined) {
    if (m.from > at) pieces.push({ text: text.slice(at, m.from), hit: false });
    pieces.push({ text: text.slice(m.from, m.to), hit: true });
    at = m.to;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), hit: false });
  return pieces;
};
