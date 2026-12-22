// How versions that are dates, as yt-dlp's `2026.12.12` is, compare.

/** Below zero when `a` is the older version, above when the newer; NaN when they differ in a part that is no number. */
export const compareVersions = (a: string, b: string): number => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [Array<number>, Array<number>];
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/** The newest of `versions`; none of none. */
export const newestOf = (versions: ReadonlyArray<string>): string | undefined =>
  versions.toSorted(compareVersions).at(-1);
