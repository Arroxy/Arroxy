// What several picked entries offer, in the chips' place: ✕ with the count,
// taking them out or putting them back, and last, apart, their trash.
import { Undo2, X, LibraryBig } from "lucide-react";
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
import type { Action, ActedOn } from "@/store";
import { useActionText } from "@/view/action";
import { actionOf } from "./ItemMenu";
import type { ItemActs } from "./useItemActs";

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
  const out = having("take_out");
  const back = having("put_back");
  const trash = having("move_to_trash");
  return {
    out: { of: out, name: name(out, "take_out") },
    back: { of: back, name: name(back, "put_back") },
    trash: {
      of: trash,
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
  const { out, back, trash } = useVerbs(items);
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
          onClick={() => acts.trash(trash.of)}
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
  const { out, back, trash } = useVerbs(items);
  return (
    <DropdownMenuContent className="w-auto max-w-72 min-w-48" {...place}>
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
          <DropdownMenuItem variant="destructive" onClick={() => acts.trash(trash.of)}>
            <ActionIcon code="move_to_trash" />
            {trash.name}
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  );
}
