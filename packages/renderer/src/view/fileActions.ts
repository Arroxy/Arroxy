// The actions on a downloaded file as the window offers them: a row's menu
// groups them by what they come to, and the side pane drafts the add one is
// (screens/actions).  The core composes each action and sorts its draft
// (`plan`'s `outcome` and `also`); this only fills and arranges.
import { forward } from "@arroxy/contract/decode";
import { fillSlots } from "@arroxy/client/slots";
import type { Action, Fill, Plan, Result, Store, Toast } from "@/store";
import type { Below, Beneath } from "./choices";
import { slotOf, slotValue } from "./slots";

type Obj = { readonly [k: string]: unknown };
/** A pass a layer beneath adds to the copy, as `plan` names it, with what turns it off. */
export type Also = NonNullable<Plan["planned"][number]["also"]>[number];

/**
 * A result's actions on its file, as its menu shows them: the copies, then
 * the changes to this file, in the core's order; `away`, the file's state
 * that disables them, when one does (a remake under way disables its own
 * alone, not the file); and `find`, the ways to say where the file is (Find
 * it, Point at the file), which the core lists while the file is missing,
 * and Point at the file alone once the file was relocated, by Arroxy or by a
 * pick, as it may be the wrong one.  A plain file, such as an archive, has
 * neither copies nor changes; its record's `state` says it is away.
 */
export const fileActions = (actions: ReadonlyArray<Action>, state: Result["state"] | undefined) => {
  const onFile = actions.filter((a) => a.outcome !== undefined);
  const copies = onFile.filter((a) => a.outcome === "copy");
  const remakes = onFile.filter((a) => a.outcome === "in_place");
  // The file's own state disables every action, copies too; a remake under
  // way holds the remakes alone (`being_made`), and the file is there.
  const away =
    copies.find((a) => a.unavailable !== undefined)?.unavailable ??
    remakes.find((a) => a.unavailable !== undefined && a.unavailable !== "being_made")
      ?.unavailable ??
    (copies.length + remakes.length === 0 && (state === "not_found" || state === "offline")
      ? state
      : undefined);
  const find = actions.filter((a) => a.code === "find_it" || a.code === "pick_result_file");
  return { copies, remakes, away, find };
};

/**
 * Why an action's pane can't act now: the file's state the core lists its
 * action `unavailable` with, or that it lists it no more in (a file sent to
 * the trash lists none), `removed` once the result is gone, and
 * `not_offered` when the file is there and its result no longer lists it.
 */
export type NotNow = Result["state"] | "removed" | "not_offered";

/**
 * The action an open pane sends, read from `live`, the result as the core
 * holds it now (undefined until it is read, null once it is gone), by the
 * code of the action `read`, the menu's read, opened: its call names the
 * result's revision now, so a remake elsewhere doesn't make it a skip.
 * `why` says why it can't act now; the pane keeps the last action it had.
 */
export const actionNow = (
  code: string,
  read: { readonly action: Action; readonly result: Result },
  live: Result | null | undefined,
): { action: Action; result: Result; why: NotNow | undefined } => {
  if (live === undefined) return { ...read, why: undefined };
  if (live === null) return { ...read, why: "removed" };
  const action = live.actions?.find((a) => a.code === code);
  return action === undefined
    ? {
        action: read.action,
        result: live,
        why: live.state === "present" ? "not_offered" : live.state,
      }
    : { action, result: live, why: action.unavailable };
};

/** The choices the action's call sets itself, at its `choices` slot. */
export const ownChoices = (a: Action): Obj =>
  (slotValue(a, slotOf(a, "choices")) as Obj | undefined) ?? {};

// Whether the person's draft sets choice `k` to a value of its own: one the
// call's own choices (`own`) don't hold. The draft may hold the call's own
// value, picked again or written by turning a pass off or on.
const yours = (own: Obj, draft: Obj, k: string) =>
  Object.hasOwn(draft, k) &&
  (!Object.hasOwn(own, k) || JSON.stringify(draft[k]) !== JSON.stringify(own[k]));

/**
 * The call an action's pane sends and plans: the action's own with the
 * person's choices over the call's own at its `choices` slot (client
 * `fillSlots`), so what `plan` sorts is what Make copy or Change file sends;
 * `shown`, the values the pane's rows show as the person's: theirs alone,
 * less any that only repeat the call's own, which lie beneath them
 * (`actionBeneath`).
 */
export const actionDraft = (a: Action, choices: Obj) => {
  const filled = fillSlots(a as never, { choices }, (p) => p);
  const fills = ("fills" in filled ? filled.fills : []) as ReadonlyArray<Fill>;
  const { payload } = forward(a.call as never, fills as never);
  const own = ownChoices(a);
  const shown = Object.fromEntries(Object.entries(choices).filter(([k]) => yours(own, choices, k)));
  const { _tag } = a.call as { readonly _tag: string };
  return { fills, plan: { of: { _tag, ...payload } }, shown };
};

/**
 * What lies beneath the person's choices in an action's pane: the call's
 * own choices (`own`), named for the action (`name`), over what the layers
 * beneath give, so a row the call sets reads as the action's, and Undo
 * goes back to it. Each keeps what the plan says of the value that applies:
 * a problem with it, or that it doesn't act.
 */
export const actionBeneath = (beneath: Beneath, own: Obj, name: string): Beneath => {
  if (beneath._tag === "waiting") return beneath;
  const below: Record<string, Below> = { ...beneath.below };
  for (const [k, value] of Object.entries(own)) {
    const { invalid, inactive } = below[k] ?? {};
    below[k] = {
      value,
      source: "set",
      name,
      layer: "action",
      ...(invalid ? { invalid } : {}),
      ...(inactive ? { inactive } : {}),
    };
  }
  return { ...beneath, below };
};

/**
 * The passes the pane lists, as the plan names them, less those whose
 * choices the pane shows as rows, and those that only repeat the action's
 * own choices (`own`, the call's; `draft`, the person's, which may hold the
 * call's own values), which the plan names as the layer's since its call
 * names no action; `off`, the add's own choices turn it off now (the plan
 * gives what turns it on again).
 */
export const alsoShown = (
  planned: ReadonlyArray<Also>,
  shown: ReadonlyArray<string>,
  own: Obj = {},
  draft: Obj = {},
): ReadonlyArray<{ readonly row: Also; readonly off: boolean }> =>
  planned
    .filter((a) => !a.choices.every((k) => shown.includes(k)))
    .filter(
      (a) =>
        a.on !== undefined ||
        !a.choices.every((k) => Object.hasOwn(own, k) && !yours(own, draft, k)),
    )
    .map((row) => ({ row, off: row.on !== undefined }));

/**
 * The draft with a pass turned off, its `off` values written in the add's
 * own choices, or on again, its `on` values written; the person's other
 * choices stay.
 */
export const turned = (draft: Obj, r: { readonly row: Also; readonly off: boolean }): Obj => ({
  ...draft,
  ...(r.off ? (r.row.on ?? {}) : r.row.off),
});

/** `a`, a copy of one result's file, as the same of the result `id`, refused where it would change that file itself. */
const actionOn = (a: Action, id: string): Action =>
  ({
    ...a,
    call: { ...(a.call as object), inputs: [{ _tag: "result", id }], noDelete: true },
  }) as unknown as Action;

/**
 * Sends `a`, a copy of one result's file, for each of `results`, by id, with the
 * same `fills`, one after another, since the core takes a file's copy as an add
 * of its own: how many were added, how many were left alone, since the core
 * sorts each by itself and the same choices would change that file in place, what
 * kept others out, once for each reason, and whether the core stopped answering,
 * after which the rest aren't tried.
 */
export const sendCopies = async (
  send: Store["send"],
  a: Action,
  results: ReadonlyArray<string>,
  fills: ReadonlyArray<Fill>,
) => {
  let count = 0;
  let kept = 0;
  const lines = new Map<string, NonNullable<Toast["lines"]>[number]>();
  for (const id of results) {
    const r = await send(actionOn(a, id), fills, { quiet: true });
    if (r?.unknown) return { count, kept, lines: [...lines.values()], unknown: true };
    if (r?.added?.length) count++;
    const said = r?.said?.lines ?? [];
    if (said.some((l) => l.code === "would_delete")) kept++;
    else for (const l of said) lines.set(JSON.stringify(l), l);
  }
  return { count, kept, lines: [...lines.values()], unknown: false };
};
