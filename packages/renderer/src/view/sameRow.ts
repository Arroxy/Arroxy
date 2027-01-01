// What lets a list of thousands draw only the rows a change moved: whether a
// row given again says what it said.

/** Whether two values say the same: the same one, or lists or plain objects whose own parts are, `deep` levels down. */
export const alike = (a: unknown, b: unknown, deep = 1): boolean => {
  if (Object.is(a, b)) return true;
  if (deep === 0 || typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        k in b &&
        alike((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], deep - 1),
    )
  );
};
/**
 * Whether a row would draw the same: a record the core sends again is a new
 * object, so what is the same object says the same. A row's functions are
 * left out: each only calls the list as it is then (`useRowsTake`).
 */
export const sameRow = (a: object, b: object) =>
  Object.keys({ ...a, ...b }).every((k) => {
    const [x, y] = [(a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]];
    // A row holds its lists of records, and a trouble its own.
    return (typeof x === "function" && typeof y === "function") || alike(x, y, 3);
  });
/**
 * `sameRow` for a row of a list that is read again whole, not watched, so every record of it is a
 * new object: whether they say the same all the way down.  For rows in sight alone.
 */
export const sameRead = (a: object, b: object) =>
  Object.keys({ ...a, ...b }).every((k) => {
    const [x, y] = [(a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]];
    return (typeof x === "function" && typeof y === "function") || alike(x, y, 12);
  });
