// A paste of several links in the side pane, as the playlist chooser shows a
// list: a row per link with its tick, number and facts, a list's door saying
// what Download takes of it, the links the add left out last with why, and
// the paste's totals over its Download. Every count is the core's
// (`AddRecord.paste`); a tick is the link's Tick or Untick, which the core
// keeps, so a reload or a second window shows the same.
import { type ReactNode, type Ref, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { activeProfileOf, profileName, profileNameOf } from "@/view/profile";
import { ProfileCounts } from "@/screens/details/ProfileCounts";
import { useActionText } from "@/view/action";
import { Hinted } from "@/components/hint";
import { keysOf } from "@/commands/dispatch";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Pane } from "@/components/pane";
import { type Action, type Add, type Plan, type PlanPayload, type Task, useStore } from "@/store";
import { useText } from "@/i18n";
import { useAct } from "@/view/action";
import { type Unsaved, unsavedBy, unsavedIn, unsavedToasts } from "@/view/refused";
import { usePlan } from "@/view/plan";
import { questionOf, titleOf, waitOf, triesFirst } from "@/view/task";
import { listKindOf } from "@/screens/details/paneName";
import { type Figures, linksOf, type NotAdded } from "@/view/paste";
import { reachOf } from "@/view/several";
import { profilePicked } from "@/view/siteProfile";
import { isListRow, PasteRow, type Verdict } from "./PasteRow";

// A choice of a segmented control that shrinks with its pane, its words wrapping.
const narrowItem = "h-auto min-h-7 min-w-0 shrink py-1 text-center whitespace-normal";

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
  onClose: () => void;
  /** Download and its menu, or the size question in their place. */
  foot: ReactNode;
  /** What the core left out of the last Download, said over the rows, where no toast covers it. */
  said?: ReactNode;
}) {
  const x = useText();
  const act = useAct();
  const s = useStore();
  const actionText = useActionText();
  // Showing only the links not added holds for the paste it was chosen on; a new paste shows all.
  const pasteKey = paste.map((a) => a.ref.key).join(" ");
  const [chosen, setChosen] = useState<{
    readonly of: string;
    readonly show: "all" | "notAdded";
  }>();
  const filter = chosen?.of === pasteKey ? chosen.show : "all";
  const setFilter = (show: "all" | "notAdded") => setChosen({ of: pasteKey, show });
  const [find, setFind] = useState("");
  // One profile for all, the add's, or a profile per row, each its task's own.
  const [chosenPerRow, setPerRow] = useState<boolean>();
  // Rows that differ, as the lines of Profiles for links may make them, each show theirs.
  const differ = new Set(rows.map((t) => t.readsProfile)).size > 1;
  const perRow = differ || (chosenPerRow ?? rows.some(profilePicked));
  const edit = (items: Parameters<typeof s.edit>[0]) =>
    s
      .edit(items)
      .then(
        (r) => r.results.flatMap((k) => unsavedIn({ results: [k] }) ?? []),
        (e: unknown) => [unsavedBy(e)],
      )
      .then((no) => {
        for (const t of unsavedToasts(no, "download")) s.toast(t);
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
        titleOf(t).toLocaleLowerCase(x.lang).includes(find.toLocaleLowerCase(x.lang)),
      )
    : rows;
  // Not added shows none of them.
  const shownRows = notAdded.length && filter === "notAdded" ? [] : titled;
  const anyOn = shownRows.some((t) => !t.unticked);
  const anyOff = shownRows.some((t) => t.unticked);
  // The tick over the rows leaves those you have as they are, as a playlist's Tick all does.
  const reach = reachOf(shownRows, (t) => had.has(t.ref.id));
  const allOn = reach.length > 0 && reach.every((t) => !t.unticked);
  const hiddenTicked = find ? ticked.filter((t) => !titled.includes(t)).length : 0;
  const narrowed = find !== "" && shownRows.length > 0;
  const tickAllText = narrowed
    ? x.t("pastePane.tickShown", { count: shownRows.length })
    : x.t("pastePane.tickAll");
  const untickAllText = narrowed
    ? x.t("pastePane.untickShown", { count: shownRows.length })
    : x.t("pastePane.untickAll");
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
  const turnAll = () => tickOnly(allOn ? () => false : (t) => reach.includes(t) || !t.unticked);
  const turnAllText = allOn
    ? untickAllText
    : reach.length < shownRows.length && !narrowed
      ? x.t("pastePane.allButHad")
      : narrowed
        ? x.t("pastePane.tickShown", { count: reach.length })
        : tickAllText;
  const sites = [...new Set(rows.flatMap((t) => (t.item?.site ? [t.item.site] : [])))];
  const profiles = s.profiles.map((p) => ({ value: p.ref.key, label: profileName(x.t, p) }));
  // A row's own controls: its profile, a link's Sign in or Try now, a video in a list's Just this video.
  const extraOf = (t: Task) => {
    // A look-up held for a sign-in: the hold's own fix, as the details offer it; once signed
    // in, the hold lifts and the look-up goes on by itself.
    const w = waitOf(t);
    const signIn =
      w?._tag === "held" && !triesFirst(w.hold)
        ? w.hold.actions.find((a) => a.code === "sign_in")
        : undefined;
    // A look-up held on a wait Try now passes: the task's own Try now.
    const tryNow = signIn ? undefined : t.actions.find((a) => a.code === "try_now");
    const inList = t.summary?.named !== undefined;
    const title = titleOf(t);
    return (
      <>
        {signIn ? (
          <Button size="xs" variant="outline" onClick={() => void act(signIn, [], "hold")}>
            {actionText(signIn)}
          </Button>
        ) : tryNow ? (
          <Button size="xs" variant="outline" onClick={() => void act(tryNow)}>
            {actionText(tryNow)}
          </Button>
        ) : null}
        {perRow ? (
          <Select
            value={t.readsProfile}
            onValueChange={(v) =>
              v !== null &&
              v !== t.readsProfile &&
              void edit([{ ref: t.ref, patch: { profile: v }, revision: t.revision } as never])
            }
            items={profiles}
          >
            <SelectTrigger
              size="sm"
              className="w-32 text-xs"
              aria-label={x.t("pastePane.rowProfile", { title })}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {profiles.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  <bdi>{p.label}</bdi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {inList ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={x.t("pastePane.rowMore", { title })}
                />
              }
            >
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() =>
                  void edit([
                    {
                      ref: t.ref,
                      patch: { choices: { itemOrList: "item" } },
                      revision: t.revision,
                    } as never,
                  ])
                }
              >
                {x.t("pastePane.justThisVideo")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </>
    );
  };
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
  const reasonOf = (r: NotAdded) => {
    if (r.repeat)
      return r.repeat.of ? x.t("add.repeat", { n: r.repeat.of }) : x.t("pastePane.repeatEarlier");
    const ip = why?.inputs?.find((i) => i.input._tag === "link" && i.input.url === r.link);
    return ip?.ignored ? x.code("ignored", ip.ignored) : x.t("add.notTaken");
  };
  const listOf = (t: Task) => figures?.lists.find((l) => l.task === t.ref.id);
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
            : biggest && figures.biggest
              ? x.t("pastePane.biggest", {
                  total,
                  count: figures.biggest.count,
                  title: titleOf(biggest),
                })
              : total,
          ...(hadOff ? [x.t("chooser.had", { count: hadOff })] : []),
          ...(figures.lookingUp ? [x.t("pastePane.lookingUp", { count: figures.lookingUp })] : []),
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
      title={x.t("pastePane.title", { count: figures?.links ?? rows.length + notAdded.length })}
      context={
        added && !reading
          ? x.t("pastePane.context", {
              time: x.timeOfDay(added),
              done: lookedUp,
              count: all,
            })
          : undefined
      }
      extra={
        <Button size="sm" variant="outline" onClick={onEdit}>
          <SquarePen aria-hidden />
          {x.t("pastePane.edit")}
        </Button>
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
              {x.t("pastePane.ticked", {
                ticked: figures?.ticked ?? ticked.length,
                count: all,
                // A playlist whose picks the person saved in its chooser.
                picked: rows.filter((t) => listOf(t) !== undefined && questionOf(t)?.savedAnswer)
                  .length,
              })}
              {hiddenTicked ? ` · ${x.t("pastePane.hiddenByFind", { count: hiddenTicked })}` : null}
            </span>
            {notAdded.length ? (
              <ToggleGroup
                value={[filter]}
                onValueChange={(v) => v[0] && setFilter(v[0] as "all" | "notAdded")}
                size="sm"
                variant="outline"
                spacing={0}
                aria-label={x.t("pastePane.show")}
                className="ms-auto"
              >
                <ToggleGroupItem value="all">
                  {x.t("pastePane.all", { count: figures?.links ?? rows.length + notAdded.length })}
                </ToggleGroupItem>
                <ToggleGroupItem value="notAdded">
                  {x.t("pastePane.notAddedFilter", { count: notAdded.length })}
                </ToggleGroupItem>
              </ToggleGroup>
            ) : null}
          </div>
        )}
        {shownRows.length ? (
          <ul
            aria-label={x.t("add.pasteLabel")}
            data-ground="box"
            className="flex flex-col divide-y rounded-lg border bg-background"
          >
            {shownRows.map((t) => {
              const on = !t.unticked;
              const door = doorText(x, listOf(t));
              return (
                <PasteRow
                  key={t.ref.id}
                  t={t}
                  n={(t.inputIndex ?? 0) + 1}
                  tick={{
                    on,
                    turn: (() => {
                      const a = turnOf(t, on ? "untick" : "tick");
                      return a ? () => void act(a) : undefined;
                    })(),
                  }}
                  {...(door
                    ? {
                        door: {
                          label: door,
                          name: x.t("pastePane.doorName", {
                            kind: listKindOf(t),
                            title: titleOf(t),
                            figure: door,
                          }),
                          open: () => onChoose(t.ref.id),
                        },
                      }
                    : {})}
                  extra={extraOf(t)}
                  repeats={[]}
                  on={t.ref.id === shown}
                  remove={undefined}
                  choose={() => onChoose(t.ref.id)}
                  kind={kinds.get(t.ref.id)}
                  verdict={verdicts.get(t.ref.id)}
                  show={show}
                />
              );
            })}
          </ul>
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
            <ul className="flex flex-col divide-y rounded-lg border bg-muted/30 text-muted-foreground">
              {notAdded.map((r) => (
                <li key={r.n} className="flex items-start gap-3 px-3 py-1.5 text-xs">
                  <span className="w-5 shrink-0 text-end tabular-nums">{x.number(r.n)}</span>
                  <span className="min-w-0 flex-1">
                    <bdi dir="ltr" className="block truncate font-mono">
                      {r.link}
                    </bdi>
                    <span className="block">{reasonOf(r)}</span>
                  </span>
                </li>
              ))}
            </ul>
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
  figures,
  rows,
  had,
  open,
  onChoose,
  chooseRef,
  download,
}: {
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
        <span className="block truncate font-medium">
          {x.t("pastePane.title", { count: links })}
        </span>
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
