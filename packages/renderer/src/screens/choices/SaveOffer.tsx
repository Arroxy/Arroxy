// "1 change, only for this download": what a download or a draft sets that its
// profile doesn't, with the core's offers to keep it, Update ‹profile›, Save as
// new profile and Make it your default, and the way back to the profile. Each offer arrives with its
// own list of changes: a row per choice, the profile's value and
// whose it is, this download's, and whether the row is left out. The review
// draws that list and nothing else; unticking a row fills the offer's
// `omit` slot, and Save as new's name its `name` slot. As a menu, it is
// one Save ▾ holding the offers, and, unless the menu has a way back of its
// own beside it, Back to ‹profile› last.
import { isPlace } from "@arroxy/contract/base";
import { useId, useRef, useState } from "react";
import { ArrowRight, BookmarkPlus, ChevronDown, CopyPlus, RotateCcw, Save } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { Input } from "@/components/ui/input";
import { PathText } from "@/components/coded";
import { type Action, useStore } from "@/store";
import { useText } from "@/i18n";
import { useValueText } from "@/screens/choices/words";
import { profileNameOf } from "@/view/profile";
import type { Key } from "@/view/choices";
import { useAct, useActionText, useSuggestionText } from "@/view/action";
import { savedToast } from "@/view/makeDefault";
import { changedChoices, leftOutOf, saveFills, slotOf } from "@/view/slots";
import { Label } from "@/components/ui/label";
import { whereOf, whereRow, whereSwitches } from "@/view/subtitlesWhere";
import { choiceName, choiceNames } from "@/view/value";

const isUpdate = (a: Action) => a.code === "update_profile";
const isSave = (a: Action) => a.code === "save_as_profile";
const isMake = (a: Action) => a.code === "make_default";
const isBack = (a: Action) => a.code === "back_to_profile";

export function SaveOffer({
  actions,
  onBack,
  downloads,
  menu,
}: {
  /**
   * One Save ▾ in place of the banner: its offers, then Back last (`back`);
   * `offers` alone where a way back stands beside it.
   */
  menu?: "back" | "offers" | undefined;
  /** The save offers the core put on the plan, the task or the question; they name the download's profile. */
  actions: ReadonlyArray<Action>;
  /** Back to ‹profile› over what this window holds unsent (a draft, a question's picks); else the core's action. */
  onBack?: (() => void) | undefined;
  /** Which downloads the changes reach, where it isn't one: how many, or a list's entries not counted yet. */
  downloads?: number | "list" | undefined;
}) {
  const x = useText();
  const s = useStore();
  // The offer under review, kept while its dialog closes; each opening is a new review.
  const [review, setReview] = useState<{ readonly a: Action; readonly n: number }>();
  const [open, setOpen] = useState(false);
  // The offer's button it opened from, where focus returns as it closes: a
  // dialog with no trigger of its own has nowhere else to return it.
  const opener = useRef<HTMLButtonElement>(null);
  // The download's profile, worded as the window names it.
  const key = actions
    .map((a) => (a.params as { profile?: string } | undefined)?.profile)
    .find(Boolean);
  const profile = key === undefined ? undefined : profileNameOf(x.t, s.profiles, key);
  // Every offer names the download's profile.
  const of = (named: string) => x.t(named, { profile: profile ?? "" });
  // The banner offers every change at once, each row its own: Update, Save as new, then Make default.
  const offers = actions
    .filter((a) => isUpdate(a) || isSave(a) || isMake(a))
    .sort((a, b) => Number(isMake(a)) - Number(isMake(b)));
  const back = actions.find(isBack);
  const act = useAct();
  const label = useActionText();
  if (!offers.length) return null;
  const offerText = (a: Action) =>
    isUpdate(a)
      ? x.t("save.update", { profile })
      : isMake(a)
        ? x.t((a.changes?.length ?? 0) > 1 ? "choices.makeDefaults" : "save.makeIt")
        : x.t("save.asNew");
  const offerIcon = (a: Action) =>
    isUpdate(a) ? (
      <Save aria-hidden />
    ) : isMake(a) ? (
      <BookmarkPlus aria-hidden />
    ) : (
      <CopyPlus aria-hidden />
    );
  const opening = (a: Action) => {
    setReview({ a, n: (review?.n ?? 0) + 1 });
    setOpen(true);
  };
  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg" finalFocus={opener}>
        {review ? (
          <SaveReview
            key={review.n}
            a={review.a}
            updateTitle={isUpdate(review.a) ? x.t("save.updateTitle", { profile }) : ""}
            asNewScope={of("save.asNewScope")}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
  if (menu)
    return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button ref={opener} size="sm" variant="outline" className="shrink-0" />}
          >
            <Save aria-hidden />
            {x.t("save.menu")}
            <ChevronDown aria-hidden className="opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-56">
            {offers.map((a) => (
              <DropdownMenuItem key={a.code} onClick={() => opening(a)}>
                {offerIcon(a)}
                {offerText(a)}
              </DropdownMenuItem>
            ))}
            {menu === "back" && (back || onBack) ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => (onBack ? onBack() : back && void act(back))}>
                  <RotateCcw aria-hidden />
                  {onBack || !back ? of("save.back") : label(back)}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {dialog}
      </>
    );
  const names = choiceNames(x, changedChoices(actions));
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
    >
      <span className="min-w-0 flex-1 basis-56">
        <span className="font-medium">
          {x.t("save.changes", {
            count: names.length,
            of: downloads === "list" ? "list" : "downloads",
            downloads: typeof downloads === "number" ? downloads : 1,
          })}
        </span>
        {names.length ? (
          <span className="text-muted-foreground"> {x.lists({ type: "unit" }).format(names)}</span>
        ) : null}
      </span>
      {back || onBack ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => (onBack ? onBack() : back && void act(back))}
          title={of("save.backHint")}
        >
          <RotateCcw aria-hidden />
          {onBack || !back ? of("save.back") : label(back)}
        </Button>
      ) : null}
      {offers.map((a) => (
        <Button
          key={a.code}
          size="sm"
          variant="outline"
          onClick={(e) => {
            opener.current = e.currentTarget;
            opening(a);
          }}
        >
          {offerIcon(a)}
          {offerText(a)}
        </Button>
      ))}
      {dialog}
    </div>
  );
}

type Change = NonNullable<Action["changes"]>[number];
/**
 * A review's lines: a change each, but where subtitles go, whose choices are
 * one line that ticks those that change, `off` where they went or go nowhere.
 * Of two that change, a third the changes leave out is off: text alone changes
 * wherever subtitles stop or start going there, which has the others off.
 */
const linesOf = (
  rows: ReadonlyArray<Change>,
): ReadonlyArray<Change & { readonly writes: ReadonlyArray<string> }> => {
  const all = whereSwitches.map((k) => rows.find((c) => c.choice === k));
  const changed = all.filter((c) => c !== undefined);
  return rows.flatMap((c) => {
    if (changed.length < 2 || !changed.includes(c)) return [{ ...c, writes: [c.choice] }];
    if (c !== changed[0]) return [];
    const place = (of: (q: Change) => unknown) => {
      const [files, inside, text] = all.map((q) => q !== undefined && of(q) === true);
      return whereOf(files!, inside!, text!) ?? "off";
    };
    const known = changed.find((q) => q.before?.value !== undefined)?.before;
    return [
      {
        ...c,
        choice: whereRow,
        before: known && { ...known, value: place((q) => q.before?.value) },
        after: place((q) => q.after),
        stays: changed.find((q) => q.stays !== undefined)?.stays,
        writes: changed.map((q) => q.choice),
      } as Change & { readonly writes: ReadonlyArray<string> },
    ];
  });
};

/** The review an offer opens: every change as before → after, each one tickable. */
function SaveReview({
  a,
  updateTitle,
  asNewScope,
  onClose,
}: {
  a: Action;
  /** Update's title, naming its profile (Update always names one). */
  updateTitle: string;
  /** Save as new's scope, naming the download's profile. */
  asNewScope: string;
  onClose: () => void;
}) {
  const x = useText();
  const s = useStore();
  const show = useValueText();
  const word = useSuggestionText();
  const rows = a.changes ?? [];
  const [omit, setOmit] = useState(() => leftOutOf(a));
  // Only the slots the core opened: rows can be left out, and the copy named, where it asks.
  const omitAt = slotOf(a, "omit");
  const nameAt = slotOf(a, "name");
  const [name, setName] = useState(() => (nameAt?.suggested ? word(nameAt.suggested) : ""));
  const update = isUpdate(a);
  const make = isMake(a);
  const ofProfile = (a.params as { profile?: string } | undefined)?.profile;
  const saved = s.profiles.find((p) => p.ref.key === ofProfile);
  const builtIn = saved?.builtIn !== undefined;
  const sourceText = (src: string) => x.t(`save.source.${src}`, { defaultValue: "" });
  const ids = useId();
  // A folder's path as a path, on one line with its last name in view, as a
  // download's Choices show it; a copy of it is the Choices' to offer.  A
  // place reads in its words.
  const shown = (key: Key, v: unknown) =>
    key === "folder" && typeof v === "string" && !isPlace(v) ? (
      <PathText path={v} copy={false} />
    ) : (
      show(key, v)
    );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {update ? updateTitle : make ? x.t("save.makeTitle") : x.t("save.asNewTitle")}
        </DialogTitle>
        <DialogDescription>
          {update ? x.t("save.updateScope") : make ? x.t("save.makeScope") : asNewScope}
        </DialogDescription>
      </DialogHeader>
      {nameAt ? (
        <Label row className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{x.t("save.name")}</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Label>
      ) : null}
      {rows.length ? (
        <ul className="min-w-0 divide-y rounded-lg border">
          {linesOf(rows).map((c) => {
            const key = c.choice as Key;
            const on = !omit.has(c.choice);
            return (
              <li key={c.choice} className="px-3 py-2.5 text-sm">
                {/* The box and the choice's name toggle it; the change under them is
                    its description, its paths' own controls outside the label. */}
                <Label row className="flex cursor-pointer items-start gap-3">
                  <Checkbox
                    className="mt-0.5"
                    aria-labelledby={`${ids}-${key}`}
                    aria-describedby={`${ids}-${key}-change`}
                    disabled={!omitAt}
                    checked={on}
                    onCheckedChange={() => {
                      const n = new Set(omit);
                      for (const k of c.writes)
                        if (on) n.add(k);
                        else n.delete(k);
                      setOmit(n);
                    }}
                  />
                  <span id={`${ids}-${key}`} className="font-medium">
                    {c.writes.length > 1 ? choiceNames(x, c.writes)[0] : choiceName(x, c.choice)}
                  </span>
                </Label>
                <span
                  id={`${ids}-${key}-change`}
                  className="ms-7 flex flex-wrap items-center gap-x-2 text-muted-foreground"
                >
                  <bdi className="max-w-full min-w-0 line-through decoration-muted-foreground/60 [overflow-wrap:anywhere]">
                    {c.before?.value !== undefined
                      ? shown(key, c.before.value)
                      : x.t("choices.automatic")}
                  </bdi>
                  {c.before?.value !== undefined && c.before.source !== "automatic" ? (
                    <span className="text-xs">{sourceText(c.before.source)}</span>
                  ) : null}
                  <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
                  <bdi className="max-w-full min-w-0 text-foreground [overflow-wrap:anywhere]">
                    {shown(key, c.after)}
                  </bdi>
                </span>
                {c.stays ? (
                  <span className="ms-7 mt-0.5 block text-xs text-muted-foreground">
                    {x.t(`choices.stays.${c.stays}`, { defaultValue: "" })}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {update && builtIn ? (
        <p className="text-xs text-muted-foreground">{x.t("save.builtInNote")}</p>
      ) : null}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {x.t("common.cancel")}
        </Button>
        <Button
          disabled={nameAt !== undefined && !name}
          onClick={() => {
            // A refused save keeps every change here; the core says why.
            // The report's own actions follow, such as Use for new downloads.
            s.send(a, saveFills(a, { omit, name })).then(
              (r) =>
                s.toast(
                  savedToast(r, { key: make ? "choices.madeDefault" : "toast.profileSaved" }),
                ),
              () => s.toast({ key: "save.failed" }),
            );
            onClose();
          }}
        >
          {update ? x.t("save.updateDo") : make ? x.t("save.makeDo") : x.t("save.asNewDo")}
        </Button>
      </DialogFooter>
    </>
  );
}
