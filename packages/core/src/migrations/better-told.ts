// The sites Arroxy has said would give a signed-in account more (tasks.ts,
// `tellBetter`): `what` of it, and the download or list (`list` 1) that says
// so.
export const betterTold: ReadonlyArray<string> = [
  `CREATE TABLE tasks_better_told (
  site TEXT NOT NULL,
  what TEXT NOT NULL,
  list INTEGER NOT NULL CHECK (list IN (0, 1)),
  task TEXT NOT NULL,
  PRIMARY KEY (site, what, list)
) STRICT`,
];
