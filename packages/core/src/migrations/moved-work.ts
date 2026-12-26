// Where a download whose files all came goes, once a person picked another
// folder for it (tasks.ts, `moveGate`), as JSON: `{folder, to?}`, the folder
// picked, and the path from the volume's mount point its work folder is being
// renamed to.  NULL while it goes nowhere.
export const movedWork: ReadonlyArray<string> = [
  `ALTER TABLE tasks_work_folders ADD COLUMN moving TEXT
   CHECK (moving IS NULL OR json_type(moving) = 'object')`,
];
