// One torrent, beside the list: how it stands, its files, whom it is connected
// to, its trackers and its own limits.  The list tells how it stands each
// second; what only a closer look shows is asked for while this is open.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { FolderOpen, MoreHorizontal, PanelBottom, PanelRight } from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { PathText } from "@/components/coded";
import { CopyButton } from "@/components/copy-button";
import { Hinted } from "@/components/hint";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { Fact } from "@/screens/library/parts";
import { type Action, type Torrent, useClock, useStoreNow } from "@/store";
import { useAct, useReveal } from "@/view/action";
import { useGo } from "@/view/nav";
import type { Unsaved } from "@/view/refused";
import { SaidLines } from "@/view/said";
import { changesOf, pathOf, type Picks } from "@/view/torrentFiles";
import { sharesOf } from "@/view/torrentParts";
import { offered, saysOf, type Sharing, wholeOf } from "@/view/torrents";
import type { TorrentActs } from "./acts";
import { FileList } from "./FileList";
import { Limits } from "./Limits";
import { Log } from "./Log";
import { Peers, Trackers, usePut } from "./People";
import { Speed } from "./Speed";
import { toneColor } from "./TorrentCard";
import { TorrentMenu } from "./TorrentMenu";

const tabs = ["overview", "files", "peers", "trackers", "speed", "limits", "log"] as const;
export type DetailsTab = (typeof tabs)[number];

// How often what only `getTorrent` gives is read while the torrent runs, in ms.
const AGAIN = 2_000;
// One with so many files is read less often: each time brings them all.
const MANY_FILES = 1_000;
const AGAIN_MANY = 10_000;

/**
 * All of `t`, read again as it changes and every few seconds while it runs, and while a
 * tab is open that goes on without it: its speeds, or its log, which is told a little later.
 */
function useWhole(t: Torrent, tab: DetailsTab) {
  const now = useStoreNow();
  const { id } = t.ref;
  const [whole, setWhole] = useState<Torrent>();
  const [asked, setAsked] = useState(0);
  // The graph goes on after it stopped, until it is empty.
  const runs =
    t.now !== undefined || tab === "log" || (tab === "speed" && whole?.speeds !== undefined);
  const pace = (whole?.files?.length ?? 0) > MANY_FILES ? AGAIN_MANY : AGAIN;
  useEffect(() => {
    let on = true;
    const read = () =>
      now()
        .getTorrent(id)
        .then(
          (got) => void (on && got !== undefined && setWhole(got)),
          // The line to the core is down: what was read stays, and the next one tells.
          () => {},
        );
    void read();
    if (!runs) return () => void (on = false);
    let busy = false;
    const timer = setInterval(() => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      void read().finally(() => (busy = false));
    }, pace);
    return () => {
      on = false;
      clearInterval(timer);
    };
  }, [now, id, t.revision, runs, pace, asked]);
  return [whole?.ref.id === id ? whole : undefined, () => setAsked((n) => n + 1)] as const;
}

export function TorrentDetails({
  t,
  usual,
  acts,
  tab,
  onTab,
  under,
  onUnder,
  onClose,
}: {
  t: Torrent;
  usual: Sharing;
  acts: TorrentActs;
  tab: DetailsTab;
  onTab: (to: DetailsTab) => void;
  /** Whether it stands under the list, else beside it. */
  under: boolean;
  /** Moves it to the other place; none where there is room for one alone. */
  onUnder: (() => void) | undefined;
  onClose: () => void;
}) {
  const x = useText();
  const clock = useClock();
  const [whole, again] = useWhole(t, tab);
  const write = usePut(t);
  const [why, setWhy] = useState<Unsaved>();
  /** For a window of its own, which says itself why it couldn't. */
  const putQuiet = async (patch: Record<string, unknown>) => {
    const no = await write(patch);
    again();
    return no;
  };
  const put = async (patch: Record<string, unknown>) => {
    const no = await putQuiet(patch);
    setWhy(no);
    return no;
  };
  const says = saysOf(x, t, usual, clock);
  const Icon = says.icon;
  const size = wholeOf(t);
  const main = ["mend_torrent", "resume", "pause", "stop_sharing", "share_again"]
    .filter((c) => !(c === "pause" && t.state === "sharing"))
    .flatMap((c) => offered(t, c) ?? [])
    .slice(0, 1);
  return (
    <Pane
      title={<bdi>{t.message}</bdi>}
      context={size === undefined ? undefined : x.bytes(size)}
      closeLabel={x.t("torrents.pane.close")}
      onClose={onClose}
      extra={
        onUnder ? (
          <Hinted
            hint={x.t(under ? "torrents.pane.beside" : "torrents.pane.under")}
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                data-moves-details
                aria-label={x.t(under ? "torrents.pane.beside" : "torrents.pane.under")}
                onClick={onUnder}
              />
            }
          >
            {under ? (
              <PanelRight aria-hidden className="rtl:-scale-x-100" />
            ) : (
              <PanelBottom aria-hidden />
            )}
          </Hinted>
        ) : undefined
      }
      actions={
        <>
          {t.state === "choosing" ? (
            <Button size="sm" onClick={() => acts.choose(t)}>
              {x.t("torrents.chooseFiles")}
            </Button>
          ) : (
            main.map((a) => (
              <WorkingButton
                key={a.code}
                size="sm"
                variant="outline"
                press={() => acts.run([t], a.code)}
              >
                {x.action(a)}
              </WorkingButton>
            ))
          )}
          <Button size="sm" variant="outline" onClick={() => acts.reveal(t)}>
            <FolderOpen aria-hidden />
            {x.t("action.reveal")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label={x.t("queue.moreFor", { title: t.message })}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </DropdownMenuTrigger>
            <TorrentMenu ts={[t]} acts={acts} />
          </DropdownMenu>
        </>
      }
    >
      <Tabs
        value={tab}
        onValueChange={(v) => onTab(v as DetailsTab)}
        className="@container/pane gap-3 p-4"
      >
        <TabsList className="max-w-full justify-start overflow-x-auto">
          {tabs.map((k) => (
            <TabsTrigger key={k} value={k} className="flex-none px-2.5">
              {x.t(`torrents.pane.${k}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        {why ? (
          <div role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
            {"lines" in why ? <SaidLines lines={why.lines} /> : why.reason}
          </div>
        ) : null}
        <TabsContent value="overview" className="flex flex-col gap-4">
          <div className="flex items-start gap-2">
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", toneColor[says.tone])} />
            <div className="min-w-0">
              <p className={cn("font-medium", says.tone === "red" && "text-destructive")}>
                {says.words}
              </p>
              {says.also.length === 0 ? null : (
                <p className="text-xs text-muted-foreground tabular-nums">{x.joined(says.also)}</p>
              )}
            </div>
          </div>
          <Help t={t} acts={acts} />
          {whole?.pieces ? <Pieces pieces={whole.pieces} done={size ? t.done / size : 1} /> : null}
          <Facts t={t} />
        </TabsContent>
        <TabsContent value="files">
          <Files t={t} whole={whole} put={put} />
        </TabsContent>
        <TabsContent value="peers">
          {whole ? <Peers t={t} whole={whole} put={putQuiet} /> : null}
        </TabsContent>
        <TabsContent value="trackers">
          {whole ? <Trackers t={t} whole={whole} acts={acts} put={putQuiet} /> : null}
        </TabsContent>
        <TabsContent value="speed">{whole ? <Speed t={t} whole={whole} /> : null}</TabsContent>
        <TabsContent value="limits">
          <Limits t={t} usual={usual} put={put} />
        </TabsContent>
        <TabsContent value="log">{whole ? <Log whole={whole} /> : null}</TabsContent>
      </Tabs>
    </Pane>
  );
}

/** What can be done about what holds it up, and what goes on by itself. */
function Help({ t, acts }: { t: Torrent; acts: TorrentActs }) {
  const x = useText();
  const go = useGo();
  // What holds only its move up, the line above says: the torrent goes on.
  const needs = t.needs?.of === undefined ? t.needs : undefined;
  const stays = offered(t, "leave_in_place");
  const connected = (t.now?.seeds ?? 0) + (t.now?.peers ?? 0);
  const words =
    needs?.code === "full"
      ? x.t("torrents.help.full")
      : needs?.code === "offline"
        ? x.t("torrents.help.offline")
        : needs?.code === "gone" || needs?.code === "changed"
          ? x.t("torrents.help.gone")
          : t.state === "downloading" &&
              t.now?.down === 0 &&
              connected > 0 &&
              t.now.copies !== undefined &&
              t.now.copies < 1
            ? x.t("torrents.help.nobody", { part: x.percent(t.now.copies) })
            : undefined;
  if (needs?.code === "way")
    return (
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        onClick={() => go("settings", { settings: "torrents.connection" })}
      >
        {x.t("torrents.help.way")}
      </Button>
    );
  return (
    <>
      {words === undefined ? null : (
        <p className="rounded-lg border p-3 text-sm text-pretty text-muted-foreground">{words}</p>
      )}
      {stays === undefined ? null : (
        <WorkingButton
          size="sm"
          variant="outline"
          className="self-start"
          press={() => acts.run([t], stays.code)}
        >
          {x.action(stays)}
        </WorkingButton>
      )}
    </>
  );
}

// So many stretches of the torrent, each a part of the bar's width.
const STRETCHES = 120;
function Pieces({ pieces, done }: { pieces: NonNullable<Torrent["pieces"]>; done: number }) {
  const x = useText();
  const { count, size, have } = pieces;
  const shares = have === undefined ? undefined : sharesOf(have, count, STRETCHES);
  return (
    <div className="flex flex-col gap-1">
      {shares === undefined ? null : (
        <svg
          viewBox={`0 0 ${shares.length} 1`}
          preserveAspectRatio="none"
          role="img"
          aria-label={x.t("torrents.pane.here", { part: x.percent(done) })}
          className="h-3 w-full rounded-sm bg-muted rtl:-scale-x-100"
        >
          {shares.map((s, i) =>
            s === 0 ? null : (
              <rect
                key={i}
                x={i}
                width={1.02}
                height={1}
                className="fill-primary"
                opacity={0.25 + 0.75 * s}
              />
            ),
          )}
        </svg>
      )}
      <p className="text-xs text-muted-foreground tabular-nums">
        {x.t("torrents.pane.pieces", { count, size: x.bytes(size) })}
      </p>
    </div>
  );
}

function Facts({ t }: { t: Torrent }) {
  const x = useText();
  const size = wholeOf(t);
  const speed = (n: number) => x.t("queue.speed", { speed: x.bytes(n) });
  const people = (connected: number, known: number | undefined) =>
    known === undefined
      ? x.number(connected)
      : x.t("torrents.fact.ofKnown", { connected, known: x.number(known) });
  const hash = t.hashes.v1 ?? t.hashes.v2;
  type Said = ReadonlyArray<readonly [label: string, value: ReactNode]>;
  const moves: Said = [
    [
      "downloaded",
      size === undefined
        ? x.bytes(t.done)
        : x.t("torrents.of", { done: x.bytes(t.done), size: x.bytes(size) }),
    ],
    [
      "sent",
      size === undefined || t.sent === 0
        ? x.bytes(t.sent)
        : x.t("torrents.fact.sentRatio", {
            sent: x.bytes(t.sent),
            ratio: x.number(Math.round((100 * t.sent) / Math.max(t.received, size)) / 100),
          }),
    ],
    ...(t.now
      ? ([
          ["down", speed(t.now.down)],
          ["up", speed(t.now.up)],
          ["seeds", people(t.now.seeds, t.now.seedsInAll)],
          ["peers", people(t.now.peers, t.now.peersInAll)],
          ...(t.now.copies === undefined || t.finished !== undefined
            ? []
            : ([["copies", x.number(Math.floor(t.now.copies * 100) / 100)]] as const)),
        ] as const)
      : []),
    ...((t.sharedFor ?? 0) >= 60_000 ? ([["sharedFor", x.hours(t.sharedFor!)]] as const) : []),
  ];
  const is: Said = [
    ["folder", <PathText key="folder" path={t.folder} />],
    ...(t.movingTo === undefined
      ? []
      : ([["movingTo", <PathText key="movingTo" path={t.movingTo} />]] as const)),
    ...(t.category === undefined
      ? []
      : ([["category", <bdi key="category">{t.category.name}</bdi>]] as const)),
    ...(t.tags === undefined || t.tags.length === 0
      ? []
      : ([["tags", <bdi key="tags">{t.tags.join(", ")}</bdi>]] as const)),
    ["added", x.dateTime(t.added)],
    ...(t.finished === undefined ? [] : ([["finished", x.dateTime(t.finished)]] as const)),
    ...(t.private ? ([["private", x.t("torrents.fact.onlyTrackers")]] as const) : []),
    ...(t.madeBy === undefined && t.madeAt === undefined
      ? []
      : ([
          [
            "made",
            <bdi key="made">
              {x.joined(
                [t.madeAt === undefined ? undefined : x.dateTime(t.madeAt), t.madeBy].filter(
                  (p) => p !== undefined,
                ),
              )}
            </bdi>,
          ],
        ] as const)),
    ...(t.comment === undefined
      ? []
      : ([["comment", <bdi key="comment">{t.comment}</bdi>]] as const)),
    ...(hash === undefined
      ? []
      : ([
          [
            "hash",
            <span key="hash" className="flex flex-wrap items-center gap-2">
              <span dir="ltr" className="font-mono text-xs select-text">
                {hash}
              </span>
              <CopyButton text={hash} label={x.t("torrents.fact.copyHash")} />
            </span>,
          ],
        ] as const)),
  ];
  return (
    <div className="grid gap-x-10 @3xl/pane:grid-cols-2">
      {[moves, is].map((facts, n) => (
        <dl
          key={n}
          className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] content-start gap-x-4 divide-y border-t tabular-nums"
        >
          {facts.map(([label, value]) => (
            <Fact key={label} label={x.t(`torrents.fact.${label}` as "torrents.fact.sent")}>
              {value}
            </Fact>
          ))}
        </dl>
      ))}
    </div>
  );
}

function Files({
  t,
  whole,
  put,
}: {
  t: Torrent;
  whole: Torrent | undefined;
  put: (patch: Record<string, unknown>) => Promise<Unsaved | undefined>;
}) {
  const x = useText();
  const act = useAct();
  const reveal = useReveal();
  // What was picked shows at once, until the core's own says it.
  const [picks, setPicks] = useState<Picks>(new Map());
  const going = useRef(0);
  const files = whole?.files;
  // A record read while a write is on its way may not have it yet.
  useEffect(() => {
    if (going.current === 0) setPicks(new Map());
  }, [whole]);
  if (t.size === undefined)
    return <p className="text-muted-foreground">{x.t("torrents.pane.noFiles")}</p>;
  if (files === undefined) return null;
  return (
    <FileList
      files={files}
      picks={picks}
      live
      menu={(f) => (
        <>
          {f.whole || (f.done ?? 0) >= f.size ? (
            <DropdownMenuItem
              onClick={() =>
                void act({
                  code: "open_file",
                  message: "",
                  call: { _tag: "edit", batch: [{ ref: t.ref, patch: { openFile: f.n } }] },
                } as unknown as Action)
              }
            >
              <ActionIcon code="open_file" />
              {x.t("action.openFile")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => void reveal(pathOf(whole, f) ?? t.folder)}>
            <ActionIcon code="show_folder" />
            {x.t("action.reveal")}
          </DropdownMenuItem>
        </>
      )}
      onPicks={(to) => {
        setPicks(to);
        const changes = changesOf(files, to, picks);
        if (changes.length === 0) return;
        going.current++;
        void put({ files: changes }).then((no) => {
          going.current--;
          if (no && going.current === 0) setPicks(new Map());
        });
      }}
    />
  );
}
