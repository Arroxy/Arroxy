// The proxy apps running on this computer, such as Clash or v2rayN: which of
// the ports they use by default answers as a proxy.  Asked for only while
// something waits for want of an answer (ARCHITECTURE.md, Failures, "A download
// that got no answer").
//
// Rules callers rely on:
// - Nothing leaves this computer: each port on 127.0.0.1 gets SOCKS5's
//   greeting, which names no site, and is then let go.
// - A port counts only by a SOCKS5 server's own answer that it wants no
//   password, so another program there is never taken for a proxy.  Every app
//   below serves SOCKS5 on its port, alone or beside HTTP.
// - Nothing says which app it is: a port doesn't prove it.

import * as net from "node:net";
import { Effect, Latch } from "effect";
import { bypasses } from "@arroxy/os/systemProxy";
import type { ComputerProxy } from "./computerProxy.ts";
import { readProxyAddress } from "./proxyAddress.ts";
import type { Route, RouteSetting } from "./settings.ts";

// By the app whose default it is, in its own source.  Tor's are left out: many
// sites refuse it, and who runs it chooses what goes through it.
const PORTS = [
  7890, // Clash Party, FlClash
  7897, // Clash Verge Rev
  10808, // v2rayN
  12334, // Hiddify
  2080, // Throne
  1080, // Shadowsocks for Windows
];

// How long a port may take: a program on this computer answers at once.
const WITHIN = 1000;
// SOCKS5's greeting (RFC 1928): version 5, one way to sign in, none; and the
// answer that takes it.
const GREETING = Uint8Array.of(5, 1, 0);
const TAKEN = Buffer.of(5, 0);

const answersAsProxy = (port: number) =>
  Effect.callback<boolean>((resume) => {
    let said = Buffer.alloc(0);
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (ok: boolean) => {
      clearTimeout(late);
      socket.destroy();
      resume(Effect.succeed(ok));
    };
    // From the start, whatever it sends meanwhile.
    const late = setTimeout(() => done(false), WITHIN);
    socket.once("connect", () => socket.write(GREETING));
    socket.on("data", (bytes) => {
      said = Buffer.concat([said, bytes]);
      if (said.length >= TAKEN.length) done(said.equals(TAKEN));
    });
    socket.once("error", () => done(false));
    socket.once("close", () => done(false));
    return Effect.sync(() => {
      clearTimeout(late);
      socket.destroy();
    });
  });

/** The addresses of the proxies found, as the `route` setting takes one; all ports are asked at once, within a second. */
export const proxyApps = (
  ports: ReadonlyArray<number> = PORTS,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.map(Effect.forEach(ports, answersAsProxy, { concurrency: "unbounded" }), (found) =>
    ports.filter((_, i) => found[i]).map((port) => `socks5://127.0.0.1:${port}`),
  );

/** What the offers go by: the route setting, what `use_proxy` changed it from (null where it was unset), and this computer's proxy. */
export interface RouteFacts {
  readonly route: RouteSetting;
  readonly before?: RouteSetting | null;
  readonly computer: ComputerProxy;
}
/** What a download that gets no answer may be offered of the route. */
export interface RouteOffers {
  /** The proxies the route isn't on, the likeliest first: `value` is the setting that goes through one. */
  readonly proxies: ReadonlyArray<{
    readonly address: string;
    readonly by: "app" | "computer";
    readonly value: RouteSetting;
  }>;
  /** The hosts this computer's own proxy is set not to carry. */
  readonly bypass: ReadonlyArray<string>;
  /** The route before `use_proxy` changed it, for when that proxy takes no connection. */
  readonly back?: {
    readonly address: string;
    readonly to: RouteSetting["_tag"];
    /** The earlier proxy's, where it was one. */
    readonly earlier?: string;
  };
}

// A proxy's host and port as a person reads them, never the account in it.
export const addressOf = (route: Route): string | undefined => {
  const read = route._tag === "proxy" ? readProxyAddress(route.url) : undefined;
  return read?._tag === "usable"
    ? `${read.host.includes(":") ? `[${read.host}]` : read.host}:${read.port}`
    : undefined;
};

export const noOffers: RouteOffers = { proxies: [], bypass: [] };

// Which program an address leads to: this computer goes by several names.
const programOf = (address: string | undefined) =>
  address?.replace(/^(?:localhost|\[::1\]|127(?:\.\d+){3}):/, "127.0.0.1:");

/** The offers `facts` and the proxies found give; `noHelp`, addresses a site gave no answer through, come last. */
export const routeOffers = (
  facts: RouteFacts,
  found: ReadonlyArray<string>,
  noHelp: ReadonlySet<string> = new Set(),
): RouteOffers => {
  const { route, before, computer } = facts;
  const computers = computer._tag === "proxy" ? addressOf(computer) : undefined;
  const earlier = before?._tag === "proxy" ? addressOf(before) : undefined;
  const on = route._tag === "system" ? computers : addressOf(route);
  // Where the route before leads now; none where that is no proxy.
  const earlierTo = before === null || before?._tag === "system" ? computers : earlier;
  const all = [
    // Followed already where the route is this computer's own.
    ...(route._tag === "system" || computers === undefined
      ? []
      : [{ address: computers, by: "computer" as const, value: { _tag: "system" as const } }]),
    ...found.flatMap((url) => {
      const value = { _tag: "proxy" as const, url };
      const address = addressOf(value);
      return address === undefined || programOf(address) === programOf(computers)
        ? []
        : [{ address, by: "app" as const, value }];
    }),
  ].filter((o) => programOf(o.address) !== programOf(on));
  return {
    proxies: [
      ...all.filter((o) => !noHelp.has(o.address)),
      ...all.filter((o) => noHelp.has(o.address)),
    ],
    bypass: computer._tag === "proxy" ? computer.bypass : [],
    ...(before === undefined ||
    on === undefined ||
    // One no request can go out on is no way back.
    (before?._tag === "proxy" && earlier === undefined) ||
    // Nor is one that leads to the same proxy.
    programOf(earlierTo) === programOf(on)
      ? {}
      : {
          back: {
            address: on,
            to: before?._tag ?? "system",
            ...(earlier === undefined ? {} : { earlier }),
          },
        }),
  };
};

/**
 * The action that takes the first proxy offered that would carry the site
 * `link` leads to, once that site answers through it; none where no proxy
 * would, or for a link that names no site.
 */
export const useProxyAction = (
  offers: RouteOffers | undefined,
  link: string | undefined,
  message: string,
) => {
  if (offers === undefined || link === undefined || !URL.canParse(link)) return [];
  const { hostname } = new URL(link);
  const use = offers.proxies.find((o) => o.by === "app" || !bypasses(hostname, offers.bypass));
  if (use === undefined) return [];
  return [
    {
      code: "use_proxy",
      params: { address: use.address, by: use.by },
      message,
      call: {
        _tag: "edit",
        batch: [
          {
            ref: { _tag: "setting", key: "route" },
            patch: { value: use.value, ifAnswers: link },
          },
        ],
      },
    },
  ];
};

// How often the ports are asked while a wait goes on.
const EVERY = "1 minute";

/**
 * The offers as they stand, kept in memory.  `wanted`: something waits for
 * want of an answer; from then on `watch` asks the ports, at most once a
 * minute, for as long as `waits` says so, and `changed` runs each time what is
 * offered is another.
 */
export const makeRouteOffers = (deps: {
  readonly facts: Effect.Effect<RouteFacts, unknown>;
  readonly look: Effect.Effect<ReadonlyArray<string>>;
  readonly waits: Effect.Effect<boolean>;
  readonly changed: Effect.Effect<void>;
}) => {
  const on = Latch.makeUnsafe(false);
  let offers = noOffers;
  let found: ReadonlyArray<string> = [];
  const noHelp = new Set<string>();
  const tell = Effect.gen(function* () {
    const next = routeOffers(yield* deps.facts, found, noHelp);
    if (JSON.stringify(next) === JSON.stringify(offers)) return;
    offers = next;
    yield* deps.changed;
  }).pipe(Effect.ignoreCause);
  return {
    offers: () => offers,
    wanted: Effect.asVoid(on.open),
    watch: Effect.forever(
      Effect.gen(function* () {
        yield* on.await;
        found = yield* deps.look;
        yield* tell;
        yield* Effect.sleep(EVERY);
        if (!(yield* deps.waits)) yield* on.close;
      }),
    ),
    // The site asked through `route` gave no answer.
    noHelp: (route: Route) =>
      Effect.suspend(() => {
        const address = addressOf(route);
        if (address !== undefined) noHelp.add(address);
        return tell;
      }),
    // Another route: what was offered may be what is now on, and what helped
    // no site before may now.
    routeChanged: Effect.suspend(() => {
      noHelp.clear();
      return tell;
    }),
  };
};
