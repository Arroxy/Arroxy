// Whom a torrent is connected to, and who tells it of others: its peers and its
// trackers, each a table, as every torrent app shows them.
import { useRef, useState, type RefObject } from "react";
import { ArrowDown, ChevronDown, Pencil, Radio, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Torrent, useStoreNow } from "@/store";
import { type Unsaved, unsaved, unsavedBy, unsavedToast } from "@/view/refused";
import {
  isPeerLine,
  isTrackerLine,
  letterKey,
  letters,
  linesOf,
  type Peer,
  textOfTrackers,
  type Tracker,
  trackersNow,
  trackersOfText,
} from "@/view/torrentParts";
import { offered } from "@/view/torrents";
import type { TorrentActs } from "./acts";
import { useTorrentSetting } from "./FirstVisit";
import { TextAsk } from "./TextAsk";

type Put = (patch: Record<string, unknown>) => Promise<Unsaved | undefined>;
const head = "h-8 px-2 text-xs text-muted-foreground first:ps-0 last:pe-0";
const cell = "px-2 py-1 text-xs whitespace-nowrap tabular-nums first:ps-0 last:pe-0";

/** Writes to one torrent, and answers why it couldn't. */
export const usePut = (t: Torrent): Put => {
  const now = useStoreNow();
  return (patch) => unsaved(now().edit([{ ref: t.ref, patch } as never]));
};

// So many are drawn at first: each row changes every second.
const SHOWN = 100;
const columns = [
  { key: "address" },
  { key: "app" },
  { key: "flags" },
  { key: "has", number: true },
  { key: "down", number: true },
  { key: "up", number: true },
  { key: "received", number: true },
  { key: "sent", number: true },
  { key: "foundBy" },
] as const;
type Column = (typeof columns)[number]["key"];

/** Asks whom `t` is to connect to. */
export function PeersAsk({
  t,
  put: given,
  from,
  onClose,
}: {
  t: Torrent;
  put?: Put;
  from?: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const x = useText();
  const own = usePut(t);
  const put = given ?? own;
  return (
    <TextAsk
      title={x.t("torrents.peers.add")}
      about={x.t("torrents.peers.addAbout")}
      example="203.0.113.20:51413"
      go={x.t("torrents.peers.addGo")}
      from={from}
      takes={isPeerLine}
      save={(text) => put({ addPeers: linesOf(text) })}
      onClose={onClose}
    />
  );
}

export function Peers({ t, whole, put }: { t: Torrent; whole: Torrent; put: Put }) {
  const x = useText();
  const addButton = useRef<HTMLButtonElement>(null);
  const [every, setEvery] = useState(false);
  const [legend, setLegend] = useState(false);
  const [by, setBy] = useState<Column>("down");
  const [adding, setAdding] = useState(false);
  const found = (p: Peer) => p.foundBy.map((f) => x.t(`torrents.peers.by.${f}`)).join(", ");
  const text = (p: Peer, c: Column): string => (c === "foundBy" ? found(p) : String(p[c]));
  const peers = [...(whole.connected ?? [])].sort((a, b) => {
    const [m, n] = [a[by], b[by]];
    return typeof m === "number" && typeof n === "number"
      ? n - m
      : text(a, by).localeCompare(text(b, by), x.lang, { numeric: true });
  });
  const speed = (n: number) => (n > 0 ? x.t("queue.speed", { speed: x.bytes(n) }) : "");
  const known = [
    t.now?.seedsInAll === undefined
      ? undefined
      : x.t("torrents.peers.seeds", { count: t.now.seedsInAll }),
    t.now?.peersInAll === undefined
      ? undefined
      : x.t("torrents.peers.peers", { count: t.now.peersInAll }),
  ].filter((p) => p !== undefined);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-48">
          {x.t("torrents.peers.connected", { count: peers.length })}
          {known.length === 0 ? null : (
            <span className="text-muted-foreground">
              {" · "}
              {x.t("torrents.peers.known", { who: x.joined(known) })}
            </span>
          )}
        </p>
        {offered(t, "ask_for_peers") ? (
          <Button ref={addButton} size="sm" variant="outline" onClick={() => setAdding(true)}>
            <UserPlus aria-hidden />
            {x.t("torrents.peers.add")}
          </Button>
        ) : null}
      </div>
      {peers.length === 0 ? null : (
        <Table aria-label={x.t("torrents.pane.peers")}>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead
                  key={c.key}
                  aria-sort={
                    by === c.key ? ("number" in c ? "descending" : "ascending") : undefined
                  }
                  className={cn(head, "number" in c && "text-end")}
                >
                  <Button
                    variant="ghost"
                    size="block"
                    className={cn(
                      "gap-1 rounded-sm text-xs hover:bg-transparent dark:hover:bg-transparent",
                      by === c.key && "text-foreground",
                    )}
                    onClick={() => setBy(c.key)}
                  >
                    {x.t(`torrents.peers.${c.key}`)}
                    {by === c.key && "number" in c ? (
                      <ArrowDown aria-hidden className="size-3" />
                    ) : null}
                  </Button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {(every ? peers : peers.slice(0, SHOWN)).map((p) => (
              <TableRow key={`${p.address} ${p.port} ${p.transport}`}>
                <TableCell className={cn(cell, "font-mono select-text")} dir="ltr">
                  {p.address.includes(":") ? `[${p.address}]` : p.address}
                  <span className="text-muted-foreground">:{p.port}</span>
                </TableCell>
                <TableCell className={cn(cell, "max-w-40 truncate")} title={p.app}>
                  <bdi>{p.app}</bdi>
                </TableCell>
                <TableCell className={cell}>
                  <Letters flags={p.flags} />
                </TableCell>
                <TableCell className={cn(cell, "text-end")}>{x.percent(p.has)}</TableCell>
                <TableCell className={cn(cell, "text-end")}>{speed(p.down)}</TableCell>
                <TableCell className={cn(cell, "text-end")}>{speed(p.up)}</TableCell>
                <TableCell className={cn(cell, "text-end")}>
                  {p.received > 0 ? x.bytes(p.received) : ""}
                </TableCell>
                <TableCell className={cn(cell, "text-end")}>
                  {p.sent > 0 ? x.bytes(p.sent) : ""}
                </TableCell>
                <TableCell className={cell}>{found(p)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {!every && peers.length > SHOWN ? (
        <Button size="sm" variant="outline" className="self-start" onClick={() => setEvery(true)}>
          {x.t("torrents.peers.every", { count: peers.length })}
        </Button>
      ) : null}
      {peers.length === 0 ? null : (
        <div>
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={legend}
            className="-ms-2"
            onClick={() => setLegend(!legend)}
          >
            <ChevronDown aria-hidden className={cn(!legend && "-rotate-90 rtl:rotate-90")} />
            {x.t("torrents.peers.legend")}
          </Button>
          {legend ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              {letters
                .filter((l) => peers.some((p) => p.flags.includes(l)))
                .map((l) => (
                  <div key={l} className="col-span-2 grid grid-cols-subgrid">
                    <dt className="font-mono">{l}</dt>
                    <dd className="text-muted-foreground">
                      {x.t(`torrents.letter.${letterKey(l)}`)}
                    </dd>
                  </div>
                ))}
            </dl>
          ) : null}
        </div>
      )}
      {adding ? (
        <PeersAsk t={t} put={put} from={addButton} onClose={() => setAdding(false)} />
      ) : null}
    </div>
  );
}

const lettersOf = (flags: string) => letters.filter((l) => flags.includes(l));

/** What goes on with a peer, in the letters torrent apps use, each with its words. */
function Letters({ flags }: { flags: string }) {
  const x = useText();
  const said = lettersOf(flags);
  const words = said.map((l) => x.t(`torrents.letter.${letterKey(l)}`));
  return (
    <span title={said.map((l, i) => `${l}: ${words[i]}`).join("\n")}>
      <span aria-hidden className="font-mono">
        {said.join("")}
      </span>
      <span className="sr-only">{words.join(", ")}</span>
    </span>
  );
}

// How peers are found besides trackers: off for one torrent, or for all in Settings.
const ways = [
  { key: "dht", setting: "dht" },
  { key: "peerExchange", setting: "peer_exchange" },
] as const;
function OtherWay({
  t,
  of,
  setting,
  put,
}: {
  t: Torrent;
  of: (typeof ways)[number]["key"];
  setting: (typeof ways)[number]["setting"];
  put: Put;
}) {
  const x = useText();
  const now = useStoreNow();
  const offForAll = useTorrentSetting<boolean>(setting).value === false;
  return (
    <Label row className="min-h-9 justify-between gap-3">
      <span className="flex min-w-0 flex-col">
        {x.t(`code.setting.torrents.${setting}`)}
        <span className="text-xs text-muted-foreground">
          {x.t(offForAll ? "torrents.trackers.offForAll" : `code.setting.torrents.${setting}Hint`)}
        </span>
      </span>
      <Switch
        checked={!offForAll && t.spec[of] !== false}
        disabled={offForAll}
        onCheckedChange={(to) =>
          void put({ [of]: to ? null : false }).then((no) => no && now().toast(unsavedToast(no)))
        }
      />
    </Label>
  );
}

export function Trackers({
  t,
  whole,
  acts,
  put,
}: {
  t: Torrent;
  whole: Torrent;
  acts: TorrentActs;
  put: Put;
}) {
  const x = useText();
  const now = useStoreNow();
  const editButton = useRef<HTMLButtonElement>(null);
  // As the core has them when the window opens: what shows may be some seconds old.
  const [editing, setEditing] = useState<ReadonlyArray<Tracker>>();
  const fresh = async () => (await now().getTorrent(t.ref.id))?.trackers ?? [];
  const save = async (from: ReadonlyArray<Tracker>, text: string) => {
    if (text === textOfTrackers(from)) return undefined;
    let has: ReadonlyArray<Tracker>;
    try {
      has = await fresh();
    } catch (e) {
      return unsavedBy(e);
    }
    return put({ trackers: trackersNow(from, trackersOfText(text), has) });
  };
  const all = whole.trackers ?? [];
  const isDhtOff = useTorrentSetting<boolean>("dht").value === false;
  const some = (n: number | undefined) => (n === undefined ? "" : x.number(n));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-48 text-muted-foreground">
          {x.t(t.private ? "torrents.trackers.private" : "torrents.trackers.about")}
        </p>
        {offered(t, "ask_for_peers") ? (
          <WorkingButton
            size="sm"
            variant="outline"
            icon={<Radio aria-hidden />}
            press={() => acts.run([t], "ask_for_peers")}
          >
            {x.t("torrents.trackers.ask")}
          </WorkingButton>
        ) : null}
        <WorkingButton
          ref={editButton}
          size="sm"
          variant="outline"
          icon={<Pencil aria-hidden />}
          press={() => fresh().then(setEditing, () => setEditing(all))}
        >
          {x.t("torrents.trackers.edit")}
        </WorkingButton>
      </div>
      {all.length === 0 ? (
        <p className="text-muted-foreground">
          {x.t(
            !t.private && (isDhtOff || t.spec.dht === false)
              ? "torrents.trackers.nobody"
              : "torrents.trackers.none",
          )}
        </p>
      ) : (
        <Table reached aria-label={x.t("torrents.pane.trackers")}>
          <TableHeader>
            <TableRow>
              {(["tracker", "tier", "state", "seeds", "peers", "downloads", "next"] as const).map(
                (c) => (
                  <TableHead
                    key={c}
                    className={cn(head, c !== "tracker" && c !== "state" && "text-end")}
                  >
                    {x.t(`torrents.trackers.${c}`)}
                  </TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {all.map((k) => (
              <TableRow key={k.url}>
                <TableCell
                  className={cn(cell, "max-w-72 truncate font-mono select-text")}
                  title={k.url}
                  dir="ltr"
                >
                  {k.url}
                </TableCell>
                <TableCell className={cn(cell, "text-end")}>{x.number(k.tier + 1)}</TableCell>
                <TableCell
                  className={cn(cell, "max-w-60 truncate", k.is === "failed" && "text-destructive")}
                  title={k.says}
                >
                  {k.is === undefined ? "" : x.t(`torrents.trackers.is.${k.is}`)}
                  {k.says ? (
                    <span className="text-muted-foreground">
                      {": "}
                      <bdi>{k.says}</bdi>
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={cn(cell, "text-end")}>{some(k.seeds)}</TableCell>
                <TableCell className={cn(cell, "text-end")}>{some(k.peers)}</TableCell>
                <TableCell className={cn(cell, "text-end")}>{some(k.downloads)}</TableCell>
                <TableCell className={cn(cell, "text-end")}>
                  {k.next === undefined ? "" : x.due(k.next)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {t.private ? null : (
        <div className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">
            {x.t("torrents.trackers.without")}
          </h3>
          {ways.map(({ key, setting }) => (
            <OtherWay key={key} t={t} of={key} setting={setting} put={put} />
          ))}
        </div>
      )}
      {whole.webSeeds ? (
        <div>
          <h3 className="pb-1 text-xs font-medium text-muted-foreground">
            {x.t("torrents.trackers.web")}
          </h3>
          {whole.webSeeds.map((w) => (
            <p key={w} dir="ltr" className="font-mono text-xs [overflow-wrap:anywhere] select-text">
              {w}
            </p>
          ))}
        </div>
      ) : null}
      {editing ? (
        <TextAsk
          title={x.t("torrents.trackers.title")}
          about={x.t("torrents.trackers.how")}
          shown={textOfTrackers(editing)}
          example="udp://tracker.example.org:1337/announce"
          go={x.t("torrents.trackers.save")}
          empty
          from={editButton}
          takes={isTrackerLine}
          save={(text) => save(editing, text)}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </div>
  );
}
