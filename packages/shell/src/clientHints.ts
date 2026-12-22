// The client hints beyond the three every request carries, as stock Chromium
// sends them to a site that asked: which requests carry which, and what a
// `Critical-CH` response needs repeated.  Electron sends none of them
// (shell/browser has no client-hints delegate), so Explore's session adds them
// from the headers it sees (chromiumLook.ts).  Plain Node: no Electron import.
//
// What a site asked is kept per origin, from the response to a navigation of
// the page itself (`Accept-CH`; a frame's response asks nothing), and replaced
// by the next such response, empty or not.  A navigation of the page carries
// everything its origin asked: the response's own policy isn't known yet.  Any
// other request carries a hint when it is a navigation of a frame or already
// carries `Sec-CH-UA` (which workers' requests don't), and the page's own
// `Permissions-Policy` allows its destination the hint (`ch-ua-arch=*`,
// `ch-ua-model=("https://frames.example")`; the page's own origin by
// default).  A frame's navigation whose `<iframe allow>` names the hint is
// judged by the attribute (`container`) or by the page's policy naming the
// destination, never by the page's default of its own origin, which the
// attribute replaces.  A frame's own requests carry what its policy enables
// for their destination (`frame`), which only the frame itself knows, since it
// follows from the page's policy, the attribute and the frames between.  A
// frame can't say while it waits for the request itself, as with a
// synchronous one, so that request goes without.  An iframe in a shadow root
// has no attribute to read, and is judged by the page's policy.
//
// What each origin asked is kept by the caller across restarts (`keeping`), as
// Chromium keeps it until the site's data is cleared.
//
// The last 1000 origins to ask are kept, where Chromium keeps all.
//
// Hints a site can ask that Explore doesn't send: `Save-Data`, which Chromium
// sends only with its data saver on, and `Sec-CH-Width` and `Width`, which
// Chromium takes from the size of the image element the request is for, which
// no request shows.  Where Explore differs: the network's numbers come from
// what a page of Explore reads of the estimator, which Blink has already rounded and varied
// once, read again when it is a few seconds old, so a site's numbers move a
// little more than Chromium's; before the first reading a request carries
// Chromium's own numbers for no estimate (0, 10 and 4g).

/** The hints Chromium adds to every request to a secure origin. */
export const lowEntropy = ["sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"] as const;

/** The user-agent hints a site must ask for, with `getHighEntropyValues`' name for each. */
export const uaHints = {
  "sec-ch-ua-arch": "architecture",
  "sec-ch-ua-bitness": "bitness",
  "sec-ch-ua-full-version": "uaFullVersion",
  "sec-ch-ua-full-version-list": "fullVersionList",
  "sec-ch-ua-model": "model",
  "sec-ch-ua-platform-version": "platformVersion",
  "sec-ch-ua-wow64": "wow64",
  "sec-ch-ua-form-factors": "formFactors",
} as const;

/**
 * The hints about the window and the computer a site must ask for: the
 * `Sec-CH-` ones, and the legacy names without the prefix, which carry the
 * same values.
 */
export const environmentHints = [
  "sec-ch-prefers-color-scheme",
  "sec-ch-prefers-reduced-motion",
  "sec-ch-prefers-reduced-transparency",
  "sec-ch-device-memory",
  "sec-ch-viewport-width",
  "sec-ch-viewport-height",
  "sec-ch-dpr",
  "device-memory",
  "viewport-width",
  "dpr",
] as const;

/** The hints about the network a site must ask for. */
export const networkHints = ["ect", "rtt", "downlink"] as const;

export type Hint =
  | keyof typeof uaHints
  | (typeof environmentHints)[number]
  | (typeof networkHints)[number];
const known = new Set<string>([...Object.keys(uaHints), ...environmentHints, ...networkHints]);

/** What `navigator.userAgentData.getHighEntropyValues` says, as the headers need it. */
export interface UaValues {
  readonly architecture: string;
  readonly bitness: string;
  readonly uaFullVersion: string;
  readonly fullVersionList: ReadonlyArray<{ readonly brand: string; readonly version: string }>;
  readonly model: string;
  readonly platformVersion: string;
  readonly wow64: boolean;
  readonly formFactors: ReadonlyArray<string>;
}

/** What the network estimator says: `navigator.connection`'s. */
export interface Connection {
  readonly effectiveType: string;
  readonly rtt: number;
  readonly downlink: number;
}

// Chromium varies the network's numbers by a factor of 0.90 to 1.10, in 21
// steps, that follows from the site's host and from a number only the device
// knows, so a site can't remove the noise, nor compare notes with another
// (content/browser/client_hints/client_hints.cc, GetRandomMultiplier).
const multiplier = (host: string, salt: number) => {
  let hash = 2166136261;
  for (const c of host) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return 0.9 + (((hash >>> 0) + salt) % 21) * 0.01;
};

/**
 * The network's numbers as a request to `host` carries them, from the
 * estimator's: the round trip time in milliseconds, at most 3 s, in steps of
 * 50 ms, and the downlink in megabits per second, at most 10, in steps of
 * 0.05, both after the multiplier of the host and of the device's `salt`
 * (1 to 21).  The effective type is the estimator's.  `raw` is what a page
 * can read of the estimator, which Blink has rounded and varied already.
 */
export const networkFor = (host: string, raw: Connection, salt: number): Connection => {
  const by = multiplier(host, salt);
  // A reading at a cap is the cap for every site: past it, Chromium's
  // numbers are at the cap whatever the factor.
  return {
    effectiveType: raw.effectiveType,
    rtt: raw.rtt >= 3000 ? 3000 : Math.round(Math.min(raw.rtt * by, 3000) / 50) * 50,
    downlink:
      raw.downlink >= 10
        ? 10
        : (Math.round(Math.min(raw.downlink * 1000 * by, 10_000) / 50) * 50) / 1000,
  };
};

/** What the window and the computer say. */
export interface EnvironmentValues {
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly reducedTransparency: boolean;
  readonly deviceMemory: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly pixelRatio: number;
  readonly connection: Connection;
}

// Structured-field strings: quoted, with `\` and `"` escaped.
const quoted = (s: string) => `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** What a request's header says for `hint`, as Chromium writes it. */
export const hintValue = (hint: Hint, ua: UaValues, env: EnvironmentValues): string => {
  switch (hint) {
    case "sec-ch-ua-arch":
      return quoted(ua.architecture);
    case "sec-ch-ua-bitness":
      return quoted(ua.bitness);
    case "sec-ch-ua-full-version":
      return quoted(ua.uaFullVersion);
    case "sec-ch-ua-full-version-list":
      return ua.fullVersionList.map((b) => `${quoted(b.brand)};v=${quoted(b.version)}`).join(", ");
    case "sec-ch-ua-model":
      return quoted(ua.model);
    case "sec-ch-ua-platform-version":
      return quoted(ua.platformVersion);
    case "sec-ch-ua-wow64":
      return ua.wow64 ? "?1" : "?0";
    case "sec-ch-ua-form-factors":
      return ua.formFactors.map(quoted).join(", ");
    case "sec-ch-prefers-color-scheme":
      return env.dark ? "dark" : "light";
    case "sec-ch-prefers-reduced-motion":
      return env.reducedMotion ? "reduce" : "no-preference";
    case "sec-ch-prefers-reduced-transparency":
      return env.reducedTransparency ? "reduce" : "no-preference";
    case "sec-ch-device-memory":
    case "device-memory":
      return String(env.deviceMemory);
    case "sec-ch-viewport-width":
    case "viewport-width":
      return String(env.viewportWidth);
    case "sec-ch-viewport-height":
      return String(env.viewportHeight);
    case "sec-ch-dpr":
    case "dpr":
      return String(env.pixelRatio);
    case "ect":
      return env.connection.effectiveType;
    case "rtt":
      return String(env.connection.rtt);
    case "downlink":
      return String(env.connection.downlink);
  }
};

const names = (header: string | undefined): ReadonlyArray<string> =>
  (header ?? "")
    .split(",")
    .map((s) =>
      s
        .trim()
        .replace(/^"(.*)"$/, "$1")
        .toLowerCase(),
    )
    .filter((s) => s !== "");

/** The hints Explore sends that an `Accept-CH` or `Critical-CH` value names. */
export const parseHints = (header: string | undefined): ReadonlySet<Hint> =>
  new Set(names(header).filter((n): n is Hint => known.has(n)));

/** Who a `Permissions-Policy` directive names: everyone, its own page, some origins. */
interface Allowlist {
  readonly all: boolean;
  readonly self: boolean;
  readonly origins: ReadonlyArray<string>;
}
/** A page's `Permissions-Policy` directives for the `ch-` features. */
export type Policy = ReadonlyMap<string, Allowlist>;

// A structured dictionary's members, cut at the commas outside parentheses
// and quotes.
const members = (header: string): ReadonlyArray<string> => {
  const out: Array<string> = [];
  let depth = 0;
  let quote = false;
  let from = 0;
  for (let i = 0; i < header.length; i++) {
    const c = header[i];
    if (c === '"') quote = !quote;
    else if (!quote && c === "(") depth++;
    else if (!quote && c === ")") depth--;
    else if (!quote && depth === 0 && c === ",") {
      out.push(header.slice(from, i));
      from = i + 1;
    }
  }
  out.push(header.slice(from));
  return out.map((m) => m.trim()).filter((m) => m !== "");
};

/** The `ch-` directives of a `Permissions-Policy` value. */
export const parsePolicy = (header: string | undefined): Policy => {
  const policy = new Map<string, Allowlist>();
  for (const m of members(header ?? "")) {
    const eq = m.indexOf("=");
    if (eq < 0) continue;
    const feature = m.slice(0, eq).trim().toLowerCase();
    if (!feature.startsWith("ch-")) continue;
    const value = m.slice(eq + 1).trim();
    const items = value.startsWith("(")
      ? (value.slice(1, value.lastIndexOf(")")).match(/"[^"]*"|[^\s"]+/g) ?? [])
      : [value];
    policy.set(feature, {
      all: items.includes("*"),
      self: items.includes("self"),
      origins: items.filter((i) => i.startsWith('"')).map((i) => i.slice(1, -1)),
    });
  }
  return policy;
};

// Whether `policy` (a page of origin `page`) lets `origin` have `feature`:
// the page's own origin by default.
const allows = (policy: Policy | undefined, feature: string, origin: string, page: string) => {
  const list = policy?.get(feature);
  if (list === undefined) return origin === page;
  return list.all || (list.self && origin === page) || list.origins.includes(origin);
};

const featureOf = (hint: Hint) => `ch-${hint.replace(/^sec-ch-/, "")}`;

/** The policy features of every hint a site may ask for, as `asked` names them. */
export const hintFeatures: ReadonlyArray<string> = [
  ...new Set([...known].map((h) => featureOf(h as Hint))),
];

/**
 * What a frame's element says of the frame: its `allow` attribute (`null`
 * with none), its resolved `src`, and the origin of the document the element
 * is in.
 */
export interface Container {
  readonly allow: string | null;
  readonly src: string;
  readonly embedder: string;
}

// The allowlist an `allow` attribute gives `feature`: `undefined` when it
// doesn't name it; no origins listed means the frame's `src`.
const allowOf = (c: Container, feature: string): ReadonlyArray<string> | undefined => {
  for (const directive of (c.allow ?? "").split(";")) {
    const [name, ...list] = directive.trim().split(/\s+/);
    if (name === feature) return list.length === 0 ? ["'src'"] : list;
  }
  return undefined;
};

const allowed = (list: ReadonlyArray<string>, to: string, c: Container): boolean =>
  list.some((item) => {
    if (item === "*") return true;
    if (item === "'self'") return to === originOf(c.embedder);
    if (item === "'src'") return to === originOf(c.src);
    return item !== "'none'" && to === originOf(item);
  });

const originOf = (url: string | undefined): string | undefined => {
  try {
    const u = new URL(url ?? "");
    return u.origin === "null" ? undefined : u.origin;
  } catch {
    return undefined;
  }
};

// Where Chromium sends hints: HTTPS, and plain HTTP to this computer
// (its "potentially trustworthy" origins).
export const secure = (url: string): boolean => {
  try {
    const { protocol, hostname: h } = new URL(url);
    return (
      protocol === "https:" ||
      (protocol === "http:" &&
        (h === "localhost" ||
          h.endsWith(".localhost") ||
          h === "[::1]" ||
          /^127\.\d+\.\d+\.\d+$/.test(h)))
    );
  } catch {
    return false;
  }
};

const header = (headers: Readonly<Record<string, ReadonlyArray<string>>>, name: string) =>
  Object.entries(headers)
    .find(([k]) => k.toLowerCase() === name)?.[1]
    ?.join(", ");

/**
 * What the session's sites asked for, and the rules that turn it into the
 * hints each request carries.  Keeps one entry per origin, for as long as the
 * session lives.
 */
export const clientHints = (
  keeping: {
    /** What the origins asked in an earlier run: origin to the names of its hints. */
    readonly was?: unknown;
    /** Called with everything the origins ask after each change, to keep. */
    readonly changed?: (now: Record<string, ReadonlyArray<string>>) => void;
  } = {},
) => {
  const asked = new Map<string, ReadonlySet<Hint>>();
  // The origins last to ask are the ones kept.
  const mostOrigins = 1000;
  if (typeof keeping.was === "object" && keeping.was !== null)
    for (const [origin, names] of Object.entries(keeping.was))
      if (Array.isArray(names) && originOf(origin) === origin) {
        const hints = parseHints(names.filter((n) => typeof n === "string").join(","));
        if (hints.size > 0) asked.set(origin, hints);
      }
  for (const old of asked.keys()) {
    if (asked.size <= mostOrigins) break;
    asked.delete(old);
  }
  const ask = (origin: string, hints: ReadonlySet<Hint>) => {
    const before = asked.get(origin) ?? new Set<Hint>();
    const same = before.size === hints.size && [...hints].every((h) => before.has(h));
    asked.delete(origin);
    if (hints.size > 0) asked.set(origin, hints);
    for (const old of asked.keys()) {
      if (asked.size <= mostOrigins) break;
      asked.delete(old);
    }
    if (!same) keeping.changed?.(Object.fromEntries([...asked].map(([o, h]) => [o, [...h]])));
  };
  // The policy of the pages themselves, by origin.
  const policies = new Map<string, Policy>();
  // The hints each navigation of a page went out with, until its response;
  // one that never gets a response (an error, an abort) stays, so the oldest
  // go once there are more than `kept`.
  const sent = new Map<number, ReadonlySet<Hint>>();
  // Chromium has no window size until the first response of a main frame is in,
  // and sends no viewport hints before: the first navigation after a start goes
  // without them, and a `Critical-CH` naming them repeats nothing; what follows
  // that response, a redirect or the repeat of a request included, carries them.
  let viewportKnown = false;
  const viewport = (h: Hint) => /^(sec-ch-)?viewport-(width|height)$/.test(h);
  // The navigations already repeated: each is repeated once.
  const repeated = new Set<number>();
  const kept = 64;
  const trim = (m: Map<number, unknown> | Set<number>) => {
    for (const k of m.keys()) {
      if (m.size <= kept) break;
      m.delete(k);
    }
  };

  return {
    /**
     * Drops what the origins asked, as clearing site data does: all of it,
     * or what the origins of `hosts` and their subdomains asked.
     */
    forget: (hosts?: ReadonlyArray<string>) => {
      for (const origin of asked.keys()) {
        const name = new URL(origin).hostname;
        const theirs = (h: string) => name === h || name.endsWith(`.${h}`);
        if (hosts === undefined || hosts.some((h) => theirs(h.replace(/^\./, "").toLowerCase())))
          asked.delete(origin);
      }
      keeping.changed?.(Object.fromEntries([...asked].map(([o, h]) => [o, [...h]])));
    },

    /**
     * The `ch-` features the page `top` belongs to asked for, which the
     * caller needs to know before it reads what only a frame can say.
     */
    asked: (top: string | undefined): ReadonlyArray<string> => {
      const page = originOf(top);
      return page === undefined ? [] : [...(asked.get(page) ?? [])].map(featureOf);
    },

    /**
     * The hints a request carries besides the low-entropy ones: `top` is
     * the URL of the page the request belongs to and `initiator` the origin
     * of the frame that made it; neither for a navigation of the page itself.
     * A request of the page's own main frame (`mainFrame`) belongs to its
     * initiator's page, whatever `top` says: the shell's URL of the page can
     * still be the previous page's when a new page's first request goes out.
     * A navigation of a frame has its `container`, the frame's own request
     * its `frame`, once they are known (`asked` says whether they are needed).
     */
    forRequest: (r: {
      readonly id: number;
      readonly url: string;
      readonly resourceType: string;
      readonly carriesHints: boolean;
      readonly top?: string | undefined;
      readonly initiator?: string | undefined;
      readonly mainFrame?: boolean | undefined;
      readonly container?: Container | undefined;
      readonly frame?: ReadonlySet<string> | undefined;
    }): ReadonlyArray<Hint> => {
      const navigation = r.resourceType === "mainFrame" || r.resourceType === "subFrame";
      if (!secure(r.url) || !(navigation || r.carriesHints)) return [];
      const to = originOf(r.url);
      const page =
        r.resourceType === "mainFrame"
          ? to
          : ((r.mainFrame === true ? originOf(r.initiator) : undefined) ?? originOf(r.top));
      if (to === undefined || page === undefined) return [];
      const wanted = asked.get(page) ?? new Set<Hint>();
      const pagePolicy = policies.get(page);
      const out = [...wanted].filter((hint) => {
        const feature = featureOf(hint);
        if (r.resourceType === "mainFrame") return true;
        if (r.frame !== undefined) return r.frame.has(feature);
        // A request of a frame that can no longer be asked is the page's only
        // when it is of the page's own origin.
        if (!navigation && r.initiator !== undefined && originOf(r.initiator) !== page)
          return false;
        const list = r.container === undefined ? undefined : allowOf(r.container, feature);
        if (r.container !== undefined && list !== undefined) {
          // The attribute replaces the default of the embedding page's own
          // origin; a policy that names the hint still lets in what it names.
          return (
            allowed(list, to, r.container) ||
            (pagePolicy?.has(feature) === true && allows(pagePolicy, feature, to, page))
          );
        }
        return allows(pagePolicy, feature, to, page);
      });
      if (r.resourceType === "mainFrame") {
        // What was held back counts as sent: nothing is repeated for it.
        const blind = viewportKnown ? [] : out.filter(viewport);
        sent.set(r.id, new Set(out));
        trim(sent);
        return out.filter((h) => !blind.includes(h));
      }
      return out;
    },

    /**
     * Takes in a response to a navigation: what the page asked, and its
     * policy.  Says whether the request must be sent again because
     * `Critical-CH` names a hint it went without.
     */
    heard: (r: {
      readonly id: number;
      readonly url: string;
      readonly method: string;
      readonly resourceType: string;
      readonly headers: Readonly<Record<string, ReadonlyArray<string>>>;
    }): { readonly again: boolean } => {
      const before = sent.get(r.id);
      sent.delete(r.id);
      // The first page's own response, a redirect's too, is when the window's
      // size becomes known: the request that follows it carries the hints.
      if (r.resourceType === "mainFrame" && /^https?:/.test(r.url)) viewportKnown = true;
      const origin = originOf(r.url);
      const navigation = r.resourceType === "mainFrame" || r.resourceType === "subFrame";
      if (origin === undefined || !navigation || !secure(r.url)) return { again: false };
      if (r.resourceType === "subFrame") return { again: false };
      const policy = parsePolicy(header(r.headers, "permissions-policy"));
      if (policy.size === 0) policies.delete(origin);
      else policies.set(origin, policy);
      const accept = header(r.headers, "accept-ch");
      if (accept !== undefined) ask(origin, parseHints(accept));
      // Critical hints a request lacked, which the page also asked for: the
      // request is repeated, once, when it was one that can be sent again.
      const critical = [...parseHints(header(r.headers, "critical-ch"))].filter((h) =>
        asked.get(origin)?.has(h),
      );
      const again =
        before !== undefined &&
        (r.method === "GET" || r.method === "HEAD") &&
        !repeated.has(r.id) &&
        critical.some((h) => !before.has(h));
      if (again) {
        repeated.add(r.id);
        trim(repeated);
      }
      return { again };
    },
  };
};
