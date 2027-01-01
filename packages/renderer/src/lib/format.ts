// Numbers, sizes, speeds, durations and times through `Intl`, in the
// window's language, never by string building, so every language reads
// them its own way.

export { formatBytes } from "@arroxy/client/bytes";
export {
  formatDateTime,
  formatDay,
  formatDayTime,
  formatDue,
  formatHours,
  formatLeft,
  formatPercent,
  formatRelative,
  formatTime,
  formatWait,
} from "@arroxy/client/format";

/** A media length as a clock, such as 1:02:05 or 4:09. */
export const formatLength = (lang: string, ms: number) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const two = new Intl.NumberFormat(lang, { minimumIntegerDigits: 2 });
  const one = new Intl.NumberFormat(lang);
  const m = Math.floor((s % 3600) / 60);
  return h
    ? `${one.format(h)}:${two.format(m)}:${two.format(s % 60)}`
    : `${one.format(m)}:${two.format(s % 60)}`;
};

/**
 * How long ago a day was, in whole days, months and years, such as "1 day
 * ago", "3 months ago": a person reads a date's age, not its time of day.
 */
export const formatAge = (lang: string, iso: string, now: number) => {
  const days = Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
  // "Today" is the one age with a word of its own.
  if (days === 0) return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(0, "day");
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "always" });
  if (days < 30) return rtf.format(-days, "day");
  if (days < 365) return rtf.format(-Math.min(11, Math.floor(days / 30)), "month");
  return rtf.format(-Math.floor(days / 365), "year");
};

export const formatNumber = (lang: string, n: number) => new Intl.NumberFormat(lang).format(n);
