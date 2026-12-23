// A page's token: the place in a set's order its last row holds, which the
// next page starts after.  In letters, digits, `-` and `_` alone, since a
// client may print it for a person to paste into a shell (the CLI's More
// line) and a place may hold a title a site chose.

/** The token of a place, given as the values the set's order compares. */
export const tokenOf = (place: ReadonlyArray<number | string>): string =>
  Buffer.from(JSON.stringify(place)).toString("base64url");

/** The place a token names, undefined for one `tokenOf` never gave. */
export const placeOfToken = (token: string): ReadonlyArray<number | string> | undefined => {
  try {
    const at: unknown = JSON.parse(Buffer.from(token, "base64url").toString());
    return Array.isArray(at) &&
      at.length > 0 &&
      at.every((x) => typeof x === "string" || (typeof x === "number" && Number.isFinite(x)))
      ? at
      : undefined;
  } catch {
    return undefined;
  }
};
