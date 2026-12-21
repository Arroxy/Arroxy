// What a person sends to get help or gives feedback with, and a tool's own
// words a record keeps (`saidOf`), leave out the secrets a tool's output
// carries.  Host's `redact` applies these
// rules to every string of the diagnostics record, after it has read the
// home folder as `~`; the rules here need no knowledge of this machine.
//
// A tool's secrets (signed links' parameters, `Authorization` and `Cookie`
// lines, site proofs) read `<redacted>`, and email addresses `<email>`.
// Each rule replaces only the secret, never its name, so a line still shows
// which parameter or header was there.  Names match in any case.  A rule
// that would hide what a diagnosis needs is not here: every IP address
// stays, since a failing proxy or LAN is read from it.

const REDACTED = "<redacted>";

// Parameters whose value is a secret or a signature of a signed link: in a
// query, a fragment, a tool's `key=value;` list or a percent-encoded link
// inside another one.  `expire` and `expires` belong to the signature: a
// signed link is useless with them altered.
const SECRET_PARAMS = [
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "auth_token",
  "key",
  "api_key",
  "apikey",
  "password",
  "passwd",
  "secret",
  "client_secret",
  "session",
  "sessionid",
  "auth",
  "cookie",
  "pot",
  "po_token",
  "visitor_data",
  "lsig",
  "sig",
  "signature",
  "expire",
  "expires",
  "policy",
  "key-pair-id",
  "hdnts",
  "hdnea",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  "x-goog-signature",
  "x-goog-credential",
];
// A name's separators are optional, so `po_token`, `poToken` and `potoken`
// are one name; case is ignored where each rule is used.
const names = SECRET_PARAMS.map((n) => n.replace(/[-_]/g, "[-_]?")).join("|");

// Names a signed link may carry as a path segment (`/sig/value/`): only the
// signature-like ones, since a path such as `/session/new` or `/key/rotate`
// is not a secret.
const PATH_NAMES = [
  "token",
  "sig",
  "lsig",
  "signature",
  "expire",
  "expires",
  "pot",
  "po_token",
  "visitor_data",
  "hdnts",
  "hdnea",
]
  .map((n) => n.replace(/[-_]/g, "[-_]?"))
  .join("|");

// `name=value`, after a separator or the start.  The value runs to the next
// separator, a quote, a space or the end; a `;` ends it too, since a tool's
// `po_token=a;visitor_data=b` list is one line.
const PARAM = new RegExp(`(^|[?&#;:,\\s'"(\\[{])((?:${names}))=([^&#;\\s'"<>)\\]}]*)`, "gi");
// The same, percent-encoded inside another link: `%26sig%3Dvalue`.
const ENCODED_PARAM = new RegExp(`(%26|%3F|%23)((?:${names}))%3D((?:(?!%26|%23)[^\\s'"&])*)`, "gi");
// A signed link whose secret is a path segment: `/sig/value/`, up to the next
// `/`, `?`, `#` or the end of the link.
const PATH_PARAM = new RegExp(`(/(?:${PATH_NAMES})/)[^/?#&\\s'"<>)\\]}]+`, "gi");
// A secret's name as a JSON key or a printed dict's key, `"token": "x"`,
// `'poToken': 'x'` or `"expires": 17`: the value is the string up to its own
// closing quote (an escaped quote doesn't close it) or the bare run.
const KEYED_VALUE = new RegExp(
  `(["'](?:${names})["']\\s*:\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|[^\\s,}\\]]+)`,
  "gi",
);
// `Authorization: Bearer abc`, `'Proxy-Authorization': 'Basic abc'`: the
// credential, whatever its scheme: the scheme's word, its token, and each
// `, name=value` parameter after it, as Digest's, up to the quote; the text
// after it stays, since it is the tool's own (a SAPISID hash's other
// schemes go by `SAPISID_HASH`).  The headers that carry a site's visitor
// or API key are read the same way.
const AUTHORIZATION =
  /((?:(?:proxy-)?authorization|x-goog-visitor-id|x-goog-api-key|x-api-key|x-youtube-identity-token)['"]?\s*[:=]\s*['"]?)(?:[A-Za-z][\w-]*[ \t]+(?=[^\s'"]))?(?:[\w-]+=(?:"[^"\r\n]*"|[^\s'",]*)|"[^"\r\n]*"|[^\s'",]+)(?:[ \t]*,[ \t]*[\w-]+=(?:"[^"\r\n]*"|[^\s'",]*))*/gi;
// A Google SAPISID hash, in any of its three schemes, with or without its
// `Authorization` header.
const SAPISID_HASH = /\b(SAPISID(?:1P|3P)?HASH[\s=:]+)[\w.~+/=-]+/gi;
// A Netscape cookie-file line, tab-separated (a tool's text may show spaces):
// domain, subdomains, path, secure, expiry, name, value.  It starts where the
// run of domain characters does, so a long run is read once.
const NETSCAPE_COOKIE =
  /((?<![\w.-])(?:#HttpOnly_)?\.?[\w.-]+[\t ]+(?:TRUE|FALSE)[\t ]+\/\S*[\t ]+(?:TRUE|FALSE)[\t ]+\d+[\t ]+\S+[\t ]+)\S+/g;
// A `Cookie:` or `Set-Cookie:` line: every cookie on it.
const COOKIE_LINE = /((?:set-)?cookie['"]?\s*:\s*['"]?)[^'"\r\n]+/gi;
// A bearer token written without its header.
const BEARER = /\b(bearer\s+)[\w.~+/=-]{8,}/gi;
// Starts only where the run of address characters does, so a long run with no
// `@` (a base64 blob) is read once, not once per character.
const EMAIL = /(?<![\w.%+-])[\w.%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}/gi;

/** `text` with the secrets of tool output and any email address left out. */
export const redactSecrets = (text: string): string =>
  text
    .replace(AUTHORIZATION, `$1${REDACTED}`)
    .replace(COOKIE_LINE, `$1${REDACTED}`)
    .replace(BEARER, `$1${REDACTED}`)
    .replace(SAPISID_HASH, `$1${REDACTED}`)
    .replace(NETSCAPE_COOKIE, `$1${REDACTED}`)
    .replace(PATH_PARAM, `$1${REDACTED}`)
    .replace(KEYED_VALUE, (m: string, key: string) => {
      const quote = m.slice(key.length)[0];
      const q = quote === '"' || quote === "'" ? quote : "";
      return `${key}${q}${REDACTED}${q}`;
    })
    .replace(PARAM, (_m, lead: string, name: string) => `${lead}${name}=${REDACTED}`)
    .replace(
      ENCODED_PARAM,
      (_m, lead: string, name: string) => `${lead}${name}%3D${encodeURIComponent(REDACTED)}`,
    )
    .replace(EMAIL, "<email>");

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What names this machine's user beside the home folder: their account
 * name as a folder (`/media/ann`, `D:\Users\ann`, `/run/media/ann/disk`) and
 * the machine's own name.  Each matches whole and in any case, and a name
 * too short or common to be one's own is left, since hiding `/usr/bin/…`
 * would hide what a diagnosis needs.
 */
// Names a service, a container image or a distribution gives its account or
// machine, which hiding would turn `/usr/bin/node` or "Arroxy 1.0" to noise.
const COMMON_NAMES = [
  "root",
  "admin",
  "user",
  "localhost",
  "node",
  "app",
  "arroxy",
  "ubuntu",
  "debian",
  "daemon",
  "nobody",
  "service",
];

export const machineNames = (who: { readonly user?: string; readonly host?: string }) => {
  const plain = (n: string | undefined) =>
    n !== undefined && n.length >= 3 && !COMMON_NAMES.includes(n.toLowerCase()) ? n : undefined;
  const user = plain(who.user);
  const host = plain(who.host?.split(".")[0]);
  const userAt =
    user === undefined
      ? undefined
      : new RegExp(`(?<=[\\\\/])${escapeRe(user)}(?=[\\\\/]|$|[^\\w.-])`, "gi");
  const hostAt =
    host === undefined ? undefined : new RegExp(`(?<![\\w.-])${escapeRe(host)}(?![\\w-])`, "gi");
  return (text: string): string => {
    const named = userAt === undefined ? text : text.replace(userAt, "<user>");
    return hostAt === undefined ? named : named.replace(hostAt, "<host>");
  };
};

const SAID_CHARS = 300;
/**
 * What a record keeps of a tool's own words for an error (an engine error's
 * `said`), which a site or a file may have put anything in: one line, its
 * secrets left out (`redactSecrets`), cut to the contract's 300 characters,
 * counted in code points, so no character's halves are parted.  Nothing
 * where it passed none on.
 */
export const saidOf = (said: string | undefined): string | undefined => {
  if (said === undefined) return undefined;
  const words = [...redactSecrets(said).replace(/\s+/g, " ").trim()];
  if (words.length === 0) return undefined;
  return words.length > SAID_CHARS ? `${words.slice(0, SAID_CHARS - 1).join("")}…` : words.join("");
};
