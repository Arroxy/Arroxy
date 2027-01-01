// The window's text: every visible string through a catalog key, ICU
// messages for plurals and choices, so a translation needs no code change.
// English is the only catalog. What the core names by code reads from the client
// package's catalogs, mounted under `code`; a code they lack reads as the
// core's own English message (`@arroxy/client/text`).
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { callFailureText } from "@arroxy/client/live";
import { failureLineText } from "@arroxy/client/session";
import { homeShortIn, namer, ownPathIn } from "@arroxy/client/names";
import {
  type Coded,
  type CodeKind,
  devicePrefName,
  failureHelpText,
  holdHelpText,
  takesText,
  text,
  triedText,
} from "@arroxy/client/text";
import {
  formatAge,
  formatBytes,
  formatLeft,
  formatHours,
  formatLength,
  formatNumber,
  formatPercent,
  formatDue,
  formatRelative,
  formatDateTime,
  formatDay,
  formatDayTime,
  formatTime,
} from "./lib/format";
import { actionLabel, i18n, paramWords, withProfiles } from "./lib/i18n";
import { dirOf, joined, lists } from "./lib/direction";
import { windowName } from "./view/language";
import { useClock, useNames, useProfileRecords } from "./store";

export { i18n };

export { dirOf } from "./lib/direction";

export type { Coded, CodeKind };

/** How a path is shown and how its hint says it whole (`Namer`'s `homeShort` and `ownPath`), alone, for a part drawn many times over. */
export const usePathWords = () => {
  const { home, picked } = useNames();
  return useMemo(
    () => ({
      homeShort: homeShortIn({
        ...(home === undefined ? {} : { home }),
        ...(picked === undefined ? {} : { picked }),
      }),
      ownPath: ownPathIn(picked),
    }),
    [home, picked],
  );
};

/**
 * The window's translator, its language and its names, for what says nothing of how long ago or how
 * soon: unlike `useText`, whose clock moves with every second the core is busy, it draws its caller
 * again only as one of these changes.
 */
export function useWords() {
  const { t, i18n: inst } = useTranslation();
  // The language of the words shown, which a language with no catalog
  // falls back from, so lists, times and numbers read in it too.
  const lang = inst.resolvedLanguage ?? inst.language;
  const names = useNames();
  const profiles = useProfileRecords();
  const name = useMemo(
    () => namer(t, withProfiles(names, profiles.values()), lang),
    [t, names, profiles, lang],
  );
  return useMemo(() => ({ t, lang, name }), [t, lang, name]);
}

/** The window's translator and `Intl` formatters, in its language, on its clock. */
export function useText() {
  const { t, lang, name } = useWords();
  const { i18n: inst } = useTranslation();
  const now = useClock();
  const code = (kind: CodeKind, c: Coded, shown?: Record<string, unknown>) =>
    text(t, kind, c, { ...paramWords(lang, now, c.params), ...shown }, name);
  return {
    t,
    lang,
    /** The direction of the language shown, which is the system's when the setting follows it. */
    dir: dirOf(lang),
    /** A device preference's name (`theme`): its row's label in Settings, which the import's report names it by too. */
    pref: (key: string) => devicePrefName(t, key) ?? key,
    /**
     * The line that says Arroxy has no words for `lacking`, the language the
     * core names as asked for and missing (a device's or the import line's
     * `lacking`), and the language the window shows in its place: `shown`,
     * for a setting not yet made (the import's line), else the one its
     * catalog shows now; none without one.
     */
    languageNote: (lacking: string | undefined, shown: string = lang): string | undefined =>
      lacking === undefined
        ? undefined
        : t("settings.languageUnsupported", {
            language: windowName(lacking, lang),
            shown: windowName(shown, lang),
          }),
    /** Whether the catalog has this key, so a code a newer core sends falls back to its message. */
    has: (key: string) => inst.exists(key),
    /**
     * A coded thing the core sent, in the catalog's words, its params as
     * `paramWords` words them; `shown` overrides params the same way.
     */
    code,
    /** A coded line as `code` words it, a failed boot's with its details (`failureLineText`). */
    line: (l: Coded & { readonly kind: CodeKind }) => failureLineText(l, code),
    /** Why a call failed, its lines as `line` words them (`callFailureText`). */
    failure: (e: unknown) => callFailureText(t, e, code),
    /** What a field takes, as alternatives in words; none when the core named none. */
    takes: (expected: ReadonlyArray<Coded> | undefined) => takesText(t, expected, name),
    /** What a person does about a hold only they can lift, and what follows, where it has such words. */
    holdHelp: (c: Coded) => holdHelpText(t, c, name),
    /** What a failure says under its sentence, where it has such words. */
    failureHelp: (c: Coded) => failureHelpText(t, c, name),
    /** What Arroxy tried: a line for each downloader's turn at a site's link. */
    tried: (c: { readonly params?: unknown } | undefined) => triedText(t, c, name),
    /** An action's label, as `actionLabel` words it. */
    action: (a: Parameters<typeof actionLabel>[3], shown?: Record<string, unknown>) =>
      actionLabel(t, lang, now, a, shown, name),
    /** The core's sites and tools by their names. */
    name,
    /** Parts of one line with " · " or `between` between them (`joined`). */
    joined: (parts: Parameters<typeof joined>[1], between?: string) => joined(lang, parts, between),
    /** A list in the language's words, such as "a, b and c" (`lists`). */
    lists: (options?: Intl.ListFormatOptions) => lists(lang, options),
    bytes: (n: number) => formatBytes(lang, n),
    length: (ms: number) => formatLength(lang, ms),
    /** How long something goes on, in words, such as "1 hr 48 min"; none for nothing. */
    hours: (ms: number) => formatHours(lang, ms),
    /** A moment in a video as its player counts it: the second it lies in, never the next. */
    moment: (ms: number) => formatLength(lang, Math.floor(ms / 1000) * 1000),
    relative: (iso: string) => formatRelative(lang, iso, now),
    /** When something is due, such as "in 5 minutes"; "now" once it has come, never as past. */
    due: (iso: string) => formatDue(lang, iso, now),
    /** How long until a time, such as "2 min", for a time left. */
    left: (iso: string) => formatLeft(lang, iso, now),
    /** How long ago a day was, in days, months or years. */
    age: (iso: string) => formatAge(lang, iso, now),
    /** The time of day alone, such as "14:30", for a time under a heading that names its day. */
    timeOfDay: (iso: string) => formatTime(lang, iso, Date.parse(iso)),
    /** The time of day, with its day unless that is today, such as "14:30", for what happened lately. */
    time: (iso: string) => formatTime(lang, iso, now),
    /** The day with the time, such as "Nov 14, 2026, 3:14 PM", for a time under no heading that names its day. */
    dateTime: (iso: string) => formatDateTime(lang, iso),
    /** The day alone, such as "Nov 14", where the day with the time has no room. */
    day: (iso: string) => formatDay(lang, iso, now),
    /** A day over the rows of what happened on it: "Today", "Yesterday", else such as "Tue, Dec 22". */
    dayHeading: (at: Date): string => {
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);
      if (at.toDateString() === today.toDateString()) return t("done.today");
      if (at.toDateString() === yesterday.toDateString()) return t("done.yesterday");
      return new Intl.DateTimeFormat(lang, {
        weekday: "short",
        day: "numeric",
        month: "short",
        ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
      }).format(at);
    },
    /** The day with the time as short as a table's cell has room for, such as "Nov 14, 3:14 PM". */
    dayTime: (iso: string) => formatDayTime(lang, iso, now),
    percent: (r: number) => formatPercent(lang, r),
    number: (n: number) => formatNumber(lang, n),
  };
}
