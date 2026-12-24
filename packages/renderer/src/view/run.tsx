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
import type { Action, Fill, WriteReport } from "@/store";
import { useAct, useActionText } from "./action";

/**
 * Runs an action, asking first when the core marked it `confirm`; settles
 * with the call's report when it went straight to the core. `what`: the set
 * the action reaches, in words, which its confirming dialog says first.
 */
export type Run = (
  a: Action,
  fills?: ReadonlyArray<Fill>,
  what?: string,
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
  runAsking: (a: Action, what?: string) => void;
  dialog: ReactNode;
} {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const [confirming, setConfirming] = useState<{
    readonly a: Action;
    readonly fills: ReadonlyArray<Fill> | undefined;
    readonly what: string | undefined;
    readonly byKey?: true;
  }>();
  const goAhead = useRef<HTMLButtonElement>(null);
  const asking = confirming?.a;
  const run: Run = (a, fills, what) => {
    if (!a.confirm) return act(a, fills);
    setConfirming({ a, fills, what });
    return undefined;
  };
  const runAsking = (a: Action, what?: string) =>
    setConfirming({ a, fills: undefined, what, byKey: true });
  const dialog = (
    <Dialog open={asking !== undefined} onOpenChange={(o) => !o && setConfirming(undefined)}>
      <DialogContent {...(confirming?.byKey ? { initialFocus: goAhead } : {})}>
        <DialogHeader>
          <DialogTitle>
            {asking
              ? x.t(`confirm.${asking.code}.title`, {
                  count: asking.reach?.count ?? 1,
                  defaultValue: label(asking),
                })
              : null}
          </DialogTitle>
          <DialogDescription>
            {confirming?.what ? <span className="block">{confirming.what}</span> : null}
            {asking ? x.t(`confirm.${asking.code}.body`, { defaultValue: "" }) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirming(undefined)}>
            {x.t("confirm.keep")}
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
