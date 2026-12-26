// Getting a transcript for a finished download (tasks.ts, "A result's own
// task").  `of_result`: the result a task works for, NULL for a download; the
// index lets a result have one at a time.  `failure`: what stopped the last
// try, `{code, params}`, where the reason is `failed`.
export const transcriptWork: ReadonlyArray<string> = [
  `ALTER TABLE tasks_tasks ADD COLUMN of_result TEXT`,
  `CREATE UNIQUE INDEX tasks_tasks_of_result ON tasks_tasks (of_result)
    WHERE of_result IS NOT NULL AND ended IS NULL`,
  `ALTER TABLE library_transcript_checks ADD COLUMN failure TEXT
    CHECK (failure IS NULL OR json_type(failure) = 'object')`,
];
