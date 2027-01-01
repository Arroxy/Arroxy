// Taking a file the person opened off Transcripts: the file stays where it is,
// so it asks only where texts Arroxy made of it would go.
import { useCallback, useRef, useState } from "react";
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
import type { Action } from "@/store";
import { useAct } from "@/view/action";
import { type Forgets, ForgetsLine, forgetsAny, useAsksForgets } from "@/view/forgets";

/** `after`: called once one is off. */
export function useTakeOff(after: () => void) {
  const x = useText();
  const act = useAct();
  const asks = useAsksForgets();
  const [asking, setAsking] = useState<{ readonly a: Action; readonly forgets: Forgets }>();
  // What it asked last, which the dialog keeps saying while it closes.
  const last = useRef(asking);
  if (asking !== undefined) last.current = asking;
  const said = asking ?? last.current;
  const off = async (a: Action) => {
    await act(a);
    after();
  };
  const latest = useRef(off);
  latest.current = off;
  const takeOff = useCallback(
    async (a: Action) => {
      const forgets = await asks(a);
      if (forgets === undefined) return;
      if (forgetsAny(forgets)) setAsking({ a, forgets });
      else await latest.current(a);
    },
    [asks],
  );
  const dialog =
    said === undefined ? null : (
      <Dialog open={asking !== undefined} onOpenChange={(o) => !o && setAsking(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{x.t("transcripts.takeOff.title")}</DialogTitle>
            <DialogDescription>
              {x.t("transcripts.takeOff.body")}
              <ForgetsLine of={said.forgets} />
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(undefined)}>
              {x.t("confirm.keep", { count: 1 })}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setAsking(undefined);
                void off(said.a);
              }}
            >
              {x.t("transcripts.takeOff.yes")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  return { takeOff, dialog };
}
