// The way to a file's text, on Transcripts, from wherever the file is shown.
import { type FileOwner, type TextAt, useStoreNow } from "@/store";
import { type At, useGo } from "./nav";
import { unsavedBy, unsavedToast } from "./refused";

/** Where that file's text opens, with its summary or its chat beside it where `side` names one. */
export const placeOf = ({ of, item, task }: Omit<TextAt, "says">, side?: At["side"]): At => ({
  item,
  ...(side === undefined ? {} : { side }),
  ...(of._tag === "found_file"
    ? { own: of.id }
    : { result: of.id, ...(task === undefined ? {} : { task }) }),
  tab: "transcript",
});

let shown: At = {};
/** Notes what Transcripts shows: its first page, a playlist's or an open text. */
export const noteShown = ({ moment: _m, side: _s, languages: _l, ...at }: At): void => {
  shown = at;
};
/** What it showed last, which the sidebar leads back to; the text itself is as it was left (room/left.ts). */
export const lastShown = (): At => shown;

export function useOpenText(): (of: FileOwner, side?: At["side"]) => Promise<void> {
  const now = useStoreNow();
  const go = useGo();
  return async (of, side) => {
    try {
      const [at] = await now().textsAt([of]);
      if (at !== undefined) go("transcripts", placeOf(at, side));
    } catch (e) {
      now().toast(unsavedToast(unsavedBy(e)));
    }
  };
}
