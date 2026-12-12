// The sidebar's "Coming" group: the features Arroxy plans, quietly, below the
// screens it has. One label folds the whole group (open to begin with, and
// kept across starts), the stages label their entries, and each entry opens
// its preview page; entries are smaller and dimmer than the screens but are
// ordinary buttons, never the disabled look. Collapsed to icons, one Coming
// icon opens a menu of the same entries.
import { useId, useRef, useState } from "react";
import { ChevronDown, CircleCheck, Rocket, ThumbsUp, type LucideIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { COMING, inStage, STAGES } from "@/view/coming";
import type { At, Screen } from "@/view/nav";
import { useVote, useVotes, useVoting } from "@/view/votes";
import { VoteThumb } from "./VoteThumb";

// Whether the group is open: a convenience of this window, kept across starts.
const foldKey = "arroxy.coming.open";
const foldedOpen = () => {
  try {
    return localStorage.getItem(foldKey) !== "0";
  } catch {
    return true;
  }
};
const keepFold = (open: boolean) => {
  try {
    localStorage.setItem(foldKey, open ? "1" : "0");
  } catch {
    // Not kept: it opens next time.
  }
};

/**
 * An entry of the collapsed menu, with its thumb as an item of its own beside
 * it: asking is on, it opens the entry's page with its question; off, it votes.
 */
function RailEntry({
  id,
  icon: Icon,
  here,
  go,
}: {
  id: string;
  icon: LucideIcon;
  here: boolean;
  go: (s: Screen, at?: At) => void;
}) {
  const x = useText();
  const { sent, ask, noted } = useVotes();
  const voting = useVoting();
  const { busy, vote } = useVote(id);
  const name = x.t(`coming.${id}.name`);
  const done = sent.includes(id);
  const entry = useRef<HTMLDivElement>(null);
  return (
    <div className="flex items-center">
      <DropdownMenuItem
        ref={entry}
        className="min-w-0 flex-1 aria-[current=page]:font-medium aria-[current=page]:text-sidebar-primary"
        aria-current={here ? "page" : undefined}
        onClick={() => go("coming", { coming: id })}
      >
        <Icon aria-hidden />
        {name}
        {voting && done ? (
          <ThumbsUp
            role="img"
            aria-label={x.t("coming.vote.sentLabel", { feature: name })}
            className="ms-auto size-3.5 fill-current text-sidebar-primary"
          />
        ) : null}
      </DropdownMenuItem>
      {voting && !done ? (
        <DropdownMenuItem
          className="shrink-0 px-1.5"
          aria-label={x.t("coming.vote.thumb", { feature: name })}
          disabled={busy}
          // Voting at once keeps the menu open, to say Noted by the entry.
          closeOnClick={ask}
          onClick={() => {
            if (ask) go("coming", { coming: id, ask: true });
            else void vote(false).then((went) => went && entry.current?.focus());
          }}
        >
          <ThumbsUp aria-hidden />
        </DropdownMenuItem>
      ) : null}
      {voting && done && noted === id ? (
        <span aria-hidden className="flex shrink-0 items-center gap-1 px-1.5 text-xs">
          <CircleCheck className="size-3.5 text-success" aria-hidden />
          {x.t("coming.vote.chip")}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Says "Noted" to a screen reader. It is in the page all the time, so a change
 * in it is announced; the chip beside the entry only shows.
 */
function NotedLive() {
  const x = useText();
  const { noted } = useVotes();
  return (
    <span role="status" className="sr-only">
      {noted === undefined ? "" : x.t("coming.vote.chip")}
    </span>
  );
}

export function ComingNav({
  screen,
  at,
  go,
}: {
  screen: Screen;
  at: At;
  go: (s: Screen, at?: At) => void;
}) {
  const x = useText();
  const { state } = useSidebar();
  const [open, setOpen] = useState(foldedOpen);
  const ids = useId();
  const here = screen === "coming" ? at.coming : undefined;
  // The group is always here, so it sees the connection end and the next one asked anew.
  useVoting();

  if (state === "collapsed")
    return (
      <SidebarGroup className="py-0">
        <NotedLive />
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    isActive={here !== undefined}
                    className="data-active:text-sidebar-primary"
                    tooltip={x.t("nav.coming")}
                    aria-label={x.t("coming.menuLabel")}
                  />
                }
              >
                <Rocket aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="inline-end" align="start" className="w-52">
                {STAGES.map((stage) => (
                  <DropdownMenuGroup key={stage}>
                    <DropdownMenuLabel>{x.t(`coming.stage.${stage}`)}</DropdownMenuLabel>
                    {inStage(stage).map(({ id, icon }) => (
                      <RailEntry key={id} id={id} icon={icon} here={here === id} go={go} />
                    ))}
                  </DropdownMenuGroup>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    );

  return (
    <SidebarGroup className="py-0">
      <NotedLive />
      <Collapsible
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          keepFold(next);
        }}
      >
        <CollapsibleTrigger
          title={x.t(open ? "coming.fold" : "coming.unfold")}
          className="flex h-8 w-full items-center gap-1 rounded-xl px-2 text-xs text-sidebar-foreground/70 ring-sidebar-ring outline-hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3"
        >
          <ChevronDown
            aria-hidden
            className={open ? "size-4" : "size-4 -rotate-90 rtl:rotate-90"}
          />
          <span>{x.t("nav.coming")}</span>
          <span aria-hidden className="ms-auto text-xs tabular-nums">
            {x.number(COMING.length)}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          {STAGES.map((stage) => (
            <div key={stage}>
              <div
                id={`${ids}-${stage}`}
                className="px-3 pt-1.5 pb-0.5 text-xs text-sidebar-foreground/60"
              >
                {x.t(`coming.stage.${stage}`)}
              </div>
              <SidebarMenu aria-labelledby={`${ids}-${stage}`}>
                {inStage(stage).map(({ id, icon: Icon }) => (
                  <SidebarMenuItem key={id}>
                    <SidebarMenuButton
                      size="sm"
                      isActive={here === id}
                      aria-current={here === id ? "page" : undefined}
                      data-coming={id}
                      className="text-sidebar-foreground/70 data-active:text-sidebar-primary"
                      onClick={() => go("coming", { coming: id })}
                    >
                      <Icon aria-hidden />
                      <span>{x.t(`coming.${id}.name`)}</span>
                    </SidebarMenuButton>
                    <VoteThumb id={id} name={x.t(`coming.${id}.name`)} />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </div>
          ))}
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  );
}
