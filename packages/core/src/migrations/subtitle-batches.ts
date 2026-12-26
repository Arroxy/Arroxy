// Get subtitles for several finished downloads at once (tasks.ts, "A
// result's own task").  `tasks_text_batch`: the last such press, and how many
// it `asked` for, until its outcome is dismissed.  `batch`: a result it left
// without some of its subtitles, by the choices they were asked for with.
export const subtitleBatches: ReadonlyArray<string> = [
  `CREATE TABLE tasks_text_batch (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    asked INTEGER NOT NULL,
    at INTEGER NOT NULL
  ) STRICT`,
  `ALTER TABLE library_transcript_checks ADD COLUMN batch TEXT
    CHECK (batch IS NULL OR json_type(batch) = 'object')`,
  `CREATE INDEX library_transcript_checks_batch ON library_transcript_checks (batch)
    WHERE batch IS NOT NULL`,
];
