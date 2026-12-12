// What a time field makes of what the user typed (the part to download's ends):
// milliseconds from seconds, minutes and seconds, or hours too, or a refusal
// the field shows, never a silent drop; and the same time read back as typed.
import { expect, it } from "vitest";
import { lengthText, lengthTyped } from "../src/length.ts";

it.each([
  ["90", 90_000],
  ["1:30", 90_000],
  ["1:02:05", 3_725_000],
  [" 0:07.5 ", 7_500],
  ["0", 0],
  ["", undefined],
])("reads %j as %s ms", (text, ms) => {
  expect(lengthTyped(text)).toEqual({ ok: true, value: ms });
});

it.each([["soon"], ["-5"], ["1:75"], ["1:60:00"], ["1:2:3:4"], ["1::30"]])("refuses %j", (text) => {
  expect(lengthTyped(text)).toEqual({ ok: false });
});

it.each([[90_000], [3_725_000], [7_500], [0]])("reads %s ms back as typed", (ms) => {
  expect(lengthTyped(lengthText(ms))).toEqual({ ok: true, value: ms });
});
