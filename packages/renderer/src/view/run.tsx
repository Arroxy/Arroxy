// Running an action the way a screen's buttons do: one marked `confirm`
// asks first, in a dialog the screen renders.
import { type ReactNode, useRef, useState } from "react";
import { DontAskAgain } from "@/components/dont-ask";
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
import { CodedText } from "@/components/coded";
import { type Action, type Fill, type Task, useStoreNow, type WriteReport } from "@/store";
import { useAct, useActionText } from "./action";
import { asks, mayStop, type Question, setAsks, useAsks } from "./asking";
import { type Unsaved, unsavedBy, unsavedIn, unsavedToast } from "./refused";
import { reportNotices } from "./report";
import { takesAway } from "./remake";

/** What a confirming dialog says of the downloads its action reaches. */
export type Reached = {
  /** The set in words, said first. */
  readonly what?: string | undefined;
  /**
   * The downloads themselves, where a failed one may be among them: a Remove
   * deletes its unfinished file, which the dialog then says. Without them all, a
   * Remove always asks (asking.ts, `mayStop`).
   */
  readonly tasks?: ReadonlyArray<Task>;
  /** The action as the core offers it by then, for one sent only once the person has picked a folder. */
  readonly latest?: () => Action | undefined;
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

/** Whether the person turned off every question that stands before `a`. */
const isOff = (a: Action, reached: Reached | undefined, byKey: boolean) => {
  const stops = mayStop(a, reached?.tasks ?? [], byKey);
  return stops.length > 0 && !stops.some(asks);
};

/**
 * An action as this window offers it: without its `confirm` where the person
 * turned its question off (asking.ts), so its label promises no question and
 * it runs at once, as one the core never marked.
 */
export function useAsked(): (a: Action, reached: Reached) => Action {
  useAsks();
  return (a, reached) => (a.confirm && isOff(a, reached, false) ? sure(a) : a);
}

/**
 * A screen's way to run actions: `run`, and the `dialog` to render, which
 * asks before an action marked `confirm` (`useAsked` takes the mark off where
 * the person turned the question off) and calls `after` with it once the user
 * goes ahead. One marked so that deletes nothing asks with the notices its
 * dry run reports, and says in a toast why it can't go ahead. `runAsking` asks before any action, for a key, which one stray
 * press runs: Enter then goes ahead; with its question turned off it goes ahead
 * at once, `after` included. Either runs the action as it was when the dialog
 * opened, so it reaches only what the dialog named.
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
    readonly byKey: boolean;
    readonly stops: ReadonlyArray<Question>;
    /** What it costs, as its dry run told, where it deletes nothing. */
    readonly told?: ReturnType<typeof reportNotices>;
  }>();
  const now = useStoreNow();
  const [never, setNever] = useState(false);
  const goAhead = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const asking = confirming?.a;
  const ask = (
    a: Action,
    fills: ReadonlyArray<Fill> | undefined,
    reached: Reached | undefined,
    byKey: boolean,
  ) => {
    setNever(false);
    setConfirming({ a, fills, reached, byKey, stops: mayStop(a, reached?.tasks ?? [], byKey) });
  };
  const tell = async (a: Action, fills: ReadonlyArray<Fill> | undefined) => {
    const no = (why: Unsaved) => now().toast(unsavedToast(why));
    try {
      const report = await now().send(a, fills ?? [], { dryRun: true });
      const why = unsavedIn(report);
      if (why) return no(why);
      setConfirming({
        a,
        fills,
        reached: undefined,
        byKey: false,
        stops: [],
        told: reportNotices(report),
      });
    } catch (e) {
      no(unsavedBy(e));
    }
  };
  const run: Run = (a, fills, reached) => {
    if (!a.confirm) return act(a, fills, undefined, undefined, reached?.latest);
    if (a.deletes) ask(a, fills, reached, false);
    else void tell(a, fills);
    return undefined;
  };
  const runAsking = (a: Action, reached?: Reached) => {
    if (!isOff(a, reached, true)) return ask(a, undefined, reached, true);
    void act(a);
    after(a);
  };
  const count = asking?.reach?.count ?? 1;
  const told = confirming?.told;
  // The person's own file the action would run, named by its tool and where it is.
  const { tool, path } = (told && asking?.params ? asking.params : {}) as {
    readonly tool?: unknown;
    readonly path?: unknown;
  };
  const ownTool =
    typeof tool === "string" ? x.t("settings.toolUse", { tool: x.name.tool(tool) }) : undefined;
  const dropsFiles =
    asking?.code === "remove" &&
    confirming?.reached?.tasks?.some((t) => t.state._tag === "failed") === true;
  const failed = confirming?.reached?.tasks?.filter((t) => t.state._tag === "failed").length ?? 0;
  const dialog = (
    <Dialog open={asking !== undefined} onOpenChange={(o) => !o && setConfirming(undefined)}>
      <DialogContent initialFocus={confirming?.byKey ? goAhead : keep}>
        <DialogHeader>
          <DialogTitle>
            {asking
              ? (ownTool ??
                x.t(`confirm.${asking.code}.title`, {
                  count,
                  defaultValue: label(sure(asking)),
                }))
              : null}
          </DialogTitle>
          <DialogDescription>
            {confirming?.reached?.what ? (
              <span className="block">{confirming.reached.what}</span>
            ) : null}
            {dropsFiles && count > 1 ? (
              <span className="block">{x.t("confirm.remove.failed", { count: failed })}</span>
            ) : null}
            {typeof path === "string" ? (
              <span className="mb-2 block text-xs wrap-anywhere" dir="auto" title={path}>
                {x.name.homeShort(path)}
              </span>
            ) : null}
            {told?.map((n) => (
              <span key={n.id} className="block">
                <CodedText kind="notice" c={n} />
              </span>
            ))}
            {asking === undefined || told !== undefined
              ? null
              : dropsFiles
                ? x.t("confirm.remove.bodyFailed", { count })
                : x.t(`confirm.${asking.code}.body`, { count, defaultValue: "" })}
          </DialogDescription>
        </DialogHeader>
        {confirming && confirming.stops.length > 0 ? (
          <DontAskAgain checked={never} onChange={setNever} />
        ) : null}
        <DialogFooter>
          <Button ref={keep} variant="outline" onClick={() => setConfirming(undefined)}>
            {told ? x.t("common.cancel") : x.t("confirm.keep", { count })}
          </Button>
          <Button
            ref={goAhead}
            variant={asking && !takesAway(asking) ? "default" : "destructive"}
            onClick={() => {
              setConfirming(undefined);
              if (!confirming) return;
              if (never) for (const q of confirming.stops) setAsks(q, false);
              void act(confirming.a, confirming.fills);
              after(confirming.a);
            }}
          >
            {asking ? (ownTool ?? label(sure(asking))) : null}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { run, runAsking, dialog };
}
