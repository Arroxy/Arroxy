// The paste's rows as a screen reads them from the live store.
import { type Add, type Task, useNamedTasks } from "@/store";
import { pasteRows } from "./paste";

/**
 * The paste's rows, the ended ones too, such as a link that failed: what the
 * window holds of them at once, and once the paste's own watch answers what
 * that holds, which has the links ended before the window opened. `known`:
 * it has answered, so the rows are all of the add's tasks the core kept.
 * `reading`: no row has come yet and it has not answered.
 */
export function usePasteTasks(paste: ReadonlyArray<Add>): {
  readonly rows: ReadonlyArray<Task>;
  readonly known: boolean;
  readonly reading: boolean;
} {
  const own = useNamedTasks({ add: paste.map((a) => a.ref.key), quietLookUp: true });
  const rows = pasteRows(paste, own.tasks);
  return {
    rows,
    known: own.complete,
    reading: paste.length > 0 && !own.complete && rows.length === 0,
  };
}
