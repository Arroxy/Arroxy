// How a tool's versions compare: dates, as yt-dlp's `2026.12.12` is, or
// numbers, as gallery-dl's `1.32.23` is, with `-2`, `-3` after it for a build
// of Arroxy's own that changed while upstream's version didn't.

/** Upstream's version in one of ours. */
export const upstreamOf = (version: string): string => version.replace(/-\d+$/, "");

/** Below zero when `a` is the older version, above when the newer; NaN when they differ in a part that is no number. */
export const compareVersions = (a: string, b: string): number => {
  const [x, y] = [a, b].map((v) => upstreamOf(v).split(".").map(Number)) as [
    Array<number>,
    Array<number>,
  ];
  // gallery-dl was listed by its nightlies' dates before it was by its stables.
  const [dated, also] = [x, y].map(([first = 0]) => first >= 2000);
  if (dated !== also) return dated === true ? -1 : 1;
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  const build = (v: string) => Number(v.slice(upstreamOf(v).length + 1) || 1);
  return build(a) - build(b);
};

/** The newest of `versions`; none of none. */
export const newestOf = (versions: ReadonlyArray<string>): string | undefined =>
  versions.toSorted(compareVersions).at(-1);
