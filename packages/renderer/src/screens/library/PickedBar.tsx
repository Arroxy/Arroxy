// What several picked entries offer, in the chips' place: ✕ with the count,
// their transcripts and the translation of those, what their videos are made
// into, taking them out or putting them back, and last, apart, their trash.
import { AudioLines, Circle, CircleCheck, Languages, LibraryBig, Undo2, X } from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { useMarkPlayed } from "@/screens/playing/PlayOn";
import { useReadingOn } from "@/screens/transcripts/make/words";
import { type Action, type ActedOn, type LibraryItem, useOfQueue, useRead } from "@/store";
import { Later, pill } from "@/screens/coming/ComingHere";
import { goesOn, speechOn, useSpeechOn } from "@/screens/transcripts/make/words";
import { useTranslates } from "@/screens/transcripts/translate/Translate";
import { useActionText } from "@/view/action";
import { hasVideo, isList, speaks } from "@/view/libraryEntries";
import { actionOf } from "./parts";
import type { ItemActs } from "./useItemActs";

/**
 * Which of the picked entries a press makes transcripts of, and which it translates, with `count`, how many
 * texts that is: undefined while what lists hold is still counted, and where things and lists are picked
 * together, as one may be in the other.  A list is among them only where it holds some.
 */
const useTextsOf = (items: ReadonlyArray<ActedOn>) => {
  const speech = useSpeechOn();
  const translates = useTranslates();
  const lists = speech ? items.filter(isList) : [];
  const things = speech ? items.filter((i) => !isList(i)) : [];
  // What moves as texts come, or as more are asked for.
  const { asked, done } = useOfQueue((q) => q.makingText?.together) ?? {};
  const held = useRead<LibraryItem>(
    lists.length === 0
      ? undefined
      : {
          _tag: "item",
          where: { list: lists.map(({ ref: { site, id } }) => ({ site, id })) },
        },
    `${asked} ${done}`,
    1,
  );
  const of = (code: string, its: ReadonlyArray<ActedOn>) => {
    const inLists = held.actions?.find((a) => a.code === code)?.reach?.count;
    const some = lists.length > 0 && (held.records === undefined || inLists !== undefined);
    return {
      of: some ? [...its, ...lists] : its,
      count: !some ? its.length : its.length === 0 ? inLists : undefined,
    };
  };
  const goes = (i: ActedOn) => {
    const its = speechOn(i);
    return its !== undefined && goesOn(its.work);
  };
  return {
    make: of(
      "make_text",
      things.filter((i) => speaks(i) && !i.hasTranscript && !goes(i)),
    ),
    translate: translates
      ? of(
          "translate_text",
          things.filter((i) => i.hasTranscript),
        )
      : { of: [], count: 0 },
  };
};

/** What the picked entries offer between them: a verb each of some of them has. */
const useVerbs = (items: ReadonlyArray<ActedOn>) => {
  const label = useActionText();
  const x = useText();
  const having = (code: string) => items.filter((i) => actionOf(i, code) !== undefined);
  const name = (of: ReadonlyArray<ActedOn>, code: string) => {
    const a = of[0] && actionOf(of[0], code);
    // One that takes fewer than are picked says how many.
    const text = a ? label(a as Action) : "";
    return of.length < items.length
      ? x.t("library.takes", { label: text, count: of.length })
      : text;
  };
  const takes = (count: number | undefined, text: string) =>
    count === undefined ? text : x.t("library.takes", { label: text, count });
  const few = (of: ReadonlyArray<ActedOn>, text: string) =>
    takes(of.length === items.length ? undefined : of.length, text);
  const { make, translate } = useTextsOf(items);
  const videos = items.filter(hasVideo);
  const out = having("take_out");
  const back = having("put_back");
  const trash = having("move_to_trash");
  return {
    texts: { of: make.of, name: takes(make.count, x.t("library.makeTexts")) },
    translate: {
      of: translate.of,
      name: x.t("common.asksFirst", {
        label: takes(translate.count, x.t("text.translate.button")),
      }),
    },
    sound: {
      of: videos,
      name: x.t("common.asksFirst", {
        label: few(videos, x.action({ code: "extract_audio", message: "" } as never)),
      }),
    },
    convert: {
      of: videos,
      name: x.t("common.asksFirst", {
        label: few(videos, x.action({ code: "convert", message: "" } as never)),
      }),
    },
    out: { of: out, name: name(out, "take_out") },
    back: { of: back, name: name(back, "put_back") },
    trash: {
      of: trash,
      beside: items.filter((i) => !trash.includes(i)),
      name: x.t("common.asksFirst", { label: name(trash, "move_to_trash") }),
    },
  };
};

export function PickedBar({
  items,
  count,
  hidden = 0,
  busy = false,
  acts,
  onDrop,
}: {
  items: ReadonlyArray<ActedOn>;
  count: number;
  /** How many of them no row shows, which nothing here acts on. */
  hidden?: number;
  /** Whether some of them are still read, so what it offers isn't all of them yet. */
  busy?: boolean;
  acts: ItemActs;
  onDrop: () => void;
}) {
  const x = useText();
  const { texts, translate, sound, convert, out, back, trash } = useVerbs(items);
  return (
    <div
      role="toolbar"
      aria-label={x.t("library.selection")}
      className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm"
      onKeyDownCapture={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onDrop();
      }}
    >
      <Hinted
        hint={x.t("queue.deselectHint")}
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("queue.deselect")}
            onClick={onDrop}
          />
        }
      >
        <X aria-hidden />
      </Hinted>
      <span className="shrink-0 font-medium" aria-live="polite">
        {hidden > 0
          ? x.t("queue.selectedHidden", { count, hidden })
          : x.t("queue.selected", { count })}
      </span>
      {texts.of.length > 0 ? (
        <WorkingButton
          size="sm"
          disabled={busy}
          icon={<AudioLines aria-hidden />}
          press={() => acts.makeTexts(texts.of)}
        >
          {texts.name}
        </WorkingButton>
      ) : null}
      {translate.of.length > 0 ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => acts.translate(translate.of)}
        >
          <Languages aria-hidden />
          {translate.name}
        </Button>
      ) : null}
      {items.some((i) => isList(i) || speaks(i)) ? (
        <>
          {/* What only comes later gives its room to what can be done now. */}
          <Later area="speech" id="makeTranscripts" className="@max-4xl/bar:hidden">
            <span className={pill}>
              <AudioLines aria-hidden />
              {x.t("library.makeTexts")}
            </span>
          </Later>
          <Later area="translate" id="translateTexts" className="@max-4xl/bar:hidden">
            <span className={pill}>
              <Languages aria-hidden />
              {x.t("text.translate.button")}
            </span>
          </Later>
        </>
      ) : null}
      {sound.of.length > 0 ? (
        <>
          <WorkingButton
            size="sm"
            variant="outline"
            disabled={busy}
            press={() => acts.takeSound(sound.of)}
          >
            {sound.name}
          </WorkingButton>
          <WorkingButton
            size="sm"
            variant="outline"
            disabled={busy}
            press={() => acts.convert(convert.of)}
          >
            {convert.name}
          </WorkingButton>
        </>
      ) : null}
      {back.of.length > 0 ? (
        <WorkingButton
          size="sm"
          variant="outline"
          disabled={busy}
          press={() => acts.putBack(back.of)}
        >
          {back.name}
        </WorkingButton>
      ) : null}
      {out.of.length > 0 ? (
        <WorkingButton
          size="sm"
          variant="outline"
          disabled={busy}
          press={() => acts.takeOut(out.of)}
        >
          {out.name}
        </WorkingButton>
      ) : null}
      {trash.of.length > 0 ? (
        <Button
          size="sm"
          variant="outline"
          className="ms-auto text-destructive"
          disabled={busy}
          onClick={() => acts.trash(trash.of, trash.beside)}
        >
          {trash.name}
        </Button>
      ) : null}
    </div>
  );
}

/** The same as a menu at the pointer, for a right click on one of them. */
export function PickedMenu({
  items,
  acts,
  place,
}: {
  items: ReadonlyArray<ActedOn>;
  acts: ItemActs;
  place: object;
}) {
  const x = useText();
  const plays = useReadingOn();
  const mark = useMarkPlayed();
  const { texts, translate, sound, convert, out, back, trash } = useVerbs(items);
  return (
    <DropdownMenuContent className="w-auto max-w-72 min-w-48" {...place}>
      {plays ? (
        <>
          <DropdownMenuItem onClick={() => mark(items, true)}>
            <CircleCheck aria-hidden />
            {x.t("playing.mark")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => mark(items, false)}>
            <Circle aria-hidden />
            {x.t("playing.unmark")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      {texts.of.length > 0 ? (
        <DropdownMenuItem onClick={() => void acts.makeTexts(texts.of)}>
          <AudioLines aria-hidden />
          {texts.name}
        </DropdownMenuItem>
      ) : null}
      {translate.of.length > 0 ? (
        <DropdownMenuItem onClick={() => acts.translate(translate.of)}>
          <Languages aria-hidden />
          {translate.name}
        </DropdownMenuItem>
      ) : null}
      {sound.of.length > 0 ? (
        <>
          <DropdownMenuItem onClick={() => void acts.takeSound(sound.of)}>
            <ActionIcon code="extract_audio" />
            {sound.name}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void acts.convert(convert.of)}>
            <ActionIcon code="convert" />
            {convert.name}
          </DropdownMenuItem>
        </>
      ) : null}
      {texts.of.length + translate.of.length + sound.of.length > 0 ? (
        <DropdownMenuSeparator />
      ) : null}
      {back.of.length > 0 ? (
        <DropdownMenuItem onClick={() => void acts.putBack(back.of)}>
          <Undo2 aria-hidden />
          {back.name}
        </DropdownMenuItem>
      ) : null}
      {out.of.length > 0 ? (
        <DropdownMenuItem onClick={() => void acts.takeOut(out.of)}>
          <LibraryBig aria-hidden />
          {out.name}
        </DropdownMenuItem>
      ) : null}
      {trash.of.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => acts.trash(trash.of, trash.beside)}
          >
            <ActionIcon code="move_to_trash" />
            {trash.name}
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  );
}
