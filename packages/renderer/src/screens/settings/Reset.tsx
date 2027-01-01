// Reset Arroxy: its row and its question, one box a part of the core's record
// (the `reset_arroxy` ref), each saying what goes with it and how many.  The
// core counts and resets; the yes names the record shown here.
import {
  inOrder,
  resetButton,
  resetNames,
  resetPartText,
  resetText,
  resetYes,
} from "@arroxy/client/reset";
import { ConnectError } from "@arroxy/client/session";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { useReadable } from "@/lib/readable";
import { cn } from "@/lib/utils";
import { type ResetRead, useStore } from "@/store";
import { questions, setAsks } from "@/view/asking";
import { signInStaysToast, skipsOf, unsavedBy, unsavedToast } from "@/view/refused";

const HOUR = 3_600_000;
// This window keeps its own "Don't ask again" answers, which go with the settings.
const askAgain = () => questions.forEach((q) => setAsks(q, true));

export function Reset() {
  const s = useStore();
  const x = useText();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{
    readonly revision: string;
    readonly parts: ResetRead["parts"];
  }>({ revision: "", parts: [] });
  const { parts } = shown;
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  // How often the core found more than the numbers shown: read again, and said.
  const [grown, setGrown] = useState(0);
  const readable = useReadable(open && grown > 0 ? grown : undefined);
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const picked = parts.filter((p) => p.count > 0 && on.has(p.part)).map((p) => p.part);
  const during = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
    } finally {
      setBusy(false);
    }
  };
  const read = async () => {
    const { revision, parts: all } = await s.resetArroxy();
    setShown({ revision, parts: inOrder(all) });
  };
  const ask = () =>
    during(async () => {
      await read();
      setOn(new Set(["settings"]));
      setGrown(0);
      setOpen(true);
    });
  // Thousands of downloads take some seconds to go, which the question
  // doesn't hold the window for: it closes, and comes back only where more was
  // added meanwhile.
  const reset = () =>
    during(async () => {
      setOpen(false);
      let went = () => {};
      const slow = setTimeout(() => {
        went = s.toast({
          key: "code.reset.going",
          until: new Date(Date.now() + HOUR).toISOString(),
        });
      }, 500);
      const report = await s
        .edit([{ ref: { _tag: "reset_arroxy" }, patch: resetYes(shown, picked) as never }])
        .catch((e: unknown) => {
          // The core ended under it: the next start finishes a reset that had
          // begun, and says so (`reset_finished`).
          if (e instanceof ConnectError && e.code === "closed") return undefined;
          throw e;
        })
        .finally(() => {
          clearTimeout(slow);
          went();
        });
      if (report === undefined) {
        if (picked.includes("settings")) askAgain();
        return void s.toast({ key: "code.reset.cut" });
      }
      const result = report.results[0];
      const done = (result?.changed ?? []).map((c) => String(c[1]));
      if (done.includes("settings")) askAgain();
      if (done.length > 0)
        s.toast({ key: "code.reset.done", values: { what: resetNames(x.t, x.lang, done) } });
      const stays = signInStaysToast(report);
      if (stays) s.toast(stays);
      const skipped = result?.skipped ?? [];
      const failed = skipped.filter((k) => k.code !== "reset_unconfirmed");
      if (failed.length > 0) s.toast(unsavedToast({ lines: skipsOf(failed as never) }));
      const unconfirmed = skipped
        .filter((k) => k.code === "reset_unconfirmed")
        .flatMap((k) => (k.params as { parts: ResetRead["parts"] }).parts.map((p) => p.part));
      const grew = picked.filter((p) => unconfirmed.includes(p));
      if (grew.length === 0) return;
      // The person went on to another screen meanwhile.
      if (!here.current)
        return void s.toast({
          key: "code.reset.stayed",
          values: { what: resetNames(x.t, x.lang, grew) },
        });
      await read();
      setGrown((n) => n + 1);
      setOpen(true);
    });
  return (
    <>
      <Row
        icon={<RotateCcw aria-hidden />}
        label={resetText(x.t, "row")}
        hint={resetText(x.t, "row_hint")}
        also={x.t("settings.also.reset")}
      >
        <Button
          size="sm"
          variant="outline"
          // The question closes back onto it while the reset runs.
          focusableWhenDisabled
          disabled={busy}
          onClick={() => void ask()}
        >
          {resetText(x.t, "row_button")}
        </Button>
      </Row>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85svh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{resetText(x.t, "title")}</DialogTitle>
            <DialogDescription>{resetText(x.t, "about")}</DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-4">
            {parts.map((p) => {
              const { label, hint } = resetPartText(x.t, p);
              const none = p.count === 0;
              return (
                <Label
                  key={p.part}
                  row
                  className={cn("items-start", none ? "opacity-50" : "cursor-pointer")}
                >
                  <Checkbox
                    className="mt-0.5"
                    disabled={none}
                    checked={!none && on.has(p.part)}
                    onCheckedChange={(c) =>
                      setOn(
                        (now) =>
                          new Set(c ? [...now, p.part] : [...now].filter((k) => k !== p.part)),
                      )
                    }
                  />
                  <span className="min-w-0">
                    {label}
                    <span className="block text-xs text-muted-foreground">{hint}</span>
                  </span>
                </Label>
              );
            })}
            {grown > 0 ? (
              // A new one each time, so a screen reader says it again.
              <p key={grown} role="alert" className="text-xs text-destructive">
                {resetText(x.t, "grown")}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {x.t("common.cancel")}
            </Button>
            {/* Its words name what goes, so they may take a second line. */}
            <Button
              variant="destructive"
              className="h-auto min-h-8 shrink py-1 whitespace-normal"
              disabled={busy || !readable || picked.length === 0}
              onClick={() => void reset()}
            >
              {resetButton(x.t, x.lang, picked)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
