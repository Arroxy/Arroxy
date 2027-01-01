// The same copy made of several downloaded files, such as the sound of each of
// those picked in the Library, told by one message.
import { type Action, type Fill, useStoreNow } from "@/store";
import { sendCopies } from "./fileActions";
import { useGo } from "./nav";

/** `sendCopies`, with one message that tells of all; answers how many were added. */
export function useCopies() {
  const now = useStoreNow();
  const go = useGo();
  return async (a: Action, results: ReadonlyArray<string>, fills: ReadonlyArray<Fill> = []) => {
    const { count, kept, lines, unknown } = await sendCopies(now().send, a, results, fills);
    const more = lines.length > 0 ? { lines } : {};
    const show = () => go("queue");
    now().toast(
      unknown
        ? { key: "library.toast.copiesUnknown", values: { count, all: results.length }, show }
        : count === 0
          ? { key: kept > 0 ? "library.toast.copiesNone" : "toast.notAdded", ...more }
          : {
              key: kept > 0 ? "library.toast.copiesSome" : "library.toast.copies",
              values: { count, kept },
              show,
              ...more,
            },
    );
    return count;
  };
}
