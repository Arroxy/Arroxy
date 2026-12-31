/** The seeds `text` names, such as `1,5,10-12`. */
export const seedsIn = (text: string): ReadonlyArray<number> =>
  text.split(",").flatMap((s) => {
    const m = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(s);
    if (m === null) throw new Error(`these are no seeds, such as 1,5,10-12: ${text}`);
    const from = Number(m[1]);
    const to = Number(m[2] ?? from);
    if (to < from) throw new Error(`the last of ${s.trim()} comes before its first`);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
