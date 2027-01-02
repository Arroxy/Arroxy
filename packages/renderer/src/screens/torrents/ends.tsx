// The question before a change that would end the sharing of torrents at once,
// such as a shorter rule for all of them: the core counts them in a dry run.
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
import { type EditItem, useStoreNow } from "@/store";

export type Change = { readonly ref: unknown; readonly patch: { readonly [k: string]: unknown } };

/**
 * `inTurn`: does `write` where the person goes on with `changes`, once what was asked for before
 * it is done, and answers false where they don't.  They are asked only where that ends the
 * sharing of some.
 */
export function useEndsAsk(): {
  readonly inTurn: <A>(
    changes: ReadonlyArray<Change>,
    write: () => Promise<A>,
  ) => Promise<A | false>;
  readonly dialog: ReactNode;
} {
  const x = useText();
  const now = useStoreNow();
  const [asking, setAsking] = useState<{
    readonly count: number;
    readonly answer: (yes: boolean) => void;
  }>();
  const stay = useRef<HTMLButtonElement>(null);
  const may = async (changes: ReadonlyArray<Change>) => {
    // What can't be tried is written as it is, and says itself why it couldn't be.
    const tried = await now()
      .edit(changes as unknown as ReadonlyArray<EditItem>, { dryRun: true })
      .catch(() => undefined);
    const count = (tried?.results ?? [])
      .flatMap((r) => r.notices)
      .filter((n) => n.code === "sharing_ends")
      .reduce((sum, n) => sum + Number((n.params as { readonly count?: number }).count ?? 0), 0);
    return count === 0 || new Promise<boolean>((answer) => setAsking({ count, answer }));
  };
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <A,>(changes: ReadonlyArray<Change>, write: () => Promise<A>) => {
    const mine = last.current.then(async () => ((await may(changes)) ? write() : (false as const)));
    last.current = mine.catch(() => {});
    return mine;
  };
  const answer = (yes: boolean) => {
    asking?.answer(yes);
    setAsking(undefined);
  };
  const count = asking?.count ?? 0;
  return {
    inTurn,
    dialog: asking ? (
      <Dialog open onOpenChange={(open) => !open && answer(false)}>
        <DialogContent initialFocus={stay}>
          <DialogHeader>
            <DialogTitle>{x.t("torrents.ends.title", { count })}</DialogTitle>
            <DialogDescription>{x.t("torrents.ends.body", { count })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button ref={stay} variant="outline" onClick={() => answer(false)}>
              {x.t("common.cancel")}
            </Button>
            <Button onClick={() => answer(true)}>{x.t("torrents.ends.go")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ) : null,
  };
}
