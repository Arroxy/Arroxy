// The order a person gave a list whose things a later version may add to.

/** `order` with each of `all` it doesn't name set after the one before it there, or first where none is. */
export const filledIn = <T>(order: ReadonlyArray<T>, all: ReadonlyArray<T>): ReadonlyArray<T> => {
  const out = [...order];
  for (const [i, id] of all.entries()) {
    if (out.includes(id)) continue;
    const before = all.slice(0, i).findLast((b) => out.includes(b));
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, id);
  }
  return out;
};

/** `order` with a thing dropped on another, taking its place. */
export const placedAt = <T>(order: ReadonlyArray<T>, id: T, on: T): ReadonlyArray<T> => {
  if (id === on) return order;
  const after = order.indexOf(id) < order.indexOf(on);
  const rest = order.filter((c) => c !== id);
  rest.splice(rest.indexOf(on) + (after ? 1 : 0), 0, id);
  return rest;
};
