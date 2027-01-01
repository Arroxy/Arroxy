// How the work on one text stands, in words.
import { noticeWhy } from "@arroxy/client/text";
import { useText } from "@/i18n";
import { useModelWhy } from "@/screens/settings/models/why";
import { type LibraryItem, type Result, useOff, useOfQueue } from "@/store";
import { windowName } from "@/view/language";

export type Work = NonNullable<Result["makingText"]>[number];
type Making = Result["makingText"];

/** The work on a file's own transcript, translations aside, if any. */
export const speechOf = (making: Making): Work | undefined =>
  making?.find((w) => w.does === "speech");
/** The same of a thing: of its files' works, one that goes on before one that ended. */
export const speechOn = (item: Pick<LibraryItem, "makingText">) => {
  const all = (item.makingText ?? []).filter((m) => m.work.does === "speech");
  return all.find((m) => goesOn(m.work)) ?? all[0];
};
/** Of a thing's works, the one that says why it is without its text: its transcript's before a translation's. */
export const endedOn = (item: Pick<LibraryItem, "makingText">): Work | undefined => {
  const all = (item.makingText ?? [])
    .map((m) => m.work)
    .filter((w) => !goesOn(w) && w.why !== "stopped");
  return all.find((w) => w.does === "speech") ?? all[0];
};
export const goesOn = (w: Work): boolean => w.state !== "unwritten";
/** What only waits, for its turn, a site or a person, and moves nothing meanwhile. */
export const waits = (w: Work): boolean =>
  w.state === "waiting" || w.state === "paused" || w.state === "language_needed";

/** One work's state; of one that ended, why.  `short`: for a line that names its video beside it. */
export function useWorkWords() {
  const x = useText();
  const modelWhy = useModelWhy();
  const why = (w: Work): string => {
    const words = x.t(`making.why.${w.why}`, {
      defaultValue: x.t("making.why.failed"),
      language: windowName(w.language ?? "und", x.lang),
    });
    if (w.failure === undefined) return words;
    const said = noticeWhy({ params: { reason: w.failure } });
    const more =
      w.why === "model_failed"
        ? modelWhy(w.failure)
        : said && "reason" in said
          ? x.code(said.kind, said.reason)
          : undefined;
    return more === undefined ? words : `${words} ${more}`;
  };
  return (w: Work): string => {
    if (w.does === "translation" && (w.state === "unwritten" || w.state === "getting_model"))
      return x.joined([
        windowName(w.to ?? "und", x.lang),
        w.state === "unwritten"
          ? x.t(`code.value.TextUnwritten.${w.why}`, { defaultValue: x.t("making.why.failed") })
          : x.t("code.value.TextState.getting_model"),
      ]);
    if (w.state === "unwritten") return why(w);
    if (w.state === "asking_site" && w.wait?._tag === "held") return x.code("hold", w.wait.hold);
    if (w.does === "translation" && w.state === "writing")
      return x.t("making.state.translating", { language: windowName(w.to ?? "und", x.lang) });
    if (w.state === "writing" && w.done !== undefined)
      return x.t("making.state.writingDone", { percent: x.percent(w.done) });
    return x.t(`making.state.${w.state}`, { defaultValue: x.t("making.state.waiting") });
  };
}
/** What moves as texts are asked for, come or end, and as the next is begun; not how far the one being made is. */
export const useMakingMoves = (): string =>
  useOfQueue((q) => {
    const { together, now, paused, languageNeeded, unwritten } = q.makingText ?? {};
    const counts = [paused?.count, languageNeeded?.count, unwritten?.count];
    return JSON.stringify([together, now && [now.of, now.work.does, now.work.to], counts]);
  });
/** Whether this core makes transcripts: a release may turn it off. */
export const useSpeechOn = (): boolean => useOff()?.has("speech") === false;
/** Whether this core plays files from the disk, and a text opens on a page of its own. */
export const useReadingOn = (): boolean => useOff()?.has("reading") === false;

type Owner = NonNullable<LibraryItem["makingText"]>[number]["of"];
/** The id of the file a work is on; undefined for a kind of file a newer core added. */
export const idOf = (of: Owner): string | undefined =>
  typeof of === "object" && of !== null && "id" in of ? String(of.id) : undefined;
/** The works on one of a thing's files, by the file's record; none where there are none. */
export const workOf = (
  item: Pick<LibraryItem, "makingText">,
  file: { readonly ref: { readonly id: string } } | undefined,
): { readonly makingText?: ReadonlyArray<Work> } => {
  const its = (item.makingText ?? []).filter((m) => idOf(m.of) === file?.ref.id);
  return its.length === 0 ? {} : { makingText: its.map((m) => m.work) };
};
