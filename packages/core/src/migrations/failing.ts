// How a step's failures in a row went (sites.ts, `Failing`), as JSON; NULL is
// none, as for one whose last end was another.
export const failing: ReadonlyArray<string> = [
  `ALTER TABLE sites_retries ADD COLUMN failing TEXT
    CHECK (failing IS NULL OR json_type(failing) = 'object')`,
];
