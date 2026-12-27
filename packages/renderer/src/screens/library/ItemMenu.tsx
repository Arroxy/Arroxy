// What a Library entry's ⋯ menu and its right click offer: opening it, its
// file's own actions, which are its result's and are read as the menu
// opens, what a list lacks, its page at its site, and last taking it out
// and its trash. What each does is `useItemActs`'.
import { ExternalLink, Layers, LibraryBig, Undo2 } from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { ComponentProps } from "react";
import { useText } from "@/i18n";
import { type Action, type LibraryItem, useResultNow } from "@/store";
import { useActionText } from "@/view/action";
import { foundActions, isList, resultOf } from "@/view/libraryEntries";
import { useActionPane } from "@/view/nav";
import type { ItemActs } from "./useItemActs";

/** The action of an item's with this code, as the core offers it now. */
export const actionOf = (i: Pick<LibraryItem, "actions">, code: string): Action | undefined =>
  (i.actions as ReadonlyArray<Action>).find((a) => a.code === code);

/** A result's actions a menu lists: on its file as it is, then those that say where it is. */
const onFile = [
  "open_file",
  "open_with",
  "show_folder",
  "find_it",
  "pick_result_file",
  "download_again",
  "get_subtitles",
  "get_lyrics",
];

/** The entries of the result `id`, but for `without`: none until it is read. */
function FileItems({
  id,
  acts,
  without = [],
}: {
  id: string;
  acts: ItemActs;
  without?: ReadonlyArray<Action> | undefined;
}) {
  const result = useResultNow(id);
  const label = useActionText();
  const pane = useActionPane();
  return onFile.flatMap((code) => {
    const a = (result?.actions as ReadonlyArray<Action> | undefined)?.find((k) => k.code === code);
    if (!result || a === undefined || a.unavailable !== undefined) return [];
    if (without.some((k) => k.code === code)) return [];
    return (
      <DropdownMenuItem
        key={code}
        // One that asks for a choice asks in the side pane.
        onClick={() =>
          a.slots === undefined || code === "pick_result_file"
            ? acts.run(a)
            : pane.show({ action: a, result })
        }
      >
        <ActionIcon code={code} />
        {label(a)}
      </DropdownMenuItem>
    );
  });
}

/** What a file in a folder of the person's own offers. */
function FoundItems({ actions, acts }: { actions: ReadonlyArray<Action>; acts: ItemActs }) {
  const label = useActionText();
  return actions.map((a) => (
    <DropdownMenuItem key={a.code} onClick={() => acts.run(a)}>
      <ActionIcon code={a.code} />
      {label(a)}
    </DropdownMenuItem>
  ));
}

/** The menu of `item`, for a `DropdownMenu` to hold; `opens` false on the page that shows it already. */
export function ItemMenu({
  item,
  acts,
  opens = true,
  ...place
}: {
  item: LibraryItem;
  acts: ItemActs;
  opens?: boolean;
} & Partial<ComponentProps<typeof DropdownMenuContent>>) {
  const x = useText();
  const label = useActionText();
  const found = isList(item) ? undefined : foundActions(item);
  const result = isList(item) ? undefined : resultOf(item);
  const get = actionOf(item, "get_missing");
  const out = actionOf(item, "take_out");
  const back = actionOf(item, "put_back");
  const trash = actionOf(item, "move_to_trash");
  const page = /^https?:\/\//i.test(item.link) ? item.link : undefined;
  return (
    <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48" {...place}>
      {isList(item) && opens ? (
        <DropdownMenuItem onClick={() => acts.open(item)}>
          <Layers aria-hidden />
          {x.t("library.openList")}
        </DropdownMenuItem>
      ) : null}
      {isList(item) && item.list?.folders[0] ? (
        <DropdownMenuItem onClick={() => acts.reveal(item)}>
          <ActionIcon code="show_folder" />
          {x.t("action.reveal")}
        </DropdownMenuItem>
      ) : null}
      {found ? <FoundItems actions={found} acts={acts} /> : null}
      {result === undefined ? null : <FileItems id={result} acts={acts} without={found} />}
      {get ? (
        <DropdownMenuItem onClick={() => acts.getMissing(item)}>
          <ActionIcon code="download_again" />
          {x.t("library.getMissing", { count: get.size?.count ?? item.library?.missing ?? 0 })}
        </DropdownMenuItem>
      ) : null}
      {page ? (
        <DropdownMenuItem onClick={() => window.open(page, "_blank", "noopener,noreferrer")}>
          <ExternalLink aria-hidden />
          {x.t("library.atSite", { site: x.name.site(item.ref.site) })}
        </DropdownMenuItem>
      ) : null}
      {out || back || trash ? <DropdownMenuSeparator /> : null}
      {back ? (
        <DropdownMenuItem onClick={() => acts.putBack([item])}>
          <Undo2 aria-hidden />
          {label(back)}
        </DropdownMenuItem>
      ) : null}
      {out ? (
        <DropdownMenuItem onClick={() => acts.takeOut([item])}>
          <LibraryBig aria-hidden />
          {label(out)}
        </DropdownMenuItem>
      ) : null}
      {trash ? (
        <DropdownMenuItem variant="destructive" onClick={() => acts.trash([item])}>
          <ActionIcon code="move_to_trash" />
          {x.t("common.asksFirst", { label: label(trash) })}
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuContent>
  );
}
