// What a list left out (contract `TaskRecord.leftOut`), as every place that
// tells a list's state says it: one quiet line drawn from the record's counts,
// which leads to the files themselves (screens/details/LeftOut.tsx).
import { ListFilter } from "lucide-react";
import { leftOutText } from "@arroxy/client/text";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Task } from "@/store";
import { useGo } from "@/view/nav";

/**
 * The line of the list `t`, none while it left nothing out: "12 left out: 8
 * too short, 4 too old", cut where a row has no room, whole under the pointer
 * and for a screen reader.  A press shows which files, in the list's details.
 */
export function LeftOutLine({
  t,
  form = "row",
  still = false,
  autoFocus = false,
  className,
}: {
  t: Task;
  /** `cell`: how many alone, as short as a table's cell; `whole`: all of it, on as many lines as it takes. */
  form?: "row" | "cell" | "whole";
  /** Words alone, with nothing to press, as while a pick's bar holds what the rows do. */
  still?: boolean;
  /** Focus starts on it, as when the files it led to give way to it again. */
  autoFocus?: boolean;
  className?: string;
}) {
  const x = useText();
  const go = useGo();
  const left = t.leftOut;
  if (left === undefined) return null;
  const words = leftOutText(x.t, left, x.name);
  const drawn = cn(
    "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums",
    form === "cell" ? "shrink" : "max-w-full",
    className,
  );
  const inside =
    form === "cell" ? (
      <span className="truncate">
        <span aria-hidden>{x.t("done.also", { what: x.t("leftOut.count", left) })}</span>
        <span className="sr-only">{words}</span>
      </span>
    ) : (
      <>
        {/* In a narrow row its room goes to the words. */}
        <ListFilter
          className={cn("size-3.5 shrink-0", form === "row" && "@max-lg/list:hidden")}
          aria-hidden
        />
        <span className={form === "whole" ? "min-w-0 text-start" : "truncate"}>
          <bdi dir={x.dir}>{words}</bdi>
        </span>
      </>
    );
  return still ? (
    <span className={drawn} title={words}>
      {inside}
    </span>
  ) : (
    <Button
      variant="link"
      size="block"
      // In a row the arrow keys reach it, as they do the row's other buttons.
      tabIndex={form === "whole" ? undefined : -1}
      title={form === "whole" ? undefined : words}
      autoFocus={autoFocus}
      className={cn(
        "rounded-sm border-0 p-0",
        drawn,
        // Taller to a press than it is drawn, within the row's own lines.
        "relative after:absolute after:inset-x-0 after:-inset-y-1 hover:text-foreground",
      )}
      onClick={() => go("queue", { task: t.ref.id, leftOut: true })}
    >
      {inside}
    </Button>
  );
}
