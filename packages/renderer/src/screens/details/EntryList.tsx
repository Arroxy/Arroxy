// Which videos of a list to download: the playlist chooser's list. A
// checklist under DESIGN.md's list rules where the ticks are the answer:
// every video starts ticked but the ones you have, and so does the rest of
// the list not listed yet, which one last row stands for, pinned to the
// list's foot with List more and List all. A row shows, at every width, its
// picture with its length, its title, and under it why the filters leave it
// out, else its date and, where the list mixes makers, who made it (Mixes
// and playlists of several channels do), after why it isn't ticked, that
// a pasted link stands for it or where the file of one you have is, which a
// button opens and another shows in its folder. A click, Space or Enter turns a
// row; Shift-click turns every row from the last click to it as the clicked
// one turns, and Shift with an arrow carries the state of the row focus
// leaves onto the rows it passes. Find looks only in what is listed and says
// so. A row the filters would leave out shows why and can't be ticked, as
// the filters win over a pick. TanStack Table holds the rows and the find
// filter; TanStack Virtual draws only the rows in view, and the
// focused one, so the list keeps its Tab stop. The ticks' rules are
// view/ticks.ts's. Order only shows the rows so: a date order lists the
// whole list first, so it is true, and the download order stays Settings'
// Only the first… and Positions… list as far as they reach before
// they tick. Above the list, the profile: one for all of them, the
// download's own, or a different one for some, where a row ticked, given a
// profile or turned away by the download's has a profile menu, Show filters the rows by profile and Set profile gives the
// ticked rows shown one; the rest not listed yet takes the download's.
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ColumnDef,
  columnFilteringFeature,
  createFilteredRowModel,
  filterFn_equals,
  filterFn_includesString,
  globalFilteringFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDownUp,
  ArrowRightLeft,
  CheckCheck,
  ChevronDown,
  ChevronsDown,
  Funnel,
  Hash,
  ListChecks,
  ListEnd,
  ListOrdered,
  ListTree,
  Rows3,
  Search,
  Square,
  SquareCheck,
  Tags,
  UserRoundPen,
  X,
} from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { folderOf, OneLine } from "@/components/coded";
import { Button } from "@/components/ui/button";
import { Checkbox, CheckMark } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ProfileSwitcher } from "@/screens/profiles/ProfileSwitcher";
import { profileName, profileNameOf, shownProfilesOf } from "@/view/profile";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ListGrid, rowKeyOf, useListRow } from "@/components/list-grid";
import { keysText } from "@/components/shortcut";
import { Hinted, isCut } from "@/components/hint";
import { keysOf, useArea, useCommand } from "@/commands/dispatch";
import { PaneArea } from "@/components/pane";
import { usePicture } from "@/components/task-bits";
import { type Coded, useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type Action,
  type Listed,
  type Plan,
  useListed,
  // oxlint-disable-next-line no-restricted-imports -- the list here reads it, its rows never
  useStore as useStoreInList,
} from "@/store";
import { useAct } from "@/view/action";
import { sameRow } from "@/view/sameRow";
import { slotOf, slotValue } from "@/view/slots";
import { choiceName } from "@/view/value";
import type { questionOf } from "@/view/task";
import {
  type Given,
  type Rest,
  type TickRow,
  type Ticks,
  answerOf,
  countOf,
  fresh,
  invert,
  isTicked,
  hadOrPasted,
  untickedByYou,
  onlyFirst,
  profilesOf,
  rest,
  reset,
  restCapped,
  restCountOf,
  restTicked,
  tickedHidden,
  turn,
  untouched,
} from "@/view/ticks";

type EntriesPrompt = Extract<
  NonNullable<ReturnType<typeof questionOf>>["prompts"][number],
  { _tag: "entries" }
>;
/** What a draft answer keeps under each profile it gives entries, as the core judges it. */
export type Screened = NonNullable<Plan["planned"][number]["screened"]>;

/**
 * A listed entry: `why` it is turned away, in its catalog's words, by the
 * profile it is given, as the core judged the draft, else by the
 * download's; `turnedAway`, whether the download's profile turns it away.
 */
type Entry = Omit<Listed, "had" | "out" | "preselected" | "unsaid"> &
  TickRow & {
    readonly why:
      | { readonly kind: "turned_away" | "draft_turned_away"; readonly code: Coded }
      | undefined;
    readonly turnedAway: boolean;
    /** The filters that can't judge it, as its site doesn't say what they read, so it stays in. */
    readonly unsaid: Listed["unsaid"];
    /** In a paste, the number of another ticked link that downloads it alone, which the core marks (`pastedAs`). */
    readonly pastedBy: number | undefined;
  };

/** One for all of them, or a different profile for some. */
type Profiles = "one" | "some";
/** What the list starts from when drawn again: its ticks, and the profiles. */
type ListState = { readonly ticks: Ticks; readonly profiles: Profiles; readonly given: Given };

/** What the list gives the answer: its slots' values, how many it downloads, and where it starts again. */
export type EntriesPick = {
  /** The `keep` slot's value; absent while untouched, so the core's preselection stands. */
  readonly value: unknown;
  readonly again: ReadonlyArray<string> | undefined;
  /**
   * The `profiles` slot's value: entries given a profile other than the
   * download's, ticked or not, since another profile may keep one the
   * download's turns away.
   */
  readonly profiles: ReturnType<typeof profilesOf> | undefined;
  /** A different profile for some is picked, so the answer's count goes by profile. */
  readonly some: boolean;
  /** Every entry the answer keeps, when it can be counted. */
  readonly count: number | undefined;
  readonly state: ListState;
};

/** The list's listing actions the core composed: List more, List all, Stop listing, List again. */
export type Looks = {
  readonly more?: Action | undefined;
  readonly all?: Action | undefined;
  readonly stop?: Action | undefined;
  readonly again?: Action | undefined;
};

const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: { includesString: filterFn_includesString, equals: filterFn_equals },
});
/** The download's own profile, as Show and a row's menu name it: no profile key can be it. */
const own: unique symbol = Symbol("own");
/** A row's profile: a key, or the download's own. */
type ProfileKey = string | typeof own;
/** Show's "all", which no profile is. */
const all: unique symbol = Symbol("all");
// The columns find and Show read; the rows draw themselves.
const columnsOf = (
  profileOf: (e: Entry) => ProfileKey,
): ReadonlyArray<ColumnDef<typeof features, Entry>> => [
  { id: "title", accessorFn: (e) => e.title ?? "" },
  { id: "profile", accessorFn: profileOf, filterFn: "equals", enableGlobalFilter: false },
];
/** A row's height in px: 44, or what its two lines need in larger words. */
const useRowHeight = () => {
  const { textSize, zoom } = useStoreInList().prefs;
  // The lines are 1.25 and 1 rem of words at 14 px, with a quarter rem over and under them.
  return Math.ceil(0.16 * zoom * Math.max(2.75, 0.5 + 2.25 * (textSize / 14)));
};

// A joined toggle's half that shrinks with its track, its words wrapping.
const shrinks = "h-auto min-h-7 min-w-0 shrink py-1 whitespace-normal";

/** The nearest ancestor that scrolls, which the list reads the room it has from. */
const scrollHostOf = (el: HTMLElement) => {
  for (let up = el.parentElement; up; up = up.parentElement)
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return undefined;
};

/** How the rows show: as the site lists them, or by date. */
type Order = "list" | "newest" | "oldest";
/** An entry's date: the listing's, which the prompt's `dated` reads, else its item's. */
const dateOf = (e: Entry) => e.numbers.date?.day ?? e.catalog?.date;
/** The entries by date, a day's by its count, those without one last; as listed otherwise. */
const orderOf = (entries: ReadonlyArray<Entry>, order: Order): ReadonlyArray<Entry> => {
  if (order === "list") return entries;
  const sign = order === "newest" ? -1 : 1;
  const key = (e: Entry) => [dateOf(e), e.numbers.date?.count ?? 0] as const;
  return [...entries].sort((a, b) => {
    const [[da, ca], [db, cb]] = [key(a), key(b)];
    if (da === undefined || db === undefined) return da === db ? 0 : da === undefined ? 1 : -1;
    return (da === db ? ca - cb : da < db ? -1 : 1) * sign;
  });
};

/** What Only the first… takes first, by the order shown. */
type FirstIs = "first" | "newest" | "oldest";

/** A profile a row may take, and its name. */
type Choice = { readonly key: ProfileKey; readonly name: string };
/** A profile key as text, for a React key and a form value: never empty, which reads as none. */
const keyText = (k: ProfileKey) => (k === own ? "own" : `:${k}`);

const none: ReadonlyArray<Entry> = [];

/** A tick that may reach past what is listed: the first `n` you don't have, or positions `from` to `to`. */
type Reach =
  | { readonly kind: "first"; readonly n: number }
  | { readonly kind: "range"; readonly from: number; readonly to: number };

export function EntryList({
  p,
  start,
  onPick,
  looks,
  onLook,
  listTo,
  lookBusy,
  base,
  onBase,
  onBar,
  screened,
}: {
  p: EntriesPrompt;
  /** The list was pasted: One for all's profile is the add bar's, not the pane's. */
  onBar?: boolean | undefined;
  /** The core's judgment of the answer as picked: each entry it judges otherwise than its record says, by a profile given or a choice changed, and which entries the preselection then keeps. */
  screened: Screened | undefined;
  /** The profile every entry takes unless given another, the download's or the one picked for all of them: a key; none until the core has named the download's. */
  base: string | undefined;
  /** One for all of them: the profile every entry the answer keeps takes, which the download's own stays beside. */
  onBase: (profile: string) => void;
  /** What was picked before the details last closed; else the preselection. */
  start: EntriesPick | undefined;
  onPick: (p: EntriesPick) => void;
  looks: Looks;
  onLook: (a: Action) => void;
  /** List more, up to `to` entries listed. */
  listTo: (to: number) => void;
  /** The core hasn't taken the last listing action yet, so a second would list nothing more. */
  lookBusy: boolean;
}) {
  const x = useText();
  // `listed` is every row, `coming` a long list's first ones, shown until the rest are in.
  const { listed, coming } = useListed(p.listed.of);
  const loading = listed === undefined;
  const [profiles, setProfiles] = useState<Profiles>(start?.state.profiles ?? "one");
  const [given, setGiven] = useState<Given>(start?.state.given ?? new Map());
  const some = profiles === "some";
  const verdicts = useMemo(
    () => new Map(screened?.entries.map((v) => [v.entry as string, v])),
    [screened],
  );
  // Which entries the preselection keeps once some are given a profile, as
  // the core judges it, a place of the how many at a time; else each
  // listed record says.
  const preselected = useMemo(
    () => (screened?.preselected === undefined ? undefined : new Set<string>(screened.preselected)),
    [screened],
  );
  // An entry reads as the answer judges it, once the core has.
  const entries = useMemo(
    (): ReadonlyArray<Entry> =>
      (listed ?? coming ?? []).map((e) => {
        const id = (e.ref as { entry: string }).entry;
        const v = verdicts.get(id);
        return {
          ...e,
          id,
          preselected: preselected ? preselected.has(id) : e.preselected === true,
          had: v ? v.had === true : e.had === true,
          pasted: e.pastedAs !== undefined,
          pastedBy: e.pastedAs === undefined ? undefined : e.pastedAs.input + 1,
          out: v ? v.out !== undefined : e.out !== undefined,
          why: v
            ? v.out && { kind: "draft_turned_away" as const, code: v.out }
            : e.out && { kind: "turned_away" as const, code: e.out },
          turnedAway: e.out !== undefined,
          unsaid: v ? v.unsaid : e.unsaid,
        };
      }),
    [listed, coming, verdicts, preselected],
  );
  const [order, setOrder] = useState<Order>("list");
  const ordered = useMemo(() => orderOf(entries, order), [entries, order]);
  const [ticks, setTicks] = useState<Ticks>(start?.state.ticks ?? untouched);
  const s = useStoreInList();
  const offered = shownProfilesOf(s.profiles);
  /** A row's profile, as Show and its menu name it. */
  const profileOf = useCallback(
    (e: Entry) => {
      const g = given.get(e.id);
      return g === undefined || g === base ? own : g;
    },
    [given, base],
  );
  const columns = useMemo(() => columnsOf(profileOf), [profileOf]);
  const [show, setShow] = useState<ProfileKey>();
  // The rest of the list, while some isn't listed; the core says whether
  // its preselection takes it, which a how many that stops within what is
  // listed doesn't, and how many of it at most.
  const more = p.more || p.listing === true;
  const restOf = useMemo((): Rest | undefined => {
    if (!more) return undefined;
    const pre = screened?.preselected ? screened : p;
    return {
      count: p.total === undefined ? undefined : Math.max(0, p.total - p.listed.count),
      preselected: pre.preselectsRest === true,
      ...(pre.preselectsRestUpTo === undefined ? {} : { upTo: pre.preselectsRestUpTo }),
    };
  }, [more, p, screened]);
  // The rest takes the download's profile, so Show of another hides its row.
  const restShown = restOf !== undefined && !(some && show !== undefined && show !== own);
  // Counted and answered only once every row is known.
  const known = loading ? none : entries;
  const count = countOf(ticks, known, restOf);
  const answer = answerOf(ticks, known, restOf);
  const toSend = some ? profilesOf(known, given, base) : [];
  // The answer follows the ticks, the profiles and the rows listed meanwhile.
  const said = JSON.stringify([answer, count.total, toSend, profiles, [...given]]);
  useEffect(() => {
    // Until every entry is in, none counts (`known`), so a touched list's answer would read
    // "none", which a held question saves over the picks it was reopened with.
    if (loading && answer !== undefined) return;
    onPick({
      value: answer?.keep,
      again: answer?.again,
      profiles: toSend.length ? toSend : undefined,
      some,
      count: count.total,
      state: { ticks, profiles, given },
    });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `said` stands for what it sends
  }, [said]);
  const [find, setFind] = useState("");
  const [findFocused, setFindFocused] = useState(false);
  const table = useTable({
    features,
    columns: columns as ColumnDef<typeof features, Entry>[],
    data: ordered as Entry[],
    getRowId: (e) => e.id,
    globalFilterFn: "includesString",
    state: {
      globalFilter: find,
      columnFilters: some && show !== undefined ? [{ id: "profile", value: show }] : [],
    },
  });
  const shown = table.getRowModel().rows;
  // A list whose entries come from more than one maker names each row's,
  // as a Mix or a playlist of several channels does; one maker's list
  // doesn't repeat it on every row.
  const channels = useMemo(() => new Set(entries.flatMap((e) => e.by ?? [])).size > 1, [entries]);
  // The rows in order, the rest's last: a row the filters leave out stands for no entry.
  const rows = useMemo(
    () => [
      ...shown.map((r) => ({ key: r.id, ids: r.original.out ? [] : [r.id] })),
      ...(restShown ? [{ key: rest, ids: [rest] }] : []),
    ],
    [shown, restShown],
  );
  const on = (key: string) =>
    key === rest
      ? restTicked(ticks, restOf)
      : isTicked(
          ticks,
          entries.find((e) => e.id === key)!,
          restOf,
        );
  // Never from a long list's first rows, which Tick all would take for every one.
  const set = (t: Ticks) => {
    if (!loading) setTicks(t);
  };
  // A date order, Only the first… or Positions… reaching past what is
  // listed: once the listing is idle, List all lists the whole list for a
  // date order, once per pick of it, so Stop listing stops it; List more
  // lists up to where a tick reaches, at least a page at a time while Only
  // the first finds too few you don't have, then it ticks what is listed by
  // then, saying so when that is fewer than asked. `sent` is how many were
  // listed at the last List more, so one that lists nothing ends it.
  const [strip, setStrip] = useState<"first" | "range">();
  const [reach, setReach] = useState<Reach>();
  const [short, setShort] = useState<number>();
  const [wantAll, setWantAll] = useState(false);
  const sent = useRef<number>(undefined);
  const listedCount = p.listed.count;
  useEffect(() => {
    // The core's listing and its records come in first.
    if (lookBusy || p.listing || entries.length < listedCount) return;
    if (wantAll) {
      setWantAll(false);
      if (more && looks.all && !p.failed) return onLook(looks.all);
    }
    if (!reach) return;
    const can = more && looks.more !== undefined && !p.failed && sent.current !== listedCount;
    const page = slotValue(looks.more, looks.more && slotOf(looks.more, "to"));
    const list = (to: number) => {
      sent.current = listedCount;
      listTo(to);
    };
    const asked = reach.kind === "first" ? reach.n : reach.to - reach.from + 1;
    let got: number;
    if (reach.kind === "first") {
      const missing = reach.n - fresh(ordered);
      // At least a page: where you have most, each round finds fewer.
      if (missing > 0 && can)
        return list(Math.max(listedCount + missing, typeof page === "number" ? page : 0));
      setTicks(onlyFirst(ordered, reach.n));
      got = Math.min(reach.n, fresh(ordered));
    } else {
      if (listedCount < reach.to && can) return list(reach.to);
      const ids = entries.flatMap((e) =>
        e.position >= reach.from && e.position <= reach.to ? [e.id] : [],
      );
      setTicks((t) => turn(t, entries, ids, true, restOf));
      got = ids.length;
    }
    sent.current = undefined;
    setReach(undefined);
    // Fewer than asked: the strip stays, saying so.
    if (got < asked) return setShort(got);
    setStrip(undefined);
    // Ticked: on to the list, to see what it ticked.
    listRef.current?.querySelector<HTMLElement>("[data-key][tabindex='0']")?.focus();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- what it reads changes with these
  }, [reach, wantAll, lookBusy, p.listing, entries, listedCount]);
  const [anchor, setAnchor] = useState<string>();
  // A click or Space turns the row; Shift-click turns every row from the last
  // click as the clicked one turns; Shift with an arrow carries the state of
  // the row focus left (`from`) onto every row it passes.
  const pick = (key: string, how: "toggle" | "range" | "plain", from?: string) => {
    if (!rows.find((r) => r.key === key)?.ids.length) {
      // A row its profile turns away can still be given another: a pick goes to that menu.
      const menu = listRef.current?.querySelector<HTMLElement>(
        `[data-key="${CSS.escape(key)}"] [role=combobox]`,
      );
      menu?.focus();
      return;
    }
    if (how !== "range") {
      setAnchor(key);
      return set(turn(ticks, entries, [key], !on(key), restOf));
    }
    const start = from ?? anchor ?? key;
    const a = rows.findIndex((r) => r.key === start);
    const b = rows.findIndex((r) => r.key === key);
    const [i, j] = a < b ? [a, b] : [b, a];
    const value = from === undefined ? !on(key) : on(from);
    set(
      turn(
        ticks,
        entries,
        rows.slice(Math.max(0, i), j + 1).flatMap((r) => r.ids),
        value,
        restOf,
      ),
    );
  };
  const act = useAct();
  const tickable = shown.filter((r) => !r.original.out);
  const showing = some && show !== undefined;
  const filtered = find !== "" || showing;
  const hiddenTicked = filtered
    ? tickedHidden(
        ticks,
        entries,
        tickable.map((r) => r.original),
        restOf,
        restShown,
      )
    : 0;
  // Tick all and Untick all act on the rows Find and Show leave, never on the
  // rest; with neither, on every row, the rest included.
  const tickAll = (value: boolean) =>
    filtered
      ? set(
          turn(
            ticks,
            entries,
            tickable.flatMap((r) => (value && hadOrPasted(r.original) ? [] : [r.id])),
            value,
            restOf,
          ),
        )
      : set(reset(value, entries));
  // Invert turns the rows Tick all would act on: the shown ones with a filter on, else every row and the rest.
  const inverted = filtered
    ? tickable.map((r) => r.id)
    : [...entries.map((e) => e.id), ...(restOf ? [rest] : [])];
  const canInvert =
    (!filtered && restOf !== undefined) || tickable.some((r) => !hadOrPasted(r.original));
  const allOn =
    tickable.every((r) => hadOrPasted(r.original) || isTicked(ticks, r.original, restOf)) &&
    (filtered || !restOf || (restTicked(ticks, restOf) && !restCapped(ticks, restOf)));
  // Gives these rows a profile; the download's own takes them back.
  const give = (ids: ReadonlyArray<string>, key: ProfileKey) =>
    setGiven((g) => {
      const n = new Map(g);
      for (const id of ids)
        if (key === own || key === base) n.delete(id);
        else n.set(id, key);
      return n;
    });
  // What a row does, the same functions at every draw, so a scroll draws only the rows it brings.
  const now = useRef({ pick, act, give });
  now.current = { pick, act, give };
  const [does] = useState(() => ({
    pick: (key: string, how: "toggle" | "range") => now.current.pick(key, how),
    act: (a: Action) => void now.current.act(a),
    give: (id: string, key: ProfileKey) => now.current.give([id], key),
  }));
  const shownTicked = tickable.filter((r) => isTicked(ticks, r.original, restOf));
  // The profiles a row may take: the download's first, then each other one offered.
  const choices: ReadonlyArray<Choice> = [
    { key: own, name: base === undefined ? "" : profileNameOf(x.t, s.profiles, base) },
    ...offered.flatMap((q) =>
      q.ref.key === base ? [] : [{ key: q.ref.key, name: profileName(x.t, q) }],
    ),
  ];
  // What Show offers: every profile a row takes, by the choices' order.
  const inUse = new Set(entries.map(profileOf));
  const showable = choices.filter((c) => inUse.has(c.key) || c.key === show);
  const anyOn = count.listed > 0 || count.rest || count.unlisted > 0;
  // Every row on, those you have too, which `allOn` leaves out.
  const everyOn = allOn && tickable.every((r) => isTicked(ticks, r.original, restOf));
  // What Untick all would act on: the rows shown with a filter on, else every row.
  const anyShownOn = filtered ? shownTicked.length > 0 : anyOn;
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  const scroller = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The row focus is on opens its file from the key, as in Downloads. Its folder has only a
  // button: Downloads' key for that is Download's here, which works on a row too.
  const focusedOpen = () => {
    const at = document.activeElement;
    const key = at && listRef.current?.contains(at) ? rowKeyOf(at) : undefined;
    return fileAction(shown.find((r) => r.id === key)?.original, "open_file");
  };
  useCommand("row.open", () => void act(focusedOpen()!), {
    area: useArea("list", listRef),
    enabled: () => focusedOpen() !== undefined,
  });
  const findRef = useRef<HTMLInputElement>(null);
  const tickRef = useRef<HTMLButtonElement>(null);
  const rowHeight = useRowHeight();
  // The least the list keeps of its pane, whatever else the pane holds: a few rows and the rest row.
  const leastRoom = rowHeight * 5;
  const v = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    getItemKey: (i) => shown[i]!.id,
    overscan: 8,
    rangeExtractor: (range) => {
      const at = shown.findIndex((r) => r.id === focusAt);
      const drawn = defaultRangeExtractor(range);
      return at < 0 || drawn.includes(at) ? drawn : [...drawn, at].sort((a, b) => a - b);
    },
  });
  useLayoutEffect(() => v.measure(), [v, rowHeight]);
  // The list takes the room its pane leaves after everything else in it, and
  // scrolls inside it; a shorter list takes only its rows, so what is spare
  // lies after it, never between it and the choices below. Those are longer
  // than any pane (`data-long`), so the list leaves room for their top alone.
  const [room, setRoom] = useState<number>();
  const drawn = !loading || coming !== undefined;
  useLayoutEffect(() => {
    const list = listRef.current;
    const host = list && scrollHostOf(list);
    if (!list || !host) return;
    // What the host holds is as tall as its children together, not as the host.
    const fit = () => {
      const long = host.querySelector<HTMLElement>("[data-long]")?.offsetHeight ?? 0;
      const held =
        [...host.children].reduce((n, c) => n + (c as HTMLElement).offsetHeight, 0) -
        Math.max(0, long - rowHeight * 3);
      const next = Math.max(leastRoom, host.clientHeight - (held - list.offsetHeight));
      setRoom((was) => (was === next ? was : next));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(host);
    for (const child of host.children) watch.observe(child);
    return () => watch.disconnect();
  }, [drawn, leastRoom, rowHeight]);
  const of = p.total ?? (restOf ? undefined : listedCount);
  const tickedWords =
    count.total === undefined
      ? x.t("chooser.tickedWithRest", { count: count.listed, of: listedCount })
      : of === undefined
        ? x.t("chooser.ticked", { count: count.total })
        : x.t("chooser.tickedOf", { count: count.total, of });
  const hadWords = p.had
    ? count.again
      ? x.t("chooser.hadAgain", { count: p.had, again: count.again })
      : x.t("chooser.had", { count: p.had })
    : undefined;
  const hiddenWords = hiddenTicked
    ? x.t(
        find && showing
          ? "chooser.hiddenByBoth"
          : find
            ? "chooser.hiddenByFind"
            : "chooser.hiddenByProfile",
        { count: hiddenTicked },
      )
    : undefined;
  // What follows the count, quieter: what you have, and what Find or Show hides.
  const after = x.joined([hadWords, hiddenWords]);
  const listOrder =
    p.list.kind === "playlist"
      ? x.t("chooser.playlistOrder")
      : p.list.kind === "mix"
        ? x.t("chooser.mixOrder")
        : p.list.newestFirst
          ? x.t("chooser.listedNewest")
          : x.t("chooser.listed");
  // What "first" means in the order shown.
  const firstIs: FirstIs = order === "list" ? (p.list.newestFirst ? "newest" : "first") : order;
  const titles = useMemo(() => new Map(entries.map((e) => [e.id, e.title])), [entries]);
  const titleOf = useCallback((key: string) => titles.get(key), [titles]);
  // Find's key works anywhere in the pane the list is in, its footer and
  // Choices included, but a field; outside a pane, in the list's own area.
  const rootRef = useRef<HTMLDivElement>(null);
  const paneArea = useContext(PaneArea);
  const ownArea = useArea("pane", rootRef);
  useCommand("pane.find", () => findRef.current?.focus(), { area: paneArea ?? ownArea });
  // How many List more lists: its page, or what is left when fewer are.
  // Without the list's count it says no number, since the page may run
  // past the list's end.
  const pageMore = (() => {
    const to = looks.more && slotValue(looks.more, slotOf(looks.more, "to"));
    if (typeof to !== "number" || restOf?.count === undefined) return undefined;
    return Math.min(Math.max(0, to - listedCount), restOf.count);
  })();
  return (
    <div
      ref={rootRef}
      data-commands={paneArea ? undefined : "pane"}
      className="flex flex-col gap-2"
    >
      <ProfileSection
        profiles={profiles}
        onProfiles={(v) => {
          setProfiles(v);
          setShow(undefined);
        }}
        base={base}
        onBase={onBase}
        onBar={onBar === true}
        downloads={count.total || undefined}
        loading={loading}
      />
      <h3 className="sr-only">{x.t("question.entries", { entryWord: p.list.entryWord })}</h3>
      {!drawn ? (
        <div className="flex flex-col gap-2 rounded-lg border p-3" aria-busy>
          {[0, 1, 2].map((k) => (
            <Skeleton key={k} className="h-4 rounded-md" />
          ))}
        </div>
      ) : (
        // While the rest is still coming, the first rows can be scrolled, not acted on.
        <>
          <div className="flex items-center gap-2 ps-3 text-xs text-muted-foreground">
            <Checkbox
              disabled={loading}
              checked={anyOn && everyOn}
              indeterminate={anyOn && !everyOn}
              // A press with only those you have left unticked unticks the rest.
              onCheckedChange={() => tickAll(!(allOn && anyOn))}
              aria-label={x.t("chooser.tickAll", { entryWord: p.list.entryWord })}
            />
            <span aria-live="polite">
              {loading ? <Spinner className="size-3" /> : tickedWords}
              {after && !loading ? ` · ${after}` : null}
            </span>
          </div>
          {/* In less room the menus wrap under Find rather than squeeze it. */}
          <div
            className="@container/menus flex flex-wrap items-center gap-2 inert:opacity-50"
            inert={loading}
          >
            <InputGroup className="h-8 min-w-40 flex-1">
              <InputGroupAddon>
                <Search aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                ref={findRef}
                type="search"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                onFocus={() => setFindFocused(true)}
                onBlur={() => setFindFocused(false)}
                placeholder={x.t("question.find")}
                aria-label={x.t("question.find")}
                aria-keyshortcuts={keysOf("pane.find")}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && find) {
                    // A find clears first; the pane closes on the next Escape.
                    e.preventDefault();
                    e.stopPropagation();
                    setFind("");
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    // Where the list was left, or a find's first match.
                    const key = find ? rows[0]?.key : undefined;
                    const to = () =>
                      listRef.current?.querySelector<HTMLElement>(
                        key === undefined
                          ? "[data-key][tabindex='0']"
                          : `[data-key="${CSS.escape(key)}"]`,
                      );
                    if (to()) return to()?.focus();
                    // A long find's first match is drawn a frame after the list is back at its top.
                    v.scrollToIndex(0);
                    requestAnimationFrame(() => to()?.focus());
                  }
                }}
              />
              {find || findFocused ? null : (
                <InputGroupAddon align="inline-end">
                  <Kbd>{keysText(keysOf("pane.find"))}</Kbd>
                </InputGroupAddon>
              )}
            </InputGroup>
            {/* The menus wrap as one, so none is left alone on a line of its own; in the narrowest pane their icons give way so they fit one line. */}
            <div className="flex flex-wrap items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button ref={tickRef} size="sm" variant="outline" />}>
                  <ListChecks aria-hidden className="@max-xs/menus:hidden" />
                  {x.t("chooser.tick")}
                  <ChevronDown aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto">
                  <DropdownMenuItem disabled={allOn} onClick={() => tickAll(true)}>
                    <SquareCheck aria-hidden />
                    {filtered
                      ? x.t("chooser.tickShown", { count: tickable.length })
                      : x.t("chooser.tickAllButHad")}
                    <DropdownMenuShortcut>{keysText(keysOf("list.all"))}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!anyShownOn} onClick={() => tickAll(false)}>
                    <Square aria-hidden />
                    {filtered
                      ? x.t("chooser.untickShown", { count: tickable.length })
                      : x.t("chooser.untickAll")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!canInvert}
                    onClick={() => set(invert(ticks, entries, inverted, restOf))}
                  >
                    <ArrowRightLeft aria-hidden />
                    {filtered
                      ? x.t("chooser.invertShown", { count: tickable.length })
                      : x.t("chooser.invert")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setStrip("first")}>
                    <ListOrdered aria-hidden />
                    {firstIs === "newest"
                      ? x.t("chooser.onlyNewest")
                      : firstIs === "oldest"
                        ? x.t("chooser.onlyOldest")
                        : x.t("chooser.onlyFirst")}
                  </DropdownMenuItem>
                  {p.positions ? (
                    <DropdownMenuItem onClick={() => setStrip("range")}>
                      <Hash aria-hidden />
                      {x.t("chooser.positions")}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={x.t("chooser.orderIs", {
                        order:
                          order === "list"
                            ? listOrder
                            : order === "newest"
                              ? x.t("chooser.newestFirst")
                              : x.t("chooser.oldestFirst"),
                      })}
                    />
                  }
                >
                  <ArrowDownUp aria-hidden className="@max-xs/menus:hidden" />
                  {order === "list"
                    ? listOrder
                    : order === "newest"
                      ? x.t("chooser.newestFirst")
                      : x.t("chooser.oldestFirst")}
                  <ChevronDown aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{x.t("chooser.order")}</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={order}
                      onValueChange={(v: Order) => {
                        setOrder(v);
                        // A date order covers the whole list: it lists the rest first.
                        setWantAll(v !== "list");
                      }}
                    >
                      <DropdownMenuRadioItem closeOnClick value="list">
                        {listOrder}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem closeOnClick value="newest">
                        {x.t("chooser.newestFirst")}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem closeOnClick value="oldest">
                        {x.t("chooser.oldestFirst")}
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              {some ? (
                <>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
                      <Funnel aria-hidden className="@max-xs/menus:hidden" />
                      <bdi>
                        {show === undefined
                          ? x.t("chooser.show")
                          : x.t("chooser.showing", {
                              profile: choices.find((c) => c.key === show)?.name,
                            })}
                      </bdi>
                      <ChevronDown aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-auto">
                      <DropdownMenuRadioGroup
                        value={show ?? all}
                        onValueChange={(v: ProfileKey | typeof all) =>
                          setShow(v === all ? undefined : v)
                        }
                      >
                        <DropdownMenuRadioItem closeOnClick value={all}>
                          {x.t("chooser.showAll", { entryWord: p.list.entryWord })}
                        </DropdownMenuRadioItem>
                        {showable.map((c) => (
                          <DropdownMenuRadioItem closeOnClick key={keyText(c.key)} value={c.key}>
                            <bdi dir={x.dir}>
                              {x.t("chooser.showProfile", {
                                profile: c.name,
                                count: entries.filter((e) => profileOf(e) === c.key).length,
                              })}
                            </bdi>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={<Button size="sm" variant="outline" disabled={!shownTicked.length} />}
                    >
                      <Tags aria-hidden className="@max-xs/menus:hidden" />
                      {x.t("chooser.setProfile")}
                      <ChevronDown aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-auto">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>
                          {x.t("chooser.setProfileOf", { count: shownTicked.length })}
                        </DropdownMenuLabel>
                        {choices.map((c) => (
                          <DropdownMenuItem
                            key={keyText(c.key)}
                            onClick={() =>
                              give(
                                shownTicked.map((r) => r.id),
                                c.key,
                              )
                            }
                          >
                            <bdi>{c.name}</bdi>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : null}
            </div>
          </div>
          {strip ? (
            <TickStrip
              key={strip}
              kind={strip}
              firstIs={firstIs}
              total={p.total}
              busy={reach !== undefined}
              short={short}
              onTick={(r) => {
                setShort(undefined);
                setReach(r);
              }}
              onClose={() => {
                // Back to the Tick menu that opened it.
                setShort(undefined);
                setReach(undefined);
                setStrip(undefined);
                tickRef.current?.focus();
              }}
            />
          ) : null}
          <ListGrid
            kind="grid"
            label={x.t("question.entries", { entryWord: p.list.entryWord })}
            rows={rows}
            onPick={pick}
            onAll={() => tickAll(true)}
            onClear={undefined}
            onOpen={(key) => pick(key, "toggle")}
            onFocusRow={onFocusRow}
            textOf={titleOf}
            reveal={(key) => v.scrollToIndex(shown.findIndex((r) => r.id === key))}
            rowCount={rows.length}
            className="@container/rows flex flex-col overflow-hidden rounded-lg border"
            style={{ maxHeight: room ?? "28rem" }}
            elementRef={listRef}
          >
            <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
              <div
                role="presentation"
                inert={loading}
                style={{ height: v.getTotalSize(), position: "relative" }}
              >
                {v.getVirtualItems().map((it) => {
                  const r = shown[it.index]!;
                  return (
                    <DrawnEntryRow
                      key={r.id}
                      e={r.original}
                      ticked={isTicked(ticks, r.original, restOf)}
                      byYou={untickedByYou(ticks, r.original, restOf)}
                      positions={p.positions === true}
                      channels={channels}
                      profile={
                        some
                          ? {
                              value: profileOf(r.original),
                              choices,
                            }
                          : undefined
                      }
                      height={it.size}
                      top={it.start}
                      index={it.index}
                      {...does}
                    />
                  );
                })}
              </div>
            </div>
            {restOf && restShown && !loading ? (
              <RestRow
                word={p.list.entryWord}
                ticked={restTicked(ticks, restOf)}
                count={restOf.count}
                kept={
                  restCapped(ticks, restOf)
                    ? (restCountOf(ticks, restOf) ?? restOf.upTo)
                    : undefined
                }
                had={p.hadRest}
                from={p.positions ? listedCount + 1 : undefined}
                listing={p.listing === true}
                failed={p.failed}
                pageMore={pageMore}
                index={shown.length}
                looks={looks}
                busy={lookBusy}
                onLook={onLook}
                pick={pick}
              />
            ) : null}
          </ListGrid>
          {order !== "list" && restOf && !find ? (
            <p className="text-xs text-muted-foreground">
              {x.t("chooser.orderedAmong", { count: listedCount })}
            </p>
          ) : null}
          {find ? (
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              {shown.length
                ? restOf
                  ? x.t("chooser.foundAmong", { count: listedCount })
                  : null
                : restOf
                  ? x.t("chooser.noneAmong", {
                      count: listedCount,
                      entryWord: p.list.entryWord,
                    })
                  : x.t("question.noMatch", { entryWord: p.list.entryWord })}
              {restOf && looks.all && !p.listing ? (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={lookBusy}
                  onClick={() => onLook(looks.all!)}
                >
                  {p.total === undefined
                    ? x.t("chooser.listAll")
                    : x.t("chooser.listAllOf", { count: p.total })}
                </Button>
              ) : null}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * The item's picture the core serves (see docs/adr/0011-every-request-on-the-users-route.md), over a tint from its id while
 * there is none, with the entry's length in its corner.
 */
function EntryThumb({ e }: { e: Entry }) {
  const x = useText();
  const item = e.leadsTo;
  const url = usePicture(item);
  const hue = [...item.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    // Shown at every width, as a row's picture and length are what tells
    // one video from another; the title keeps the rest of the row.
    // A size smaller in the narrowest pane, where a profile menu shares the row.
    <div
      className="relative h-8 w-14 shrink-0 overflow-hidden rounded-md @max-sm/rows:h-7 @max-sm/rows:w-12"
      style={{
        background: `linear-gradient(135deg, oklch(0.62 0.11 ${hue}), oklch(0.4 0.08 ${hue + 40}))`,
      }}
      aria-hidden
    >
      {url ? <img src={url} alt="" className="absolute inset-0 size-full object-cover" /> : null}
      {e.duration ? (
        <span className="absolute end-0.5 bottom-0.5 rounded-sm bg-black/70 px-0.5 text-2xs leading-[calc(14/11)] text-white tabular-nums">
          {x.length(e.duration)}
        </span>
      ) : null}
    </div>
  );
}

/** The core's action on the file of an entry the person has, offered while the file is there. */
const fileAction = (e: Entry | undefined, code: "open_file" | "show_folder"): Action | undefined =>
  e?.had ? e.actions.find((a) => a.code === code) : undefined;

/**
 * A row's buttons for the file of an entry the person has: Open, where the core offers it, and
 * Show in folder. Pressing one leaves the row's tick as it is. The two share one hint, which
 * names the one the pointer or focus is on: a hint of its own for each slows the scrolling.
 */
function FileButtons({
  x,
  open,
  reveal,
  folder,
  act,
}: {
  x: ReturnType<typeof useText>;
  open: Action | undefined;
  reveal: Action;
  folder: string;
  act: (a: Action) => void;
}) {
  const [onOpen, setOnOpen] = useState(false);
  const button = (action: Action, label: string) => {
    const enter = () => setOnOpen(action === open);
    return (
      <Button
        size="icon-xs"
        variant="ghost"
        tabIndex={-1}
        className="text-muted-foreground"
        aria-label={label}
        onPointerEnter={enter}
        onFocus={enter}
        onClick={(ev) => {
          ev.stopPropagation();
          act(action);
        }}
      >
        <ActionIcon code={action.code} />
      </Button>
    );
  };
  return (
    <Hinted
      hint={onOpen ? x.t("action.openFile") : x.t("action.revealIn", { folder })}
      {...(onOpen ? { keys: keysOf("row.open") } : {})}
      render={<span className="flex shrink-0 items-center" />}
    >
      {open ? button(open, x.t("action.openFile")) : null}
      {button(reveal, x.t("action.reveal"))}
    </Hinted>
  );
}

function EntryRow({
  e,
  ticked,
  byYou,
  positions,
  channels,
  profile,
  height,
  top,
  index,
  pick,
  act,
  give,
}: {
  e: Entry;
  ticked: boolean;
  /** The person unticked it, and nothing else says why it isn't ticked. */
  byYou: boolean;
  positions: boolean;
  /** Its list mixes makers, so the row names its own. */
  channels: boolean;
  /** With a different profile for some: the row's, and what it may take. */
  profile:
    | {
        readonly value: ProfileKey;
        readonly choices: ReadonlyArray<Choice>;
      }
    | undefined;
  height: number;
  top: number;
  /** Its place among the list's rows, drawn or not, from 0. */
  index: number;
  pick: (key: string, how: "toggle" | "range") => void;
  /** Sends one of its file's actions. */
  act: (a: Action) => void;
  /** Gives it another profile. */
  give: (id: string, key: ProfileKey) => void;
}) {
  const x = useText();
  const title = e.title ?? x.t("question.lookingUp");
  const date = dateOf(e);
  // Under the title, at every width: who made it where its list mixes
  // makers, and when it came out.  Only the site's words are isolated, so
  // each keeps its own direction and the line the window's.
  const by = channels ? e.by : undefined;
  const age = date ? x.age(date) : undefined;
  const reveal = fileAction(e, "show_folder");
  const open = fileAction(e, "open_file");
  const file = reveal?.params?.["path"];
  const folder = typeof file === "string" ? folderOf(file) : undefined;
  const shownIn = folder === undefined ? undefined : x.name.homeShort(folder);
  const place = shownIn === undefined ? undefined : x.t("chooser.haveItIn", { folder: shownIn });
  const unsaid = e.unsaid
    ? x.t("chooser.unsaid", { filters: x.name.list(e.unsaid.map((k) => choiceName(x, k))) })
    : undefined;
  const facts = [unsaid, place, by, age].filter(Boolean).join(" · ");
  const length = e.duration ? x.length(e.duration) : undefined;
  // What the row's name leaves out, which its picture and line show: told
  // to screen readers as its description.
  const about = [unsaid, length, place, by, age].filter(Boolean).join(", ");
  const aboutId = useId();
  // A cut title, or a cut reason, shows whole in a hint on hover and while
  // the row has keyboard focus.
  const titleRef = useRef<HTMLElement>(null);
  const whyRef = useRef<HTMLElement>(null);
  const [cut, setCut] = useState<{ title: boolean; why: boolean }>({ title: false, why: false });
  const [keyed, setKeyed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const measure = () => setCut({ title: isCut(titleRef.current), why: isCut(whyRef.current) });
  const why = e.out
    ? x.code(e.why!.kind, e.why!.code)
    : e.pastedBy !== undefined
      ? x.t("chooser.pastedBy", { n: e.pastedBy })
      : byYou
        ? x.t("chooser.untickedByYou")
        : undefined;
  // Why the filters leave it out takes the line; why else it is unticked comes first on it.
  const line = e.out ? why : [why, facts].filter(Boolean).join(" · ");
  // The row's profile menu reads quietly: the download's own, on a row it doesn't turn away.
  const quiet = profile?.value === own && !e.turnedAway;
  return (
    <div
      {...useListRow(e.id, ticked)}
      aria-rowindex={index + 1}
      onFocus={(ev) => {
        if (ev.target !== ev.currentTarget) return;
        measure();
        setKeyed(ev.currentTarget.matches(":focus-visible"));
      }}
      onBlur={(ev) => ev.target === ev.currentTarget && setKeyed(false)}
      aria-label={x.t("chooser.rowName", {
        title,
        positioned: positions ? "yes" : "no",
        position: x.number(e.position),
        had: e.had && !why ? "yes" : "no",
        whyShown: why ? "yes" : "no",
        why,
      })}
      aria-describedby={about ? aboutId : undefined}
      // Not while it offers a profile, which may keep it: a disabled row's menu would be too.
      aria-disabled={e.out && !profile ? true : undefined}
      style={{ position: "absolute", top, insetInline: 0, height }}
      onClick={(ev) => pick(e.id, ev.shiftKey ? "range" : "toggle")}
      className={cn(
        "flex cursor-default items-center gap-3 border-b px-3 text-sm select-none hover:bg-muted/50 focus-visible:-outline-offset-1 focus-visible:outline-1 focus-visible:outline-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset",
        ticked && "bg-primary/5",
        e.out && "text-muted-foreground hover:bg-transparent",
      )}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-3 @max-sm/rows:gap-2">
        <CheckMark checked={ticked} className={cn(e.out && "opacity-40")} />
        {positions ? (
          <span className="w-[calc(1.75rem*var(--words))] shrink-0 text-end text-xs text-muted-foreground tabular-nums @min-[34rem]/rows:w-[calc(2.5rem*var(--words))]">
            {x.number(e.position)}
          </span>
        ) : null}
        <EntryThumb e={e} />
        {/* Title over reason, each on its line: beside a profile menu one line holds neither whole. */}
        <span className="flex min-w-16 flex-1 flex-col">
          <Hinted
            hint={cut.why ? `${title} · ${line}` : title}
            open={(keyed || hovered) && (cut.title || cut.why)}
            render={
              <span
                ref={titleRef}
                className={cn("block truncate", !e.title && "text-muted-foreground italic")}
                onPointerEnter={() => {
                  measure();
                  setHovered(true);
                }}
                onPointerLeave={() => setHovered(false)}
              />
            }
          >
            <OneLine>{title}</OneLine>
          </Hinted>
          {line ? (
            // Under the title, never out of sight, its whole text in the title's hint.
            <span
              ref={whyRef}
              className={cn("block truncate text-xs", !why && "text-muted-foreground")}
              onPointerEnter={() => {
                measure();
                setHovered(true);
              }}
              onPointerLeave={() => setHovered(false)}
            >
              {e.out ? (
                why
              ) : (
                <>
                  {why}
                  {/* The facts stay muted after the reason, as on a row without one. */}
                  <span className={cn(why && "text-muted-foreground")}>
                    {why && facts ? " · " : null}
                    {unsaid}
                    {unsaid && (place || by || age) ? " · " : null}
                    {place}
                    {place && (by || age) ? " · " : null}
                    {by ? <bdi>{by}</bdi> : null}
                    {by && age ? " · " : null}
                    {age}
                  </span>
                </>
              )}
            </span>
          ) : null}
          {about ? (
            <span id={aboutId} className="sr-only">
              {about}
            </span>
          ) : null}
        </span>
        {reveal && shownIn ? (
          <FileButtons x={x} open={open} reveal={reveal} folder={shownIn} act={act} />
        ) : e.had && !why ? (
          <Hinted
            hint={x.t("add.haveIt")}
            render={<span className="flex shrink-0 items-center text-muted-foreground" />}
          >
            <CheckCheck className="size-4" aria-hidden />
          </Hinted>
        ) : null}
        {profile ? (
          // On a row that is ticked, given a profile, or
          // turned away by the download's, which another may keep; a
          // pick in it turns no row.
          <span
            className={cn(
              // Wide enough for every built-in profile's name in every language, where there is room;
              // with larger words it grows only as the list is wide.
              "flex w-36 min-w-20 shrink-[1000] justify-end @min-[28rem]/rows:w-[min(calc(11.5rem*var(--words)),max(11.5rem,33cqw))]",
              // In the narrowest pane the download's own profile is a profile glyph and its
              // chevron, its name left to screen readers; another's name is cut sooner.
              quiet ? "@max-sm/rows:w-12 @max-sm/rows:min-w-12" : "@max-sm/rows:w-24",
            )}
            onClick={(ev) => ev.stopPropagation()}
          >
            {ticked || e.turnedAway || profile.value !== own ? (
              <Select<ProfileKey>
                value={profile.value}
                itemToStringValue={keyText}
                onValueChange={(v) => v !== null && give(e.id, v)}
                items={profile.choices.map((c) => ({ value: c.key, label: c.name }))}
              >
                <SelectTrigger
                  size="sm"
                  tabIndex={-1}
                  // Quiet, so a row given another profile stands out.
                  className={cn(
                    "w-full text-xs",
                    quiet &&
                      "border-transparent text-muted-foreground hover:border-field dark:bg-transparent @max-sm/rows:gap-1 @max-sm/rows:px-1",
                  )}
                  aria-label={x.t("chooser.rowProfile", { title })}
                >
                  {quiet ? (
                    <UserRoundPen aria-hidden className="hidden @max-sm/rows:block" />
                  ) : null}
                  <SelectValue className={cn(quiet && "@max-sm/rows:sr-only")} />
                </SelectTrigger>
                <SelectContent>
                  {profile.choices.map((c) => (
                    <SelectItem key={keyText(c.key)} value={c.key}>
                      <bdi>{c.name}</bdi>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </span>
        ) : null}
      </div>
    </div>
  );
}
const DrawnEntryRow = memo(EntryRow, sameRow);

// Only the first… or Positions…: a line under the list's controls that
// takes how many or which positions, and ticks them once Tick lists as far
// as they reach. Escape closes it, the pane staying.
function TickStrip({
  kind,
  firstIs,
  total,
  busy,
  short,
  onTick,
  onClose,
}: {
  kind: "first" | "range";
  firstIs: FirstIs;
  total: number | undefined;
  /** Listing as far as the tick reaches. */
  busy: boolean;
  /** The list ended before the tick's reach: how many it ticked. */
  short: number | undefined;
  onTick: (r: Reach) => void;
  onClose: () => void;
}) {
  const x = useText();
  const [a, setA] = useState(kind === "first" ? "20" : "");
  const [b, setB] = useState("");
  const [bad, setBad] = useState(false);
  const whole = (v: string) => (/^\s*\d+\s*$/.test(v) ? Number(v) : NaN);
  const go = () => {
    if (busy) return;
    const from = whole(a);
    const to = b.trim() === "" ? from : whole(b);
    const ok =
      kind === "first"
        ? from >= 1
        : from >= 1 && to >= from && (total === undefined || to <= total);
    setBad(!ok);
    if (ok) onTick(kind === "first" ? { kind, n: from } : { kind, from, to });
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      go();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  const field = "h-7 w-[calc(4rem*var(--words))] text-center text-xs";
  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">
          {kind === "range"
            ? x.t("chooser.tickPositions")
            : firstIs === "newest"
              ? x.t("chooser.tickNewest")
              : firstIs === "oldest"
                ? x.t("chooser.tickOldest")
                : x.t("chooser.tickFirst")}
        </span>
        <Input
          autoFocus
          value={a}
          onChange={(e) => setA(e.target.value)}
          onKeyDown={keys}
          inputMode="numeric"
          placeholder={kind === "range" ? x.t("chooser.from") : undefined}
          aria-label={kind === "first" ? x.t("chooser.howManyToTick") : x.t("chooser.fromPosition")}
          aria-invalid={bad || undefined}
          className={field}
        />
        {kind === "first" ? (
          <span className="text-muted-foreground">{x.t("chooser.youDontHave")}</span>
        ) : (
          <>
            <span className="text-muted-foreground">{x.t("chooser.to")}</span>
            <Input
              value={b}
              onChange={(e) => setB(e.target.value)}
              onKeyDown={keys}
              inputMode="numeric"
              placeholder={x.t("chooser.to")}
              aria-label={x.t("chooser.toPosition")}
              aria-invalid={bad || undefined}
              className={field}
            />
          </>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          focusableWhenDisabled
          aria-busy={busy || undefined}
          onClick={go}
        >
          {busy ? <Spinner aria-hidden className="size-3" /> : null}
          {x.t("chooser.tick")}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={x.t("chooser.closeTick")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      {short !== undefined && !bad ? (
        <p role="status" className="text-muted-foreground">
          {kind === "first"
            ? x.t("chooser.shortFirst", { count: short })
            : x.t("chooser.shortRange", { count: short })}
        </p>
      ) : null}
      {bad ? (
        <p role="alert" className="text-destructive">
          {kind === "first"
            ? x.t("chooser.badHowMany")
            : total === undefined
              ? x.t("chooser.badPositions")
              : x.t("chooser.badPositionsOf", { total })}
        </p>
      ) : null}
    </div>
  );
}

// The rest of the list, not listed yet: a row of its own at the list's foot,
// ticked as the answer takes it, with the listing's actions.
function RestRow({
  word,
  ticked,
  count,
  kept,
  had,
  from,
  listing,
  failed,
  pageMore,
  index,
  looks,
  busy,
  onLook,
  pick,
}: {
  /** What the list's site calls its entries. */
  word: string;
  ticked: boolean;
  count: number | undefined;
  /** The most of them the answer keeps, when a how many keeps only some. */
  kept: number | undefined;
  /** How many of them the library has, when the core knows. */
  had: number | undefined;
  /** Its first position, in a playlist, where positions stay put. */
  from: number | undefined;
  listing: boolean;
  failed: EntriesPrompt["failed"];
  pageMore: number | undefined;
  /** Its place among the list's rows, after every row shown, from 0. */
  index: number;
  looks: Looks;
  busy: boolean;
  onLook: (a: Action) => void;
  pick: (key: string, how: "toggle" | "range") => void;
}) {
  const x = useText();
  const what =
    count === undefined
      ? kept === undefined
        ? x.t("chooser.restUnknown")
        : x.t("chooser.restUnknownUpTo", { kept })
      : from !== undefined && count > 0
        ? kept === undefined
          ? x.t("chooser.restFrom", { count, from, to: from + count - 1, entryWord: word })
          : x.t("chooser.restFromUpTo", {
              kept,
              count,
              from,
              to: from + count - 1,
              entryWord: word,
            })
        : kept === undefined
          ? x.t("chooser.rest", { count, entryWord: word })
          : x.t("chooser.restUpTo", { kept, count, entryWord: word });
  const look = (a: Action | undefined, label: string, icon?: React.ReactNode) =>
    a ? (
      <Button
        size="xs"
        variant="outline"
        tabIndex={-1}
        disabled={busy}
        focusableWhenDisabled
        aria-busy={busy || undefined}
        onClick={(ev) => {
          ev.stopPropagation();
          onLook(a);
        }}
      >
        {icon}
        {label}
      </Button>
    ) : null;
  return (
    <div
      {...useListRow(rest, ticked)}
      aria-rowindex={index + 1}
      onClick={(ev) => pick(rest, ev.shiftKey ? "range" : "toggle")}
      className={cn(
        "flex min-h-11 shrink-0 cursor-default items-center border-t px-3 py-1.5 text-sm select-none hover:bg-muted/50 focus-visible:-outline-offset-1 focus-visible:outline-1 focus-visible:outline-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset",
        ticked && "bg-primary/5",
      )}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <CheckMark checked={ticked} />
        {/* What it holds, then whether it is listed, in one line: it asks for the room of its words,
            so where the buttons don't fit beside it they wrap under it instead of squeezing it. */}
        <span className="min-w-0 flex-[1_1_15rem]">
          {what}
          <span className="text-xs text-muted-foreground">
            {" · "}
            {failed
              ? x.code("failure", { message: failed.code, ...failed })
              : listing
                ? x.t("chooser.listing")
                : x.t("chooser.notListed")}
            {had === undefined ? null : x.t("chooser.restHad", { count: had })}
          </span>
        </span>
        <span className="flex items-center gap-2">
          {/* List more and List all stay while listing, busy, so the one pressed keeps focus. */}
          {listing ? <Spinner aria-hidden className="size-3" /> : null}
          {failed ? (
            look(looks.again, x.t("chooser.listAgain"))
          ) : (
            <>
              {look(
                looks.more,
                pageMore === undefined
                  ? x.t("chooser.listMore")
                  : x.t("chooser.listPageMore", { count: pageMore }),
                <ChevronsDown aria-hidden />,
              )}
              {look(looks.all, x.t("chooser.listAll"), <ListEnd aria-hidden />)}
            </>
          )}
          {listing ? look(looks.stop, x.t("chooser.stopListing")) : null}
        </span>
      </div>
    </div>
  );
}

// The profile above the list: one for all of them, the download's own,
// which the app's profile switcher holds for this download alone; or a
// different one for some, set on the rows.
function ProfileSection({
  profiles,
  onProfiles,
  base,
  onBase,
  onBar,
  downloads,
  loading,
}: {
  profiles: Profiles;
  onProfiles: (p: Profiles) => void;
  base: string | undefined;
  onBase: (profile: string) => void;
  /** One for all's profile is the paste bar's, so the section offers none of its own. */
  onBar: boolean;
  /** How many downloads the answer makes, when counted and any. */
  downloads: number | undefined;
  /**
   * The list isn't all here: not every row can be given a profile yet, and a choice made now would
   * be held back with the answer and lost if the question closes first, so none is offered.
   */
  loading: boolean;
}) {
  const x = useText();
  const headId = useId();
  return (
    <section className="mb-3 flex flex-col gap-2" aria-labelledby={headId}>
      <h3 id={headId} className="text-xs text-muted-foreground">
        {x.t("chooser.profile")}
      </h3>
      <ToggleGroup
        variant="outline"
        size="sm"
        value={[profiles]}
        onValueChange={(v: ReadonlyArray<string>) => v[0] && onProfiles(v[0] as Profiles)}
        aria-labelledby={headId}
        disabled={loading}
        className="max-w-full"
      >
        {/* One track at any width: in less room each half's words wrap. */}
        <ToggleGroupItem value="one" className={shrinks}>
          <Rows3 aria-hidden />
          {x.t("chooser.oneForAll")}
        </ToggleGroupItem>
        <ToggleGroupItem value="some" className={shrinks}>
          <ListTree aria-hidden />
          {x.t("chooser.someDiffer")}
        </ToggleGroupItem>
      </ToggleGroup>
      {profiles === "one" && !onBar ? (
        base === undefined ? null : (
          <ProfileSwitcher own={{ value: base, onPick: onBase, downloads }} />
        )
      ) : null}
    </section>
  );
}
