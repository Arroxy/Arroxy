// Time inside the core is integer microseconds since the Unix epoch, UTC
// (migrations/first.ts); RFC 3339 exists only on the wire.

import { Clock, Effect } from "effect";

export type Micros = number;

export const now: Effect.Effect<Micros> = Effect.map(Clock.currentTimeNanos, (ns) =>
  Number(ns / 1000n),
);

export const rfc3339 = (us: Micros): string => {
  const ms = Math.floor(us / 1000);
  const frac = String(us - Math.floor(us / 1_000_000) * 1_000_000).padStart(6, "0");
  return `${new Date(ms).toISOString().slice(0, 19)}.${frac}Z`;
};

// An RFC 3339 instant from the wire, to the microsecond: a contract
// `Instant`, which its decode checked, so another string is the core's bug.
export const fromRfc3339 = (s: string): Micros => {
  const m = /^(.*?)(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i.exec(s);
  const ms = m === null ? NaN : Date.parse(`${m[1]}${m[3]}`);
  if (Number.isNaN(ms)) throw new Error(`not an RFC 3339 instant: ${s}`);
  return ms * 1000 + Number((m![2] ?? "").padEnd(6, "0").slice(0, 6));
};

/** The day of a time by this computer's own clock and time zone, as `YYYY-MM-DD`. */
export const localDay = (at: Micros): string => {
  const d = new Date(Math.floor(at / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
/** The UTC day of a time, as `YYYY-MM-DD`. */
export const utcDay = (at: Micros) => new Date(Math.floor(at / 1000)).toISOString().slice(0, 10);
