// When the last feedback went, so the next feedback ask can tell that the
// person wrote only lately (asks.ts); NULL until one goes.
export const feedbackSent: ReadonlyArray<string> = [
  "ALTER TABLE asks ADD COLUMN feedback_sent INTEGER",
];
