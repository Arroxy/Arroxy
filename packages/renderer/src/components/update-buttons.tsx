// The offered update's buttons, the same wherever it shows: the bar on every
// screen, Settings, Updates and tools, and a start that is stuck.  Windows'
// portable version never updates itself, so there the switch to the
// installed version asks first, saying what changes and what stays, before
// anything downloads.
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { WithOffered } from "@/components/offered-notes";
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
import { type Action, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import type { Update } from "@/view/update";

const gains = ["updates", "menu", "agents", "command"] as const;

/**
 * `all`: the ways that are left too, once one is taken, as Settings shows them.
 * `card`: each with a card of what the update brings (offered-notes.tsx).
 */
export function UpdateButtons({
  u,
  all = false,
  card = false,
}: {
  u: Update;
  all?: boolean;
  card?: boolean;
}) {
  const x = useText();
  const s = useStore();
  const act = useAct();
  const label = useActionText();
  // Whether an action is under way, such as a Restart to update whose download runs first.
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const press = (a: Action) => {
    setAsking(false);
    setBusy(true);
    void act(a).finally(() => setBusy(false));
  };
  const asks = (a: Action) => a.code === "switch_to_installed";
  const shown = all ? [...u.next, ...u.others] : u.next;
  const toInstalled = shown.find(asks);
  // Taken in another client meanwhile, the question is over, and doesn't open
  // again by itself once the switch is offered anew.
  const gone = toInstalled === undefined;
  useEffect(() => {
    if (gone) setAsking(false);
  }, [gone]);
  const newFile = shown.find((a) => a.code === "download_new_file");
  // Downloads that a restart stops and the installed version goes on with.
  const unfinished = s.queue.ifStopped.some((i) => i.code === "running");
  return (
    <>
      {shown.map((a, i) => {
        const button = (
          <Button
            key={a.code}
            size="sm"
            variant={i > 0 || u.state === "downloading" ? "outline" : "default"}
            disabled={busy}
            onClick={() => (asks(a) ? setAsking(true) : press(a))}
          >
            {asks(a) ? x.t("common.asksFirst", { label: label(a) }) : label(a)}
          </Button>
        );
        return card ? (
          <WithOffered key={a.code} off={!u.toTake} align="end" render={() => button} />
        ) : (
          button
        );
      })}
      <Dialog open={asking && !gone} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="pe-8">
              {x.t(s.shell ? "update.install.title" : "update.install.titleThere")}
            </DialogTitle>
            <DialogDescription>{x.t("update.install.body")}</DialogDescription>
          </DialogHeader>
          <div>
            {x.t("update.install.list")}
            <ul className="mt-1.5 flex flex-col gap-1">
              {gains.map((g) => (
                <li key={g} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                  {x.t(`update.install.${g}`)}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-muted-foreground">
            {x.t("update.install.stays")}
            {unfinished ? <> {x.t("update.install.unfinished")}</> : null}
          </p>
          <DialogFooter>
            {newFile ? (
              <Button variant="outline" onClick={() => press(newFile)}>
                {label(newFile)}
              </Button>
            ) : null}
            <Button onClick={() => toInstalled && press(toInstalled)}>
              {x.t("update.install.yes")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
