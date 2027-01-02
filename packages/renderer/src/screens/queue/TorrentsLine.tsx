// The one line Downloads has about torrents, which have a page of their own:
// how many go on, and, until the person has answered that page's questions,
// what happens once one is downloaded.
import { useState } from "react";
import { EyeOff, Magnet, MoreHorizontal, Settings } from "lucide-react";
import { Hinted } from "@/components/hint";
import { column } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useSharingSays, useTorrentSetting } from "@/screens/torrents/FirstVisit";
import { useOff, useStoreNow, useTorrentCount } from "@/store";
import { useGo } from "@/view/nav";
import { type Group, groupOf, SHARE_BACK, type Sharing } from "@/view/torrents";
import { keepTorrentLook, readTorrentLook } from "@/view/torrentTable";

export function TorrentsLine() {
  const off = useOff();
  const [shown, setShown] = useState(() => readTorrentLook().line);
  const show = (line: boolean) => {
    keepTorrentLook({ ...readTorrentLook(), line });
    setShown(line);
  };
  return shown && off !== undefined && !off.has("torrents") ? <Line show={show} /> : null;
}

// What goes on, or can't without the person; what is paused or over asks for no look.
const told = ["need", "down", "line", "share"] as const satisfies ReadonlyArray<Group>;

function Line({ show }: { show: (line: boolean) => void }) {
  const x = useText();
  const go = useGo();
  const now = useStoreNow();
  const says = useSharingSays();
  const asked = useTorrentSetting<boolean>("asked");
  const rule = useTorrentSetting<Sharing>("sharing").value ?? SHARE_BACK;
  const need = useTorrentCount((t) => groupOf(t) === "need");
  const down = useTorrentCount((t) => groupOf(t) === "down");
  const line = useTorrentCount((t) => groupOf(t) === "line");
  const share = useTorrentCount((t) => groupOf(t) === "share");
  const counts = { need, down, line, share };
  const some = told.filter((k) => counts[k] > 0);
  if (some.length === 0) return null;
  // Until the questions are answered, what Arroxy ships holds: said here, as nothing else does.
  const first = asked.read && asked.value !== true;
  const more = x.t("torrents.line.more");
  return (
    <div
      role="group"
      aria-label={x.t("nav.torrents")}
      className={cn("flex flex-wrap items-center gap-2 border-b py-1.5 text-sm", column)}
    >
      <Magnet className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 basis-[min(18rem,calc(100%-1.5rem))]">
        <span className="font-medium">
          {x.t("torrents.line.says", {
            counts: x
              .lists({ type: "unit", style: "short" })
              .format(some.map((k) => x.t(`torrents.line.${k}`, { count: counts[k] }))),
          })}
        </span>
        {first ? (
          <>
            {" "}
            <span className="text-muted-foreground">
              {x.t("torrents.line.after", { says: says(rule) })}
            </span>
          </>
        ) : null}
      </span>
      <Button size="xs" variant="outline" onClick={() => go("torrents")}>
        {x.t(first ? "torrents.ask.change" : "torrents.line.show")}
      </Button>
      <DropdownMenu>
        <Hinted
          hint={more}
          render={
            <DropdownMenuTrigger
              render={<Button size="icon-xs" variant="ghost" aria-label={more} />}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </Hinted>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuItem
            onClick={() => {
              show(false);
              now().toast({ key: "torrents.line.hidden", undo: () => show(true) });
            }}
          >
            <EyeOff aria-hidden />
            {x.t("torrents.line.hide")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => go("settings", { settings: "torrents" })}>
            <Settings aria-hidden />
            {x.t("torrents.settings")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
