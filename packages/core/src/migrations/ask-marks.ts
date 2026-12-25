// Usage reports also say what came of the asks for a star and for feedback
// (uses.ts, `askMarks`).

export const askMarks: ReadonlyArray<string> = [
  // Whether a setting's value is a yes to usage reports from before their
  // question named that, which covers all but it (consent.ts); beside
  // `outdated`, a yes from before it named what was used.  Any write of the
  // setting clears both, the same value again included.
  `ALTER TABLE settings_values
    ADD COLUMN before_asks INTEGER NOT NULL DEFAULT 0 CHECK (before_asks IN (0, 1))`,
  `UPDATE settings_values SET before_asks = 1 WHERE key = 'usage_reports' AND value = 'true'`,
];
