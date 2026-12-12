// An order the core keeps and no client computes: profiles' one global
// order, and the profile groups'.  Each record holds a fractional order
// key, a string compared as SQLite's BINARY collation compares it, so a
// record moves by rewriting its own key alone; a `place` (the contract's
// `Place`, beside another record or at an end) says where it goes, and
// `neighbours` says what Move up and Move down would place it beside.

// Keys are strings over an alphabet in ASCII order, none ending in the zero
// digit, so there is always room between two.
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * A key strictly between `a` and `b`, which must be in order: "" sorts
 * before every key, `undefined` after every key.
 */
export const between = (a: string, b: string | undefined): string => {
  if (b !== undefined && a >= b) throw new Error(`no key between ${a} and ${b}`);
  if (b !== undefined) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + between(a.slice(n), b.slice(n));
  }
  const da = a === "" ? 0 : DIGITS.indexOf(a[0]!);
  const db = b === undefined ? DIGITS.length : DIGITS.indexOf(b[0]!);
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
  if (b !== undefined && b.length > 1) return b.slice(0, 1);
  return DIGITS[da]! + between(a.slice(1), undefined);
};

/** The order key of the `i`th record Arroxy ships, from 0, before any key a user's write makes. */
export const shippedOrder = (i: number) => DIGITS[i + 1]!;

// Past this length, or on a tie, every record's key is written again.
const MAX_ORDER = 24;
// `n` keys spread evenly over the keys of the shortest length that leaves
// room between each two, in order.
const spread = (n: number): ReadonlyArray<string> => {
  let width = 1;
  while (DIGITS.length ** width < 2 * (n + 1)) width++;
  const span = DIGITS.length ** width;
  return Array.from({ length: n }, (_, i) => {
    let v = Math.round(((i + 1) * span) / (n + 1));
    let key = "";
    for (let d = 0; d < width; d++) {
      key = DIGITS[v % DIGITS.length]! + key;
      v = Math.floor(v / DIGITS.length);
    }
    return key.replace(/0+$/, "");
  });
};

/** A record in an order: its key, its order key, and whether it is hidden from the order's pickers. */
export interface Ordered {
  readonly key: string;
  readonly order: string;
  readonly removed?: number;
}

/**
 * Where `self` goes among `all` (in order, `self` among them or not): from
 * `place`, the contract's `Place` over the order's keys, or, absent, last.
 * `current` is its order key now, absent for a record not placed yet,
 * which a place where it already stands keeps.
 *
 * Answers its new order key with each other record whose key must be
 * written again (`respaced`, to keep keys short and apart, in the same
 * order), or the record `place` names that can't be stood beside: none by
 * that key (`missing`), or one removed (`removed`).
 */
export const placeIn = <T extends Ordered>(
  self: string,
  current: string | undefined,
  place: unknown,
  all: ReadonlyArray<T>,
):
  | { readonly ord: string; readonly respaced: ReadonlyArray<readonly [T, string]> }
  | { readonly missing: string }
  | { readonly removed: T } => {
  const others = all.filter((p) => p.key !== self);
  let ord: string;
  if (place === undefined || place === "last") ord = between(others.at(-1)?.order ?? "", undefined);
  else if (place === "first") ord = between("", others[0]?.order);
  else {
    const rel = place as { readonly before?: string; readonly after?: string };
    const target = rel.before ?? rel.after ?? "";
    const i = others.findIndex((p) => p.key === target);
    const t = others[i];
    if (target === self && current !== undefined) return { ord: current, respaced: [] };
    if (t === undefined) return { missing: target };
    if (t.removed !== undefined) return { removed: t };
    ord =
      rel.before !== undefined
        ? between(others[i - 1]?.order ?? "", t.order)
        : between(t.order, others[i + 1]?.order);
  }
  if (current !== undefined) {
    const rank = (o: string) => others.filter((p) => p.order < o).length;
    if (rank(current) === rank(ord)) return { ord: current, respaced: [] };
  }
  // A key grown past the limit, or tied with another, has every record's
  // key written again, evenly, in the same order.
  const respaced: Array<readonly [T, string]> = [];
  if (ord.length > MAX_ORDER || others.some((x) => x.order === ord)) {
    const ranked = [
      ...others.filter((x) => x.order <= ord),
      undefined,
      ...others.filter((x) => x.order > ord),
    ];
    const keys = spread(ranked.length);
    for (const [i, x] of ranked.entries())
      if (x === undefined) ord = keys[i]!;
      else if (x.order !== keys[i]) respaced.push([x, keys[i]!]);
  }
  return { ord, respaced };
};

/**
 * What Move up and Move down place each record of `all` (in order)
 * beside: the record before it and the one after it among those in the
 * same `run` (a profile's group; one run for groups), removed ones left
 * out, since a place beside a removed record is refused.  A removed record
 * has neither, nor has a record at its run's end the one past it.
 */
export const neighbours = <T extends Ordered>(
  all: ReadonlyArray<T>,
  run: (t: T) => string = () => "",
): ReadonlyMap<string, { readonly up?: string; readonly down?: string }> => {
  const out = new Map<string, { up?: string; down?: string }>();
  const last = new Map<string, string>();
  for (const t of all) {
    if (t.removed !== undefined) continue;
    const r = run(t);
    const before = last.get(r);
    out.set(t.key, before === undefined ? {} : { up: before });
    if (before !== undefined) out.get(before)!.down = t.key;
    last.set(r, t.key);
  }
  return out;
};
