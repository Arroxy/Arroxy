// A size in bytes as a person reads it, for every client that shows one
// (a download's size, the queue's figure): the one formatter, so the
// renderer and the CLI say the same size the same way.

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
  return new Intl.NumberFormat(lang, {
    style: "unit",
    unit: units[i],
    unitDisplay: i === 0 ? "long" : "short",
    maximumFractionDigits: digits(),
  }).format(v);
};
