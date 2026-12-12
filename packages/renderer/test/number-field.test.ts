// What a number field makes of what the user typed (the speed limit, counts):
// the number, with the field's own unit or a decimal comma allowed, or a
// refusal the field shows, never a silent drop.
import { expect, it } from "vitest";
import { numberTyped } from "../src/view/value.ts";

it.each([
  ["5", ["MB/s"], 5],
  ["5 MB/s", ["MB/s"], 5],
  ["7 mb", ["MB/s"], 7],
  ["3 Мбайт/с", ["Мбайт/с", "MB/s"], 3],
  ["1,5", ["MB/s"], 1.5],
  [" 2.25 ", ["MB/s"], 2.25],
  ["12", [], 12],
  ["", ["MB/s"], undefined],
])("reads %j with units %j as %s", (text, units, n) => {
  expect(numberTyped(text, units)).toEqual({ ok: true, value: n });
});

it.each([
  ["fast", ["MB/s"]],
  ["5 KB/s", ["MB/s"]],
  ["-3", ["MB/s"]],
  ["5 MB/s", []],
])("refuses %j with units %j", (text, units) => {
  expect(numberTyped(text, units)).toEqual({ ok: false });
});
