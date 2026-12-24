// The time spans Downloads offers for when a download ended.

export const spans = ["any", "today", "week", "month"] as const;
export type Span = (typeof spans)[number];

/** Where a span starts, seen from `now`: this computer's midnight today, or 7 or 30 days back; none for any time. */
export const startOf = (span: Span, now: Date): string | undefined => {
  if (span === "any") return undefined;
  const at = new Date(now);
  if (span === "today") at.setHours(0, 0, 0, 0);
  else at.setDate(at.getDate() - (span === "week" ? 7 : 30));
  return at.toISOString();
};
