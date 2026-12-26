// Which words about usage reports a yes was given to (consent.ts, `WORDS`), as a
// number, so that words which name something more need no migration of theirs.

export const reportsWords: ReadonlyArray<string> = [
  // The words in force when the value was written; read for `usage_reports` alone.
  `ALTER TABLE settings_values ADD COLUMN words INTEGER NOT NULL DEFAULT 0 CHECK (words >= 0)`,
  // What the two columns it takes the place of said: a yes to 1.0's words, to
  // 1.1's, else to 1.2's.
  `UPDATE settings_values
    SET words = CASE WHEN outdated = 1 THEN 1 WHEN before_asks = 1 THEN 2 ELSE 3 END`,
  `ALTER TABLE settings_values DROP COLUMN outdated`,
  `ALTER TABLE settings_values DROP COLUMN before_asks`,
];
