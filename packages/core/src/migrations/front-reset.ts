// The Reset Arroxy under way, or cut short and finished since, until its
// notice is dismissed (reset.ts, `ResetJob`).  And how often a person wrote to
// each download, by which its question knows those it named (tasks.ts, `touch`).
export const reset: ReadonlyArray<string> = [
  `CREATE TABLE front_reset (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  job TEXT NOT NULL CHECK (json_type(job) = 'object')
) STRICT`,
  "ALTER TABLE tasks_tasks ADD COLUMN touched INTEGER NOT NULL DEFAULT 0",
];
