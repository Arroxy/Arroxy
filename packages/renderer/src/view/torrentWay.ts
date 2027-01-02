// The way torrents take out of the computer, as Settings shows it.  The core
// decides it (its `wayOf`) and holds them while there is none; this says so
// where the person picks it.

/** The contract's `TorrentConnection`, `TorrentProxy`, and a route with the proxy it names. */
export type Connection =
  | { readonly _tag: "any_connection" }
  | { readonly _tag: "one_connection"; readonly name: string };
export type ProxyRule = "arroxys" | "none";
export type Route = { readonly _tag: string; readonly url?: string };

/**
 * Why torrents can't go out as things are set.  `kind`: Arroxy's proxy isn't
 * SOCKS5, and something would go around it.  `both`: a proxy is reached over any
 * connection, so one connection alone can't hold for it.  `computer`: what this
 * computer is set to, which `route` may follow; what isn't known yet says nothing.
 */
export const noWayOf = (
  connection: Connection | undefined,
  proxy: ProxyRule | undefined,
  route: Route | undefined,
  computer: Route | undefined,
): "kind" | "both" | undefined => {
  const out = route?._tag === "system" ? computer : route;
  if (proxy === "none" || out?._tag !== "proxy") return undefined;
  if (!/^socks5h?:\/\//i.test(out.url ?? "")) return "kind";
  return connection?._tag === "one_connection" ? "both" : undefined;
};

/** Whether a connection's name is one systems give a VPN's alone, such as `utun4` or `wg0`: never `ppp0`, which is some people's line to their provider. */
export const isVpn = (name: string): boolean =>
  /^(?:utun|tun|tap|wg|ipsec|proton|nordlynx|tailscale)\d*$/i.test(name);
