// Profiles in the order and the groups every client lists them in, both the
// core's (ARCHITECTURE.md, Choices, profiles and settings, "Profile groups
// are records the core keeps").

interface Ordered {
  readonly order: string;
}

/**
 * Two records in an order the core keeps, such as profiles' or groups', by
 * their `order` keys, compared as the core compares them: byte by byte, so
 * a capital sorts before every small letter, which a locale's order doesn't.
 */
export const byOrder = (a: Ordered, b: Ordered) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : 0;

/**
 * `profiles` sorted into `groups`: the groups in the core's order, each with
 * its profiles in the core's order, then any group a profile names that
 * `groups` lacks, with no record.
 */
export const inGroups = <
  G extends Ordered & { readonly ref: { readonly key: string } },
  P extends Ordered & { readonly group: string },
>(
  groups: ReadonlyArray<G>,
  profiles: ReadonlyArray<P>,
): ReadonlyArray<{
  readonly key: string;
  readonly group: G | undefined;
  readonly profiles: ReadonlyArray<P>;
}> => {
  const ordered = [...profiles].sort(byOrder);
  const known = [...groups].sort(byOrder);
  return [
    ...known.map((g) => g.ref.key),
    ...new Set(ordered.map((p) => p.group).filter((k) => !known.some((g) => g.ref.key === k))),
  ].map((key) => ({
    key,
    group: known.find((g) => g.ref.key === key),
    profiles: ordered.filter((p) => p.group === key),
  }));
};
