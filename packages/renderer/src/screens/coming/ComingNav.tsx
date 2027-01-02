// The sidebar's Coming soon entry: the features Arroxy plans, quietly, below
// the screens it has. One entry, smaller and dimmer than the screens, with the
// features' count, opens a menu of them under their stages, each item opening
// its preview page, with a thumb beside it that votes; collapsed to icons, the
// entry is its icon and opens the same menu. Items are ordinary, never the
// disabled look.
import { useRef } from "react";
import { CircleCheck, Rocket, ThumbsUp, type LucideIcon } from "lucide-react";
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
} from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { useOff } from "@/store";
import { STAGES, stillComing } from "@/view/coming";
import { useOffersExtension } from "@/view/extension";
import type { At, Screen } from "@/view/nav";
import { useAsks } from "@/view/asking";
import { useVote, useVotes, useVoting, voteKey } from "@/view/votes";

/**
 * An entry of the menu, with its thumb as an item of its own beside it:
 * asking is on, it opens the entry's page with its question; off, it votes.
 */
function MenuEntry({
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
  const { sent, noted } = useVotes();
  const ask = useAsks()("vote");
  const voting = useVoting();
  const { busy, vote } = useVote({ kind: "feature", id });
  const name = x.t(`coming.${id}.name`);
  const key = voteKey({ kind: "feature", id });
  const done = sent.includes(key);
  const entry = useRef<HTMLDivElement>(null);
  return (
    <div className="flex items-center">
      <DropdownMenuItem
        ref={entry}
        className="min-w-0 flex-1 aria-[current=page]:font-medium aria-[current=page]:text-sidebar-primary aria-[current=page]:focus:**:text-sidebar-primary"
        aria-current={here ? "page" : undefined}
        data-coming={id}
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
      {voting && done && noted === key ? (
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
      {noted?.startsWith("feature:") === true ? x.t("coming.vote.chip") : ""}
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
  const coming = stillComing(useOff(), useOffersExtension());
  // One with a place of its own on the sidebar is lit there.
  const here = screen === "coming" ? coming.find((c) => c.id === at.coming)?.id : undefined;
  const stages = STAGES.filter((stage) => coming.some((c) => c.stage === stage));
  return (
    <SidebarGroup className="py-0">
      <NotedLive />
      <SidebarMenu>
        <SidebarMenuItem data-entry="coming">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <SidebarMenuButton
                  size="sm"
                  data-coming-menu=""
                  isActive={here !== undefined}
                  className="text-sidebar-foreground/70 data-active:text-sidebar-primary"
                  tooltip={x.t("nav.coming")}
                />
              }
            >
              <Rocket aria-hidden />
              <span>{x.t("nav.coming")}</span>
              <span aria-hidden className="ms-auto text-xs tabular-nums">
                {x.number(coming.length)}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="inline-end" align="start" className="w-max min-w-52">
              {stages.map((stage) => (
                <DropdownMenuGroup key={stage}>
                  <DropdownMenuLabel>{x.t(`coming.stage.${stage}`)}</DropdownMenuLabel>
                  {coming
                    .filter((c) => c.stage === stage)
                    .map(({ id, icon }) => (
                      <MenuEntry key={id} id={id} icon={icon} here={here === id} go={go} />
                    ))}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}
