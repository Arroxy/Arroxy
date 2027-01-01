// The Library: every thing downloaded, once, a list as one entry with what
// it has and lacks, as pictures, newest first, or as a table; and a list's own
// page.  The search stands in the top row, the filters in a column beside the
// entries, or behind a button where there is no room for one, and over the
// entries what is picked, the order and the switch between the two.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  LayoutGrid,
  ListFilter,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Table2,
} from "lucide-react";
import { FilterColumn } from "@/components/filter-column";
import { ColumnHeads, useColumns } from "@/components/downloads-table";
import { FindBox } from "@/components/find-box";
import { Hinted } from "@/components/hint";
import { Mascot } from "@/components/mascot";
import { ScreenBar } from "@/components/page";
import { useWidth } from "@/components/split";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type LibraryItem, useCounts, useOff, useOwnFolders, usePaged, useTextSize } from "@/store";
import { keyOf } from "@/view/itemKey";
import {
  everything,
  filtered,
  inOrder,
  itemOrder,
  narrowedBy,
  pick,
  type Picked,
  setLook,
  shownBy,
  treeCounts,
  type TreeCounts,
  underChips,
  useLook,
  usePicked,
  withSpan,
} from "@/view/libraryEntries";
import { type At, FOLDERS, useGo, useItemPane } from "@/view/nav";
import { useFolderActs, useLibrarySite, useOwnFoldersOn } from "@/view/ownFolders";
import { type LibrarySort, libraryTable } from "@/view/tableColumns";
import { keepSearch, spoken } from "@/view/transcriptSearch";
import { GoOnRow } from "@/screens/playing/GoOn";
import { EntryGrid } from "./EntryGrid";
import { TakenOutLine, useColumnLines, usePickedName, useTotal } from "./LibraryColumn";
import { ListPage } from "./ListPage";
import { PickedBar, PickedMenu } from "./PickedBar";
import { MakeCourse } from "./bits";
import { useItemActs } from "./useItemActs";
import { usePicks } from "./usePicks";

/** The least room, in rem, the table shows in: in less, the pictures. */
const TABLE_ROOM = 45;
/** What the column of filters takes, in rem. */
const COLUMN = 13.5;
/** The least room, in rem, the column stands in beside two pictures across: in less, as on a phone, its button opens it over them. */
const COLUMN_ROOM = COLUMN + 17;

export function LibraryScreen({ list }: { list: At["list"] }) {
  const picked = usePicked();
  // Followed on a list's page too, so what was read by then is there on the way back.
  const read = usePaged<LibraryItem>(shownBy(picked), itemOrder[useLook().sort]);
  return list ? (
    <ListPage key={keyOf(list)} list={list} />
  ) : (
    <Entries picked={picked} read={read} />
  );
}

/** What is typed in a search, and what of it is asked, a moment after typing stops. */
export function useTyped(text: string, ask: (text: string) => void) {
  const [typed, setTyped] = useState(text);
  useEffect(() => {
    if (typed.trim() === text) return;
    const later = setTimeout(() => ask(typed.trim()), 250);
    return () => clearTimeout(later);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `ask` is a new one each time and does the same
  }, [typed, text]);
  // Emptied from elsewhere, as by Show all, it empties too.
  useEffect(() => {
    if (text === "") setTyped("");
  }, [text]);
  return [typed, setTyped] as const;
}

function Entries({
  picked,
  read,
}: {
  picked: Picked;
  read: ReturnType<typeof usePaged<LibraryItem>>;
}) {
  const x = useText();
  const off = useOff();
  const [typed, setTyped] = useTyped(picked.text, (text) => pick({ text }));
  // A span's start holds until this computer's next midnight: Today is then the new day.
  useEffect(() => {
    if (picked.span === "any") return;
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const later = setTimeout(
      () => pick(withSpan(picked, picked.span, new Date())),
      midnight.getTime() - Date.now(),
    );
    return () => clearTimeout(later);
  }, [picked]);
  const byChip = useCounts(underChips(picked), "chip");
  const byList = useCounts(underChips(picked), "chip", "listGroup");
  const counts = useMemo(
    () => (byChip && byList ? treeCounts(picked, byChip, byList) : undefined),
    [byChip, byList, picked],
  );
  const look = useLook();
  const { sort } = look;
  const nameOf = useLibrarySite();
  const settled = useRef<Picked>(undefined);
  if (read !== undefined) settled.current = picked;
  const lines = useColumnLines(picked, counts, nameOf, settled.current);
  const [area, wide] = useWidth();
  // Larger text needs more room for the same columns.
  const text = useTextSize() / 14;
  const whole = wide / text;
  const roomy = wide === 0 || whole >= TABLE_ROOM;
  const table = look.table && roomy;
  // Only the person closes the column: a pane that opens beside takes room of the entries, never the column.
  const folds = wide > 0 && whole < COLUMN_ROOM;
  const beside = !folds && look.filters;
  const [ref, width] = useWidth();
  const room = width / text;
  const columns = useColumns(libraryTable, room);
  const items = useMemo(() => (read ? inOrder(read.records, read.ahead, sort) : []), [read, sort]);
  const rows = useMemo(
    () => items.map((i) => ({ key: keyOf(i.ref), ids: [keyOf(i.ref)] })),
    [items],
  );
  const more = read?.refused ? undefined : read?.more;
  const ofChip = counts?.[picked.chip];
  const total = picked.part === undefined ? ofChip?.all : ofChip?.parts[picked.part];
  const picks = usePicks(rows, {
    of: JSON.stringify(picked),
    complete: read !== undefined && more === undefined,
    more,
    total,
  });
  const { acts, dialog } = useItemActs(picks.drop);
  const speaks = picked.text !== "" && off?.has("transcripts") === false;
  const counted = useTotal(speaks ? spoken(picked.text) : undefined);
  const spokenIn = counted ?? 0;
  // None while the rest of all is read: the count says all at once, and what they offer comes after.
  const chosen = picks.bulk && !picks.coming ? items.filter((i) => picks.picked(keyOf(i.ref))) : [];
  const column = (className: string) => (
    <FilterColumn groups={lines} foot={<TakenOutLine picked={picked} />} className={className} />
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScreenBar title={x.t("nav.library")}>
        <FindBox
          value={typed}
          onChange={setTyped}
          placeholder={x.t("library.search")}
          label={x.t("library.searchLabel")}
          className="min-w-32 flex-1"
          cover="@max-lg/bar:inset-x-2 @max-lg/bar:inset-y-1.5 @max-lg/bar:ms-(--clear-start) @max-lg/bar:me-(--clear-end)"
        />
      </ScreenBar>
      <div ref={area} data-ground="stage" className="flex min-h-0 min-w-0 flex-1">
        {beside && lines.length > 0 ? column("w-54 shrink-0 border-e") : null}
        <div
          ref={ref}
          data-column="list"
          data-table={table || undefined}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <div className="@container/bar relative flex min-h-9 items-start gap-2 px-4 pt-2 pb-3">
            {picks.bulk ? (
              <PickedBar
                items={chosen}
                count={picks.count}
                hidden={picks.hidden}
                acts={acts}
                onDrop={picks.drop}
              />
            ) : (
              <>
                <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  {lines.length === 0 ? null : folds ? (
                    <FoldedFilters on={narrowedBy(picked)}>{column("max-h-full")}</FoldedFilters>
                  ) : (
                    <FiltersSwitch on={narrowedBy(picked)} open={look.filters} />
                  )}
                  <Picks picked={picked} total={total} nameOf={nameOf} />
                </div>
                <div className="ms-auto flex items-center gap-2">
                  <OrderMenu sort={sort} />
                  {roomy ? <ViewSwitch table={table} /> : null}
                </div>
              </>
            )}
          </div>
          {narrowedBy(picked) === 0 && picked.text === "" && !picks.bulk && items.length > 0 ? (
            <GoOnRow />
          ) : null}
          {spokenIn > 0 && items.length > 0 ? (
            <SaidIn words={picked.text} count={spokenIn} className="px-2 pb-2" />
          ) : null}
          {items.length > 0 ? (
            <EntryGrid
              // Another pick or order is another list, read from its top.
              key={JSON.stringify([picked, sort])}
              table={
                table
                  ? {
                      columns,
                      heads: (
                        <ColumnHeads
                          columns={columns}
                          sort={sort}
                          onSort={(to) => setLook({ sort: to })}
                        />
                      ),
                    }
                  : undefined
              }
              items={items}
              rows={rows}
              acts={acts}
              picks={picks}
              label={x.t("nav.library")}
              total={total}
              more={more}
              foot={total === undefined ? null : x.t("library.inAll", { count: total })}
              saysOut={!picked.takenOut}
              bulkMenu={(at) =>
                picks.coming ? null : <PickedMenu items={chosen} acts={acts} place={at} />
              }
            />
          ) : read === undefined ||
            counts === undefined ||
            (speaks && counted === undefined) ? null : (
            <Nothing picked={picked} counts={counts} spokenIn={spokenIn} />
          )}
        </div>
      </div>
      {dialog}
    </div>
  );
}

/** Shows and hides the column of filters; while it is hidden it says how many narrow the entries. */
function FiltersSwitch({ on, open }: { on: number; open: boolean }) {
  const x = useText();
  const name = x.t(open ? "library.column.hide" : "library.column.show");
  return (
    <Hinted
      hint={name}
      render={
        <Button
          size="sm"
          variant="outline"
          aria-expanded={open}
          aria-label={!open && on > 0 ? x.t("library.column.on", { count: on }) : name}
          className={cn(
            "aria-expanded:bg-transparent",
            open && "size-8 px-0",
            !open && on > 0 && "border-primary text-primary",
          )}
          onClick={() => setLook({ filters: !open })}
        />
      }
    >
      {open ? (
        <PanelLeftClose aria-hidden className="rtl:-scale-x-100" />
      ) : (
        <>
          <PanelLeftOpen aria-hidden className="rtl:-scale-x-100" />
          {x.t("queue.filters")}
          {on > 0 ? <span className="tabular-nums">{x.number(on)}</span> : null}
        </>
      )}
    </Hinted>
  );
}

/** The column behind a button, which says how many of its groups narrow the list. */
function FoldedFilters({ on, children }: { on: number; children: ReactNode }) {
  const x = useText();
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={on > 0 ? x.t("library.column.on", { count: on }) : undefined}
            className={on > 0 ? "border-primary text-primary" : undefined}
          />
        }
      >
        <ListFilter aria-hidden />
        {x.t("queue.filters")}
        {on > 0 ? <span className="tabular-nums">{x.number(on)}</span> : null}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        capped
        aria-label={x.t("queue.filters")}
        className="w-64 max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** What makes a course of the folder whose files show, where they are seen to belong together. */
function AsCourse({ id }: { id: string }) {
  const folder = useOwnFolders()?.find((f) => f.ref.id === id);
  return folder ? <MakeCourse folder={folder} size="sm" /> : null;
}

/** What is picked and how many things that leaves, and the way back to everything. */
function Picks({
  picked,
  total,
  nameOf,
}: {
  picked: Picked;
  total: number | undefined;
  nameOf: (site: string) => string;
}) {
  const x = useText();
  const name = usePickedName(nameOf)(picked);
  return (
    <>
      <span className="min-w-0 [overflow-wrap:anywhere]" aria-live="polite">
        <span className="font-semibold">{name}</span>
        {total === undefined ? null : (
          <span className="ms-2 text-xs text-muted-foreground tabular-nums">{x.number(total)}</span>
        )}
      </span>
      {narrowedBy(picked) > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="text-primary"
          onClick={() => pick({ ...everything, text: picked.text })}
        >
          {x.t("library.column.clear")}
        </Button>
      ) : null}
      {picked.folder ? <WhileThere id={picked.folder.id} /> : null}
      {picked.folder ? <AsCourse id={picked.folder.id} /> : null}
      {picked.takenOut ? (
        <span className="text-xs text-muted-foreground">{x.t("library.takenOutHint")}</span>
      ) : null}
    </>
  );
}

const orders: ReadonlyArray<LibrarySort> = ["newest", "oldest", "name", "largest"];
/** What the entries go by, pictures and table alike; the table's headings pick two more, which show here while on. */
function OrderMenu({ sort }: { sort: LibrarySort }) {
  const x = useText();
  const shown = orders.includes(sort) ? orders : [...orders, sort];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={`${x.t("library.column.order")}: ${x.t(`library.order.${sort}`)}`}
          />
        }
      >
        <ArrowDownUp aria-hidden />
        <span className="@max-lg/bar:hidden">{x.t(`library.order.${sort}`)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        <DropdownMenuRadioGroup
          value={sort}
          onValueChange={(to) => setLook({ sort: to as LibrarySort })}
        >
          {shown.map((o) => (
            <DropdownMenuRadioItem key={o} value={o}>
              {x.t(`library.order.${o}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Pictures or the table, as Downloads has its cards and its table. */
function ViewSwitch({ table }: { table: boolean }) {
  const x = useText();
  const views = [
    { key: "pictures", label: x.t("library.viewAs.pictures"), Icon: LayoutGrid },
    { key: "table", label: x.t("queue.viewAs.table"), Icon: Table2 },
  ];
  return (
    <ToggleGroup
      value={[table ? "table" : "pictures"]}
      onValueChange={(v) => v[0] && setLook({ table: v[0] === "table" })}
      size="sm"
      variant="outline"
      spacing={0}
      aria-label={x.t("queue.view")}
      className="shrink-0"
    >
      {views.map(({ key, label, Icon }) => (
        <Hinted key={key} hint={label} render={<ToggleGroupItem value={key} aria-label={label} />}>
          <Icon aria-hidden />
        </Hinted>
      ))}
    </ToggleGroup>
  );
}

/** Takes the pick of a folder off once the folder is out of the Library, whoever took it out. */
function WhileThere({ id }: { id: string }) {
  const folders = useOwnFolders();
  const gone = folders?.every((f) => f.ref.id !== id) === true;
  useEffect(() => {
    if (gone) pick({ folder: undefined });
  }, [gone]);
  return null;
}

/** In how many videos the words searched here are spoken, which leads to them on the Transcripts screen. */
function SaidIn({ words, count, className }: { words: string; count: number; className?: string }) {
  const x = useText();
  const go = useGo();
  const show = () => {
    keepSearch(words);
    go("transcripts");
  };
  return (
    <div className={className}>
      <Button variant={className === undefined ? "outline" : "ghost"} size="sm" onClick={show}>
        <ScrollText aria-hidden />
        {x.t("library.saidIn", { count })}
      </Button>
    </div>
  );
}

/** That what the person has already can show too, and the button that adds a folder of it. */
function OwnFirst() {
  const x = useText();
  const { add } = useFolderActs();
  const pane = useItemPane();
  return (
    <>
      <p className="max-w-md text-pretty">{x.t("library.empty.folders")}</p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          pane.show(FOLDERS);
          void add();
        }}
      >
        {x.t("library.folders.add")}
      </Button>
    </>
  );
}

/** What the Library says with nothing to show for what is picked. */
function Nothing({
  picked,
  counts,
  spokenIn,
}: {
  picked: Picked;
  counts: TreeCounts;
  /** In how many videos the words searched are spoken. */
  spokenIn: number;
}) {
  const x = useText();
  const own = useOwnFoldersOn();
  const searched = picked.text !== "";
  // Plain files alone: the first view is empty, and what there is stands under Files.
  const files =
    picked.chip === "media" && picked.part === undefined && !filtered(picked) && !searched
      ? (counts.files?.all ?? 0)
      : 0;
  // Said in some, though in no name of what is searched here: one answer, which leads there.
  const said: { readonly text: string; readonly body?: string; readonly button?: ReactNode } =
    searched && spokenIn > 0
      ? {
          text: x.t("library.empty.notNamed", { text: picked.text }),
          button: <SaidIn words={picked.text} count={spokenIn} />,
        }
      : searched ||
          picked.sites.length > 0 ||
          picked.span !== "any" ||
          picked.folder !== undefined ||
          picked.by !== undefined ||
          picked.said !== undefined ||
          picked.part !== undefined
        ? {
            text: searched
              ? x.t("library.empty.search", { text: picked.text })
              : x.t("library.empty.filter"),
            button: (
              <Button variant="outline" size="sm" onClick={() => pick(everything)}>
                {x.t("queue.showAll")}
              </Button>
            ),
          }
        : picked.takenOut
          ? { text: x.t("library.empty.takenOut"), body: x.t("library.empty.takenOutBody") }
          : files > 0
            ? {
                text: x.t("library.empty.media"),
                button: (
                  <Button variant="outline" size="sm" onClick={() => pick({ chip: "files" })}>
                    {x.t("library.empty.toFiles", { count: files })}
                  </Button>
                ),
              }
            : picked.chip === "media"
              ? {
                  text: x.t("library.empty.all"),
                  body: x.t("library.empty.allBody"),
                  ...(own ? { button: <OwnFirst /> } : {}),
                }
              : { text: x.t("library.empty.chip") };
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-20 text-center text-sm text-muted-foreground">
      {searched || filtered(picked) ? null : <Mascot pose="hi" className="h-24" />}
      <p className="font-medium text-foreground">{said.text}</p>
      {said.body ? <p className="max-w-md text-pretty">{said.body}</p> : null}
      {said.button}
    </div>
  );
}
