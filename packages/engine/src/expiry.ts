// Where a signed media URL says when it stops working, shared by every
// downloader so a probe's `staleAt` reads the same URLs the same way.

// YouTube's `expire` (a query parameter, or a path segment in its
// manifests), CloudFront's and S3's `Expires`, the `exp` field of an
// Akamai EdgeAuth token (`exp=…~acl=…~hmac=…`, in a path or `hdnts=`), and
// Instagram's and Facebook's CDN `oe`, in hex.
const EXPIRIES: ReadonlyArray<readonly [RegExp, number]> = [
  [/[?&/]expire[=/](\d{9,})/, 10],
  [/[?&]Expires=(\d{9,})/, 10],
  [/(?:^|[/~?&=])exp=(\d{9,})/, 10],
  [/[?&]oe=([0-9A-Fa-f]{8})(?:&|$)/, 16],
];

/** When the URL stops working, in unix seconds; the earliest it names, or `undefined` when it names none. */
export const expiryOf = (url: string): number | undefined => {
  let earliest: number | undefined;
  for (const [re, radix] of EXPIRIES) {
    const m = re.exec(url);
    const at = m === null ? undefined : Number.parseInt(m[1]!, radix);
    if (at !== undefined && (earliest === undefined || at < earliest)) earliest = at;
  }
  return earliest;
};

/**
 * A unix time in seconds as the `staleAt` form: UTC, whole seconds;
 * `undefined` for one past the year 9999, which that form can't hold and no
 * site means, such as a date and time written out in digits.
 */
export const instantOf = (unixSeconds: number): string | undefined =>
  Math.abs(unixSeconds) < 253_402_300_800
    ? new Date(unixSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")
    : undefined;

/** The earliest expiry among the URLs, as `staleAt`, or `undefined` when none names one. */
export const staleAtOfUrls = (urls: Iterable<string | undefined>): string | undefined => {
  let earliest: number | undefined;
  for (const url of urls) {
    const at = url === undefined ? undefined : expiryOf(url);
    if (at !== undefined && (earliest === undefined || at < earliest)) earliest = at;
  }
  return earliest === undefined ? undefined : instantOf(earliest);
};
