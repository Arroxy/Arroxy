// Each add's and each task's own speed limit (`AddW`'s and `TaskW`'s
// `speedLimit`), in bytes per second; NULL is none.
export const speedLimits: ReadonlyArray<string> = [
  "ALTER TABLE tasks_adds ADD COLUMN speed_limit INTEGER CHECK (speed_limit >= 1)",
  "ALTER TABLE tasks_tasks ADD COLUMN speed_limit INTEGER CHECK (speed_limit >= 1)",
];
