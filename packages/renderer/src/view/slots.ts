// An action's slots as a client fills them (contract `Slot`): each names a
// path in the call the core composed and what goes there. A client writes
// only these; a suggested name it words in its own language.
import type { Action, Fill } from "@/store";

type Slot = NonNullable<Action["slots"]>[number];
/** A name the core suggests at a slot, as a code a client words. */
export type Suggestion = NonNullable<Slot["suggested"]>;

/** The slot an action opens for `need`, if it opens one. */
export const slotOf = (a: Action, need: NonNullable<Slot["need"]>): Slot | undefined =>
  (a.slots ?? []).find((s) => s.need === need);

/** What the call the core composed holds at a slot, such as the preselection or List more's `to`. */
export const slotValue = (a: Action | undefined, slot: Slot | undefined): unknown =>
  slot?.at.reduce<unknown>(
    (o, k) => (o as Record<string | number, unknown> | undefined)?.[k],
    a?.call,
  );

/**
 * A profile save's fills: the rows of its change list the person
 * left unticked at the `omit` slot, and the name at the `name` slot, each
 * only where the action opens that slot.
 */
export const saveFills = (
  a: Action,
  v: { readonly omit: Iterable<string>; readonly name?: string },
): ReadonlyArray<Fill> => {
  const omit = slotOf(a, "omit");
  const name = slotOf(a, "name");
  return [
    ...(omit ? [{ at: omit.at, value: [...v.omit] }] : []),
    ...(name && v.name !== undefined ? [{ at: name.at, value: v.name }] : []),
  ];
};

export const profileActions = new Set(["update_profile", "save_as_profile", "back_to_profile"]);
/**
 * The choices a download sets apart from its profile, as its profile
 * actions' change lists name them, each once; the rows left out by
 * default are changes too.
 */
export const changedChoices = (actions: ReadonlyArray<Action>): ReadonlyArray<string> => [
  ...new Set(
    actions
      .filter((a) => profileActions.has(a.code))
      .flatMap((a) => (a.changes ?? []).map((c) => c.choice)),
  ),
];

/** The rows a review starts with unticked: those the core marked left out. */
export const leftOutOf = (a: Action): ReadonlySet<string> =>
  new Set((a.changes ?? []).filter((c) => c.leftOut).map((c) => c.choice));

/**
 * The fills an action takes when the person sends it as it stands: each
 * suggested name, worded by `word`. Every other slot keeps what the core
 * pre-wrote.
 */
export const standingFills = (a: Action, word: (s: Suggestion) => string): ReadonlyArray<Fill> =>
  (a.slots ?? []).flatMap((s) =>
    s.need === "name" && s.suggested ? [{ at: s.at, value: word(s.suggested) }] : [],
  );

/**
 * An action's slots for a folder or a file on the core's computer that no
 * fill in `fills` reaches, such as a failed download's other folder or the
 * cookies.txt file a locked browser's notice asks for: the person
 * picks what goes there.
 */
export const openPicks = (
  a: Action,
  fills: ReadonlyArray<Fill>,
): ReadonlyArray<Slot & { readonly need: "folder" | "file" }> =>
  (a.slots ?? []).filter(
    (s): s is Slot & { readonly need: "folder" | "file" } =>
      (s.need === "folder" || s.need === "file") &&
      !fills.some((f) => f.at.join("/") === s.at.join("/")),
  );
