// Times and shares through `Intl`, in a client's language, never by string
// building, so every language reads them its own way.

// Building a formatter takes far longer than using one, and a table says
// two dates or more in each of its rows, so each is kept by its language and
// options.
const kept = <T>(make: (lang: string, options: object) => T) => {
  const by = new Map<string, T>();
  return {
    of: (lang: string, options: object): T => {
      const key = `${lang} ${JSON.stringify(options)}`;
      const had = by.get(key);
      if (had !== undefined) return had;
      const made = make(lang, options);
      by.set(key, made);
      return made;
    },
    clear: () => by.clear(),
  };
};
const numbers = kept((lang, options) => new Intl.NumberFormat(lang, options));
const dates = kept((lang, options) => new Intl.DateTimeFormat(lang, options));
let datesMade = 0;
/** `Intl.NumberFormat`, built once for a language and its options. */
export const numberFormat = (lang: string, options: Intl.NumberFormatOptions) =>
  numbers.of(lang, options);
/** `Intl.DateTimeFormat` so too, anew each minute, since one keeps the time zone the computer had as it was built. */
const dateFormat = (lang: string, options: Intl.DateTimeFormatOptions) => {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== datesMade) dates.clear();
  datesMade = minute;
  return dates.of(lang, options);
};

/** A point in time, such as "14:30", with its day unless it is `now`'s. */
export const formatTime = (lang: string, iso: string, now: number) => {
  const at = new Date(iso);
  const sameDay = at.toDateString() === new Date(now).toDateString();
  return dateFormat(lang, {
    ...(sameDay ? {} : { dateStyle: "medium" }),
    timeStyle: "short",
  }).format(at);
};

/**
 * A coded thing's times (`at`, `until`) as `formatTime` says them, for
 * `text`'s `shown`, which words its other params.
 */
export const timeParams = (lang: string, now: number, params: unknown): Record<string, unknown> => {
  const ps = (params ?? {}) as Record<string, unknown>;
  const words: Record<string, unknown> = {};
  for (const k of ["at", "until"])
    if (typeof ps[k] === "string") words[k] = formatTime(lang, ps[k], now);
  return words;
};

/** A day and time, such as "Nov 14, 2026, 3:14 PM", whichever day it is. */
export const formatDateTime = (lang: string, iso: string) =>
  dateFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** A day alone, such as "Nov 14", with its year unless it is `now`'s. */
export const formatDay = (lang: string, iso: string, now: number) => {
  const at = new Date(iso);
  return dateFormat(lang, {
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  }).format(at);
};

/** A day with its time, such as "Nov 14, 3:14 PM", with the year unless it is `now`'s. */
export const formatDayTime = (lang: string, iso: string, now: number) => {
  const at = new Date(iso);
  return dateFormat(lang, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  }).format(at);
};

const relative = (lang: string, diff: number) => {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  // Each unit as long as its rounded count stays under the next unit's
  // size: 59.6 minutes reads "in 1 hour", never "in 60 minutes".
  const abs = Math.abs(diff);
  if (Math.round(abs) < 60) return rtf.format(Math.round(diff), "second");
  if (Math.round(abs / 60) < 60) return rtf.format(Math.round(diff / 60), "minute");
  if (Math.round(abs / 3600) < 24) return rtf.format(Math.round(diff / 3600), "hour");
  return rtf.format(Math.round(diff / 86400), "day");
};

/** A time relative to `now`, such as "in 3 minutes" or "2 hours ago". */
export const formatRelative = (lang: string, iso: string, now: number) =>
  relative(lang, (Date.parse(iso) - now) / 1000);

/**
 * When something is due, as `formatRelative` says it, such as "in 3
 * minutes"; "now" once that time has come or passed: a retry or an end
 * reckoned for then is still ahead, so it never reads as past.
 */
export const formatDue = (lang: string, iso: string, now: number) =>
  relative(lang, Math.max(0, (Date.parse(iso) - now) / 1000));

/** A length of time in one unit, such as "2 min". */
const lengthIn = (lang: string) => (n: number, unit: "second" | "minute" | "hour" | "day") =>
  numberFormat(lang, { style: "unit", unit, unitDisplay: "short" }).format(n);

/**
 * How long until `iso`, in one unit rounded as `formatRelative` rounds,
 * such as "2 min" or "45 sec", at least a second, for a time left; none
 * once `iso` has passed, when the work it was reckoned for has run past it.
 */
export const formatLeft = (lang: string, iso: string, now: number): string | undefined => {
  if (Date.parse(iso) <= now) return undefined;
  const s = Math.max(1, Math.round((Date.parse(iso) - now) / 1000));
  const unit = lengthIn(lang);
  if (s < 60) return unit(s, "second");
  if (Math.round(s / 60) < 60) return unit(Math.round(s / 60), "minute");
  if (Math.round(s / 3600) < 24) return unit(Math.round(s / 3600), "hour");
  return unit(Math.round(s / 86400), "day");
};

/**
 * How long until `iso` for a wait of hours, such as "5 hr 11 min": rounded up
 * to the minute, so it never says less than is left, and in seconds under a
 * minute; none once `iso` has come.
 */
export const formatWait = (lang: string, iso: string, now: number): string | undefined =>
  formatHours(lang, Date.parse(iso) - now);

/** So many ms in words, as `formatWait` says them, such as "1 hr 48 min"; none for none. */
export const formatHours = (lang: string, ms: number): string | undefined => {
  const s = Math.ceil(ms / 1000);
  if (!(s > 0)) return undefined;
  const unit = lengthIn(lang);
  if (s < 60) return unit(s, "second");
  const m = Math.ceil(s / 60);
  if (m < 60) return unit(m, "minute");
  return new Intl.ListFormat(lang, { type: "unit", style: "narrow" }).format([
    unit(Math.floor(m / 60), "hour"),
    ...(m % 60 === 0 ? [] : [unit(m % 60, "minute")]),
  ]);
};

export const formatPercent = (lang: string, ratio: number) =>
  numberFormat(lang, { style: "percent" }).format(ratio);
