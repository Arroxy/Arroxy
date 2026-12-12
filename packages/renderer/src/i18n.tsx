// The window's text: every visible string through a catalog key, ICU
// messages for plurals and choices, so a translation needs no code change.
// English is the only catalog. What the core names by code reads from the client
// package's catalogs, mounted under `code`; a code they lack reads as the
// core's own English message (`@arroxy/client/text`).
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { namer } from "@arroxy/client/names";
import {
  type Coded,
  type CodeKind,
  devicePrefName,
  failureHelpText,
  holdHelpText,
  takesText,
  text,
  triedText,
  type TriedTurn,
} from "@arroxy/client/text";
import {
  formatAge,
  formatBytes,
  formatLeft,
  formatLength,
  formatNumber,
  formatPercent,
  formatDue,
  formatRelative,
  formatDateTime,
  formatTime,
} from "./lib/format";
import { actionLabel, dirOf, i18n, paramWords, windowLanguage, withProfiles } from "./lib/i18n";
import { windowName } from "./view/language";
import { useClock, useNames, useProfileRecords } from "./store";

export { i18n };

export { dirOf } from "./lib/i18n";

export type { Coded, CodeKind };

/** The window's translator and `Intl` formatters, in its language, on its clock. */
export function useText() {
  const { t, i18n: inst } = useTranslation();
  const now = useClock();
  // The language of the words shown, which a language with no catalog
  // falls back from, so lists, times and numbers read in it too.
  const lang = inst.resolvedLanguage ?? inst.language;
  const names = useNames();
  const profiles = useProfileRecords();
  const name = useMemo(
    () => namer(t, withProfiles(names, profiles.values()), lang),
    [t, names, profiles, lang],
  );
  return {
    t,
    lang,
    /** The direction of the language shown, which is the system's when the setting follows it. */
    dir: dirOf(lang),
    /** A device preference's name (`theme`): its row's label in Settings, which the import's report names it by too. */
    pref: (key: string) => devicePrefName(t, key) ?? key,
    /**
     * Why the window shows another language than its Language setting
     * (`""`: the system's) asks for, naming both, as the Language row says
     * it; none when it shows the one asked for.  The language named as shown
     * is the one the window shows now, which is English where that
     * language's words couldn't be fetched; `willShow` names the setting's
     * own instead, for a setting not yet made (the import's line).
     */
    languageNote: (setting: string, willShow = false): string | undefined => {
      const { shown, lacking } = windowLanguage(setting);
      return lacking === undefined
        ? undefined
        : t("settings.languageUnsupported", {
            language: windowName(lacking, lang),
            shown: windowName(willShow ? shown : lang, lang),
          });
    },
    /** Whether the catalog has this key, so a code a newer core sends falls back to its message. */
    has: (key: string) => inst.exists(key),
    /**
     * A coded thing the core sent, in the catalog's words, its params as
     * `paramWords` words them; `shown` overrides params the same way.
     */
    code: (kind: CodeKind, c: Coded, shown?: Record<string, unknown>) =>
      text(t, kind, c, { ...paramWords(lang, now, c.params), ...shown }, name),
    /** What a field takes, as alternatives in words; none when the core named none. */
    takes: (expected: ReadonlyArray<Coded> | undefined) => takesText(t, expected, name),
    /** What a person does about a hold only they can lift, and what follows, where it has such words. */
    holdHelp: (c: Coded) => holdHelpText(t, c, name),
    /** What a failure says under its sentence, where it has such words. */
    failureHelp: (c: Coded) => failureHelpText(t, c, name),
    /** What Arroxy tried: a line for each downloader's turn at a site's link. */
    tried: (site: string, turns: ReadonlyArray<TriedTurn>) => triedText(t, site, turns, name),
    /** An action's label, as `actionLabel` words it. */
    action: (a: Parameters<typeof actionLabel>[3], shown?: Record<string, unknown>) =>
      actionLabel(t, lang, now, a, shown, name),
    /** The core's sites and tools by their names. */
    name,
    bytes: (n: number) => formatBytes(lang, n),
    length: (ms: number) => formatLength(lang, ms),
    relative: (iso: string) => formatRelative(lang, iso, now),
    /** When something is due, such as "in 5 minutes"; "now" once it has come, never as past. */
    due: (iso: string) => formatDue(lang, iso, now),
    /** How long until a time, such as "2 min", for a time left. */
    left: (iso: string) => formatLeft(lang, iso, now),
    /** How long ago a day was, in days, months or years. */
    age: (iso: string) => formatAge(lang, iso, now),
    /** The time of day alone, such as "14:30", for a time under a heading that names its day. */
    timeOfDay: (iso: string) => formatTime(lang, iso, Date.parse(iso)),
    /** The day with the time, such as "Nov 14, 2026, 3:14 PM", for a time under no heading that names its day. */
    dateTime: (iso: string) => formatDateTime(lang, iso),
    percent: (r: number) => formatPercent(lang, r),
    number: (n: number) => formatNumber(lang, n),
  };
}
