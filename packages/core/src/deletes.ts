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
// place, trashing the old one, is such a write, but whether an add on a
// result remakes it or makes a copy is the add's sort, which reads the
// layers; so are the writes that run such a task again.  Those facts the
// payload doesn't hold come with the call (`DeleteFacts`), and every mark
// and every `noDelete` refusal asks here with them.

type Obj = { readonly [k: string]: unknown };
export type WritePath = ReadonlyArray<string | number>;

/**
 * What decides a call's deletes beyond its payload: `remaking`, the
 * positions in an edit's batch whose task ref, one task or a set, names an
 * action's remake in place (Tasks' `isRemake`), which a Retry runs again;
 * `remakes`, the positions of an add's inputs its sort made remakes in place;
 * `againInside`, what the last Get subtitles for several was asked for.
 */
export interface DeleteFacts {
  readonly remaking?: ReadonlySet<number>;
  readonly remakes?: ReadonlySet<number>;
  /**
   * The positions in an edit's batch that pick another source at a site the browser
   * extension's sign-in holds (Sign-ins' `letsGo`): it goes, and only the person
   * can have the browser give it again.
   */
  readonly lettingGo?: ReadonlySet<number>;
  /** An edit's Try again for the videos left without some subtitles asks for some inside their files. */
  readonly againInside?: boolean;
}

/** A call as the contract sends it: its method and its payload. */
export interface WriteCall {
  readonly method: string;
  readonly payload: Obj;
}

// The parts of one `edit` item that delete, as paths inside its `patch`.
const patchDeletes = (
  ref: Obj,
  patch: Obj,
  remakes: boolean,
  lettingGo: boolean,
  againInside: boolean,
): ReadonlyArray<WritePath> => {
  // Get subtitles that puts them inside a finished file makes it again.
  const asks = (patch["subtitles"] as { readonly get?: Obj } | undefined)?.get;
  if (asks?.["embed.subtitles"] === true) return [["subtitles", "get", "embed.subtitles"]];
  switch (ref["_tag"]) {
    case "task":
      return [
        // An action's remake sends the old file to the trash at each run.
        ...(patch["retry"] === true && remakes ? [["retry"]] : []),
        ...(patch["want"] === "cancelled" ? [["want"]] : []),
        // Its downloaded part goes, and the task starts again.
        ...(patch["startOver"] === true ? [["startOver"]] : []),
        // Rework remakes a delivered file in place: the old one is renamed
        // over, or goes to the trash, or stays beside it where there is none.
        ...(Array.isArray(patch["rework"]) && patch["rework"].length > 0 ? [["rework"]] : []),
      ];
    case "queue":
      return againInside && patch["gettingText"] === "again" ? [["gettingText"]] : [];
    case "add":
      // A paste's Clear removes the look-ups it was waiting on.
      return patch["clear"] === true ? [["clear"]] : [];
    case "signin":
      return [
        // Off clears the site's cookies from Explore, as a removal does.
        ...(patch["mode"] === "off" || lettingGo ? [["mode"]] : []),
        // A push replaces the whole jar and drops the cookies it leaves out.
        ...(patch["push"] !== undefined ? [["push"]] : []),
      ];
    // A transcript Arroxy made, which can only be made anew.
    case "result":
    case "found_file":
      return patch["removeText"] === undefined ? [] : [["removeText"]];
    // The texts made of the files it forgets go along, and the summaries and chats about them.
    case "own_folder":
      return patch["forgetNotFound"] === true ? [["forgetNotFound"]] : [];
    // A key is kept nowhere else, and goes with its address.  One just being
    // added has none to lose.
    case "ai_service":
      return ref["id"] === undefined
        ? []
        : [
            ...(patch["key"] === null ? [["key"]] : []),
            ...(patch["address"] === undefined ? [] : [["address"]]),
          ];
    // Whatever its parts: even the profiles, a Restore away each, go as many
    // at once.
    case "reset_arroxy":
      return [["parts"]];
    default:
      return [];
  }
};

/**
 * The paths of `call` that delete, from its payload and `facts`: none when
 * it deletes nothing.  A `remove` deletes every ref it names.
 */
export const deletingParts = (
  call: WriteCall,
  facts: DeleteFacts = {},
): ReadonlyArray<WritePath> => {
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
          facts.remaking?.has(n) === true,
          facts.lettingGo?.has(n) === true,
          facts.againInside === true,
        ).map((p) => ["batch", n, "patch", ...p]),
      );
    case "add":
      return [...(facts.remakes ?? [])].toSorted((a, b) => a - b).map((i) => ["inputs", i]);
    default:
      return [];
  }
};

/**
 * The positions in a call's batch (as an action carries it) whose task
 * ref, one task or a set by its ids, names task `id`: where that task's
 * facts apply.
 */
export const namingTask = (call: Obj, id: string): ReadonlySet<number> =>
  new Set(
    ((call["batch"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap((item, n) => {
      const ref = (item["ref"] as Obj | undefined) ?? {};
      const ids = (ref["where"] as { readonly ids?: ReadonlyArray<string> } | undefined)?.ids;
      return ref["_tag"] === "task" && (ref["id"] === id || ids?.includes(id) === true) ? [n] : [];
    }),
  );

/** Whether a call as an action carries it (`{_tag, ...payload}`) deletes. */
export const callDeletes = (call: Obj, facts: DeleteFacts = {}): boolean =>
  deletingParts({ method: String(call["_tag"]), payload: call }, facts).length > 0;

/**
 * An action's `deletes` mark, for its call: `{deletes: true}` or nothing.
 * For a call that never asks first; one that may takes `deletesMarkOver`.
 */
export const deletesMark = (call: Obj, facts: DeleteFacts = {}): { readonly deletes?: true } =>
  callDeletes(call, facts) ? { deletes: true } : {};

/**
 * An action's `deletes` mark and, for a call that deletes and reaches more
 * than one task (`reaches`), or takes files of the one record it reaches
 * (`loses`: what a failed task had downloaded, a result's own files), its
 * `confirm` (the contract's outcomes.ts).
 */
export const deletesMarkOver = (
  call: Obj,
  reaches: number,
  facts: DeleteFacts = {},
  loses = false,
): { readonly deletes?: true; readonly confirm?: true } =>
  callDeletes(call, facts)
    ? { deletes: true, ...(reaches > 1 || loses ? { confirm: true } : {}) }
    : {};
