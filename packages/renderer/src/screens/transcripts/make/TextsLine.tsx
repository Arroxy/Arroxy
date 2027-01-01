// The transcripts being made, as one line: how many are done, what goes on now
// and how far it is, one Stop, what it asks the person, and those that ended
// without one, to try again or leave.  On Transcripts it is the queue's figure
// (contract, `makingText`), so it counts what was asked for on any screen or by
// any client; on a list's page, that of what the list holds alone, and so are
// its Stop and the rest.  It goes by itself once there is nothing to tell.
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import {
  AudioLines,
  ChevronDown,
  ChevronRight,
  CirclePause,
  Hourglass,
  Languages,
  ScrollText,
  TriangleAlert,
} from "lucide-react";
import { KeepsFocus } from "@/components/keeps-focus";
import { Bar } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type Action,
  type LibraryItem,
  type Queue,
  useMatches,
  useOfQueue,
  useRead,
} from "@/store";
import { useAct, useActionText } from "@/view/action";
import { type At, useGo } from "@/view/nav";
import { lineShows } from "./askFirst";
import { Getting } from "./OneText";
import { SayLanguages } from "./SayLanguages";
import { endedOn, idOf, useMakingMoves, useWorkWords } from "./words";

type Making = NonNullable<Queue["makingText"]>;
type Tally = NonNullable<Making["unwritten"]>;
type Now = NonNullable<Making["now"]>;
/** What a list's page has of the texts being made of what it holds, and offers on them. */
export interface OfList {
  readonly making: Making | undefined;
  readonly actions: ReadonlyArray<Action>;
}
/** How many of those without a transcript the open list names. */
const NAMED = 30;

/** Whether any goes on by itself: one is being made, or a site is asked for its captions. */
const moves = ({ together, held }: Making): boolean =>
  together.done < together.asked && held === undefined;

const isSame = (a: Now, b: Now) =>
  idOf(a.of) === idOf(b.of) && a.work.does === b.work.does && a.work.to === b.work.to;
/** How many are made of how many: of the one being made's kind, else transcripts before translations. */
const countsOf = ({ together: { asked, done, translations: t }, now }: Making) => {
  const speech = { asked: asked - (t?.asked ?? 0), done: done - (t?.done ?? 0) };
  const translating =
    now === undefined ? speech.done >= speech.asked : now.work.does === "translation";
  return { translating, ...((translating ? t : speech) ?? { asked, done }) };
};
/** That figure in words. */
export function useHowMany() {
  const x = useText();
  return (making: Making): string => {
    const { translating, asked, done } = countsOf(making);
    return asked === 1
      ? x.t(translating ? "making.oneTranslation" : "making.one")
      : x.t(translating ? "making.manyTranslations" : "making.many", {
          done: x.number(done),
          total: x.number(asked),
        });
  };
}

/** `of`: a list's own; absent: the whole line. */
export function TextsLine({ of }: { of?: OfList }) {
  const x = useText();
  const all = useOfQueue((q) => q.makingText);
  const line = useOfQueue((q) => q.actions);
  useEffect(lineShows, []);
  const its = of === undefined ? all : of.making;
  const making = useMemo(() => {
    // A list isn't watched: how far its one is, the queue says.
    return its?.now !== undefined && all?.now !== undefined && isSame(its.now, all.now)
      ? { ...its, now: all.now }
      : its;
  }, [its, all]);
  if (making === undefined) return null;
  const by = (code: string) => (of?.actions ?? line).find((a) => a.code === code);
  const { together, languageNeeded, paused, unwritten } = making;
  const goes = together.done < together.asked;
  const stop = by("stop_making_text");
  return (
    <section
      aria-label={x.t("making.work")}
      className="flex flex-col divide-y rounded-xl border bg-card text-sm"
    >
      {goes ? (
        <Going
          making={making}
          stop={stop}
          behind={
            of !== undefined &&
            making.held === undefined &&
            making.now === undefined &&
            all?.now !== undefined
          }
        />
      ) : null}
      {languageNeeded === undefined ? null : (
        <Asks tally={languageNeeded} stop={goes ? undefined : stop} />
      )}
      {paused === undefined ? null : (
        <Held count={paused.count} resume={line.find((a) => a.code === "resume_downloads")} />
      )}
      {unwritten === undefined ? null : (
        <Ended tally={unwritten} again={by("make_texts_again")} dismiss={by("dismiss_unwritten")} />
      )}
    </section>
  );
}

/** Ends all the line counts, and says so where that is more than one. */
function Stop({ stop }: { stop: Action }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const count = stop.reach?.count ?? 1;
  return (
    <WorkingButton
      size="sm"
      variant="outline"
      aria-label={count > 1 ? undefined : label(stop)}
      press={() => act(stop)}
    >
      {count > 1 ? x.t("making.stopAll", { count }) : x.t("details.transcript.stop")}
    </WorkingButton>
  );
}

/** `behind`: none of a list's is being made, though some could be, while one that isn't its own is. */
function Going({
  making,
  stop,
  behind,
}: {
  making: Making;
  stop: Action | undefined;
  behind: boolean;
}) {
  const x = useText();
  const words = useWorkWords();
  const howMany = useHowMany();
  const { asked, done } = countsOf(making);
  const { now } = making;
  const on = moves(making) && !behind;
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {on ? (
        <Spinner aria-hidden className="shrink-0" />
      ) : (
        <Hourglass aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span role="status" className="font-semibold tabular-nums">
          {howMany(making)}
        </span>
        <span className="truncate text-xs text-muted-foreground tabular-nums">
          {now !== undefined
            ? x.joined([words(now.work), now.title])
            : x.t(
                behind ? "making.state.waiting" : on ? "making.state.asking_site" : "making.rest",
              )}
        </span>
        {now?.work.state === "getting_model" ? (
          <Getting does={now.work.does} />
        ) : (
          <Bar
            ratio={(done + (now?.work.done ?? 0)) / asked}
            tone={on ? "running" : "waiting"}
            label={x.t("making.work")}
          />
        )}
      </span>
      {stop === undefined ? null : <Stop stop={stop} />}
    </div>
  );
}

function Line({ icon, says, children }: { icon: ReactNode; says: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-3 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
        {icon}
        <span className="min-w-0">{says}</span>
      </span>
      <span className="flex flex-wrap gap-2">{children}</span>
    </div>
  );
}

/** `stop`: where no line above has it, as all that is left waits for a language since an older round. */
function Asks({ tally, stop }: { tally: Tally; stop: Action | undefined }) {
  const x = useText();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Line
        icon={<Languages aria-hidden className="text-warning" />}
        says={x.t("making.language.many", { count: tally.count })}
      >
        <Button size="sm" onClick={() => setOpen(true)}>
          {x.t("making.language.pick")}
        </Button>
        {stop === undefined ? null : <Stop stop={stop} />}
      </Line>
      {open ? (
        <SayLanguages of={tally.of} count={tally.count} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function Held({ count, resume }: { count: number; resume: Action | undefined }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  return (
    <Line
      icon={<CirclePause aria-hidden className="text-muted-foreground" />}
      says={x.t("making.held", { count })}
    >
      {resume === undefined ? null : (
        <WorkingButton size="sm" variant="outline" press={() => act(resume)}>
          {label(resume)}
        </WorkingButton>
      )}
    </Line>
  );
}

function Ended({
  tally,
  again,
  dismiss,
}: {
  tally: Tally;
  again: Action | undefined;
  dismiss: Action | undefined;
}) {
  const x = useText();
  const act = useAct();
  const list = useId();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <Line
        icon={<TriangleAlert aria-hidden className="text-warning" />}
        says={
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={open}
            aria-controls={open ? list : undefined}
            className="-mx-1 -my-0.5 h-auto px-1 text-start text-sm font-normal whitespace-normal"
            onClick={() => setOpen(!open)}
          >
            {x.t("making.ended", { count: tally.count })}
            <Chevron className={open ? undefined : "rtl:-scale-x-100"} aria-hidden />
          </Button>
        }
      >
        {again === undefined ? null : (
          <WorkingButton size="sm" variant="outline" press={() => act(again)}>
            {x.t("making.again")}
          </WorkingButton>
        )}
        {dismiss === undefined ? null : (
          <WorkingButton size="sm" variant="ghost" press={() => act(dismiss)}>
            {x.t("making.dismiss")}
          </WorkingButton>
        )}
      </Line>
      {open ? <Which id={list} tally={tally} /> : null}
    </div>
  );
}

function Which({ id, tally }: { id: string; tally: Tally }) {
  const x = useText();
  const words = useWorkWords();
  const records = useRead<LibraryItem>(tally.of, tally.count, NAMED).records ?? [];
  const more = records.length === 0 ? 0 : tally.count - records.length;
  return (
    <ul id={id} className="flex max-h-60 flex-col gap-1.5 overflow-y-auto ps-11 pe-4 pb-3">
      {records.map((i) => {
        const work = endedOn(i);
        return (
          <li key={`${i.ref.site} ${i.ref.id}`}>
            <span dir="auto" className="block truncate" title={i.message}>
              {i.message}
            </span>
            {work === undefined ? null : (
              <span className="block text-xs text-muted-foreground">{words(work)}</span>
            )}
          </li>
        );
      })}
      {more > 0 ? (
        <li className="text-xs text-muted-foreground">
          {x.t("queue.gettingTextMore", { count: more })}
        </li>
      ) : null}
    </ul>
  );
}

/** Makes a transcript of all `action` reaches, with where from; second to the line of those being made, while that stands beside it (`going`). */
export function MakeAll({ action, going }: { action: Action | undefined; going: boolean }) {
  const x = useText();
  const act = useAct();
  return action?.reach === undefined ? null : (
    <WorkingButton
      size="sm"
      variant={going ? "outline" : "default"}
      icon={<AudioLines aria-hidden />}
      title={x.t("making.how")}
      press={() => act(action)}
    >
      {x.t("making.all", { count: action.reach.count })}
    </WorkingButton>
  );
}

/** A playlist's own details in Downloads: the transcripts of its finished videos, and the way to its page of them, by its `item`. */
export function ListTexts({ list, item }: { list: string; item: At["list"] }) {
  const x = useText();
  const go = useGo();
  const its = useMatches({ _tag: "task", where: { origin: [list] } });
  const make = its?.actions.find((a) => a.code === "make_text");
  const moved = useMakingMoves();
  const held = useRead<LibraryItem>(
    item && { _tag: "item", where: { list: [{ site: item.site, id: item.id }] } },
    moved,
    1,
  );
  const line = { making: held.making, actions: held.actions ?? [] };
  if (its === undefined) return null;
  return (
    <KeepsFocus className="flex flex-col items-start gap-3 text-sm">
      <p className={make === undefined ? "text-muted-foreground" : "font-medium"}>
        {make?.reach === undefined
          ? x.t("making.listNone")
          : x.t("making.list", { count: make.reach.count })}
      </p>
      {item === undefined ? null : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => go("transcripts", { list: { site: item.site, id: item.id } })}
        >
          <ScrollText aria-hidden />
          {x.t("transcripts.read")}
        </Button>
      )}
      <MakeAll action={make} going={line.making !== undefined} />
      {make === undefined ? null : (
        <p className="text-xs text-muted-foreground">{x.t("making.how")}</p>
      )}
      <div className="w-full">
        <TextsLine of={line} />
      </div>
    </KeepsFocus>
  );
}

/** How many videos wait for the person to say what language they are in. */
export const useTextsAsk = () => useOfQueue((q) => q.makingText?.languageNeeded?.count ?? 0);

/** Beside the page's name in the sidebar, from any page: transcripts are being made, or Arroxy asks something about them. */
export function Busy() {
  const x = useText();
  const asks = useTextsAsk();
  const goes = useOfQueue((q) => q.makingText !== undefined && moves(q.makingText));
  if (asks === 0 && !goes) return null;
  const says = asks > 0 ? x.t("making.language.many", { count: asks }) : x.t("making.work");
  return (
    <span
      role="img"
      aria-label={says}
      title={says}
      className={cn(
        "ms-auto flex",
        // On the icon rail, what waits for the person stands at the icon's corner; work alone says nothing there.
        asks > 0
          ? "group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:end-0 group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:rounded-full group-data-[collapsible=icon]:bg-sidebar group-data-[collapsible=icon]:[&>svg]:size-3"
          : "group-data-[collapsible=icon]:hidden",
      )}
    >
      {asks > 0 ? (
        <Languages aria-hidden className="text-warning" />
      ) : (
        <Spinner aria-hidden className="size-3.5 text-muted-foreground" />
      )}
    </span>
  );
}
