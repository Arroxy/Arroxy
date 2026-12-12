// A range's ends as a person types them into a filter's fields, and as the
// fields show them again.
import { expect, it } from "vitest";
import { endText, endTyped } from "../src/view/range.ts";

it("reads an end typed in its unit: a length as a time or seconds, a size with its unit, a count with separators or k and M, a place from 1, and refuses anything else", () => {
  const value = (unit: Parameters<typeof endTyped>[0], text: string) => {
    const r = endTyped(unit, text);
    return r.ok ? r.value : "refused";
  };
  expect(value("length", "10:00")).toBe(600_000);
  expect(value("length", "1:02:05")).toBe(3_725_000);
  expect(value("length", "90")).toBe(90_000);
  expect(value("length", "10:")).toBe("refused");
  expect(value("size", "500 MB")).toBe(500_000_000);
  expect(value("size", "1.5GB")).toBe(1_500_000_000);
  expect(value("size", "2,5 gb")).toBe(2_500_000_000);
  expect(value("size", "700M")).toBe(700_000_000);
  expect(value("size", "500")).toBe("refused");
  expect(value("size", "5 parsecs")).toBe("refused");
  expect(value("count", "1,000")).toBe(1000);
  expect(value("count", "10k")).toBe(10_000);
  expect(value("count", "1.5M")).toBe(1_500_000);
  expect(value("count", "lots")).toBe("refused");
  expect(value("place", "51")).toBe(51);
  expect(value("place", "0")).toBe("refused");
  expect(value("day", "2024-03-01")).toBe("2024-03-01");
  // An emptied field is no end.
  expect(value("size", "  ")).toBeUndefined();
});

it("shows an end as text that reads back as the same value: a length as a time, a size in its largest whole unit", () => {
  for (const [unit, v, text] of [
    ["length", 600_000, "10:00"],
    ["size", 1_500_000_000, "1.5 GB"],
    ["size", 500_000_000, "500 MB"],
    ["size", 1_234_567, "1234.567 KB"],
    ["size", 999, "999 B"],
    ["count", 10_000, "10000"],
  ] as const) {
    expect(endText(unit, v)).toBe(text);
    expect(endTyped(unit, text)).toEqual({ ok: true, value: v });
  }
});
