// A list's file is in line before its look-up says whether it fits
// (lists.ts, "A row to look up is in line at once").  `to_judge`: 1 until its
// list has judged it; 2 once its list was removed before that, so it goes too.
export const listFiles: ReadonlyArray<string> = [
  `ALTER TABLE tasks_tasks ADD COLUMN to_judge INTEGER CHECK (to_judge IN (1, 2))`,
  `CREATE INDEX tasks_tasks_to_judge ON tasks_tasks (want) WHERE to_judge IS NOT NULL`,
  // The tasks a list took out of the line, and why, for a wait on one: the
  // task itself is gone.
  `CREATE TABLE tasks_left (
  task      TEXT PRIMARY KEY,
  list      TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
  entry     TEXT NOT NULL,
  reason    TEXT NOT NULL CHECK (json_type(reason) = 'object')  -- {code, params}
) STRICT`,
  `CREATE INDEX tasks_left_by_list ON tasks_left (list)`,
];
