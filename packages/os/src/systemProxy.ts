// This computer's proxy, as its OS settings name it, for the `system`
// route (ARCHITECTURE.md, Engines, "Each downloader call gets its
// attempt").  Each read asks the OS afresh, so a VPN app that turns its
// proxy on or off is followed without a restart; the core caches a read
// for a few seconds.
//
// Windows: the user's Internet Settings in the registry, as WinINET and
// Python's `getproxies_registry` read them.  macOS: `scutil --proxy`, the
// System Configuration's current proxies, as Python's `_scproxy` reads
// them.  Linux: the environment's proxy variables, which the daemon keeps
// from the app's start (`daemonEnvironment`), so they change only with a
// restart.  A proxy set by a script (PAC) or by discovery (WPAD) is none
// Arroxy can follow: a typed proxy enabled beside a script is taken, as
// Python's readers and so old Arroxy's tools took it; a script alone is
// reported as such; discovery is not read at all.
//
// A SOCKS proxy is named `socks5://`: what VPN apps serve, and what every
// tool and the core's own client take, which `socks://` is not to all.
//
// The proxy for HTTPS is picked first, since nearly every request Arroxy
// makes is one, then the one for HTTP, then a SOCKS one; a route has one
// proxy for every request.

import { execFile } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";

/**
 * This computer's proxy: none, one Arroxy can go out on (its address as
 * yt-dlp takes it, and the hosts the OS says go around it), or a script.
 */
export type SystemProxy =
  | { readonly _tag: "none" }
  | { readonly _tag: "proxy"; readonly url: string; readonly bypass: ReadonlyArray<string> }
  | { readonly _tag: "script" };

const NONE: SystemProxy = { _tag: "none" };

// ---- Windows.

const regLine = (text: string, name: string, type: string): string | undefined =>
  new RegExp(`^\\s*${name}\\s+${type}\\s+(.*?)\\s*$`, "mi").exec(text)?.[1];

// An address with the scheme of the protocol it serves where it has none,
// as Python's `getproxies_registry` reads one: `socks` is a SOCKS proxy,
// every other an HTTP one.
const withScheme = (address: string, protocol: string) =>
  (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)
    ? address
    : `${protocol === "socks" ? "socks" : "http"}://${address}`
  ).replace(/^socks:\/\//i, "socks5://");

/**
 * The proxy the output of `reg query "HKCU\Software\Microsoft\Windows\
 * CurrentVersion\Internet Settings"` names.  The typed proxy counts with
 * `ProxyEnable` 1, and is taken even beside `AutoConfigURL`, a script,
 * which counts only alone.  `ProxyServer` is one
 * `host:port` for every protocol, or `protocol=host:port` entries
 * joined by `;`.  `ProxyOverride` lists the hosts that go around it,
 * joined by `;`, `<local>` for every name without a dot.
 */
export const windowsProxy = (text: string): SystemProxy => {
  const typed = typedWindowsProxy(text);
  if (typed !== undefined) return typed;
  return (regLine(text, "AutoConfigURL", "REG_SZ") ?? "") === "" ? NONE : { _tag: "script" };
};
const typedWindowsProxy = (text: string): SystemProxy | undefined => {
  const enabled = regLine(text, "ProxyEnable", "REG_DWORD");
  if (enabled === undefined || Number.parseInt(enabled.replace(/^0x/i, ""), 16) !== 1)
    return undefined;
  const server = (regLine(text, "ProxyServer", "REG_SZ") ?? "").trim();
  if (server === "") return undefined;
  let url: string | undefined;
  if (!server.includes("=")) url = withScheme(server, "http");
  else {
    const by = new Map<string, string>();
    for (const part of server.split(";")) {
      const eq = part.indexOf("=");
      const protocol = part.slice(0, eq).trim().toLowerCase();
      const address = part.slice(eq + 1).trim();
      if (eq > 0 && address !== "" && !by.has(protocol)) by.set(protocol, address);
    }
    const protocol = ["https", "http", "socks"].find((p) => by.has(p));
    if (protocol !== undefined) url = withScheme(by.get(protocol)!, protocol);
  }
  if (url === undefined) return undefined;
  const bypass = (regLine(text, "ProxyOverride", "REG_SZ") ?? "")
    .split(";")
    .map((h) => h.trim())
    .filter((h) => h !== "");
  return { _tag: "proxy", url, bypass };
};

// ---- macOS.

/**
 * The proxy the output of `scutil --proxy` names: the HTTPS one, else the
 * HTTP one, else the SOCKS one, each counting only while its `…Enable` is
 * 1, taken even beside `ProxyAutoConfigEnable` 1, a script, which counts
 * only alone.  `ExceptionsList` lists the hosts that go around it, and
 * `ExcludeSimpleHostnames` 1 every name without a dot (`<local>`).
 */
export const macProxy = (text: string): SystemProxy => {
  const value = (key: string) =>
    new RegExp(`^\\s{2}${key}\\s*:\\s*(.*?)\\s*$`, "m").exec(text)?.[1];
  const of = (kind: string, scheme: string) => {
    if (value(`${kind}Enable`) !== "1") return undefined;
    const host = value(`${kind}Proxy`);
    if (host === undefined || host === "") return undefined;
    const port = value(`${kind}Port`);
    const h = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    return `${scheme}://${h}${port === undefined || port === "" ? "" : `:${port}`}`;
  };
  const url = of("HTTPS", "http") ?? of("HTTP", "http") ?? of("SOCKS", "socks5");
  if (url === undefined) return value("ProxyAutoConfigEnable") === "1" ? { _tag: "script" } : NONE;
  const list = /^\s{2}ExceptionsList\s*:\s*<array>\s*\{([^}]*)\}/m.exec(text)?.[1] ?? "";
  const bypass = [...list.matchAll(/^\s*\d+\s*:\s*(.*?)\s*$/gm)].map((m) => m[1]!);
  if (value("ExcludeSimpleHostnames") === "1") bypass.push("<local>");
  return { _tag: "proxy", url, bypass };
};

// ---- Linux.

/**
 * The proxy an environment names: `https_proxy`, else `http_proxy`, else
 * `all_proxy`, each in lower case first, then upper.  Unlike curl, which
 * reads `http_proxy` for HTTP requests alone, it serves HTTPS ones too
 * when no other is set, as the one proxy of a route serves every request
 * and a VPN app that sets one variable means its proxy for all.  `no_proxy`
 * (or `NO_PROXY`) lists the hosts that go around it, joined by `,`, each
 * name with its subdomains, as curl reads it.  An address without a
 * scheme is an HTTP proxy's.
 */
export const envProxy = (env: { readonly [k: string]: string | undefined }): SystemProxy => {
  const of = (name: string) => {
    const v = (env[name] ?? env[name.toUpperCase()] ?? "").trim();
    return v === "" ? undefined : v;
  };
  const address = of("https_proxy") ?? of("http_proxy") ?? of("all_proxy");
  if (address === undefined) return NONE;
  const bypass = (of("no_proxy") ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter((h) => h !== "")
    .map((h) => (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h) && !ipv4(h) ? `.${h}` : h));
  return { _tag: "proxy", url: withScheme(address, "http"), bypass };
};

/** The variables `envProxy` reads, which the daemon keeps from the app's start. */
export const proxyVariables = [
  "https_proxy",
  "HTTPS_PROXY",
  "http_proxy",
  "HTTP_PROXY",
  "all_proxy",
  "ALL_PROXY",
  "no_proxy",
  "NO_PROXY",
] as const;

// ---- Which hosts go around it.

const ipv4 = (host: string) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m === null) return undefined;
  const parts = m.slice(1).map(Number);
  return parts.some((p) => p > 255) ? undefined : parts;
};

/**
 * Whether a request to `host` goes around the proxy: a loopback address or
 * `localhost` always does, as in Chromium; otherwise when an entry of
 * `bypass` names it.  An entry is `<local>`, every name without a dot; `*`,
 * every host; a pattern with `*`, matched whole (`*.local`, `10.*`); an
 * IPv4 range, `169.254/16` or `10.0.0.0/8`; a name with a leading dot,
 * which covers the name and its subdomains (`.example.com`, as `envProxy`
 * writes NO_PROXY's names); or a name or address, matched whole, as
 * Windows and macOS match one.  A port in an entry is ignored.
 */
export const bypasses = (host: string, bypass: ReadonlyArray<string>): boolean => {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  const v4 = ipv4(h);
  if (h === "localhost" || h.endsWith(".localhost") || h === "::1" || v4?.[0] === 127) return true;
  return bypass.some((raw) => {
    const entry = raw
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .replace(/^\[([^\]]*)\](:\d+)?$/, "$1")
      .replace(/^([^:]*):\d+$/, "$1");
    if (entry === "") return false;
    if (entry === "<local>") return !h.includes(".") && !h.includes(":");
    if (entry === "*") return true;
    const range = /^(\d{1,3}(?:\.\d{1,3}){0,3})\/(\d{1,2})$/.exec(entry);
    if (range !== null) {
      if (v4 === undefined) return false;
      const base = range[1]!.split(".").map(Number);
      while (base.length < 4) base.push(0);
      const bits = Number(range[2]);
      const n = (p: ReadonlyArray<number>) =>
        ((p[0]! << 24) | (p[1]! << 16) | (p[2]! << 8) | p[3]!) >>> 0;
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return bits <= 32 && (n(v4) & mask) === (n(base) & mask);
    }
    if (entry.includes("*")) {
      const pattern = entry.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      return new RegExp(`^${pattern}$`).test(h);
    }
    if (!entry.startsWith(".")) return h === entry;
    return h === entry.slice(1) || h.endsWith(entry);
  });
};

// ---- Asking the OS.

/** What a program prints; it fails when the program does, or takes longer than 5 seconds. */
export type Ask = (file: string, args: ReadonlyArray<string>) => Promise<string>;

const systemRoot = () => process.env["SystemRoot"] ?? "C:\\Windows";

/** Asks this computer's OS, as `readSystemProxy` does. */
export const ask: Ask = (file, args) =>
  new Promise((resolve, reject) =>
    execFile(
      file,
      [...args],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5_000,
        env: process.platform === "win32" ? { SystemRoot: systemRoot() } : {},
      },
      (e, out) => (e === null ? resolve(out) : reject(e)),
    ),
  );

export interface SystemProxyDeps {
  readonly platform: NodeJS.Platform;
  readonly env: { readonly [k: string]: string | undefined };
  readonly ask: Ask;
}

const thisComputer = (): SystemProxyDeps => ({ platform: process.platform, env: process.env, ask });

/**
 * This computer's proxy now, read afresh; what the OS doesn't name is none.
 * It fails when the OS's command does, which says nothing of the proxy.
 */
export const readSystemProxy = async (
  deps: SystemProxyDeps = thisComputer(),
): Promise<SystemProxy> => {
  if (deps.platform === "win32")
    return windowsProxy(
      await deps.ask(`${systemRoot()}\\System32\\reg.exe`, [
        "query",
        "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
      ]),
    );
  if (deps.platform === "darwin") return macProxy(await deps.ask("/usr/sbin/scutil", ["--proxy"]));
  return envProxy(deps.env);
};

/**
 * Whether this process runs as the person's own, in their account's home:
 * a dev or test daemon, under a home of its own, follows no proxy of the
 * computer's, as it reads none of the person's settings
 * (`daemonEnvironment`).
 */
export const inAccountHome = (): boolean => {
  let account: string;
  try {
    account = os.userInfo().homedir;
  } catch {
    return false;
  }
  return process.platform === "win32"
    ? path.win32.resolve(os.homedir()).toLowerCase() === path.win32.resolve(account).toLowerCase()
    : path.posix.resolve(os.homedir()) === path.posix.resolve(account);
};
