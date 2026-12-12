// Edit distance, for the keys nearest a missing one.
export const distance = (a: string, b: string) => {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
};

// The `n` of `keys` nearest `key`, nearest first.
export const nearest = (keys: ReadonlyArray<string>, key: string, n = 3): Array<string> =>
  keys.toSorted((a, b) => distance(a, key) - distance(b, key)).slice(0, n);
