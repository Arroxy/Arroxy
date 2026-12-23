// What the shell needs of the device's record before the core answers, such
// as the themes and the zoom its window opens in, kept from the last run in a
// small file each.

import * as fs from "node:fs";

/**
 * Applies the value `file` kept from the last run, as `known` reads it
 * (undefined: none kept), so a window opens in it before the core answers,
 * and returns what follows it from then on, called with the value each time
 * the device's record comes.  Only a change is applied, and kept; where the
 * file can't be written, the next run starts without it.
 */
export const kept = <T extends string | number>(
  file: string,
  known: (kept: string | undefined) => T,
  apply: (value: T) => void,
) => {
  const read = () => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
  };
  let now = known(read());
  apply(now);
  return (value: T) => {
    if (value === now) return;
    now = value;
    apply(value);
    try {
      fs.writeFileSync(file, String(value));
    } catch {
      // Not kept.
    }
  };
};
