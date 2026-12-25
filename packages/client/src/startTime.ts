// A start time as a person types it, on this computer's clock, for every
// client that takes one: the CLI's --start-at and the window's fields.

const clock = /^(\d{1,2}):(\d{2})$/;
const dayClock = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

/**
 * The moment typed, as an RFC 3339 time: a time of day (`02:00`) is the next
 * one after `from`; a day and a time of day (`2026-12-08 02:00`) is that
 * moment, and a day alone its first; a whole RFC 3339 time is itself.  A
 * time the clocks skip that day is as far past the skip as it was into it.
 * Undefined for anything else.
 */
export const startTimeTyped = (text: string, from: Date = new Date()): string | undefined => {
  const t = text.trim();
  if (instant.test(t)) return Number.isNaN(Date.parse(t)) ? undefined : new Date(t).toISOString();
  const c = clock.exec(t);
  if (c !== null) {
    const [h, m] = [Number(c[1]), Number(c[2])];
    if (h > 23 || m > 59) return undefined;
    const on = (days: number) =>
      new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, h, m);
    return (on(0) > from ? on(0) : on(1)).toISOString();
  }
  const d = dayClock.exec(t);
  if (d === null) return undefined;
  const [y, mo, day, h, m] = d.slice(1).map((n) => Number(n ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const first = new Date(y, mo - 1, day);
  if (first.getMonth() !== mo - 1 || first.getDate() !== day || h > 23 || m > 59) return undefined;
  return new Date(y, mo - 1, day, h, m).toISOString();
};
