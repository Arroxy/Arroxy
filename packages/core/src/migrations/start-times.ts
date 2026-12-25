// Each add's start time (contract writes.ts, `Schedule`), as microseconds
// since the Unix epoch; NULL is none.
export const startTimes: ReadonlyArray<string> = [
  `ALTER TABLE tasks_adds ADD COLUMN start_at INTEGER`,
];
