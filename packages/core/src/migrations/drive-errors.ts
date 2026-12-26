// How many errors of its drive's own a step met in a row, 0 where the backoff
// it last met isn't its drive's, and the folder it met them in, only ever
// compared: in another one the count starts over.
export const driveErrors: ReadonlyArray<string> = [
  "ALTER TABLE sites_retries ADD COLUMN drive INTEGER NOT NULL DEFAULT 0 CHECK (drive >= 0)",
  "ALTER TABLE sites_retries ADD COLUMN drive_folder TEXT",
];
