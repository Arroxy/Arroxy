// What one torrent, or several picked, offer under ⋯ and a right click.
import type { ComponentProps, ReactNode } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Gauge,
  ListOrdered,
  Pencil,
  SlidersHorizontal,
  Sprout,
  UserPlus,
} from "lucide-react";
import { keysOf } from "@/commands/dispatch";
import { ActionIcon } from "@/components/action-icon";
import { keysText } from "@/components/shortcut";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import type { Torrent } from "@/store";
import { hasPlace, linePlaces } from "@arroxy/client/torrentLine";
import { offeredOn } from "@/view/torrents";
import { copied, labelOn, type TorrentActs, type Way, ways, wayText } from "./acts";
import { SortingItems } from "./sorting";

const verbs = [
  "mend_torrent",
  "pause",
  "resume",
  "start_now",
  "stop_sharing",
  "share_again",
  "ask_for_peers",
  "check_files",
  "leave_in_place",
  "move_files",
];

// Those whose files go.
const drops: ReadonlySet<string> = new Set(["trash_torrent", "delete_torrent"]);

const placeIcons = {
  front: ArrowUpToLine,
  up: ArrowUp,
  down: ArrowDown,
  end: ArrowDownToLine,
} as const;

export function TorrentMenu({
  ts,
  acts,
  ...place
}: {
  ts: ReadonlyArray<Torrent>;
  acts: TorrentActs;
} & Partial<ComponentProps<typeof DropdownMenuContent>>) {
  const x = useText();
  const item = (code: string) => {
    const a = offeredOn(ts, code);
    return a === undefined ? null : (
      <DropdownMenuItem
        key={code}
        variant={drops.has(code) ? "destructive" : "default"}
        onClick={() => void acts.run(ts, code)}
      >
        <ActionIcon code={code} />
        {code === "start_now" ? (
          <Hinting hint={x.t("torrents.startNowHint")}>{labelOn(x, ts, a)}</Hinting>
        ) : (
          labelOn(x, ts, a)
        )}
        {code === "remove_torrent" ? <Keys of="row.remove" /> : null}
      </DropdownMenuItem>
    );
  };
  const way = (key: Way, icon?: ReactNode) => {
    const having = ts.filter((t) => t.spec[key] === true).length;
    const on = having === ts.length;
    return (
      <DropdownMenuCheckboxItem
        key={key}
        closeOnClick={false}
        checked={on}
        mixed={having > 0 && !on}
        onCheckedChange={() => void acts.way(ts, key, !on)}
      >
        {icon}
        <Hinting hint={x.t(`${wayText[key]}Hint`)}>{x.t(wayText[key])}</Hinting>
      </DropdownMenuCheckboxItem>
    );
  };
  const [one] = ts;
  // One on its way out offers its removal again, under a code of its own.
  const last = ["remove_torrent", "remove", ...drops].map(item);
  return (
    <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48" {...place}>
      {verbs.map(item)}
      <SortingItems ts={ts} acts={acts} />
      <DropdownMenuItem onClick={() => acts.limits(ts)}>
        <Gauge aria-hidden />
        {x.t("torrents.limits.ask")}
      </DropdownMenuItem>
      {ts.some((t) => t.finished === undefined) ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SlidersHorizontal aria-hidden />
            {x.t("torrents.limits.how")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-w-72">
            {ways.map((key) => way(key))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : (
        // Of those that are whole, only how they are shared is left.
        way("superSeed", <Sprout aria-hidden />)
      )}
      {ts.some(hasPlace) ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ListOrdered aria-hidden />
            {x.t("table.line")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {linePlaces.map((to) => {
              const Icon = placeIcons[to];
              return (
                <DropdownMenuItem key={to} onClick={() => void acts.line(ts, to)}>
                  <Icon aria-hidden />
                  {x.t(`torrents.place.${to}`)}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {ts.length === 1 && one && offeredOn(ts, "ask_for_peers") ? (
        <DropdownMenuItem onClick={() => acts.peers(one)}>
          <UserPlus aria-hidden />
          {x.t("torrents.peers.add")}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Copy aria-hidden />
          {x.t("torrents.copy.menu")}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {copied
            // A private one gives no link.
            .map((what) => [what, what === "magnet" ? ts.filter((t) => !t.private) : ts] as const)
            .filter(([, of]) => of.length > 0)
            .map(([what, of]) => (
              <DropdownMenuItem key={what} onClick={() => void acts.copy(of, what)}>
                {x.t(`torrents.copy.${what}`, { count: of.length })}
              </DropdownMenuItem>
            ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {item("save_torrent_file")}
      {ts.length === 1 && one ? (
        <DropdownMenuItem onClick={() => acts.rename(one)}>
          <Pencil aria-hidden />
          {x.t("torrents.rename.ask")}
          <Keys of="row.rename" />
        </DropdownMenuItem>
      ) : null}
      {ts.length === 1 && one ? (
        <DropdownMenuItem onClick={() => acts.reveal(one)}>
          <ActionIcon code="show_folder" />
          {x.t("action.reveal")}
          <Keys of="row.reveal" />
        </DropdownMenuItem>
      ) : null}
      {last.some((i) => i !== null) ? <DropdownMenuSeparator /> : null}
      {last}
    </DropdownMenuContent>
  );
}

function Keys({ of }: { of: "row.rename" | "row.reveal" | "row.remove" }) {
  return (
    <DropdownMenuShortcut dir="ltr" aria-hidden>
      {keysText(keysOf(of))}
    </DropdownMenuShortcut>
  );
}
function Hinting({ hint, children }: { hint: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      {children}
      <span className="text-xs text-muted-foreground">{hint}</span>
    </span>
  );
}
