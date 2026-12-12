// A range choice, such as an entry filter's length or size: which of its
// ends are which, and each end as a person types and reads it, in its unit.
// Whether the core takes a range (its low end at most its high one) is the
// core's to say.
import { lengthText, lengthTyped } from "@arroxy/client/length";
import type { Key } from "@arroxy/client/choices";

/** What a range's ends are typed in: a length, a day, a count, a size or a place in a list. */
export type RangeUnit = "length" | "day" | "count" | "size" | "place";
/** A range's ends, by their keys in its value, low first, and their unit. */
export type Range = { readonly ends: readonly [string, string]; readonly unit: RangeUnit };

/** The choices that hold a range, as the contract's filters shape them. */
export const ranges: { readonly [K in Key]?: Range } = {
  "filter.duration": { ends: ["min", "max"], unit: "length" },
  "filter.date": { ends: ["after", "before"], unit: "day" },
  "filter.views": { ends: ["min", "max"], unit: "count" },
  "filter.size": { ends: ["min", "max"], unit: "size" },
  "filter.position": { ends: ["min", "max"], unit: "place" },
};

/** One end as typed: its value, none for an empty field, or not one the unit reads. */
export type EndTyped = { ok: true; value: number | string | undefined } | { ok: false };

// Decimal units, as file managers and `formatBytes` show sizes.
const sizeUnits: ReadonlyArray<readonly [string, number]> = [
  ["tb", 1e12],
  ["gb", 1e9],
  ["mb", 1e6],
  ["kb", 1e3],
  ["b", 1],
];
const number = (t: string) => Number(t.replace(",", "."));

/**
 * An end as a person types it: a length as `1:30` or seconds alone; a day as
 * a date field gives it; a count as a whole number, with or without
 * separators, or with k or M (`10k`); a size with its unit (`500 MB`,
 * `1.5GB`); a place in the list from 1.
 */
export function endTyped(unit: RangeUnit, text: string): EndTyped {
  const t = text.trim();
  if (t === "") return { ok: true, value: undefined };
  switch (unit) {
    case "length":
      return lengthTyped(t);
    case "day":
      return /^\d{4}-\d{2}-\d{2}$/u.test(t) ? { ok: true, value: t } : { ok: false };
    case "place":
      return /^\d+$/u.test(t) && Number(t) >= 1 ? { ok: true, value: Number(t) } : { ok: false };
    case "count": {
      const short = /^(\d+(?:[.,]\d+)?)\s*([km])$/iu.exec(t);
      if (short) {
        const n = number(short[1]!) * (short[2]!.toLowerCase() === "k" ? 1e3 : 1e6);
        return Number.isInteger(n) ? { ok: true, value: n } : { ok: false };
      }
      const bare = t.replace(/[\s,.'’_]/gu, "");
      return /^\d+$/u.test(bare) ? { ok: true, value: Number(bare) } : { ok: false };
    }
    case "size": {
      const m = /^(\d+(?:[.,]\d+)?)\s*([a-z]+)$/iu.exec(t);
      if (!m) return { ok: false };
      // A unit's letter alone is fine (`500M`), and bytes in words.
      const u = m[2]!.toLowerCase();
      const name = u === "bytes" || u === "b" ? "b" : u.length === 1 ? `${u}b` : u;
      const by = sizeUnits.find(([n]) => n === name);
      if (!by) return { ok: false };
      return { ok: true, value: Math.round(number(m[1]!) * by[1]) };
    }
  }
}

/**
 * An end as its field holds it to edit, which `endTyped` reads back as the
 * same value: a size in the largest unit that keeps it to three decimals.
 */
export function endText(unit: RangeUnit, v: number | string): string {
  if (typeof v === "string") return v;
  if (unit === "length") return lengthText(v);
  if (unit !== "size") return String(v);
  const [name, by] = sizeUnits.find(
    ([, by]) => v >= by && Math.round(Number((v / by).toFixed(3)) * by) === v,
  ) ?? ["b", 1];
  return `${Number((v / by).toFixed(3))} ${name === "b" ? "B" : name.toUpperCase()}`;
}
