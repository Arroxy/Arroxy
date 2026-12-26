// The paste's rows as a screen reads them from the live store.
import { useRef } from "react";
import { type Add, type Task, useNamedTasks, usePasteRead, useStore } from "@/store";
import { linksTaken, pasteRows } from "./paste";

/**
 * The paste's rows, the ended ones too, such as a link that failed: what the
 * window holds of them at once. `known`: they are all of the add's tasks the
 * core kept, once a row has come for each link the add took, else once a
 * watch of the paste's own answers, as for one with a row removed. The paste
 * a window finds as it opens waits for the window's own reading of the quiet
 * tasks instead, which brings every row of it, so that one of thousands
 * isn't read twice.
 * `reading`: no row has come yet and more may.
 */
export function usePasteTasks(paste: ReadonlyArray<Add>): {
  readonly rows: ReadonlyArray<Task>;
  readonly known: boolean;
  readonly reading: boolean;
} {
  const s = useStore();
  const read = usePasteRead();
  const keys = paste.map((a) => a.ref.key);
  const of = keys.join(" ");
  const held = pasteRows(paste, s.tasks);
  // The paste whose rows have all come: the window follows each from then on, so a row removed
  // since leaves none to come.
  const whole = useRef<string>(undefined);
  const taken = linksTaken(paste);
  if (taken !== undefined && held.length >= taken) whole.current = of;
  // The paste as the core first gave it, none included: one added since may have come after that
  // reading began.
  const first = useRef<string>(undefined);
  if (read) first.current ??= of;
  const awaited = useRef(false);
  const waits = s.tasksComing === true && of !== "" && first.current === of;
  if (waits) awaited.current = true;
  else if (awaited.current && first.current === of) whole.current = of;
  const all = whole.current === of;
  const own = useNamedTasks(all || waits ? {} : { add: keys, quietLookUp: true });
  const answered = !all && !waits && own.complete;
  const rows = answered ? pasteRows(paste, own.tasks) : held;
  const known = all || answered;
  return { rows, known, reading: paste.length > 0 && !known && rows.length === 0 };
}
