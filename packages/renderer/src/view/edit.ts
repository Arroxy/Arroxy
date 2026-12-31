import { type EditItem, useStoreNow, type WriteReport } from "@/store";
import { unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";

/**
 * Saves edits made where nothing on screen would say the core didn't, such
 * as a menu that closes with the pick: a toast says why. Settles with the
 * core's report once it saved them all, else with nothing.
 */
export function useEdit(): (items: ReadonlyArray<EditItem>) => Promise<WriteReport | undefined> {
  const now = useStoreNow();
  return async (items) => {
    const s = now();
    const { report, why } = await s.edit(items).then(
      (r) => ({ report: r, why: unsavedIn(r) }),
      (e: unknown) => ({ report: undefined, why: unsavedBy(e) }),
    );
    if (why === undefined) return report;
    s.toast(unsavedToast(why));
    return undefined;
  };
}
