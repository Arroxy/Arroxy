// Migration 2: usage reports also say what was used that day (uses.ts).  Not
// released yet, so it may still be edited until a release ships it (db.ts,
// `migrations`).

export const second: ReadonlyArray<string> = [
  // Whether a setting's value answers an older question than the one this
  // core asks: a yes to usage reports given before they said what was used
  // covers only what it was told (consent.ts).  Any write of the setting
  // clears it, the same value again included.
  `ALTER TABLE settings_values
    ADD COLUMN outdated INTEGER NOT NULL DEFAULT 0 CHECK (outdated IN (0, 1))`,
  `UPDATE settings_values SET outdated = 1 WHERE key = 'usage_reports' AND value = 'true'`,
  // What was used on a UTC day (uses.ts), once however often; `sent`, that it
  // went out, kept until the day ends.
  `CREATE TABLE host_uses (
  day  TEXT NOT NULL,                                      -- 'YYYY-MM-DD'
  mark TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
  PRIMARY KEY (day, mark)
) STRICT`,
];
