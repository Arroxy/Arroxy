// The sidebar's one figure, over Settings: the app's, and the one the
// demonstrations' window has while something downloads there.
import { Mark } from "@/components/hint";
import { Bar } from "@/components/task-bits";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import type { Queue } from "@/store";
import { bytesText } from "@/view/task";

/**
 * The queue's one figure: what is left and about how long, while anything
 * runs.  Its words say what the queue does, as the core says it (`waiting`):
 * Paused while the queue is paused or all that is left is, by Pause
 * downloads or by its own button, the sizes alone while all that is left
 * waits and some of it on you, Finishing with their size alone once
 * nothing is left to download, and Downloading otherwise; then the downloads' sizes,
 * and how many it leaves out for theirs.  How long is left has a line of
 * its own, as the sidebar is too narrow for both.  Its bar says
 * how far the work is (`share`), which follows them.
 */
export function QueueFigure({ queue }: { queue: Queue }) {
  const x = useText();
  const p = queue.progress;
  if (!p) return null;
  const doing =
    queue.want === "paused" || queue.waiting === "paused"
      ? "paused"
      : queue.waiting === "you"
        ? undefined
        : p.finishing
          ? "finishing"
          : "downloading";
  const known = p.done !== undefined && p.total !== undefined && p.total > 0;
  // A size stays in one piece where the narrow sidebar breaks the line.
  const whole = (size: string) => size.replaceAll(" ", "\u00a0");
  const figure = known
    ? x.t("nav.figure", {
        done: whole(x.bytes(p.done!)),
        total: whole(bytesText(x, p.total!, p.estimate === true)),
      })
    : "";
  const until = p.eta ? x.left(p.eta) : undefined;
  const left = until === undefined ? undefined : x.t("code.status.timeLeft", { left: until });
  const said = !known
    ? x.t("nav.figureUnknown")
    : doing === undefined
      ? figure
      : doing === "finishing"
        ? x.t("nav.figureFinishing", {
            size: whole(bytesText(x, p.total!, p.estimate === true)),
          })
        : x.t(doing === "paused" ? "nav.figurePaused" : "nav.figureDownloading", { figure });
  // The downloads it leaves out for their sizes, as the core counts them.
  const text =
    known && queue.unsized !== undefined
      ? x.t("nav.figureUnsized", { figure: said, count: queue.unsized })
      : said;
  const bar = known ? (
    <Bar
      ratio={p.share ?? p.done! / p.total!}
      tone={doing === "paused" ? "paused" : "running"}
      label={x.t("nav.figureLabel")}
    />
  ) : null;
  return (
    <>
      <div className="flex flex-col gap-1.5 px-2 pb-1 group-data-[collapsible=icon]:hidden">
        {/* Japanese breaks between words, not inside one, in so narrow a line. */}
        <span className="text-xs text-pretty text-muted-foreground tabular-nums [word-break:auto-phrase]">
          {text}
        </span>
        {left ? (
          <span className="text-xs text-pretty text-muted-foreground tabular-nums">{left}</span>
        ) : null}
        {bar}
      </div>
      {/* Collapsed, the bar alone, its words in its hint. */}
      <Mark
        hint={left ? `${text} · ${left}` : text}
        side="inline-end"
        className="hidden px-1 py-2 group-data-[collapsible=icon]:block"
      >
        {bar ?? <Spinner className="mx-auto size-3.5 text-muted-foreground" aria-hidden />}
      </Mark>
    </>
  );
}
