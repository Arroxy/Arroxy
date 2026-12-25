// What Explore, the built-in browser, hands the core and how it reads the
// core's answers, apart from Electron so it runs in tests: its cookies as
// a push to Sign-ins and the cookies a push's report asks it to remove
// (ARCHITECTURE.md, Sign-ins, "Explore hands over its whole jar"), the
// spacing of those pushes, the route its requests take, its link menu, and
// where the layer of toasts over its page lies.

import type { OldCookie, OldExploreSettings } from "@arroxy/os/oldExplore";
import type { CookieKey } from "./partitionedCookies.ts";
import { say } from "./say.ts";
import { actionLabel } from "./status.ts";
import { howManyPresets } from "@arroxy/client/choices";
import type { Coded } from "@arroxy/client/text";
import type { WriteReport } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { readProxyAddress } from "@arroxy/core/proxyAddress";
import type { SignInRecord } from "@arroxy/contract/records";
import type {
  Bounds,
  ExploreCookie,
  ExploreCookieId,
  ExploreProblem,
} from "@arroxy/client/explore";

/** A cookie as Electron's session holds it. */
export interface JarCookie {
  readonly name: string;
  readonly value: string;
  readonly domain?: string;
  readonly hostOnly?: boolean;
  readonly path?: string;
  readonly secure?: boolean;
  readonly httpOnly?: boolean;
  readonly session?: boolean;
  /** Seconds since the epoch. */
  readonly expirationDate?: number;
}

/**
 * The jar without the cookies Chromium keeps partitioned (`partitionedIn`):
 * a partitioned cookie is one top-level site's, so pushed it would reach
 * every downloader of its host as an ordinary cookie.
 */
export const withoutPartitioned = (
  jar: ReadonlyArray<JarCookie>,
  partitioned: ReadonlyArray<CookieKey>,
): ReadonlyArray<JarCookie> =>
  jar.filter(
    (c) =>
      !partitioned.some(
        (k) => k.host === c.domain && k.name === c.name && k.path === (c.path ?? "/"),
      ),
  );

/**
 * The contract's cookies for a push of Explore's whole jar: a cookie sent
 * to subdomains keeps a leading dot on its domain and a host-only one has
 * none, as Sign-ins reads them; a cookie already expired at `now` (ms) is
 * left out, and a session cookie carries no `expires`.
 */
export const pushedCookies = (jar: ReadonlyArray<JarCookie>, now: number) =>
  jar.flatMap((c) => {
    if (c.domain === undefined || c.domain === "") return [];
    const expires =
      c.session === true || c.expirationDate === undefined ? undefined : c.expirationDate * 1000;
    if (expires !== undefined && expires <= now) return [];
    const bare = c.domain.replace(/^\./, "");
    return [
      {
        name: c.name,
        value: c.value,
        domain: c.hostOnly === true ? bare : `.${bare}`,
        path: c.path ?? "/",
        ...(expires === undefined ? {} : { expires: new Date(expires).toISOString() }),
        ...(c.secure === true ? { secure: true } : {}),
        ...(c.httpOnly === true ? { httpOnly: true } : {}),
      },
    ];
  });

/** Explore's jar as the cookie list shows it: every cookie, never its value. */
export const listedCookies = (jar: ReadonlyArray<JarCookie>): ReadonlyArray<ExploreCookie> =>
  jar.flatMap((c) => {
    if (c.domain === undefined || c.domain === "") return [];
    return [
      {
        name: c.name,
        domain: c.domain,
        path: c.path ?? "/",
        secure: c.secure === true,
        httpOnly: c.httpOnly === true,
        ...(c.session === true || c.expirationDate === undefined
          ? {}
          : { expires: new Date(c.expirationDate * 1000).toISOString() }),
      },
    ];
  });

/** The URL Electron sets or removes a cookie by: its domain and path, https when it is secure. */
export const removalUrl = (c: ExploreCookieId, secure: boolean) =>
  `${secure ? "https" : "http"}://${c.domain.replace(/^\./, "")}${c.path}`;

/** What removes each of `ids` that the jar holds: the URL and name Electron removes it by. */
export const removals = (
  jar: ReadonlyArray<JarCookie>,
  ids: ReadonlyArray<ExploreCookieId>,
): ReadonlyArray<{ readonly url: string; readonly name: string }> =>
  ids.flatMap((id) => {
    const c = jar.find(
      (k) => k.name === id.name && k.domain === id.domain && (k.path ?? "/") === id.path,
    );
    return c === undefined ? [] : [{ url: removalUrl(id, c.secure === true), name: id.name }];
  });

/**
 * Whether a cookie of `domain` is one of `hosts`': its domain is the host
 * or a whole-label parent or child of it (`google.com` is not
 * `notgoogle.com`), as the core reads a site's cookies (Sign-ins, `forHosts`),
 * so what the core counts as a site's account is what this says is.
 */
const ofHosts = (domain: string, hosts: ReadonlyArray<string>) => {
  const bare = domain.replace(/^\./, "").toLowerCase();
  return hosts.some((host) => {
    const h = host.toLowerCase();
    return h === bare || h.endsWith(`.${bare}`) || bare.endsWith(`.${h}`);
  });
};

/**
 * What removes each cookie the jar holds for `hosts` (`ofHosts`): the URL
 * and name Electron removes it by.
 */
export const removalsForHosts = (
  jar: ReadonlyArray<JarCookie>,
  hosts: ReadonlyArray<string>,
): ReadonlyArray<{ readonly url: string; readonly name: string }> =>
  jar.flatMap((c) => {
    if (c.domain === undefined || c.domain === "" || !ofHosts(c.domain, hosts)) return [];
    return [
      {
        url: removalUrl({ name: c.name, domain: c.domain, path: c.path ?? "/" }, c.secure === true),
        name: c.name,
      },
    ];
  });

/**
 * The cookies of old Arroxy's Explore that this one takes, as Electron sets
 * them, beside the `jar` it holds: none for `keep`, the hosts of the
 * accounts it is signed in to here, so a cookie of another account never
 * joins one of these; elsewhere each one the jar lacks, since whatever a
 * site set here is newer.  Taking them again takes only what is missing.
 */
export const cookiesToTake = (
  old: ReadonlyArray<OldCookie>,
  jar: ReadonlyArray<JarCookie>,
  keep: ReadonlyArray<string>,
) => {
  const key = (c: JarCookie) => JSON.stringify([c.domain, c.name, c.path ?? "/"]);
  const held = new Set(jar.map(key));
  return old
    .filter((c) => !ofHosts(c.domain, keep) && !held.has(key(c)))
    .map(({ hostOnly, domain, ...c }) => ({
      ...c,
      url: removalUrl({ name: c.name, domain, path: c.path }, c.secure),
      // Electron makes a cookie with a domain one for subdomains too.
      ...(hostOnly ? {} : { domain }),
    }));
};

/** The sizes Explore shows its pages at, in percent. */
export const zooms: ReadonlyArray<number> = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200];

/**
 * How old Arroxy's Explore was set up, as this one keeps it, the nearest of
 * its own `zooms` for a size it lacks: only what isn't in `kept`, since
 * whatever was set here is newer.
 */
export const settingsToTake = (
  old: OldExploreSettings,
  kept: {
    readonly url?: string | undefined;
    readonly adBlock?: boolean;
    readonly pageZoom?: number;
  },
) => {
  const { adBlock, zoom, lastPage: url } = old;
  return {
    ...(adBlock === undefined || kept.adBlock !== undefined ? {} : { adBlock }),
    ...(zoom === undefined || kept.pageZoom !== undefined
      ? {}
      : {
          pageZoom: zooms.reduce((a, b) =>
            Math.abs(b - zoom * 100) < Math.abs(a - zoom * 100) ? b : a,
          ),
        }),
    ...(url === undefined || kept.url !== undefined ? {} : { url }),
  };
};

/** The `edit` that pushes Explore's whole jar to every sign-in. */
export const pushCall = (cookies: ReadonlyArray<unknown>, userAgent: string) => ({
  batch: [
    {
      ref: { _tag: "signin", where: {} },
      patch: { push: { source: "explore", cookies, userAgent } },
    },
  ],
});

/**
 * The cookies Explore removes, from a push's report: those each site whose
 * sign-in was removed or turned Off since was skipped `cleared_here` with,
 * as the URL and name Electron removes a cookie by.
 */
export const cookiesToClear = (
  report: Read<typeof WriteReport>,
): ReadonlyArray<{ readonly url: string; readonly name: string }> =>
  report.results.flatMap((r) =>
    r.skipped.flatMap((k) => {
      const cookies = k.code === "cleared_here" ? k.params?.["cookies"] : undefined;
      if (!Array.isArray(cookies)) return [];
      return cookies.flatMap((c: { name?: unknown; domain?: unknown; path?: unknown }) =>
        typeof c.name === "string" && typeof c.domain === "string" && typeof c.path === "string"
          ? [
              {
                url: removalUrl({ name: c.name, domain: c.domain, path: c.path }, true),
                name: c.name,
              },
            ]
          : [],
      );
    }),
  );

/** Whether a sign-in record waits for Explore to clear its site's cookies. */
export const waitsForExplore = (record: Read<typeof SignInRecord>) =>
  record.clearing?.includes("explore") === true;

/**
 * Whether a sign-in record shows the site signed in through Explore since
 * `since` (ms): what ends a sign-in Explore was opened for.  Never by
 * cookies a visit alone may leave, since the site's page leaves them before
 * the person has signed in.
 */
export const signedInHere = (record: Read<typeof SignInRecord>, since: number) =>
  record.state === "signed_in" &&
  record.maybeVisit !== true &&
  record.source === "explore" &&
  record.changed !== undefined &&
  Date.parse(record.changed) >= since;

/**
 * Runs `run` `settle` ms after the first change since the last run, and
 * never sooner than `gap()` ms after the last run started, one run at a
 * time: a site that rotates its cookies on every page, as YouTube does,
 * costs one run a gap, and a page that never stops changing them still
 * gets one.  `now()` runs at once, or right after a run already going, and
 * settles once a run that started after it has ended.
 */
export const spaced = (
  run: () => Promise<void>,
  opts: {
    readonly settle: number;
    readonly gap: () => number;
    readonly clock: () => number;
    readonly after: (ms: number, f: () => void) => () => void;
  },
) => {
  let last = -Infinity;
  let cancel: (() => void) | undefined;
  let due = Infinity;
  let running = false;
  // A change came while a run was going, or a `now` that waits for the next.
  let dirty = false;
  let soon = false;
  let waiting: Array<() => void> = [];
  const go = () => {
    cancel = undefined;
    due = Infinity;
    running = true;
    last = opts.clock();
    const ran = waiting;
    waiting = [];
    void run()
      .catch(() => {})
      .finally(() => {
        running = false;
        for (const w of ran) w();
        if (soon) {
          soon = false;
          dirty = false;
          schedule(0);
        } else if (dirty) {
          dirty = false;
          change();
        }
      });
  };
  const schedule = (ms: number) => {
    cancel?.();
    due = opts.clock() + Math.max(0, ms);
    cancel = opts.after(Math.max(0, ms), go);
  };
  const change = () => {
    if (running) return void (dirty = true);
    // A pending run moves only sooner, such as when the gap shrank.
    const ms = Math.max(opts.settle, last + opts.gap() - opts.clock());
    if (cancel === undefined || opts.clock() + ms < due) schedule(ms);
  };
  const now = () =>
    new Promise<void>((resolve) => {
      waiting.push(resolve);
      if (running) soon = true;
      else schedule(0);
    });
  return { change, now, stop: () => cancel?.() };
};

/**
 * Chromium's proxy rules for the core's `route` setting, read as the core
 * reads it (`readProxyAddress`), and the account for a proxy that asks for
 * one: a link's user and password never go in the rules, and every SOCKS
 * form is Chromium's `socks5`, which resolves names at the proxy.  A route
 * Explore can't take, one no request can go out on or a SOCKS proxy with an
 * account, which Chromium can't sign in to, is `blocked` with its reason:
 * Explore then loads nothing rather than go out direct.  The `system` route is Chromium's own
 * following of this computer's settings, as the core follows them, but
 * directly while the record's `computer` says the computer's proxy is set
 * by a script, which the core can't follow.
 */
export const proxyOf = (
  route: unknown,
  computer?: unknown,
):
  | { readonly mode: "direct" }
  | { readonly mode: "system" }
  | { readonly mode: "blocked"; readonly reason: "proxy_unreadable" | "proxy_socks_account" }
  | {
      readonly mode: "fixed_servers";
      readonly proxyRules: string;
      readonly username?: string;
      readonly password?: string;
    } => {
  const r = route as { readonly _tag?: unknown; readonly url?: unknown } | null | undefined;
  if (r === undefined || r === null || r._tag === "direct") return { mode: "direct" };
  if (r._tag === "system")
    return (computer as { readonly _tag?: unknown } | undefined)?._tag === "script"
      ? { mode: "direct" }
      : { mode: "system" };
  const read =
    r._tag === "proxy" && typeof r.url === "string" ? readProxyAddress(r.url) : undefined;
  if (read === undefined || read._tag === "unusable")
    return { mode: "blocked", reason: "proxy_unreadable" };
  if (read.kind === "socks_proxy" && read.account !== undefined)
    return { mode: "blocked", reason: "proxy_socks_account" };
  const host = read.host.includes(":") ? `[${read.host}]` : read.host;
  return {
    mode: "fixed_servers",
    proxyRules: `${read.scheme}://${host}:${read.port}`,
    ...(read.account === undefined ? {} : read.account),
  };
};

/** A link's plan as the shell reads it: what it names, and the adds the core offers for it. */
export interface LinkSeen {
  readonly names?: string;
  readonly verdict?: { readonly _tag: string };
  readonly actions?: ReadonlyArray<Coded & { readonly call?: unknown }>;
}

/** The profiles a link's menu offers, by group, and the one the link gets when none is picked. */
export interface LinkProfiles {
  readonly groups: ReadonlyArray<ReadonlyArray<{ readonly key: string; readonly label: string }>>;
  readonly current: string | undefined;
}

/** One entry of Explore's link menu; `add` sends its `call`, and `of` opens beside its label. */
export type LinkEntry =
  | { readonly _tag: "add"; readonly label: string; readonly call: unknown }
  | {
      readonly _tag: "profile";
      readonly label: string;
      readonly current: boolean;
      readonly call: unknown;
    }
  | { readonly _tag: "menu"; readonly label: string; readonly of: ReadonlyArray<LinkEntry> }
  | { readonly _tag: "cannot"; readonly label: string }
  | { readonly _tag: "copy"; readonly label: string }
  | { readonly _tag: "separator" };

/**
 * Explore's right-click menu on a link: the adds the core offers for it
 * in the catalog's words (`actionLabel`, the words every client shows
 * for the code) and the core's order, then Copy Link; Copy Link alone
 * when the core couldn't say (`undefined`); a line saying Arroxy can't
 * download from it when the core offers none.  Under Download, Download
 * with: the same add with each of `profiles`, for that download alone.
 * Under a list's add, How many: the same add of its first entries alone.
 */
export const linkMenu = (
  seen: LinkSeen | undefined,
  profiles?: LinkProfiles,
): ReadonlyArray<LinkEntry> => {
  const copy: LinkEntry = { _tag: "copy", label: say("explore.copyLink") };
  if (seen === undefined) return [copy];
  const adds = (seen.actions ?? []).filter(
    (a) => (a.call as { readonly _tag?: unknown } | undefined)?._tag === "add",
  );
  if (adds.length === 0)
    return [{ _tag: "cannot", label: say("explore.cannotDownload") }, { _tag: "separator" }, copy];
  type Call = { readonly choices?: object };
  // What you have is made again, as Explore's own Download makes it; what
  // is still in Downloads isn't, and the add says it is there.
  const again =
    seen.verdict?._tag === "had"
      ? (adds.find((a) => a.code === "download_again")?.call as Call | undefined)
      : undefined;
  const withProfile = (call: Call): ReadonlyArray<LinkEntry> =>
    profiles === undefined || profiles.groups.length === 0
      ? []
      : [
          {
            _tag: "menu",
            label: say("explore.downloadWith"),
            of: profiles.groups.flatMap((g, i): ReadonlyArray<LinkEntry> => [
              ...(i === 0 ? [] : [{ _tag: "separator" } as const]),
              ...g.map((p) => ({
                _tag: "profile" as const,
                label: p.label,
                current: p.key === profiles.current,
                call: { ...(again ?? call), profile: p.key },
              })),
            ]),
          },
        ];
  const howMany = (call: Call): LinkEntry => ({
    _tag: "menu",
    label: say("explore.howMany"),
    of: howManyPresets.map((count) => ({
      _tag: "add",
      label: say("explore.firstN", { count }),
      call: { ...call, choices: { ...call.choices, howMany: count } },
    })),
  });
  return [
    ...adds.flatMap((a): ReadonlyArray<LinkEntry> => {
      const call = a.call as Call;
      return [
        { _tag: "add", label: actionLabel(a), call },
        ...(a.code === "download" || a.code === "download_item" ? withProfile(call) : []),
        ...(a.code === "download_list" || (a.code === "download" && seen.names === "list")
          ? [howMany(call)]
          : []),
      ];
    }),
    { _tag: "separator" },
    copy,
  ];
};

/**
 * A link as an add takes it, with the web page `page` it was found on, whose
 * address its download keeps; none where that isn't known, as in a window a
 * site opened on the file itself.
 */
export const linkOn = (url: string, page: string) => ({
  _tag: "link" as const,
  url,
  ...(/^https?:\/\//i.test(page) && page !== url ? { page } : {}),
});

/**
 * What Explore does with a download that reaches its session, from its
 * URL and whether Explore's own Save Image As asked for it: a page's own
 * download of a web link is the core's, as an add of that link, as the
 * link menu adds, so the file lands where Arroxy's choices say and goes
 * out on the core's route; Electron saves it, asking where, only when the
 * user picked Save Image As, or when the page made the file itself (a
 * `blob:` or `data:` URL), which no downloader can fetch.  `page`: the
 * address of the page it started on (`linkOn`).
 */
export const pageDownload = (
  url: string,
  saveAs: boolean,
  page: string,
): { readonly _tag: "add"; readonly call: unknown } | { readonly _tag: "save" } =>
  saveAs || !/^https?:\/\//i.test(url)
    ? { _tag: "save" }
    : { _tag: "add", call: { _tag: "add", inputs: [linkOn(url, page)] } };

/**
 * What a failed load tells the user, by Chromium's error code
 * (net/base/net_error_list.h): -106 no internet, -105 and -137 a name no
 * DNS knows, -200 to -299 a certificate the browser refused; each but the
 * last two offers Reload, which can't fix a typo or a certificate.
 */
export const loadProblem = (code: number): ExploreProblem =>
  code === -106
    ? { code: "offline", fix: "reload" }
    : code === -105 || code === -137
      ? { code: "no_site" }
      : code <= -200 && code > -300
        ? { code: "certificate" }
        : { code: "load_failed", fix: "reload" };

/**
 * Where the layer of toasts over Explore's page lies, in the window's
 * pixels: on the bottom edge of `stack`, the box the window leaves the
 * toasts (in its CSS pixels, which `zoom` scales), `height` tall, the
 * stack's own height, never taller than `stack` and never outside the
 * window's content (`size`), since every pixel of the layer takes the
 * page's clicks. Undefined when nothing of it would show.
 */
export const layerBounds = (
  stack: Bounds,
  height: number,
  zoom: number,
  size: { readonly width: number; readonly height: number },
): Bounds | undefined => {
  const h = Math.min(Math.max(0, height), stack.height);
  const left = Math.max(0, Math.round(stack.x * zoom));
  const right = Math.min(size.width, Math.round((stack.x + stack.width) * zoom));
  const bottom = Math.min(size.height, Math.round((stack.y + stack.height) * zoom));
  const top = Math.max(0, Math.round((stack.y + stack.height - h) * zoom));
  if (right <= left || bottom <= top) return undefined;
  return { x: left, y: top, width: right - left, height: bottom - top };
};
