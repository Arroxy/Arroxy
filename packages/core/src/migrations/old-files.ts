// What old-files.ts knows of the files old Arroxy downloaded: each folder it
// put them in, looked in or not yet, and the files there whose names say an
// item's id, until a list's entry has that id.
export const oldFiles: ReadonlyArray<string> = [
  `CREATE TABLE old_files_folders (
  folder TEXT PRIMARY KEY,
  looked INTEGER                                           -- when; NULL is not yet
) STRICT`,
  `CREATE TABLE old_files (
  path TEXT PRIMARY KEY,
  id   TEXT NOT NULL
) STRICT`,
  "CREATE INDEX old_files_by_id ON old_files (id)",
];
