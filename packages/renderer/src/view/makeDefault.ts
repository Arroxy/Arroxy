// Make this your default as a row's own button: a profile's record has
// one action per row, a download's has one action with every row and an
// `omit` slot, so a row's button sends it with every other row left out.
import { type Action, useStore } from "@/store";
import { useAct } from "./action";
import { saveFills, slotOf } from "./slots";

const isMake = (a: Action) => a.code === "make_default";
const choiceOf = (a: Action) => (a.params as { choice?: string } | undefined)?.choice;

/** The action that writes every row at once, if there is one: the one with no `choice`. */
export const makeAllDefaults = (actions: ReadonlyArray<Action>): Action | undefined =>
  actions.find((a) => isMake(a) && choiceOf(a) === undefined && (a.changes?.length ?? 0) > 1);

/** The rows an action writes. */
export const makeRows = (a: Action): ReadonlyArray<string> =>
  (a.changes ?? []).map((c) => c.choice);

/**
 * A row's Make this your default: what its button does, `after`, the value the
 * core says it writes, and `stays`, why the row keeps its value though your
 * defaults take it.
 */
export type RowDefault = {
  readonly run: () => void;
  readonly after?: unknown;
  readonly stays?: string | undefined;
};

const staysOf = (a: Action, key: string) => (a.changes ?? []).find((c) => c.choice === key)?.stays;
const afterOf = (a: Action, key: string) => (a.changes ?? []).find((c) => c.choice === key)?.after;

/**
 * For each choice, what its Make this your default button does, or nothing
 * where the actions offer none for it.
 */
export function useMakeDefault(actions: ReadonlyArray<Action> | undefined) {
  const act = useAct();
  const s = useStore();
  const all = (actions ?? []).filter(isMake);
  return (key: string): RowDefault | undefined => {
    const own = all.find((a) => choiceOf(a) === key);
    if (own)
      return {
        run: () => void act(own),
        after: afterOf(own, key),
        stays: staysOf(own, key),
      };
    const whole = all.find(
      (a) => choiceOf(a) === undefined && slotOf(a, "omit") && makeRows(a).includes(key),
    );
    if (!whole) return undefined;
    const omit = makeRows(whole).filter((c) => c !== key);
    return {
      run: () =>
        void s.send(whole, saveFills(whole, { omit })).then(
          (r) =>
            s.toast({
              key: "choices.madeDefault",
              actions: (r?.results ?? []).flatMap((q) => q.actions ?? []),
            }),
          () => s.toast({ key: "save.failed" }),
        ),
      after: afterOf(whole, key),
      stays: staysOf(whole, key),
    };
  };
}
