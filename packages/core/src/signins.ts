// Sign-ins: where an account's credentials come from.  One sign-in per
// site, fed by sources (ARCHITECTURE.md, Sign-ins, "Sign-ins live in the
// core"): Explore pushes its own, and a cookies.txt file and the local
// browser are read.  Each source is one jar of cookies for any site, which
// each site's sign-in reads for its hosts; Explore pushes its whole jar
// (ARCHITECTURE.md, Sign-ins, "Explore hands over its whole jar").  The browser
// extension's are kept by site instead (extensionSignIns.ts).  A
// source's cookies are kept apart from every other's, so signing out of
// one falls back to the next at once.
//
// Its interface: `credential`, `useOf`, `unused`, `expire`, `record`,
// `write` (a push, a mode), `pushSet` (a push to a set of sign-ins),
// `remove`, `settingsChanged`, for the browser extension `pushFrom`, `freshen`
// and `forExtension`, and the event "site signed in".  Sites asks
// it for a site's credential as an attempt starts and tells it when a site
// signed one out (`expire`).  It hides the sources, their precedence and
// modes, the storage, and when each outside source is looked at again.
//
// **The browser is read through yt-dlp** (`--cookies-from-browser`),
// which exports its whole store, so one read serves every site for a
// minute (`BROWSER_FRESH`); the core has no reader of its own.  Why: one
// code path covers Firefox, Safari and Chrome-family browsers where they
// can be read, kept up by yt-dlp's maintainers.
//
// **The core never reads the cookie file of the Electron it runs beside;**
// Explore's cookies come only by its push.  Why: the file is locked on Windows while the app
// runs, and holds none of the cookies that last only while the browser is
// open.
//
// **Sign-ins raises "site signed in" from every source, and only when it
// looks** (`look`): whenever a site's working sign-in appears or changes,
// it emits the site's `keyOf` key, which wakes the steps waiting for one,
// and publishes the site's record.  A pushed one raises it when pushed, a
// mode edit or a settings edit at once, the File source when its watcher
// reports the file or, for a change the watcher missed, at the next
// minute's stat, and the Browser source when a read finds its cookies
// changed.  The browser is read when an attempt asks for a credential,
// after an edit, behind a read of a record, or each minute while a watch
// covers a site whose mode reads it, each only once its last read, failed
// or not, is a minute old.  A look waits 10 seconds for a read and goes on
// without it, and one that ends later is taken then, as a look of its own:
// the OS may ask to unlock its key store with nobody there, which would hold
// every download and every client's write.  The read is never stopped for
// that, as stopping what an open OS prompt answers to may break the prompt.
// Until it ends, no sign-in is no last word (`pending`).  A step waiting for
// a sign-in only the browser could bring asks again 5 minutes on
// (`askAgainAt`), since a browser
// tells no one it changed.  A read of a record shows what the last look
// raised, and itself runs no tool, writes nothing and wakes nothing; when
// its site reads the browser and the last read no longer answers, it
// starts a look in the background, which raises what it finds as any look
// does.  A record changes by its cookies' expiry only once a look has
// logged it, never by time alone.  Why: renewing a cookies.txt, even on a
// network mount whose changes the OS never reports, or signing in again in
// the browser releases the waiting steps without a restart; listing
// records never starts yt-dlp or the key-store prompt it may raise more
// than once a minute, and with no watch open nothing reads the browser on
// a clock, while a sign-ins screen still sees a sign-in made in the
// browser within a minute.
//
// **The extension is asked for its cookies, and waited for briefly**
// (`freshen`).  A site may have renewed them since the last push, so before a
// download the extension added goes out with them, the site's record for the
// extension says they are wanted and the download waits 10 seconds at most for
// the push; one push, or one question with no answer, serves every download
// for a minute, as a read of the browser does.  Nobody is asked, and nothing
// waits, unless the browser that holds the site is there: its extension
// listens, or has just begun a download (`begins`).  One that is there and gives
// no answer has the person asked (spending.ts, `unheard`); with the browser closed
// the download goes out with what the last push left.  For those 10 seconds after
// Arroxy is `reachable` again a download waits for the browser too, which can't be
// there any sooner.  Why: the browser may
// never open again, so no download may depend on it, and a push on every
// change of a cookie would tell Arroxy when the person uses the site.
//
// **Every site has a sign-in record,** one no source has fed reading as no
// sign-in, so a site's mode can be set before its first sign-in.  A record
// holds its state, source and mode, never its values, which go in through
// `write`'s push and out only to a run's copy (`copyFile`).  Why: an agent
// or a remote client that reads a sign-in never carries live cookies away.
//
// **Sign-ins are stored in plaintext, readable only by the user;**
// encryption is deferred until infostealers or a signed macOS build make
// it worth it.  Why: the daemon can't use Electron's `safeStorage`, an OS
// key store means a Keychain prompt after every update of an unsigned
// build, and a NAS has no key store.

import { createHash } from "node:crypto";
import * as path from "node:path";

import { actions, notices } from "@arroxy/contract/codes";
import { deletesMark } from "./deletes.ts";
import { clearsWords, english, fixWords } from "./english.ts";
import { SignInMode, SignInUse } from "@arroxy/contract/values";
import type { PushSource as PushSourceSchema } from "@arroxy/contract/writes";
import { Cause, Deferred, Duration, Effect, Exit, Scope, Semaphore } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { SqlClient } from "effect/sql";
import { getDomain } from "tldts";
import { commandLine } from "@arroxy/os/commandLine";
import type { Erasing } from "./erase.ts";
import {
  dataFolderFiles,
  type Files,
  isOffline,
  type WatchDir,
  watchDir as osWatchDir,
} from "./files.ts";
import type { BrowserProfile, BrowserRead as ReaderRead } from "@arroxy/engine-ytdlp/ytdlp";
import type { BrowserShare } from "@arroxy/os/flatpak";
import type { Hub } from "./hub.ts";
import {
  type Heard,
  makeExtensionSignIns,
  type Speaks as ExtensionSpeaks,
} from "./extensionSignIns.ts";
import { nearest } from "./nearest.ts";
import { now, rfc3339, type Micros } from "./time.ts";

export type Mode = (typeof SignInMode.strict.literals)[number];
export type Use = (typeof SignInUse.strict.literals)[number];
export type Source = Exclude<Mode, "auto" | "off">;
/** A mode that turns on a sign-in that is Off. */
export type TurnsOn = Extract<Mode, "auto" | "extension">;
type PushSource = (typeof PushSourceSchema.strict.literals)[number];
// What `auto` tries, best first: never the local browser, which is read
// only for the sites the user picks it for (ARCHITECTURE.md, Sign-ins,
// "Sign-ins live in the core").
const AUTO: ReadonlyArray<Source> = ["explore", "file"];
const PUSHED: ReadonlyArray<PushSource> = ["explore", "extension"];
const SOURCES: ReadonlyArray<Source> = ["explore", "extension", "file", "browser"];
// What a site's mode may be set to, as its record lists them, in
// the contract's order.  Every site offers every mode, but the extension's
// where no push of it can reach the site (`extensionReaches`), which a mode
// edit takes all the same: it reads as no sign-in.
const MODES: ReadonlyArray<Mode> = SignInMode.strict.literals;

// A cookie as Sign-ins keeps it.  `expires`: whole seconds since the Unix epoch,
// absent for one that lasts only while its browser is open.
export interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly expires?: number;
  readonly secure?: boolean;
  readonly httpOnly?: boolean;
}

// A site's working sign-in, as a run gets it: the source's cookies for the
// site's hosts, with the user agent they came with when the source knows
// it.  `hash` names the source's cookies for those hosts, expired ones
// included, which `expire` marks, so time passing never makes them new.
export interface Credential {
  readonly site: string;
  readonly source: Source;
  readonly cookies: ReadonlyArray<Cookie>;
  readonly userAgent?: string;
  readonly hash: string;
  /** Names this very sign-in, as far as Sign-ins can tell one from another at the site: its source, where the extension's is from and which press gave it, and the session it holds. */
  readonly account: string;
  /** As `account`, but never one name for two: where nothing at the site tells its accounts apart, each set of cookies has its own. */
  readonly surely: string;
  /** Of the extension's: where the person turned the site on (extensionSignIns.ts, `Held`), where that is sure. */
  readonly place?: string;
}
// A site's sign-in as it stands: working, signed out by the site (the
// best source's cookies are ones it signed out), or none.  `askAgainAt`:
// its mode reads a source that tells no one when it changes (the browser),
// so a step waiting for a sign-in asks for its credential again then, which
// looks at that source afresh; never in the past.  `pending`: a read of the
// browser that may yet bring one is still under way, past what a look waits.
export type SignInState =
  | { readonly _tag: "signed_in"; readonly credential: Credential }
  | {
      readonly _tag: "expired";
      readonly source: Source;
      // As `Credential`'s.
      readonly account: string;
      readonly place?: string;
      readonly askAgainAt?: Micros;
      readonly pending?: true;
    }
  | { readonly _tag: "none"; readonly askAgainAt?: Micros; readonly pending?: true };

// The local browser and its profile, as the `browser` setting names them.
export interface BrowserSetting {
  readonly name: string;
  readonly profile?: string;
}
// A read of the local browser's whole cookie store, as the yt-dlp adapter
// gives it: the cookies.txt text it was exported to, which Sign-ins alone
// parses, with why some of its cookies were left out, or why it
// couldn't be read, `locked` for a Chrome-family browser on Windows that
// can't be read at all; and, for one that failed or left out
// cookies inside the Flatpak, `flatpak`, with what its sandbox must share
// for the browser that it doesn't yet.
export type BrowserRead = ReaderRead & {
  readonly flatpak?: { readonly share?: BrowserShare };
};
// Why a browser read failed, or left out cookies, as Sign-ins keeps it:
// `since` when reads began saying that reason, which names the notice.
// `browser` is the id of the browser whose read failed, which the setting
// may no longer name by the time a record shows it.
type Unreadable = Omit<Extract<BrowserRead, { _tag: "unreadable" }>, "_tag"> & {
  readonly browser: string;
  readonly since: Micros;
};
// A browser read as Sign-ins keeps it: the cookies it parsed, none when it
// failed, and why it failed or left some out.
interface BrowserCookies {
  readonly cookies: ReadonlyArray<Cookie>;
  readonly unreadable?: Unreadable;
}

// What Sign-ins reads of the core's settings, each read when used: the
// mode and the use as set, else as they ship.
export interface SignInsSettings {
  readonly mode: Effect.Effect<Mode, unknown>; // sign_in_mode
  readonly use: Effect.Effect<Use, unknown>; // sign_in_use
  readonly cookiesFile: Effect.Effect<string | undefined, unknown>; // cookies_file
  readonly browser: Effect.Effect<BrowserSetting | undefined, unknown>; // browser
  // The `browser` setting's revision, which a pick of a profile carries.
  readonly browserRevision: Effect.Effect<number, unknown>;
}

// Where a site's sign-in comes from, as a fix for it says: the
// contract's `FixSource`, whose comment says what each field means.
export type FixSource =
  | { readonly _tag: "explore" }
  | { readonly _tag: "browser"; readonly browser?: string; readonly profile?: string }
  | { readonly _tag: "file" }
  | { readonly _tag: "extension" };

// The key a site's "site signed in" emits, which a step waiting for its
// sign-in holds on.
export const keyOf = (site: string) => `signin:${site}`;
/** The site whose sign-in a key says changed, if it is such a key. */
export const siteOfSignInKey = (key: string) =>
  key.startsWith("signin:") ? key.slice("signin:".length) : undefined;
// The key raised once a read of the browser that was still to say ended with
// no sign-in for the site: for a step that then goes on without one.  Its own
// key, since the dispatcher passes over a key's other steps once one of them
// is held again on it, as one a sign-in alone lets on is.
export const saidKey = (site: string) => `signin-said:${site}`;
// The key raised when the extension pushed a site's cookies, new ones or the
// same: for a download that waits for them (`freshen`).
export const pushedKey = (site: string) => `signin-pushed:${site}`;

// How long a look at which browser profiles this computer has answers: a
// read of the `browser` setting's record looks again once the last look is
// this old, so a profile made in a browser shows within a minute.
const PROFILES_FRESH = 60 * 1_000_000;
// How long one read of the browser answers every site, one that failed
// included: a read runs a tool for about a second (and may raise the OS's
// key-store prompt), and one read holds every site's cookies.
const BROWSER_FRESH = 60 * 1_000_000;
// How long a look waits for a read of the browser.
const BROWSER_WAIT = 10 * 1_000_000;
// How long a step waiting for a sign-in only the browser could bring waits
// before it asks again, since a browser tells no one it changed.
export const BROWSER_RECHECK = 5 * 60 * 1_000_000;
// How often every site is looked at again, the browser left alone, while a
// cookies.txt file is set: its stat, for a change its watcher missed (a
// network mount's often are).
const TICK = 60 * 1_000_000;

// A site old Arroxy's Explore holds a sign-in for (`fromOldExplore`):
// `brings` one that still stands by its dates, `ended` one whose cookies
// have expired, or `kept_yours`, Explore being signed in to the site here.
export interface OldSignIn {
  readonly site: string;
  readonly state: "brings" | "ended" | "kept_yours";
}

// ---- cookies.txt, the Netscape format every downloader reads.

// The cookies of a cookies.txt file's text, lines it can't read skipped.
// `#HttpOnly_` marks an HttpOnly cookie, as curl writes it.  A cookie whose
// second column sends it to subdomains keeps a leading dot on its domain,
// as browsers store one, whether or not its exporter wrote the dot.
export const parseCookiesTxt = (text: string): ReadonlyArray<Cookie> =>
  text.split(/\r?\n/).flatMap((raw): ReadonlyArray<Cookie> => {
    const httpOnly = raw.startsWith("#HttpOnly_");
    const line = httpOnly ? raw.slice("#HttpOnly_".length) : raw;
    if (line.trim() === "" || line.startsWith("#")) return [];
    const f = line.split("\t");
    if (f.length < 7) return [];
    const [domain, subdomains, p, secure, expires, name, ...value] = f;
    const exp = Number(expires);
    return [
      {
        name: name!,
        value: value.join("\t"),
        domain:
          subdomains?.toUpperCase() === "TRUE" && !domain!.startsWith(".") ? `.${domain}` : domain!,
        path: p!,
        // Some exporters write a fraction, which a browser keeps.
        ...(Number.isFinite(exp) && exp > 0 ? { expires: Math.floor(exp) } : {}),
        ...(secure?.toUpperCase() === "TRUE" ? { secure: true } : {}),
        ...(httpOnly ? { httpOnly: true } : {}),
      },
    ];
  });

// A cookies.txt file's text holding `cookies`.
export const cookiesTxt = (cookies: ReadonlyArray<Cookie>) =>
  [
    "# Netscape HTTP Cookie File",
    ...cookies.map((c) =>
      [
        `${c.httpOnly === true ? "#HttpOnly_" : ""}${c.domain}`,
        c.domain.startsWith(".") ? "TRUE" : "FALSE",
        c.path,
        c.secure === true ? "TRUE" : "FALSE",
        String(c.expires ?? 0),
        c.name,
        c.value,
      ].join("\t"),
    ),
    "",
  ].join("\n");

const pathOf = (c: Cookie) => (c.path === "" ? "/" : c.path);
// Whether `c` goes with a request to `url`, as a browser sends it (RFC
// 6265, 5.4): a domain cookie, written with a leading dot, to its domain
// and every subdomain, a host-only one to its host alone; under its path;
// and a secure one only over HTTPS.
const sendsTo = (c: Cookie, url: URL) => {
  const host = url.hostname.toLowerCase();
  const d = c.domain.toLowerCase();
  const p = pathOf(c);
  return (
    (d.startsWith(".") ? host === d.slice(1) || host.endsWith(d) : host === d) &&
    (url.pathname === p || url.pathname.startsWith(p.endsWith("/") ? p : `${p}/`)) &&
    (c.secure !== true || url.protocol === "https:")
  );
};
/**
 * The `Cookie` header a browser sends to `url` from `cookies`: those that
 * go with it, longer paths first, then those created earlier, as RFC 6265
 * (5.4) orders them, where the list's order stands for their creation's;
 * empty for none.
 */
export const cookieHeader = (cookies: ReadonlyArray<Cookie>, url: URL) =>
  cookies
    .filter((c) => sendsTo(c, url))
    .toSorted((a, b) => pathOf(b).length - pathOf(a).length)
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
// `client` going out as `credential`: each request carries the credential's
// cookies that go with its URL, and the user agent they came with.  An
// engine's own requests signed in (`Run.http`) go through this; Sites' own
// go as a browser does (browsers.ts).
export const requestsAs =
  (credential: Credential) =>
  (client: HttpClient.HttpClient): HttpClient.HttpClient =>
    HttpClient.mapRequest(client, (req) => {
      const cookie = cookieHeader(credential.cookies, new URL(req.url));
      return HttpClientRequest.setHeaders(req, {
        ...(cookie === "" ? {} : { cookie }),
        ...(credential.userAgent === undefined ? {} : { "user-agent": credential.userAgent }),
      });
    });
// A run's own copy of `credential` as cookies.txt in `dir`, a scratch
// folder in the data folder, readable only by the user, for the tools that
// take a cookies file; what a tool writes back to it is never read
// (ARCHITECTURE.md, Sign-ins, "Each run gets a fresh copy").
export const copyFile = (credential: Credential, dir: string) =>
  Effect.map(
    dataFolderFiles.write(path.join(dir, "cookies.txt"), cookiesTxt(credential.cookies), 0o600),
    () => ({
      file: path.join(dir, "cookies.txt"),
      ...(credential.userAgent === undefined ? {} : { userAgent: credential.userAgent }),
    }),
  );

// Whether a cookie belongs to one of a site's `hosts`: its domain is one of
// them or a parent or child of one.
const forHosts = (c: Pick<Cookie, "domain">, hosts: ReadonlyArray<string>) => {
  const d = c.domain.replace(/^\./, "").toLowerCase();
  return hosts.some((h) => h === d || h.endsWith(`.${d}`) || d.endsWith(`.${h}`));
};
const domainOf = (host: string) => getDomain(host, { allowPrivateDomains: true });
/**
 * The domains a site's `hosts` belong to, each once, whose cookies may sign a
 * person in there; none where a host is no single site's: a suffix many sites
 * share, such as `com` or `github.io`, an address or a name of one word.
 */
export const domainsOf = (hosts: ReadonlyArray<string>): ReadonlyArray<string> | undefined => {
  const all = new Set(hosts.map(domainOf));
  return all.size === 0 || all.has(null) ? undefined : [...(all as ReadonlySet<string>)];
};
// Whether a word holds a character that would end a line or a field of the
// cookies file a tool is given.
const isOdd = (word: string) => /[\p{Cc}\u2028\u2029]/u.test(word);
// A host's plain name, with the dot of a cookie that its subdomains get too.
const isDomain = (d: string) => /^\.?[a-z\d_]([a-z\d._-]*[a-z\d])?$/i.test(d);
// Whether a cookie an extension sent for a site is one the browser sends to its
// `hosts`, and so the site's: a parent's own, which goes to that host alone, is
// another site's, and a browser holds none for a suffix many sites share.
const sentFor = (c: Cookie, hosts: ReadonlyArray<string>) =>
  isDomain(c.domain) &&
  forHosts(c, hosts) &&
  (c.domain.startsWith(".") || hosts.some((h) => c.domain === h || c.domain.endsWith(`.${h}`))) &&
  domainOf(c.domain.replace(/^\./, "")) !== null &&
  ![c.name, c.value, c.path].some(isOdd);
const unexpired = (c: Pick<Cookie, "expires">, at: Micros) =>
  c.expires === undefined || c.expires * 1_000_000 > at;
// The cookies of `cookies` for a site's hosts that haven't expired by `at`.
const scoped = (cookies: ReadonlyArray<Cookie>, hosts: ReadonlyArray<string>, at: Micros) =>
  cookies.filter((c) => forHosts(c, hosts) && unexpired(c, at));
// The same cookies, in any order, hash the same.
const hashOf = (cookies: ReadonlyArray<Cookie>) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        cookies
          .map((c) => [c.domain, c.path, c.name, c.value])
          .toSorted((a, b) => (a.join("\t") < b.join("\t") ? -1 : 1)),
      ),
    )
    .digest("hex");

// The contract's cookie, as a push carries it, kept: its expiry an
// RFC 3339 time there, seconds here.
export const fromWire = (c: {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly expires?: string;
  readonly secure?: boolean;
  readonly httpOnly?: boolean;
}): Cookie => {
  const t = c.expires === undefined ? NaN : Date.parse(c.expires) / 1000;
  return {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    ...(Number.isFinite(t) ? { expires: Math.floor(t) } : {}),
    ...(c.secure === true ? { secure: true } : {}),
    ...(c.httpOnly === true ? { httpOnly: true } : {}),
  };
};

type Obj = { readonly [k: string]: unknown };
// A push as the contract's `push` carries it.
export interface Push {
  readonly source: PushSource;
  readonly cookies: ReadonlyArray<Parameters<typeof fromWire>[0]>;
  readonly userAgent?: string;
}
/** A push of the browser extension's, as the contract's `CookiePush` carries it. */
export interface PlacePush extends Omit<Push, "source"> {
  readonly place: string;
  readonly order: number;
  readonly pressed?: boolean;
  readonly stop?: boolean;
}
/** What an extension asks sign-ins by (the contract's `ExtensionSignInWhere`). */
export interface ExtensionAsks {
  readonly ids: ReadonlyArray<string>;
  readonly places: ReadonlyArray<string>;
  readonly life?: string;
}
// Builds a write's skip as the contract reports it: its path in the item,
// its code and the code's params.
export type SkipOf = (path: ReadonlyArray<string | number>, code: string, params?: Obj) => Obj;

// `hostsOf`: a site's hosts, as Sites' rules name them, whose cookies its
// sign-in holds; `pageOf`: the page a person signs in to a site on, as
// Sites' rules name it; `sites`: the sites every list of records shows, in the
// order it shows them, before those a sign-in was written for; `onKey`: wakes the steps held on a key;
// `readBrowser`: one read of the local browser's cookie store;
// `browsers`: a look at the browser profiles on the core's computer
// (`browserProfiles`), as the daemon's environment places them.
export const makeSignIns = Effect.fn(function* (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly hub: Hub;
  readonly settings: SignInsSettings;
  readonly hostsOf: (site: string) => ReadonlyArray<string>;
  // The site key a typed key names, or nothing for a mistyped one (Sites).
  readonly keyOf: (key: string) => string | undefined;
  readonly pageOf: (site: string) => string;
  // What Explore clears before a person signs in with another account
  // (Sites' rules): the account's name and the hosts whose cookies go; none
  // where the site names no such account.
  readonly otherAccountOf: (
    site: string,
  ) => { readonly account: string; readonly clear: ReadonlyArray<string> } | undefined;
  // The cookies that hold a site's signed-in session (Sites' rules): a
  // source signs the site in only while it holds one, where any are named,
  // and a new value in one moves the record's `changed`, as a new sign-in.
  readonly sessionOf: (site: string) => ReadonlyArray<string>;
  // Whether a site takes a sign-in at all (Sites' rules): pixiv's downloader
  // reads a token, so no cookie signs it in and none of its settings applies.
  readonly takesSignIn: (site: string) => boolean;
  readonly sites: ReadonlyArray<string>;
  // The sites with a profile of their own (Settings), which the list of
  // sign-ins holds as sites the user set (`select`).
  readonly profiled: Effect.Effect<ReadonlyArray<string>>;
  readonly onKey: (key: string) => Effect.Effect<void>;
  readonly erasing: Erasing;
  // A site's sign-in mode, when it is used, or whether it works may have
  // changed: a site's own, or, with none, the setting every site without its
  // own follows.
  readonly onMode: (site?: string) => Effect.Effect<void>;
  readonly readBrowser: (b: BrowserSetting) => Effect.Effect<BrowserRead>;
  readonly browsers: Effect.Effect<ReadonlyArray<BrowserProfile>>;
  // Host's file service, which reads the cookies.txt file the user picked.
  readonly files: Files;
  // The OS's `watchDir` unless given.
  readonly watchDir?: WatchDir;
}) {
  const { sql, hub, settings, hostsOf } = deps;
  const setting = <A>(e: Effect.Effect<A, unknown>) => e.pipe(Effect.orDie);
  // The mode every site without its own follows, as the last settings
  // write left it.
  let lastMode = yield* setting(settings.mode);
  // The use, likewise.
  let lastUse = yield* setting(settings.use);

  // ---- What Sign-ins last saw of its two outside sources (the view).  The
  // database sources are read as they are; the file and the browser only
  // as a look refreshes them, so a read never runs a tool.

  // A pushing source's jar: every cookie it pushed, for any site.
  type Jar = {
    readonly cookies: ReadonlyArray<Cookie>;
    readonly userAgent?: string;
  };
  // Each jar as last parsed, by the text it was parsed from: a whole jar
  // is read for every site's sign-in, and parsed again only once it changed.
  const parsedJars = new Map<
    Source,
    { readonly text: string; readonly cookies: ReadonlyArray<Cookie> }
  >();
  const jarOf = (source: Source) =>
    Effect.map(
      sql<{ cookies: string; user_agent: string | null }>`
        SELECT cookies, user_agent FROM signins_pushed WHERE source = ${source}`.pipe(Effect.orDie),
      (rows): Jar => {
        const r = rows[0];
        if (r === undefined) return { cookies: [] };
        let cached = parsedJars.get(source);
        if (cached?.text !== r.cookies) {
          let cookies: ReadonlyArray<Cookie> = [];
          try {
            const parsed: unknown = JSON.parse(r.cookies);
            if (Array.isArray(parsed)) cookies = parsed as ReadonlyArray<Cookie>;
          } catch {}
          cached = { text: r.cookies, cookies };
          parsedJars.set(source, cached);
        }
        return {
          cookies: cached.cookies,
          ...(r.user_agent === null ? {} : { userAgent: r.user_agent }),
        };
      },
    );
  // Stores a source's jar; an empty one deletes it.
  const storeJar = (source: Source, jar: Jar) =>
    Effect.gen(function* () {
      if (jar.cookies.length === 0)
        return yield* sql`DELETE FROM signins_pushed WHERE source = ${source}`.pipe(Effect.orDie);
      const at = yield* now;
      yield* sql`INSERT INTO signins_pushed (source, cookies, user_agent, at)
        VALUES (${source}, ${JSON.stringify(jar.cookies)}, ${jar.userAgent ?? null}, ${at})
        ON CONFLICT (source) DO UPDATE SET cookies = excluded.cookies,
          user_agent = excluded.user_agent, at = excluded.at`.pipe(Effect.orDie);
    });
  const given = makeExtensionSignIns({
    sql,
    erasing: deps.erasing,
    tell: (site) => hub.publish({ type: "signin", key: site }),
    wake: (site) => deps.onKey(pushedKey(site)),
  });
  // The cookies.txt file, never rewritten, as its stat last showed it: read
  // again only when its size, time or inode changed, or its last read was
  // refused, since giving it back to its owner changes none of the three.
  // A missing or unreadable one holds none, and so does anything at its
  // path but a file,
  // such as a FIFO or a device put there after Settings took the path,
  // which is never read: a read of one may never end.  One on a drive that
  // doesn't answer holds what the last look read, and is read again at the
  // next.
  type FileView = {
    readonly file: string;
    readonly stamp: string;
    readonly cookies: ReadonlyArray<Cookie>;
  };
  let fileView: FileView | undefined;
  // A call on the file: undefined when it fails, "offline" when its drive
  // doesn't answer.
  const lookAt = <A>(call: Effect.Effect<A, unknown>) =>
    call.pipe(
      Effect.map((a): A | undefined | "offline" => a),
      Effect.catch((e) => Effect.succeed(isOffline(e) ? ("offline" as const) : undefined)),
    );
  const fileNow = (file: string): Effect.Effect<FileView> =>
    Effect.gen(function* () {
      const quiet: FileView = {
        file,
        stamp: "offline",
        cookies: fileView?.file === file ? fileView.cookies : [],
      };
      const st = yield* lookAt(deps.files.stat(file));
      if (st === "offline") return quiet;
      const stamp = st === undefined || !st.file ? "missing" : `${st.size}:${st.mtime}:${st.ino}`;
      if (fileView?.file === file && fileView.stamp === stamp) return fileView;
      const raw = stamp === "missing" ? undefined : yield* lookAt(deps.files.read(file));
      if (raw === "offline") return quiet;
      if (raw === undefined && stamp !== "missing")
        return fileView?.file === file && fileView.stamp === "refused"
          ? fileView
          : { file, stamp: "refused", cookies: [] };
      let cookies: ReadonlyArray<Cookie> = [];
      try {
        if (raw !== undefined) cookies = parseCookiesTxt(raw.toString("utf8"));
      } catch {}
      return { file, stamp, cookies };
    });
  // The file's cookies as the last look kept them: what a read shows, so a
  // record never shows a change no look has raised.
  const fileCookies = Effect.map(setting(settings.cookiesFile), (file) =>
    file === undefined || fileView?.file !== file ? [] : fileView.cookies,
  );

  // The last read of the browser, for the setting it read; a failed read
  // says why on the sign-ins that use it.  It answers for `BROWSER_FRESH`.
  let browserRead: { key: string; at: Micros; read: BrowserCookies } | undefined;
  const browserKey = (b: BrowserSetting) => JSON.stringify([b.name, b.profile ?? null]);
  const browserNow = Effect.gen(function* () {
    const b = yield* setting(settings.browser);
    if (b === undefined) return { cookies: [] } satisfies BrowserCookies as BrowserCookies;
    return browserRead?.key === browserKey(b) ? browserRead.read : undefined;
  });
  // The read of each browser under way, by `browserKey`, which looks wait
  // for until `until`; `late` once one went on without it, `owed` once what
  // it brings has no look left to raise it, which it then starts itself.
  // One that ends once another browser is chosen is dropped.
  interface Reading {
    readonly until: Micros;
    readonly done: Deferred.Deferred<void>;
    late: boolean;
    owed: boolean;
  }
  const readings = new Map<string, Reading>();
  const readLate = Effect.map(
    setting(settings.browser),
    (b) => b !== undefined && readings.get(browserKey(b))?.late === true,
  );
  // Whether the view's browser read no longer answers.
  const browserStale = Effect.gen(function* () {
    const b = yield* setting(settings.browser);
    if (b === undefined) return false;
    const at = yield* now;
    return !(
      browserRead?.key === browserKey(b) &&
      at - browserRead.at < BROWSER_FRESH &&
      at >= browserRead.at
    );
  });

  // One source's cookies for a site, scoped to its hosts, from the view.
  // `cookies`: those unexpired; `hash` names the source's cookies for the
  // site, expired ones included, so time passing never makes them new.
  const sourceOf = (site: string, source: Source, at: Micros) =>
    Effect.gen(function* () {
      const hosts = hostsOf(site);
      // `from`: which of the source's it is, for `accountOf` alone: the browser and
      // its profile, the file, or the extension's place and press.
      const of = (
        all: ReadonlyArray<Cookie>,
        from: ReadonlyArray<string | undefined>,
      ): {
        readonly cookies: ReadonlyArray<Cookie>;
        readonly hash: string;
        readonly from: ReadonlyArray<string | undefined>;
        readonly place?: string;
      } => ({
        cookies: scoped(all, hosts, at),
        hash: hashOf(scoped(all, hosts, -Infinity)),
        from,
      });
      if (source === "file") return of(yield* fileCookies, [fileView?.file]);
      if (source === "browser") {
        const r = yield* browserNow;
        const b = yield* setting(settings.browser);
        const its = of(r?.cookies ?? [], [b?.name, b?.profile]);
        return r?.unreadable === undefined ? its : { ...its, unreadable: r.unreadable };
      }
      const its = source === "extension" ? yield* given.held(site) : undefined;
      if (source === "extension" && its === undefined) return of([], []);
      const jar = its ?? (yield* jarOf(source));
      return {
        ...of(jar.cookies, its === undefined ? [] : [its.place, its.pressed]),
        ...(jar.userAgent === undefined ? {} : { userAgent: jar.userAgent }),
        ...(its === undefined ? {} : { place: its.place }),
      };
    });
  // `Credential.account`; `from`: as `sourceOf` has it.  It may name a file or a
  // profile, so nothing but this hash of it leaves here.
  const accountOf = (
    site: string,
    source: Source,
    cookies: ReadonlyArray<Cookie>,
    from: ReadonlyArray<string | undefined>,
  ) => {
    const names = deps.sessionOf(site);
    const session = hashOf(cookies.filter((c) => names.includes(c.name)));
    return createHash("sha256")
      .update(JSON.stringify([site, source, from.map((x) => x ?? null), session]))
      .digest("hex");
  };

  // ---- Whose cookies tell a sign-in from a visit: the sites whose rule
  // names the cookies that hold a session.
  const sessionSites = deps.sites.filter(
    (site) => deps.takesSignIn(site) && deps.sessionOf(site).length > 0,
  );
  const holdsSession = (site: string, c: Pick<Cookie, "name" | "domain">, hosts = hostsOf(site)) =>
    deps.sessionOf(site).includes(c.name) && forHosts(c, hosts);
  // A site's hosts and its account's own, as Google's beside YouTube's.
  const accountHosts = (site: string) => deps.otherAccountOf(site)?.clear ?? hostsOf(site);
  // Those of them Explore holds a session for that hasn't expired, on one
  // of the hosts `on` names.
  const exploreSites = (on: (site: string) => ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const at = yield* now;
      const { cookies } = yield* jarOf("explore");
      return sessionSites.filter((site) =>
        cookies.some((c) => holdsSession(site, c, on(site)) && unexpired(c, at)),
      );
    });
  // Those whose account it is signed in to, at the site or, as with Google
  // before YouTube was opened, at another of the account's hosts.
  const exploreAccounts = exploreSites(accountHosts);

  // ---- A site's record: its mode, its start, and the hashes sites signed out.

  interface SiteRow {
    readonly mode: string | null;
    readonly use: string | null;
    readonly revision: number;
    readonly changed: number | null;
  }
  const rowOf = (site: string) =>
    Effect.map(
      sql<SiteRow>`SELECT mode, use, revision, changed
        FROM signins_sites WHERE site = ${site}`.pipe(Effect.orDie),
      (rows) => rows[0],
    );
  // What a site reads: while a place of the extension's holds it, that alone,
  // whatever its own mode says, which holds again once the place is gone; none
  // where it is Off.
  const modeOf = (site: string) =>
    Effect.gen(function* () {
      const own = (yield* rowOf(site))?.mode;
      const mode = (own as Mode | null | undefined) ?? (yield* setting(settings.mode));
      return mode !== "off" && (yield* given.held(site)) !== undefined ? "extension" : mode;
    });
  // The site's own mode as its record shows it, none for the setting's.
  const ownModeOf = (site: string) =>
    Effect.gen(function* () {
      if ((yield* modeOf(site)) === "extension") return "extension";
      return ((yield* rowOf(site))?.mode ?? null) as Mode | null;
    });
  const candidates = (mode: Mode): ReadonlyArray<Source> =>
    mode === "off" ? [] : mode === "auto" ? AUTO : [mode];
  const readsBrowser = (site: string) =>
    Effect.map(modeOf(site), (m) => candidates(m).includes("browser"));
  // Where Arroxy's own window still has a site's cookies to remove
  // (`clearSite`), which its record says; the extension removes none of its
  // browser's, and is only kept from bringing the sign-in back.
  const clearingOf = (site: string) =>
    Effect.map(
      sql<{ source: Source }>`SELECT source FROM signins_cleared
        WHERE site = ${site} AND source = 'explore'`.pipe(Effect.orDie),
      (rows) => rows.map((r) => r.source),
    );
  const expiredHash = (site: string, source: Source) =>
    Effect.map(
      sql<{ hash: string }>`SELECT hash FROM signins_expired
        WHERE site = ${site} AND source = ${source}`.pipe(Effect.orDie),
      (rows) => rows[0]?.hash,
    );

  // When the last look began: cookies expire against it, never against the
  // live clock, so a record changes by time alone only once the look that
  // logs the change has run.
  let lookedAt = yield* now;
  // Whether `cookies`, a source's for `site`, sign it in: only one of its
  // session's does, where Sites' rule names them (ARCHITECTURE.md, Sign-ins,
  // "Explore hands over its whole jar").
  const signsIn = (site: string, cookies: ReadonlyArray<Cookie>) => {
    const session = deps.sessionOf(site);
    return (
      deps.takesSignIn(site) &&
      cookies.length > 0 &&
      (session.length === 0 || cookies.some((c) => session.includes(c.name)))
    );
  };
  // One source's sign-in for a site, as of the last look, whether or not the
  // site's mode reads it.  Why a source's cookies were left out counts only
  // where what it kept doesn't sign the site in.
  const signInOf = (site: string, source: Source) =>
    Effect.gen(function* () {
      const got = yield* sourceOf(site, source, lookedAt);
      const isIn = signsIn(site, got.cookies);
      // What a place holds, though its browser is signed out there, stays its.
      if (!isIn && got.place === undefined)
        return {
          _tag: "none",
          unreadable: "unreadable" in got ? got.unreadable : undefined,
        } as const;
      const hash = got.hash;
      const place = got.place === undefined ? {} : { place: got.place };
      const account = accountOf(site, source, got.cookies, got.from);
      if (!isIn || (yield* expiredHash(site, source)) === hash)
        return { _tag: "expired", account, ...place } as const;
      const credential: Credential = {
        site,
        source,
        cookies: got.cookies,
        ...("userAgent" in got && typeof got.userAgent === "string"
          ? { userAgent: got.userAgent }
          : {}),
        hash,
        account,
        surely:
          deps.sessionOf(site).length > 0
            ? account
            : createHash("sha256").update(`${account} ${hash}`).digest("hex"),
        ...place,
      };
      return { _tag: "signed_in", credential } as const;
    });
  // A site's sign-in as the view and the database say as of the last look,
  // and the browser's failure to read, when its mode reads it.  Pure: no
  // tool, no write, no event.
  const stateOf = (site: string) =>
    Effect.gen(function* () {
      const mode = yield* modeOf(site);
      const sources = candidates(mode);
      const at = yield* now;
      const ask = sources.includes("browser")
        ? (yield* readLate)
          ? { askAgainAt: at + BROWSER_RECHECK, pending: true as const }
          : { askAgainAt: Math.max(at, (browserRead?.at ?? at) + BROWSER_RECHECK) }
        : {};
      let state: SignInState = { _tag: "none", ...ask };
      let unreadable: Unreadable | undefined;
      for (const source of sources) {
        const its = yield* signInOf(site, source);
        if (its._tag === "none") {
          if (its.unreadable !== undefined) unreadable = its.unreadable;
          continue;
        }
        if (its._tag === "expired") {
          if (state._tag === "none")
            state = {
              _tag: "expired",
              source,
              account: its.account,
              ...(its.place === undefined ? {} : { place: its.place }),
              ...ask,
            };
          continue;
        }
        state = its;
        break;
      }
      return {
        state,
        mode,
        ...(unreadable === undefined ? {} : { unreadable }),
      };
    });

  // ---- Looks: the one place the view changes and changes are raised.

  // The working sign-in each site was last seen with (its hash), or none:
  // what "site signed in" compares against; its keys are every site a look
  // has seen, the generic ones a credential was asked for included.
  const seen = new Map<string, string | undefined>();
  // The sites last seen with a read of the browser still to say (`pending`).
  const unsaid = new Set<string>();
  // The state and source each site's record last showed, and since when
  // its notice said the browser can't be read.
  const shown = new Map<string, string>();
  const failed = new Map<string, Micros | undefined>();
  // When the first cookie of each site's working sign-in expires, which
  // the tick looks at again then.
  const expiries = new Map<string, Micros>();
  // What a site's record shows, as a look compares it: the state, its
  // source, and for a signed-in site whose rule names session cookies
  // their hash, so a new value in one, such as another account's sign-in,
  // is a change while the site's other cookies rotate unnoticed.  Its
  // session cookies gone, as on signing out on the site, the site isn't
  // signed in (`stateOf`), which is a change too.
  const tagOf = (site: string, state: SignInState) => {
    if (state._tag === "none") return "none:";
    if (state._tag === "expired") return `expired:${state.source}`;
    const names = deps.sessionOf(site);
    const present = state.credential.cookies.filter((c) => names.includes(c.name));
    return `signed_in:${state.credential.source}:${hashOf(present)}`;
  };
  // Compares a site's state with the one last seen: a new working sign-in
  // is "site signed in"; any other state, source or session is the
  // record's, which a first sight publishes too, since a read before it
  // may have shown less.
  const noticed = (site: string, state: SignInState, failing?: Micros) =>
    hub.changing(
      { type: "signin", key: site },
      Effect.gen(function* () {
        const hash = state._tag === "signed_in" ? state.credential.hash : undefined;
        const tag = tagOf(site, state);
        const had = seen.get(site);
        const was = shown.get(site);
        const wasFailing = failed.get(site);
        const expiry =
          state._tag === "signed_in"
            ? Math.min(
                ...state.credential.cookies.map((c) =>
                  // Whole, as the tick plans its sleep by it.
                  c.expires === undefined ? Infinity : Math.ceil(c.expires * 1_000_000),
                ),
              )
            : Infinity;
        if (expiry === Infinity) expiries.delete(site);
        else expiries.set(site, expiry);
        if (expiry < nextTick) wakeTick();
        if (hash !== undefined && hash !== had) yield* deps.onKey(keyOf(site));
        if (was !== undefined && was !== tag) {
          const at = yield* now;
          yield* sql`INSERT INTO signins_sites (site, changed) VALUES (${site}, ${at})
          ON CONFLICT (site) DO UPDATE SET changed = excluded.changed`.pipe(Effect.orDie);
        }
        // A browser failure beginning or ending changes only the notice.
        const changed =
          was === tag
            ? wasFailing !== failing
            : was !== undefined || state._tag !== "none" || failing !== undefined;
        if (changed) yield* hub.publish({ type: "signin", key: site });
        const works = (t: string | undefined) => t?.startsWith("signed_in:") === true;
        if (works(was) !== works(tag)) yield* deps.onMode(site);
        // Last, so what a failed write left untold the next look tells.
        seen.set(site, hash);
        shown.set(site, tag);
        failed.set(site, failing);
        return changed;
      }),
    );

  // The sites a list of records covers, in its order: every site the rules
  // know, as they order them, then every one a write named, a clear asked or
  // a download asked for (`credential`), never every domain a jar's cookies name
  // (ARCHITECTURE.md, Sign-ins, "Explore hands over its whole jar").  Any
  // other site's record still answers by its key, and a step waiting on
  // one is woken as on any (`seen`).
  const siteKeys = Effect.gen(function* () {
    const rows = yield* sql<{ site: string }>`SELECT site FROM signins_sites
      UNION SELECT site FROM signins_cleared`.pipe(Effect.orDie);
    const named = new Set(deps.sites);
    const others = [...new Set(rows.map((r) => r.site))].filter((site) => !named.has(site));
    return [...deps.sites, ...others.toSorted()];
  });

  // The file's watcher: a change looks at once, as a cron job renewing the
  // file wants; the tick catches what it misses.
  let watched: { file: string; watcher: { close(): void } } | undefined;
  const watchDir = deps.watchDir ?? osWatchDir;
  const scope = yield* Effect.scope;
  yield* Scope.addFinalizer(
    scope,
    Effect.sync(() => watched?.watcher.close()),
  );
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const watchFile = (file: string | undefined) => {
    if (watched?.file === file) return;
    watched?.watcher.close();
    watched = undefined;
    if (file === undefined) return;
    try {
      const dir = path.dirname(file);
      const base = path.basename(file);
      const watcher = watchDir(dir, (name) => {
        if (name === null || name === base) runFork(look(undefined, false));
      });
      watched = { file, watcher };
    } catch {}
  };

  // Takes what a read of the browser `b` gave into the view.
  const takeRead = (b: BrowserSetting, r: BrowserRead) =>
    Effect.gen(function* () {
      const at = yield* now;
      const was = browserRead?.key === browserKey(b) ? browserRead.read : undefined;
      const since = (reason: string) =>
        was?.unreadable?.reason === reason ? was.unreadable.since : at;
      const read: BrowserCookies =
        r._tag === "unreadable"
          ? {
              cookies: [],
              unreadable: {
                browser: b.name,
                reason: r.reason,
                since: since(r.reason),
                ...(r.locked === undefined ? {} : { locked: r.locked }),
                ...(r.flatpak === undefined ? {} : { flatpak: r.flatpak }),
              },
            }
          : {
              cookies: parseCookiesTxt(r.text),
              ...(r.undecrypted === undefined
                ? {}
                : {
                    unreadable: {
                      browser: b.name,
                      reason: r.undecrypted,
                      since: since(r.undecrypted),
                      ...(r.flatpak === undefined ? {} : { flatpak: r.flatpak }),
                    },
                  }),
            };
      browserRead = { key: browserKey(b), at, read };
    });
  // Reads the browser `b`, or waits for the read of it under way: whether
  // the view holds what it gave, false when it takes longer than a look waits.
  const readBrowser = (b: BrowserSetting) =>
    Effect.gen(function* () {
      const at = yield* now;
      const key = browserKey(b);
      let run = readings.get(key);
      if (run === undefined) {
        const mine: Reading = {
          until: at + BROWSER_WAIT,
          done: Deferred.makeUnsafe<void>(),
          late: false,
          owed: false,
        };
        run = mine;
        readings.set(key, mine);
        yield* deps.readBrowser(b).pipe(
          Effect.catchCause((c) =>
            Cause.hasInterruptsOnly(c)
              ? Effect.interrupt
              : Effect.as(Effect.logWarning(`reading ${b.name}'s cookies`, c), {
                  _tag: "unreadable" as const,
                  reason: `${b.name} couldn't be read`,
                }),
          ),
          Effect.flatMap((r) =>
            Effect.gen(function* () {
              const chosen = yield* setting(settings.browser);
              if (chosen !== undefined && browserKey(chosen) === key) yield* takeRead(b, r);
            }),
          ),
          Effect.ensuring(
            Effect.suspend(() => {
              readings.delete(key);
              return Deferred.succeed(mine.done, undefined);
            }),
          ),
          Effect.andThen(
            Effect.suspend(() => (mine.owed ? look(undefined, false, true) : Effect.void)),
          ),
          Effect.forkIn(scope),
        );
      }
      const waited = run;
      if (!waited.late) {
        const wait = Math.min(BROWSER_WAIT, Math.max(0, waited.until - at));
        yield* Deferred.await(waited.done).pipe(
          Effect.timeoutOption(Duration.micros(BigInt(wait))),
          Effect.onInterrupt(() => Effect.sync(() => void (waited.owed = true))),
        );
      }
      if (readings.get(key) !== waited) return true;
      waited.late = true;
      waited.owed = true;
      return false;
    });

  // Looks at the outside sources for `site`, or for every site, and raises
  // what changed: the file's stat always, the browser only where `browser`
  // allows and a site in scope reads it and the last read no longer
  // answers.  Every site is compared when the scope is all, `all` says a
  // pushed jar changed, or the file or the browser read changed; else the
  // site alone.  One look at a time, so two never run the same read or race
  // on what was seen.
  const looks = Semaphore.makeUnsafe(1);
  const look = (
    site: string | undefined,
    browser: boolean,
    all = false,
  ): Effect.Effect<Set<string>> =>
    Effect.gen(function* () {
      lookedAt = yield* now;
      const file = yield* setting(settings.cookiesFile);
      const nextFile = file === undefined ? undefined : yield* fileNow(file);
      // Watched once its drive answered, since setting a watch up waits on it.
      if (nextFile?.stamp !== "offline") watchFile(file);
      let changed = all || nextFile !== fileView;
      fileView = nextFile;
      if (browser && (yield* browserStale)) {
        const inScope = site === undefined ? yield* siteKeys : [site];
        const reads = yield* Effect.forEach(inScope, readsBrowser);
        const b = yield* setting(settings.browser);
        if (b !== undefined && reads.includes(true)) {
          if (yield* readBrowser(b)) changed = true;
        }
      }
      const compared =
        site === undefined || changed
          ? [
              ...new Set([
                ...(yield* siteKeys),
                ...seen.keys(),
                ...(site === undefined ? [] : [site]),
              ]),
            ]
          : [site];
      // The sites whose records it published.
      const published = new Set<string>();
      for (const s of compared) {
        const { state, unreadable } = yield* stateOf(s);
        if (yield* noticed(s, state, unreadable?.since)) published.add(s);
        // One that brought some is raised above.
        if (state._tag !== "signed_in" && state.pending === true) unsaid.add(s);
        else if (unsaid.delete(s) && state._tag !== "signed_in") yield* deps.onKey(saidKey(s));
      }
      return published;
    }).pipe(
      // What a look reads may move any site's record; it logs each it moved.
      (look) => hub.changing({ type: "signin" }, look),
      looks.withPermits(1),
    );
  // The sets open watches cover (their `where`s): a browser tells no one
  // it changed, so while one covers a site whose mode reads it, the tick
  // reads it each minute, and a sign-in made there reaches the watch.
  const watches = new Set<Obj>();
  // The site key a typed one names: Sites' canonical key, else as typed.
  // Every key that comes in goes through it.
  const canon = (k: string) => deps.keyOf(k) ?? k;
  const idsOf = (where: Obj) => (where["ids"] as ReadonlyArray<string> | undefined)?.map(canon);
  const watchedReadsBrowser = Effect.gen(function* () {
    for (const where of watches) {
      const sites = idsOf(where) ?? (yield* siteKeys);
      for (const site of sites) if (yield* readsBrowser(site)) return true;
    }
    return false;
  });
  // The tick looks at every site as the core starts, so the view holds the
  // file and each sign-in's expiries from the start; then as the first
  // cookie of a working sign-in expires, so the change is raised as it
  // happens, and each minute while a file is set or a watch covers a site
  // whose mode reads the browser.  Between looks it sleeps
  // until the next, or until a setting changes or a sooner expiry is seen
  // (`wakeTick`).
  let nextTick = Infinity;
  let started = false;
  let woken = Deferred.makeUnsafe<void>();
  const wakeTick = () => {
    const was = woken;
    woken = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(was, Exit.void);
  };
  const tick = Effect.gen(function* () {
    const wake = woken;
    const at = yield* now;
    // Woken only to plan its sleep again, as by a sooner expiry, it looks
    // only when a look is due.
    if (!started || at >= nextTick) yield* look(undefined, yield* watchedReadsBrowser);
    started = true;
    // Planned from what holds once the look is done, so a watch opened
    // while it ran is in the plan: its browser read comes a minute after
    // the look began.
    const file = yield* setting(settings.cookiesFile);
    const browser = yield* watchedReadsBrowser;
    nextTick = Math.min(
      file === undefined && !browser ? Infinity : at + TICK,
      ...expiries.values(),
    );
    if (nextTick === Infinity) return yield* Deferred.await(wake);
    yield* Effect.raceFirst(
      Effect.sleep(Duration.micros(BigInt(Math.max(0, nextTick - (yield* now))))),
      Deferred.await(wake),
    );
  });
  // Whether the extension may push a site's cookies.
  const extensionReaches = (site: string) =>
    deps.takesSignIn(site) && domainsOf(hostsOf(site)) !== undefined;
  // Tells that a site reads another source (`modeOf`), once a look has read it there.
  const modeMoved = (site: string) => Effect.andThen(deps.onKey(keyOf(site)), deps.onMode(site));
  // A newer Arroxy may call a site by another key, as one a rule names by now:
  // what the extension gave goes with it where it is clear whose it is, and its
  // cookies are erased where not, as where two sites became one.
  const keysMoved = Effect.gen(function* () {
    const all = yield* given.sites;
    for (const site of all) {
      const to = canon(site);
      if (to === site && extensionReaches(site)) continue;
      const its = (yield* given.held(site))!;
      const cookies = its.cookies.filter((c) => sentFor(c, hostsOf(to)));
      const isAlone = !all.some((x) => x !== site && canon(x) === to);
      const isClear = isAlone && (cookies.length > 0 || its.cookies.length === 0);
      // Held all the same, by no one: that was the person's choice.
      const nobodys = { place: "", pressed: its.pressed, cookies: [] };
      if (extensionReaches(to) && !all.includes(to))
        yield* given.keep(to, isClear ? { ...its, cookies } : nobodys);
      yield* given.drop(site);
    }
  });
  yield* keysMoved;
  // The file is looked at before Sign-ins answers anything, so a record
  // read at the start shows it; the browser, which a tool reads, waits for
  // the tick.
  yield* look(undefined, false);
  // A look that fails, as when a full disk refuses its write, ends alone:
  // the next comes a TICK later.
  const ticking = Effect.catchCause(tick, (c) =>
    Cause.hasInterruptsOnly(c)
      ? Effect.interrupt
      : Effect.andThen(
          Effect.logWarning("looking at the sign-ins", c),
          Effect.sleep(Duration.micros(BigInt(TICK))),
        ),
  );
  yield* Effect.forkScoped(Effect.forever(ticking));

  // ---- The browser profiles on this computer, which the `browser`
  // setting's record offers as picks (ARCHITECTURE.md, Sign-ins, "The
  // `browser` setting offers"): looked at as the core starts and again,
  // in the background, behind a read once the last look is
  // `PROFILES_FRESH` old, the record published when what it finds changes.
  // A look reads only folders and two files (`browserProfiles`).  Why: it
  // runs no tool and opens no key store, so it costs a read nothing.  One
  // look runs at a time: a look may take longer than `PROFILES_FRESH`, and
  // a second one could land an older answer last.
  let profiles: ReadonlyArray<BrowserProfile> = [];
  let profilesAt = yield* now;
  let looking = true;
  let looked = false;
  const lookAtProfiles = Effect.gen(function* () {
    const found = yield* deps.browsers;
    if (JSON.stringify(found) === JSON.stringify(profiles)) return;
    profiles = found;
    if (looked) yield* hub.publish({ type: "setting", key: "browser" });
  }).pipe(
    // A first look a stop interrupts ended nothing a client should see.
    Effect.onExit((exit) =>
      Effect.suspend(() => {
        looking = false;
        if (looked || Exit.hasInterrupts(exit)) return Effect.void;
        looked = true;
        return hub.publish({ type: "setting", key: "browser" });
      }),
    ),
  );
  yield* Effect.forkScoped(lookAtProfiles);
  // The `browser` setting set to `p`, a pick on the core's own computer
  // alone (`ownComputerOnly`), sent with the setting's `revision`, so a
  // pick read before another changed it is skipped.
  const useBrowser = (p: BrowserProfile, revision: number) => {
    const [code, params] =
      p.profile === undefined
        ? (["use_browser", { browser: p.browser }] as const)
        : ([
            "use_browser_profile",
            { browser: p.browser, profile: p.profile, label: p.label ?? p.profile },
          ] as const);
    return {
      code,
      params,
      message: english(actions[code], params),
      call: {
        _tag: "edit",
        batch: [
          {
            ref: { _tag: "setting", key: "browser" },
            revision: String(revision),
            patch: {
              value: {
                name: p.browser,
                ...(p.profile === undefined ? {} : { profile: p.profile }),
              },
            },
          },
        ],
      },
    };
  };

  // The ways in beside every sign-in prompt that need no Explore
  // (contract `pick_cookies_file`, `sign_in_in_window`): a cookies.txt
  // file for the site, picked into the `cookies_file` setting while none
  // is set or the site reads the one set, which then replaces it, else
  // the site pointed at the one set; and the site's sign-in in Arroxy's
  // window.  None for a site whose sign-in is Off, which the person turned
  // off.  The file's are the own computer's alone (`ownComputerOnly`).
  // Whether a pick of `mode` for the site lets go of a sign-in of the browser
  // extension's, one that no browser has any more included: what the person chose
  // there, and would have to choose there again.
  const letsGo = (typed: string, mode: Mode | null) =>
    Effect.gen(function* () {
      const site = canon(typed);
      if (mode === "extension" || (yield* given.held(site)) === undefined) return false;
      return mode !== (yield* ownModeOf(site));
    });
  const offersOf = (typed: string) =>
    Effect.map(waysInOf(typed), (w) => (w === undefined ? [] : [w.cookiesFile, w.inWindow]));
  const waysInOf = (typed: string) =>
    Effect.gen(function* () {
      const site = canon(typed);
      const mode = yield* modeOf(site);
      if (mode === "off") return undefined;
      const fileMode = { ref: { _tag: "signin", site }, patch: { mode: "file" } };
      const lets = yield* letsGo(site, "file");
      const its = (batch: ReadonlyArray<Obj>) => {
        const call = { _tag: "edit", batch };
        const lettingGo = new Set(lets ? [batch.indexOf(fileMode)] : []);
        return { ...deletesMark(call, { lettingGo }), call };
      };
      const file = yield* setting(settings.cookiesFile);
      const cookiesFile =
        file === undefined || candidates(mode).includes("file")
          ? {
              code: "pick_cookies_file",
              message: actions.pick_cookies_file.message,
              ...its([{ ref: { _tag: "setting", key: "cookies_file" }, patch: {} }, fileMode]),
              slots: [{ at: ["batch", 0, "patch", "value"], need: "file" }],
            }
          : {
              code: "use_cookies_file",
              message: actions.use_cookies_file.message,
              ...its([fileMode]),
            };
      return {
        cookiesFile,
        inWindow: {
          code: "sign_in_in_window",
          params: { site },
          message: english(actions.sign_in_in_window, { site }),
        },
      };
    });

  // ---- What the browser extension asks and is told (contract, extension.ts).

  const freshen = (site: string): Effect.Effect<Micros | Heard> =>
    Effect.flatMap(stateOf(site), ({ state, mode }) =>
      mode === "extension"
        ? given.ask(site, state._tag !== "signed_in")
        : Effect.succeed("fresh" as const),
    );
  // Hears which browser a call is from.  Where two go by its name, all that name
  // gave goes; answers whether it is such a name, which says of nothing where it is from.
  const meets = (by: ExtensionSpeaks) =>
    Effect.gen(function* () {
      const two = yield* given.meets(by);
      if (two.length > 0)
        yield* hub.changing(
          { type: "signin" },
          Effect.gen(function* () {
            const gone = yield* given.forget(two).pipe(jars.withPermits(1));
            for (const site of gone) {
              yield* publishRest([site], yield* look(site, true));
              yield* modeMoved(site);
            }
          }),
        );
      return by.places.some(given.isNobodys);
    });
  const forExtension = (typed: string, by: ExtensionAsks) =>
    Effect.gen(function* () {
      const site = canon(typed);
      const was = by.ids.find((id) => id !== site && canon(id) === site);
      const domains = domainsOf(hostsOf(site));
      if (domains === undefined || !deps.takesSignIn(site)) return undefined;
      const twin = given.twinOf(by.places, by.life);
      const about = {
        domains,
        ...(deps.sessionOf(site).length === 0 ? { unsure: true as const } : {}),
        ...(was === undefined ? {} : { was }),
        ...(twin === undefined ? {} : { twin }),
      };
      const its = yield* given.held(site);
      if (its === undefined || !by.places.includes(its.place)) return about;
      const { state, mode } = yield* stateOf(site);
      return {
        ...about,
        state:
          mode !== "extension"
            ? ("unread" as const)
            : state._tag === "signed_in"
              ? ("kept" as const)
              : ("signed_out" as const),
        ...((yield* given.wanted(site)) ? { wanted: true as const } : {}),
      };
    });

  // ---- Records.

  // A failure to read the browser, or to read all its cookies, is one
  // notice, on every record whose site reads it and isn't signed in by it,
  // from the read that began it until a read says no reason or another,
  // named by its code and when it began: a browser the Flatpak doesn't
  // share, with what to share, and the keyring's own words where that is
  // missing (ARCHITECTURE.md, Sign-ins, "Inside the Flatpak"); one yt-dlp
  // can't read on Windows; else yt-dlp's reason.  `dismiss` on any of them
  // hides it on all until another begins.  Both
  // live only in memory, as the reads do, so a restart shows a failure
  // again.
  const unreadableCode = (u: Unreadable) =>
    u.flatpak?.share !== undefined
      ? u.flatpak.share.keyring
        ? "browser_keyring_not_shared"
        : "browser_not_shared"
      : u.locked === undefined
        ? "browser_unreadable"
        : "browser_locked";
  const unreadableId = (u: Unreadable) => `${unreadableCode(u)}:${u.since}`;
  let dismissed: string | undefined;

  // A site's state as a read shows it: what the last look raised, with a
  // look started in the background where its mode reads the browser and
  // the last read no longer answers.
  const shownOf = (site: string) =>
    Effect.gen(function* () {
      const s = yield* stateOf(site);
      if (candidates(s.mode).includes("browser") && (yield* browserStale))
        runFork(look(site, true));
      return s;
    });
  // Whether a record passes a `where`'s state, source and owner.
  const matches = (where: Obj, r: Obj) => {
    const has = (k: string, v: unknown) =>
      where[k] === undefined || (where[k] as ReadonlyArray<string>).includes(String(v));
    return (
      has("managedBy", r["managedBy"]) && has("state", r["state"]) && has("source", r["source"])
    );
  };
  // Where a sign-in in `state`, or else its `mode`, comes from.
  const fixSourceFrom = (state: SignInState, mode: Mode): Effect.Effect<FixSource> =>
    Effect.gen(function* () {
      const source: Source | undefined =
        state._tag === "signed_in"
          ? state.credential.source
          : state._tag === "expired"
            ? state.source
            : candidates(mode)[0];
      if (source === "file" || source === "extension") return { _tag: source } as const;
      if (source !== "browser") return { _tag: "explore" } as const;
      const b = yield* setting(settings.browser);
      return {
        _tag: "browser",
        ...(b === undefined ? {} : { browser: b.name }),
        ...(b?.profile === undefined ? {} : { profile: b.profile }),
      } as const;
    });
  // A record as the view shows it, its state read through `shownOf`.
  const recordOf = (typed: string) =>
    Effect.gen(function* () {
      const site = canon(typed);
      const row = yield* rowOf(site);
      const { state, mode, unreadable } = yield* shownOf(site);
      const source =
        state._tag === "signed_in"
          ? state.credential.source
          : state._tag === "expired"
            ? state.source
            : undefined;
      const spec: Record<string, unknown> = {};
      if (mode === "extension") spec["mode"] = mode;
      else if (row?.mode != null) spec["mode"] = row.mode;
      if (row?.use != null) spec["use"] = row.use;
      const notice = unreadable === undefined ? undefined : unreadableId(unreadable);
      const clearing = yield* clearingOf(site);
      const ref = { _tag: "signin", site };
      const pushed = PUSHED.some((p) => p === source);
      const maybeVisit = state._tag === "signed_in" && deps.sessionOf(site).length === 0;
      const waysIn = yield* waysInOf(site);
      // The way in, which follows where the site's sign-in comes from:
      // only an Explore one opens Explore, at the page the site's
      // rule names.  `explore`: the way past a browser that can't be read,
      // which is Explore's whatever the site reads now.
      const here = yield* fixSourceFrom(state, mode);
      const signIn = (code: "sign_in" | "sign_in_other_account", from: FixSource = here) => {
        const other =
          code === "sign_in_other_account" && from._tag === "explore"
            ? deps.otherAccountOf(site)
            : undefined;
        return {
          code,
          params:
            from._tag === "explore"
              ? { site, page: deps.pageOf(site), source: from, ...other }
              : { site, source: from },
          message:
            english(actions[code], { site }) +
            fixWords(from) +
            (other === undefined ? "" : clearsWords(other.account)),
        };
      };
      const dismiss = {
        code: "dismiss",
        message: actions.dismiss.message,
        call: { _tag: "edit", batch: [{ ref, patch: { dismiss: [notice] } }] },
      };
      // The ways past a browser Arroxy can't read on Windows, or
      // that the Flatpak doesn't share: Explore; each Firefox
      // profile yt-dlp on Windows would find, the own computer's alone
      // (`ownComputerOnly`).  A cookies.txt file is the record's own offer
      // (`waysInOf`), which a site whose mode reads the browser always has,
      // so it isn't offered twice.
      const waysPast = (firefox: ReadonlyArray<BrowserProfile>) =>
        Effect.gen(function* () {
          const revision = yield* setting(settings.browserRevision);
          return [
            signIn("sign_in", { _tag: "explore" }),
            ...firefox.map((p) => useBrowser(p, revision)),
            dismiss,
          ];
        });
      const share = unreadable?.flatpak?.share;
      const shownNotices =
        unreadable === undefined || notice === dismissed
          ? []
          : [
              {
                code: unreadableCode(unreadable),
                params:
                  share !== undefined
                    ? { browser: unreadable.browser, files: share.files, command: share.command }
                    : unreadable.locked === undefined
                      ? { browser: unreadable.browser, reason: unreadable.reason }
                      : { browser: unreadable.browser },
                message: english(notices[unreadableCode(unreadable)], {
                  browser: unreadable.browser,
                  ...(share === undefined
                    ? {}
                    : { files: share.files.join(", "), command: share.command }),
                }),
                id: notice,
                cause: "sign_in",
                at: rfc3339(unreadable.since),
                // Inside the Flatpak, a browser it shares that still fails
                // gets the same ways past as one it doesn't.
                actions:
                  unreadable.locked !== undefined
                    ? yield* waysPast(unreadable.locked.firefox)
                    : unreadable.flatpak !== undefined
                      ? yield* waysPast([])
                      : [dismiss],
              },
            ];
      return {
        _tag: "signin",
        ref: { _tag: "signin", site },
        revision: String(row?.revision ?? 0),
        message: english(
          {
            message:
              state._tag === "signed_in"
                ? maybeVisit
                  ? "Cookies for {site}, from a sign-in or only a visit"
                  : "Signed in to {site}"
                : state._tag === "expired"
                  ? "{site} signed Arroxy out"
                  : "Not signed in to {site}",
          },
          { site },
        ),
        notices: shownNotices,
        // The ways in, and the way out of what a pushed source signed in;
        // none for a site no cookie signs in, which has no mode to pick.
        actions: !deps.takesSignIn(site)
          ? []
          : [
              // Cookies that may be a visit's alone name no account to leave.
              signIn(
                state._tag === "signed_in" && !maybeVisit ? "sign_in_other_account" : "sign_in",
              ),
              ...(waysIn === undefined ? [] : [waysIn.cookiesFile, waysIn.inWindow]),
              ...(pushed
                ? [
                    (() => {
                      const call = { _tag: "remove", batch: [{ ref }] };
                      return {
                        code: "remove",
                        message: actions.remove.message,
                        ...deletesMark(call),
                        call,
                      };
                    })(),
                  ]
                : []),
            ],
        spec,
        hosts: [...hostsOf(site)],
        state: state._tag,
        ...(source === undefined ? {} : { source }),
        ...(maybeVisit ? { maybeVisit: true } : {}),
        modes: !deps.takesSignIn(site)
          ? []
          : extensionReaches(site)
            ? MODES
            : MODES.filter((m) => m !== "extension"),
        ...(row?.changed == null ? {} : { changed: rfc3339(row.changed) }),
        ...(clearing.length === 0 ? {} : { clearing }),
      };
    });

  // ---- Writes: one sign-in's mode and start, a source's push, a removal.

  // Files a push of Explore's into its jar: its cookies for `hosts`, or all of
  // them with no `hosts`, replace the jar's for those hosts, expired ones
  // dropped.  Its cookies for a site a clear is pending for (among
  // `sites`, or any with no `sites`) aren't kept: the site is `refused`
  // with those cookies, for Explore to remove, until a push carrying none of
  // them `ended` the clear.  A dry run writes nothing.  Every change to a jar
  // and its clears holds `jars` from its read to its store, so a removal
  // never lands between a push's read and its store, to come back with it.
  const jars = Semaphore.makeUnsafe(1);
  interface Refused {
    readonly site: string;
    readonly cookies: ReadonlyArray<{ name: string; domain: string; path: string }>;
  }
  const pushInto = (
    push: Push,
    scope: { readonly hosts?: ReadonlyArray<string>; readonly sites?: ReadonlyArray<string> },
    dryRun: boolean,
  ) =>
    Effect.gen(function* () {
      const at = yield* now;
      const { hosts, sites } = scope;
      let incoming = push.cookies
        .map(fromWire)
        .filter((c) => (hosts === undefined || forHosts(c, hosts)) && unexpired(c, at));
      const refused: Array<Refused> = [];
      const ended: Array<string> = [];
      for (const { site } of yield* sql<{ site: string }>`SELECT site FROM signins_cleared
          WHERE source = ${push.source} ORDER BY site`.pipe(Effect.orDie)) {
        if (sites !== undefined && !sites.includes(site)) continue;
        const h = hostsOf(site);
        const theirs = incoming.filter((c) => forHosts(c, h));
        if (theirs.length === 0) ended.push(site);
        else {
          incoming = incoming.filter((c) => !forHosts(c, h));
          refused.push({
            site,
            cookies: theirs.map(({ name, domain, path }) => ({ name, domain, path })),
          });
        }
      }
      if (dryRun) return { refused, ended };
      for (const site of ended)
        yield* sql`DELETE FROM signins_cleared WHERE site = ${site} AND source = ${push.source}`.pipe(
          Effect.orDie,
        );
      const jar = yield* jarOf(push.source);
      const userAgent = push.userAgent ?? jar.userAgent;
      const store = storeJar(push.source, {
        cookies: [
          ...(hosts === undefined ? [] : jar.cookies.filter((c) => !forHosts(c, hosts))),
          ...incoming,
        ],
        ...(userAgent === undefined ? {} : { userAgent }),
      });
      // One gone was signed out of, cleared in Explore or ran out, and a
      // session's with a new value is another sign-in's.
      const session = new Set(deps.sites.flatMap(deps.sessionOf));
      const named = (c: Cookie) =>
        JSON.stringify([c.domain, c.path, c.name, ...(session.has(c.name) ? [c.value] : [])]);
      const kept = new Set(incoming.map(named));
      yield* jar.cookies.some(
        (c) => !kept.has(named(c)) && (hosts === undefined || forHosts(c, hosts)),
      )
        ? deps.erasing(store)
        : store;
      return { refused, ended };
    }).pipe(jars.withPermits(1));
  // Drops what every pushing source gave for a site.  Where Explore held some, a
  // clear stays pending for the site (`pushInto`), so its next push can't bring
  // them back before it clears them itself; of the extension's, none comes back
  // but by a press of the person's (`pushFrom`).  Returns whether any source
  // held some and whether the record says something new.
  const clearSite = (site: string, dryRun: boolean) =>
    Effect.gen(function* () {
      const h = hostsOf(site);
      const extension = (yield* given.held(site)) !== undefined;
      if (extension && !dryRun) yield* given.drop(site);
      const jar = yield* jarOf("explore");
      const left = jar.cookies.filter((c) => !forHosts(c, h));
      const explore = left.length !== jar.cookies.length;
      if (explore && !dryRun)
        // The jar and Explore's mark go together, or a crash between them
        // leaves a cleared jar Explore's next push fills back up.
        yield* Effect.gen(function* () {
          yield* storeJar("explore", { ...jar, cookies: left });
          const at = yield* now;
          yield* sql`INSERT INTO signins_cleared (site, source, at) VALUES (${site}, 'explore', ${at})
            ON CONFLICT (site, source) DO UPDATE SET at = excluded.at`.pipe(Effect.orDie);
        }).pipe(sql.withTransaction, Effect.orDie, deps.erasing);
      return { held: explore || extension, marked: explore || extension, moved: extension };
    }).pipe(jars.withPermits(1));
  const clearedHere = (skip: SkipOf, refused: ReadonlyArray<Refused>) =>
    refused.map((r) =>
      skip(["patch", "push"], "cleared_here", { site: r.site, cookies: r.cookies }),
    );
  // Publishes the records a look left alone among `sites`, whose pending
  // clears changed.
  const publishRest = (sites: Iterable<string>, published: ReadonlySet<string>) =>
    Effect.forEach(
      new Set(sites),
      (s) => (published.has(s) ? Effect.void : hub.publish({ type: "signin", key: s })),
      { discard: true },
    );

  // A report as `edit` sends it for one record.
  const report = (
    site: string,
    outcome: "changed" | "unchanged" | "refused",
    revision: number,
    changed: ReadonlyArray<ReadonlyArray<string>> = [],
    skipped: ReadonlyArray<Obj> = [],
  ) => ({
    ref: { _tag: "signin", site },
    revision: String(revision),
    outcome,
    changed,
    skipped,
    notices: [],
  });
  const write = (
    typed: string,
    patch: Obj,
    revision: string | undefined,
    dryRun: boolean,
    skip: SkipOf,
    // From the core's own computer and a client a person uses there: neither
    // a paired device nor an AI agent over MCP.
    byPersonHere: boolean,
  ) =>
    // A changed record is logged after the look below; until then it reads
    // as changing.
    Effect.suspend(() => {
      // A write goes under the site key the typed one names.
      const site = canon(typed);
      return hub.changing(
        { type: "signin", key: site },
        Effect.gen(function* () {
          const row = yield* rowOf(site);
          const rev = row?.revision ?? 0;
          // A key Sites names, or one a write, a clear or a download already
          // listed (`siteKeys`, which keeps a single-label host writable once
          // named); anything else is a typo, refused with the nearest keys.
          const keys = yield* siteKeys;
          if (deps.keyOf(typed) === undefined && !keys.includes(site)) {
            const near = nearest(keys, site).map((s) => ({ _tag: "signin", site: s }));
            return report(site, "refused", 0, [], [{ ...skip([], "not_found"), nearest: near }]);
          }
          const skipped: Array<Obj> = [];
          // Configuration as code isn't built.
          if (patch["adopt"] !== undefined) skipped.push(skip(["patch", "adopt"], "not_built"));
          const changed: Array<ReadonlyArray<string>> = [];
          // A notice this record carries, hidden: never a choice, so it lands
          // as it comes, as a push does.
          const dismiss = patch["dismiss"] as ReadonlyArray<string> | undefined;
          const failing = (yield* stateOf(site)).unreadable;
          const hides =
            dismiss !== undefined &&
            failing !== undefined &&
            dismiss.includes(unreadableId(failing)) &&
            dismissed !== unreadableId(failing);
          if (hides) changed.push(["dismiss"]);
          let mode = patch["mode"] === undefined ? undefined : (patch["mode"] as Mode | null);
          // Only a person at the core's own computer points a site at the
          // browser; turning it off is anyone's (ARCHITECTURE.md, Sign-ins,
          // "Only a person at the core's own computer").
          if (mode === "browser" && row?.mode !== "browser" && !byPersonHere) {
            skipped.push(
              skip(["patch", "mode"], "this_device_only", {
                command: commandLine(["arroxy", "signin", "set", site, "--mode", "browser"]),
              }),
            );
            mode = undefined;
          }
          let use = patch["use"] === undefined ? undefined : (patch["use"] as Use | null);
          // While a place of the extension's holds the site, its record says so, and
          // any other pick, though it be the site's own from before, lets go of it.
          const lets = mode !== undefined && (yield* letsGo(site, mode));
          if (mode !== undefined && mode !== (yield* ownModeOf(site))) changed.push(["mode"]);
          else mode = undefined;
          if (use !== undefined && use !== (row?.use ?? null)) changed.push(["use"]);
          let push = patch["push"] as Push | undefined;
          // A site that takes no sign-in takes none to set up: Off, or a
          // mode left unset, is all a person may choose for it.
          if (!deps.takesSignIn(site)) {
            const refuse = (field: string) =>
              skipped.push(skip(["patch", field], "token_sign_in_not_supported_yet", { site }));
            if (mode !== undefined && mode !== null && mode !== "off") {
              refuse("mode");
              mode = undefined;
            }
            if (use !== undefined && use !== null && use !== "needed") {
              refuse("use");
              use = undefined;
            }
            if (push !== undefined) {
              refuse("push");
              push = undefined;
            }
          }
          if (push !== undefined && !mayPush(push)) {
            skipped.push(skip(["patch", "push"], "not_settable"));
            push = undefined;
          }
          // A push lands as it comes: what a source holds is its own, never
          // a choice another client could have changed since.
          if (push !== undefined) changed.push(["push"]);
          if (changed.length === 0)
            return report(site, skipped.length > 0 ? "refused" : "unchanged", rev, [], skipped);
          const specChanged = changed.some((c) => c[0] !== "push" && c[0] !== "dismiss");
          if (specChanged && revision !== undefined && revision !== String(rev))
            return report(site, "refused", rev, [], [...skipped, skip([], "changed_since")]);
          // A one-site push is a push to the set of that site.
          const filed =
            push === undefined
              ? undefined
              : yield* pushInto(push, { hosts: hostsOf(site), sites: [site] }, dryRun);
          skipped.push(...clearedHere(skip, filed?.refused ?? []));
          if (dryRun) return report(site, "changed", rev, changed, skipped);
          // A write naming a site no rule names lists it (`siteKeys`).
          if (!deps.sites.includes(site))
            yield* sql`INSERT INTO signins_sites (site) VALUES (${site})
            ON CONFLICT (site) DO NOTHING`.pipe(Effect.orDie);
          const next = specChanged ? rev + 1 : rev;
          if (specChanged) {
            const m = mode === undefined ? (row?.mode ?? null) : mode;
            const u = use === undefined ? (row?.use ?? null) : use;
            yield* sql`INSERT INTO signins_sites (site, mode, use, revision)
          VALUES (${site}, ${m}, ${u}, ${next})
          ON CONFLICT (site) DO UPDATE SET mode = excluded.mode,
            use = excluded.use, revision = excluded.revision`.pipe(Effect.orDie);
          }
          // Turning the site's own sign-in Off clears what was pushed, as a
          // removal does, or Explore's next push would bring it back on Auto;
          // the global sign_in_mode Off, a switch for downloads turned back
          // on with every sign-in as it was, clears nothing
          // (ARCHITECTURE.md, Sign-ins, "Explore hands over its whole jar").
          const cleared =
            mode === "off" && changed.some((c) => c[0] === "mode")
              ? yield* clearSite(site, false)
              : { held: false, marked: false };
          if (lets) yield* given.drop(site).pipe(jars.withPermits(1));
          if (hides) dismissed = unreadableId(failing!);
          // A record the look published isn't published again.  A jar holds
          // other sites' cookies too, so every site is compared after one
          // changed.
          const before = seen.get(site);
          const published = yield* look(site, true, push !== undefined || cleared.held);
          // A changed mode or use wakes the steps waiting for the site's
          // sign-in, unless the look already did for a new one: one that
          // waited while it was Off asks again, and one that waited because
          // signed-in downloads were chosen goes out signed out.
          const hash = seen.get(site);
          if (
            changed.some((c) => c[0] === "mode" || c[0] === "use") &&
            (hash === undefined || hash === before)
          )
            yield* deps.onKey(keyOf(site));
          yield* publishRest(
            [...(specChanged || hides || cleared.marked ? [site] : []), ...(filed?.ended ?? [])],
            published,
          );
          if (changed.some((c) => c[0] === "mode" || c[0] === "use")) yield* deps.onMode(site);
          // A dismissed failure leaves every record that showed it.
          if (hides)
            for (const [other, since] of failed)
              if (other !== site && since === failing!.since)
                yield* hub.publish({ type: "signin", key: other });
          return report(site, "changed", next, changed, skipped);
        }),
      );
    });

  // Whether a write may push as that source: the extension's go in by a way of
  // their own (`pushFrom`).
  const mayPush = (push: Push) => push.source !== "extension";

  // A push of the browser extension's for one site.  One the person just
  // pressed for (`pressed`) turns the site on in its place, whatever place held
  // it; any other is that place's answer to being asked (`freshen`), which has no
  // cookies where the browser is signed out, or its way out (`stop`).  From a
  // place that holds the site no more, as after the person removed the sign-in
  // here or pressed for it elsewhere, it is skipped `not_held`, and so is one that
  // comes after a later one of its place.
  const pushFrom = (typed: string, push: PlacePush, skip: SkipOf) => {
    const site = canon(typed);
    return hub.changing(
      { type: "signin", key: site },
      Effect.gen(function* () {
        const row = yield* rowOf(site);
        const said = (outcome: "changed" | "unchanged" | "refused", code?: string) =>
          report(
            site,
            outcome,
            row?.revision ?? 0,
            outcome === "changed" ? [["push"]] : [],
            code === undefined ? [] : [skip(["patch", "push"], code)],
          );
        if (!extensionReaches(site))
          return said("refused", push.stop === true ? "not_held" : "not_settable");
        const isStop = push.stop === true;
        const pressed = push.pressed === true && !isStop && push.cookies.length > 0;
        const did = yield* Effect.gen(function* () {
          const its = yield* given.held(site);
          const isLate = !given.isLatest(site, push.place, push.order);
          // One that waited as its browser's name was forgotten gives the site back all the same.
          if (isStop && !isLate && given.lostFrom(site) === push.place) {
            yield* given.drop(site);
            return { moved: true };
          }
          if (isLate || given.isNobodys(push.place) || (its?.place !== push.place && !pressed))
            return "not_held" as const;
          if (isStop) {
            yield* given.drop(site);
            return { moved: true };
          }
          // One nobody waits for would tell Arroxy whenever the site is used.
          if (!pressed && !(yield* given.wanted(site))) return undefined;
          const at = yield* now;
          const hosts = hostsOf(site);
          const cookies = push.cookies
            .map(fromWire)
            .filter((c) => sentFor(c, hosts) && unexpired(c, at));
          if (pressed) {
            // What would sign no one in takes the site from no one.
            if ((yield* modeOf(site)) === "off") return "sign_in_unread" as const;
            const isOut =
              (yield* expiredHash(site, "extension")) === hashOf(scoped(cookies, hosts, -Infinity));
            if (isOut || !signsIn(site, cookies)) return "not_signed_in" as const;
          }
          yield* given.keep(site, {
            place: push.place,
            pressed: pressed || its === undefined ? given.newPress() : its.pressed,
            cookies,
            ...(push.userAgent === undefined ? {} : { userAgent: push.userAgent }),
          });
          return { moved: its === undefined };
        }).pipe(jars.withPermits(1));
        if (typeof did === "string") return said("refused", did);
        if (did === undefined) return said("unchanged");
        // A push naming a site no rule names lists it (`siteKeys`).
        if (!deps.sites.includes(site))
          yield* sql`INSERT INTO signins_sites (site) VALUES (${site})
            ON CONFLICT (site) DO NOTHING`.pipe(Effect.orDie);
        const published = yield* look(site, true);
        yield* deps.onKey(pushedKey(site));
        yield* publishRest([site], published);
        if (did.moved) yield* modeMoved(site);
        return said("changed");
      }),
    );
  };

  // A push to the set of sign-ins `where` names: its `ids`, or with none
  // the whole jar, as Explore hands it over (ARCHITECTURE.md, Sign-ins,
  // "Explore hands over its whole jar").  It replaces the source's cookies
  // for the set's hosts, every host for the whole jar; a site a clear is
  // pending for is skipped `cleared_here` (`pushInto`).  One report for the
  // set, `changed` whatever it held, since a push lands as it comes.
  const pushSet = (where: Obj, push: Push, dryRun: boolean, skip: SkipOf) =>
    hub.changing(
      { type: "signin" },
      Effect.gen(function* () {
        if (!mayPush(push))
          return {
            ref: { _tag: "signin", where },
            outcome: "refused" as const,
            changed: [],
            skipped: [skip(["patch", "push"], "not_settable")],
            notices: [],
          };
        const ids = idsOf(where);
        const filed = yield* pushInto(
          push,
          ids === undefined ? {} : { hosts: ids.flatMap(hostsOf), sites: ids },
          dryRun,
        );
        if (!dryRun) yield* publishRest(filed.ended, yield* look(undefined, false));
        return {
          ref: { _tag: "signin", where },
          outcome: "changed" as const,
          changed: [["push"]],
          skipped: clearedHere(skip, filed.refused),
          notices: [],
        };
      }),
    );

  // Removes a sign-in, or each in the set a `where` names as `select`
  // reads it: drops what Explore pushed for its hosts and what the extension
  // gave for it, leaving its mode and the file and the browser as they are, and
  // leaves a clear pending for Explore where it held some (`clearSite`).  `removed` where any
  // source held some, else `unchanged`.
  const remove = (target: string | Obj, dryRun: boolean) =>
    hub.changing(
      { type: "signin" },
      Effect.gen(function* () {
        const one = typeof target === "string";
        const sites = one ? [canon(target)] : (yield* select(target)).map((r) => r.ref.site);
        const held: Array<string> = [];
        const marked: Array<string> = [];
        const moved: Array<string> = [];
        for (const site of sites) {
          const c = yield* clearSite(site, dryRun);
          if (c.held) held.push(site);
          if (c.marked) marked.push(site);
          if (c.moved) moved.push(site);
        }
        if (!dryRun && held.length > 0) yield* publishRest(marked, yield* look(undefined, false));
        yield* Effect.forEach(moved, modeMoved, { discard: true });
        return {
          ref: one ? { _tag: "signin", site: sites[0] } : { _tag: "signin", where: target },
          ...(one ? { revision: String((yield* rowOf(sites[0]!))?.revision ?? 0) } : {}),
          outcome: held.length > 0 ? ("removed" as const) : ("unchanged" as const),
          changed: [],
          skipped: [],
          notices: [],
        };
      }),
    );

  // The sites a `where` may hold, in the list's order: those `ids` names,
  // else every site a list covers (`siteKeys`) and then, by key, each other
  // site with a profile of its own.
  const placesOf = (where: Obj) =>
    Effect.gen(function* () {
      const ids = idsOf(where);
      // `ids` names its sites, set or not, so it needs no profiles.
      if (ids !== undefined) return { sites: ids, profiled: new Set<string>() };
      const profiled = new Set((yield* deps.profiled).map(canon));
      const keys = yield* siteKeys;
      const known = new Set(keys);
      return {
        sites: [...keys, ...[...profiled].filter((site) => !known.has(site)).toSorted()],
        profiled,
      };
    });
  // Whether a `where` holds a record among its places, by its state, source
  // and owner.  A list that names no `ids` holds only the sites the user
  // set unless it asks for `every`: one signed in, or signed out by the
  // site, or with a source, a use or a profile of its own, so signing out
  // of a site with nothing else set takes it off the list, once Explore no
  // longer holds its cookies (`clearing`).  Why: Sites lists what the user
  // set, and the rest is a search away in `every`'s.
  const holds = (
    where: Obj,
    r: Effect.Success<ReturnType<typeof recordOf>>,
    profiled: ReadonlySet<string>,
  ) =>
    matches(where, r) &&
    (where["ids"] !== undefined ||
      where["every"] === true ||
      r.state !== "none" ||
      r.clearing !== undefined ||
      Object.keys(r.spec).length > 0 ||
      profiled.has(r.ref.site));

  // The records in the set a `find` or `watch` of sign-ins names by its
  // `where`, in the list's order (`placesOf`, `holds`).
  const select = (where: Obj) =>
    Effect.gen(function* () {
      const { sites, profiled } = yield* placesOf(where);
      const records = yield* Effect.forEach(sites, recordOf);
      return records.filter((r) => holds(where, r, profiled));
    });

  // What Reset Arroxy takes from the sites: `signedIn`, those with a sign-in,
  // which `remove` takes, one a mode keeps from use included, since with the
  // modes gone too it would be in use again; and `set`, those whose mode or
  // use the user set.
  const resetSites = Effect.gen(function* () {
    const records = yield* select({ every: true });
    const { cookies } = yield* jarOf("explore");
    const extension = new Map<string, ReadonlyArray<Cookie>>();
    for (const r of records)
      extension.set(r.ref.site, (yield* given.held(r.ref.site))?.cookies ?? []);
    // Each pushing source's cookies for a site.
    const pushed = (site: string) => {
      const hosts = hostsOf(site);
      return [cookies.filter((c) => forHosts(c, hosts)), extension.get(site) ?? []];
    };
    const held = (site: string) => pushed(site).some((its) => signsIn(site, its));
    return {
      signedIn: records
        .filter((r) => r.state !== "none" || held(r.ref.site))
        .map((r) => r.ref.site),
      set: records
        .filter((r) => r.spec.mode !== undefined || r.spec.use !== undefined)
        .map((r) => r.ref.site),
      // What tells a site's sign-in from another there since: its mode and use,
      // its state, when that last changed, and the session it holds, since a
      // site's other cookies change on any visit.  Where no rule names the
      // session's, any cookie may be it, so all count.
      as: (site: string) => {
        const r = records.find((x) => x.ref.site === site);
        const names = deps.sessionOf(site);
        const session = pushed(site).flatMap((its) =>
          its.filter((c) => names.length === 0 || names.includes(c.name)),
        );
        return [r?.spec.mode, r?.spec.use, r?.state, r?.changed, hashOf(session)];
      },
    };
  });

  // A site's sign-in as an attempt starting now uses it, after a look at
  // its sources: the file's stat, and the browser where its mode reads it
  // and the last read is a minute old.  So it may run the browser's read
  // (and the OS's key-store prompt), and raise any change it finds, for
  // every site, as a look does.
  // A site no rule names joins the list once a download asks (`siteKeys`).
  const credential = (site: string): Effect.Effect<SignInState, never, never> =>
    !deps.takesSignIn(site)
      ? Effect.succeed({ _tag: "none" })
      : Effect.andThen(
          Effect.andThen(
            deps.sites.includes(site)
              ? Effect.void
              : sql`INSERT INTO signins_sites (site) VALUES (${site})
              ON CONFLICT (site) DO NOTHING`.pipe(Effect.orDie),
            look(site, true),
          ),
          Effect.map(stateOf(site), (s) => s.state),
        );

  // When the user chose that the site's downloads use the sign-in: its
  // own spec, else the sign_in_use setting; `needed` where the site takes
  // none or its sign-in is Off.
  const useOf = (site: string): Effect.Effect<Use> =>
    Effect.gen(function* () {
      if (!deps.takesSignIn(site) || (yield* modeOf(site)) === "off") return "needed" as const;
      const own = (yield* rowOf(site))?.use;
      if (own != null) return own as Use;
      return yield* setting(settings.use);
    });
  return {
    credential,
    useOf,
    // The site's sign-in as the last look saw it: it looks nowhere, so it never
    // has a person asked for anything.  None where its cookies may be a visit's
    // alone (`maybeVisit`).
    lastSeen: (site: string): Effect.Effect<Credential | undefined> =>
      !deps.takesSignIn(site) || deps.sessionOf(site).length === 0
        ? Effect.succeed(undefined)
        : Effect.map(stateOf(site), ({ state }) =>
            state._tag === "signed_in" ? state.credential : undefined,
          ),
    // Every source's working sign-in for the site as of the last look, those
    // its mode doesn't read included.  It looks nowhere, as `lastSeen`.
    standing: (site: string): Effect.Effect<ReadonlyArray<Credential>> =>
      Effect.map(
        Effect.forEach(SOURCES, (source) => signInOf(site, source)),
        (all) => all.flatMap((s) => (s._tag === "signed_in" ? [s.credential] : [])),
      ),
    // The site signed `credential` out: its source's cookies stay expired
    // until they change, and the record says so.  Its sign-in after, as
    // `credential` gives it, which another source may still hold.
    expire: (signedOut: Credential) =>
      Effect.gen(function* () {
        const at = yield* now;
        yield* sql`INSERT INTO signins_expired (site, source, hash, at)
          VALUES (${signedOut.site}, ${signedOut.source}, ${signedOut.hash}, ${at})
          ON CONFLICT (site, source) DO UPDATE SET hash = excluded.hash, at = excluded.at`.pipe(
          Effect.orDie,
        );
        return yield* credential(signedOut.site);
      }),
    // What a setting's record offers beside its own actions, read with its
    // `revision`: the `browser` setting's, a pick of each browser profile
    // the last look found, the one set included, which a read starts the
    // next look behind once that one is `PROFILES_FRESH` old and over;
    // `pending` until the first look ends.
    offered: (key: string, revision: number) =>
      Effect.gen(function* () {
        if (key !== "browser") return { actions: [] };
        const at = yield* now;
        if (!looking && at - profilesAt >= PROFILES_FRESH) {
          looking = true;
          profilesAt = at;
          runFork(lookAtProfiles);
        }
        const actions = profiles.map((p) => useBrowser(p, revision));
        return looked ? { actions } : { actions, pending: true as const };
      }),
    // A setting Sign-ins reads may have changed: every site is looked at.
    // A settings write: the sign-ins it moved are looked at, and a change
    // of the mode or use every site without its own follows is told (`onMode`)
    // and wakes every step waiting for a sign-in, as a site's own does
    // (`write`).
    settingsChanged: Effect.gen(function* () {
      wakeTick();
      yield* look(undefined, true);
      const mode = yield* setting(settings.mode);
      const use = yield* setting(settings.use);
      if (mode === lastMode && use === lastUse) return;
      yield* Effect.forEach([...seen.keys()], (site) => deps.onKey(keyOf(site)), {
        discard: true,
      });
      lastMode = mode;
      lastUse = use;
      yield* deps.onMode();
    }),
    // What the cookies old Arroxy's Explore left behind would sign in to,
    // from their names, hosts and expiry alone.  Names a site only where
    // its rule names its session's cookies and one of them is there, since
    // any other cookie says no more than that someone was at the site;
    // `others`: whether there are cookies of sites Arroxy knows no such
    // cookie for, which may hold a sign-in it can't tell.
    fromOldExplore: (
      left: ReadonlyArray<Pick<Cookie, "name" | "domain" | "expires">>,
    ): Effect.Effect<{ readonly sites: ReadonlyArray<OldSignIn>; readonly others: boolean }> =>
      Effect.gen(function* () {
        const at = yield* now;
        const mine = yield* exploreAccounts;
        const sites = sessionSites.flatMap((site): ReadonlyArray<OldSignIn> => {
          const session = left.filter((c) => holdsSession(site, c));
          if (session.length === 0) return [];
          if (mine.includes(site)) return [{ site, state: "kept_yours" }];
          return [{ site, state: session.some((c) => unexpired(c, at)) ? "brings" : "ended" }];
        });
        const known = sessionSites.flatMap(accountHosts);
        return { sites, others: left.some((c) => unexpired(c, at) && !forHosts(c, known)) };
      }),
    // A site's hosts and those its account has beside them, as `exploreKeeps` lists them.
    accountHosts,
    // The sites Explore holds a session for, whatever source each reads.
    exploreHolds: exploreSites(hostsOf),
    // The hosts of every account Explore is signed in to here, whatever
    // source the site's mode reads, so no other account's cookies are put
    // beside them.
    exploreKeeps: Effect.map(exploreAccounts, (sites) => [...new Set(sites.flatMap(accountHosts))]),
    record: recordOf,
    // Where the site's sign-in comes from, which the fixes for it follow
    // (ARCHITECTURE.md, Sign-ins, "A sign-in's fix follows"): the source
    // of its working or expired sign-in, else the one its mode would read
    // first, Explore where none is named.  Pure, as a record's state is.
    fixSourceOf: (site: string): Effect.Effect<FixSource> =>
      Effect.flatMap(stateOf(site), (s) => fixSourceFrom(s.state, s.mode)),
    // The ways in beside a sign-in's fix that need no Explore, as its
    // record offers them.
    offersOf,
    // The one sign-in a typed site names, however it is spelled.
    siteKey: canon,
    // Whether the site's sign-in is Off, its own mode or else the setting's.
    isOff: (site: string) => Effect.map(modeOf(site), (m) => m === "off"),
    // Where the site's sign-in is Off, its own mode or else the setting's: the mode
    // that turns it on, which keeps what the browser extension's holds; else none.
    turnsOnBy: (site: string): Effect.Effect<TurnsOn | undefined> =>
      Effect.gen(function* () {
        if ((yield* modeOf(site)) !== "off") return undefined;
        return (yield* given.held(canon(site))) === undefined ? "auto" : "extension";
      }),
    letsGo,
    // Whether a site has a working sign-in, as its record would show it,
    // which may start a look at the browser in the background (`shownOf`).
    signedIn: (site: string) => Effect.map(shownOf(site), (s) => s.state._tag === "signed_in"),
    // Whether a site has a working sign-in that names an account, which
    // cookies of a visit alone may not.  Pure, as `fixSourceOf` is.
    withAccount: (site: string) =>
      Effect.map(
        stateOf(site),
        (s) => s.state._tag === "signed_in" && deps.sessionOf(site).length > 0,
      ),
    // Whether a site has a working sign-in, as of the last look, that its
    // downloads don't all go out with.  Starts no look, so it reads no browser.
    unused: (site: string) =>
      Effect.gen(function* () {
        if (!deps.takesSignIn(site) || (yield* useOf(site)) === "always") return false;
        return (yield* stateOf(site)).state._tag === "signed_in";
      }),
    select,
    resetSites,
    siteKeys,
    // A watch of the set `where` names is open until the scope closes.
    watching: (where: Obj) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          watches.add(where);
          wakeTick();
        }),
        () => Effect.sync(() => void watches.delete(where)),
      ),
    // Until when a download the extension added waits for fresh cookies before
    // it goes out as the site's account, held on `pushedKey`; asks the place
    // that holds the site for them where nobody has lately.  Else what is known
    // of them: `fresh`, also where another source signs the site in; `silent`
    // where that place was there and gave none; `gone` where it isn't there.
    freshen,
    // What the extension is told of a site's sign-in (the contract's
    // `ExtensionSignIn`) as it asks; none where no push can reach the site.
    forExtension,
    // Every call of the extension's that names a place is heard here first: where
    // two browsers go by its name, it forgets what that name gave, and answers that
    // the place is no one's.
    meets,
    // A call of the extension's that names `places` adds a download or starts one
    // again, before it does: its browser may be asked at once.
    begins: given.begins,
    reachable: given.reachable,
    // An extension that holds sites in `places` listens for `sites`, and may be
    // asked for their cookies, until the scope closes.
    listening: ({ ids, places, life }: ExtensionAsks) =>
      given.listen({ sites: ids.map(canon), places, life: life ?? "" }),
    pushFrom,
    // Whether one site's record is in a `where`'s set, as `select` reads it.
    inSet: (where: Obj, site: string) =>
      Effect.gen(function* () {
        const { sites, profiled } = yield* placesOf(where);
        return sites.includes(canon(site)) && holds(where, yield* recordOf(site), profiled);
      }),
    // The sites a `where` may hold, in the list's order, which a page of
    // its records is placed by.
    orderOf: (where: Obj) => Effect.map(placesOf(where), (p) => p.sites),
    // The site whose place in a list of sign-ins a hub change may move: a
    // sign-in's own, or a site's whose profile changed, since a profile of
    // its own puts a site on the list (`holds`).
    moved: (c: { readonly type: string; readonly key: string }) =>
      c.type === "signin" || c.type === "site" ? c.key : undefined,
    write,
    pushSet,
    remove,
    pushed: PUSHED,
  };
});
export type SignIns = Effect.Success<ReturnType<typeof makeSignIns>>;
