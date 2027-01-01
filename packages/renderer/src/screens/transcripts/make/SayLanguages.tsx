// Which language is spoken in several videos at once, whose sites don't say:
// each its own, from Arroxy's guess, or one for all of them.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type LibraryItem, useRead, useStoreNow } from "@/store";
import { unsaved, unsavedToast } from "@/view/refused";
import { slotOf } from "@/view/slots";
import { LanguagePick, useSpoken, useSpokenHint } from "./LanguagePick";
import { idOf } from "./words";

/** How many it asks about by name; those past them are asked about once these are answered. */
const ASKED = 200;

export function SayLanguages({
  of,
  count,
  onClose,
}: {
  /** The things that wait. */
  of: object;
  count: number;
  onClose: () => void;
}) {
  const x = useText();
  const store = useStoreNow();
  const known = useSpoken();
  const hint = useSpokenHint();
  // Read again as one is answered or stopped elsewhere, so none gets a second answer.
  const read = useRead<LibraryItem>(of, count, ASKED);
  const [each, setEach] = useState(true);
  const [all, setAll] = useState<string>();
  const [own, setOwn] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  // A file once: one answer does for its transcript and all its translations.
  const waiting = (read.records ?? []).flatMap((item) => [
    ...new Map(
      (item.makingText ?? []).flatMap(({ of: ref, work }) => {
        const id = idOf(ref) ?? "";
        return work.state === "language_needed" ? [[id, { item, ref, id, work }] as const] : [];
      }),
    ).values(),
  ]);
  const one = count === 1;
  const usable = (l: string | undefined) =>
    l !== undefined && known?.get(l)?.mark !== "none" ? l : undefined;
  const picked = waiting.map((w) => ({
    ...w,
    // A guess the model can't be used for is no answer.
    language: own[w.id] ?? usable(w.work.guess),
  }));
  const guesses = [...new Set(waiting.flatMap((w) => w.work.guess ?? []))];
  const answers = each || one ? picked.filter((p) => p.language !== undefined).length : count;
  const ofAll = read.actions?.find((a) => a.code === "say_language");
  const slot = ofAll && slotOf(ofAll, "language");
  const send = async () => {
    setBusy(true);
    const no = await unsaved(
      each || one
        ? store().edit(
            picked.flatMap(({ ref, language }) =>
              language === undefined ? [] : [{ ref, patch: { makeText: { language } } }],
            ) as never,
          )
        : store().send(ofAll!, [{ at: slot!.at, value: all }]),
    );
    setBusy(false);
    if (no) store().toast(unsavedToast(no));
    else onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{x.t("making.language.ask")}</DialogTitle>
          <DialogDescription>{x.t("making.language.why", { count })}</DialogDescription>
        </DialogHeader>
        {one || slot === undefined ? null : (
          <RadioGroup
            aria-label={x.t("making.language.ask")}
            value={each ? "each" : "all"}
            onValueChange={(v) => setEach(v === "each")}
            className="flex flex-wrap gap-x-6 gap-y-2"
          >
            {(["each", "all"] as const).map((v) => (
              <Label key={v} className="font-normal">
                <RadioGroupItem value={v} />
                {x.t(`making.language.for.${v}`)}
              </Label>
            ))}
          </RadioGroup>
        )}
        {read.records === undefined ? (
          <Spinner aria-label={x.t("text.reading")} />
        ) : each || one ? (
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-xl border text-sm">
            {picked.map(({ item, id, work, language }) => {
              const more = hint(known?.get(language ?? work.guess ?? ""));
              return (
                <li
                  key={id}
                  className="flex items-center gap-3 px-3 py-2 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto]"
                >
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate font-medium" title={item.message}>
                      {item.message}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {x.joined([
                        own[id] !== undefined
                          ? x.t("making.language.yours")
                          : work.guess === undefined
                            ? x.t("making.language.cantTell")
                            : x.t("making.language.guessed"),
                        more,
                      ])}
                    </span>
                  </span>
                  <LanguagePick
                    value={language}
                    first={guesses}
                    label={item.message}
                    onPick={(l) => setOwn({ ...own, [id]: l })}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              {x.t("making.language.allSpeak", { count })}
              <span className="block text-xs text-muted-foreground">
                {hint(known?.get(all ?? ""))}
              </span>
            </span>
            <LanguagePick value={all} first={guesses} onPick={setAll} />
          </div>
        )}
        {(each || one) && answers < count ? (
          <p className="text-xs text-muted-foreground">
            {x.t("making.language.left", { count: count - answers })}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {x.t("common.cancel")}
          </Button>
          <Button
            disabled={busy || (each || one ? answers === 0 : all === undefined)}
            onClick={() => void send()}
          >
            {x.t("making.ask.yes", { count: answers })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
