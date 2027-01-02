// The lines of a graph of speeds, in a box `W` wide and `H` high, whose right edge is now.
export const W = 600;
export const H = 120;

/** The speed at the graph's top: the first round number over `most`, as bytes are shown. */
export const topOf = (most: number): number => {
  const least = Math.max(most, 100_000);
  const ten = 10 ** Math.floor(Math.log10(least));
  return [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= least)!;
};

/** The line of the last of `speeds` among `count` places; none where there is nothing to draw. */
export const lineOf = (
  speeds: ReadonlyArray<number>,
  count: number,
  top: number,
): string | undefined => {
  const shown = speeds.slice(-count);
  if (shown.length === 0) return undefined;
  const at = (i: number) => ((i + count - shown.length) / (count - 1)) * W;
  const points = shown.map((n, i) => `${round(at(i))} ${round(H - (n / top) * H)}`);
  // One alone is a dot, which a line can't draw.
  if (points.length === 1) return `M${points[0]}h0.01`;
  return `M${points.join("L")}`;
};
const round = (n: number) => Math.round(n * 10) / 10;
