// Settings' Logs: what Arroxy did and what went wrong, the newest first, by
// day, from the core's small log file.  Each line reads in the person's
// language by its code, or in the log's own English where the catalog has no
// words for it, and opens as it stands in the file.  It is read as the page
// opens, never while finding, which draws every page.
import { memo, useEffect, useMemo, useState } from "react";
import { ChevronRight, Info, Wrench } from "lucide-react";
import { formatTime } from "@arroxy/client/format";
import { codeKey } from "@arroxy/client/text";
import { CopyButton } from "@/components/copy-button";
import { useSearching } from "@/components/find";
import { Group, Row } from "@/components/page";
import { ToneIcon } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { Toggle } from "@/components/ui/toggle";
import { useText } from "@/i18n";
import { type LogLine, useStore } from "@/store";

/** `open`: goes to the page, from the row that stands for it while finding. */
export function Logs({ open }: { open: () => void }) {
  const x = useText();
  const searching = useSearching();
  if (!searching) return <Lines />;
  return (
    <div className="rounded-lg border">
      <Row
        label={x.t("settings.section.logs")}
        hint={x.t("settings.logs.hint")}
        also={x.t("settings.also.logs")}
      >
        <Button size="sm" variant="outline" onClick={open}>
          {x.t("settings.aboutOpen")}
        </Button>
      </Row>
    </div>
  );
}

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly lines: ReadonlyArray<LogLine> }
  | { readonly _tag: "failed"; readonly why: unknown };

function Lines() {
  const s = useStore();
  const x = useText();
  const { logs } = s;
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [round, setRound] = useState(0);
  const [problems, setProblems] = useState(false);
  useEffect(() => {
    let shown = true;
    logs().then(
      (lines) => shown && setLoaded({ _tag: "ready", lines }),
      (why: unknown) => shown && setLoaded({ _tag: "failed", why }),
    );
    return () => void (shown = false);
    // The store's identity changes with every record it holds.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read once on opening, and on Try again
  }, [round]);
  const days = useMemo(
    () =>
      loaded._tag === "ready"
        ? byDay(
            loaded.lines.flatMap((l, at) =>
              problems && !l.problem ? [] : [{ at, l, ...wordsOf(x, l), time: x.timeOfDay(l.at) }],
            ),
          )
        : [],
    // The words are the language's and the names'; `x` itself is new with every tick of the clock.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- see above
    [loaded, problems, x.lang, x.name],
  );
  return (
    <>
      <div
        data-found={x.t("settings.section.logs")}
        className="-mb-2 flex flex-col gap-3 rounded-lg transition-colors"
      >
        <p className="px-1 text-sm text-muted-foreground">{x.t("settings.logs.hint")}</p>
        <div data-control className="flex flex-wrap items-center justify-between gap-2">
          <Toggle variant="outline" size="sm" pressed={problems} onPressedChange={setProblems}>
            {x.t("settings.logs.problems")}
          </Toggle>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              // A window in a browser has no file manager to show it in.
              s.shell ? void s.shell.showLogs() : s.toast({ key: "action.revealHere" })
            }
          >
            {x.t("action.reveal")}
          </Button>
        </div>
      </div>
      {loaded._tag === "loading" ? (
        <Spinner aria-label={x.t("common.loading")} />
      ) : loaded._tag === "failed" ? (
        <div role="alert" className="flex flex-col items-start gap-3 text-sm">
          {x.failure(loaded.why)}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setLoaded({ _tag: "loading" });
              setRound((n) => n + 1);
            }}
          >
            {x.t("whatsNew.retry")}
          </Button>
        </div>
      ) : days.length === 0 ? (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {x.t("explore.view.nothing")}
        </p>
      ) : (
        days.map((d) => (
          <Group key={d.at.toDateString()} title={x.dayHeading(d.at)}>
            {d.lines.map((l) => (
              <Line key={l.at} {...l} />
            ))}
          </Group>
        ))
      )}
    </>
  );
}

/** A line, its place in the log, which stays its own while others are hidden, and its words: what it says, what stands under that, and its time of day. */
type Worded = {
  readonly at: number;
  readonly l: LogLine;
  readonly name: string;
  readonly more?: string;
  readonly time: string;
};

// Drawn once: the page draws again with each record the store hears of, so a
// line reads neither the store nor the clock.
const Line = memo(function Line({ l, name, more, time }: Worded) {
  const raw = JSON.stringify(l);
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-start gap-3 rounded-lg px-4 py-2.5 text-start text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex h-[1lh] shrink-0 items-center text-muted-foreground [&>svg]:size-4">
          {l.of === "tool" && !l.problem ? (
            <Wrench aria-hidden />
          ) : l.of === "start" ? (
            <Info aria-hidden />
          ) : (
            <ToneIcon
              tone={
                l.of === "site" && l.code === "opened"
                  ? "done"
                  : l.of === "hold" || l.of === "site"
                    ? "waiting"
                    : "failed"
              }
            />
          )}
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {name}
          {more === undefined ? null : (
            <span className="block text-xs text-muted-foreground">{more}</span>
          )}
        </span>
        <time dateTime={l.at} className="shrink-0 text-muted-foreground tabular-nums">
          {time}
        </time>
        <span className="flex h-[1lh] shrink-0 items-center text-muted-foreground">
          <ChevronRight
            aria-hidden
            className="size-4 transition-transform group-data-panel-open:rotate-90 rtl:-scale-x-100 rtl:group-data-panel-open:-rotate-90"
          />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col items-start gap-2 px-4 pb-3">
        <code dir="ltr" className="w-full text-xs select-text [overflow-wrap:anywhere]">
          {raw}
        </code>
        <CopyButton text={raw} />
      </CollapsibleContent>
    </Collapsible>
  );
});

// A line's words, and what stands under them.
const wordsOf = (x: ReturnType<typeof useText>, l: LogLine): Pick<Worded, "name" | "more"> => {
  const params = (l.params ?? {}) as { readonly [param: string]: unknown };
  const { tool, version, site, who, why, until } = params;
  if (l.of === "tool" && typeof tool === "string" && typeof version === "string")
    return {
      name: x.name.tool(tool),
      more: x.joined([
        ...(l.problem ? [x.t(codeKey("value", "ToolState.failed"))] : []),
        x.t("settings.toolVersion", { version }),
      ]),
    };
  if (l.of === "start" && typeof version === "string")
    return { name: x.t("app.name"), more: x.t("settings.version", { version }) };
  if (l.of === "site" && typeof site === "string") {
    const by = params["downloader"];
    const more = [
      ...(who === "all" ? [] : [x.t("settings.logs.closedTo", { who })]),
      ...(typeof by === "string"
        ? [x.t("settings.logs.lookedUpBy", { by: x.name.engine(by) })]
        : []),
      ...(typeof why === "string" ? [x.t("settings.logs.why", { why })] : []),
      ...(typeof until !== "string" || params["named"] === true
        ? []
        : [x.t("settings.logs.guessed")]),
    ];
    return {
      name: x.t("settings.logs.site", {
        change: l.code,
        site: x.name.site(site),
        // Its date only where that isn't the day the line stands under.
        time: typeof until === "string" ? formatTime(x.lang, until, Date.parse(l.at)) : "",
      }),
      ...(more.length === 0 ? {} : { more: x.joined(more) }),
    };
  }
  const kind = l.of === "failure" ? "failure" : l.of === "hold" ? "hold" : undefined;
  if (kind !== undefined && l.code !== undefined) {
    const { code, message, params } = l;
    try {
      return { name: x.code(kind, { code, message, params }) };
    } catch {
      // A param nothing can word, as in a line somebody changed by hand.
    }
  }
  return { name: l.message };
};

type Day = { readonly at: Date; readonly lines: ReadonlyArray<Worded> };
// `lines` by the day each was written on, a day once, where its first line
// stands: a clock put right may come back to a day the log has left.
const byDay = (lines: ReadonlyArray<Worded>): ReadonlyArray<Day> => {
  const out = new Map<string, { at: Date; lines: Array<Worded> }>();
  for (const l of lines) {
    const at = new Date(l.l.at);
    const day = out.get(at.toDateString());
    if (day) day.lines.push(l);
    else out.set(at.toDateString(), { at, lines: [l] });
  }
  return [...out.values()];
};
