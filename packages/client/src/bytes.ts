// A size in bytes as a person reads it, for every client that shows one
// (a download's size, the queue's figure): the one formatter, so the
// renderer and the CLI say the same size the same way.

import { numberFormat } from "./format.ts";

const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** A size such as "640 MB", in decimal units as file managers show them. */
export const formatBytes = (lang: string, n: number) => {
  let i = 0;
  let v = n;
  const digits = () => (i > 0 && v < 10 ? 1 : 0);
  // Moves up a unit when the value would round to 1000 of this one.
  while (i < units.length - 1 && Number(v.toFixed(digits())) >= 1000) {
    v /= 1000;
    i++;
  }
  return numberFormat(lang, {
    style: "unit",
    unit: units[i],
    unitDisplay: i === 0 ? "long" : "short",
    maximumFractionDigits: digits(),
  }).format(v);
};

/** A speed such as "1.5 MB/s", in megabytes per second as Settings types one. */
export const formatSpeed = (lang: string, n: number) =>
  numberFormat(lang, {
    style: "unit",
    unit: "megabyte-per-second",
    maximumFractionDigits: 3,
  }).format(n / 1_000_000);

const powers = " kmgt";

/**
 * A size or a speed as a person types it, in bytes: a whole number of them,
 * or a number with K, M, G or T, in decimal units as `formatBytes` shows
 * sizes, or with KiB, MiB… in binary ones; a B and a /s may follow, and the
 * decimals after a point or a comma.  Undefined for any other text, for a
 * capital unit with a small b (`5Mb`), which says bits, as a line's speed
 * does, and for a comma before three digits (`1,500K`), which may part thousands.
 */
export const bytesOf = (text: string): number | undefined => {
  const t = text.trim();
  if (/[KMGT]i?b/.test(t) || /,\d{3}(?!\d)/.test(t)) return undefined;
  const whole = /^(\d+)\s*(?:b|bytes?)?(?:\/s)?$/iu.exec(t);
  if (whole !== null) return Number(whole[1]);
  const m = /^(\d+(?:[.,]\d+)?)\s*([kmgt])(i?)b?(?:\/s)?$/iu.exec(t);
  if (m === null) return undefined;
  const power = powers.indexOf(m[2]!.toLowerCase());
  return Math.round(Number(m[1]!.replace(",", ".")) * (m[3] === "" ? 1000 : 1024) ** power);
};
