// The Library: every thing downloaded, once, a list as one entry with what
// it has and lacks, as pictures, newest first, or as a table; and a list's own
// page.  The search stands in the top row, the chips, the filters and the
// switch between the two over the entries.
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Folders, LayoutGrid, ScrollText, Table2 } from "lucide-react";
import {
  type ChipOption,
  Chips,
  type FilterGroup,
  FilterMenu,
  PickedChip,
} from "@/components/filter-bar";
import { ColumnHeads, useColumns } from "@/components/downloads-table";
import { FindBox } from "@/components/find-box";
import { Hinted } from "@/components/hint";
import { Mascot } from "@/components/mascot";
import { ScreenBar } from "@/components/page";
import { useWidth } from "@/components/split";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import {
  type LibraryItem,
  useCounts,
  useCountsOnce,
  useOff,
  useOwnFolders,
  usePaged,
  useTextSize,
} from "@/store";
import { keyOf } from "@/view/itemKey";
import {
  type Chip,
  chipCounts,
  everything,
  filtered,
  inOrder,
  itemOrder,
  kinds,
  pick,
  type Picked,
  setLook,
  shownBy,
  sortBy,
  underChips,
  useLook,
  usePicked,
  withSpan,
} from "@/view/libraryEntries";
import { type At, FOLDERS, useGo, useItemPane } from "@/view/nav";
import { useFolderActs, useLibrarySite, useOwnFoldersOn } from "@/view/ownFolders";
import { type Span, spans } from "@/view/span";
import { libraryTable } from "@/view/tableColumns";
import { keepSearch, spoken } from "@/view/transcriptSearch";
import { EntryGrid } from "./EntryGrid";
import { ListPage } from "./ListPage";
import { PickedBar, PickedMenu } from "./PickedBar";
import { useItemActs } from "./useItemActs";
import { usePicks } from "./usePicks";

/** The least room, in rem, the table shows in: in less, the pictures. */
const TABLE_ROOM = 45;

export function LibraryScreen({ list }: { list: At["list"] }) {
  const picked = usePicked();
  // Followed on a list's page too, so what was read by then is there on the way back.
  const read = usePaged<LibraryItem>(shownBy(picked), itemOrder[sortBy(useLook())]);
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
  const groups = useCounts(underChips(picked), "chip");
  const counts = useMemo(() => (groups ? chipCounts(picked, groups) : undefined), [groups, picked]);
  const look = useLook();
  const sort = sortBy(look);
  const [ref, width] = useWidth();
  // Larger text needs more room for the same columns.
  const room = width / (useTextSize() / 14);
  const roomy = width === 0 || room >= TABLE_ROOM;
  const table = look.table && roomy;
  const columns = useColumns(libraryTable, room);
  const items = useMemo(() => (read ? inOrder(read.records, read.ahead, sort) : []), [read, sort]);
  const rows = useMemo(
    () => items.map((i) => ({ key: keyOf(i.ref), ids: [keyOf(i.ref)] })),
    [items],
  );
  const more = read?.refused ? undefined : read?.more;
  const picks = usePicks(rows, { complete: read !== undefined && more === undefined, more });
  const { acts, dialog } = useItemActs(picks.drop);
  const chosen = picks.bulk ? items.filter((i) => picks.picked(keyOf(i.ref))) : [];
  const total = counts?.[picked.chip];
  // The chips that hold something, and the one picked.
  const options = ([...kinds] as Chip[]).filter((c) => counts?.[c] || c === picked.chip);
  const chip = (key: Chip): ChipOption<Chip> => ({
    key,
    label: x.t(`library.chip.${key}`),
    count: counts === undefined ? undefined : (counts[key] ?? 0),
    unit: x.t("library.unit", { count: counts?.[key] ?? 0 }),
  });
  const media = [chip("media"), ...options.map(chip)];
  const files = counts?.files || picked.chip === "files" ? [chip("files")] : [];
  const chips = (options: ReadonlyArray<ChipOption<Chip>>, label: string) => (
    <Chips
      label={label}
      options={options}
      short={false}
      wrap
      picked={picked.chip}
      onPick={(to) => pick({ chip: to })}
    />
  );
  // Called by the filter menu, once it is open.
  const useGroups = () => useFilterGroups(picked);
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
        <FoldersButton />
      </ScreenBar>
      <div
        ref={ref}
        data-ground="stage"
        data-column="list"
        data-table={table || undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="@container/bar relative flex min-h-9 items-start gap-2 px-4 pt-2 pb-3">
          {picks.bulk ? (
            <PickedBar
              items={chosen}
              count={picks.sel.picked.size}
              hidden={picks.sel.picked.size - chosen.length}
              acts={acts}
              onDrop={picks.drop}
            />
          ) : (
            <>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {chips(media, x.t("queue.show"))}
                {files.length > 0 ? chips(files, x.t("library.chip.files")) : null}
              </div>
              <div className="ms-auto flex items-center gap-2">
                <FilterMenu on={filtered(picked)} useGroups={useGroups} />
                {roomy ? <ViewSwitch table={table} /> : null}
              </div>
            </>
          )}
        </div>
        <PickedLine picked={picked} />
        {picked.text !== "" && off?.has("transcripts") === false ? (
          <SaidIn words={picked.text} />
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
            bulkMenu={(at) => <PickedMenu items={chosen} acts={acts} place={at} />}
          />
        ) : read === undefined || counts === undefined ? null : (
          <Nothing picked={picked} counts={counts} />
        )}
      </div>
      {dialog}
    </div>
  );
}

/** Opens and closes the person's own folders in the side pane; an icon where the bar has little room. */
function FoldersButton() {
  const x = useText();
  const on = useOwnFoldersOn();
  const pane = useItemPane();
  if (!on) return null;
  const open = pane.shown === FOLDERS;
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={x.t("library.folders.open")}
      aria-pressed={open}
      onClick={() => pane.show(open ? undefined : FOLDERS)}
    >
      <Folders aria-hidden />
      <span className="@max-lg/bar:hidden">{x.t("library.folders.open")}</span>
    </Button>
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

function useFilterGroups(picked: Picked): ReadonlyArray<FilterGroup> {
  const x = useText();
  const nameOf = useLibrarySite();
  const sites = useCountsOnce(shownBy({ ...picked, sites: [] }), "site");
  const counts = new Map(sites?.map((g) => [g.key["site"]!, g.count]));
  return [
    {
      key: "site",
      label: x.t("queue.filterSite"),
      options: [...new Set([...picked.sites, ...counts.keys()])]
        .map((key) => ({ key, label: nameOf(key), count: counts.get(key) }))
        .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label)),
      many: true,
      picked: picked.sites,
      onPick: (to) => pick({ sites: to }),
    },
    {
      key: "when",
      label: x.t("library.when"),
      options: spans.map((v) => ({ key: v, label: x.t(`done.span.${v}`) })),
      picked: picked.span,
      onPick: (v) => pick(withSpan(picked, v as Span, new Date())),
    },
    {
      key: "shown",
      label: x.t("library.hidden"),
      options: [{ key: "taken_out", label: x.t("library.takenOut") }],
      many: true,
      picked: picked.takenOut ? ["taken_out"] : [],
      onPick: (to) => pick({ takenOut: to.length > 0 }),
    },
  ];
}

/** The filters picked, each a chip its ✕ takes off; under Taken out, what being there means. */
/** Takes the pick of a folder off once the folder is out of the Library, whoever took it out. */
function WhileThere({ id }: { id: string }) {
  const folders = useOwnFolders();
  const gone = folders?.every((f) => f.ref.id !== id) === true;
  useEffect(() => {
    if (gone) pick({ folder: undefined });
  }, [gone]);
  return null;
}

function PickedLine({ picked }: { picked: Picked }) {
  const x = useText();
  const nameOf = useLibrarySite();
  if (!filtered(picked)) return null;
  const taken: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly without: Partial<Picked>;
  }> = [
    ...(picked.folder
      ? [{ key: "folder", name: picked.folder.name, without: { folder: undefined } }]
      : []),
    ...picked.sites.map((site) => ({
      key: `site ${site}`,
      name: nameOf(site),
      without: { sites: picked.sites.filter((k) => k !== site) },
    })),
    ...(picked.span === "any"
      ? []
      : [
          {
            key: "span",
            name: x.t(`done.span.${picked.span}`),
            without: { span: "any", after: undefined } as const,
          },
        ]),
    ...(picked.takenOut
      ? [{ key: "taken out", name: x.t("library.takenOut"), without: { takenOut: false } }]
      : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-xs text-muted-foreground">
      {taken.map((t) => (
        <PickedChip key={t.key} name={t.name} onOff={() => pick({ ...t.without })} />
      ))}
      {picked.folder ? <WhileThere id={picked.folder.id} /> : null}
      {picked.takenOut ? <span>{x.t("library.takenOutHint")}</span> : null}
    </div>
  );
}

/** In how many videos the words searched here are spoken, which leads to them on the Transcripts screen; nothing for none. */
function SaidIn({ words }: { words: string }) {
  const x = useText();
  const go = useGo();
  const count = (useCounts(spoken(words), "isList") ?? []).reduce((n, g) => n + g.count, 0);
  if (count === 0) return null;
  const show = () => {
    keepSearch({ words, show: undefined });
    go("transcripts");
  };
  return (
    <div className="px-2 pb-2">
      <Button variant="ghost" size="sm" onClick={show}>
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
}: {
  picked: Picked;
  counts: Readonly<Partial<Record<Chip, number>>>;
}) {
  const x = useText();
  const own = useOwnFoldersOn();
  const searched = picked.text !== "";
  // Plain files alone: the first view is empty, and what there is stands under Files.
  const files = picked.chip === "media" && !filtered(picked) && !searched ? (counts.files ?? 0) : 0;
  const said: { readonly text: string; readonly body?: string; readonly button?: ReactNode } =
    searched || picked.sites.length > 0 || picked.span !== "any" || picked.folder !== undefined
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
