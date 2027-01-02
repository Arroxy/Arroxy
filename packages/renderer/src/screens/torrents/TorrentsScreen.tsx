// Torrents: what Arroxy downloads from other people by BitTorrent and shares
// with them, in one list as Downloads is: what needs the person and what runs on
// top, then what ended, by day.  The first visit asks two questions in its place,
// over those that run already.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  CheckCircle2,
  Download,
  Hand,
  Plus,
  Rows3,
  Settings,
  Table2,
  Upload,
  X,
} from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { Chips, type ChipOption, useShort } from "@/components/filter-bar";
import { FindBox } from "@/components/find-box";
import { Hinted } from "@/components/hint";
import { tabStopIn } from "@/components/list-grid";
import { Mascot } from "@/components/mascot";
import { column, ScreenBar } from "@/components/page";
import { Split, useWidth } from "@/components/split";
import { type Columns, ColumnHeads, useColumns } from "@/components/downloads-table";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { focusFromNowhere } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { useSame } from "@/lib/same";
import { useGo } from "@/view/nav";
import {
  askAbout,
  askAboutNone,
  askedAbout,
  isBusy,
  showWaiting,
  useHeld,
  useWaiting,
  useWaitingCount,
  type Waiting,
} from "@/view/outside";
import { TopArea } from "@/view/topRow";
import {
  type Torrent,
  type TorrentCategory,
  useStoreNow,
  useTextSize,
  useTorrentCategories,
  useTorrents,
} from "@/store";
import { all, choose, hidden, type How, none, prune, type Selection } from "@/view/selection";
import {
  type Chip,
  chipOf,
  endedAt,
  type Group,
  groupOf,
  groups,
  offeredOn,
  SHARE_BACK,
  type Sharing,
} from "@/view/torrents";
import { fits, type Narrowed, NONE } from "@/view/torrentFilters";
import {
  cardSorts,
  FILTER_ROOM,
  groupings,
  keepTorrentLook,
  moves,
  ordered,
  readTorrentLook,
  TABLE_ROOM,
  type TorrentLook,
  type TorrentSort,
  torrentTable,
} from "@/view/torrentTable";
import { inLine, placesOf } from "@arroxy/client/torrentLine";
import { type Adding, AddTorrent, type Given, isTorrentLink, takeAtOnce } from "./AddTorrent";
import { labelOn, type TorrentActs, useTorrentActs } from "./acts";
import { FirstVisit, useTorrentSetting } from "./FirstVisit";
import { DRAGGED, type Narrow, NarrowButton, NarrowChips, NarrowColumn } from "./Narrow";
import { LimitsAsk } from "./LimitsAsk";
import { PeersAsk } from "./People";
import { OpensOffer } from "./opens";
import { type TorrentGroup, TorrentList } from "./TorrentList";
import { type DetailsTab, TorrentDetails } from "./TorrentDetails";
import { TorrentMenu } from "./TorrentMenu";

/**
 * The torrents under their headings, in the order they show: each group in
 * `sort`, and as it comes the line as it goes and what ended by day.
 */
function useGroups(
  ts: ReadonlyArray<Torrent>,
  /** Those Find and the chips leave out among them, which keep their place for when they show. */
  all: ReadonlyArray<Torrent>,
  /** Another one takes the order anew. */
  turn: number,
  { sort, groups: by }: Pick<TorrentLook, "sort" | "groups">,
  usual: Sharing,
  categories: ReadonlyArray<TorrentCategory>,
): ReadonlyArray<TorrentGroup> {
  const x = useText();
  // By what moves each second, they stay as the heading was pressed; one that comes later goes last.
  const taken = useRef<{ readonly as: string; readonly at: ReadonlyMap<string, number> }>(
    undefined,
  );
  const as = `${sort} ${turn}`;
  if (taken.current?.as !== as)
    taken.current = {
      as,
      at: new Map(ordered(all, sort, x.lang, usual).map((t, i) => [t.ref.id, i])),
    };
  const { at } = taken.current;
  const rows = moves(sort)
    ? [...ts].sort((a, b) => (at.get(a.ref.id) ?? Infinity) - (at.get(b.ref.id) ?? Infinity) || 0)
    : ordered(ts, sort, x.lang, usual);
  if (by === "none")
    return rows.length === 0
      ? []
      : [{ key: "all", label: x.t("torrents.chip.all"), warn: false, torrents: rows }];
  if (by === "category") {
    const its = Map.groupBy(rows, (t): string => t.category?.id ?? NONE);
    // One whose record isn't read yet is known by its torrents.
    const known = new Map([
      ...rows.flatMap((t): ReadonlyArray<readonly [string, string]> =>
        t.category ? [[t.category.id, t.category.name]] : [],
      ),
      ...categories.map((c) => [c.ref.id, c.message] as const),
    ]);
    const words = new Intl.Collator(x.lang, { numeric: true });
    return [
      ...[...known]
        .sort(([, a], [, b]) => words.compare(a, b))
        .map(([key, label]) => ({ key, label })),
      { key: NONE, label: x.t("torrents.narrow.noCategory") },
    ].flatMap((g) => {
      const torrents = its.get(g.key);
      return torrents === undefined ? [] : [{ ...g, warn: false, torrents }];
    });
  }
  const asItComes = sort === "added_down";
  const grouped = Map.groupBy(rows, groupOf);
  const of = (g: Group) => grouped.get(g) ?? [];
  const ended = asItComes
    ? [...of("done")].sort((a, b) => Date.parse(endedAt(b)) - Date.parse(endedAt(a)))
    : of("done");
  const days = Map.groupBy(ended, (t) =>
    asItComes ? new Date(endedAt(t)).toDateString() : "done",
  );
  return [
    ...groups.map((g) => ({
      key: g,
      label: x.t(`torrents.group.${g}`),
      warn: g === "need",
      torrents: g === "line" && asItComes ? inLine(of(g)) : of(g),
    })),
    ...[...days].map(([day, torrents]) => ({
      key: day,
      label: asItComes ? x.dayHeading(new Date(day)) : x.t("torrents.chip.done"),
      warn: false,
      torrents,
    })),
  ].filter((g) => g.torrents.length > 0);
}

export function TorrentsScreen() {
  const x = useText();
  const asked = useTorrentSetting<boolean>("asked");
  const torrents = useTorrents();
  const first = asked.read && asked.value !== true;
  // Neither before both are read: the questions would flash by on every visit.
  if (!asked.read || torrents === undefined)
    return <ScreenBar title={x.t("nav.torrents")}>{null}</ScreenBar>;
  return <Torrents torrents={torrents} first={first} />;
}

/**
 * What opens the window a torrent is added in: Add torrent, with the link on the
 * clipboard where there is one, a paste anywhere on the page, or a file dropped on it.
 */
function useAdding(on: boolean, asks: boolean, onTaken: (id: string) => void) {
  const now = useStoreNow();
  const [adding, setAdding] = useState<Adding>();
  const [over, setOver] = useState(false);
  const idle = useRef(true);
  // With a question open, its own fields take what is pasted or dropped.
  idle.current = on && adding === undefined;
  const go = useGo();
  const asksNow = useRef(asks);
  asksNow.current = asks;
  // Whether the page still shows, as what is given may be taken after it is left.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const give = useSame({
    given: (given: Given) => {
      if (asks) return setAdding({ given });
      // A file of a torrent is fetched first, which may take a while.
      if (typeof given === "string" && !/^magnet:/i.test(given))
        now().toast({ key: "torrents.add.looking" });
      // What isn't taken is looked at in the window, which says why.
      void takeAtOnce(given, now().edit).then((id) => {
        if (id === undefined) {
          askAbout(given);
          if (!here.current)
            now().toast({ key: "torrents.add.notTaken", show: () => go("torrents") });
          return;
        }
        // The person goes on with what they do elsewhere, here as on another page.
        if (here.current && !isBusy()) return onTaken(id);
        now().toast({
          key: "torrents.add.taken",
          show: () => (here.current ? onTaken(id) : go("torrents")),
        });
      });
    },
  });
  useEffect(() => {
    const free = () => idle.current && document.querySelector("[role=dialog]") === null;
    const paste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      const given = e.clipboardData?.getData("text").trim() ?? "";
      if (e.defaultPrevented || !free() || given === "") return;
      e.preventDefault();
      give.given(given);
    };
    const holds = (e: DragEvent) =>
      !e.defaultPrevented && e.dataTransfer?.types.includes("Files") === true && free();
    const hang = (e: DragEvent) => {
      if (!holds(e)) return setOver(false);
      e.preventDefault();
      setOver(true);
    };
    const leave = (e: DragEvent) => e.relatedTarget === null && setOver(false);
    const drop = (e: DragEvent) => {
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!holds(e) || files.length === 0) return;
      e.preventDefault();
      // Several are asked about one after the other.
      if (asksNow.current && files.length > 1) files.forEach((f) => askAbout(f, { theirs: true }));
      else files.forEach(give.given);
    };
    window.addEventListener("paste", paste);
    window.addEventListener("dragover", hang);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("paste", paste);
      window.removeEventListener("dragover", hang);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [give]);
  return {
    adding,
    over,
    add: async () => {
      // Where the page may not read it, the window asks for the link.
      const given = await navigator.clipboard?.readText().catch(() => "");
      setAdding(given && isTorrentLink(given) ? { given: given.trim(), copied: true } : {});
    },
    choose: (id: string) => setAdding({ choose: id }),
    close: () => setAdding(undefined),
  };
}

/** What waits to be asked about, as the window that adds one takes it. */
const addingOf = (x: ReturnType<typeof useText>, { given: g }: Waiting): Adding =>
  typeof g === "string" || g instanceof File
    ? { given: g }
    : g._tag === "link"
      ? { given: g.link, opened: true }
      : "bytes" in g
        ? { given: new File([g.bytes as Uint8Array<ArrayBuffer>], g.name) }
        : {
            why:
              g.why === "too_big"
                ? x.t("torrents.add.tooBig")
                : x.t("torrents.add.unread", { file: g.name }),
          };

function Torrents({ torrents, first }: { torrents: ReadonlyArray<Torrent>; first: boolean }) {
  const x = useText();
  const [look, setLook] = useState(readTorrentLook);
  const {
    adding,
    over,
    add,
    choose: chooseFiles,
    close,
  } = useAdding(!first, look.asks, (id) => goTo(id));
  const [limited, setLimited] = useState<ReadonlyArray<Torrent>>();
  const [peersTo, setPeersTo] = useState<Torrent>();
  const { acts, dialog, sortingDialog } = useTorrentActs(
    chooseFiles,
    (ts) => {
      const [one] = ts;
      if (ts.length > 1 || first) return setLimited(ts);
      if (one === undefined) return;
      // One alone has them in its details.
      setTicked(false);
      setForMenu(false);
      setSel(choose(none, [{ key: one.ref.id, ids: [one.ref.id] }], one.ref.id, "plain"));
      setTab("limits");
    },
    setPeersTo,
  );
  const usual = useTorrentSetting<Sharing>("sharing").value ?? SHARE_BACK;
  const [chip, setChip] = useState<Chip>("all");
  const [find, setFind] = useState("");
  const words = find.trim().toLocaleLowerCase(x.lang);
  const named = torrents.filter((t) =>
    [t.message, t.category?.name ?? "", ...(t.tags ?? [])].some((of) =>
      of.toLocaleLowerCase(x.lang).includes(words),
    ),
  );
  const read = useTorrentCategories();
  const categories = read ?? [];
  const [picks, setNarrowed] = useState<Narrowed>({});
  // One that was removed narrows nothing any more.
  const isGone =
    read !== undefined &&
    picks.category !== undefined &&
    picks.category !== NONE &&
    !read.some((c) => c.ref.id === picks.category);
  const narrowed = isGone ? { ...picks, category: undefined } : picks;
  const ofChip = (t: Torrent) => chip === "all" || chipOf(t) === chip;
  const found = named.filter((t) => fits(t, narrowed));
  const shown = first ? torrents : found.filter(ofChip);
  const narrow: Narrow = {
    to: narrowed,
    set: setNarrowed,
    all: torrents,
    shown: named.filter(ofChip),
    categories,
    acts,
  };
  const change = (to: Partial<TorrentLook>) => {
    // Another window, or Settings, may have kept something since.
    const next = { ...readTorrentLook(), ...to };
    setLook(next);
    keepTorrentLook(next);
  };
  const [turn, setTurn] = useState(0);
  const onSort = (sort: TorrentSort) => {
    setTurn((n) => n + 1);
    change({ sort });
  };
  const places = useMemo(() => placesOf(torrents), [torrents]);
  const grouped = useGroups(shown, torrents, turn, look, usual, categories);
  const rows = grouped.flatMap((g) =>
    g.torrents.map((t) => ({ key: t.ref.id, ids: [t.ref.id] as const })),
  );

  const [own, setSel] = useState<Selection>(none);
  // Picked by its checkbox, a key or a long-press, so also one alone is a selection, with its bar.
  const [ticked, setTicked] = useState(false);
  // Picked by a right click for its menu, which opens no details.
  const [forMenu, setForMenu] = useState(false);
  const has = useMemo(() => new Set<string>(torrents.map((t) => t.ref.id)), [torrents]);
  const sel = prune(own, (id) => has.has(id));
  const bulk = sel.picked.size > 1 || (ticked && sel.picked.size > 0);
  const clear = () => {
    setTicked(false);
    setSel(none);
  };
  const picking = useSame({
    pick: (key: string, how: How, from?: string) => {
      setForMenu(false);
      setTicked(how !== "plain");
      setSel(choose(sel, rows, key, how, from));
    },
    press: (key: string) => {
      setTicked(true);
      setSel(choose(bulk ? sel : none, rows, key, bulk ? "toggle" : "plain"));
    },
    /** All that are picked go along with one of them. */
    drag: (key: string, data: DataTransfer) => {
      data.effectAllowed = "move";
      const those = sel.picked.has(key) ? chosen.map((t) => t.ref.id) : [key];
      data.setData(DRAGGED, those.join("\n"));
    },
  });
  // What a button that goes had the focus for: Done, the last one removed, or the first one added.
  const page = useRef<HTMLDivElement>(null);
  const settled = `${first} ${torrents.length === 0} ${adding === undefined}`;
  const before = useRef(settled);
  useEffect(() => {
    if (before.current === settled) return;
    before.current = settled;
    focusFromNowhere(
      () => tabStopIn(page.current) ?? page.current?.querySelector<HTMLElement>("[data-add]"),
    );
  }, [settled]);
  const [show, setShow] = useState<string>();
  const everything = () => {
    setChip("all");
    setFind("");
    setNarrowed({});
  };
  const goTo = (id: string) => {
    everything();
    setTicked(false);
    setForMenu(false);
    setSel(choose(none, [{ key: id, ids: [id] }], id, "plain"));
    setShow(id);
  };
  // Only those a row shows are acted on.
  const chosen = shown.filter((t) => sel.picked.has(t.ref.id));
  // The one picked shows beside the list, as in Downloads.
  const one = bulk || forMenu ? undefined : torrents.find((t) => sel.picked.has(t.ref.id));
  const scale = useTextSize() / 14;
  const [area, areaWidth] = useWidth();
  const roomy = areaWidth / scale >= TABLE_ROOM;
  const under = look.under && roomy;
  const [mainBox, mainWidth] = useWidth();
  const mainRoom = mainWidth / scale;
  // Only the person closes them, or a window with no room for both.
  const folds = mainRoom < FILTER_ROOM.least;
  const filters = look.filters ?? areaWidth / scale >= FILTER_ROOM.usual;
  const [listBox, listWidth] = useWidth();
  const room = listWidth / scale;
  const columns = useColumns(torrentTable, room);
  const table = look.table && room >= TABLE_ROOM && !first;
  const list = (
    <TorrentList
      table={
        table
          ? {
              columns: columns as unknown as Columns,
              heads: <ColumnHeads columns={columns} sort={look.sort} onSort={onSort} />,
            }
          : undefined
      }
      open={one?.ref.id}
      under={under}
      groups={grouped}
      rows={rows}
      usual={usual}
      places={places}
      acts={acts}
      picked={sel.picked}
      bulk={bulk}
      chosen={chosen}
      onPick={picking.pick}
      onPress={picking.press}
      onDrag={picking.drag}
      onOnly={(key) => {
        // The one that shows its details already keeps them.
        setForMenu(one?.ref.id !== key);
        setTicked(false);
        setSel(choose(none, rows, key, "plain"));
      }}
      onAll={() => {
        setTicked(true);
        setSel(all(sel, rows));
      }}
      onClear={sel.picked.size > 0 ? clear : undefined}
      show={show}
      onShown={() => setShow(undefined)}
      // What it was narrowed to is another list, read from its top.
      order={`${chip} ${words} ${JSON.stringify(narrowed)} ${look.sort} ${look.groups}`}
    />
  );
  const [tab, setTab] = useState<DetailsTab>("overview");
  // Asked about even where a paste starts at once: any web page can have a link opened.  They wait
  // for the questions, and for a window that is open.
  const from = useWaiting();
  const more = useWaitingCount();
  const held = useHeld();
  // Coming to the page is asking for them.
  useEffect(showWaiting, []);
  const outside = useMemo(
    () => (from === undefined ? undefined : { n: from.n, adding: addingOf(x, from) }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the words of another language don't make it another file
    [from],
  );
  const shownNow = adding ?? (first ? undefined : outside?.adding);
  const closeAdding = () => {
    if (adding) close();
    else if (from) askedAbout(from);
  };
  const added = shownNow ? (
    <AddTorrent
      key={adding ? "own" : outside?.n}
      more={adding ? undefined : { count: more - 1, none: askAboutNone }}
      adding={shownNow}
      onClose={closeAdding}
      onShow={(id) => {
        closeAdding();
        goTo(id);
      }}
    />
  ) : null;
  const dialogs = (
    <>
      {added}
      {dialog}
      {sortingDialog}
      {peersTo ? <PeersAsk t={peersTo} onClose={() => setPeersTo(undefined)} /> : null}
      {limited ? <LimitsAsk ts={limited} onClose={() => setLimited(undefined)} /> : null}
    </>
  );
  const pickedBar = bulk ? (
    <Picked
      ts={chosen}
      count={sel.picked.size}
      hidden={hidden(sel, rows)}
      acts={acts}
      onClear={clear}
    />
  ) : null;
  if (first)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {dialogs}
        <ScreenBar title={x.t("nav.torrents")}>{pickedBar}</ScreenBar>
        <div data-ground="stage" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <FirstVisit waiting={more} />
          {/* Some lines of it always show; what the questions leave no room for scrolls here. */}
          {torrents.length > 0 ? <div className="flex min-h-64 flex-1 flex-col">{list}</div> : null}
        </div>
      </div>
    );
  const main = (
    <div ref={page} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {over ? (
        <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-background/90 text-base font-medium">
          {x.t("torrents.add.drop")}
        </div>
      ) : null}
      {dialogs}
      <ScreenBar title={x.t("nav.torrents")}>
        {torrents.length === 0
          ? null
          : (pickedBar ?? (
              <Bar
                torrents={torrents}
                found={found}
                chip={chip}
                onChip={setChip}
                find={find}
                onFind={setFind}
                acts={acts}
                onAdd={add}
                look={look}
                onLook={change}
                onSort={onSort}
                roomy={roomy}
                table={table}
                narrow={
                  <NarrowButton
                    narrow={narrow}
                    open={filters}
                    onOpen={folds ? undefined : (to) => change({ filters: to })}
                  />
                }
              />
            ))}
      </ScreenBar>
      {held ? (
        <div
          role="status"
          className={cn("flex items-center gap-2 border-b bg-muted/60 py-1.5 text-sm", column)}
        >
          <span className="min-w-0 flex-1">{x.t("torrents.add.waits", { count: more })}</span>
          <Button size="xs" variant="outline" onClick={showWaiting}>
            {x.t("torrents.line.show")}
          </Button>
        </div>
      ) : null}
      {look.offered ? null : <OpensOffer onAnswered={() => change({ offered: true })} />}
      <div ref={mainBox} data-ground="stage" className="flex min-h-0 min-w-0 flex-1">
        {torrents.length > 0 && filters && !folds ? <NarrowColumn narrow={narrow} /> : null}
        <div
          ref={listBox}
          data-column="list"
          data-table={table || undefined}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <NarrowChips
            narrow={narrow}
            className={cn(
              "flex flex-wrap gap-1.5 pt-2",
              table || (filters && !folds) ? "px-4" : column,
            )}
          />
          {torrents.length === 0 ? (
            <div className="grid flex-1 place-content-center justify-items-center gap-2 p-6 pb-20 text-center">
              <Mascot pose="hi" className="h-28" />
              <p className="text-base font-semibold">{x.t("torrents.empty.title")}</p>
              <p className="max-w-[44ch] text-sm text-pretty text-muted-foreground">
                {x.t("torrents.empty.how")}
              </p>
              <Button data-add className="mt-2" onClick={() => void add()}>
                <Plus aria-hidden />
                {x.t("torrents.add.title")}
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-20 text-sm text-muted-foreground">
              <p>{x.t("torrents.empty.filtered")}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  everything();
                  focusFromNowhere(() => tabStopIn(page.current));
                }}
              >
                {x.t("queue.showAll")}
              </Button>
            </div>
          ) : (
            list
          )}
        </div>
      </div>
    </div>
  );
  const details = one ? (
    <TorrentDetails
      key={one.ref.id}
      t={one}
      usual={usual}
      acts={acts}
      tab={tab}
      onTab={setTab}
      under={under}
      onUnder={
        roomy
          ? () => {
              change({ under: !under });
              // It is drawn anew there, and the button with it.
              focusFromNowhere(() => document.querySelector<HTMLElement>("[data-moves-details]"));
            }
          : undefined
      }
      onClose={() => {
        clear();
        focusFromNowhere(() => tabStopIn(page.current));
      }}
    />
  ) : null;
  const label = x.t("torrents.pane.label");
  return (
    <div ref={area} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Split
        label={label}
        back={x.t("pane.backTo", { screen: x.t("nav.torrents") })}
        main={
          // One group always, so the list keeps its place in the tree as the details come and go.
          <ResizablePanelGroup
            orientation="vertical"
            onLayoutChanged={(layout, meta) => {
              const height = layout["details"];
              if (meta.isUserInteraction && height !== undefined) change({ height });
            }}
          >
            <ResizablePanel id="list" minSize="12rem" className="flex min-h-0">
              {main}
            </ResizablePanel>
            {under && details ? (
              <>
                <ResizableHandle aria-label={x.t("torrents.pane.resize")} />
                <ResizablePanel
                  id="details"
                  defaultSize={`${look.height}%`}
                  minSize="10rem"
                  className="flex min-h-0"
                >
                  <TopArea below>
                    <aside
                      data-ground="panel"
                      aria-label={label}
                      className="flex min-w-0 flex-1 flex-col bg-background"
                    >
                      {details}
                    </aside>
                  </TopArea>
                </ResizablePanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        }
        side={under ? null : details}
      />
    </div>
  );
}

const chips = [
  { key: "all" },
  { key: "need", icon: Hand, warn: true },
  { key: "going", icon: Download },
  { key: "share", icon: Upload },
  { key: "done", icon: CheckCircle2 },
] as const;

function Bar({
  torrents,
  found,
  chip,
  onChip,
  find,
  onFind,
  acts,
  onAdd,
  look,
  onLook,
  onSort,
  roomy,
  table,
  narrow,
}: {
  torrents: ReadonlyArray<Torrent>;
  /** Those the words in Find leave, which the chips count. */
  found: ReadonlyArray<Torrent>;
  chip: Chip;
  onChip: (to: Chip) => void;
  find: string;
  onFind: (to: string) => void;
  acts: TorrentActs;
  onAdd: () => Promise<void>;
  look: TorrentLook;
  onLook: (to: Partial<TorrentLook>) => void;
  onSort: (to: TorrentSort) => void;
  /** Whether there is room for the table. */
  roomy: boolean;
  /** Whether it shows, whose headings order it. */
  table: boolean;
  /** The button of the filters. */
  narrow: ReactNode;
}) {
  const x = useText();
  const count = (k: Chip) =>
    k === "all" ? found.length : found.filter((t) => chipOf(t) === k).length;
  const options: ReadonlyArray<ChipOption<Chip>> = chips.map((c) => ({
    ...c,
    label: x.t(`torrents.chip.${c.key}`),
    count: count(c.key),
    unit: x.t("torrents.chip.unit", { count: count(c.key) }),
  }));
  const [ref, short] = useShort(options.map((o) => `${o.label} ${o.count}`).join());
  // What goes on, shared ones too, or else what is paused, all of it in one press.
  const all = offeredOn(torrents, "pause")
    ? "pause"
    : torrents.some((t) => t.state === "paused")
      ? "resume"
      : undefined;
  const those = all === "resume" ? torrents.filter((t) => t.state === "paused") : torrents;
  const words = all && x.t(`torrents.${all}All`);
  return (
    <div ref={ref} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <Hinted
        hint={x.t("torrents.add.hintHere")}
        keys="Mod+V"
        render={
          <Button
            size="sm"
            className="shrink-0"
            aria-label={x.t("torrents.add.title")}
            onClick={() => void onAdd()}
          />
        }
      >
        <Plus aria-hidden />
        <span className="@max-3xl/bar:hidden">{x.t("torrents.add.title")}</span>
      </Hinted>
      <Chips
        label={x.t("torrents.chip.label")}
        picked={chip}
        onPick={onChip}
        short={short}
        options={options}
      />
      {/* As wide as it needs at least, or it would lie over the chips before they shorten. */}
      <div className="ms-auto flex min-w-min flex-[1_1_min-content] items-center justify-end gap-2">
        <FindBox
          value={find}
          onChange={onFind}
          placeholder={x.t("torrents.find")}
          label={x.t("torrents.findLabel")}
          className="max-w-56 min-w-24 flex-1"
          cover="@max-lg/bar:inset-x-2 @max-lg/bar:inset-y-1.5 @max-lg/bar:ms-(--clear-start) @max-lg/bar:me-(--clear-end)"
        />
        {narrow}
        <Orders look={look} onLook={onLook} onSort={onSort} table={table} />
        {roomy ? (
          <ToggleGroup
            value={[look.table ? "table" : "cards"]}
            onValueChange={(v) => v[0] && onLook({ table: v[0] === "table" })}
            size="sm"
            variant="outline"
            spacing={0}
            aria-label={x.t("queue.view")}
            className="shrink-0"
          >
            {(
              [
                ["cards", Rows3],
                ["table", Table2],
              ] as const
            ).map(([key, Icon]) => (
              <Hinted
                key={key}
                hint={x.t(`queue.viewAs.${key}`)}
                render={<ToggleGroupItem value={key} aria-label={x.t(`queue.viewAs.${key}`)} />}
              >
                <Icon aria-hidden />
              </Hinted>
            ))}
          </ToggleGroup>
        ) : null}
        {all && words ? (
          <Hinted
            hint={words}
            render={
              <WorkingButton
                key={all}
                size="icon"
                variant="outline"
                aria-label={words}
                press={() => acts.run(those, all)}
              />
            }
          >
            <ActionIcon code={all} />
          </Hinted>
        ) : null}
      </div>
    </div>
  );
}

/** What they are ordered by, of a table how it comes alone, as its headings do the rest, and whether they stand in groups. */
function Orders({
  look,
  onLook,
  onSort,
  table,
}: {
  look: TorrentLook;
  onLook: (to: Partial<TorrentLook>) => void;
  onSort: (to: TorrentSort) => void;
  table: boolean;
}) {
  const x = useText();
  const go = useGo();
  const label = x.t("torrents.order.label");
  return (
    <DropdownMenu>
      <Hinted
        hint={label}
        render={
          <DropdownMenuTrigger
            render={<Button variant="outline" size="icon" aria-label={label} />}
          />
        }
      >
        <ArrowDownUp aria-hidden />
      </Hinted>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        <DropdownMenuRadioGroup value={look.sort}>
          <DropdownMenuLabel>{x.t("torrents.order.by")}</DropdownMenuLabel>
          {(table ? cardSorts.slice(0, 1) : cardSorts).map((s) => (
            // Pressed again, it is taken anew, as the speeds are by then.
            <DropdownMenuRadioItem key={s} closeOnClick value={s} onClick={() => onSort(s)}>
              {x.t(`torrents.order.${s}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={look.groups}
          onValueChange={(v) => onLook({ groups: v as TorrentLook["groups"] })}
        >
          <DropdownMenuLabel>{x.t("torrents.order.groups")}</DropdownMenuLabel>
          {groupings.map((g) => (
            <DropdownMenuRadioItem key={g} closeOnClick value={g}>
              {x.t(`torrents.order.${g}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => go("settings", { settings: "torrents" })}>
          <Settings aria-hidden />
          {x.t("torrents.settings")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the picked ones offer, in the chips' place. */
function Picked({
  ts,
  count,
  hidden,
  acts,
  onClear,
}: {
  ts: ReadonlyArray<Torrent>;
  count: number;
  hidden: number;
  acts: TorrentActs;
  onClear: () => void;
}) {
  const x = useText();
  const shown = ["pause", "resume", "stop_sharing", "remove_torrent"].flatMap(
    (code) => offeredOn(ts, code) ?? [],
  );
  return (
    <div
      role="toolbar"
      aria-label={x.t("torrents.selection")}
      onKeyDownCapture={(e) => {
        // From the menu, which is in its tree but not in it, Escape closes that alone.
        if (e.key !== "Escape" || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        onClear();
      }}
      className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm"
    >
      <Hinted
        hint={x.t("queue.deselectHint")}
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("queue.deselect")}
            onClick={onClear}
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
      {shown.map((a) => (
        <WorkingButton
          key={a.action.code}
          size="sm"
          variant="outline"
          press={() => acts.run(ts, a.action.code)}
        >
          {labelOn(x, ts, a)}
        </WorkingButton>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="outline" className="ms-auto" />}>
          {x.t("queue.moreActions")}
        </DropdownMenuTrigger>
        <TorrentMenu ts={ts} acts={acts} />
      </DropdownMenu>
    </div>
  );
}
