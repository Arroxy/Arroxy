// What a real site's output loses before it leaves the machine that ran it,
// as a committed capture or a probe's report:
//
// - a signed media link loses its query and any `/ip/<address>/` segment,
//   which carry the exit address and signatures: a link on a googlevideo.com
//   host, or one whose query names an address or a CDN's signature (`ip`,
//   Akamai's `hdnts` and `__token__`, CloudFront's `Signature` and
//   `Key-Pair-Id`, S3's `X-Amz-*`, Google Cloud Storage's `X-Goog-*`,
//   Azure's `sig`), as is or HTML-escaped (`&amp;ip=`);
// - a path segment holding a query of its own that names one of those, as
//   YouTube's manifests carry their captions' (`caps%3Dasr%26ip%3D…`), is
//   `REDACTED` whole;
// - in yt-dlp's JSON, a format's `url`, `manifest_url` and
//   `fragment_base_url` and each fragment's `url` lose their query whatever
//   their host, every object loses the `http_headers` yt-dlp would send,
//   and its `cookies` keep each cookie's name and attributes, every value
//   `REDACTED`, so a capture still shows which formats carry cookies;
// - a googlevideo.com link's lost query still keeps YouTube's `xtags`
//   (`acont=dubbed-auto:lang=de-DE`), which says only what a track is: today's
//   yt-dlp shows an AI dub nowhere else.
//
// Every other link, such as a watch page's or a playlist's, keeps its query,
// which names the item.  This is the first line of defense only: a probe
// also holds back output that still holds the exit address or a cookie value.

const SIGNED_PARAM = /^(ip|hdnts|__token__|sig|signature|key-pair-id|x-amz-.+|x-goog-.+)$/i;

const unsigned = (link: string) => {
  const base = link.replace(/[?#].*$/, "");
  if (!/^https?:\/\/([^/?#]+\.)?googlevideo\.com(:\d+)?\//i.test(base)) return base;
  const kept = link
    .replace(/^[^?#]*\??/, "")
    .replace(/#.*$/, "")
    .split(/&amp;|&|;/)
    .filter((p) => /^xtags=/i.test(p));
  return kept.length === 0 ? base : `${base}?${kept.join("&")}`;
};

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
// A path segment that carries a query naming an address or a signature.
const signedSegment = (segment: string) =>
  decoded(segment)
    .split(/&|;/)
    .some((p) => p.includes("=") && SIGNED_PARAM.test(p.split("=")[0] ?? ""));

const scrubLinks = (text: string) =>
  text.replace(/https?:\/\/[^\s"'\\<>]+/g, (link) => {
    const params = link
      .replace(/^[^?]*\??/, "")
      .split(/&amp;|&|;/)
      .map((p) => decoded(p.split("=")[0] ?? ""));
    let u: URL;
    try {
      u = new URL(link);
    } catch {
      return params.some((p) => SIGNED_PARAM.test(p)) ? unsigned(link) : link;
    }
    const signed =
      /(^|\.)googlevideo\.com$/.test(u.hostname) ||
      params.some((p) => SIGNED_PARAM.test(p)) ||
      /\/ip\//.test(u.pathname) ||
      u.pathname.split("/").some(signedSegment);
    if (!signed) return link;
    u.pathname = u.pathname
      .replace(/\/ip\/[^/]+/, "/ip/REDACTED")
      .split("/")
      .map((segment) => (signedSegment(segment) ? "REDACTED" : segment))
      .join("/");
    return unsigned(u.href);
  });

const MEDIA_FIELDS = new Set(["url", "manifest_url", "fragment_base_url"]);

// JSON's source text access, which lib es2024 doesn't type yet.
const Raw = JSON as JSON & {
  rawJSON(text: string): object;
  isRawJSON(v: unknown): boolean;
};
// An integer past a double's precision, as gallery-dl prints X's ids, kept
// as its own digits, so a capture holds the number the tool printed.
const exact = (_key: string, v: unknown, context?: { readonly source?: string }) =>
  typeof v === "number" && !Number.isSafeInteger(v) && /^-?\d+$/.test(context?.source ?? "")
    ? Raw.rawJSON(context!.source!)
    : v;

// yt-dlp's `cookies` field, as its `_calc_headers` writes it: each cookie's
// `name=value`, then whichever of its attributes it has, always in this
// order, all joined by `; `; a value's own `;` is quoted as `\073`.  A part
// counts as an attribute only where that order and its value's form allow
// one, so a cookie named as an attribute still loses its value; every
// other part is a cookie, and its value goes.
const COOKIE_ATTRIBUTES: ReadonlyArray<readonly [string, RegExp | undefined]> = [
  ["domain", /^[.a-z0-9-]+$/i],
  ["path", /^\//],
  ["secure", undefined],
  ["expires", /^\d+$/],
  ["version", /^\d+$/],
];
const redactCookies = (cookies: string) => {
  // Where the next attribute may come from: none before the first cookie.
  let next = COOKIE_ATTRIBUTES.length;
  return cookies
    .split(/;\s*/)
    .map((part) => {
      const eq = part.indexOf("=");
      const name = (eq < 0 ? part : part.slice(0, eq)).toLowerCase();
      const at = COOKIE_ATTRIBUTES.findIndex(
        ([n, value], i) =>
          i >= next &&
          n === name &&
          (value === undefined ? eq < 0 : eq >= 0 && value.test(part.slice(eq + 1))),
      );
      if (at >= 0) {
        next = at + 1;
        return part;
      }
      next = 0;
      return eq < 0 ? "REDACTED" : `${part.slice(0, eq)}=REDACTED`;
    })
    .join("; ");
};

const scrubValue = (v: unknown, inFragments = false): unknown => {
  if (typeof v === "string") return scrubLinks(v);
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, inFragments));
  if (v === null || typeof v !== "object" || Raw.isRawJSON(v)) return v;
  const media = inFragments || "format_id" in v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k, x]) => k !== "http_headers" && (k !== "cookies" || typeof x === "string"))
      .map(([k, x]) => [
        k,
        k === "cookies" && typeof x === "string"
          ? redactCookies(x)
          : media && MEDIA_FIELDS.has(k) && typeof x === "string"
            ? scrubLinks(unsigned(x))
            : scrubValue(x, k === "fragments"),
      ]),
  );
};

/** One line of a tool's output, scrubbed as the header says; a JSON line stays one line. */
export const scrubLine = (line: string): string => {
  try {
    return JSON.stringify(scrubValue(JSON.parse(line, exact)));
  } catch {
    return scrubLinks(line);
  }
};
