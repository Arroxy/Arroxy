// Downloads: the paste bar at the window's top, what Arroxy has to tell, then every
// download (`DownloadsList`).  Every button is an action the core sent, on a
// task or on a set of them; one marked `confirm` asks first.
import { BUILT_IN_PREFIX } from "@arroxy/contract/base";
import { Pause } from "lucide-react";
import { CrashGuard } from "@/components/crash-guard";
import { NoticeLine } from "@/components/notice";
import { column, TopPanel } from "@/components/page";
import { TopBarSlot } from "@/components/top-bar";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { CameOverNotice } from "@/screens/upgrade/CameOver";
import type { Imported } from "@/screens/upgrade/oldData";
import { useStore } from "@/store";
import { useActionText } from "@/view/action";
import { pasteIsOne } from "@/view/paste";
import { questionOf } from "@/view/task";
import { DayTip, isViewTip, useDayTip } from "./DayTip";
import { DownloadsList, useDownloadsList } from "./DownloadsList";
import { GettingText } from "./GettingText";
import { LinksOffer } from "./LinksOffer";
import { useAddFlow } from "./addFlow";
import { PasteBar } from "./PasteBar";

export function QueueScreen({
  selected,
  onSelect,
}: {
  selected: string | undefined;
  /** Opens a task's details, or none; `through`: the tasks they step through. */
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
}) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  // The paste as the bar shows it, without one just cleared.
  const { paste, reading } = useAddFlow();
  // A paste of one link holds its buttons on its row, which is not there while the link is read.
  const buttonsComing = pasteIsOne(paste) && reading;
  const shows = useDownloadsList({ selected, onSelect });
  const { list, told } = shows;
  const tip = useDayTip(shows.forTip);
  // The paused queue's way back, which the banner holds, and what the going
  // queue offers of every download, in the core's order, on the chips' line.
  const resume = s.queue.actions.find((a) => a.code === "resume_downloads");
  const ofAll = s.queue.actions.filter(
    (a) => a.code === "resume_all" || a.code === "pause_downloads",
  );
  // The downloads in Paused its Resume leaves there: all but those it reaches.
  const stay =
    resume?.reach === undefined
      ? 0
      : (s.queue.sections?.find((c) => c.key.section === "paused")?.count ?? 0) -
        resume.reach.count;

  return (
    <div ref={shows.ref} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <TopPanel title={x.t("nav.queue")}>
        <CrashGuard part="paste-bar" row>
          <PasteBar
            shown={selected}
            onChoose={(ids, at) => {
              // The one asked for, else the first that asks, else the first,
              // which asks once looked up.
              const first = ids.find((id) => {
                const t = s.tasks.find((u) => u.ref.id === id);
                return t !== undefined && questionOf(t) !== undefined;
              });
              const open = at ?? first ?? ids[0];
              if (open !== undefined) list.openTask(open, ids);
            }}
          />
        </CrashGuard>
      </TopPanel>
      <TopBarSlot />
      {/* Always some lines of the list, whatever the panel holds, but never most of a low window; what doesn't fit in them scrolls here. */}
      <div className="relative flex min-h-[min(14rem,50%)] flex-1 flex-col overflow-y-auto">
        <div data-ground="stage" data-column="notices">
          {resume ? (
            <div
              className={cn("flex items-center gap-2 border-b bg-muted/60 py-2 text-sm", column)}
            >
              <Pause className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                {x.t("queue.pausedBanner")}
                {stay > 0 ? ` ${x.t("queue.pausedBannerStay", { count: stay })}` : null}
              </span>
              <WorkingButton
                size="xs"
                variant="outline"
                className="ms-auto shrink-0"
                press={() => list.run(resume)}
              >
                {label(resume)}
              </WorkingButton>
            </div>
          ) : null}
          <GettingText queue={s.queue} run={list.run} />
          <LinksOffer />
          {told.map((n) => {
            const imported =
              n.code === "updated" || n.code === "old_data_came"
                ? (n.params as { readonly imported?: Imported } | undefined)?.imported
                : undefined;
            const row = cn("border-b bg-muted/60 py-2", column);
            if (imported !== undefined)
              return (
                <CameOverNotice
                  key={n.id}
                  n={n}
                  imported={imported}
                  run={list.run}
                  className={row}
                />
              );
            // The device it is about is this one, which its own words can't know.
            const gone =
              n.code === "device_profile_removed"
                ? (n.params as { readonly profile: string; readonly now: string })
                : undefined;
            return (
              <NoticeLine
                key={n.id}
                n={n}
                run={list.run}
                className={row}
                words={
                  gone &&
                  x.t(
                    gone.profile.startsWith(BUILT_IN_PREFIX)
                      ? "queue.profileHidden"
                      : "queue.profileRemoved",
                    {
                      profile: x.name.profile(gone.profile),
                      now: x.name.profile(gone.now),
                    },
                  )
                }
              />
            );
          })}
        </div>
        <DownloadsList
          of={shows}
          actions={ofAll}
          tip={tip ? <DayTip of={tip} /> : undefined}
          points={tip && isViewTip(tip.id) ? tip.id : undefined}
          pasted={paste.length}
          quiet={buttonsComing}
        />
      </div>
      {list.dialog}
    </div>
  );
}
