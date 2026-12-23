// How names are ordered wherever tasks are listed by name (calls.ts, `Sort`):
// the core orders its pages by it, and a client places a record its watch
// sends among the pages it read by the same rule, so the two never disagree.
// Node and browser safe.

// One fixed locale, whatever language the core or a window runs in, since
// each language orders some letters its own way; `und` names none, and falls
// back to the process's own.  Case and accents aside, and a number by its
// value, so Part 2 comes before Part 10.
const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Orders two names A to Z: negative when `a` comes first, 0 when they differ in case or accents alone. */
export const compareNames = (a: string, b: string): number => names.compare(a, b);
