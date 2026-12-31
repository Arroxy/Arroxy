// A paste of several links in the side pane, as the playlist chooser shows a
// list: a row per link with its tick, number and facts, a list's door saying
// what Download takes of it, the links the add left out last with why, and
// the paste's totals over its Download. Every count is the core's
// (`AddRecord.paste`); a tick is the link's Tick or Untick, which the core
// keeps, so a reload or a second window shows the same.
import { type ReactNode, type Ref, useRef, useState } from "react";
import { ChevronDown, Copy, ListVideo, Search, SquarePen, WandSparkles } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { activeProfileOf, profileName, profileNameOf } from "@/view/profile";
import { ProfileCounts } from "@/screens/details/ProfileCounts";
import { Hinted } from "@/components/hint";
import { keysOf } from "@/commands/dispatch";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Pane } from "@/components/pane";
import { RowsInSight } from "@/components/rows-in-sight";
import {
  type Action,
  type Add,
  type Plan,
  type PlanPayload,
  type Task,
  useSearches,
  useStore,
} from "@/store";
import { useText } from "@/i18n";
import { useAct } from "@/view/action";
import { type Unsaved, unsavedBy, unsavedIn, unsavedToast, unsavedToasts } from "@/view/refused";
import { usePlan } from "@/view/plan";
import { questionOf, titleOf } from "@/view/task";
import { type Figures, linksOf, type NotAdded } from "@/view/paste";
import { cameOf, doubtOf, heldBy, namesOf, progressOf } from "@/view/names";
import type { PastedName } from "@arroxy/client/pasted-names";
import { type NameDoes, NamesFar, PasteName } from "./PasteName";
import { reachOf } from "@/view/several";
import { profilePicked } from "@/view/siteProfile";
import { isListRow, PasteRow, type RowDoes, type Verdict } from "./PasteRow";

// A choice of a segmented control that shrinks with its pane, its words wrapping.
const narrowItem = "h-auto min-h-7 min-w-0 shrink py-1 text-center whitespace-normal";

/** Which of the paste's rows show: all, the names to check, or the links not added. */
type Show = "all" | "check" | "notAdded";
type Planned = Plan["planned"][number];
type Kind = NonNullable<NonNullable<Planned["input"]>["list"]>["kind"] | undefined;

/** What Download takes of a list, as its door says it: "20 of 24", "All 312", or a count alone while its total is unknown. */
export const doorText = (
  x: ReturnType<typeof useText>,
  list: Figures["lists"][number] | undefined,
) => {
  const takes = list?.takes.count;
  if (list === undefined || takes === undefined) return undefined;
  return list.of === undefined
    ? x.number(takes)
    : x.t("pastePane.door", { all: takes >= list.of ? "yes" : "no", takes, of: list.of });
};

/** "343 videos and tracks", as the paste's figures word and count them; undefined while uncounted. */
export const totalText = (x: ReturnType<typeof useText>, f: Figures) => {
  const count = f.downloads.count;
  if (count === undefined) return undefined;
  return x.t("pastePane.words", { word: f.word, count: count - (f.downloads.skipped ?? 0) });
};

/** What a paste of `count` is called: its links, or its names with any links beside them. */
export const pasteTitle = (
  x: ReturnType<typeof useText>,
  paste: ReadonlyArray<Add>,
  count: number,
) => {
  const { names } = heldBy(paste);
  return names === 0
    ? x.t("pastePane.title", { count })
    : x.t("pastePane.titleNames", { names, links: Math.max(0, count - names) });
};

/** Whether you have every link and none is ticked, so there is nothing to download until you tick one. */
const nothingNew = (rows: ReadonlyArray<Task>, had: ReadonlySet<string>) =>
  rows.length > 0 && leftHad(rows, had) === rows.length;

/** How many rows of links you have are left unticked, which the paste's total leaves out. */
const leftHad = (rows: ReadonlyArray<Task>, had: ReadonlySet<string>) =>
  rows.filter((t) => t.unticked && had.has(t.ref.id)).length;

/** Says that `count` links are being read, where their rows will show; `spin` once the wait is long enough for a spinner. */
export function ReadingLinks({ count, spin = true }: { count: number; spin?: boolean }) {
  const x = useText();
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      {spin ? <Spinner aria-hidden /> : <Search className="size-4" aria-hidden />}
      {x.t("add.lookingUp", { count })}
    </p>
  );
}

export function PastePane({
  paste,
  rows,
  reading,
  known,
  figures,
  notAdded,
  kinds,
  verdicts,
  show,
  had,
  shown,
  onChoose,
  onEdit,
  onElsewhere,
  onClose,
  foot,
  said,
}: {
  paste: ReadonlyArray<Add>;
  /** The paste's links, each its task while it is still looked up, in the order pasted. */
  rows: ReadonlyArray<Task>;
  /** The rows are still on their way: the pane says the links are being read. */
  reading: boolean;
  /** `rows` are all of them; until then, more may be on their way. */
  known: boolean;
  figures: Figures | undefined;
  notAdded: ReadonlyArray<NotAdded>;
  /** What each row's link names before its look-up says, by its task's id. */
  kinds: ReadonlyMap<string, Kind>;
  /** What the core says a new add of each row's link would repeat, by its task's id. */
  verdicts: ReadonlyMap<string, Verdict>;
  /** Opens a task in Downloads, as a row's Already in Downloads offers. */
  show: (task: string) => void;
  /** The rows whose item, or every entry of whose list, the library already has, or whose item is already in Downloads, by task id; none that goes on with a stopped download. */
  had: ReadonlySet<string>;
  /** The task the details show, if any. */
  shown: string | undefined;
  /** Opens a row's question. */
  onChoose: (id: string) => void;
  /** Opens Several links with the paste's links. */
  onEdit: () => void;
  /** Opens Several links with these names, to search for them on another site, once `others`, the rest the paste takes, are sent to download. */
  onElsewhere: (names: ReadonlyArray<PastedName>, others: boolean) => void;
  onClose: () => void;
  /** Download and its menu, or the size question in their place. */
  foot: ReactNode;
  /** What the core left out of the last Download, said over the rows, where no toast covers it. */
  said?: ReactNode;
}) {
  const searching = useSearches();
  const x = useText();
  const act = useAct();
  const s = useStore();
  const names = namesOf(paste, rows);
  const named = rows.filter((t) => names.has(t.ref.id));
  const wordsFor = (links: string) => (names.size ? `${links}Names` : links);
  const far = progressOf(named);
  // The names Search elsewhere would put aside.
  const aside = new Set([...far.asking, ...far.nothing].map((t) => t.ref.id));
  const doubtful = named.filter((t) => cameOf(t) === "found" && doubtOf(t) !== undefined);
  // Showing only the links not added holds for the paste it was chosen on; a new paste shows all.
  const pasteKey = paste.map((a) => a.ref.key).join(" ");
  const [chosen, setChosen] = useState<{
    readonly of: string;
    readonly show: Show;
  }>();
  const asked = chosen?.of === pasteKey ? chosen.show : "all";
  // The last one checked, all show again.
  const filter = asked === "check" && !doubtful.length ? "all" : asked;
  const setFilter = (show: Show) => setChosen({ of: pasteKey, show });
  const [find, setFind] = useState("");
  // One profile for all, the add's, or a profile per row, each its task's own.
  const [chosenPerRow, setPerRow] = useState<boolean>();
  // Rows that differ, as the lines of Profiles for links may make them, each show theirs.
  const differ = new Set(rows.map((t) => t.readsProfile)).size > 1;
  const perRow = differ || (chosenPerRow ?? rows.some(profilePicked));
  // Whether all of it was saved; what wasn't is told in a toast.
  const edit = (items: Parameters<typeof s.edit>[0]): Promise<boolean> =>
    s
      .edit(items)
      .then(
        (r) => r.results.flatMap((k) => unsavedIn({ results: [k] }) ?? []),
        (e: unknown) => [unsavedBy(e)],
      )
      .then((no) => {
        for (const t of unsavedToasts(no, "download")) s.toast(t);
        return no.length === 0;
      });
  const oneForAll = async () => {
    setPerRow(false);
    // Each row given a profile of its own goes back to what its link gets
    // with no pick; where the links then get different ones, all take the one
    // for everything else, as a pick for this paste.
    const own = rows.filter(profilePicked);
    if (own.length)
      await edit(
        own.map(
          (t) => ({ ref: t.ref, patch: { inheritProfile: true }, revision: t.revision }) as never,
        ),
      );
    const profile = activeProfileOf(s.profiles, s.prefs.activeProfile)?.ref.key;
    const left = new Set(rows.map((t) => t.line?.profile ?? t.readsProfile));
    if (left.size > 1 && profile !== undefined && !paste.some((a) => a.profileNamed))
      await edit(paste.map((a) => ({ ref: a.ref, patch: { profile } }) as never));
  };
  const turnOf = (t: Task, code: "tick" | "untick") =>
    (t.actions as ReadonlyArray<Action>).find((a) => a.code === code);
  const ticked = rows.filter((t) => !t.unticked);
  const titled = find
    ? rows.filter((t) =>
        [t.summary?.taking?.title ?? "", titleOf(t)].some((title) =>
          title.toLocaleLowerCase(x.lang).includes(find.toLocaleLowerCase(x.lang)),
        ),
      )
    : rows;
  // Not added shows none of them.
  const shownRows =
    notAdded.length && filter === "notAdded"
      ? []
      : filter === "check"
        ? titled.filter((t) => doubtful.includes(t))
        : titled;
  const anyOn = shownRows.some((t) => !t.unticked);
  const anyOff = shownRows.some((t) => t.unticked);
  // The tick over the rows leaves those you have as they are, as a playlist's Tick all does.
  const reach = new Set(reachOf(shownRows, (t) => had.has(t.ref.id)));
  const allOn = reach.size > 0 && [...reach].every((t) => !t.unticked);
  const hiddenTicked = ticked.length - titled.filter((t) => !t.unticked).length;
  const narrowed = find !== "" && shownRows.length > 0;
  const tickAllText = narrowed
    ? x.t("pastePane.tickShown", { count: shownRows.length })
    : x.t(wordsFor("pastePane.tickAll"));
  const untickAllText = narrowed
    ? x.t("pastePane.untickShown", { count: shownRows.length })
    : x.t(wordsFor("pastePane.untickAll"));
  // Of the rows shown, ticks those `want` says and unticks the rest, each by the core's Tick or
  // Untick; one that Find hides keeps its tick. The rows not saved are told together (`unsavedToasts`).
  const tickOnly = (want: (t: Task) => boolean) => {
    const refused: Unsaved[] = [];
    void Promise.all(
      shownRows.flatMap((t) => {
        const on = want(t);
        if (on === !t.unticked) return [];
        const a = turnOf(t, on ? "tick" : "untick");
        return a ? [act(a, [], undefined, (u) => void refused.push(u))] : [];
      }),
    ).then(() => {
      for (const t of unsavedToasts(refused, "download")) s.toast(t);
    });
  };
  const turnAll = () => tickOnly(allOn ? () => false : (t) => reach.has(t) || !t.unticked);
  const turnAllText = allOn
    ? untickAllText
    : reach.size < shownRows.length && !narrowed
      ? x.t("pastePane.allButHad")
      : narrowed
        ? x.t("pastePane.tickShown", { count: reach.size })
        : tickAllText;
  const sites = [...new Set(rows.flatMap((t) => (t.item?.site ? [t.item.site] : [])))];
  const profiles = s.profiles.map((p) => ({ value: p.ref.key, label: profileName(x.t, p) }));
  // What a row does, the same functions at every draw, each acting on the pane as it is then.
  const take = (t: Task, entry: string) => {
    const q = questionOf(t);
    const save = q?.actions.find((a) => a.code === "save_answer");
    const slot = save?.slots?.find(
      (sl) =>
        sl.need === "answer" &&
        sl.prompt !== undefined &&
        q?.prompts[sl.prompt]?._tag === "entries",
    );
    if (save && slot) void act(save, [{ at: slot.at, value: [entry] }]);
  };
  const next = async (t: Task) => {
    const p = questionOf(t)?.prompts.find((k) => k._tag === "entries");
    if (p === undefined) return;
    const results = (await s.listedOnce(p.listed.of)).filter(
      (e) => !e.isList && e.out === undefined,
    );
    const ids = results.map((e) => (e.ref as { readonly entry: string }).entry);
    const after = ids[(ids.indexOf(t.summary?.taking?.entry ?? "") + 1) % ids.length];
    if (after !== undefined) take(t, after);
  };
  // The paste's Download leaves an unticked name out, so none is searched for and downloaded twice.
  const elsewhere = async (tasks: ReadonlyArray<string>) => {
    const away = new Set(tasks);
    const off = rows.filter((t) => away.has(t.ref.id) && !t.unticked);
    const put = off.map((t) => ({ ref: t.ref, patch: { ticked: false } }) as never);
    if (put.length && !(await edit(put))) return;
    // As the paste is by then.
    now.current.onElsewhere(
      tasks.flatMap((id) => names.get(id) ?? []),
      takesOther(away),
    );
  };
  const takesOther = (away: ReadonlySet<string>) =>
    ticked.some((t) => !away.has(t.ref.id) && (!names.has(t.ref.id) || cameOf(t) !== "nothing"));
  const now = useRef({ act, edit, onChoose, show, take, next, elsewhere, onElsewhere });
  now.current = { act, edit, onChoose, show, take, next, elsewhere, onElsewhere };
  const [does] = useState<RowDoes>(() => ({
    choose: (task) => now.current.onChoose(task),
    show: (task) => now.current.show(task),
    run: (a, at) => void now.current.act(a, [], at),
    edit: (t, patch) =>
      void now.current.edit([{ ref: t.ref, patch, revision: t.revision } as never]),
  }));
  const [nameDoes] = useState<NameDoes>(() => ({
    run: (a) => void now.current.act(a, []),
    show: (task) => now.current.show(task),
    take: (t, entry) => now.current.take(t, entry),
    next: (t) =>
      void now.current.next(t).catch((e: unknown) => s.toast(unsavedToast(unsavedBy(e)))),
    elsewhere: (tasks) => void now.current.elsewhere(tasks),
  }));
  // Why each link not added was left out, as the core plans it, for those that don't repeat a row.
  const unrepeated = notAdded.filter((r) => r.repeat === undefined);
  const why = usePlan(
    {
      of: { _tag: "links", inputs: unrepeated.map((r) => ({ _tag: "link", url: r.link })) },
      light: true,
    } as PlanPayload,
    undefined,
    true,
  );
  const whys = new Map(
    (why?.inputs ?? []).flatMap((i) =>
      i.input._tag === "link" ? [[i.input.url, i] as const] : [],
    ),
  );
  const reasonOf = (r: NotAdded) => {
    if (r.repeat)
      return r.repeat.of ? x.t("add.repeat", { n: r.repeat.of }) : x.t("pastePane.repeatEarlier");
    const ip = whys.get(r.link);
    return ip?.ignored ? x.code("ignored", ip.ignored) : x.t("add.notTaken");
  };
  const lists = new Map<string, Figures["lists"][number]>(figures?.lists.map((l) => [l.task, l]));
  const byId = new Map<string, Task>(rows.map((t) => [t.ref.id, t]));
  const left = new Map(notAdded.map((r) => [String(r.n), r]));
  const total = figures ? totalText(x, figures) : undefined;
  const biggest = figures?.biggest
    ? rows.find((t) => t.ref.id === figures.biggest!.task)
    : undefined;
  const hadOff = leftHad(rows, had);
  const note = nothingNew(rows, had)
    ? x.t("pastePane.nothingNew")
    : figures
      ? x.joined([
          total === undefined
            ? x.t("pastePane.counting")
            : biggest && figures.biggest && !names.has(biggest.ref.id)
              ? x.t("pastePane.biggest", {
                  total,
                  count: figures.biggest.count,
                  title: titleOf(biggest),
                })
              : total,
          ...(hadOff ? [x.t("chooser.had", { count: hadOff })] : []),
          ...(figures.lookingUp && !names.size
            ? [x.t("pastePane.lookingUp", { count: figures.lookingUp })]
            : []),
        ])
      : undefined;
  // With a different profile for some, how many ticked links go with each profile, as the
  // chooser says it of its entries: the biggest group first.
  const withProfile = perRow
    ? [...Map.groupBy(ticked, (t) => t.readsProfile)]
        .map(([profile, links]) => ({ profile, count: links.length }))
        .toSorted((a, b) => b.count - a.count)
    : [];
  const counts = withProfile.length ? (
    <ProfileCounts
      lang={x.lang}
      more={(left) => x.t("chooser.moreProfiles", { count: left })}
      groups={withProfile.map((g) => ({
        count: g.count,
        text: x.t("chooser.withProfile", {
          count: g.count,
          profile: profileNameOf(x.t, s.profiles, g.profile),
        }),
      }))}
    />
  ) : undefined;
  const added = paste[0]?.added.at;
  // The core's figures cover every row, so they are never set against only those that have come.
  const all = known ? rows.length : Math.max(rows.length, linksOf(paste) - notAdded.length);
  // Rows and figures come by watches of their own, so one may be a moment ahead.
  const lookedUp = Math.max(0, all - (figures?.lookingUp ?? 0));
  return (
    <Pane
      title={pasteTitle(x, paste, figures?.links ?? rows.length + notAdded.length)}
      context={
        // The names say over their rows how far they have got.
        added && !reading && !names.size
          ? x.t("pastePane.context", {
              time: x.timeOfDay(added),
              done: lookedUp,
              count: all,
            })
          : undefined
      }
      extra={
        // Several links takes names and words only where the core searches for them.
        !searching &&
        paste.some((a) => a.spec.inputs.some((i) => i._tag === "search")) ? undefined : (
          <Button size="sm" variant="outline" onClick={onEdit}>
            <SquarePen aria-hidden />
            {x.t(wordsFor("pastePane.edit"))}
          </Button>
        )
      }
      closeLabel={x.t("pastePane.close")}
      onClose={onClose}
      note={
        note && counts ? (
          <>
            <span className="block">{note}</span>
            {counts}
          </>
        ) : (
          (counts ?? note)
        )
      }
      actions={foot}
    >
      <div className="flex flex-col gap-3 p-3 text-sm">
        {said ? (
          <p className="text-xs text-muted-foreground" role="status">
            {said}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium">{x.t("pastePane.profile")}</span>
          <ToggleGroup
            value={[perRow ? "some" : "all"]}
            onValueChange={(v) =>
              v[0] === "some" ? setPerRow(true) : v[0] === "all" ? void oneForAll() : null
            }
            size="sm"
            variant="outline"
            spacing={0}
            aria-label={x.t("pastePane.profile")}
            // A pane too narrow for the two choices side by side, as a phone's, shrinks them,
            // their words on two lines, rather than running past its edge.
            className="max-w-full items-stretch"
          >
            <ToggleGroupItem value="all" className={narrowItem}>
              {x.t("pastePane.oneForAll")}
            </ToggleGroupItem>
            <ToggleGroupItem value="some" className={narrowItem}>
              {x.t("pastePane.someOwn")}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder={x.t("pastePane.find")}
              aria-label={x.t("pastePane.find")}
              className="h-8 ps-7"
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="sm" variant="outline" disabled={!shownRows.length} />}
            >
              {x.t("pastePane.tick")}
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuItem onClick={() => tickOnly(() => true)}>
                {tickAllText}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => tickOnly(() => false)}>
                {untickAllText}
              </DropdownMenuItem>
              {/* These say what the whole paste then takes, which Find's part of it can't. */}
              {find ? null : (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => tickOnly((t) => !isListRow(t))}>
                    {x.t("pastePane.onlyItems")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => tickOnly(isListRow)}>
                    {x.t("pastePane.onlyLists")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => tickOnly((t) => !had.has(t.ref.id))}>
                    {x.t("pastePane.allButHad")}
                  </DropdownMenuItem>
                  {sites.length > 1 ? (
                    <>
                      <DropdownMenuSeparator />
                      {sites.map((site) => (
                        <DropdownMenuItem
                          key={site}
                          onClick={() => tickOnly((t) => t.item?.site === site)}
                        >
                          {x.t("pastePane.onlySite", { site: x.name.site(site) })}
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {reading ? (
          <ReadingLinks count={linksOf(paste)} />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox
              checked={anyOn && !anyOff}
              indeterminate={anyOn && anyOff}
              disabled={!shownRows.length}
              onCheckedChange={turnAll}
              aria-label={turnAllText}
            />
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {x.t(wordsFor("pastePane.ticked"), {
                ticked: figures?.ticked ?? ticked.length,
                count: all,
                // A playlist whose picks the person saved in its chooser.
                picked: rows.filter((t) => lists.has(t.ref.id) && questionOf(t)?.savedAnswer)
                  .length,
              })}
              {hiddenTicked ? ` · ${x.t("pastePane.hiddenByFind", { count: hiddenTicked })}` : null}
            </span>
            {notAdded.length || doubtful.length ? (
              <ToggleGroup
                value={[filter]}
                onValueChange={(v) => v[0] && setFilter(v[0] as Show)}
                size="sm"
                variant="outline"
                spacing={0}
                aria-label={x.t("pastePane.show")}
                className="ms-auto"
              >
                <ToggleGroupItem value="all">
                  {x.t("pastePane.all", { count: figures?.links ?? rows.length + notAdded.length })}
                </ToggleGroupItem>
                {doubtful.length ? (
                  <ToggleGroupItem value="check">
                    {x.t("pastePane.check", { count: doubtful.length })}
                  </ToggleGroupItem>
                ) : null}
                {notAdded.length ? (
                  <ToggleGroupItem value="notAdded">
                    {x.t("pastePane.notAddedFilter", { count: notAdded.length })}
                  </ToggleGroupItem>
                ) : null}
              </ToggleGroup>
            ) : null}
          </div>
        )}
        {names.size && !reading ? (
          <NamesFar far={far} others={takesOther(aside)} does={nameDoes} />
        ) : null}
        {shownRows.length ? (
          <div data-ground="box" className="rounded-lg bg-background">
            <RowsInSight
              label={x.t("add.pasteLabel")}
              keys={shownRows.map((t) => t.ref.id)}
              current={shown}
              row={(id) => {
                const t = byId.get(id)!;
                const name = names.get(id);
                if (name !== undefined && cameOf(t) !== "list")
                  return (
                    <PasteName
                      key={id}
                      t={t}
                      n={(t.inputIndex ?? 0) + 1}
                      name={name}
                      verdict={verdicts.get(id)}
                      does={nameDoes}
                    />
                  );
                return (
                  <PasteRow
                    key={id}
                    t={t}
                    n={(t.inputIndex ?? 0) + 1}
                    on={id === shown}
                    takes={doorText(x, lists.get(id))}
                    profiles={perRow ? profiles : undefined}
                    verdict={verdicts.get(id)}
                    kind={kinds.get(id)}
                    does={does}
                  />
                );
              }}
            />
          </div>
        ) : null}
        {notAdded.length ? (
          <section aria-label={x.t("pastePane.notAdded", { count: notAdded.length })}>
            <div className="mb-1 flex items-center gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                {x.t("pastePane.notAdded", { count: notAdded.length })}
              </h3>
              <Button
                size="xs"
                variant="outline"
                className="ms-auto"
                onClick={() =>
                  void navigator.clipboard.writeText(notAdded.map((r) => r.link).join("\n")).then(
                    () => s.toast({ key: "pastePane.copied", values: { count: notAdded.length } }),
                    () => s.toast({ key: "pastePane.notCopied" }),
                  )
                }
              >
                <Copy aria-hidden />
                {x.t("pastePane.copy")}
              </Button>
            </div>
            <RowsInSight
              className="bg-muted/30 text-muted-foreground"
              keys={notAdded.map((r) => String(r.n))}
              row={(n) => {
                const r = left.get(n)!;
                return (
                  <div key={n} className="flex items-start gap-3 px-3 py-1.5 text-xs">
                    <span className="w-5 shrink-0 text-end tabular-nums">{x.number(r.n)}</span>
                    <span className="min-w-0 flex-1">
                      <bdi dir="ltr" className="block truncate font-mono">
                        {r.link}
                      </bdi>
                      <span className="block">{reasonOf(r)}</span>
                    </span>
                  </div>
                );
              }}
            />
          </section>
        ) : null}
      </div>
    </Pane>
  );
}

/**
 * A paste of several links as one row in the bar: how many links, what
 * Download takes, those that need a sign-in and those not added, then
 * Choose… and Download. While its pane is open it is marked and holds only
 * its title and total, the pane being where the choosing goes on.
 */
export function PasteSummary({
  paste,
  figures,
  rows,
  had,
  open,
  onChoose,
  chooseRef,
  download,
}: {
  paste: ReadonlyArray<Add>;
  figures: Figures | undefined;
  rows: ReadonlyArray<Task>;
  /** As `PastePane`'s. */
  had: ReadonlySet<string>;
  open: boolean;
  onChoose: () => void;
  /** The Choose… button, for focus to return to. */
  chooseRef?: Ref<HTMLButtonElement>;
  /** Download and its menu, or the size question; none while the pane holds them. */
  download: ReactNode;
}) {
  const x = useText();
  const links = figures?.links ?? rows.length;
  const hadOff = leftHad(rows, had);
  const total = figures ? totalText(x, figures) : undefined;
  return (
    <div
      aria-current={open || undefined}
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-1 text-sm",
        open && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
      )}
    >
      <div
        className="relative grid h-10 w-16 shrink-0 place-items-center rounded-md bg-muted"
        aria-hidden
      >
        <ListVideo className="size-5 text-muted-foreground" />
        <span className="absolute end-0.5 bottom-0.5 rounded-sm bg-black/70 px-1 text-2xs text-white tabular-nums">
          {x.number(links)}
        </span>
      </div>
      <span className="min-w-0 flex-1 basis-40">
        <span className="block truncate font-medium">{pasteTitle(x, paste, links)}</span>
        <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
          {nothingNew(rows, had)
            ? x.t(open ? "pastePane.nothingNew" : "pastePane.nothingNewChoose")
            : (total ?? x.t("pastePane.counting"))}
          {hadOff && !nothingNew(rows, had) ? ` · ${x.t("chooser.had", { count: hadOff })}` : null}
          {!open && figures?.signIn ? (
            <>
              {" · "}
              <span className="text-warning">
                {x.t("pastePane.signIn", { count: figures.signIn })}
              </span>
            </>
          ) : null}
          {!open && figures?.notAdded
            ? ` · ${x.t("pastePane.notAddedCount", { count: figures.notAdded })}`
            : null}
        </span>
      </span>
      {open ? null : (
        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          <Hinted
            hint={x.t("pastePane.chooseHint")}
            keys={keysOf("add.choose")}
            render={<Button ref={chooseRef} variant="outline" size="sm" onClick={onChoose} />}
          >
            <WandSparkles aria-hidden />
            {x.t("pastePane.choose")}
          </Hinted>
          {/* At its own width: where both don't fit, it wraps rather than cuts its words. */}
          <div className="max-w-full shrink-0">{download}</div>
        </div>
      )}
    </div>
  );
}
