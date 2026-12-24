// The words for what comes over from old Arroxy: one short line for each of
// the two things a person made there, old downloads and Explore's sign-ins,
// in the import's question; and afterwards one line with what matters, and
// the whole account behind it.  They promise only what the core found: a
// site is named only where a sign-in was, and none is said to still work
// before the site was asked.

import { codeKey, importedLines, type importedText } from "@arroxy/client/text";
import type { useText } from "@/i18n";
import type { ImportRead } from "@/store";
import { lists } from "../../lib/direction";

type Entry = ImportRead["groups"][number];
type Text = ReturnType<typeof useText>;
/** What came over and what didn't, as the core's notice carries it. */
export type Imported = Parameters<typeof importedText>[2];
export type OldSignIns = NonNullable<Entry["signIns"]>;
type SiteState = OldSignIns["sites"][number]["state"];

const inState = (s: OldSignIns, state: SiteState) => s.sites.filter((q) => q.state === state);
const names = (x: Text, s: OldSignIns, state: SiteState, type: "conjunction" | "unit") =>
  lists(x.lang, { type }).format(inState(s, state).map((q) => x.name.site(q.site)));
const reason = (x: Text, failed: string | undefined) =>
  x.t(codeKey("value", `ImportFailed.${failed ?? "error"}`), { defaultValue: failed ?? "error" });
const some = (n: number, line: string) => (n > 0 ? [line] : []);

/** What old downloads or old sign-ins would bring, as one short line; none for a group of settings. */
export const offeredLine = (x: Text, g: Entry): string | undefined => {
  const { downloads: d, signIns: s } = g;
  if (d !== undefined) {
    if (d.state === "failed")
      return x.t("oldData.downloadsUnreadable", { reason: reason(x, d.failed) });
    const parts = [
      ...some(d.finished, x.t("oldData.finished", { count: d.finished })),
      ...some(d.unfinished, x.t("oldData.unfinished", { count: d.unfinished })),
    ];
    // What can't be read is told with the result, unless it is all there is.
    return parts.length === 0
      ? x.t("oldData.unreadable", { count: d.unreadable })
      : lists(x.lang, { type: "unit" }).format(parts);
  }
  if (s !== undefined) {
    const sites = (state: SiteState) => names(x, s, state, "unit");
    const [brings, ended, yours] = [sites("brings"), sites("ended"), sites("kept_yours")];
    const parts = [
      ...(brings === ""
        ? s.others === true
          ? [x.t("oldData.others")]
          : []
        : [s.others === true ? x.t("oldData.bringsMore", { sites: brings }) : brings]),
      ...(ended === "" ? [] : [x.t("oldData.ended", { sites: ended })]),
      ...(yours === "" ? [] : [x.t("oldData.keptYours", { sites: yours })]),
    ];
    return parts.length === 0 ? x.t("oldData.cantTell") : parts.join(" · ");
  }
  return undefined;
};

// What stays behind and nobody loses by it: a choice made here since, or a
// thing this Arroxy does its own way or starts at a value of its own.  Any
// other, a newer core's own among them, is something the person may miss.
const unmissed: ReadonlySet<string> = new Set([
  "kept_yours",
  "browser_sites",
  "profile_subfolder",
  "retry_count",
  "custom_pacing",
  "own_pace",
  "icon_unfit",
  "explore_hidden",
]);

/**
 * What matters of how it went, in short sentences: what came, what still
 * comes, and what the person may have to act on or miss.  None where nothing
 * was brought.  `well`: something came and nothing failed.
 */
export const toldShort = (x: Text, imported: Imported) => {
  const { came, failed, downloads: d, signIns: s } = imported;
  const mine = came.settings > 0 || came.signInSource;
  const what = [
    ...(d?.state === "done" && (d.came?.finished ?? 0) + (d.came?.unfinished ?? 0) > 0
      ? ["downloads"]
      : []),
    ...(s?.state === "done" && inState(s, "came").length > 0 ? ["sign_ins"] : []),
    ...(mine || came.profiles > 0 ? ["settings"] : []),
  ].join("_");
  const again = s === undefined ? [] : inState(s, "again");
  const failures = [
    ...(failed === undefined ? [] : [x.t("oldData.settingsFailed", { reason: reason(x, failed) })]),
    ...(d?.state === "failed"
      ? [x.t("oldData.downloadsFailed", { reason: reason(x, d.failed) })]
      : []),
    ...(s?.state === "failed"
      ? [x.t("oldData.signInsFailed", { reason: reason(x, s.failed) })]
      : []),
  ];
  const unreadable = d?.state === "done" ? d.unreadable : 0;
  const missed = imported.left.some((l) => !unmissed.has(l.code));
  const sentences = [
    ...(what === ""
      ? []
      : [
          x.t("oldData.cameOver", {
            what: what === "settings" && !mine ? "profiles" : what,
          }),
        ]),
    // Cookies of sites Arroxy can't tell a sign-in at may hold none, so nothing says one came.
    ...(what === "" && s?.state === "done" && s.others === true ? [x.t("oldData.othersCame")] : []),
    ...(d?.state === "waiting" ? [x.t("oldData.downloadsComing")] : []),
    ...(s?.state === "waiting" ? [x.t("oldData.signInsComing")] : []),
    ...failures,
    ...(s === undefined || again.length === 0
      ? []
      : [
          x.t("oldData.again", {
            count: again.length,
            sites: names(x, s, "again", "conjunction"),
          }),
        ]),
    ...some(d?.came?.missing ?? 0, x.t("oldData.missing", { count: d?.came?.missing ?? 0 })),
    ...((what !== "" && missed) || unreadable > 0 ? [x.t("oldData.stayed")] : []),
  ];
  return { sentences, well: what !== "" && failures.length === 0 };
};

/**
 * The rest of the account, one line each: what `toldShort` leaves out.
 * `settings`: the answer was about settings too, so where downloads now go
 * is part of it.
 */
export const toldWhole = (
  x: Text,
  imported: Imported,
  settings: boolean,
): ReadonlyArray<string> => {
  const { came, downloads: d, signIns: s } = imported;
  const l = importedLines(
    x.t,
    x.lang,
    imported,
    came.folder === undefined ? undefined : (x.name.homeShort(came.folder) ?? came.folder),
    x.name,
  );
  const sites = s === undefined ? "" : names(x, s, "came", "conjunction");
  const others = x.t("oldData.othersCame");
  const yours = s === undefined ? "" : names(x, s, "kept_yours", "unit");
  return [
    l.came,
    ...some(d?.came?.finished ?? 0, x.t("oldData.cameFinished", { count: d?.came?.finished ?? 0 })),
    ...some(
      d?.came?.unfinished ?? 0,
      x.t("oldData.cameUnfinished", { count: d?.came?.unfinished ?? 0 }),
    ),
    sites === "" ? undefined : x.t("oldData.came", { sites }),
    s?.state === "done" && s.others === true && !toldShort(x, imported).sentences.includes(others)
      ? others
      : undefined,
    yours === "" ? undefined : x.t("oldData.keptYours", { sites: yours }),
    ...(settings ? [l.folder, l.subfolder] : []),
    l.left,
    ...(d?.state === "done"
      ? some(d.unreadable, x.t("oldData.unreadable", { count: d.unreadable }))
      : []),
  ].filter((line): line is string => line !== undefined);
};
