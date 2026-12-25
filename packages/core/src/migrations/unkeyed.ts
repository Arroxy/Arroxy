// An add's own inputs that wait or failed, whose item no probe has found: what
// each change of a download asks for (tasks.ts, `lookUpsOf`).  Few beside those
// it leaves out, each maybe thousands: a list's entries, which are no input, and
// what ended without a known item, as downloads brought from an earlier Arroxy.
export const unkeyed: ReadonlyArray<string> = [
  `CREATE INDEX tasks_tasks_unkeyed ON tasks_tasks (id)
   WHERE item_site IS NULL AND input_index IS NOT NULL
     AND (ended IS NULL OR end_state = 'failed')`,
];
