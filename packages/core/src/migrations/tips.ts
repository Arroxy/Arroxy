// What a person was told of and used, for the tips (tips.ts).  It never leaves
// this computer.
import { saidIn } from "./damaged-words.ts";

export const tips: ReadonlyArray<string> = [
  // One row for each tip there is something to say of: `used`, its feature was
  // used here; `fresh`, an update brought it to this person; `ended`, it was
  // answered or its feature read about; `shown_day`, the last day a window
  // showed it, by the computer's own clock.
  `CREATE TABLE tips (
  tip       TEXT PRIMARY KEY,
  used      INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1)),
  fresh     INTEGER NOT NULL DEFAULT 0 CHECK (fresh IN (0, 1)),
  ended     INTEGER NOT NULL DEFAULT 0 CHECK (ended IN (0, 1)),
  shown_day TEXT                                           -- 'YYYY-MM-DD'
) STRICT`,
  // `version`: the one that last ran, NULL until a new database's first start;
  // `first_day`: a new person's first, NULL for one who was here before tips.
  `CREATE TABLE tips_since (
  one       INTEGER PRIMARY KEY CHECK (one = 1),
  version   TEXT,
  first_day TEXT                                           -- 'YYYY-MM-DD'
) STRICT`,
  // A person who was here before comes from the version whose What's new they
  // last read, or from before every one.
  `INSERT INTO tips_since (one, version)
   SELECT 1, CASE WHEN EXISTS (SELECT 1 FROM settings_devices)
     THEN coalesce(nullif(told_version, 'predecessor'), '0.0.0') END
   FROM host_heartbeat`,
  // What they used, as far as what is kept tells: a sound counts whoever chose
  // it, and a transcript only where someone asked for it by itself.  A text
  // damaged on its drive tells nothing.
  `INSERT INTO tips (tip, used)
   SELECT 'file', 1 WHERE EXISTS (
     SELECT 1 FROM library_results WHERE kind IN ('files', 'documents') AND made_from IS NULL)
   UNION ALL SELECT 'sound', 1 WHERE EXISTS (
     SELECT 1 FROM library_results WHERE kind = 'audio' AND made_from IS NULL)
   UNION ALL SELECT 'part', 1 WHERE EXISTS (
     SELECT 1 FROM library_results
     WHERE ${saidIn("record", "$.cut.section")} IS NOT NULL AND made_from IS NULL)
   UNION ALL SELECT 'change', 1 WHERE EXISTS (
     SELECT 1 FROM library_results WHERE made_from IS NOT NULL)
   UNION ALL SELECT 'transcript', 1 WHERE EXISTS (
     SELECT 1 FROM library_results WHERE kind = 'transcript')
     OR EXISTS (SELECT 1 FROM tasks_tasks WHERE of_result IS NOT NULL)
   UNION ALL SELECT 'playlist', 1 WHERE EXISTS (
     SELECT 1 FROM tasks_tasks WHERE input_index IS NULL AND counted = 1)
   UNION ALL SELECT 'several_links', 1 WHERE EXISTS (
     SELECT 1 FROM tasks_adds WHERE CASE WHEN json_valid(inputs) THEN json_array_length(inputs) END > 1)
   UNION ALL SELECT 'start_time', 1 WHERE EXISTS (
     SELECT 1 FROM tasks_adds WHERE start_at IS NOT NULL)
   UNION ALL SELECT 'agent', 1 WHERE EXISTS (
     SELECT 1 FROM tasks_adds WHERE client = 'mcp')
   UNION ALL SELECT 'shortcut', 1 WHERE EXISTS (
     SELECT 1 FROM tasks_adds WHERE ${saidIn("facts", "$.from")} = 'hotkey')
   UNION ALL SELECT 'explore', 1 WHERE EXISTS (
     SELECT 1 FROM tasks_adds
     WHERE ${saidIn("facts", "$.from")} IN ('explore', 'explore_downloads'))
   UNION ALL SELECT 'sleep', 1 WHERE EXISTS (
     SELECT 1 FROM host_uses WHERE mark = 'sleep_when_done')`,
];
