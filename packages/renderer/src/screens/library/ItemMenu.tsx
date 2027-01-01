// What a Library entry's ⋯ menu and its right click offer: opening it, its
// file's own actions, which are its result's and are read as the menu
// opens, what a list lacks, its page at its site, and last taking it out
// and its trash. What each does is `useItemActs`'.
import { Circle, CircleCheck, ExternalLink, Layers, Play } from "lucide-react";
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
import { foundActions, isList, makeCodes, playable, resultOf } from "@/view/libraryEntries";
import { useActionPane } from "@/view/nav";
import { isPlayed, useMarkPlayed } from "@/screens/playing/PlayOn";
import { usePlayedTo } from "@/view/played";
import { useReadingOn } from "@/screens/transcripts/make/words";
import { actionOf, LastItems, lastActs } from "./parts";
import type { ItemActs } from "./useItemActs";

/** A result's actions a menu lists: on its file as it is, those that say where it is, its text, and what it can be made into. */
const onFile = [
  "open_file",
  "open_with",
  "show_folder",
  "find_it",
  "pick_result_file",
  "download_again",
  "get_subtitles",
  "get_lyrics",
  "play_file",
  "make_text",
  ...makeCodes,
];
/** Those whose slots the press itself fills or asks for, where the others' ask in the side pane. */
const asksItself = new Set(["pick_result_file", "make_text"]);

/** The entries of the result `id`, but for `without`: none until it is read. */
function FileItems({
  id,
  acts,
  without = [],
  unless,
}: {
  id: string;
  acts: ItemActs;
  without?: ReadonlyArray<Action> | undefined;
  /** One the menu has already. */
  unless: (a: Action) => boolean;
}) {
  const result = useResultNow(id);
  const label = useActionText();
  const pane = useActionPane();
  return onFile.flatMap((code) => {
    const a = (result?.actions as ReadonlyArray<Action> | undefined)?.find((k) => k.code === code);
    if (!result || a === undefined || a.unavailable !== undefined || unless(a)) return [];
    if (without.some((k) => k.code === code)) return [];
    return (
      <DropdownMenuItem
        key={code}
        // One that asks for a choice asks in the side pane.
        onClick={() =>
          a.slots === undefined || asksItself.has(code)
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
  const plays = useReadingOn();
  const mark = useMarkPlayed();
  const whole = isPlayed(usePlayedTo(item));
  const found = isList(item) ? undefined : foundActions(item);
  const result = isList(item) ? undefined : resultOf(item);
  // Play, which stands first, is the same.
  const twice = (a: Action) => a.code === "play_file" && plays && playable(item);
  const files = found?.filter((a) => !twice(a));
  // A thing's own says it of a file of the person's own, which has no record.
  const make = result === undefined ? actionOf(item, "make_text") : undefined;
  const get = actionOf(item, "get_missing");
  const page = /^https?:\/\//i.test(item.link) ? item.link : undefined;
  return (
    <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48" {...place}>
      {plays && playable(item) ? (
        <DropdownMenuItem onClick={() => acts.play(item)}>
          <Play aria-hidden />
          {x.t("playing.play")}
        </DropdownMenuItem>
      ) : null}
      {plays && playable(item) ? (
        <DropdownMenuItem onClick={() => mark([item], !whole)}>
          {whole ? <Circle aria-hidden /> : <CircleCheck aria-hidden />}
          {x.t(whole ? "playing.unmark" : "playing.mark")}
        </DropdownMenuItem>
      ) : null}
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
      {files ? <FoundItems actions={make ? [...files, make] : files} acts={acts} /> : null}
      {result === undefined ? null : (
        <FileItems id={result} acts={acts} without={found} unless={twice} />
      )}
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
      {lastActs(item, acts).length > 0 ? <DropdownMenuSeparator /> : null}
      <LastItems item={item} acts={acts} />
    </DropdownMenuContent>
  );
}
