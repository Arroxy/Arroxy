// A start time as a person types it on this computer's clock.
import { afterAll, beforeAll, expect, it } from "vitest";
import { startTimeAhead, startTimeTyped } from "../src/startTime.ts";

const zone = process.env["TZ"];
beforeAll(() => void (process.env["TZ"] = "Europe/Kyiv"));
afterAll(() => {
  if (zone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = zone;
});

it("a time of day is its next one, a day and time that moment on this computer, moved on by the hour the clocks skip, and anything else no time", () => {
  const from = new Date("2026-12-08T01:30:00+02:00");
  for (const [text, at] of [
    ["02:00", "2026-12-08T00:00:00.000Z"],
    ["1:30", "2026-12-08T23:30:00.000Z"],
    ["2026-12-09 02:00", "2026-12-09T00:00:00.000Z"],
    ["2026-12-09T02:00:00+01:00", "2026-12-09T01:00:00.000Z"],
    // The clocks go from 3:00 to 4:00 that night.
    ["2027-03-28 03:30", "2027-03-28T01:30:00.000Z"],
    ["2026-02-30 02:00", undefined],
    ["25:00", undefined],
    ["tonight", undefined],
  ] as const)
    expect(startTimeTyped(text, from), text).toBe(at);
});

it("a day already past, as a slip in the month gives, is no time still to come, and a moment that has just passed is", () => {
  const from = new Date("2026-12-08T01:30:00+02:00");
  expect(startTimeAhead("2026-11-09 02:00", from)).toBeUndefined();
  expect(startTimeAhead("2026-12-08T01:29:30+02:00", from)).toBeDefined();
});
