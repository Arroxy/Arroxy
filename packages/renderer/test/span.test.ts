// The time spans finished downloads are filtered by, from a fixed moment on this computer's clock.
import { expect, it } from "vitest";
import { startOf } from "../src/view/span.ts";

const now = new Date(2026, 10, 17, 15, 30);

it("a span starts at midnight today, 7 or 30 days back at this time, or nowhere for any time", () => {
  expect(startOf("today", now)).toBe(new Date(2026, 10, 17).toISOString());
  expect(startOf("week", now)).toBe(new Date(2026, 10, 10, 15, 30).toISOString());
  expect(startOf("month", now)).toBe(new Date(2026, 9, 18, 15, 30).toISOString());
  expect(startOf("any", now)).toBeUndefined();
});
