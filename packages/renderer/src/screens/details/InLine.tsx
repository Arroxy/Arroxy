// A download's own way through the queue: started, looked up, a slot, its
// files; what holds it there; its site's door and numbers; and what the site
// answered lately.
import {
  ArrowDown,
  type LucideIcon,
  Pause,
  Play,
  RefreshCw,
  ScanSearch,
  SquareStack,
  Workflow,
} from "lucide-react";
import { useMemo } from "react";
import { Countdown } from "@/components/countdown";
import { Button } from "@/components/ui/button";
import { doorIcon, type Holds, limitIcon, SiteLimits } from "@/screens/queue/SiteLimits";
import { SiteAnswers } from "./SiteAnswers";
import { ledTo } from "@/screens/queue/QueueView";
import { useWords } from "@/i18n";
import { formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type Task, useGates, useQueued, useSlots } from "@/store";
import {
  accountDoors,
  type Door,
  doorOf,
  doorTone,
  heldBy,
  HERE,
  placesIn,
  queuedOf,
} from "@/view/queueSites";
import { waitOf } from "@/view/task";

/** Whether the tab has anything to show of `t`: it still goes on, or waits. */
export const hasLine = (t: Task): boolean => queuedOf(t) !== undefined;

/** The account whose line holds `t`, where its core says. */
const lineOf = (t: Task) => {
  const w = waitOf(t);
  return w?._tag === "held" ? w.hold.line?.account : undefined;
};

const shutTo = (d: Door, account: string | undefined) => d.is !== "open" && d.account === account;

export function InLine({ t }: { t: Task }) {
  const { t: say, lang, name } = useWords();
  const q = queuedOf(t);
  const site = q?.site ?? HERE;
  const gates = useGates(site === HERE ? undefined : site);
  // Without a site it follows every gate, none of which is this download's.
  const gate = site === HERE ? undefined : gates[0];
  const all = useQueued();
  const { most: slots } = useSlots();
  const running = useMemo(
    () => all.filter((k) => k.is === "running" && k.site !== HERE).length,
    [all],
  );
  if (q === undefined) return null;
  const account = lineOf(t);
  const held =
    q.is === "waiting" && !q.looking && !q.halted ? heldBy(gate, q.looked, account) : undefined;
  const holds: Holds | undefined = held && {
    by: held.by,
    until: held.until && String(held.until),
  };
  const ofSite = doorOf(gate);
  const door =
    (ofSite.is === "open" ? accountDoors(gate).find((d) => shutTo(d, account)) : undefined) ??
    ofSite;
  const halts = q.is === "paused" || q.halted;
  const p = t.steps.find((s) => s.state === "running")?.progress;
  const holdIcon: Readonly<Record<string, LucideIcon>> = {
    closed: doorIcon.closed,
    trying: doorIcon.trying,
    pause: limitIcon.pause,
    hour: limitIcon.hour,
    full: limitIcon.atOnce,
  };
  const first = halts
    ? ([Pause, say("details.line.paused")] as const)
    : ([Play, say("details.line.started")] as const);
  // One with nothing left to ask of a site waits for this computer alone.
  const path: ReadonlyArray<readonly [LucideIcon, string]> =
    site === HERE
      ? [
          first,
          ...(q.looked ? [[ArrowDown, say("details.line.downloaded")] as const] : []),
          [
            RefreshCw,
            say(q.is === "running" ? "details.line.converting" : "details.line.waitsToConvert"),
          ],
        ]
      : [
          first,
          [
            ScanSearch,
            q.looking
              ? say("queue.line.lookingUp")
              : q.looked
                ? say("queue.line.lookedUp")
                : say("details.line.lookUp"),
          ],
          [SquareStack, say("details.line.slot")],
          [ArrowDown, say("details.line.downloading")],
        ];
  const at = halts ? 0 : site === HERE || q.is === "running" ? path.length - 1 : q.looked ? 2 : 1;
  const place = placesIn(gate).get(q.id);
  const title = site === HERE ? say("queue.line.here") : name.site(site);
  const tone = holds?.by === "closed" ? doorTone(door) : "moves";
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex pt-1" aria-label={say("details.line.path")}>
        {path.map(([Step, says], i) => {
          const Icon = (i === at && holds && holdIcon[holds.by]) || Step;
          return (
            <li
              key={i}
              aria-current={i === at ? "step" : undefined}
              className="relative flex min-w-0 flex-1 flex-col items-center text-center"
            >
              {i > 0 ? (
                <span
                  aria-hidden
                  className={cn(
                    "absolute end-1/2 top-5 me-5 h-px w-[calc(100%-2.5rem)]",
                    i <= at ? "bg-primary/60" : "bg-border",
                  )}
                />
              ) : null}
              <span
                className={cn(
                  "mb-1 grid size-10 place-items-center rounded-full border",
                  i < at && "border-primary text-primary",
                  i > at && "text-muted-foreground",
                  i === at &&
                    (at === 0
                      ? "border-foreground bg-foreground text-background"
                      : tone === "look"
                        ? "border-warning bg-warning text-warning-foreground"
                        : tone === "refused"
                          ? "border-destructive bg-destructive text-background"
                          : "border-primary bg-primary text-primary-foreground"),
                )}
              >
                <Icon className="size-4.5" aria-hidden />
              </span>
              <span
                className={cn(
                  "text-xs text-balance",
                  i === at ? "font-medium" : "text-muted-foreground",
                )}
              >
                {i === at && holds ? say(`queue.line.holds.${holds.by}`) : says}
              </span>
              <span className="min-h-5 text-sm font-medium tabular-nums">
                {site !== HERE &&
                i === 2 &&
                at <= 2 &&
                !(at === 2 && holds) &&
                slots !== undefined ? (
                  <span className={cn(i !== at && "font-normal text-muted-foreground")}>
                    {say("queue.line.limits.of", {
                      used: formatNumber(lang, running),
                      most: formatNumber(lang, slots),
                    })}
                  </span>
                ) : i !== at ? null : q.is === "running" ? (
                  p?.total ? (
                    formatPercent(lang, (p.done ?? 0) / p.total)
                  ) : null
                ) : holds?.until === undefined ? null : (
                  <Countdown until={holds.until} />
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <section className="flex flex-col gap-3 border-t pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 truncate text-sm font-medium">
            <bdi>{title}</bdi>
          </h3>
          {place === undefined ? null : (
            <span className="shrink-0 text-sm text-muted-foreground">
              {place === 0
                ? say("details.line.isNext")
                : say("queue.line.place", { place: place + 1 })}
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            className="ms-auto"
            onClick={() => ledTo.set({ site, id: q.id })}
          >
            <Workflow aria-hidden />
            {say("details.line.show")}
          </Button>
        </div>
        {site === HERE || gate === undefined ? null : (
          <SiteLimits
            gate={gate}
            holds={holds}
            account={account}
            first={q.id}
            silent={q.hold === "no_answer"}
          />
        )}
      </section>
      {site === HERE || gate === undefined ? null : <SiteAnswers key={site} gate={gate} />}
    </div>
  );
}
