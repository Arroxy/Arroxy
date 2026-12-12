// Which writes delete something that can't come back: the one judgment every
// other mark of it derives from (ARCHITECTURE.md, Contract and handshake,
// "An action is a code and one call").  A verb's and an action's `deletes`
// are this function's answer for the write they carry, and a call that sends
// `noDelete` is refused whole, as `would_delete`, when any part of it is.
// A question's Discard is no delete here: it removes a task only while the
// task has made nothing, which a link added again brings back, and its
// action says so when it does (`discardRemoves`), as a hint for the screen.
//
// A new write that destroys joins here as a case of its method, so no client
// and no action keeps a table of its own.  An `add` that remakes a file in
// place, trashing the old one, is such a write: its case reads the add's
// payload, and the actions that offer it derive their mark from `callDeletes`.

type Obj = { readonly [k: string]: unknown };
export type WritePath = ReadonlyArray<string | number>;

/** A call as the contract sends it: its method and its payload. */
export interface WriteCall {
  readonly method: string;
  readonly payload: Obj;
}

// The parts of one `edit` item that delete, as paths inside its `patch`.
const patchDeletes = (ref: Obj, patch: Obj): ReadonlyArray<WritePath> => {
  switch (ref["_tag"]) {
    case "task":
      return [
        ...(patch["want"] === "cancelled" ? [["want"]] : []),
        // Its downloaded part goes, and the task starts again.
        ...(patch["startOver"] === true ? [["startOver"]] : []),
        // Rework remakes a delivered file in place: the old one is renamed
        // over, or goes to the trash, or is deleted where there is none.
        ...(Array.isArray(patch["rework"]) && patch["rework"].length > 0 ? [["rework"]] : []),
      ];
    case "add":
      // A paste's Clear removes the look-ups it was waiting on.
      return patch["clear"] === true ? [["clear"]] : [];
    case "signin":
      return [
        // Off clears the site's cookies from Explore, as a removal does.
        ...(patch["mode"] === "off" ? [["mode"]] : []),
        // A push replaces the whole jar and drops the cookies it leaves out.
        ...(patch["push"] !== undefined ? [["push"]] : []),
      ];
    default:
      return [];
  }
};

/**
 * The paths of `call` that delete, each from the call's payload: none when
 * it deletes nothing.  A `remove` deletes every ref it names.
 */
export const deletingParts = (call: WriteCall): ReadonlyArray<WritePath> => {
  const batch = (call.payload["batch"] as ReadonlyArray<Obj> | undefined) ?? [];
  switch (call.method) {
    case "remove":
      // A profile's removal is a Restore away; any other removal is for good.
      return batch.flatMap((item, n) =>
        (item["ref"] as Obj | undefined)?.["_tag"] === "profile" ? [] : [["batch", n, "ref"]],
      );
    case "edit":
      return batch.flatMap((item, n) =>
        patchDeletes(
          (item["ref"] as Obj | undefined) ?? {},
          (item["patch"] as Obj | undefined) ?? {},
        ).map((p) => ["batch", n, "patch", ...p]),
      );
    default:
      return [];
  }
};

/** Whether a call as an action carries it (`{_tag, ...payload}`) deletes. */
export const callDeletes = (call: Obj): boolean =>
  deletingParts({ method: String(call["_tag"]), payload: call }).length > 0;

/** An action's `deletes` mark, for its call: `{deletes: true}` or nothing. */
export const deletesMark = (call: Obj): { readonly deletes?: true } =>
  callDeletes(call) ? { deletes: true } : {};
