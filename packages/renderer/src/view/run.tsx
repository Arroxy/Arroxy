// Running an action the way a screen's buttons do: one marked `confirm`
// asks first, in a dialog the screen renders.
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useText } from "@/i18n";
import type { Action, Fill, Task, WriteReport } from "@/store";
import { useAct, useActionText } from "./action";

/** What a confirming dialog says of the downloads its action reaches. */
export type Reached = {
  /** The set in words, said first. */
  readonly what?: string | undefined;
  /**
   * The downloads themselves, where a failed one may be among them: a Remove
   * deletes its unfinished file, which the dialog then says.
   */
  readonly tasks?: ReadonlyArray<Task>;
};

/**
 * Runs an action, asking first when the core marked it `confirm`; settles
 * with the call's report when it went straight to the core.
 */
export type Run = (
  a: Action,
  fills?: ReadonlyArray<Fill>,
  reached?: Reached,
) => Promise<WriteReport | undefined> | undefined;

/** The action as already confirmed, so its label promises no further question. */
const sure = (a: Action): Action => {
  const { confirm, ...done } = a;
  void confirm;
  return done;
};

/**
 * A screen's way to run actions: `run`, and the `dialog` to render, which
 * asks before an action the core marked `confirm` and calls `after` with it
 * once the user goes ahead. `runAsking` always asks first, for a key, which one
 * stray press runs: Enter then goes ahead. Either runs the action as it was
 * when the dialog opened, so it reaches only what the dialog named.
 */
export function useRunner(after: (a: Action) => void): {
  run: Run;
  runAsking: (a: Action, reached?: Reached) => void;
  dialog: ReactNode;
} {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const [confirming, setConfirming] = useState<{
    readonly a: Action;
    readonly fills: ReadonlyArray<Fill> | undefined;
    readonly reached: Reached | undefined;
    readonly byKey?: true;
  }>();
  const goAhead = useRef<HTMLButtonElement>(null);
  const asking = confirming?.a;
  const run: Run = (a, fills, reached) => {
    if (!a.confirm) return act(a, fills);
    setConfirming({ a, fills, reached });
    return undefined;
  };
  const runAsking = (a: Action, reached?: Reached) =>
    setConfirming({ a, fills: undefined, reached, byKey: true });
  const count = asking?.reach?.count ?? 1;
  const dropsFiles =
    asking?.code === "remove" &&
    confirming?.reached?.tasks?.some((t) => t.state._tag === "failed") === true;
  const dialog = (
    <Dialog open={asking !== undefined} onOpenChange={(o) => !o && setConfirming(undefined)}>
      <DialogContent {...(confirming?.byKey ? { initialFocus: goAhead } : {})}>
        <DialogHeader>
          <DialogTitle>
            {asking
              ? x.t(`confirm.${asking.code}.title`, {
                  count,
                  defaultValue: label(asking),
                })
              : null}
          </DialogTitle>
          <DialogDescription>
            {confirming?.reached?.what ? (
              <span className="block">{confirming.reached.what}</span>
            ) : null}
            {asking === undefined
              ? null
              : dropsFiles
                ? x.t("confirm.remove.bodyFailed", { count })
                : x.t(`confirm.${asking.code}.body`, { count, defaultValue: "" })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirming(undefined)}>
            {x.t("confirm.keep", { count })}
          </Button>
          <Button
            ref={goAhead}
            variant="destructive"
            onClick={() => {
              setConfirming(undefined);
              if (!confirming) return;
              void act(confirming.a, confirming.fills);
              after(confirming.a);
            }}
          >
            {asking ? label(sure(asking)) : null}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { run, runAsking, dialog };
}
