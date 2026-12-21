// The record a skip is about besides the records its `of` lists, under the
// field its code names it in (contract `Skip`): every `not_found` names the
// record that isn't there as `missing`, and every `changed_since` the one
// that changed as `changed`, the skipped ref itself unless `about` names
// another; the other codes name one only when `about` does.

type Obj = Readonly<Record<string, unknown>>;

const fields = {
  in_downloads: "copy",
  repeat: "copy",
  key_taken: "holder",
  changed_since: "changed",
  remake_underway: "remaking",
  not_found: "missing",
  profile_removed: "removed",
} as const satisfies Readonly<Record<string, string>>;

/** `s` with the record it is about, `about` or, for `not_found` and `changed_since`, its `of`. */
export const skipAbout = <S extends { readonly code: string; readonly of: Obj }>(
  s: S,
  about?: Obj,
): S => {
  const field = (fields as Readonly<Record<string, string>>)[s.code];
  const named = about ?? (s.code === "not_found" || s.code === "changed_since" ? s.of : undefined);
  return field === undefined || named === undefined ? s : { ...s, [field]: named };
};
