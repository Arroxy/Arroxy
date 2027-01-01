// What a press that translates says where it began nothing.
import type { Toast, WriteReport } from "@/store";
import { skipsOf, unsavedToast } from "../../../view/refused.ts";

type Skipped = WriteReport["results"][number]["skipped"][number];
/** Why no text was begun, as `no_text_from` says it. */
export const whyOf = (s: Skipped) => (s.params as { readonly why?: string }).why;

/**
 * Says of the `count` texts a press reached, none of which was refused or begun,
 * why some couldn't be translated; else how many are being translated into
 * `language` already; else that they are in it.  Undefined where any began, or the
 * core refused it, which its press says.
 */
export const nothingToast = (
  reports: ReadonlyArray<WriteReport>,
  language: string,
  count: number,
): Omit<Toast, "id"> | undefined => {
  const all = reports.flatMap((r) => r.results);
  if (all.length === 0 || all.some((o) => o.outcome !== "unchanged")) return undefined;
  const left = all.flatMap((o) => o.skipped);
  const not = left.filter((s) => whyOf(s) !== "same_language" && whyOf(s) !== "under_way");
  if (not.length > 0) return unsavedToast({ lines: skipsOf(not) });
  const going = left.filter((s) => whyOf(s) === "under_way").reduce((n, s) => n + s.count, 0);
  return going > 0
    ? { key: "library.toast.translating", values: { count: going, language } }
    : { key: "library.toast.allTranslated", values: { count, language } };
};
