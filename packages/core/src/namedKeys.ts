// What a client that isn't trusted with all of Arroxy may send and be sent,
// said as the keys that are named for it: a field a later contract adds is
// closed until someone names it.

export type Obj = { readonly [k: string]: unknown };
export type Path = ReadonlyArray<string | number>;
/** Names keys, at any depth; an array's entries are all read by its own. */
export type Keys = true | { readonly [k: string]: Keys };

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The path of the first key of `v` that `keys` doesn't name. */
export const unnamed = (v: unknown, keys: Keys, path: Path): Path | undefined => {
  if (keys === true) return undefined;
  if (Array.isArray(v)) {
    for (const [n, x] of v.entries()) {
      const bad = unnamed(x, keys, [...path, n]);
      if (bad !== undefined) return bad;
    }
    return undefined;
  }
  // A value where keys belong is the schema's to refuse.
  if (!isObj(v)) return undefined;
  for (const [k, x] of Object.entries(v)) {
    if (!Object.hasOwn(keys, k)) return [...path, k];
    const bad = unnamed(x, keys[k]!, [...path, k]);
    if (bad !== undefined) return bad;
  }
  return undefined;
};

/** What `keys` names of `v`. */
export const named = (v: unknown, keys: Keys): unknown =>
  keys === true
    ? v
    : Array.isArray(v)
      ? v.map((x) => named(x, keys))
      : isObj(v)
        ? Object.fromEntries(
            Object.entries(v).flatMap(([k, x]) =>
              Object.hasOwn(keys, k) ? [[k, named(x, keys[k]!)]] : [],
            ),
          )
        : undefined;
