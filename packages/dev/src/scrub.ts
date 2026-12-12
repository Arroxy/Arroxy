// What a real site's output loses before it leaves the machine that ran it,
// as a committed capture or a probe's report:
//
// - a signed media link loses its query and any `/ip/<address>/` segment,
//   which carry the exit address and signatures: a link on a googlevideo.com
//   host, or one whose query names an address or a CDN's signature (`ip`,
//   Akamai's `hdnts` and `__token__`, CloudFront's `Signature` and
//   `Key-Pair-Id`, S3's `X-Amz-*`, Google Cloud Storage's `X-Goog-*`,
//   Azure's `sig`), as is or HTML-escaped (`&amp;ip=`);
// - in yt-dlp's JSON, a format's `url`, `manifest_url` and
//   `fragment_base_url` and each fragment's `url` lose their query whatever
//   their host, and every object loses the `cookies` and `http_headers`
//   yt-dlp would send.
//
// Every other link, such as a watch page's or a playlist's, keeps its query,
// which names the item.  This is the first line of defense only: a probe
// also holds back output that still holds the exit address or a cookie value.

const SIGNED_PARAM = /^(ip|hdnts|__token__|sig|signature|key-pair-id|x-amz-.+|x-goog-.+)$/i;

const unsigned = (link: string) => link.replace(/[?#].*$/, "");

const scrubLinks = (text: string) =>
  text.replace(/https?:\/\/[^\s"'\\<>]+/g, (link) => {
    const params = link
      .replace(/^[^?]*\??/, "")
      .split(/&amp;|&|;/)
      .map((p) => {
        const name = p.split("=")[0] ?? "";
        try {
          return decodeURIComponent(name);
        } catch {
          return name;
        }
      });
    let u: URL;
    try {
      u = new URL(link);
    } catch {
      return params.some((p) => SIGNED_PARAM.test(p)) ? unsigned(link) : link;
    }
    const signed =
      /(^|\.)googlevideo\.com$/.test(u.hostname) ||
      params.some((p) => SIGNED_PARAM.test(p)) ||
      /\/ip\//.test(u.pathname);
    if (!signed) return link;
    u.search = "";
    u.hash = "";
    u.pathname = u.pathname.replace(/\/ip\/[^/]+/, "/ip/REDACTED");
    return u.href;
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

const scrubValue = (v: unknown, inFragments = false): unknown => {
  if (typeof v === "string") return scrubLinks(v);
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, inFragments));
  if (v === null || typeof v !== "object" || Raw.isRawJSON(v)) return v;
  const media = inFragments || "format_id" in v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => k !== "cookies" && k !== "http_headers")
      .map(([k, x]) => [
        k,
        media && MEDIA_FIELDS.has(k) && typeof x === "string"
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
