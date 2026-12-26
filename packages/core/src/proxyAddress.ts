// What a proxy route's address means, read the one way the core, its
// tools and the shell's Explore all go out on it.  The route setting keeps
// the address as the person typed it, or, from old Arroxy's settings, in
// the form its tools take (`tools`); this reads it at each use.  It has no imports, so the shell's
// Explore rules read it too.

import type { RouteAddressRefusal } from "@arroxy/contract/values";

/** A proxy address as Arroxy reads it (`readProxyAddress`). */
export type ProxyAddress =
  | {
      readonly _tag: "usable";
      readonly kind: "http_proxy" | "socks_proxy";
      // The scheme it goes out with: `http`, `https`, or `socks5` for every
      // SOCKS5 form, which always has the proxy resolve names.
      readonly scheme: "http" | "https" | "socks5";
      // For yt-dlp and gallery-dl: the address with its scheme, `http://`
      // where none was typed, and `socks5h://` for every SOCKS5 form:
      // yt-dlp reads `socks://` as SOCKS4 and gallery-dl refuses it, and
      // gallery-dl looks a `socks5://` proxy's names up on the person's
      // own network.
      readonly tools: string;
      // For the core's own HTTP client (undici), which takes SOCKS5 only as
      // `socks5://` and sends it the names to resolve, as `socks5h` asks.
      readonly agent: string;
      // The proxy's host, an IPv6 one without brackets, and its port:
      // where none is given, 443 for `https`, 80 for `http`, 1080 for SOCKS.
      readonly host: string;
      readonly port: number;
      // The account the proxy asks for, decoded, where the address has one.
      readonly account?: { readonly username: string; readonly password: string };
    }
  | {
      readonly _tag: "unusable";
      readonly kind: "http_proxy" | "socks_proxy";
      readonly why: RouteAddressRefusal;
    };

const schemes: Record<
  string,
  { readonly scheme: "http" | "https" | "socks5"; readonly tools?: string }
> = {
  http: { scheme: "http" },
  https: { scheme: "https" },
  socks5: { scheme: "socks5", tools: "socks5h" },
  socks5h: { scheme: "socks5" },
  socks: { scheme: "socks5", tools: "socks5h" },
};

// The longest name DNS holds: a longer one leads nowhere.
const LONGEST_HOST = 253;

// An account as a URL holds it: what a person typed plain and a URL ends its
// host at (`p#ss`, `CORP\me`) as its code, and codes typed already kept.  A `+`
// too, which yt-dlp reads as a space in a SOCKS proxy's account.
const encoded = (account: string) =>
  account.replace(/[\s\\/?#@+]|%(?![\da-f]{2})/gi, (c) => encodeURIComponent(c));

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
};

/**
 * Reads a proxy address: `host:port`, `localhost:port` and
 * `user:password@host:port` with no scheme are HTTP proxies, and `http`,
 * `https`, `socks5`, `socks5h` and `socks` are taken, in any case, with
 * spaces around it ignored.  An account may be typed plain, a password with
 * `#`, `/` or `@` included, or with codes such as `%40`.  Unusable: SOCKS4,
 * another scheme, or text that isn't a proxy's address, as a URL parser reads
 * it (no host, a host no URL holds or longer than any name, port 0, a path, a
 * query): what undici would refuse to go out on.
 */
export const readProxyAddress = (typed: string): ProxyAddress => {
  const text = typed.trim();
  const given = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1];
  const named = given?.toLowerCase() ?? "http";
  const typedRest = given === undefined ? text : text.slice(given.length + 3);
  // An account ends at the last `@`; its password may hold anything.
  const [, account, server] = /^([^:/?#]*:.*)@([^@]*)$/.exec(typedRest) ?? [];
  const rest = account === undefined ? typedRest : `${encoded(account)}@${server}`;
  const kind = named.startsWith("socks") ? ("socks_proxy" as const) : ("http_proxy" as const);
  const s = schemes[named];
  // The host, account and what follows, as an HTTP URL's are read, which
  // checks the host; then as the agent reads its own form, for the port,
  // which an HTTP URL drops when it is 80.
  const asHttp = /[\s\\]/.test(rest) ? null : URL.parse(`http://${rest}`);
  const agent = `${s?.scheme ?? named}://${rest}`;
  const asAgent = URL.parse(agent);
  const username = asHttp === null ? undefined : decoded(asHttp.username);
  const password = asHttp === null ? undefined : decoded(asHttp.password);
  if (
    asHttp === null ||
    asAgent === null ||
    asHttp.hostname === "" ||
    asHttp.hostname.replace(/\.$/, "").length > LONGEST_HOST ||
    asAgent.port === "0" ||
    asHttp.pathname !== "/" ||
    asHttp.search !== "" ||
    asHttp.hash !== "" ||
    /[/?#]/.test(rest.replace(/\/$/, "").replace(/^[^@]*@/, "")) ||
    username === undefined ||
    password === undefined
  )
    return { _tag: "unusable", kind, why: "unreadable" };
  if (named === "socks4" || named === "socks4a") return { _tag: "unusable", kind, why: "socks4" };
  if (s === undefined) return { _tag: "unusable", kind, why: "kind" };
  return {
    _tag: "usable",
    kind,
    scheme: s.scheme,
    tools: `${s.tools ?? named}://${rest}`,
    agent,
    host: asHttp.hostname.replace(/^\[|\]$/g, ""),
    port:
      asAgent.port !== ""
        ? Number(asAgent.port)
        : s.scheme === "https"
          ? 443
          : s.scheme === "http"
            ? 80
            : 1080,
    ...(username === "" ? {} : { account: { username, password } }),
  };
};

const ACCOUNT = /^(\s*[a-z][a-z0-9+.-]*:\/\/)?.*@/is;
/** An address as written, less any account in it, whose password may itself hold an `@`. */
export const withoutAccount = (address: string): string => address.replace(ACCOUNT, "$1");
/**
 * An address as a question or a command names it to a person: its scheme as
 * its tools take it, its host and its port, all as Arroxy reads them and not
 * as typed, so a name in look-alike letters shows as what it is.  An account
 * in it is left out, or, with `account`, named by that text.  One Arroxy
 * can't use is shown as written, less its account.
 */
export const addressShown = (address: string, account = ""): string => {
  const read = readProxyAddress(address);
  if (read._tag === "unusable") return withoutAccount(address);
  const host = read.host.includes(":") ? `[${read.host}]` : read.host;
  // A password alone is no `read.account`, but has its place in a command.
  const who = account !== "" && address.includes("@") ? `${account}@` : "";
  const scheme = read.tools.slice(0, read.tools.indexOf("://"));
  return `${scheme}://${who}${host}:${read.port}`;
};
