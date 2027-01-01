// What can't come back from a trash or a removal, though the files can: the
// transcripts Arroxy made of them, and the summaries and chats about them.  The core counts
// them in a dry run (`RefReport.forgets`), and a question says so before the yes.
import { useCallback } from "react";
import { type Forgets, forgetsAny, forgetsIn, nothingForgotten } from "@arroxy/client/forgets";
import { useText } from "@/i18n";
import { type Action, useOff, useStoreNow } from "@/store";
import { unsavedBy, unsavedToast } from "./refused";

export { type Forgets, forgetsAny, nothingForgotten };

/**
 * Asks the core what `a`, a removal, would forget, changing nothing; nothing
 * where Arroxy makes no texts.  Undefined where the core couldn't say, which a
 * toast tells: `a` is not done then, since it may take what can't come back.
 */
export function useAsksForgets(): (a: Action) => Promise<Forgets | undefined> {
  const now = useStoreNow();
  const on = useOff()?.has("speech") === false;
  return useCallback(
    async (a) =>
      !on
        ? nothingForgotten
        : now()
            .send(a, [], { dryRun: true })
            .then(
              (report) => forgetsIn(report),
              (e: unknown) => void now().toast(unsavedToast(unsavedBy(e))),
            ),
    [now, on],
  );
}

/** The line of a question that says so; nothing for nothing. */
export function ForgetsLine({ of }: { of: Forgets }) {
  const x = useText();
  return forgetsAny(of) ? (
    <span className="mt-1 block">
      {x.t("confirm.forgets.line", {
        what: x
          .lists()
          .format(
            (["texts", "summaries", "chats"] as const).flatMap((k) =>
              of[k] > 0 ? [x.t(`confirm.forgets.${k}`, { count: of[k] })] : [],
            ),
          ),
      })}
    </span>
  ) : null;
}
