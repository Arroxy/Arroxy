// The filters that couldn't judge an entry a list kept, since its site doesn't say
// what they read (planner.ts, `Screened`); NULL where every one could.
export const unsaid: ReadonlyArray<string> = [
  `ALTER TABLE tasks_decisions ADD COLUMN unsaid TEXT CHECK (unsaid IS NULL OR json_type(unsaid) = 'array')`,
];
