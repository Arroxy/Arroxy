// A time left that counts down by the second, and draws nothing around it
// again as it does.
import { useEffect, useReducer } from "react";
import { useWords } from "@/i18n";
import { formatLength } from "@/lib/format";
import { cn } from "@/lib/utils";

const leftOf = (until: string) => Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 1000));

/** The whole seconds until `until`, read again as each one passes; 0 once it has come, or with none. */
export function useSecondsLeft(until: string | undefined): number {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const left = until === undefined ? 0 : leftOf(until);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- each draw sets the timer for the next one
  useEffect(() => {
    if (until === undefined || left === 0) return;
    const ms = Date.parse(until) - Date.now();
    const timer = setTimeout(again, (ms % 1000 || 1000) + 5);
    return () => clearTimeout(timer);
  });
  return left;
}

/**
 * The time until `until` as a clock, such as 0:42, and nothing once it has
 * come.  A screen reader reads it where it stands and isn't told each second.
 */
export function Countdown({ until, className }: { until: string; className?: string }) {
  const { lang } = useWords();
  const left = useSecondsLeft(until);
  return left === 0 ? null : (
    <time dateTime={until} className={cn("shrink-0 tabular-nums", className)}>
      {formatLength(lang, left * 1000)}
    </time>
  );
}
