// A length of time as a person types and reads it, for every client that asks
// for one (the part to download's ends): the one parser, so the renderer and
// the CLI take the same words.

/** A length of time as one types it: `1:30`, `1:02:05`, or seconds alone, `90`; a fraction of a second is fine. */
export function lengthTyped(text: string): { ok: true; value: number | undefined } | { ok: false } {
  const t = text.trim();
  if (t === "") return { ok: true, value: undefined };
  const parts = t.split(":");
  if (parts.length > 3) return { ok: false };
  const last = parts.length - 1;
  if (!parts.every((q, i) => (i === last ? /^\d+(?:[.,]\d+)?$/u : /^\d+$/u).test(q)))
    return { ok: false };
  const [s = 0, m = 0, h = 0] = parts.map((q) => Number(q.replace(",", "."))).reverse();
  // Minutes and seconds count to 59 once a larger unit is named.
  if ((parts.length > 1 && s >= 60) || (parts.length > 2 && m >= 60)) return { ok: false };
  return { ok: true, value: Math.round((h * 3600 + m * 60 + s) * 1000) };
}

/** A length of time as `lengthTyped` reads it back, with ASCII digits: `1:02:05`, or `4:09.5`. */
export const lengthText = (ms: number): string => {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  const frac =
    ms % 1000 === 0
      ? ""
      : `.${String(ms % 1000)
          .padStart(3, "0")
          .replace(/0+$/u, "")}`;
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}${frac}` : `${m}:${s}${frac}`;
};
