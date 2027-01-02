// The code catalog: every code the core names, with its cause, its English
// message and its parameters' schema.  The enums every record uses are
// derived from these tables, the strict codec checks each code's params
// against its own schema (`coded`), and `get` on the schema ref serves the
// tables whole (served.ts; ARCHITECTURE.md, Contract and handshake,
// "Everything the core names is a code with parameters").  Each table is
// what release 1 knows: closed on input, open on read.

import { AiAsked, AiTrouble, TextsSize } from "./texts.ts";
import { Schema } from "effect";
import {
  Bytes,
  Cause,
  Duration,
  EntryId,
  Instant,
  LayerCode,
  PartId,
  PausedBy,
  PathText,
  ProfileKey,
  SitePathText,
  Resource,
  SiteKey,
  StepKind,
  Tallied,
  TaskId,
  NotSleeping,
  SleepUnavailable,
} from "./base.ts";
import {
  annotate,
  arr,
  type Def,
  enumOf,
  phrasesOf,
  type Fields,
  fill,
  type In,
  OwnJsonObject,
  RefJsonObject,
  type LenientOf,
  literal,
  literalOf,
  oneOf,
  opt,
  pair,
  registry,
  type SFields,
  side,
  struct,
  vtagged,
  Yes,
  OwnText,
  SiteText,
} from "./codec.ts";
import { Feature, TipId } from "./features.ts";
import * as handshake from "./handshake.ts";
import { holdsSiteText } from "./marks.ts";
import { takes, takesNote, whys } from "./takes.ts";
import {
  ChoiceKey,
  EntryWord,
  HotkeyRefusal,
  Route,
  RouteAddressRefusal,
  Kind,
  LibraryType,
  ListKind,
  OutputCode,
  ConvertTarget,
  EncoderId,
  SettingKey,
  SignedInGives,
  SubtitleKind,
  usageReportsSend,
  VideoCodec,
} from "./values.ts";

type CauseValue = In<typeof Cause>;
type P = Schema.Struct.Fields;
export interface Entry<Q extends P = P> {
  readonly message: string;
  readonly params: Q;
  // Fields every coded thing of this code holds with one value, which the
  // strict codec checks against: its cause, who moves it next, ….
  readonly fixed?: { readonly [field: string]: string | boolean };
  // A hold on another task: the param naming that task, whose mover it
  // takes, so it fixes none.
  readonly waitsOn?: string;
  // A param's words in this message, where they differ from its enum's
  // phrases (codec.ts, `enumOf`): "Not used for {kind}" reads "audio only"
  // where "has no {kind} part" reads "sound".  Never served.
  readonly phrases?: { readonly [param: string]: { readonly [value: string]: string } };
}
export interface Caused<Q extends P = P> extends Entry<Q> {
  // `of_reason`: the cause of the code a notice reports, in `params.reason`
  // (ARCHITECTURE.md, Failures, "A failure always means"); a held wait takes
  // its hold's cause.
  readonly cause: CauseValue | "of_reason";
}
const c = <const Q extends P = {}>(
  cause: Caused["cause"],
  message: string,
  params: Q = {} as Q,
): Caused<Q> =>
  cause === "of_reason" ? { cause, message, params } : { cause, message, params, fixed: { cause } };
// A failure: always a person's to move.
const fl = <const Q extends P = {}>(
  cause: CauseValue,
  message: string,
  params: Q = {} as Q,
): Caused<Q> => ({
  cause,
  message,
  params,
  fixed: { cause, movedBy: "person" },
});
// A hold: its cause, and who lifts it.
const h = <const Q extends P = {}>(
  cause: CauseValue,
  movedBy: "arroxy" | "person",
  message: string,
  params: Q = {} as Q,
): Caused<Q> => ({
  cause,
  message,
  params,
  fixed: { cause, movedBy },
});
// A hold on another task, the one its `task` names: it takes that task's
// mover, so no mover is fixed.
const ht = <const Q extends P & { readonly task: typeof OwnText }>(
  cause: CauseValue,
  message: string,
  params: Q,
): Caused<Q> => ({ cause, message, params, fixed: { cause }, waitsOn: "task" });
const e = <const Q extends P = {}>(message: string, params: Q = {} as Q): Entry<Q> => ({
  message,
  params,
});
// `entry` with its own words for some of its params' values (`Entry`'s
// `phrases`).
const worded = <E extends Entry>(entry: E, phrases: NonNullable<Entry["phrases"]>): E => ({
  ...entry,
  phrases,
});
// A code's message with its params put in (codec.ts).
export { fill };
const messagesOf = <T extends { readonly [k: string]: Entry }>(t: T) =>
  Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.message])) as {
    readonly [K in keyof T]: string;
  };

const site = { site: SiteKey };
const siteReason = {
  site: SiteKey,
  signedIn: Schema.Boolean.annotateKey({
    description: "Whether an account was tried for this item since the task last started",
  }),
};
// Why an Install's download of the app's update ended without a copy (see docs/adr/0011-every-request-on-the-users-route.md).
export const updateNotDownloaded = {
  fetch_failed: "it couldn't be fetched",
  corrupt: "the file didn't match the release",
  not_saved: "it couldn't be saved on this computer",
} as const;
// The one `browser` param of every code that names a browser: its id as
// yt-dlp names it (`edge`, `firefox`), never a display name.  The core's
// English and each client turn the id into its maker's name (`browserName`
// in values.ts, or a client catalog's `code.browser.<id>`), so each says "Microsoft Edge" in
// its own words and language.
const browserParam = OwnText.annotateKey({
  description:
    "The browser's id, as yt-dlp names it, such as edge; a client words it by its maker's name",
});
// A list action's kind, worded by its enum's phrases.
const listParam = {
  kind: ListKind.strict.annotateKey({ description: "The kind of list, such as playlist" }),
};
// An action's site, which a client asks for by its description.
const siteParam = { site: SiteKey.annotateKey({ description: "The site, such as youtube" }) };
// Where a site's sign-in comes from, which a sign-in's fix follows
// (ARCHITECTURE.md, Sign-ins, "A sign-in's fix follows"): Explore, a
// browser (its id, and its profile when the setting names one; a client
// words both; no id while the mode reads a browser none is picked for), or
// a cookies file (never its path), or the browser the extension is in, which a
// client can't name.
const FixSource = oneOf([
  vtagged("explore", {}),
  vtagged("browser", { browser: opt(browserParam), profile: opt(OwnText) }),
  vtagged("file", {}),
  vtagged("extension", {}),
]);
// A sign-in's fix: its site and the source the fix is for, which a client
// words.  Only an Explore fix carries `page`, the page the site rules name,
// else its home, which a client opens for the person (in the app, in
// Explore).  `clear`, only on an Explore fix to sign in with another
// account where the site's account spans more hosts than the site
// (YouTube's is Google's), names those hosts and the site's, whose cookies
// Explore removes first, so the sign-in page starts from no account, and
// `account` the account's name, such as Google, which a client says it
// signs the person out of first.
const signInParams = {
  ...siteParam,
  source: FixSource.strict,
  page: Schema.optionalKey(
    OwnText.annotateKey({
      description: "The page to open in Explore, such as the site's sign-in page",
    }),
  ),
  clear: Schema.optionalKey(
    Schema.Array(OwnText).annotateKey({
      description: "Hosts whose cookies Explore removes before it opens the page",
    }),
  ),
  account: Schema.optionalKey(
    OwnText.annotateKey({
      description: "The account those cookies sign the person in to, such as Google",
    }),
  ),
};
const kind = { kind: Kind.strict };
const has = { has: Schema.Array(Kind.strict) };
const output = { output: OutputCode.strict };
const choice = { choice: ChoiceKey.strict };
const converted = { from: VideoCodec.strict, to: ConvertTarget.strict };
const encoder = {
  encoder: EncoderId.strict.annotateKey({ description: "The encoder, by FFmpeg's name for it" }),
};
// A count's ref, as `Tally.of` carries it: every count leads to its records.
const counted = { count: Tallied, of: RefJsonObject };
// Why no format of an item can be fetched in part: `no_index`, a single
// file with no fragments to find a time in; `unsupported`, a protocol or
// downloader that fetches no part.
const noPart = {
  reason: phrasesOf("NoPartReason", {
    no_index: "the site serves it as one file that can't be cut while downloading",
    unsupported: "the way the site serves it doesn't let a part be downloaded",
  }).strict,
};
// Subtitle tracks that didn't come, each by its part id and the language and
// maker that id says.
const goneTracks = {
  tracks: Schema.Array(
    Schema.Struct({
      part: PartId,
      language: Schema.optionalKey(SiteText),
      automatic: Schema.optionalKey(Schema.Boolean),
    }),
  ),
};
// Which of an output's parts, when an output has several (one subtitle track of three).
const track = { part: Schema.optionalKey(PartId), language: Schema.optionalKey(SiteText) };

// A tool only a person can get past: a task's failure, and the core
// record's notice that tells it at once.
// `path`: the tools folder, which an antivirus exclusion takes.
const toolBlocked = {
  message: "Something on this computer removes {tool} from {path}",
  params: { tool: OwnText, version: OwnText, path: PathText },
} as const;
const tokenSignIn = {
  message:
    "{site} sign-in isn't supported in this release: it doesn't take the cookies Arroxy signs in with",
  params: site,
} as const;
const toolChanged = {
  message: "Something on this computer keeps changing {tool} in {path}",
  params: toolBlocked.params,
} as const;
const toolCheckFailed = {
  message: "{tool} keeps arriving damaged",
  params: { tool: OwnText },
} as const;
const noToolForPlatform = {
  message: "{tool} has no build for this computer",
  params: { tool: OwnText },
} as const;
// The user's own file for a tool, the `tools.<tool>` setting's.
const ownTool = { tool: OwnText, path: PathText };
// Where a proxy offered to a download that got no answer was found.
const proxyBy = phrasesOf("ProxyBy", {
  app: "a proxy app running on the core's computer",
  computer: "the proxy the core's computer is set to use",
}).strict;
const ownToolMissing = {
  message: "Your own {tool} isn't at {path}",
  params: ownTool,
} as const;

// What a downloader answered at its turn at a link, or the site's own word
// it relayed (ARCHITECTURE.md, Failures, "A probe's ladder that no downloader read the link in ends by one rule"): a
// client words each as a line of "What Arroxy tried", the core's English
// stands for a client that has none.
export const TryAnswer = enumOf("TryAnswer", {
  no_reader: "The downloader doesn't read this kind of link",
  refused: "The downloader was refused",
  bot_check: "The downloader was turned away as a bot",
  turned_away: "The site turned this connection away",
  nothing: "The downloader found nothing to download",
  answered: "The site gave the downloader no download, for a reason of its own",
  unreadable: "The downloader couldn't read the page",
  allowance: "The downloader has used up its own allowance at the site",
  too_many: "The downloader was stopped after too many requests",
  too_slow: "The downloader gave no answer in time",
  // A Try now's trial past a cooldown or a backoff that didn't get through (`holds.cooldown`).
  slow_down: "The site asked Arroxy to slow down again",
  // A Try now's trial past a block that didn't get through (`holds.blocked`).
  blocked: "The site refused Arroxy again",
  no_answer: "The site gave no answer",
  server_error: "The site answered with an error",
  gone: "The downloader found nothing at this link",
  sign_in: "The site told the downloader to sign in",
  age: "The site told the downloader that this is age-restricted",
  members: "The site told the downloader that this is for members",
  premium: "The site told the downloader that this is for Premium members",
  private: "The site told the downloader that this is private",
  preview: "The site gave the downloader only a preview",
});
// Why a step goes on signed in, and a sign-in is waited for: the site said
// so (`sign_in`, `age`, `members`, `premium`, `private`), every downloader had its turn
// (`unknown`, or `connection` when the site turned the connection away), the
// site refused a person's link to a file with no more than a status
// (`link_refused`, or `link_refused_signed_in` where the site has a sign-in,
// tried or not to be tried now), which a new link gets past as well, the
// sign-in expired, the user chose signed-in downloads, the item is an
// account's own list, or the site refused the account it had (`refused`,
// `no_access`, `account_age`, `account_members`, `user_agent`), which only
// another sign-in lifts by itself; Try now asks once more with the refused
// one, but for `user_agent`, as after the person got access for it.
// `ask_first`: there is a sign-in, and only the person may say that it goes out
// (writes.ts, `accountOk`), for the reason the hold's `because` gives.
export const SignInWhy = enumOf("SignInWhy", {
  sign_in: "The site shows this only to people who are signed in",
  age: "The site shows this only to accounts old enough to see it",
  members: "The site shows this only to members",
  premium: "The site plays this only to its Premium members",
  private: "The site shows this only to accounts its owner lets in",
  unknown: "No downloader got this signed out, and the cause isn't known",
  link_refused: "The site refused this link to a file and gave no reason: it may have expired",
  link_refused_signed_in:
    "The site refused this link to a file though it has a sign-in: it may have expired",
  connection: "The site turned this computer's connection away while it wasn't signed in",
  expired: "The sign-in has expired",
  chosen: "The user chose to download from this site signed in",
  own_list: "This is the account's own list, which the site shows only to it",
  // The site's answer to an account, waiting for another account or source.
  refused: "The site turned the signed-in account away and gave no reason",
  no_access: "The signed-in account can't see this",
  account_age: "The signed-in account isn't old enough to see this",
  account_members: "The signed-in account isn't a member who may see this",
  user_agent: "The site wants a sign-in from a source that knows its browser",
  ask_first: "The person is asked before their sign-in is used for this",
});
// Why the person is asked before a download the browser extension added goes out
// as their account.
export const AskedBecause = enumOf("AskedBecause", {
  private: "It was added from a private window",
  took_over: "It was one of the browser's own downloads",
  elsewhere: "It was added from a page of another site, or from none Arroxy knows of",
  container:
    "It was added from another browser, profile or container than the one the sign-in is from",
  unheard: "The browser the sign-in is from didn't say whether the person is still signed in there",
  changed:
    "The sign-in in that browser changed since the person was asked about the one before, so it may be another account",
});
// Whose cookies sign a site in.
export const SignInFrom = enumOf("SignInFrom", {
  explore: "Explore, Arroxy's own browser",
  extension: "The browser Arroxy's extension is in",
  file: "A cookies file",
  browser: "A browser on this computer, which Arroxy reads",
});
// One downloader's turn at a step, as a client lists it.  `said`: the
// site's or the downloader's own words for a refusal, such as YouTube's
// "Sign in to confirm you're not a bot", where it gave some: a site's text,
// one line of at most 300 characters (code points) with cookies, tokens
// and signed links' secrets left out, which a client shows as plain text.
export const Tried = struct({
  engine: OwnText,
  identity: enumOf("Identity", {
    anonymous: "Anonymous",
    signed_in: "With the site's sign-in",
  }),
  answer: TryAnswer,
  said: Schema.optionalKey(SiteText),
});
// What a record says of the turns before it, kept with it.
const tried = { tried: arr(Tried).strict };
const triedMaybe = { tried: Schema.optionalKey(arr(Tried).strict) };

export const StartOverWhy = enumOf("StartOverWhy", {
  cannot_continue: "The site can't continue a file from the middle",
  file_changed: "The file changed at its site",
});

// Why a download Arroxy took over from the browser is paused and the browser's
// went on (`browser_goes_on`).
export const BrowserGoesOn = enumOf("BrowserGoesOn", {
  turned_off: "Taking over big downloads was turned off in the browser",
  given_back: "Arroxy couldn't get it, so the browser downloads it again",
});

// What an agent may do about a tool whose own file only the person sets
// (`person_sets_tool`).
export const ToolFirst = enumOf("ToolFirst", {
  reset: "Use Arroxy's own",
  again: "Set up again",
  none: "Nothing",
});

// Arroxy waits, each moved by Arroxy or a person; one that names a `task`
// it waits on is moved by whoever moves that task.  Each code's fixes are
// decided in Tasks (core, tasks.ts, `holdFixes`), and whether an entry's
// probe waits it out in Lists (core, lists.ts, `waitsOut`).  A hold's `at`
// param is a time its own words name and equals its `until`, so clients
// add no second time after it (client, status.ts).
export const holds = {
  slot: h("resource", "arroxy", "Waiting for a free {resource} slot", {
    resource: Resource.strict,
  }),
  // A tool or model the step runs is being set up; its progress is the
  // setup's.  The words never name the tool.
  tool_setup: h("tool", "arroxy", "Preparing", { tool: OwnText }),
  // A tool's download failed or didn't match its checksum; tried again at
  // `until`, or sooner when a newer manifest or route arrives.
  tool_retry: h("tool", "arroxy", "Preparing failed; trying again shortly", {
    tool: OwnText,
  }),
  // A tool's download got no answer, as when this computer is offline or
  // its network blocks the tool's server, which the core can't tell apart:
  // its help says a VPN or proxy may be needed, its fix shows the route.
  // Tried again at `until`, or sooner when a route arrives.
  no_connection: h("network", "arroxy", "Waiting for an internet connection", {
    tool: OwnText,
  }),
  // `tool`: the folder holds the user's own tool, whose fix is reset_tool.
  folder_offline: h("folder", "arroxy", "The folder is offline", {
    path: PathText,
    tool: Schema.optionalKey(OwnText),
  }),
  folder_full: h("folder", "person", "The folder has no room", {
    path: PathText,
    need: Tallied,
  }),
  // The drive of a download's folder reported an error of its own, and the
  // folder is there: tried again at `until`, a few times, then `drive_failed`.
  drive_error: h(
    "folder",
    "arroxy",
    "The drive with {path} reported an error. Trying again soon.",
    {
      path: PathText,
    },
  ),
  // The drive of a download's folder hasn't said yet that it has a file it was
  // given, as a slow USB stick takes minutes over gigabytes.  A share that died
  // looks the same while the OS lists it, for two hours at most to the other
  // downloads on it.
  drive_writing: h(
    "folder",
    "arroxy",
    "Waiting for the drive with {path} to finish writing. Keep it connected.",
    {
      path: PathText,
    },
  ),
  // `task`: the task whose result would make this one had.
  same_parts: ht("library", "Another task is making the same result", {
    task: OwnText,
  }),
  // A restart whose earlier attempt epoch's files are still moving into
  // place: Library finishes that delivery by itself, then finds what it had.
  earlier_delivery: h("library", "arroxy", "Waiting for its earlier files to finish moving"),
  // A rework found the file's replace journaled and not finished: an
  // earlier, revoked one, which Library finishes, tried again at `until`
  // and at each start; or another task's, which that task finishes.
  replace_unfinished: h("library", "arroxy", "Waiting for another change to this file to finish"),
  // An entry named by its date number, whose day's count Library sets once
  // the day is listed whole: its delivery waits for it.  `task`: the list's
  // task, whose walk lists the day.
  day_open: ht("library", "Waiting until every entry of {day} is listed", {
    day: OwnText,
    task: OwnText,
  }),
  // The proxy the person set takes no connection.  `address`, its host and
  // port, never the account in it, and `known` with it: absent in what an
  // older core stored.
  route_down: h(
    "network",
    "arroxy",
    "{known, select, true {The proxy at {address} isn't answering} other {Your proxy isn't answering}}",
    {
      route: OwnText,
      known: Schema.optionalKey(Schema.Boolean),
      address: Schema.optionalKey(OwnText),
    },
  ),
  // The proxy answers, but refuses the account its address has, or, with no
  // `account` there, wants one: all that needs the network waits until a person
  // changes the route or the account at the proxy.  Arroxy asks it again after a
  // Try now, or once an hour.  `address`: its host and port, never the account in
  // it; `computer`: it is this computer's own proxy, which the route follows.
  proxy_refused: h(
    "network",
    "person",
    "{account, select, true {The proxy at {address} didn't accept the name and password} other {The proxy at {address} wants a name and password}}",
    { route: OwnText, address: OwnText, account: Schema.Boolean, computer: Schema.Boolean },
  ),
  // The proxy the route setting names is one no request can go out on, so
  // nothing goes out until a person changes it: old Arroxy's, kept as it was
  // typed there, since a write here refuses one (`route_address`).
  proxy_unusable: h(
    "network",
    "person",
    "{why, select, socks4 {Arroxy doesn't support SOCKS4 proxies} kind {Arroxy doesn't support this type of proxy} unreadable {Arroxy can't read your proxy's address} other {Arroxy can't use your proxy}}",
    { route: OwnText, why: RouteAddressRefusal.strict },
  ),
  // The route follows this computer's proxy (the `system` route), and that
  // proxy takes no connection; it lifts as `route_down` does, or once the
  // computer's proxy changes.
  system_proxy_down: h("network", "arroxy", "This computer's proxy isn't answering", {
    route: OwnText,
  }),
  // `why` and the turns before it say why Arroxy asks for it.
  sign_in: h("sign_in", "person", "Waiting for a sign-in to {site}", {
    ...site,
    why: SignInWhy.strict,
    ...tried,
    // Of `ask_first`: why it asks, whose sign-in it would go out with, the host
    // of the page it was added from, where it said one, and `account`, the core's
    // name for that very sign-in, which a yes gives back (writes.ts, `accounts`).
    because: Schema.optionalKey(AskedBecause.strict),
    source: Schema.optionalKey(SignInFrom.strict),
    page: Schema.optionalKey(SiteText),
    account: Schema.optionalKey(OwnText),
  }),
  // No downloader could read the page: Arroxy tries again by itself once a
  // newer one is set up, and now and then meanwhile, since the site may have
  // served the page broken; it ends as `not_read` once a few
  // newer ones can't read it either.  `tool`: the one that reads the site best; `own`: it is
  // the user's own file, which Arroxy never updates; `signIn`: a sign-in may
  // get past it too, as a few sites hide private pages this way.
  page_unread: h("site", "arroxy", "Can't read {site} yet", {
    ...site,
    tool: OwnText,
    own: Schema.optionalKey(Schema.Boolean),
    signIn: Schema.optionalKey(Schema.Boolean),
    ...tried,
  }),
  // The site turned this connection away, as one it takes for a bot's.
  // Unlike `blocked` it holds the one download, since the site still serves
  // others, and a sign-in may get past it (`signIn`).  Arroxy tries again by
  // itself now and then, one download at a site at a time.  `bot`: the site
  // asked to confirm it isn't a bot, this download or another on the same
  // connection, since that holds those too that haven't asked (`tried` empty).
  // `limit`: it shows a network only so much without an account.
  turned_away: h(
    "network",
    "arroxy",
    "{limit, select, true {{site} limits how much this network may open without an account} other {{site} didn't let us in}}",
    {
      ...site,
      bot: Schema.optionalKey(Schema.Boolean),
      limit: Schema.optionalKey(Schema.Boolean),
      signIn: Schema.optionalKey(Schema.Boolean),
      ...tried,
    },
  ),
  // The site asks the signed-in account to confirm it's a person
  // (ARCHITECTURE.md, Sign-ins, "A site asking the signed-in account").
  account_check: h("sign_in", "person", "{site} wants you to confirm it's you", site),
  // The browser extension was asked for the site's cookies as they are now: it
  // goes on once they come, or at `until` with those Arroxy has.
  browser_sign_in: h("sign_in", "arroxy", "Getting your {site} sign-in from your browser", site),
  not_yet: h("site", "arroxy", "Not available until {at}", { at: Instant }),
  // Its add's start time (writes.ts, `Schedule`), which Start now passes.
  starts_at: h("want", "arroxy", "Starts at {at}", { at: Instant }),
  // Nobody has read what Arroxy is for yet (the setting `terms`), so no
  // download added since in the window or the phone web app starts.  Only that
  // answer lifts it, and one yes, in any client, lifts it for all.
  terms_unread: h("want", "person", "Waiting for you to read what Arroxy is for"),
  // The site serves it later and doesn't say when, or the time it said has
  // passed.
  not_yet_untimed: h("site", "arroxy", "Not released yet; {site} hasn't said when", site),
  // A live stream that has ended, whose recording the site is still making
  // and gives no time for: tried again every so often, as `not_yet_untimed`.
  live_processing: h(
    "site",
    "arroxy",
    "{site} hasn't made this live stream's recording available yet",
    site,
  ),
  // `tried`: the turn of a Try now that didn't get through, which started
  // the hold again, longer (ARCHITECTURE.md, Waits, "Try now is `tryAt`"),
  // here and on `backoff`, `no_answer` and `failing`; none after a restart.
  cooldown: h("site", "arroxy", "{site} asked Arroxy to slow down", { ...site, ...triedMaybe }),
  // The site refused this network rather than asking it to slow down, as a
  // site that turns away VPN, proxy or data-centre addresses does; held as
  // a cooldown is, with its trial, and never waiting for a sign-in.  Its
  // help says another network may get through, its fix shows the route;
  // where a sign-in is there that the download went without, both name it.
  // `proof`: the site also demands a site proof, as YouTube does, and its
  // refusal reads the same whether it doubted the network or the request,
  // so the words never say which; absent reads as false.
  blocked: h(
    "network",
    "arroxy",
    "{proof, select, true {{site} refused Arroxy's requests} other {{site} refused this network}}",
    { ...site, proof: Schema.optionalKey(Schema.Boolean), ...triedMaybe },
  ),
  // One download tries a site that turned Arroxy away, once its time is up or
  // by a Try now: the trial's end decides for all who wait there.
  after_trial: h(
    "site",
    "arroxy",
    "Waiting while one download tries {site}; this one follows if it gets through",
    site,
  ),
  // A limit that runs for more than an hour, as a site's daily allowance
  // for a way in: slowing down doesn't help, only waiting until `at`, when
  // it resets.
  quota: h("site", "arroxy", "{site}'s limit for this is used up until {at}", {
    ...site,
    at: Instant,
  }),
  // A downloader's own allowance at a site, shared by everyone who uses its
  // key, is used up until `at`; no other downloader read the link.  `own`:
  // the key is the user's.  Lifted at `at`, or by a key of the user's own.
  // `tried`: the turns of the lookup that ended on it, where it was one.
  allowance: h("site", "arroxy", "{engine}'s allowance at {site} is used up until {at}", {
    ...site,
    engine: OwnText,
    at: Instant,
    own: Schema.Boolean,
    ...triedMaybe,
  }),
  // `cap`: the site's request cap holds it, which lifts when one of the
  // site's requests ends and has no time; otherwise, until `until`, `hour`:
  // as many look-ups as may in an hour went out, the site's or a signed-in
  // account's; absent, the spacing between the starts of either's requests.
  pacing: h(
    "site",
    "arroxy",
    "{cap, select, true {Waiting for another download from {site} to finish} other {{hour, select, true {This hour's requests to {site} are used up} other {Spacing requests to {site}}}}}",
    { ...site, cap: Schema.Boolean, hour: Schema.optionalKey(Schema.Boolean) },
  ),
  // Another step is looking up the same item; its end answers this one.
  looking_up: h("site", "arroxy", "Waiting for another lookup of the same item on {site}", site),
  backoff: h("site", "arroxy", "Trying {site} again shortly", { ...site, ...triedMaybe }),
  // A backoff whose request got no answer, at its second in a row or
  // later: as when this computer is offline or its network blocks the
  // site, which the core can't tell apart.  Its help says a VPN or proxy
  // may be needed, its fix shows the route; tried again at `until`.
  no_answer: h("network", "arroxy", "No answer from {site}", { ...site, ...triedMaybe }),
  // A backoff from the second time in a row that `tool` ended with the same
  // error, other than no answer: `times` counts them, `said` is the tool's
  // own words for the latest, a site's text, bounded as `Tried`'s is, which
  // a client shows as plain text.  Tried again at `until`, until it gives up
  // (`kept_failing`).
  failing: h("site", "arroxy", "Failed {times} times in a row; trying {site} again", {
    ...site,
    ...triedMaybe,
    tool: OwnText,
    times: Tallied,
    said: Schema.optionalKey(SiteText),
  }),
  // Nothing at the site gets through, so those that haven't tried are let in
  // one by one: this one goes on once any gets through, or when its turn comes.
  site_failing: h(
    "site",
    "arroxy",
    "Downloads from {site} keep failing; they go on once one works",
    site,
  ),
  // A person's own link to one file leads to it no more, and bytes of the file
  // are here: only a new link to the same file, or that link working again,
  // goes on from them (ARCHITECTURE.md, Failures, "A link that stopped
  // working").  `kept` and `size`: the bytes here and the whole file's, each
  // where known; `page`: the page the link was found on, an address its site
  // chose; `refused`: the last link that changed nothing, a new one or its own
  // asked again (Try now), and its file's size.  One whose site
  // `cannot_continue` the file, and its own, whose file changed, is offered as
  // Start over, which deletes what is kept, once that link answered, and
  // downloads the file whole from it.
  link_stopped: h("site", "person", "This link stopped working", {
    ...site,
    kept: Schema.optionalKey(Bytes),
    size: Schema.optionalKey(Bytes),
    page: Schema.optionalKey(SiteText),
    refused: Schema.optionalKey(
      Schema.Struct({
        why: enumOf("NewLinkRefusal", {
          another_file: "The new link leads to another file",
          not_working: "The new link didn't work",
          cannot_continue: "The new link's site can't continue a file, only send it whole",
        }).strict,
        size: Schema.optionalKey(Bytes),
      }),
    ),
  }),
  processor_backoff: h("tool", "arroxy", "Trying {tool} again shortly", { tool: OwnText }),
};

// A person must act.  Each code's fixes are its actions, decided in Tasks
// (core, tasks.ts, `failureFixes`).
export const failures = {
  wrong_kind: fl("choice", "The item has no {kind} part", { ...kind, ...has }),
  // The item has its kind's parts, but the filters named leave none, or a video
  // without its sound or its picture, or what it comes to isn't of the size asked.
  filtered_out: fl("choice", "The filters leave it out", {
    filters: Schema.Array(ChoiceKey.strict),
  }),
  gone: fl("site", "Removed at its site", site),
  // The link leads to another item than the one this download has files of, as
  // a page's that always shows its latest episode.  They are kept:
  // Start over deletes them and takes what the link leads to now.
  leads_elsewhere: fl("site", "The link leads to something else now", {}),
  // An add that asked for one video alone (`AddFacts.oneVideo`).
  not_one_video: fl("choice", "The link doesn't lead to just one video", {}),
  unsupported_link: fl("site", "No downloader found anything at this link", triedMaybe),
  // Every downloader with a turn at the link answered, none read it, and
  // no sign-in can help: the site's sign-in is taken by none, or an
  // account already tried.  A Retry has every downloader try again.
  not_read: fl("site", "No downloader could read this page at {site}", { ...site, ...triedMaybe }),
  // The site answered a look-up with no download, for a reason no rule
  // knows.  `said`: its words, or its downloader's for it, as a turn's
  // (`Tried`).  `signIn`: a Retry would go on signed in once there is a
  // sign-in, as no account was tried; never for a download a list added.
  site_answered: fl("site", "{site} didn't give this download", {
    ...site,
    said: Schema.optionalKey(SiteText),
    signIn: Schema.optionalKey(Schema.Boolean),
    ...triedMaybe,
  }),
  // The link's host doesn't exist, as this computer's name servers say; a
  // computer offline waits instead.  Retry tries the link again.
  host_not_found: fl("site", "{site} wasn't found: check the link", site),
  already_subscribed: fl("choice", "Another subscription has this list and kind", {
    key: OwnText,
  }),
  pick_folder: fl("folder", "This machine can't use the folder", { path: PathText }),
  // The same, inside the Flatpak, for a folder its sandbox doesn't share,
  // where a file would be lost: `share`, as Flatseal's Other files takes it;
  // `command`, the override that shares it.
  folder_not_shared: fl(
    "folder",
    "Arroxy's Flatpak can't reach this folder. Pick another, or share it: in Flatseal, add {share} to Arroxy's Other files and restart Arroxy, or run this and restart it: {command}",
    { path: PathText, share: OwnText, command: OwnText },
  ),
  // The same for one no share helps, such as the sandbox's own `/tmp`, or
  // whose name Flatpak's settings can't hold.
  folder_never_shared: fl(
    "folder",
    "Arroxy's Flatpak can't reach this folder, and Flatpak can't share it. Pick another",
    { path: OwnText },
  ),
  // One the computer starts things from by itself, as at sign-in, or one
  // inside it: a site names what Arroxy saves, so nothing is saved there.
  folder_starts_things: fl(
    "folder",
    "Your computer opens files in this folder by itself, so Arroxy saves nothing there. Pick another folder",
    { path: PathText },
  ),
  // One of Arroxy's own, or inside one: its data and tools, or the app.
  folder_arroxys_own: fl(
    "folder",
    "This folder is Arroxy's own, so no download goes there. Pick another folder",
    { path: PathText },
  ),
  // The download's file couldn't be written there: its drive went on
  // reporting errors for some minutes (`drive_error`), or lost the finished
  // file again and again, or the system refused the file, as on a read-only
  // drive.  `output`: the last error's own words.
  drive_failed: fl(
    "folder",
    "Arroxy couldn't save to {path}. Check the drive and retry, or pick another folder.",
    { path: PathText, output: SiteText },
  ),
  // Past the largest file its drive takes, 4 GB on FAT32: before it begins,
  // where its size and the drive's kind are known, else as the system says so,
  // with the downloader's own words (`output`) where a downloader met it.
  // Windows reports a full drive instead, which ends `drive_failed`.
  file_too_big: fl(
    "folder",
    "This file is too big for the drive with {path}. Pick a folder on another drive.",
    { path: PathText, output: Schema.optionalKey(SiteText) },
  ),
  no_downloader_on_route: fl("network", "No downloader can go out on {route}", {
    route: OwnText,
  }),
  // The site shows it only to an account old enough, or only to a
  // channel's paying members, and no identity left could see it.
  // `signedIn`: whether an account was tried for this item, which decides the fixes.
  age_restricted: fl("sign_in", "{site} shows this only to accounts old enough to see it", {
    ...siteReason,
    ...triedMaybe,
  }),
  members_only: fl("sign_in", "{site} shows this only to the channel's members", {
    ...siteReason,
    ...triedMaybe,
  }),
  // The site gave only a short piece of the item, as SoundCloud does of a Go+
  // track, and no identity left got it whole.  Never downloaded: a preview
  // kept as the item would read as finished, and as had already.
  preview_only: fl("sign_in", "{site} gave only a preview of this", siteReason),
  // The tool's file keeps disappearing right after it is installed, as
  // antivirus quarantine does.
  tool_blocked: fl("tool", toolBlocked.message, toolBlocked.params),
  // The tool's file was changed a third time within a day of the first,
  // after it was set up again twice, as by a person's own edits or a
  // program that rewrites it.
  tool_changed: fl("tool", toolChanged.message, toolChanged.params),
  // Downloads keep failing their checksum, as behind a captive portal or a
  // proxy that rewrites them.
  tool_check_failed: fl("tool", toolCheckFailed.message, toolCheckFailed.params),
  // The system won't run the tool, whose file is there, as Windows' Smart App
  // Control won't one it doesn't know.  Actions use_found_tool_and_retry, and
  // reset_tool_and_retry where it is the user's own.
  tool_refused: fl(
    "tool",
    "{windows, select, true {Windows won't run {tool}. Smart App Control or an antivirus program may be blocking it} other {This computer won't run {tool}}}",
    { tool: OwnText, windows: Schema.Boolean },
  ),
  no_tool_for_platform: fl("tool", noToolForPlatform.message, noToolForPlatform.params), // action use_found_tool_and_retry
  own_tool_missing: fl("tool", ownToolMissing.message, ownToolMissing.params), // action reset_tool_and_retry
  live_not_supported_yet: fl("site", "This is a live stream, which Arroxy can't record yet"),
  // A channel's live link while nobody is live.
  not_live: fl("site", "This channel isn't live now"),
  // The site's own refusals for where the attempt goes out from, a proxy's
  // or VPN's country included: its country block, and a rights holder's.
  geo_restricted: fl(
    "site",
    "{site} doesn't show this in the country this computer connects from",
    site,
  ),
  blocked_in_country: fl(
    "site",
    "A rights holder blocked this at {site} in the country this computer connects from",
    site,
  ),
  // The network or the account goes through a filter that hides it, as a
  // school's or an office's does.
  restricted_here: fl(
    "site",
    "This network or account restricts what {site} shows, as at a school or an office; another network or account may show this",
    site,
  ),
  drm: fl(
    "site",
    "{site} serves this only with copy protection, which Arroxy can't download",
    site,
  ),
  // The site served the item's formats only by a streaming protocol of its
  // own the downloader's tool can't read yet (YouTube's SABR-only streaming,
  // which it turns on per session), so nothing was left to download; a
  // Retry later may get them (`formats_streamed_only` for an offer that
  // kept some).  Only a task an older core failed holds it: such an item
  // now waits for a newer downloader.
  streamed_only: fl(
    "site",
    "{site} sent this item only in a form the downloader can't read yet; try again later",
    site,
  ),
  // A site whose downloader signs in with a token Arroxy's sign-in can't
  // make, which no cookie stands for, as pixiv's does.
  token_sign_in_not_supported_yet: fl("sign_in", tokenSignIn.message, tokenSignIn.params),
  // The site refuses the item in words it uses both for a removed one and for
  // a network it turns away, as TikTok does.  `signIn`: no account tried it,
  // and a Retry would, once signed in.
  gone_or_closed: fl(
    "site",
    "{site} won't show this: it may be removed, or closed to this network",
    { ...site, signIn: Schema.optionalKey(Schema.Boolean) },
  ),
  // The video opens only with a password its owner gives out, which no choice
  // takes yet; no sign-in stands for it.
  password_needed: fl(
    "site",
    "Its owner protected this with a password, which Arroxy can't enter yet",
    site,
  ),
  // Its owner lets it play only on sites they chose: the link of a page there
  // downloads it, as its own can't.
  embedded_only: fl("site", "{site} plays this video only on the page it's embedded in", site),
  // Reddit answers every account's New, Hot and Rising lists, a search and
  // r/all, signed in or not, with a block, which nothing the person does lifts.
  reddit_list_refused: fl(
    "site",
    "Reddit won't show this list, even signed in. Its Top and Best lists work",
  ),
  // A link to a site's album, or to a profile, at a site Arroxy reads single
  // posts, pictures and videos of alone.
  whole_page_not_yet: fl(
    "site",
    "Arroxy can't download whole albums or profiles from {site} yet",
    site,
  ),
  // A share link whose site gave no redirect to a post or list it names.
  share_not_followed: fl("site", "This share link doesn't lead to a post or profile"),
  // A link a downloader answered with nothing it can download, such as a
  // post of text alone.
  no_files: fl("site", "Nothing to download at this link"),
  // The same, read signed out alone, where a Retry would go on signed in once
  // there is a sign-in, which may show more; never for a download a list
  // added.  Apart from `no_files`, which released clients know to
  // carry nothing.
  nothing_signed_out: fl("site", "Nothing to download at this link", site),
  // A post whose every file is one Arroxy can't download: a kind it can make
  // nothing of (audio, an archive, a project file), a file its site's data
  // gives no name, or a video it has no way to hand to the site's video
  // downloader.  `names` names up to three of them, and `count` how many.
  files_unsupported: fl("site", "Arroxy can't download this post's files, such as {names}", {
    names: SiteText,
    count: Tallied,
  }),
  // A site Arroxy's manifest refuses, met after its task was added;
  // no fix, and no reason given.
  site_refused: fl("site", "Arroxy doesn't download from {site}", site),
  // A file that started over `count` times (`started_over`) and can't go on
  // again: a Retry begins again.
  started_over_often: fl(
    "site",
    "{why, select, cannot_continue {The download broke off, and {site} can't continue a file from the middle} other {The file at {site} keeps changing}}",
    { ...site, why: StartOverWhy.strict, count: Tallied },
  ),
  // A processor refused the pass; `container` when the container caused it.
  // `said`: the tool's own line for the error, where it gave one: one line
  // of at most 300 characters (code points), each file Arroxy made or read
  // named by its name alone, which a client shows as plain text.
  pass_failed: fl("tool", "{tool} couldn't make the file", {
    tool: OwnText,
    output: SiteText,
    container: Schema.optionalKey(OwnText),
    said: Schema.optionalKey(SiteText),
  }),
  // The picture's conversion failed; the downloaded files stay in the
  // work folder, so its fixes are Retry and Keep it unconverted.  `at`:
  // how far into the picture, in seconds, the tool got.
  conversion_failed: fl("tool", "Couldn't convert the picture: {tool} stopped", {
    tool: OwnText,
    at: Schema.optionalKey(Schema.Int),
  }),
  // A pass's file, or the picture or a sound in it, is shorter than asked,
  // which FFmpeg exits 0 on for a truncated source; the source may
  // be damaged.  `asked` and `got`: the length in seconds.
  short_output: fl("tool", "{tool} made a shorter file than asked: the source may be damaged", {
    tool: OwnText,
    asked: Schema.Int,
    got: Schema.Int,
  }),
  // The file an action was to read isn't where Arroxy recorded it, and its
  // folders hold no file Arroxy knows for it; Find it looks again, and
  // Download again makes the item anew.  `result`: the result it acts on;
  // `link`: its item's own link, which Download again adds.
  source_not_found: fl("library", "The file to act on wasn't found", {
    result: OwnText,
    link: SiteText,
  }),
  // An action whose pass had nothing to change: the file already is what its
  // choices make, such as the sound alone of an audio file.
  action_no_change: fl(
    "choice",
    "These choices leave the file as it is; pick other choices to change it",
  ),
  // A remake of a file the user changed since Arroxy delivered it (retagged,
  // edited): Arroxy never rewrites such a file.
  source_changed: fl("library", "The file changed since Arroxy delivered it", {
    result: OwnText,
  }),
  // An action on a result split into chapters, whose files are the chapters'.
  result_split: fl("library", "This result is split into chapters"),
  // The shortest rendering of the names can't fit the folder on this
  // machine's OS, found before any fetch.
  path_too_long: fl("folder", "The file names can't fit in {path}", { path: PathText }),
  // A subtitles-only task whose item has subtitles, none in its languages.
  subtitles_missing: fl("choice", "No subtitles in the languages asked", {
    offered: Schema.Array(SiteText),
  }),
  // A subtitles-only download whose picked tracks the item no longer
  // serves any of, each by its id and what that says of it.
  subtitle_tracks_gone: fl("site", "The site didn't offer the subtitle tracks picked", goneTracks),
  // A transcript task whose caption track holds no word said: only sound
  // labels, or nothing.
  no_speech: fl("site", "The captions have no words said"),
  // A section that starts at or after the item's end, whose length (ms)
  // only the probe learned.
  section_past_end: fl("choice", "The section starts after the item ends", {
    duration: Duration,
  }),
  // A section of an item that no format of it can be fetched in part for,
  // which only the probe learned: a part is never fetched from the whole
  // (`no_part_format`).
  section_no_part: fl("choice", "This section can't be downloaded alone: {reason}", noPart),
  // An unrecognized error is final; the engine's raw output travels only here.
  engine_error: fl("tool", "{engine} failed", { engine: OwnText, output: SiteText }),
  // It ended with the same error of `tool` every time, for as long as the
  // `give_up_after` setting has it try; or, with `others`, five times while
  // others from the site got through.  `said`: the tool's own words for the
  // last, a site's text.  Arroxy retries it by itself once `tool` has another
  // version than `version`, the one that failed.  As why an extra wasn't made:
  // it failed so four times or more, over some three minutes, and its download
  // went on without it; nothing retries it by itself.
  kept_failing: fl(
    "tool",
    "{others, select, true {Failed {times} times in a row, though other downloads from {site} worked} other {Failed {times} times in a row}}",
    {
      ...site,
      tool: OwnText,
      times: Tallied,
      others: Schema.Boolean,
      said: Schema.optionalKey(SiteText),
      version: Schema.optionalKey(OwnText),
    },
  ),
  // A look-up a downloader answered, whose own link no site rule can key: the
  // rules and the downloader disagree, a bug of Arroxy's that no retry or
  // sign-in mends.  The core's log holds the link.
  link_not_recognized: fl(
    "tool",
    "Arroxy couldn't tell what this link leads to. The fault is Arroxy's, not the link's or the site's",
  ),
};

// The failures that are a reason the site gave for refusing an identity,
// naming the site: an engine's error of that code fails with it
// once no identity is left, an Off site's included, and its fix follows
// the site's sign-in mode and whether an account tried.
export const siteReasons = ["age_restricted", "members_only"] as const satisfies ReadonlyArray<
  keyof typeof failures
>;
export type SiteReason = (typeof siteReasons)[number];

export const HoldCode = enumOf("HoldCode", messagesOf(holds));
export const FailureCode = enumOf("FailureCode", messagesOf(failures));

const subtitleLeftOut = phrasesOf("SubtitleLeftOut", {
  no_words: "they hold no words",
  unreadable: "they couldn't be read",
}).strict;

// Why subtitles asked for a finished file gave none of them.
const subtitlesLeftOut = phrasesOf("SubtitlesLeftOut", {
  no_words: "they hold no words",
  unreadable: "they couldn't be read",
  not_held: "they are pictures, which its file can't take",
}).strict;

// Why an extra wasn't made: the hold or failure that ended it, with that
// code's own params (a sign-in's site, an engine's raw output), or one of
// these, which make no extra at all.
export const extraEnds = {
  dropped: c("want", "Dropped by the user while its step ran"),
  had: c("library", "The result it would join was already had"),
  // The result it would join was deleted before it was delivered.
  deleted: c("library", "The result it would join was deleted"),
  // Get the transcript asked the site for captions it doesn't have.
  no_captions: c("site", "The site has no captions for this item"),
  no_spoken_captions: c("site", "No captions in the language it's spoken in"),
  // A track the site sent for Get subtitles that gave no file, as the notice
  // `subtitle_left_out` says it of a download.
  subtitles_left_out: c("site", "The {language} subtitles were left out: {why}", {
    language: SiteText,
    why: subtitlesLeftOut,
  }),
  // Get subtitles asked for them inside a file that something else is making
  // again, or is to.
  file_busy: c("library", "Another change to its file hasn't finished"),
  // What was asked for it has none, as a lyrics site of a song.
  none_found: c("site", "There was none to get"),
};
// Rework remakes only a result Arroxy can read as it delivered it, made by
// the task asking, and never cuts one twice: Download again makes a fresh
// copy (ARCHITECTURE.md, Library, "Rework remakes").
const ReworkRefused = phrasesOf("ReworkRefused", {
  not_found: "the file wasn't found",
  deleted: "the result was deleted",
  changed: "the file changed since Arroxy delivered it",
  unread: "Arroxy doesn't know all that is in it, and would lose the rest",
  cut: "the file is already cut",
  nothing: "nothing to remake",
  other_task: "another task made the file; this one had it",
  split: "it was split into chapters",
  one_track:
    "the file type picked holds one sound track and this file has several, so pick one that holds them all, such as M4A",
});
// Why a rework ended without making its output again: the failure that
// ended it, with that code's own params, or this.
export const reworkEnds = {
  rework_refused: c("library", "Can't remake it from the delivered file: {why}", {
    why: ReworkRefused.strict,
  }),
};
// Each code a notice may report, with its cause: what that notice takes.
const reportedCauses = new Map<string, CauseValue>();
const reasonOf = (name: string, tables: ReadonlyArray<{ readonly [code: string]: Caused }>) => {
  for (const t of tables)
    for (const [k, entry] of Object.entries(t))
      if (entry.cause !== "of_reason") reportedCauses.set(k, entry.cause);
  return Schema.Union(
    tables.flatMap((t) =>
      Object.entries(t).map(([k, entry]) =>
        Schema.Struct({
          code: literal(name, k, entry.message),
          params:
            Object.keys(entry.params).length === 0
              ? Schema.optionalKey(Schema.Struct({}))
              : Schema.Struct(entry.params),
        }),
      ),
    ),
  );
};
// The cause of the code a notice reports in its `reason` param, such as an
// extra not made for a missing sign-in, which is that notice's cause
// (ARCHITECTURE.md, Failures, "A failure always means").
export const causeOfReason = (reason: unknown): CauseValue | undefined => {
  const code = (reason as { readonly code?: unknown } | undefined)?.code;
  return typeof code === "string" ? reportedCauses.get(code) : undefined;
};
// Named, so that the served document writes it once for all that report one.
export const ExtraReason = annotate(reasonOf("ExtraReason", [holds, failures, extraEnds]), {
  identifier: "ExtraReason",
});
// Why subtitles asked for a finished file didn't come, or not inside it.
// Named as well.
export const TextReason = annotate(
  reasonOf("TextReason", [holds, failures, extraEnds, reworkEnds]),
  { identifier: "TextReason" },
);
const EarlierReason = reasonOf("EarlierReason", [holds, failures]);
const ReworkReason = reasonOf("ReworkReason", [failures, reworkEnds]);
export const WalkReason = reasonOf("WalkReason", [failures]);
/** Why the result taken for a name may be the wrong one. */
export const MatchDoubt = phrasesOf("MatchDoubt", {
  other_words: "words of the name are in neither its title nor its channel",
  other_version: "its title marks another version",
  other_length: "it runs longer or shorter than the name says",
  much_longer: "it is much longer than the other results",
});
export const SeedingProblem = phrasesOf("SeedingProblem", {
  port_closed: "the incoming port is closed",
  tracker_error: "a tracker refused the torrent",
  no_peers: "no peer has asked for pieces",
  disk_error: "the files can't be read",
});

// What the upgrade from old Arroxy brought over and left behind, as
// the import reported it once the user answered, on the `updated` notice.
// `came`: how many settings (the folder and the sign-in source counted
// apart) and profiles (custom ones, and built-ins the user changed) came
// over, and `folder`, the download folder that did.  `left`: what stayed
// in old Arroxy's folder, each named once, with the profile, path or
// setting it names and, for `refused`, why: for a path Arroxy can't use,
// a `NotAToolFile` value with that path (a profile's folder that isn't a
// full path, `relative`), else the code Settings refused it with; what the
// user didn't tick isn't named.  `failed`: why nothing came over;
// `interrupted` is only in a database a core that imported as it built it
// wrote, when its process ended first.
export const ImportLeft = enumOf("ImportLeft", {
  queue: "Your queue",
  history: "Your download history",
  explore_sign_ins: "Sign-ins made in Explore",
  browser_sites: "The sites that read your browser's sign-ins",
  // Only in what 1.0.0 recorded, which brought the other numbers over.
  custom_pacing: "Your own pacing",
  own_pace: "How many downloads at once and how gently: these start as Arroxy's own",
  // Only in what 1.0.0 recorded: an address no request can go out on comes
  // over too, and what needs the network waits (`proxy_unusable`).
  socks4_proxy: "A SOCKS4 proxy",
  proxy_unfit: "A proxy address Arroxy can't use",
  retry_count: "The retry count: Arroxy retries on its own",
  ffprobe_only: "Your own ffprobe without your own FFmpeg",
  hotkey_unfit: "A download shortcut Arroxy can't use",
  template_unfit: "A file name template Arroxy can't use",
  template_site: "The site's address in file names, which is the site's short name here",
  profile_subfolder: "A profile's subfolder",
  icon_unfit: "A profile's icon",
  inside_old_folder: "A file inside old Arroxy's folder",
  refused: "A setting Arroxy refused",
  kept_yours: "One you had already changed here, which stays as you set it",
  explore_hidden: "Explore turned off: it always shows here",
});
export const ImportFailed = phrasesOf("ImportFailed", {
  permission: "Arroxy isn't allowed to read old Arroxy's settings",
  io: "old Arroxy's settings couldn't be read",
  not_a_file: "old Arroxy's settings aren't a file",
  timed_out: "reading old Arroxy's settings took too long",
  too_large: "old Arroxy's settings file is too large",
  unparsable: "old Arroxy's settings file is damaged",
  interrupted: "the import stopped before it finished",
  error: "the import ran into an error",
  gone: "old Arroxy's settings are no longer there",
});
export const ImportLeftLine = struct({
  code: ImportLeft,
  profile: opt(OwnText),
  // The file name template that has no form here, as it was there.
  template: opt(OwnText),
  path: opt(OwnText),
  setting: opt(OwnText),
  reason: opt(OwnText),
  // With reason `this_device_only`: the `arroxy` command that sets it, for
  // the person to run on the core's computer.
  command: opt(OwnText),
});
// The two groups of the import that hold what the person made rather than
// what they set: old downloads and Explore's sign-ins.  Each is offered
// only where old Arroxy left some, and comes over after the answer, so each
// says how far it is.
export const ImportState = enumOf("ImportState", {
  offered: "Waits for the answer",
  left: "Not picked, so it stays in old Arroxy's folder",
  waiting: "Coming over",
  done: "Came over",
  failed: "Couldn't come over",
});
// `finished`, `unfinished` (failed ones too) and `unreadable`: the old
// list's rows by what becomes of them.  `came`, once some have: how many
// are here, `missing` those of the finished whose file isn't where it was.
// Of each group, `failed` says why it couldn't come over, or while it is
// `waiting`, why the last try didn't.
export const ImportDownloads = struct({
  state: ImportState,
  finished: Schema.Int,
  unfinished: Schema.Int,
  unreadable: Schema.Int,
  came: opt(struct({ finished: Schema.Int, unfinished: Schema.Int, missing: Schema.Int })),
  failed: opt(ImportFailed),
});
// `sites`: each site old Explore was signed in to and what becomes of it,
// by name only, never a cookie; `others`: it held cookies of sites Arroxy
// knows no sign-in for, which are never named.  `from`, old Arroxy's folder,
// and `keep`, the hosts whose cookies stay as they are here, are for the
// desktop app, which copies the sign-ins: there only while `waiting`, and
// only for a session on the core's own computer.
export const ImportSignIns = struct({
  state: ImportState,
  sites: arr(
    struct({
      site: OwnText,
      state: enumOf("ImportSiteState", {
        brings: "Its sign-in can come over",
        ended: "Its sign-in had already ended",
        kept_yours: "Already signed in here, which stays",
        came: "Signed in here now",
        again: "Needs signing in again",
      }),
    }),
  ),
  others: opt(Yes),
  from: opt(OwnText),
  keep: opt(arr(OwnText)),
  failed: opt(ImportFailed),
});
export const Imported = struct({
  came: struct({
    settings: Schema.Int,
    profiles: Schema.Int,
    signInSource: Schema.Boolean,
    folder: opt(OwnText),
  }),
  left: arr(ImportLeftLine),
  failed: opt(ImportFailed),
  // What was made there, where the answer covered it, as it is now.
  downloads: opt(ImportDownloads),
  signIns: opt(ImportSignIns),
});
// The import's groups of settings, which its question ticks one by one.
export const ImportGroup = enumOf("ImportGroup", {
  downloads: "Download folder, file names and download preferences",
  network: "Proxy and speed limit",
  preferences: "Look, language, shortcut, clipboard, tray and finished downloads",
  sign_in: "Where sign-ins come from: a cookies file or a browser",
  tools: "Your own yt-dlp and FFmpeg",
  old_downloads: "Your downloads",
  explore_sign_ins: "Sign-ins you made in Explore",
});
// The steps of first start a device's window walks through, in the order
// the `welcome` notice lists them; the window adds the last, Done.
export const FirstStartStep = enumOf("FirstStartStep", {
  import: "Whether to bring over your earlier Arroxy's settings and profiles",
  welcome: "Language and look",
  downloads: "Where downloads go and the profile for new ones",
  background: "How Arroxy works alongside your other apps",
  news: "What this Arroxy has that your earlier one didn't",
  privacy: "Whether usage reports may be sent",
  terms: "What Arroxy is for, and what is up to the user",
});
// A choice of the core's own that first start asks beside the device's:
// the download folder (in the downloads step) and starting at login (in
// the background step, or in the news).
export const FirstStartAsk = enumOf("FirstStartAsk", {
  folder: "Where downloads go",
  login: "Whether Arroxy opens when you log in",
});

// What Reset Arroxy can put back (the `reset_arroxy` record), in the order the core
// does: the downloads first, so none starts again under other settings or
// changes account half way.
export const resetParts = {
  downloads: "The downloads list, unfinished files with it",
  // The AI services a person set and their keys among them.
  sign_ins: "Sign-ins, with where they come from and when they are used",
  profiles: "The person's own profiles",
  settings: "Settings and defaults, with the built-in profiles",
} as const;
export const ResetPart = enumOf("ResetPart", resetParts);
/** Each part's name inside a message. */
export const resetPartNames = {
  downloads: "downloads list",
  sign_ins: "sign-ins",
  profiles: "own profiles",
  settings: "settings",
} as const;

// Going back to old Arroxy (the `rollback` record), one step each, in the
// order a person takes them: what stays as it was, what to undo here
// first, the steps for this install's kind with the file of old Arroxy's
// last release to take, a warning, and how to remove this Arroxy.  Each
// says what to do; none is done for the person.  `file` and `link`: a file
// of that release and where to download it; `command`: one a terminal runs
// on this computer; `folder`: a folder on it.
const fileLink = { file: OwnText, link: OwnText };
const shellCommand = { command: OwnText };
const folder = { folder: PathText };
export const goBack = {
  kept: e(
    "Your earlier Arroxy's settings, profiles, queue, history and sign-ins in {folder} are as they were before this Arroxy came: it only read them. A site you have used here since may ask you to sign in there again",
    folder,
  ),
  kept_somewhere: e(
    "Your earlier Arroxy's settings, profiles, queue, history and sign-ins are as they were before this Arroxy came: it only read them. A site you have used here since may ask you to sign in there again",
  ),
  own_data: e(
    "This Arroxy's own settings stay in {folder}, which your earlier Arroxy never reads",
    folder,
  ),
  turn_off_start_at_login: e(
    "First turn off Start at login here, so no login starts this Arroxy, or your earlier one in its place, once you've gone back",
  ),
  remove_command: e(
    "First remove the arroxy command here, so it runs neither this Arroxy nor your earlier one's program once you've gone back",
  ),
  quit_this: e(
    "Quit this Arroxy from its icon in the menu bar or notification area, so it doesn't keep running beside your earlier one",
  ),
  run_installer: e(
    "Download {file} and run it: it installs your earlier Arroxy over this one and keeps both folders of settings",
    fileLink,
  ),
  winget_pin: e("Then run {command}, or WinGet's upgrades bring this one back", shellCommand),
  scoop_uninstall: e("Run {command}, so Scoop's updates don't bring this one back", shellCommand),
  download_portable: e("Download {file} and run it in place of this one", fileLink),
  brew_uninstall: e(
    "Run {command} first, or Homebrew's upgrades bring this one back",
    shellCommand,
  ),
  replace_app: e(
    "Download {file}, open it and drag Arroxy into Applications, replacing this one",
    fileLink,
  ),
  replace_appimage: e("Download {file} and use it in place of this one's file", fileLink),
  // Never to delete this one's folder: it may be the person's Downloads, or
  // hold files of theirs.
  unpack_tarball: e(
    "Download {file}, unpack it into a new folder and run your earlier Arroxy from there, in place of this one",
    fileLink,
  ),
  flatpak_uninstall: e(
    "Run {command}: it removes this Arroxy's Flatpak and keeps everything it saved",
    shellCommand,
  ),
  flatpak_install: e("Download {file} to your Downloads folder, then run {command}", {
    ...fileLink,
    ...shellCommand,
  }),
  flatpak_mask: e("Then run {command}, or flatpak update brings this one back", shellCommand),
  download: e("Download your earlier Arroxy for this computer from {link}", {
    link: OwnText,
  }),
  banner: e(
    "Your earlier Arroxy offers the new version each time it starts: close its banner and don't press Install, which brings this one back",
  ),
  remove_this: e(
    "Once your earlier Arroxy runs, move out anything you saved in {folder} yourself. Then you can delete the folder: this Arroxy kept its own settings in it",
    folder,
  ),
};

// What a browser the Flatpak doesn't share needs shared.
const browserShare = {
  browser: browserParam,
  files: Schema.Array(OwnText),
  command: OwnText,
};
export const notices = {
  // On a sign-in whose mode reads the local browser and isn't signed in by
  // it, when the read fails or leaves out cookies it couldn't decrypt, as
  // when the system keyring gives no key: `reason` says why, in the words of
  // the tool that read it.
  browser_unreadable: c("sign_in", "Arroxy can't read the cookies of {browser}", {
    browser: browserParam,
    reason: SiteText,
  }),
  // The same, for a Chrome-family browser on Windows that yt-dlp can't read
  // at all: its cookies under app-bound encryption, or its store held open
  // while it runs.
  browser_locked: c("sign_in", "Arroxy can't read {browser}'s sign-ins on Windows", {
    browser: browserParam,
  }), // actions sign_in, use_browser_profile (each Firefox profile), dismiss (the record beside it offers the cookies.txt file)
  // The same, inside the Flatpak, for a browser whose folder, or keyring,
  // its sandbox doesn't share (ARCHITECTURE.md, Sign-ins, "Inside the
  // Flatpak, a browser read says what the sandbox must share"): `files`,
  // the folders to share read-only, as Flatseal's Other files and
  // `flatpak override --filesystem` take them; `command`, the override
  // that shares them.  browser_keyring_not_shared where the keyring is
  // missing too, and its command shares that too.
  browser_not_shared: c(
    "sign_in",
    "Arroxy's Flatpak can't read {browser}'s sign-ins. In Flatseal, add {files} to Arroxy's Other files and restart Arroxy, or run this and restart Arroxy: {command}",
    browserShare,
  ), // actions sign_in, dismiss (the record beside it offers the cookies.txt file)
  browser_keyring_not_shared: c(
    "sign_in",
    "Arroxy's Flatpak can't read {browser}'s sign-ins. Sharing the keyring lets Arroxy reach every secret saved in it, not only {browser}'s. In Flatseal, add {files} to Arroxy's Other files and org.freedesktop.secrets to its session bus Talks and restart Arroxy, or run this and restart Arroxy: {command}",
    browserShare,
  ), // actions sign_in, dismiss (the record beside it offers the cookies.txt file)
  duplicate: c("library", "Already had: ended as a duplicate", kind), // action download_again
  // The same of an action's copy, which may be one of the file its own source
  // was copied from.  `file`: the copy there already.
  copy_had: c("library", "Already had as {file}: ended as a duplicate", {
    ...kind,
    file: SitePathText,
  }), // action download_again
  // The same where the person has it in a folder of their own.  `file`: that file.
  in_own_folder: c("library", "Already in your folder as {file}: not downloaded", {
    ...kind,
    file: SitePathText,
  }), // action download_again
  // `entry`: the nested list it stopped, absent for the task's own list.
  // `entryWord`: what the list's site calls its entries, which a client labels.
  // In a paste's Download report: how many downloads it started, entries
  // that end as duplicates left out (`count`,
  // absent when it can't tell yet, `known` when exact) and how many unticked
  // links it removed (`leftOut`).
  paste_downloading: c("want", "Downloading what the paste takes", {
    count: Schema.optionalKey(Tallied),
    known: Schema.Boolean,
    leftOut: Tallied,
  }),
  // An answer to a list's question, on its report alone: it took so many
  // entries that their downloads are made a part at a time, so the list shows
  // fewer for a moment.
  taken_in_parts: c("choice", "Taking {count}; their downloads appear a part at a time", {
    count: Tallied,
  }),
  kept_first: c("choice", "Kept {count}", {
    count: Tallied,
    of: Schema.optionalKey(Tallied),
    entryWord: EntryWord.strict,
    entry: Schema.optionalKey(EntryId),
  }), // action take_rest
  // A nested list its walk couldn't list, never the list task's failure.
  list_not_walked: c("of_reason", "A list inside it wasn't looked through", {
    entry: EntryId,
    reason: WalkReason,
  }), // action walk_again
  // The list's entries at sites Arroxy's manifest refuses, left undecided
  // so a site lifted later is taken at the next check or Retry.
  // `entry`: the nested list they sit in, absent for the task's own list.
  // `entryWord`: what that list's site calls its entries, as kept_first's.
  sites_refused: c(
    "site",
    "{count, plural, one {# entry is at a site Arroxy doesn't download from} other {# entries are at sites Arroxy doesn't download from}}",
    {
      count: Tallied,
      entryWord: EntryWord.strict,
      entry: Schema.optionalKey(EntryId),
    },
  ),
  // The list's rows that lead to no page Arroxy downloads, such as a
  // site's own "about" page, of which no entry can be made.
  // `entry`: the nested list they sit in, absent for the task's own list.
  // `entryWord`: what that list's site calls its entries.
  entries_unrecognized: c(
    "site",
    "{count, plural, one {# entry leads to a page Arroxy doesn't download} other {# entries lead to pages Arroxy doesn't download}}",
    {
      count: Tallied,
      entryWord: EntryWord.strict,
      entry: Schema.optionalKey(EntryId),
    },
  ),
  // A list task's complete walk whose decisions never added a task, the
  // list's own parts' included, while filters turned `count` entries away:
  // one notice on the task, however deep the lists it walked.
  // Entries not picked, dated before the start or undecided don't count.
  // Its fix is an edit of `filters`, whose report offers the list again.
  // `entryWord`: what the task's own list's site calls its entries.
  nothing_kept: c(
    "choice",
    "Nothing kept to download: {filters} turned {count, plural, one {# entry} other {# entries}} away",
    {
      count: Tallied,
      filters: Schema.Array(ChoiceKey.strict),
      entryWord: EntryWord.strict,
    },
  ), // action add_channel_videos
  // A search's complete walk never added a task, though nobody left a result
  // out and no link of its paste took one: the site gives only a preview of
  // `count` of them (`preview_only`).  Only a new search looks again: what
  // this one decided stays, whoever signs in after it.
  // `entryWord`: what the site calls its entries.
  only_previews: c(
    "site",
    "Nothing to download: {site} gives only a preview of {count, plural, one {# entry} other {# entries}}. With a membership, sign in and search again to find whole ones",
    { ...site, count: Tallied, entryWord: EntryWord.strict },
  ),
  // The result taken for a name (`Input.search.match`) may be the wrong one,
  // so a person should look at it: `why`, the first doubt the core had of it.
  // `words`: the name's words neither its title nor its channel has;
  // `version`: the word of its title that marks another version than the
  // name asks for; `length`: how long it runs, and `asked`, how long the
  // name says.  Gone once a person picks another result, or keeps this one
  // by name.
  check_match: c(
    "choice",
    "Check this one: {why, select, other_words {“{words}” isn't in its title} other_version {it says “{version}”} other_length {its length isn't the one you gave} much_longer {it is much longer than the other results} other {it may be the wrong one}}",
    {
      why: MatchDoubt.strict,
      words: Schema.optionalKey(SiteText),
      version: Schema.optionalKey(OwnText),
      length: Schema.optionalKey(Duration),
      asked: Schema.optionalKey(Duration),
    },
  ),
  // A list task's complete walk, with the incomplete ones before it, kept
  // `count` entries that `filters` couldn't judge: neither the list nor an
  // entry's own page says what they read, such as its views.
  // `entryWord`: what the task's own list's site calls its entries.
  kept_unsaid: c(
    "choice",
    "Kept {count, plural, one {# entry} other {# entries}} that {filters} couldn't judge: the site doesn't say",
    {
      count: Tallied,
      filters: Schema.Array(ChoiceKey.strict),
      entryWord: EntryWord.strict,
    },
  ),
  // A list task's complete walk turned `count` entries away `wrong_kind`,
  // those of its incomplete walks before it included, whether or not it
  // kept others: they have none of the binding kind.  `kind` names what
  // they lack, such as `audio` for silent clips asked as video, or the kind
  // asked where they lack different things.
  // `has`: the kinds those entries have, sorted.
  // `keptNone`: no walk of the task ever added a task.
  // Its fix, when `has` isn't empty and whether or not the walk kept others,
  // is the `again` edit of the list task: a new add of those entries alone
  // as the kind they have, `as_served` when they have several, which
  // fetches none the walk kept.
  // `entryWord`: what the task's own list's site calls its entries.
  entries_wrong_kind: c(
    "choice",
    "{count, plural, one {# entry has no {kind} part, so it wasn't downloaded} other {# entries have no {kind} part, so they weren't downloaded}}",
    {
      count: Tallied,
      ...kind,
      ...has,
      keptNone: Schema.Boolean,
      entryWord: EntryWord.strict,
    },
  ), // action take_kind
  // An attempt went without the site proof its site demands, which the
  // site's minter couldn't make: a newer `bgutils` on the manifest
  // fixes it, for the downloads after it.
  site_proof_missing: c(
    "tool",
    "Went without {site}'s site proof; some formats or subtitles may be missing",
    site,
  ),
  // The site served some of the item's formats only in a form the
  // downloader's tool can't read yet (YouTube's SABR-only streaming, which it
  // turns on per session, or behind a code challenge the tool didn't solve),
  // so the offer may be missing them; a later try may get them.  No sign-in
  // or site proof changes it.
  formats_streamed_only: c(
    "site",
    "{site} sent some formats in a form the downloader can't read yet, so they may be missing; try again later",
    site,
  ),
  took_item: c("choice", "The link names a list too; took the item"), // action take_list
  // A file downloads from the beginning again, its unfinished bytes gone.
  started_over: c(
    "site",
    "{why, select, cannot_continue {Started over: the site can't continue a file from the middle} other {Started over: the file changed at its site}}",
    {
      why: StartOverWhy.strict,
    },
  ),
  // The same, where the drive its file was being saved to lost some of it: it
  // was pulled out and put back, or reported an error, as the file finished.
  started_over_drive: c(
    "folder",
    "Started over: the drive lost part of the file while it was being saved",
  ),
  // A download taken over from the browser, paused since the browser goes on with
  // its own.  The notice ends as the download here goes on.
  browser_goes_on: c(
    "want",
    "{why, select, turned_off {Taking over big downloads was turned off in your browser, which went on with this file} other {Your browser went on with this file}}",
    { why: BrowserGoesOn.strict },
  ),
  // The offer came without the sign-in and the site gives signed-in people
  // more: `what` is the first thing it gives (as the downloader told it),
  // which the notice names.  Actions get_it_signed_in, always_for_site; a
  // list's notice, said once for all its downloads, has neither.
  better_signed_in: c("site", "{site} gives signed-in people more of this", {
    ...site,
    what: SignedInGives.strict,
  }),
  // A post's files Arroxy can't download (as `files_unsupported` says) left
  // out of what it downloads: `count` is how many, `names` names up to
  // three of them.
  files_skipped: c(
    "site",
    "{count, plural, one {# file of this post was left out} other {# files of this post were left out}}: {names}",
    {
      count: Tallied,
      names: SiteText,
    },
  ),
  // The sound a post plays beside its pictures, as TikTok's photo posts do.
  sound_left_out: c(
    "site",
    "This post's sound was left out, as Arroxy downloads only its pictures",
  ),
  // A post whose page no longer says how many files it has in a way Arroxy
  // reads: it has the ones found, and there may be more.
  files_uncounted: c("site", "Couldn't check whether these are all the files of this post"),
  // `won`: the choice that ranked above it, when one did, such as
  // `quality.hdr` for HDR `avoid` over a height cap.
  not_honored: c("choice", "No downloader honors {choice} for this item", {
    ...choice,
    won: Schema.optionalKey(ChoiceKey.strict),
  }),
  // `kind`: the subtitles that needed it.
  container_forced: c("choice", "Made as {container} to embed {kind} subtitles", {
    container: OwnText,
    kind: SubtitleKind.strict,
  }),
  taken_as_served: c("choice", "The item has no {kind} part; taken as served", kind),
  wrong_kind: c("choice", "The list's own item has no {kind} part", { ...kind, ...has }),
  extra_not_made: c("of_reason", "Didn't make {output}", {
    ...output,
    ...track,
    reason: ExtraReason,
  }), // action make_extra
  name_taken: c("folder", "Delivered as {name}: the name was taken", { name: SiteText }),
  // A file that may be a program, in a folder whose programs run by their name:
  // one the core looks for tools in, or one with a tool of the user's own.
  program_renamed: c(
    "folder",
    "Saved as {name}: your computer runs programs from this folder. If you trust the file, take .download off its name",
    { name: SiteText },
  ),
  output_missing: c("library", "Made {output} again: not found where it was", output),
  // Find it's report, per file it relocated (writes.ts, `ResultW`): its
  // new path, the path the result's record showed before, which output of
  // the result it is, and how Arroxy knew it was the file it made.  `of`
  // names the result when it isn't the one Find it was asked of, as a file
  // found beside the one the user picked.
  file_relocated: c("library", "Found at {path}: {by}", {
    path: SitePathText,
    from: SitePathText.annotateKey({ description: "Where the record showed it before" }),
    ...output,
    by: phrasesOf("RelocatedBy", {
      id: "the same file, moved on its drive",
      hash: "the same contents",
      key: "Arroxy's mark for this item is in it",
      pick: "you picked it",
    }).strict,
    of: Schema.optionalKey(
      RefJsonObject.annotateKey({ description: "The result it belongs to, when another one's" }),
    ),
  }),
  // Beside `file_relocated` for a file the user picked that held neither
  // the contents Arroxy delivered nor its mark: relocated all the same, as
  // changed since Arroxy made it, since the user said it is that file.
  file_differs: c("library", "This file differs from the one Arroxy made", {
    path: SitePathText,
  }),
  // A result's transcript saved as a file beside its own (writes.ts,
  // `ResultW`), new or there already with the same text.
  file_saved: c("library", "Saved as {path}", { path: SitePathText }),
  // Something saved to the person's notes: the video's note it was added to.
  note_saved: c("library", "Saved in your notes: {path}", { path: SitePathText }),
  // Open with…'s report: what the person picks there is never told, so nothing
  // says the file was opened.
  asked_on_screen: c(
    "library",
    "Choose the app in the window that opened on the computer Arroxy runs on",
  ),
  // Find it with a file in a folder no look-in folder holds: the folder
  // joined the setting `library.look_in`, so later searches look there.
  look_in_added: c("library", "Arroxy now looks in {folder} for moved files", {
    folder: PathText,
  }),
  // A rework that ended without making its output again, as one that
  // failed or was cancelled: the task is done, its delivered file as it was.
  rework_not_made: c("of_reason", "Didn't make {output} again", {
    ...output,
    reason: ReworkReason,
  }), // action rework, or download_again when refused
  // A rework's new file is delivered, but the old one stays beside it, under a
  // free name where the new file took its own: it couldn't go to the trash, or
  // the drive failed as the new file got its name, so the new one may be missing.
  old_file_kept: c(
    "folder",
    "Arroxy kept the old file at {path}. Check that the new one works before you delete it.",
    {
      path: SitePathText,
    },
  ),
  result_not_found: c(
    "library",
    "The files of the earlier result weren't found; downloading",
    kind,
  ),
  older_versions: c("choice", "Read an older profile or defaults version"), // action current_versions
  // A names change kept the old names on tasks the new ones can't fit.
  path_too_long: c(
    "folder",
    "{count, plural, one {# task kept its old name, which fits} other {# tasks kept their old names, which fit}}",
    counted,
  ),
  name_shortened: c("folder", "The name was shortened to fit: {name}", { name: SiteText }),
  // An app, a disk image or an archive on a drive that can't hold the mark
  // browsers put on what they download, which this system reads before the
  // file first opens.  The file itself is whole.
  mark_not_kept: c(
    "folder",
    "This drive can't keep the mark that a file came from the internet, so {system} won't check it before it opens",
    { system: phrasesOf("MarkSystem", { windows: "Windows", macos: "macOS" }).strict },
  ),
  // Delivered whole: SponsorBlock had no segments for it yet, or couldn't
  // be reached within the wait it gets.
  segments_missing: c("site", "No SponsorBlock segments, so nothing was cut or marked", {
    why: enumOf("SegmentsMissing", {
      none_yet: "SponsorBlock has no segments for it yet",
      unreachable: "SponsorBlock couldn't be reached",
    }).strict,
  }), // action rework (Cut again)
  subtitles_missing: c("site", "No subtitles in {languages}", {
    languages: Schema.Array(SiteText),
  }),
  // Every sound track the item serves is dubbed by AI or describes the
  // picture, so the default took one of them: the first, in its language.
  only_dubbed_sound: c("site", "Every sound track is AI-dubbed or described; took the first", {
    language: Schema.optionalKey(SiteText),
  }),
  // A file type that holds one sound track took one of several;
  // `languages`, those left out (`und`, unknown).
  one_sound_track: c("choice", "{container} holds one sound track; left out: {languages}", {
    container: OwnText,
    languages: Schema.Array(SiteText),
  }),
  // A file came with more sound tracks than its site told of, as a direct
  // link's may, and not all were taken: `count` were left out, `languages`
  // names some of theirs, `named` says whether that is all of them.  `why`:
  // the sound tracks choice, a file type that holds one (`container`), or both;
  // or those the site told of came `empty`.
  sound_tracks_left_out: c(
    "choice",
    "{count, plural, one {# sound track of this file was left out} other {# sound tracks of this file were left out}}{named, select, all {: {languages}} some {, among them {languages}} none {} other {}}. {why, select, type {{container} holds one: to keep them, pick a type that holds several, such as M4A} choice {To keep them, set Sound tracks to All of them and download it again} both {To keep them, set Sound tracks to All of them, pick a type that holds several, such as M4A, as {container} holds one, and download it again} empty {The site sent {count, plural, one {it} other {them}} empty} other {}}",
    {
      count: Tallied,
      languages: Schema.Array(SiteText),
      named: enumOf("TracksNamed", {
        all: "Every one left out is named",
        some: "Some of those left out are named",
        none: "The file says no language of those left out",
      }).strict,
      why: enumOf("TracksLeftOutBy", {
        choice: "By the Sound tracks choice",
        type: "The file type holds one sound track",
        both: "Both the choice and the file type",
        empty: "The files the site sent for them hold no sound",
      }).strict,
      container: Schema.optionalKey(OwnText),
    },
  ),
  // Picked subtitle tracks the item no longer serves; the rest are taken.
  subtitle_tracks_gone: c("site", "The site didn't offer some subtitle tracks picked", goneTracks), // actions pick_tracks_again, use_track_languages
  subtitles_not_embedded: c("choice", "Subtitles weren't embedded"), // action rework (Embed now)
  // The subtitle tracks the download went on without, where others came or
  // several were asked for: all in one.  Actions rework (Embed now) and
  // make_extra (Retry), each while the file, or those beside it, lack one;
  // take_languages for a subtitles-only download.
  subtitle_tracks_missing: c("of_reason", "Some subtitles are missing", {
    ...goneTracks,
    reason: ExtraReason,
  }),
  // A container the user or a built-in chose can't hold a track: the track
  // is dropped, never the container changed.
  track_dropped: c("choice", "A {kind} subtitle track was left out: {container} can't hold it", {
    kind: SubtitleKind.strict,
    container: OwnText,
    language: Schema.optionalKey(SiteText),
  }),
  // A subtitle track left out of the file for what it holds: no words in
  // the stretch kept, such as one cue of a space, or none Arroxy can read.
  // The file is made with the other tracks.
  subtitle_left_out: c("site", "The {language} subtitles were left out: {why}", {
    language: SiteText,
    why: subtitleLeftOut,
  }),
  // A styled track embedded or written as plain text: its words kept, its
  // fonts, colours and positions dropped, where `container` (or the
  // subtitle format chosen) holds no styles.
  styles_dropped: c("choice", "The {language} subtitles lost their styles in {container}", {
    container: OwnText,
    language: SiteText,
  }),
  // A caption track Arroxy won't read for a transcript: past 50 MB or
  // 200,000 cues, so a hostile file can't exhaust the core.
  subtitle_too_large: c("site", "The captions are too large to make a transcript from", {
    language: Schema.optionalKey(SiteText),
  }),
  // An edit of a built-in changed a value its name names, such as Smart TV
  // 1080p capped at 720p.
  rename_suggested: c("choice", "The name no longer says what {profile} sets", {
    profile: ProfileKey,
  }),
  live_gap: c("site", "The recording missed {from} to {to}", { from: Instant, to: Instant }), // action download_again
  live_gap_ahead: c(
    "want",
    "Pausing leaves a gap in {count, plural, one {# live recording} other {# live recordings}}",
    counted,
  ), // a dry run's
  part_gone: c("site", "One part was removed at its site", { part: PartId }),
  // What arrived is below what the plan picked, such as a site serving
  // less mid-download or a format no longer served.
  quality_below: c("site", "Arrived at {arrived}, below the {picked} picked", {
    picked: SiteText,
    arrived: SiteText,
  }),
  // The site served surround sound the download couldn't get, and stereo,
  // which it took.
  stereo_taken: c("site", "The surround sound couldn't be downloaded, so this has stereo sound"),
  // Convert made the picture `to` from what the site served, `from`.
  picture_converted: c(
    "choice",
    "Converted the picture to {to}: the site serves this video only as {from}",
    converted,
  ),
  // Convert brought the picture's frame rate, `from`, down to the cap, `to`.
  // `why`: the site serves none at or under it at the picture's `height`, or
  // only the download is known to be above it.  `motion`: `from` isn't a multiple of
  // `to`, so the pictures left come at uneven times.
  frame_rate_converted: c(
    "choice",
    "Converted the picture to {to} fps: {why, select, site {the site serves {height}p only at {from} fps} download {the download was at {from} fps} other {}}{motion, select, uneven {. Motion may stutter, as {from} pictures a second don't divide evenly into {to}} even {} other {}}",
    {
      to: Schema.Int,
      from: Schema.Int,
      why: enumOf("FrameRateOver", {
        site: "The site serves this height only above the cap",
        download: "The download is above the cap",
      }).strict,
      height: Schema.optionalKey(Schema.Int),
      motion: enumOf("Motion", {
        even: "Every picture kept comes at an even time",
        uneven: "The pictures kept come at uneven times",
      }).strict,
    },
  ),
  // An H.264 picture converted again so every app plays it: its frame rate
  // varied, or it wasn't 8-bit 4:2:0.
  picture_made_playable: c(
    "choice",
    "Converted the picture to a constant frame rate and 8-bit colour, which every app plays",
  ),
  // A graphics card's encoder that passed its test failed this picture, so
  // the processor converted it, and the card is tested again before the
  // next conversion.
  encoder_fallback: c(
    "tool",
    "The graphics card couldn't convert this video, so the processor did",
    encoder,
  ),
  // An HDR picture converted to H.264, which its players show only in SDR.
  made_sdr: c("choice", "Made HDR into SDR: H.264 players don't show HDR"),
  // An exact cut's 10-bit picture came out 8-bit: the tool's encoder for its
  // codec can't keep 10 bits.  The `_sdr` one was HDR, which 8 bits can't
  // hold, so it was made SDR; the `_retagged` one, too, but the tool lacks
  // the filter that converts the colours, so they look washed out.
  picture_made_8bit: c("tool", "Made the picture 8-bit: this FFmpeg's encoder can't keep 10 bits"),
  picture_made_8bit_sdr: c(
    "tool",
    "Made HDR into 8-bit SDR: this FFmpeg's encoder can't keep 10 bits",
  ),
  picture_made_8bit_retagged: c(
    "tool",
    "Made HDR into 8-bit SDR without converting its colours: this FFmpeg can't keep 10 bits or convert colours",
  ),
  // The site serves no H.264 picture for this video and Convert was off, so
  // the file may not play on some TVs; Convert it remakes it from the file
  // delivered.
  no_h264: c(
    "choice",
    "The site serves no H.264 picture for this video, so it may not play on some TVs",
  ),
  // The converted file is larger than what was downloaded, in bytes; it
  // is kept, as Convert always gives the codec picked.
  converted_larger: c(
    "choice",
    "Converted the picture to {to}: {after} bytes, larger than the {before} downloaded",
    { to: ConvertTarget.strict, before: Bytes, after: Bytes },
  ),
  // The converted file is smaller than what was downloaded, both in bytes.
  converted_smaller: c(
    "choice",
    "Converted the picture to {to}: {after} bytes instead of {before}",
    { to: ConvertTarget.strict, before: Bytes, after: Bytes },
  ),
  // H.264 with Convert in a file type a layer set that not every app
  // plays, which stays as set.
  container_may_not_play: c(
    "choice",
    "Made as {container}, which not every app plays; MP4 plays everywhere",
    { container: OwnText },
  ),
  // Even loudness's tags couldn't be added: an MP4 or M4A holds them as
  // freeform items Arroxy writes itself, which a fragmented file can't take
  // and a file of several sound tracks has no place for, as they are the
  // file's, not a track's; or a sound or chapter couldn't be measured.  The
  // file is kept as it was made.
  loudness_not_tagged: c(
    "choice",
    "Couldn't add the loudness tags to this {container} file; it plays at its own loudness",
    { container: OwnText },
  ),
  // Split into chapters acted on the offer's chapters, but what the file
  // kept holds fewer than two: the whole file is the media.
  not_split: c("choice", "Not split into chapters: what was kept holds fewer than two"),
  // It holds two or more, but its picture has no keyframe to begin the second
  // on, and the cut was to fall on keyframes: `choice` set to `value`, an exact
  // cut, splits it.
  not_split_on_keyframes: c(
    "choice",
    "Not split into chapters: this video can't be cut there without re-encoding it. To split it anyway, set “{choice}” to “{value}” and download it again",
    { choice: ChoiceKey.strict, value: OwnText },
  ),
  container_replaced: c(
    "choice",
    "Made as {used}: the picture can't go into {asked} without re-encoding",
    {
      asked: OwnText,
      used: OwnText,
    },
  ),
  // The core's record: a manifest was refused, the last good one kept.
  // The core's record: the manifest in use has expired and no newer one
  // could be fetched; the tools it lists keep working.
  manifest_stale: c("tool", "Arroxy couldn't check for newer tools"),
  // The core's record: another program has held the database for more than
  // 5 s; downloads go on when it lets go.
  database_held: c(
    "data",
    "Another program is holding Arroxy's database; downloads go on when it lets go",
  ),
  // The core's record: the disk with the data folder refuses writes for want of
  // room, until there is some again.  `downloads`: a download waits for room on
  // the same disk too, so both are one trouble.
  disk_full: c(
    "data",
    "The drive with Arroxy's data {downloads, select, true {and your downloads } other {}}is full, so nothing new can be saved. Free up some room: downloads then go on by themselves.",
    { path: OwnText, downloads: Schema.Boolean },
  ),
  // The core's record: Arroxy stopped in the middle of a reset (the
  // `reset_arroxy` record), and the next start ended it: the parts it put
  // back, and any that stayed, as one that had grown past the person's yes.
  reset_finished: c(
    "data",
    "Arroxy stopped in the middle of a reset and has finished it: {parts}",
    {
      parts: Schema.Array(ResetPart.strict),
    },
  ), // action dismiss
  reset_not_finished: c(
    "data",
    "Arroxy stopped in the middle of a reset, and this wasn't reset: {parts}",
    { parts: Schema.Array(ResetPart.strict) },
  ), // action dismiss
  // The core's record: a tool only a person can get past, told as soon as
  // its setup fails, whether or not a download waits for it.
  tool_blocked: c("tool", toolBlocked.message, toolBlocked.params), // actions retry_tool, show_folder, install_tool
  tool_changed: c("tool", toolChanged.message, toolChanged.params), // actions retry_tool, show_folder, install_tool
  tool_check_failed: c("tool", toolCheckFailed.message, toolCheckFailed.params), // actions retry_tool, install_tool
  no_tool_for_platform: c("tool", noToolForPlatform.message, noToolForPlatform.params), // action install_tool
  // The core's record: a tool whose build no source served for a second
  // try in a row, offline or refused, while no version of it runs;
  // Arroxy tries again by itself, so it needs no person.  A network that
  // blocks the tool's server looks the same, so its words say a VPN or
  // proxy may be needed.
  tool_unreachable: c(
    "tool",
    "{tool} can't be set up: Arroxy can't download it and keeps trying. If you're online, a VPN or proxy may be needed: turn on its system proxy or TUN mode, or set a proxy in Arroxy's settings.",
    { tool: OwnText },
  ), // actions use_proxy, show_setting (route), install_tool
  // The core's record: a tool's newest version doesn't fit on the drive with
  // the tools folder, `path`, first setup or update; Arroxy tries again by
  // itself, and an older version, if there is one, runs meanwhile.
  tool_no_room: c(
    "tool",
    "{tool} can't be set up or updated: the drive with {path} is full. Free up about {missing}, and Arroxy does it by itself.",
    { tool: OwnText, path: OwnText, missing: Bytes },
  ),
  // The report of a `use_proxy`, whose Undo sets the route as it was.
  // Like this computer, a site that computer's proxy leaves out goes directly.
  route_through: c(
    "network",
    "{by, select, app {Arroxy now connects through {address}, for every site} computer {Arroxy now connects like this computer, through {address}} other {Arroxy now connects through {address}}}",
    { address: OwnText, by: proxyBy },
  ), // action undo
  // The core's record, while a tool's own file is set: what it
  // costs, told before the setting takes effect too (its write's report).
  own_tool: c(
    "tool",
    "Arroxy won't update or test your own {tool}. Keeping it up to date and safe is up to you: an old one can break downloads.",
    ownTool,
  ), // action reset_tool
  own_tool_missing: c("tool", ownToolMissing.message, ownToolMissing.params), // action reset_tool
  // The core's record: what keeps the person's Telegram bot, which answers them,
  // from working until they act (the contract's `TelegramTrouble`, but for
  // Telegram out of reach, which is tried again by itself).
  telegram_key_gone: c(
    "sign_in",
    "Your Telegram bot stopped working: Telegram no longer takes its key",
  ), // actions show_telegram, dismiss
  telegram_bot_taken: c("sign_in", "Your Telegram bot stopped working: another program uses it"), // actions show_telegram, dismiss
  telegram_bot_stopped: c("want", "You stopped your bot in Telegram, so it can't write to you"), // actions show_telegram, dismiss
  // Told by the dry run of Sign out and of Switch account on an agent program's
  // own account, which the person uses outside Arroxy too.
  signs_out_everywhere: c(
    "sign_in",
    "{name} will be signed out everywhere on this computer, in your terminal too",
    { name: OwnText },
  ),
  // Of the removal of a second account that couldn't be signed out: on macOS its
  // sign-in lies in the Keychain, where only the program itself finds it.
  sign_in_stays: c(
    "sign_in",
    "{name} couldn't be signed out, so its sign-in is still on this computer. Once the program works again, start Arroxy anew, and it signs it out",
    { name: OwnText },
  ),
  switches_everywhere: c(
    "sign_in",
    "{name} will use the new account everywhere on this computer, in your terminal too",
    { name: OwnText },
  ),
  manifest_rejected: c("tool", "Arroxy refused an update of its tools: {why}", {
    why: phrasesOf("ManifestRejection", {
      signature: "its signature didn't check",
      older: "it is older than the list in use",
      expired: "it has expired",
    }).strict,
  }),
  seeding: c("network", "Seeding: {problem}", { problem: SeedingProblem.strict }),
  seeding_stopped: c("want", "Removing its result stopped seeding"), // a remove's report
  // An edit to a folder or names after that output was delivered; `of`
  // names the downloads it wasn't changed for.
  change_not_made: c("choice", "{choice} wasn't changed for {output}, already delivered", {
    ...choice,
    ...output,
    ...counted,
  }),
  // The record it names is `of`; its action removes it, or for a setting
  // or the defaults, which can't be removed, unsets it.
  unmanaged: c("config", "Owned by {owner} but no longer in its batch", {
    owner: OwnText,
    of: RefJsonObject,
  }), // action remove or unset
  subscription_exists: c("choice", "Already subscribed to this list and kind", {
    key: OwnText,
  }), // action apply_choices
  start_at_login_on: c("lifetime", "Arroxy now starts at login, so checks run"),
  start_at_login_left_on: c("lifetime", "No subscription is left; Arroxy still starts at login"), // action turn_off_start_at_login
  // The core's record: where the law asks first, reports wait
  // for the user's answer to this one question; an answer is the
  // `usage_reports` setting's value.
  usage_reports_unanswered: c(
    "config",
    `Allow anonymous usage reports? ${usageReportsSend}. Nothing is sent until you answer`,
  ), // actions allow_usage_reports, decline_usage_reports
  // The core's record: where the law asks first and the user's yes came
  // before reports said what was used, that waits for a new answer while the
  // earlier reports go on.  It names all that goes out, so one yes covers it
  // all; a no turns them all off, being the one setting's.
  usage_reports_uses_unanswered: c(
    "config",
    `Usage reports now say more. Still allow them? ${usageReportsSend}`,
  ), // actions allow_usage_reports, decline_usage_reports
  // The core's record, where reports go out from the first start and the
  // law asks only that the user is told and may turn them off.
  usage_reports_on: c("config", `Anonymous usage reports are on. ${usageReportsSend}`), // actions keep_usage_reports, turn_off_usage_reports
  // The core's record, for a person's client: nobody has read what Arroxy is
  // for, so downloads added in it wait (the hold `terms_unread`).  `updated`: this core had downloads before
  // it first asked, and those go on.  A client shows the whole text (the client
  // package's terms.ts) with the action, never the action alone.
  terms_unanswered: c(
    "want",
    "Downloads you add in Arroxy's window wait until you have read what Arroxy is for and what is up to you{updated, select, true {. Downloads you already added keep running} other {}}",
    { updated: Schema.Boolean },
  ), // action understand
  // On an add's report to a client with no page to show, such as the CLI, an
  // agent's or the browser extension, once to each kind: what using Arroxy
  // means, while nobody has answered `terms`.  It asks nothing and holds
  // nothing.
  terms_note: c(
    "want",
    "By using Arroxy, you agree to download only what you have the right to. Full terms: {page}",
    { page: OwnText.annotateKey({ description: "The page with the full terms" }) },
  ),
  // The core's record, while one of the core's own first-start questions
  // stands (first-start.ts, `coreQuestions`): where downloads go, which no
  // client answered yet.  Unanswered, each goes to its kind's folder.
  download_folder_unanswered: c(
    "config",
    "Where should downloads go? Until you answer, each goes to your usual folder for its kind, such as your videos or music folder",
  ), // actions keep_sorted_by_kind, choose_download_folder
  // The same, where a login can start Arroxy: whether it should.
  start_at_login_unanswered: c(
    "config",
    "Open Arroxy when you log in? Your downloads then continue without you opening it. Until you answer, it doesn't start at login",
  ), // actions start_at_login, turn_off_start_at_login
  profile_removed_active: c(
    "choice",
    "{count, plural, one {# device used this profile and now uses {profile}} other {# devices used this profile and now use {profile}}}",
    {
      ...counted,
      profile: ProfileKey,
    },
  ), // `profile` is the one they moved to
  // On a profile's removal: its sites' lines are switched off, so their links
  // go by the next line; its Undo switches them on again.
  profile_removed_sites: c(
    "choice",
    "{count, plural, one {# site used this profile, which is off for it now} other {# sites used this profile, which is off for them now}}",
    {
      ...counted,
    },
  ),
  // On a profile's removal: the lines for kinds of link, and for a link with
  // one thing, that gave this profile and are off now, by their settings.
  profile_removed_lines: c(
    "choice",
    "{count, plural, one {# line of Profiles for links used this profile and is off now} other {# lines of Profiles for links used this profile and are off now}}",
    { count: Tallied, lines: Schema.Array(OwnText) },
  ),
  // On a device's own record: a removal moved it from `profile` to `now`,
  // until it picks one again or a client dismisses the notice.
  device_profile_removed: c("choice", "Its profile {profile} was removed, so it uses {now}", {
    profile: ProfileKey,
    now: ProfileKey,
  }), // actions dismiss, restore_profile
  // On the item of a feedback send that went out: `report` is the id
  // the core made, which the person may quote to the maintainers.  Nothing
  // stores it, so this notice is the only place it is ever shown.
  feedback_sent: c("network", "Feedback sent: report {report}", { report: OwnText }),
  // Beside `feedback_sent`, when the report went out without some of its
  // screenshots: `count` of them weren't stored.  The core can't tell a full
  // intake from a limit or an error, so it names no cause.
  feedback_sent_without_images: c(
    "network",
    "Report sent without {count} of its screenshots: the feedback service didn't store them",
    { count: Schema.Int },
  ),
  // The asks (packages/core/src/asks.ts); `milestone`: the one reached.
  feedback_ask: c(
    "config",
    "Enjoying Arroxy? You've finished {milestone} downloads. Tell us what works and what doesn't.",
    { milestone: Schema.Int },
  ), // actions send_feedback, not_now
  // The star ask (packages/core/src/asks.ts).
  star_ask: c("config", "Enjoying Arroxy? A star on GitHub helps others find it.", {
    milestone: Schema.Int,
  }), // actions star_on_github, not_now
  // The tip due now (packages/core/src/tips.ts), for a person's own client
  // alone, which words each `tip` itself; `fresh`: an update brought what it
  // tells of, which a client marks New.
  tip: c("config", "A tip about something Arroxy can do", {
    tip: TipId.strict,
    fresh: Schema.Boolean,
  }), // actions show_tip (none on a view's), got_it
  // On a device's own record, while its window's first start is open:
  // `steps` the window walks in order before its last, Done, and `asks` the
  // core's own choices it asks within them, so a second device is asked
  // only its own.  The import's answer changes both.  `folders`: where
  // "Sorted by kind" sends each library type (a place, the types that land
  // there) and the place "All in one folder" suggests.  The one action is
  // Dismiss, which finishing or skipping sends.
  // On a device's own record, while its window's first start is open and
  // the language its person asked for has no words (its record's
  // `lacking`), until a vote for that language went or a client dismissed
  // it: the offer to ask for it.  The device's language by its name.
  language_offer: c("config", "Want Arroxy in {language}?", { language: OwnText }), // actions ask_for_language, dismiss
  // On a device's own record, for a person who used Arroxy before a link's
  // kind could pick its profile: the offer to switch those lines on
  // (ARCHITECTURE.md, Adds and subscriptions, "Which profile a link gets").
  // `profile`: the one they mostly pick by hand in place of their own, which
  // the action makes this device's too; absent where there is none to
  // propose.  `sites`: how many sites keep a profile of their own, and `site`
  // which, when it is one.
  link_profiles: c("config", "New: Arroxy can pick the profile by itself, by what a link is", {
    profile: Schema.optionalKey(ProfileKey),
    sites: Tallied,
    site: Schema.optionalKey(SiteKey),
  }), // actions turn_on_link_profiles, dismiss
  welcome: c("config", "This device hasn't finished first start", {
    steps: Schema.Array(FirstStartStep.strict),
    asks: Schema.Array(FirstStartAsk.strict),
    folders: Schema.Struct({
      sorted: Schema.Array(
        Schema.Struct({ place: OwnText, types: Schema.Array(LibraryType.strict) }),
      ),
      one: OwnText,
    }),
  }), // action dismiss
  // The core's record: this version runs and no client dismissed its
  // notice yet, once per version for every client.
  // After old Arroxy, while the import's question is open, it asks it in
  // place of its Dismiss; `imported`: once answered, what came over.
  // Never "is installed": the portable tells it too.
  updated: c("update", "You now have Arroxy {version}", {
    version: OwnText,
    imported: Schema.optionalKey(Imported.strict),
  }), // actions release_notes, dismiss, choose_sites
  // The same notice while the import's question is open, saying what the
  // answer decides: its actions are preview_import and start_fresh, in place
  // of Dismiss, and it is the one first-start question until answered.
  updated_asks: c(
    "update",
    "You now have Arroxy {version}. What you had in your earlier Arroxy hasn't come over: choose what comes over, or start fresh",
    { version: OwnText },
  ), // actions release_notes, preview_import, bring_over_everything, start_fresh
  // The core's record: the import's second question, for a person who
  // answered the first in a release that couldn't bring over their old
  // downloads or Explore's sign-ins; it lists only those (ImportRecord,
  // `second`).
  old_data_asks: c(
    "update",
    "Arroxy can now bring over more from your earlier Arroxy: choose what comes over, or leave it behind",
  ), // actions preview_import, bring_over_everything, leave_behind
  // Once the second question is answered: what became of each, until dismissed.
  old_data_came: c("update", "From your earlier Arroxy", {
    imported: Imported.strict,
  }), // action dismiss
  // The core's record, to the clients on its own computer, once: Aurora was
  // the look of the person's earlier Arroxy, and is their theme here now
  // (`aurora_back`), or may have been (`aurora_offered`).
  aurora_back: c(
    "update",
    "Aurora is back: the moving sky from your earlier Arroxy is your theme again",
  ), // actions use_arroxy_theme, dismiss
  aurora_offered: c(
    "update",
    "Aurora, the moving sky your earlier Arroxy could have, is now a theme here",
  ), // actions use_aurora, dismiss
  // On a paused download that came from old Arroxy, where it had failed,
  // until it is resumed: `reason`, why, where old Arroxy's own code means
  // what one here does, and `said`, what the tool said then, in its words.
  failed_before: c("site", "It failed in your earlier Arroxy", {
    reason: Schema.optionalKey(EarlierReason),
    said: Schema.optionalKey(SiteText),
  }),
  // The core's record, once Get subtitles for several has ended, until it is
  // dismissed, or another begins: how many of those it was `asked` for have
  // not all their subtitles, which each one's `transcriptChecked` says why of.
  subtitles_incomplete: c(
    "site",
    "{count} of {asked, plural, one {# video} other {# videos}} didn't get all their subtitles",
    { count: Schema.Int, asked: Schema.Int },
  ), // actions text_again, dismiss
  // The core's record: Arroxy `version`, newer than the `current` one that
  // runs, is offered, until a client dismisses it; its actions are the
  // update's (the queue's `update`, `cancel_update`, `restart_to_update`, or
  // the portable version's `switch_to_installed` and `download_new_file`)
  // and dismiss, and the queue's `update` says how this install takes it.
  update_available: c("update", "Arroxy {version} is available; you have {current}", {
    version: OwnText,
    current: OwnText,
  }),
  // The core's record: the last Install's download of `version` ended
  // without a checked copy, until the next Install, a newer version or the core's next start (see docs/adr/0011-every-request-on-the-users-route.md); the queue's
  // `update` action tries again.  It stands in for `update_available`, whose
  // dismiss it carries while no client has dismissed that one.
  update_not_downloaded: c("update", "Arroxy {version} didn't download: {why}", {
    version: OwnText,
    why: phrasesOf("UpdateNotDownloaded", updateNotDownloaded).strict,
  }),
  earlier_entries: c("choice", "The edit applies from today; earlier entries can be added once"), // action add_earlier_entries
  // An edit of an entry filter that a list task's walk reads: the entries
  // its add decided stay decided, so the edit's report offers the list
  // again as a one-off add under the edited filter.  `task`: that list task.
  filter_edited: c("choice", "Entries already decided stay so; the list can be added again", {
    task: TaskId,
  }), // action add_list_again
  // In the report of a Remove that named a list's task by itself.  `count`:
  // the downloads under it still to come.
  list_removed_alone: c(
    "choice",
    "Only the list was removed. {count, plural, one {# of its downloads is} other {# of its downloads are}} still in Downloads",
    { count: Tallied },
  ),
  // In the report of a Try now that goes out as the person's account though
  // `site` is closed to that: what it may cost, which its dry run says first.
  account_at_risk: c(
    "site",
    "{site} is turning downloads away for now. Asking it sooner with your account may get the account locked, or make the wait longer",
    site,
  ),
  // The same of a download that asks first (`SignInWhy`, `ask_first`): why it
  // may have.
  account_from_elsewhere: c(
    "sign_in",
    "This wasn't added from a page of {site}, or it came from a private window, from another browser, profile or container than your sign-in, or from your browser's own downloads, or your browser didn't say whether you're still signed in there, or that sign-in changed. Go on only if you want it downloaded with your {site} account",
    site,
  ),
  choice_retired: c("choice", "{choice} is no longer honored", choice),
  entry_removed: c("library", "Its task was removed without a result"), // action add_item_again
  left_out_of_export: c("config", "Left out of a portable export: it can't exist without {path}", {
    path: PathText,
  }),
};
/**
 * The notices whoever waited for a download hears as it ends (`WaitAnswer`'s
 * `made`): what its files have less of than was asked, or that they need a
 * second look.  The rest, such as a shortened name or a picture converted as
 * asked, stay on its record.  A new notice that says either is named here too.
 */
export const endingNotices = [
  "quality_below",
  "stereo_taken",
  "subtitles_missing",
  "subtitle_tracks_gone",
  "subtitle_left_out",
  "subtitle_too_large",
  "subtitles_not_embedded",
  "subtitle_tracks_missing",
  "track_dropped",
  "styles_dropped",
  "one_sound_track",
  "sound_tracks_left_out",
  "only_dubbed_sound",
  "extra_not_made",
  "part_gone",
  "files_skipped",
  "sound_left_out",
  "files_uncounted",
  "live_gap",
  "segments_missing",
  "not_split",
  "not_split_on_keyframes",
  "not_honored",
  "taken_as_served",
  "no_h264",
  "picture_made_8bit",
  "picture_made_8bit_sdr",
  "picture_made_8bit_retagged",
  "container_may_not_play",
  "container_replaced",
  "container_forced",
  "loudness_not_tagged",
  "site_proof_missing",
  "formats_streamed_only",
  "rework_not_made",
  "old_file_kept",
  "started_over",
  "started_over_drive",
  "mark_not_kept",
] as const satisfies ReadonlyArray<keyof typeof notices>;
/** The notices of a task that ended as a duplicate; a filter by one finds none of the others. */
export const duplicateNotices = [
  "duplicate",
  "copy_had",
  "in_own_folder",
] as const satisfies ReadonlyArray<keyof typeof notices>;
/** The same of a list's own task: why it made nothing, which entries it left out, or kept unjudged. */
export const listEndingNotices = [
  "nothing_kept",
  "only_previews",
  "kept_first",
  "kept_unsaid",
  "sites_refused",
  "entries_unrecognized",
  "entries_wrong_kind",
  "wrong_kind",
  "list_not_walked",
] as const satisfies ReadonlyArray<keyof typeof notices>;

// Why a screen turned an entry away.  An entry turned away because another
// entry of the add with the same item was, under the same choices about
// items, carries that decision's own code, with `params.sameItemAs`.  "Already had" is no decision: the kept entry's
// task ends as a duplicate.
const same = { sameItemAs: Schema.optionalKey(OwnText) };
// How an entry missed a filter with two ends; absent for the others, and for
// one turned away before Arroxy 1.4.
export const FilterMiss = phrasesOf("FilterMiss", {
  short: "Shorter than the filter takes",
  long: "Longer than the filter takes",
  old: "Dated before the filter's days",
  new: "Dated after the filter's days",
  few: "Seen fewer times than the filter takes",
  many: "Seen more times than the filter takes",
  live: "Live now or to come, which the filter leaves out",
  recorded: "Not live, which is all the filter takes",
});
export const turnedAway = {
  filter: e("Filtered out by “{filter}”", {
    filter: ChoiceKey.strict,
    miss: Schema.optionalKey(FilterMiss.strict),
    ...same,
  }),
  before_start: e("Dated before the subscription's start", same),
  wrong_kind: e("Has no {kind} part", { ...kind, ...has, ...same }),
  not_picked: e("Not picked", same),
  // A search's result the site gives only a preview of to someone not signed
  // in, as SoundCloud does of the tracks it plays to its members alone.
  preview_only: e("Only a preview", same),
  // A paste's entry that another ticked link of the paste, `input` (its
  // index), downloads alone, which no answer picked.
  pasted_as: e("Another link of the paste downloads it", { input: Schema.Int, ...same }),
};
// How many entries a list left out, by why (`TaskRecord.leftOut`): a
// turn-away in few enough words to stand beside the others in one line.  Never
// what a person's own pick left out.
const left = { count: Tallied };
export const leftOutFor = {
  too_short: e("{count} too short", left),
  too_long: e("{count} too long", left),
  length: e("{count} of another length", left),
  too_old: e("{count} too old", left),
  too_new: e("{count} too new", left),
  date: e("{count} from other days", left),
  few_views: e("{count} with too few views", left),
  many_views: e("{count} with too many views", left),
  views: e("{count} by views", left),
  live: e("{count} live", left),
  not_live: e("{count} not live", left),
  title: e("{count} by title", left),
  position: e("{count} by place in the list", left),
  language: e("{count} in other languages", left),
  size: e("{count} of another size", left),
  before_start: e("{count} from before the subscription", left),
  wrong_kind: e("{count} without {kind}", { ...left, ...kind }),
  preview_only: e("{count} only a preview", left),
  // By a filter this list has no words for.
  other: e("{count} by other filters", left),
};
// Why a draft answer to a list's question would turn an entry away
// (`Planned.screened`): the screen's reasons.  No decision carries these.
export const draftTurnedAway = {
  ...turnedAway,
};

// A wait's own codes.  `held` reads as its hold: the wait carries the hold,
// whose code, params and cause a client words, and the core's message is
// the hold's, so the wait has no words of its own to say it twice.
export const waits = {
  question: c("choice", "Waiting for an answer"),
  paused: c("want", "Paused by {by}", { by: PausedBy.strict }),
  held: c("of_reason", "Held"),
  turn: c("queue", "Waiting for its turn"),
  quiet: c("network", "No answer from {site} yet", site),
};

// The installer the core downloaded, which only the app there runs.
const downloadedInstaller = {
  version: OwnText.annotateKey({ description: "The downloaded release, such as 1.4.0" }),
  file: OwnText.annotateKey({
    description: "The downloaded installer, on the core's machine",
  }),
  size: Schema.Int.annotateKey({ description: "The installer's size in bytes" }),
  sha512: OwnText.annotateKey({
    description: "The installer's SHA-512 in base64, as the feed lists it",
  }),
};

// `carries`: `call`, sent unread; `input`, a call with a slot the client
// fills (decode.ts, `forward`); `none`, only a person can do it
// (ARCHITECTURE.md, Failures, "A failure always means"), and it may lead to
// no call, as Show folder doesn't.
interface ActionEntry<Q extends P = P> extends Entry<Q> {
  readonly carries: "call" | "input" | "none";
}
const a = <const Q extends P = {}>(
  message: string,
  params: Q = {} as Q,
  carries: ActionEntry["carries"] = "call",
): ActionEntry<Q> => ({
  message,
  params,
  carries,
});
// A package manager the core may name an install command for.
export const installManagers = {
  homebrew: "Homebrew",
  winget: "WinGet",
  pipx: "pipx",
  apt: "APT",
  dnf: "DNF",
  pacman: "pacman",
};
const InstallManager = phrasesOf("InstallManager", installManagers);
// Back's and Follow's profile, removed since the download read it, which a
// client words after the profile's name (`action_removed` in its catalog).
const removedParam = Schema.optionalKey(
  Yes.annotateKey({ description: "Present when that profile was removed" }),
);
export const actions = {
  pause: a("Pause"),
  resume: a("Resume"),
  resume_add: a("Resume its add"), // on a task its add pauses: the add's own resume
  start_now: a("Start now"),
  back_in_line: a("Back in line"), // `want: go` on a task started now: back to its turn
  try_now: a("Try now"),
  // Try now where its site is closed to the person's account: it goes out as
  // that account again (writes.ts, `accountOk`).
  try_with_account: a("Try now with your account"),
  // Beside it where the person is asked first (`ask_first`): it goes out signed
  // out, and asks again only where the site shows it to no one signed out.
  try_without_account: a("Try without your account"),
  limit_speed: a("Limit speed…", {}, "input"), // a slot for the limit, bytes/s or null
  // On downloads not started yet: a slot for the folder they go to instead.
  change_folder: a("Change folder…", {}, "input"),
  // On an add with downloads not started yet, and on each that waits for its
  // time: a slot for the add's start time, or null for none.
  change_start_time: a("Change start time…", {}, "input"),
  cancel: a("Cancel"),
  retry: a("Retry"), // the `retry` intent: a new attempt epoch, making only what is missing
  check_again: a("Check again"), // gone: a Retry under its own code, since it may not work
  follow_channel: a("Follow channel"), // a channel's item record or its site page: the person keeps up with its newest videos
  unfollow_channel: a("Unfollow channel"), // the same, once followed
  take_out: a("Take out of the Library"), // an item's: hidden, its files kept
  put_back: a("Put back"), // the same, once taken out
  get_missing: a("Get all that is missing"), // a list's, of what it kept
  // A folder's of the person's own; none touches its files.
  sync_folder: a("Sync"),
  stop_sync: a("Stop"),
  forget_not_found: a("Forget files not found"),
  read_again: a("Try again"), // to read the files it couldn't
  remove_folder: a("Take out of the Library; its files stay"),
  make_course: a("Make the folder a course"),
  not_a_course: a("Not a course: show its files one by one"),
  // Texts and answers (writes.ts, "Texts").  Slots: the language, and a yes
  // to the size (`textsOk`).
  make_text: a("Make a transcript", {}, "input"),
  text_from_sound: a("Make it from the sound", {}, "input"),
  say_language: a("Say which language is spoken", {}, "input"),
  translate_text: a("Translate", {}, "input"),
  stop_making_text: a("Stop making the transcript"),
  make_texts_again: a("Try again to make the transcripts that failed"),
  dismiss_unwritten: a("Leave those that failed as they are"),
  // `language`: absent for one whose language isn't known.
  remove_text: a("Remove this transcript: {made}", {
    made: phrasesOf("MadeText", {
      speech: "made from the sound",
      translated: "a translation",
    }).strict,
    language: Schema.optionalKey(OwnText),
  }),
  save_note: a("Save to your notes"),
  open_note: a("Open your notes"),
  play_file: a("Play in Arroxy"),
  take_out_file: a("Take off your files; the file stays"),
  get_model: a("Get this language now", {}, "input"),
  stop_model: a("Stop getting the model"),
  remove_model: a("Remove the model from this computer"),
  check_service: a("Check this AI again"),
  sign_in_service: a("Sign in"),
  stop_signing_in: a("Stop signing in"),
  switch_account: a("Switch account"),
  sign_out_service: a("Sign out"),
  add_account: a("Add another account"),
  remove_service: a("Remove this AI, with its key or sign-in"),
  // The Telegram bot's (writes.ts, `TelegramBotW`) and the web address's.
  new_telegram_code: a("Make a code to press Start with"),
  telegram_try_now: a("Try Telegram now, with this bot used here"),
  disconnect_telegram: a("Disconnect the bot"),
  // How the bot stands and the way on, which a client opens, so it has no call.
  show_telegram: a("See what to do", {}, "none"),
  test_webhook: a("Send a test"),
  remove_webhook: a("Remove the address"),
  stop_answer: a("Stop the answer"),
  ask_again: a("Ask again"),
  new_chat: a("New chat"),
  // An item's: asks first, its call being a dry run, whose report offers the
  // yes: what it listed goes, with or without what is unknown.
  move_to_trash: a("Move to trash"),
  trash_listed: a("Move to trash"),
  trash_unknown_too: a("Move these to the trash too"),
  // The queue's switch, which holds links added later too.
  pause_downloads: a("Pause downloads"),
  resume_downloads: a("Resume downloads"),
  // On the going queue: every pause an add or a download holds, lifted.
  resume_all: a("Resume all"),
  // The queue's Sleep when done, on and off: off is also the countdown's Cancel.
  sleep_when_done: a("Sleep when done"),
  dont_sleep: a("Don't sleep"),
  check_now: a("Check now"),
  // Another copy of what Arroxy made or makes, never one that ends as a
  // duplicate; the paused one adds it paused.  Its call, by where it is:
  // - a done task or an entry: a new download of the same thing, a Retry
  //   with duplicates `again`;
  // - a look-up's add whose Download would skip its link as one Downloads
  //   already makes (`in_downloads`) or end it as one you have: that
  //   Download with `again`, and of a link naming both that takes its list,
  //   the switch to its video before it, so it copies the video alone;
  // - a look-up's task whose question is open while that verdict stands:
  //   its question's answer with duplicates `again` beside the choices it
  //   writes, under the answer's slots but duplicates', which a client
  //   fills as it fills the answer's;
  // - a link's plan whose verdict says an add would repeat it
  //   (`InputPlan.verdict`): that link's add with `again`, its item when it
  //   names both;
  // - a write's report: the write skipped as `in_downloads`, saying to
  //   download again (duplicates `again`).
  // - a result whose file isn't there (not found, or on a drive that isn't
  //   connected): an add of its item's link under its kind and library type,
  //   whatever became of the task that made it.  None on part of an item,
  //   such as a cut, which its link doesn't make.
  // A live stream's look-up, whose Download starts nothing, offers none.
  download_again: a("Download again"),
  download_again_paused: a("Add again without starting"),
  seed_again: a("Seed again"), // a Retry on the done task: its new epoch seeds afresh
  stop_seeding: a("Stop seeding"), // the intent `{stop: seeding}`, stamped on the current epoch
  end_recording: a("End the recording now"), // `{stop: recording}`
  drop_extra: a("Don't make {output}", {
    output: OutputCode.strict.annotateKey({ description: "The extra not to make" }),
  }),
  discard: a("Discard"),
  accept: a("Accept"), // a question's; on an add, its paste's Download, sent with Download's words
  answer: a("Answer", {}, "input"), // a question's, with a slot per prompt
  // The same answer with `want: paused` beside it: its entries' tasks copy the pause.
  answer_paused: a("Add without starting", {}, "input"),
  // A paste's one look-up add of every link it holds.
  look_up: a("Look up"),
  // A look-up of words typed where a link was expected, as a search.
  search: a("Search {search}", {
    search: OwnText.annotateKey({ description: "The search's name" }),
  }),
  // On a look-up add, one `remove` of every task of it still looked up
  // quietly, its started downloads kept.
  clear: a("Clear"),
  // Undo of a paste a new paste or its Clear set aside, until `until`,
  // when the paste goes.  On the paste that replaced it, or on Clear's report.
  restore_paste: a("Undo", {
    until: Instant.annotateKey({ description: "When Undo is no longer offered" }),
  }),
  // A question's answer saved without answering, on a quiet look-up's task:
  // the `savedAnswer` intent holding the answer's choices and pick.
  save_answer: a("Save", {}, "input"),
  // A quiet look-up's link ticked or unticked in its paste (`ticked`).
  tick: a("Tick"),
  untick: a("Untick"),
  // The `list` intent on a which-entries question, deciding nothing.
  list_more: a("List more", {}, "input"), // `{to}`, with a slot holding a page more
  list_all: a("List all"),
  stop_listing: a("Stop listing"),
  list_again: a("List again"), // after a page failed, on to the same place
  take_list: a("Download the list"),
  // better_signed_in's fix for the site: its downloads use the sign-in
  // whenever the site gives signed-in people more.
  always_for_site: a("Always for {site}", siteParam),
  // blocked's fix where the site has a sign-in the download went without:
  // every download there uses it.
  always_sign_in: a("Always use your {site} sign-in", siteParam),
  // better_signed_in's fix for this download: made again, signed in once.
  get_it_signed_in: a("Get it signed in"),
  take_rest: a("Download the rest"),
  walk_again: a("Look through it again"), // Retry on the ended list task
  take_kind: worded(
    a("Download {kind}", {
      kind: Kind.strict.annotateKey({ description: "The kind to download it as" }),
    }),
    {
      kind: {
        as_served: "everything",
        video: "the video",
        audio: "the audio only",
        picture: "the video without sound",
        images: "the images",
        documents: "the documents",
        files: "the file",
        subtitles: "the subtitles only",
        transcript: "a transcript",
      },
    },
  ),
  // filtered_out's fix: unsets the filters it names on the task, and retries.
  unset_filters: a("Download without those filters", {
    filters: Schema.Array(ChoiceKey.strict).annotateKey({ description: "The filters to unset" }),
  }),
  // section_no_part's fix: turns the section off for the task, and retries.
  download_whole: a("Download the whole item"),
  // subtitles_missing's fix: sets the subtitle languages to those offered, and retries.
  take_languages: a("Download the subtitles in {languages}", {
    languages: Schema.Array(SiteText).annotateKey({
      description: "The languages to download, such as en",
    }),
  }),
  // subtitle_tracks_gone's fixes: ask the exact tracks again, or take the
  // tracks' languages and who made them as a rule instead; each retries an
  // ended task.
  pick_tracks_again: a("Pick the subtitles again"),
  use_track_languages: a("Use the subtitles in {languages} instead", {
    languages: Schema.Array(SiteText).annotateKey({
      description: "The languages the picked tracks were in, such as en",
    }),
  }),
  retry_tool: a("Set up {tool} again", {
    tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
  }), // on the queue
  // A folder a person must reach, such as the tools folder an antivirus
  // exclusion takes, or a done download's or a result's main file (the
  // transcript, of a task that only made that), shown selected in its
  // folder: the desktop app shows it in the file manager, and a client that
  // can't shows its path.
  show_folder: a(
    "Show {path}",
    {
      path: SitePathText.annotateKey({
        description: "The folder, or a file shown selected in its folder, on the core's machine",
      }),
    },
    "none",
  ),
  // The file `show_folder` names, or a result's main file, opened in its
  // app, on the computer the core runs on alone (`ownComputerOnly`): the
  // edit's `open`, which refuses with `not_opened` and its reason when the
  // file can't be opened.
  open_file: a("Open it"),
  // The same file, offered wherever `open_file` is, in an app the person picks in
  // a window of the computer's own (the edit's `open` as `ask`).  The desktop
  // app's list of a playlist's entries leaves it out: its rows have no menu.
  open_with: a("Open with…"),
  // Find it, on a result whose media file is missing: the core searches the
  // folders it looks in now (writes.ts, `ResultW`).  Offered beside
  // `pick_result_file`, and its report offers that and `use_this_file`.
  // Also on the failure of an action on such a result, `source_not_found`,
  // beside `download_again`.
  find_it: a("Find it"),
  // A result with no transcript: the edit that asks its site for the captions
  // in the language spoken and keeps their text (writes.ts, `ResultW`).
  get_transcript: a("Get the transcript"),
  // The edit that asks a finished video's site for subtitles alone, in the
  // languages and to the places its `choices` slot says, what the slot leaves
  // out as the download's profile has it.  No picture or sound comes again.
  get_subtitles: a("Get subtitles"),
  // Ends either: a result's own, or on the queue's record all that go on.
  stop_text: a("Stop getting subtitles and transcripts"),
  // On `subtitles_incomplete`: asks once more for those it counts, with the
  // choices they were asked for with.
  text_again: a("Try again"),
  // The edit that writes a kept transcript beside the result's file, in the
  // format its slot takes, text with times as written.
  save_transcript: a("Save the transcript as a file"),
  // Find it with the file the user points at, on the core's computer alone
  // (`ownComputerOnly`): the edit's `locate` with the file in its slot.
  // Offered on a result whose media file is missing, is on a drive that
  // never came back under its old name, or was relocated, so a wrong
  // relocation is undone, and in Find it's report while the file
  // wasn't found.
  pick_result_file: a("Point at the file", {}, "input"),
  // Find it with a file only its name matched (`not_located`'s
  // candidates), which Arroxy never takes on its own; on the core's
  // computer alone, as a pick.
  use_this_file: a("Use {path}", {
    path: SitePathText.annotateKey({ description: "The file, on the core's machine" }),
  }),
  // no_h264's fix: Convert on for H.264 on the task, and the delivered file
  // remade from itself, with nothing downloaded again.
  convert_it: a("Convert it"),
  // one_sound_track's fix for a copy whose file type was Automatic: another
  // copy of the same file, in a type that holds every sound track.
  extract_all_tracks: a("Extract every language as M4A"),
  // A result's actions (outcomes.ts, `Action.outcome`): an add of the
  // result with these choices set, which a dialog over `plan` completes.
  trim: a("Trim"),
  extract_audio: a("Extract audio"),
  convert: a("Convert"),
  loudness: a("Loudness"),
  change_container: a("Change container"),
  embed: a("Embed"),
  sponsorblock: a("SponsorBlock"),
  // A song's words, looked up by its title, artist and length: with Lyrics
  // off too, since the click is the person's yes for that song.
  get_lyrics: a("Get lyrics from lrclib.net"),
  look_again: a("Look for lyrics again"),
  remove_lyrics: a("Remove lyrics"),
  // A proxy app found running on the core's computer, or the proxy that
  // computer is set to use while Arroxy isn't, offered to a download that got
  // no answer: an edit of the route setting for every site, which the core
  // makes only once the silent site answers through it (`ifAnswers`).
  use_proxy: a("Use this proxy", {
    address: OwnText.annotateKey({ description: "The proxy's host and port" }),
    by: proxyBy,
  }),
  // The route as it was before `use_proxy` changed it, once that proxy takes
  // no connection.
  go_back_route: a(
    "{to, select, system {Connect like this computer} direct {Connect directly} proxy {Go back to {earlier}} other {Connect as before}}",
    {
      address: OwnText.annotateKey({ description: "The proxy that isn't answering" }),
      to: phrasesOf("RouteBack", {
        system: "whatever proxy this computer is set to use",
        direct: "no proxy",
        proxy: "the proxy the person had set",
      }).strict,
      earlier: Schema.optionalKey(
        OwnText.annotateKey({ description: "That proxy's host and port" }),
      ),
    },
  ),
  // An allowance hold's fix: the user's own key for the site, which the app
  // opens Settings at and a client with none names the setting for.
  use_own_key: a("Use your own {site} key", siteParam, "none"),
  // A setting a person looks at, such as where each encoder's numbers are
  // kept: the app opens Settings at it, and a client with no Settings names
  // where to read it.
  show_setting: a(
    "Settings",
    {
      setting: SettingKey.strict.annotateKey({ description: "The setting to look at" }),
    },
    "none",
  ),
  // A task failed on a tool: the tool's Set up again and the task's Retry, in one edit.
  set_up_again: a("Set up {tool} again and retry", {
    tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
  }),
  // A tool's own file unset, so Arroxy's listed version runs again:
  // on the core's record, and with the task's Retry on a task that failed on it.
  reset_tool: a("Use Arroxy's own {tool}", {
    tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
  }),
  // A tool's file found where a package manager or the PATH put it, made
  // the user's own: an edit of its setting, whose dry run
  // tells what it costs.  On the core's record, only to the core's own
  // computer, which alone may set it.  It has a version only where the file
  // was the user's own before, since the search runs none it finds.
  use_found_tool: a("Use your {tool} at {path}", {
    tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
    path: PathText.annotateKey({ description: "The file, on the core's computer" }),
    version: Schema.optionalKey(OwnText.annotateKey({ description: "The version it says it is" })),
  }),
  // The command that installs a tool with a package manager on the core's
  // computer, offered only while Arroxy's own build of it can't be set up
  // or run, which a client runs where the user sees it (ARCHITECTURE.md,
  // Subprocesses and files, "The offers of a found tool").  Then
  // `use_found_tool`.
  install_tool: a(
    "Install {tool} with {manager}",
    {
      tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
      manager: InstallManager.strict.annotateKey({ description: "The package manager it uses" }),
      command: OwnText.annotateKey({
        description: "What to run in a terminal on the core's computer",
      }),
    },
    "none",
  ),
  reset_tool_and_retry: a("Use Arroxy's own {tool} and retry", {
    tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
  }),
  // A tool's file found on the core's computer made the user's own and the
  // task's Retry, in one edit, on a task that failed as `no_tool_for_platform`
  // or `tool_refused` (`ownComputerOnly`).
  use_found_tool_and_retry: a("Use your {tool} at {path} and retry", {
    tool: OwnText.annotateKey({ description: "The tool, such as yt-dlp" }),
    path: PathText.annotateKey({ description: "The file, on the core's computer" }),
    version: Schema.optionalKey(OwnText.annotateKey({ description: "The version it says it is" })),
  }),
  use_container: a("Make it as {container}", {
    container: OwnText.annotateKey({ description: "The file format, such as mkv" }),
  }),
  make_extra: a("{output, select, lyrics {Get the lyrics} other {Make {output}}}", {
    output: OutputCode.strict.annotateKey({ description: "The extra to make" }),
  }),
  current_versions: a("Use current versions"),
  // `inheritProfile` on a task that reads a profile of its own: it goes back to the
  // one its list reads, else its site's for a link of an add of several that
  // named none, else its add's.  Over a set that disagree, the same call
  // under a label that names no profile.
  inherit_profile: a("Follow the profile of its list, its site or its add"),
  follow_profile: a("Follow {profile}", {
    profile: ProfileKey.annotateKey({ description: "The profile it goes back to following" }),
    removed: removedParam,
  }),
  start_over: a("Start over"), // discards the downloaded part and restarts in a new epoch
  rework: a("{output, select, lyrics {Get the lyrics again} other {Make {output} again}}", {
    output: OutputCode.strict.annotateKey({ description: "The output to make again" }),
  }), // Embed now, Cut again: from the delivered file
  undo: a("Undo"),
  apply_choices: a("Apply the new choices"),
  // Save as new, Update and Back carry their change list (outcomes.ts,
  // `ChoiceChange`), and a profile names itself by key.
  save_as_profile: a("Save as new profile", {
    // Absent for a download with no profile, whose changes are from your defaults.
    profile: Schema.optionalKey(
      ProfileKey.annotateKey({ description: "The profile this task's choices differ from" }),
    ),
  }),
  // Writes the download's own rows onto your defaults, handing each over
  // where nothing between reads another value.  On a profile,
  // each of its values to your defaults and unset in the profile (`inherit`
  // for a built-in's own), where no library type's defaults read another;
  // `choice` names the one row a per-row action writes, and the action with
  // none carries every row.
  make_default: a("Make this your default", {
    choice: Schema.optionalKey(
      ChoiceKey.strict.annotateKey({
        description: "The one choice a profile's per-row action writes",
      }),
    ),
  }),
  update_profile: a("Update {profile}", {
    profile: ProfileKey.annotateKey({
      description: "The profile to update with this task's choices",
    }),
  }),
  // Unsets the listed choices in the layer this record's edits write.
  back_to_profile: a("Back to {profile}", {
    profile: ProfileKey.annotateKey({ description: "The profile it goes back to" }),
    removed: removedParam,
  }),
  duplicate_profile: a("Duplicate"),
  // Save as new's report: the new profile becomes this device's active one,
  // which only this act does.
  use_for_new_downloads: a("Use for new downloads", {
    profile: ProfileKey.annotateKey({
      description: "The profile new downloads on this device read",
    }),
  }),
  place_profile: a("Move it in the profile list"),
  restore_profile: a("Restore the removed profile"),
  reset_profile: a("Reset to Arroxy's own values"),
  // One place up or down within its group, as the core resolved it: a
  // profile among its group's shown profiles, a group among the groups.
  // Absent at that end.
  move_up: a("Move up"),
  move_down: a("Move down"),
  remove: a("Remove"),
  // A removal's report's, for the results it left because the trash wouldn't
  // take a file of theirs (`goes_for_good`): the same removal of those, with
  // the person's yes (`forGood`).  A client asks the person before it sends it.
  delete_for_good: a("Delete for good"),
  // A user-set setting's own; the unmanaged notice's fix on a setting or the
  // defaults; on a device, while any preference the core restores is set,
  // one edit at its revision that unsets them all.
  unset: a("Unset: back to what Arroxy ships"),
  add_item_again: a("Add it again"),
  // filter_edited's offer: a one-off add of the list under the add's
  // layers and the edited filter, skipping what is had.
  add_list_again: a("Add the list again with the new filter"),
  // nothing_kept's offer on a channel whose tab filter turned its tabs away
  // and leaves its Videos tab out: a one-off add of the channel as
  // add_list_again builds it, with the tab filter on Videos.
  add_channel_videos: a("Add the channel's videos"),
  add_earlier_entries: a("Add the earlier items"),
  turn_off_start_at_login: a("Don't start at login"),
  // The `start_at_login` setting set to true: the yes to its first-start question.
  start_at_login: a("Start at login"),
  // The download folder's first-start question: keep each download in its
  // kind's folder, or the defaults' folder set to the one in its slot.
  keep_sorted_by_kind: a("Keep them sorted by kind"),
  choose_download_folder: a("Put every download in one folder", {}, "input"),
  // The `usage_reports` setting set to true or false: an answer to the
  // unanswered notice, and the way to turn reports off where they are on.
  allow_usage_reports: a("Allow usage reports"),
  keep_usage_reports: a("Keep them on"),
  decline_usage_reports: a("Don't allow"),
  turn_off_usage_reports: a("Turn usage reports off"),
  // The `terms` setting set: the person has read what Arroxy is for.
  understand: a("I understand"),
  dismiss: a("Dismiss"),
  // Switches on the lines for kinds of link and for a link with one thing, and
  // gives the device the profile its notice proposes, where it does.
  turn_on_link_profiles: a("Try it"),
  // A vote for the language a device's record says Arroxy has no words for
  // (`lacking`), as its call sends it; a client asks the person first where
  // it asks before a vote.
  ask_for_language: a("Ask for {language}", {
    language: OwnText.annotateKey({ description: "The language, by its tag, such as pl" }),
  }),
  // The feedback record's send: an edit of the `feedback` ref whose slots
  // take the person's words, their contact, `false` for no diagnostics and
  // screenshots, pre-written with what goes when a slot is left as it is
  // (writes.ts, `FeedbackSend`).
  send_report: a("Send a report to Arroxy's maintainers"),
  // The same send beside the record's `links`, once the person said yes to
  // sending them: with none in its `links` slot, it sends none.
  send_report_with_links: a("Send with the links"),
  // A failed download's way to tell the maintainers, where this core has a
  // feedback address: a client opens its form on the `feedback` record whose
  // ref's `about` is this one, and the person writes and sends it there.
  report_download: a(
    "Report this",
    {
      about: OwnText.annotateKey({
        description:
          'The download\'s id. `get` {"ref": {"_tag": "feedback", "about": <it>}} gives what a report about it carries, and the action that sends one once the person has said what went wrong',
      }),
    },
    "none",
  ),
  // The asks' actions (packages/core/src/asks.ts): the form a client opens,
  // which sends the feedback record's `send_report`.
  send_feedback: a("Send feedback", {}, "none"),
  not_now: a("Not now"),
  // The due tip's: a client opens its page at `tip`, the feature, and sends
  // the call, which ends the tip as Got it does.
  show_tip: a("Show me", { tip: Feature.strict }),
  got_it: a("Got it"),
  // Opens `page`; its call dismisses `star_ask:starred`, which ends star asks
  // for good.
  star_on_github: a("Star on GitHub", {
    page: OwnText.annotateKey({ description: "The repository's page" }),
  }),
  pick_folder: a("Pick a folder", {}, "input"),
  // A new link to the file whose own stopped working or was refused, in the
  // edit's `newLink`.
  new_link: a("New link", {}, "input"),
  sign_in: a("Sign in to {site}", signInParams, "none"),
  sign_in_other_account: a("Sign in to {site} with another account", signInParams, "none"),
  get_access: a("Get access for the signed-in account", signInParams, "none"),
  // account_check's fix: the site's page opened as the signed-in account,
  // where the person confirms it's them.
  confirm_at_site: a("Confirm it's you at {site}", signInParams, "none"),
  // The fix of a failure the site gave a reason for while its sign-in is
  // Off: the mode back to Auto, and a Retry.
  turn_on_sign_in: a("Turn on sign-in to {site} and retry", siteParam),
  // conversion_failed's fix: Convert off on the task, and a Retry, which
  // delivers what was downloaded.
  keep_unconverted: a("Keep it unconverted"),
  // A row of Convert's encoders, on the queue: its trial run again, and
  // Arroxy's numbers back for it.
  test_encoder: a("Test again", encoder),
  restore_encoder: a("Restore Arroxy's numbers", encoder),
  // An update from the app (see docs/adr/0011-every-request-on-the-users-route.md): the core downloads it, then the app
  // installs it from that copy; `restart_to_update` only the app on the
  // core's own computer carries out, its params what it installs.
  update: a("Download the update", {
    version: OwnText.annotateKey({ description: "The newer release, such as 1.4.0" }),
  }),
  // Windows' portable version, which never updates itself (the queue's
  // `portable`): the installed version of the newer release downloads, and
  // `restart_to_install` then installs it, a client asking the person first,
  // since Arroxy is then an installed app; or the release's own portable
  // file goes into the Downloads folder of the core's computer, for the
  // person to open in place of this one.
  switch_to_installed: a("Switch to the installed version", {
    version: OwnText.annotateKey({ description: "The newer release, such as 1.4.0" }),
  }),
  download_new_file: a("Download the new file", {
    version: OwnText.annotateKey({ description: "The newer release, such as 1.4.0" }),
  }),
  cancel_update: a("Stop downloading the update"),
  // Looks at once whether a newer Arroxy is out (QueueW's `lookForUpdate`).
  look_for_update: a("Check for updates"),
  restart_to_update: a("Restart to update", downloadedInstaller, "none"),
  // The same on the portable version, where it is no update of this one.
  restart_to_install: a("Restart to install", downloadedInstaller, "none"),
  // A link's adds, on its plan (plan.ts, InputPlan): each an `add` of that
  // link alone under the plan's pin, and its profile where the plan's draft
  // named one; else the link gets what its line gives as it is added. A link that names an item
  // in a list offers the item and the list, each said outright, so the
  // profile's item-or-list choice doesn't turn one into the other.
  download: a("Download"),
  download_item: a("Download this item"),
  download_list: a("Download the {kind}", listParam),
  download_ask: a("Choose, then download"), // `*: ask`: every question first
  download_paused: a("Add paused"),
  // On a look-up's add whose one link names an item in a list, listed as
  // its list: the item alone, downloaded now or added paused.
  download_item_paused: a("Add this item without starting"),
  // On a look-up's add whose one link doesn't say whether it is an item or
  // a list (plan.ts, `names: unsaid`): its Download taking one item, the
  // list's first if the link turns out to be a list, offered beside the
  // add's own Download, which takes it as whatever it turns out to be.
  download_one: a("Download one item"),
  download_one_paused: a("Add one item without starting"),
  // The same switch to the item with nothing started: its task looks the
  // item up and asks its own choices, which the person sets before
  // pressing Download.
  choose_item: a("Choose before downloading…"),
  // On a look-up's add whose one link names an item in a list, listed as
  // its list: the question of item or list answered as the list, with
  // nothing started and the list's own question still open. The item
  // alone is then no longer offered. Offered once that question is open.
  keep_list: a("Keep the list"),
  // The way back once it is switched to the item: its list again,
  // downloaded now, added paused, or looked up to choose from.
  download_list_paused: a("Add the {kind} without starting", listParam),
  choose_list: a("Open the {kind}", listParam),
  // Reset Arroxy (ResetRecord), offered with no part picked: a client fills its
  // `reset` slot.
  reset_arroxy: a("Reset Arroxy"),
  // The import's question (ImportRecord): its Preview, which only a client
  // opens, ticking what comes over; and Start fresh, which brings nothing.
  preview_import: a("Choose what comes over from old Arroxy"),
  start_fresh: a("Start fresh"),
  // The import's answer that ticks every group and profile old Arroxy's file
  // has when it comes, Explore's sign-ins named beside it where offered.
  bring_over_everything: a("Bring over everything"),
  // Start fresh's answer to the second question, which changes nothing here.
  leave_behind: a("Leave it behind"),
  // The answers to Aurora given back or offered (`aurora_back`, `aurora_offered`).
  use_arroxy_theme: a("Use Arroxy's own theme"),
  use_aurora: a("Use Aurora"),
  // Where old Arroxy read a browser's sign-ins, the import brought that
  // browser over but no site reads it until the user picks which:
  // a client shows where it sets a site's sign-in mode to `browser`.
  choose_sites: a(
    "Choose the sites that read {browser}'s sign-ins",
    {
      browser: browserParam,
    },
    "none",
  ),
  // The `browser` setting set to a browser yt-dlp would find a cookies
  // database for on the core's computer (`ownComputerOnly`): use_browser,
  // one without profiles, such as Safari; use_browser_profile, one of a
  // browser's profiles.  On the setting's record, one for each the core
  // finds, the one set included, so a client can offer them as a pick; and
  // among browser_locked's fixes, one for each Firefox profile.  Its
  // edit carries the setting's revision, so a pick read before the setting
  // changed is skipped.
  use_browser: a("Use {browser}'s sign-ins", { browser: browserParam }),
  use_browser_profile: a("Use {browser}'s sign-ins from {label}", {
    browser: browserParam,
    profile: OwnText.annotateKey({
      description: "The profile, as the setting takes it: a folder name or a folder",
    }),
    label: OwnText.annotateKey({
      description:
        "The profile as the browser names it, else its folder's name; with the folder added where two of the browser's profiles share a name",
    }),
  }),
  // A way in beside every sign-in prompt, a sign-in's record and a hold
  // or failure a sign-in lifts: a cookies.txt file for the site.  pick_cookies_file, while no
  // file is set or the site reads the one set: one edit that sets the
  // `cookies_file` setting to the file the client picks into its slot (the
  // setting's absent value, so one sent without a file never unsets or
  // reverts it) and the site's sign-in mode to `file`, which a file
  // Settings refuses (`no_file_at`) leaves as it was; use_cookies_file,
  // while a file is set that the site doesn't read: the mode alone.
  pick_cookies_file: a("Use a cookies.txt file", {}, "input"),
  use_cookies_file: a("Use your cookies.txt file"),
  // Beside it, the site's sign-in in the window, where the person picks
  // its source and signs in: the app opens Sites at the site, and a client
  // with no Sites names where it is.
  sign_in_in_window: a("Sign in to {site} in Arroxy's window, under Sites", siteParam, "none"),
  // The running version's release notes, which a client shows from the
  // `notes` record: on the `updated` notice, and on the queue record, the
  // way back once it's dismissed.
  release_notes: a(
    "See what's new in {version}",
    {
      version: OwnText.annotateKey({ description: "The version, such as 1.2.0" }),
      page: OwnText.annotateKey({ description: "The release notes' page" }),
    },
    "none",
  ),
};

// The places that can offer each action: a record type, whose records
// offer it as their own action or on a notice, failure, hold or question
// of theirs, or a record type's notices where they are a place of their
// own (`noticePlaces`).  `undo` is only ever a write report's.  The front's
// strict encoding refuses a record carrying a code whose list lacks its
// place (`strayActions`), counting a task's state shown on an entry as the
// task's.  The schema serves each action's record types as `on`, and those
// that offer it only on their notices as `onNotice`, which a client lists
// apart from the record's own actions, as offered by a notice it has.
type OnType =
  | "task"
  | "add"
  | "queue"
  | "queue_notice"
  | "entry"
  | "listed"
  | "item"
  | "site_page"
  | "result"
  | "profile"
  | "profile_group"
  | "defaults"
  | "setting"
  | "signin"
  | "site"
  | "device"
  | "own_folder"
  | "text_model"
  | "ai_service"
  | "ai_chat"
  | "ai_answer"
  | "import"
  | "rollback"
  | "reset_arroxy"
  | "telegram_bot"
  | "webhook"
  | "feedback"
  | "link" // a link's plan (InputPlan), which no record carries, so nothing checks it
  | "paste"; // the plan of a paste's links (PlanAnswer), which no record carries either
// The record types whose notices are a place of their own, each with its
// place's name in `actionOn`.  The queue's: the core's own notices offer
// what no queue command does, such as Dismiss or Star on GitHub.
export const noticePlaces = { queue: "queue_notice" } as const;

export const actionOn = {
  pause: ["task", "add"],
  resume: ["task", "add"],
  resume_add: ["task"],
  start_now: ["task"],
  back_in_line: ["task"],
  try_now: ["task"],
  try_with_account: ["task"],
  try_without_account: ["task"],
  limit_speed: ["task"],
  change_folder: ["task"],
  change_start_time: ["add", "task"],
  cancel: ["task"],
  retry: ["task", "queue"],
  check_again: ["task"],
  follow_channel: ["item", "site_page"],
  unfollow_channel: ["item", "site_page"],
  take_out: ["item"],
  put_back: ["item"],
  get_missing: ["item"],
  move_to_trash: ["item"],
  sync_folder: ["own_folder"],
  stop_sync: ["own_folder"],
  forget_not_found: ["own_folder"],
  read_again: ["own_folder"],
  remove_folder: ["own_folder"],
  make_course: ["item", "own_folder"],
  not_a_course: ["item"],
  make_text: ["task", "result", "item"], // of a set of downloads or things too
  text_from_sound: ["result", "item"],
  say_language: ["result", "item"], // of a set of things too
  translate_text: ["task", "result", "item"],
  stop_making_text: ["queue", "task", "result", "item"], // of a set of downloads, or what a list holds, too
  make_texts_again: ["queue", "item"], // of what a list holds
  dismiss_unwritten: ["queue", "item"], // the same
  remove_text: ["result", "item"],
  save_note: ["result", "item"],
  open_note: ["item"],
  play_file: ["result", "item"],
  take_out_file: ["item"],
  get_model: ["text_model"],
  stop_model: ["text_model"],
  remove_model: ["text_model"],
  check_service: ["ai_service"],
  sign_in_service: ["ai_service"],
  stop_signing_in: ["ai_service"],
  switch_account: ["ai_service"],
  sign_out_service: ["ai_service"],
  add_account: ["ai_service"],
  remove_service: ["ai_service"],
  new_telegram_code: ["telegram_bot"],
  telegram_try_now: ["telegram_bot"],
  disconnect_telegram: ["telegram_bot"],
  show_telegram: ["queue_notice"],
  test_webhook: ["webhook"],
  remove_webhook: ["webhook"],
  stop_answer: ["ai_answer"],
  ask_again: ["ai_answer"],
  new_chat: ["ai_chat"],
  trash_listed: [], // a dry run's report's alone, as `undo` is a write's
  trash_unknown_too: [],
  pause_downloads: ["queue", "task"],
  resume_downloads: ["queue", "task"],
  resume_all: ["queue"],
  sleep_when_done: ["queue"],
  dont_sleep: ["queue"],
  check_now: ["task", "add"],
  download_again: ["task", "entry", "add", "link", "result"],
  download_again_paused: ["task", "add", "link"],
  seed_again: ["task"],
  stop_seeding: ["task"],
  end_recording: ["task"],
  drop_extra: ["task"],
  discard: ["task"],
  accept: ["task", "add"],
  answer: ["task"],
  answer_paused: ["task", "add"],
  look_up: ["paste"],
  search: ["link"],
  clear: ["add"],
  restore_paste: ["add"],
  save_answer: ["task"],
  tick: ["task"],
  untick: ["task"],
  list_more: ["task"],
  list_all: ["task"],
  stop_listing: ["task"],
  list_again: ["task"],
  take_list: ["task"],
  always_for_site: ["task"],
  always_sign_in: ["task"],
  get_it_signed_in: ["task"],
  take_rest: ["task"],
  walk_again: ["task"],
  take_kind: ["task"],
  unset_filters: ["task"],
  download_whole: ["task"],
  take_languages: ["task"],
  pick_tracks_again: ["task"],
  use_track_languages: ["task"],
  retry_tool: ["queue_notice"],
  set_up_again: ["task"],
  reset_tool: ["queue_notice", "task"], // a task's on a hold on the tool's folder
  reset_tool_and_retry: ["task"],
  use_found_tool: ["queue"],
  use_found_tool_and_retry: ["task"],
  install_tool: ["queue_notice"],
  show_folder: ["task", "queue", "queue_notice", "result", "listed", "item"],
  open_file: ["task", "result", "listed", "item"],
  open_with: ["task", "result", "listed", "item"],
  find_it: ["result", "task"],
  get_transcript: ["result"],
  get_subtitles: ["result", "task"], // of a set of downloads
  stop_text: ["queue", "result"],
  text_again: ["queue_notice"],
  save_transcript: ["result"],
  pick_result_file: ["result"],
  use_this_file: ["result"],
  use_proxy: ["task", "queue_notice"],
  go_back_route: ["task"],
  show_setting: ["task", "queue_notice"],
  use_own_key: ["task"],
  convert_it: ["task"],
  extract_all_tracks: ["task"],
  trim: ["result"],
  extract_audio: ["result"],
  convert: ["result"],
  loudness: ["result"],
  change_container: ["result"],
  embed: ["result"],
  sponsorblock: ["result"],
  get_lyrics: ["result"],
  look_again: ["result"],
  remove_lyrics: ["result"],
  use_container: ["task"],
  make_extra: ["task"],
  current_versions: ["task", "add"],
  inherit_profile: ["task"],
  follow_profile: ["task"],
  start_over: ["task"],
  rework: ["task"],
  undo: [],
  apply_choices: ["task", "add"],
  save_as_profile: ["task", "add"],
  update_profile: ["task", "add"],
  make_default: ["task", "add", "profile"],
  back_to_profile: ["task", "add"],
  duplicate_profile: ["profile"],
  use_for_new_downloads: [], // a write report's only
  place_profile: ["profile"],
  restore_profile: ["profile", "device"],
  reset_profile: ["profile"],
  move_up: ["profile", "profile_group"],
  move_down: ["profile", "profile_group"],
  remove: ["task", "add", "profile", "profile_group", "result", "signin"],
  delete_for_good: [], // a write report's only
  unset: ["setting", "defaults", "device"],
  add_item_again: ["entry"],
  add_list_again: ["task"],
  add_channel_videos: ["task"],
  add_earlier_entries: ["task", "add"],
  turn_off_start_at_login: ["rollback", "queue_notice"],
  start_at_login: ["queue_notice"],
  keep_sorted_by_kind: ["queue_notice"],
  choose_download_folder: ["queue_notice"],
  allow_usage_reports: ["queue_notice"],
  keep_usage_reports: ["queue_notice"],
  decline_usage_reports: ["queue_notice"],
  turn_off_usage_reports: ["queue_notice"],
  understand: ["task", "queue_notice"],
  dismiss: ["signin", "device", "queue_notice"],
  ask_for_language: ["device"],
  turn_on_link_profiles: ["device"],
  send_report: ["feedback"],
  send_report_with_links: ["feedback"],
  report_download: ["task"],
  send_feedback: ["queue_notice"],
  not_now: ["queue_notice"],
  show_tip: ["queue_notice"],
  got_it: ["queue_notice"],
  star_on_github: ["queue_notice"],
  pick_folder: ["task"],
  new_link: ["task"],
  sign_in: ["task", "signin"],
  sign_in_other_account: ["task", "signin"],
  get_access: ["task", "signin"],
  confirm_at_site: ["task"],
  turn_on_sign_in: ["task"],
  keep_unconverted: ["task"],
  test_encoder: ["queue"],
  restore_encoder: ["queue"],
  update: ["queue", "queue_notice"],
  switch_to_installed: ["queue", "queue_notice"],
  download_new_file: ["queue", "queue_notice"],
  cancel_update: ["queue", "queue_notice"],
  look_for_update: ["queue"],
  restart_to_update: ["queue", "queue_notice"],
  restart_to_install: ["queue", "queue_notice"],
  download: ["link"],
  download_item: ["link", "add"],
  download_item_paused: ["add"],
  download_one: ["add"],
  download_one_paused: ["add"],
  choose_item: ["add"],
  keep_list: ["add"],
  download_list: ["link", "add"],
  download_list_paused: ["add"],
  choose_list: ["add"],
  download_ask: ["link"],
  download_paused: ["link"],
  release_notes: ["queue", "queue_notice"],
  reset_arroxy: ["reset_arroxy"],
  preview_import: ["queue_notice"],
  start_fresh: ["queue_notice", "import"],
  bring_over_everything: ["queue_notice", "import"],
  leave_behind: ["queue_notice", "import"],
  choose_sites: ["queue_notice"],
  use_arroxy_theme: ["queue_notice"],
  use_aurora: ["queue_notice"],
  use_browser: ["setting", "signin"],
  use_browser_profile: ["setting", "signin"],
  pick_cookies_file: ["task", "signin"],
  use_cookies_file: ["task", "signin"],
  sign_in_in_window: ["task", "signin"],
} as const satisfies { readonly [K in keyof typeof actions]: ReadonlyArray<OnType> };

// What `recognize` says of an input no downloader takes (plan.ts, InputPlan).
export const ignored = {
  not_media: c("site", "Not a page Arroxy downloads from"),
  // Text that is no link and no address, so it can be words to search for.
  not_a_link: c("site", "Not a link"),
  not_searchable: c("site", "Arroxy can't search {search}", { search: OwnText }),
  unsupported_scheme: c("site", "Arroxy doesn't open {scheme} links", { scheme: OwnText }),
  // A music service whose songs no downloader can have, so nothing is asked of it.
  copy_protected: c("site", "Arroxy can't download from {service}", { service: OwnText }),
  local_unreachable: c("folder", "The core can't reach this file", { path: PathText }),
  // A site Arroxy's manifest refuses; no reason given.
  site_refused: c("site", "Arroxy doesn't download from {site}", site),
  // A link of a site Arroxy knows that no downloader takes, which an add
  // skips rather than making a task that can only fail.
  not_taken: c("site", "No downloader Arroxy has takes this link"),
  // A list, given as the new link of a download of one file.
  names_list: c("choice", "That link leads to a list. Paste the link of one file or video."),
  // An action on a result whose choices change nothing of it.
  nothing_to_change: c(
    "choice",
    "These choices leave the file as it is; pick other choices to change it",
  ),
};

/**
 * The actions only a session of the core's own computer is offered: those
 * that set a tool's file, which that computer alone may, those that
 * point Arroxy at that computer's browser, a cookies file or a result's
 * file on it, Open, Restart to update or to install, which only the app there
 * carries out (see docs/adr/0011-every-request-on-the-users-route.md), and what
 * connects or disconnects the Telegram bot and the webhook.  The core leaves
 * each of them out of everything it sends any other device, wherever it
 * stands.
 */
export const ownComputerOnly: ReadonlySet<keyof typeof actions> = new Set([
  "use_found_tool",
  "use_found_tool_and_retry",
  "install_tool",
  "restart_to_update",
  "restart_to_install",
  "use_browser",
  "use_browser_profile",
  "pick_cookies_file",
  "use_cookies_file",
  "open_file",
  "open_with",
  "pick_result_file",
  "use_this_file",
  "new_telegram_code",
  "telegram_try_now",
  "disconnect_telegram",
  "test_webhook",
  "remove_webhook",
]);

const IgnoredReason = reasonOf("IgnoredReason", [ignored]);

// A skip that refuses a write of an add or of tasks it left otherwise
// unchanged: it asked for what this core can't do, not for what already
// holds (core tasks.ts, `withSkippedParts`).  A code left unwrapped leaves
// such a write unchanged, so a new code decides by wrapping it or not.  Not
// served: a client reads the outcome.
const refusing = <E extends Entry>(entry: E) => ({ ...entry, refuses: true as const });

// Why one ref of a write wasn't changed (calls.ts, RefReport and AddReport).
export const skips = {
  // `nearest` lists the keys closest to it; `key`, when a field of the
  // patch named it by a key the user typed, such as a profile's place.
  not_found: refusing(e("No such record", { key: Schema.optionalKey(OwnText) })),
  // A feedback send that didn't reach the maintainers, whatever the
  // cause: no connection, a route that is down, the address refusing or
  // limiting it.  Each leads the person to do the same, wait and send
  // again with their text kept.  Nothing was stored.  `minutes`: how long
  // the address asked to wait before another send, rounded up; 0 for none.
  feedback_not_sent: e("The feedback wasn't sent; try again, after the minutes given if any", {
    minutes: Schema.Int,
  }),
  // A vote for a language Arroxy has words for, by the rule that picks the
  // language shown: `language`, the one it has, by its tag.
  language_shipped: e("Arroxy has {language} words already", { language: OwnText }),
  // The import's question has its answer: it is asked once.
  import_answered: e("Old Arroxy's question already has its answer"),
  // An answer that couldn't bring the settings over then: nothing changed,
  // and the question stays open.
  import_failed: e(
    "Nothing came over from old Arroxy: {why}. Try again, or choose what else comes over",
    {
      why: ImportFailed.strict,
    },
  ),
  // A trash of a thing from a folder of the person's own, or of a course made of one.
  persons_files: e("Files in your own folder, which Arroxy never moves to the trash"),
  owned: e("Owned by {owner}", { owner: OwnText }), // `adopt` takes it
  user_made: e("Made by the user"), // `adopt` takes it
  generated_key: e("A managedBy batch creates only under a key it names"),
  key_taken: e("The key {key} is taken", { key: OwnText }),
  exists: e("A record with this key exists"), // `new` on a key already taken
  // A removed profile can't be made active or placed beside until restored.
  profile_removed: e("The profile {key} is removed", {
    key: ProfileKey.annotateKey({ description: "The removed profile" }),
  }), // action restore_profile
  // The one profile still shown can't be removed: a device always has one.
  last_profile: e("It is the last profile shown, and a device always has one"),
  // Another group shows the name asked, case and the spaces around it
  // aside, a starting group the user hasn't renamed by its English name:
  // `name`, as that group shows it.
  group_name_taken: e("Another group is named {name}", { name: OwnText }),
  // A starting group always exists; only a user's own group is removed.
  starting_group_kept: e("Arroxy's own groups stay; only groups you made can be removed"),
  path_too_long: refusing(e("The names can't fit in the folder", { path: PathText })),
  not_built: refusing(e("Not built in this core yet")),
  already_subscribed: e("Already subscribed as {key}", { key: OwnText }),
  one_input: e("A repeating schedule takes one input"),
  not_a_list: e("A subscription's input must name a list"),
  // Its message is its reason's, such as "Arroxy doesn't download from {site}".
  ignored_input: e("Not a link Arroxy downloads", { reason: IgnoredReason }),
  // An add's input leading to the same download as an earlier input of the
  // same add: the skip's `copy` is the task that makes the download, and
  // `params.of` that task's input's index in the add's inputs.
  repeat: e("The same download as an earlier link", { of: Schema.optionalKey(Schema.Int) }),
  // An add's link, a look-up its Download covers, or a write that would
  // have a task start making it, whose item a task in Downloads already
  // makes (`InputPlan.verdict`'s `in_downloads`): left out, or not written,
  // unless the call says `again` (for a write, duplicates set to download
  // again); the skip's `copy` is that task.
  in_downloads: refusing(e("Already in Downloads")),
  // A value equal to the stored one is unchanged, never refused: writing
  // back what was read draws neither of these.
  start_fixed: e("A subscription's start never moves"),
  inputs_fixed: refusing(e("An add's inputs never change")),
  // A change to a remake's choices outside packaging (a cut, audio only, a
  // conversion, the folder, quality…): the sort of a remake was fixed when it
  // was added, so it stays a remake and another action makes the other.
  outcome_fixed: refusing(e("What a remake does to the file was fixed when it was added")),
  // An add of a remake of a result, or a Retry of an ended one, while another
  // remake of it hasn't ended: the second would work on the file the first
  // replaces.
  remake_underway: e("Another remake of this file hasn't ended yet"),
  ended: e("Already ended"),
  not_ended: e("Hasn't ended"), // `retry` on a task still running or waiting
  // An answer to a question whose prompts aren't known yet: its probe runs.
  question_pending: e("The question is still being looked up"),
  // The `list` intent on a task with no which-entries question open, or
  // an add's Download with no task left to answer.
  no_question: refusing(e("No question is open")),
  // An add's Download of a live stream, which only a watch look-up plays:
  // recording one comes in a later release, so nothing starts.
  live_download_later: refusing(e("Downloading a live stream comes in a later version of Arroxy")),
  // `play` of a task the session asked to play a moment ago.
  play_too_soon: e("Asked to play this video a moment ago; try again in a moment"),
  // `play` of a task that is no watch look-up this session holds.
  play_not_watched: e("Arroxy plays only a video you opened in Explore; open it there to watch it"),
  // A Download took the look-up, or it ended.
  play_covered: e(
    "This video went to Downloads or was closed, so it can't be played here; open it again to watch it",
  ),
  // The look-up failed.
  play_lookup_failed: e("Looking this video up failed, so it can't be played"),
  // The look-up's offer is a list's, not one video's.
  play_not_a_video: e("This is a list, not one video, so it can't be played"),
  // The offer has no format the downloader plays here.
  play_no_format: e("Arroxy has no format of this video that it can play here"),
  // The look-up has no offer yet, or its playback's step ended as it opened.
  play_not_ready: e("The video isn't ready to play yet"),
  undo_expired: e("Too late to undo: the paste set aside is gone"),
  // A list's answer naming what it can't: the walk's listing, the list's
  // positions and what the answer keeps decide.
  pick_refused: e("The answer can't name those entries: {why}", {
    why: phrasesOf("PickRefused", {
      past_listing: "a range reaches past what is listed; list more first",
      range_reversed: "a range counts backwards, such as 3-1; write it as 1-3",
      positions_change: "this list's positions change at each listing; name entries by id",
      again_not_kept: "Download again names an entry the answer doesn't keep",
      again_list: "Download again names a list; name its entries",
    }).strict,
  }),
  // A list's answer naming one entry both to leave out of the preselection
  // and to also keep (`Pick`).
  pick_both: e("The answer names an entry both to leave out and to also keep: name it once"),
  // A list's answer, Download the rest or an add's Download whose size
  // asks a yes (`Size`) and whose `sizeOk` slot holds none that covers it
  // (`SizeOk`), such as a yes to a size the list has since grown past: the
  // size it would keep now, its `count` absent when nothing bounds it, and
  // `paused`, whether what it adds waits paused (`Size`).
  size_unconfirmed: e("It adds many downloads, or an unknown number: confirm it first", {
    count: Schema.optionalKey(Tallied),
    known: Schema.Boolean,
    paused: Schema.Boolean,
  }),
  // Reset Arroxy with a part the person's yes doesn't cover, one with
  // something new since included: every part it names, as it is now.
  reset_unconfirmed: e("It would reset more than was agreed to: ask the person first", {
    parts: Schema.Array(Schema.Struct({ part: ResetPart.strict, count: Tallied })),
  }),
  // A part of Reset Arroxy that stayed as it was, or stopped before its end.
  reset_part_failed: worded(
    e("Couldn't reset all of this: {part}. Try it again", { part: ResetPart.strict }),
    { part: resetPartNames },
  ),
  // Another Reset Arroxy is under way.
  reset_running: e("Arroxy is being reset already"),
  // A report's send whose `links` the person's yes doesn't cover
  // (writes.ts, `FeedbackSend`): each with its title and its link as it
  // would go, for a client to put to the person.
  links_unconfirmed: e(
    "It would send {count, plural, one {the link of # download} other {the links of # downloads}}: ask the person first",
    {
      count: Tallied,
      links: Schema.Array(Schema.Struct({ task: OwnText, title: SiteText, link: SiteText })),
    },
  ),
  // The setting `route` changed by an AI agent over MCP without the person's
  // yes (writes.ts, `routeOk`): what it would be where it says so, for a client
  // to put to the person, and the `arroxy` command that sets it, for the
  // person to run where nothing can ask them.  Neither holds an account in a
  // proxy's address: the command leaves its place for the person to fill in.
  route_unconfirmed: e(
    "It would change how Arroxy connects to every site, which only the person may choose: they can run {command}",
    { to: Schema.optionalKey(Route.strict), command: OwnText },
  ),
  // The setting `usage_reports` allowed or unset by an AI agent over MCP
  // without the person's yes (writes.ts, `reportsOk`): whether reports go out
  // now (`on`) and would once it is made (`after`), and the `arroxy` command
  // that makes it, for the person to run where nothing can ask them.
  reports_unconfirmed: e(
    "It may let usage reports go out, which only the person may allow: they can run {command}",
    { on: Schema.Boolean, after: Schema.Boolean, command: OwnText },
  ),
  // The setting `terms` written by an AI agent over MCP without the person's
  // yes (writes.ts, `termsOk`), which nobody can give for them: the `arroxy`
  // command that shows them the text and takes it.
  terms_unconfirmed: e(
    "Only the person can say that they have read what Arroxy is for: they can open Arroxy or run {command}",
    { command: OwnText },
  ),
  // A limit raised, or taken back where a person's was stricter, by an AI agent
  // over MCP without the person's yes (writes.ts, `limitsOk`): at which site,
  // none for all others.
  limits_unconfirmed: e(
    "It would ask {site, select, none {other sites} other {{site}}} for more than now, which {account, select, true {may get the account locked} other {may have it refuse sooner}}: only the person may choose that, and they can run {command}",
    { site: OwnText, account: Schema.Boolean, command: OwnText },
  ),
  // Try now on a download its site holds back from the person's account,
  // without their yes to that account's risk, or on one that asks them first
  // (`elsewhere`, for the reason `because` gives), without their yes to it
  // going out as that very account (writes.ts, `accountOk` and `accounts`),
  // with what the hold says of it.  Of a set, the command tries all that wait
  // so at the site.
  account_unconfirmed: e(
    "{elsewhere, select, true {Arroxy asks the person before this download uses their {site} account: only they may choose that, and they can run {command}} other {{site} is turning downloads away for now, and asking it sooner with your account may get the account locked: only the person may choose that, and they can run {command}}}",
    {
      site: OwnText,
      command: OwnText,
      elsewhere: Schema.optionalKey(Schema.Boolean),
      because: Schema.optionalKey(AskedBecause.strict),
      source: Schema.optionalKey(SignInFrom.strict),
      account: Schema.optionalKey(OwnText),
    },
  ),
  // An edit or an answer setting a value the item can't take: a part that
  // runs past the item's end (its length in ms), once the offer says it, or
  // sound tracks naming no language for a kind with sound.
  part_past_end: e("The part runs past the end", { duration: Duration }),
  // A part of an item whose formats, for a part it takes, are all ones with
  // no index of their pieces: a part is never fetched from the whole, so
  // none can be made.
  no_part_format: e("Nothing here can be fetched in part: {reason}", noPart),
  no_sound_track: e("A download with sound takes at least one sound track"),
  // Changed since the call's revision or its set's reach was read: skipped,
  // never applied over a change the caller didn't see.  An `atomic` call is
  // refused whole instead.
  changed_since: e("Changed since you last saw it; look again"),
  // A folder the person adds to the Library: `path`, the one there already.
  folder_listed: e("{path} is in the Library already", { path: SitePathText }),
  folder_inside: e("It is in {path}, which is in the Library already", { path: SitePathText }),
  folder_holds: e("It holds {path}, which is in the Library already: take that out first", {
    path: SitePathText,
  }),
  folder_unreadable: e("Arroxy can't read the folder {path}", { path: SitePathText }),
  folder_absent: e("There is no folder {path}", { path: SitePathText }),
  folder_of_arroxys: e("{path} is one of Arroxy's own folders", { path: SitePathText }),
  // An item's removal without what its question listed, or after that
  // question went, as when Arroxy started again: a dry run asks it again.
  asks_first: e("Moving this to the trash asks first: send a dry run, then what it listed"),
  // A result's file that removing it couldn't take away: on a volume
  // that isn't mounted, so nothing was touched, or that went away while it
  // ran, or one the trash refused, the others already in the trash; or one
  // changed since Arroxy made it that would go for good, which it never does.
  not_trashed: e("{path} couldn't go to the trash: {why}", {
    path: SitePathText,
    why: phrasesOf("NotTrashed", {
      offline: "on a volume that isn't mounted",
      refused: "the trash refused it",
      changed: "changed since Arroxy made it",
    }).strict,
  }),
  // A result's file that the trash wouldn't take, so removing the
  // result would delete it for good: it stays until a person says yes, which
  // the report's `delete_for_good` sends, and so do the result's other files,
  // but for those already in the trash when a drive's was turned off midway.
  goes_for_good: e("{path} would be deleted for good: {why}", {
    path: SitePathText,
    why: phrasesOf("NoTrash", {
      no_trash: "the trash takes no files from its folder",
      trash_off: "its drive's trash is turned off",
      too_large: "it is too large for its drive's trash",
      long_path: "its path is too long for the trash",
      odd_name: "a name in its path ends in a dot or a space, which the trash can't take",
    }).strict,
  }), // action delete_for_good
  // One a person agreed to delete for good that is still there, such as a
  // file another app holds open.
  not_deleted: e("{path} couldn't be deleted", { path: SitePathText }),
  // In a set's reach, unchanged itself, but what its add or the queue wants
  // changed, so the verb no longer applies to it; or a list a set's Remove
  // leaves, since a download of it is still to come.
  no_longer_applies: e("No longer applies"),
  expired: e("Read again: this start of Arroxy no longer holds that set"),
  started: e("Its step has started"),
  rework_refused: e("Can't remake it from the delivered file: {why}", {
    why: ReworkRefused.strict,
  }), // action download_again
  not_settable: e("Not settable here"),
  // A sign-in's mode or start, or cookies pushed to it, for a site whose sign-in
  // takes a token (`failures`): none can be set up.
  token_sign_in_not_supported_yet: e(tokenSignIn.message, tokenSignIn.params),
  // What only the computer the core runs on may set, never a paired
  // device: a tool's own file, which runs with the user's rights,
  // and the Browser source, the `browser` setting or a site's sign-in
  // mode set to it.  An AI agent over MCP never sets the Browser source either,
  // nor a cookies file by a server's address: the person does.
  // `command`: the `arroxy` command that sets it there, quoted for that
  // computer's terminal.
  // Go easy on sites, which slowed every site by a factor.
  gentle_gone: e(
    "The setting Go easy on sites is gone: each site has its own limits now. See one site's limits with a command such as arroxy limits show youtube, and set the limits of all other sites with arroxy setting set other_sites",
  ),
  this_device_only: e("Set only on the computer Arroxy runs on: there, run {command}", {
    command: OwnText,
  }),
  // A tool's own file set by an AI agent over MCP without the person's yes, or
  // one the core doesn't offer: it runs with the person's rights, so only they may.  `first`: `reset` while the person's
  // own file is set, `again` where setting up Arroxy's own has failed, and
  // `none` where neither would help, as for a tool Arroxy has no build of for
  // this computer.  `offered`: the core offers the
  // file at `path` (`use_found_tool`), so the window has a button for it.
  // `onYes`: that file is set once the person says yes to it (writes.ts,
  // `foundOk`), for a client that can ask them.
  // `command`: the `arroxy` command that sets it, for the person.
  person_sets_tool: e(
    "{first, select, reset {If the person's own {tool} is what fails, first try “Use Arroxy's own {tool}”. } again {First try “Set up {tool} again”. } none {} other {}}Only the person can choose their own {tool}: ask them to open Settings, Updates and tools in Arroxy, on the computer it runs on, and press {offered, select, true {“Use your {tool} at {path}”} other {“Use a file of your own…”}}, or to run {command}",
    {
      tool: OwnText,
      path: PathText,
      offered: Schema.Boolean,
      onYes: Schema.optionalKey(Schema.Boolean),
      first: ToolFirst.strict,
      command: OwnText,
    },
  ),
  // Find it on a result's file that it didn't relocate: `not_found`, no
  // file in the folders Arroxy looks in matched it, and `candidates` are
  // those only its name matched, which Arroxy never relocates on its own;
  // `offline`, the volume the file or the picked file is on isn't
  // mounted or stopped answering as it was read again; `folder_offline`, a look-in folder's volume didn't answer,
  // so the file may be there, or, as it was read again just before it was
  // taken, one that stopped answering; for the picked `file`, `unreadable` it
  // couldn't be read or changed as it was read,
  // `missing` nothing is there or a folder is, and `taken` another result
  // records it, so removing one would take the other's file, or it holds
  // another file of this result, which is in its place.  `path`: the
  // file, as Arroxy recorded it.  Moving a result's files to the trash says
  // `folder_gone` for one whose folder isn't there either, on a drive that is,
  // and `not_found` where it can't tell: the file may be where Arroxy can't look.
  not_located: e("{path} wasn't found: {why}", {
    path: SitePathText,
    why: phrasesOf("NotLocated", {
      not_found: "none of the folders Arroxy looks in holds it",
      folder_gone:
        "its folder isn't there. If you deleted it, remove the download from the list instead",
      offline: "its drive isn't connected",
      folder_offline: "a folder Arroxy looks in didn't answer",
      unreadable: "the picked file couldn't be read",
      missing: "no file is at the picked path",
      taken: "the picked file is another download's, or another part of this one",
    }).strict,
    file: Schema.optionalKey(SitePathText.annotateKey({ description: "The file the user picked" })),
    candidates: Schema.optionalKey(
      Schema.Array(SiteText).annotateKey({
        description: "Files with its name, which may be it; none was relocated",
      }),
    ),
  }),
  // The queue's `whenDone` set where nothing could act on it.
  sleep_unavailable: e("Can't sleep when done: {why}", { why: SleepUnavailable.strict }),
  // The app's `sleep`, not taken (QueueW's `sleep`).
  not_sleeping: e("Not put to sleep: {why}", { why: NotSleeping.strict }),
  // The queue's `sleep` or `playing` from anything but the app on the
  // core's own computer.
  app_only: e("Only the Arroxy app on the computer Arroxy runs on can send this"),
  // The edit's `open` on a task or a result whose file wasn't opened in its
  // app, and why: `not_here` a client that isn't on the computer the core runs on,
  // `not_done` no finished download, `no_file` its file isn't where Arroxy
  // put it, `offline` its drive isn't connected, `refused` a path the computer doesn't look up, `shown` a kind
  // that isn't only shown or played, so it was revealed in its folder instead,
  // `no_app` no app on the computer takes its kind, so it was revealed instead,
  // `no_display` the computer has no display to open it on, as a server hasn't,
  // `no_chooser` no window came that asks which app opens it, as on a small
  // Linux desktop, `not_shown` a kind of document Arroxy can't show itself, `failed`
  // the computer's opener couldn't be started.
  not_opened: e("Not opened: {why}", {
    why: phrasesOf("NotOpened", {
      not_here: "only a client on the computer Arroxy runs on can open a file",
      not_done: "the download isn't finished",
      no_file: "its file isn't there",
      offline: "its drive isn't connected",
      refused: "this computer won't open that path",
      shown: "it was shown in its folder instead",
      no_app: "no app on this computer opens this kind of file, so its folder was shown",
      no_display: "the computer Arroxy runs on has no screen to open it on",
      no_chooser: "this computer couldn't show a window to choose an app in",
      not_shown: "Arroxy can't show this kind of file",
      failed: "the computer's opener couldn't be started",
    }).strict,
  }),
  // A result's transcript that couldn't be saved as a file beside its own.
  not_saved: e("Not saved: {why}", {
    why: phrasesOf("NotSaved", {
      no_transcript: "this download has no such transcript",
      offline: "its drive isn't connected",
      path_too_long: "its name would be too long for that folder",
      failed: "its folder couldn't be written to",
    }).strict,
  }),
  // Texts and answers (writes.ts, "Texts").  `size`: what the write would do,
  // which the person's yes repeats in its `textsOk` slot.
  texts_unconfirmed: e("It makes many texts, or may cost money: confirm it first", {
    size: TextsSize.strict,
  }),
  language_unset: e("Say into which language: you haven't picked one yet"),
  not_a_language: e("{given} isn't a language's code: give one such as de, pt-BR or uk", {
    given: OwnText,
  }),
  no_text_from: e("No transcript: {why}", {
    why: phrasesOf("NoTextFrom", {
      no_media: "it has no video or sound here",
      no_text: "it has no transcript yet",
      same_language: "it is in that language already",
      under_way: "it is being made already",
      no_model: "no model on this computer knows that language well enough",
      in_parts: "it is kept only as its chapters, so there is no one file to listen to",
    }).strict,
  }),
  not_made_here: e("Only a transcript Arroxy made can be removed"),
  not_playable_file: e("Arroxy can't open {path}: {why}", {
    path: PathText,
    why: phrasesOf("NotPlayableFile", {
      missing: "nothing is there",
      other_kind: "it isn't a video or a sound",
      unreadable: "it couldn't be read",
    }).strict,
  }),
  note_not_saved: e("Not saved to your notes: {why}", {
    why: phrasesOf("NoteNotSaved", {
      no_folder: "pick the folder they go to first",
      folder_gone: "their folder isn't there",
      nothing: "what was to be saved isn't there any more",
      failed: "their folder couldn't be written to",
    }).strict,
  }),
  // `trouble`: absent while the person has picked none.
  no_ai: e("No AI can answer now: pick one in Settings, or put right the one picked", {
    trouble: Schema.optionalKey(AiTrouble.strict),
  }),
  // `ai`: who would answer now, which the person's yes names in the ask's `told`.
  ask_unconfirmed: e("Another AI would answer now, or it can cost money since: ask again", {
    ai: AiAsked.strict,
  }),
  // An AI agent's write of what only a person picks (writes.ts, `AiServicePatch`).
  person_only: e("Only a person can do this, in Arroxy itself"),
  telegram_key_refused: e("Telegram doesn't know this key: copy it whole from BotFather's message"),
  telegram_unreachable: e("Telegram can't be reached now"),
  answer_underway: e("The answer before it is still being written"),
  not_a_tool_file: e("{path} isn't a file Arroxy can run: {why}", {
    path: PathText,
    why: phrasesOf("NotAToolFile", {
      missing: "nothing is there",
      not_a_file: "it isn't a file",
      not_executable: "it can't be run",
      relative: "it isn't a full path",
      no_ffprobe: "no ffprobe is beside it",
    }).strict,
  }),
  // A write of the `cookies_file` setting naming a path that holds no file:
  // `path`, as the write gave it, and `why`: `missing`, nothing is there, or
  // `not_a_file`, something is, such as a folder, a FIFO or a device.
  no_file_at: e("Arroxy can't read cookies from {path}: {why}", {
    path: PathText,
    why: phrasesOf("NoFileAt", {
      missing: "nothing is there",
      not_a_file: "it isn't a file",
    }).strict,
  }),
  // A route set only if a site answers through it (`ifAnswers`), which gave no
  // answer there: the route stays as it was.
  // `site`: its host where it is no site Arroxy knows, as a tool's server.
  no_answer_through: e("No answer from {site} through {address} either. Nothing was changed", {
    ...siteParam,
    address: OwnText,
  }),
  want_in_batch: e("A managedBy batch never writes wants"),
  with_add_only: e("Removed only with its add"),
  // Explore's push carried cookies for a site whose sign-in was removed or
  // turned Off: none are kept, and Explore removes `cookies`, the ones it
  // refused, each by name at its domain and path.
  cleared_here: e("Signed out of {site} in Arroxy: Explore clears its cookies", {
    site: SiteKey,
    cookies: Schema.Array(Schema.Struct({ name: SiteText, domain: SiteText, path: SiteText })),
  }),
  // The browser extension's push for a site it holds no more: the person
  // removed the sign-in here, or turned the site on in another browser or
  // container since.
  not_held: e("This sign-in is no longer in use here"),
  // Its push as the person asks for a site, which changed nothing: the cookies
  // sign no one in, or the site's sign-ins are Off here.
  not_signed_in: e("These cookies sign no one in"),
  sign_in_unread: e("Sign-ins are off for this site"),
};

// Why a call was refused whole (calls.ts, Refusal).
export const problems = {
  unsupported: e("Not a name this core knows"),
  invalid: e("Not a value this core accepts"),
  missing: e("Required"),
  conflict: e("Can't be given together"),
  // Known to this core, never turned into the update offer as `unsupported` is.
  not_built: e("Known to this core but not built yet"),
  // What an area adds that a later release turns on (areas.ts, `comesLater`).
  comes_later: e("Comes in a later release of Arroxy"),
  // An add's or a plan's input that is a file on disk, which no release builds yet.
  file_not_built: e("Arroxy can't take a file from your computer yet; give it a link"),
  // What a refusal says beyond `invalid` and `conflict`: why, so a person
  // learns the cause.
  not_a_still_webp: e(
    "Not a still WebP with no animation or extra chunks, at most {side} pixels on its long side",
    { side: Schema.Int },
  ),
  not_the_verb_counted: e("Not the verb this reach counted"),
  not_for_extensions: e("A browser extension can't do this; do it in Arroxy"),
  extensions_off: e("Arroxy's settings don't let browsers reach it"),
  // Too much waits of what it added, or it added too much in the last minute.
  extension_full: e("Your browser has added a lot; wait until some of it is downloaded"),
  feedback_never_atomic: e("Sending feedback can't be part of an all-or-nothing (atomic) change"),
  vote_never_atomic: e(
    "Sending a vote can't be part of an all-or-nothing (atomic) change; send it on its own",
  ),
  import_never_atomic: e(
    "Answering the question about your earlier Arroxy can't be part of an all-or-nothing (atomic) change",
  ),
  reset_never_atomic: e("Resetting Arroxy can't be part of an all-or-nothing (atomic) change"),
  // Sleep when done lives in the core's memory, which no rollback undoes.
  sleep_never_atomic: e("Sleep when done can't be part of an all-or-nothing (atomic) change"),
  open_never_atomic: e("Opening a file can't be part of an all-or-nothing (atomic) change"),
  would_delete: e("Deletes something that can't come back: use the delete tool"),
  locate_never_atomic: e(
    "Find it can't be part of an all-or-nothing (atomic) change: the place it records for a file can't be undone",
  ),
  transcript_never_atomic: e(
    "A transcript can't be part of an all-or-nothing (atomic) change: getting it from its site or saving it as a file can't be undone",
  ),
  texts_never_atomic: e(
    "Playing a file, marking a thing as played, saving to your notes, opening them, making a transcript and asking an AI can't be part of an all-or-nothing (atomic) change",
  ),
  get_missing_never_atomic: e(
    "Get all that is missing can't be part of an all-or-nothing (atomic) change",
  ),
  limits_never_atomic: e("A site's limits can't be part of an all-or-nothing (atomic) change"),
  folder_never_atomic: e("A folder of your own can't be part of an all-or-nothing (atomic) change"),
  named_twice: e("Named twice"),
  not_with_own_profile: e(
    "A task goes back to its add's profile or takes one of its own, not both",
  ),
  counts_take_no_sort_or_page: e("Counts take no sort or page"),
  rows_only_read: e(
    "These rows can only be listed: to change their downloads, use an action that comes with them",
  ),
  not_a_page_given: e("Not a page this set gave out"),
  trash_the_list: e("Move the list itself to the trash: that keeps what you also got by itself"),
  not_found: e("No such record"),
  not_a_video_page: e("Arroxy reads comments of a video's page only"),
  no_site_reader: e("Arroxy has no search of this site"),
  built_in_group_key: e("Keys that start with {prefix} are Arroxy's starting groups", {
    prefix: OwnText,
  }),
  built_in_profile_key: e("Keys that start with {prefix} are Arroxy's built-in profiles", {
    prefix: OwnText,
  }),
  inherit_needs_built_in_value: e("inherit gives way only to a value the built-in profile sets"),
  // `none` is one download's own: an add of several links has none.
  none_one_link: e("none turns a choice off for one link's download, not an add of several"),
  file_name_one_link: e("A file name is for one link's download, not an add of several"),
  ...whys,
  // Keys the contract takes for a global shortcut that the core's own OS
  // keeps, refused for the core's own device.
  hotkey_os_keys: e("Not keys this computer's shortcut may take: {why}", {
    why: HotkeyRefusal.strict,
  }),
  // A proxy address the route setting can't go out on (values.ts,
  // `readProxyAddress`), saying the forms that work.
  route_address: e(
    "Not a proxy address Arroxy can use ({why}); give one such as http://host:8080, socks5://host:1080 or host:8080",
    { why: RouteAddressRefusal.strict },
  ),
};

// A call's refusal as a whole, by its `_tag` (calls.ts, `Refusal`): the
// sentence a client leads its problems with, or says alone for a refusal
// that names none, such as `stale`.
export const refusals = {
  unsupported: e("This core doesn't know some names: it is older, or a name is misspelled"),
  invalid: e("Some values aren't ones this core accepts"),
  not_built: e("This core doesn't serve this yet"),
  stale: e("Changed since you last saw it; look again"),
  disk_full: e(
    "The drive with Arroxy's data is full, so this couldn't be saved. Free up some room, then try again.",
  ),
  server_unconfirmed: e(
    "It uses a server this Arroxy has never used, which only the person may allow: they can run its command. Where it has none, the call is too long for one: they can save a download on that server from Arroxy's window, and then you can send the call again",
  ),
};

// Why a resolved choice has its value, and why a question asks it.
export const reasons = {
  layer: c("choice", "Set in {layer}", { layer: LayerCode.strict }),
  library_type: c("choice", "What {libraryType} ships", { libraryType: LibraryType.strict }),
  planner_pick: c("choice", "Arroxy's pick for this item"),
  built_in: c("choice", "What the built-in profile ships"),
  // `extras.subtitles`, on with no switch set.
  subtitle_languages: c("choice", "Subtitles are picked in {layer}", {
    layer: LayerCode.strict,
  }),
  offer_lacks: c("choice", "The item doesn't offer it"),
  not_honored: c("choice", "No downloader honors it for this item"),
  // Known to this core, not acted on yet: no value, so no client shows one.
  not_built: c("choice", "Not built in this core yet"),
  // An action's folder and library type, the core's from the file it acts
  // on, so its copy lands beside that file.
  beside_source: c("choice", "Beside the file it is made from"),
  // A question about a kind the link has no part of (questions.ts, `missing`).
  kind_missing: worded(c("choice", "This link has no {kind}", { kind: Kind.strict }), {
    kind: {
      as_served: "media",
      video: "video",
      audio: "sound",
      picture: "picture",
      images: "images",
      documents: "files",
      files: "file",
      subtitles: "subtitles",
      transcript: "sound",
    },
  }),
};

// Why a part's format was picked: one reason of the quality rule's
// fixed order, judged for the link (plan.ts, `PickReason`), or one no
// choice serves: the site's demotion and order, or Arroxy's own tie-break.  The choice a reason serves rides beside it, so a client shows
// where the preference came from from that choice's row; its value says
// what the reason prefers.
export const rankReasons = {
  not_demoted: e("Not a format the site marks as worse"),
  // H.264 with Convert's sound: AAC, which every device plays with it.
  compatible: e("AAC sound, which plays with H.264 on every device"),
  not_ai_upscaled: e("Not AI-upscaled"),
  sdr_avoiding_hdr: e("SDR, as HDR is avoided"),
  height_cap: e("At or under the height limit"),
  height: e("The highest picture, or the closest to the limit"),
  hdr: e("HDR, as it is preferred"),
  sdr: e("SDR before HDR at the same height"),
  frame_rate_cap: e("At or under the frame-rate limit"),
  frame_rate: e("The highest frame rate, or the closest to the limit"),
  codec: e("The preferred codec"),
  container_fit: e("Goes into the file format without converting"),
  no_drc: e("Without dynamic range compression"),
  channels: e("The preferred channels"),
  lossless: e("Lossless sound"),
  sound_bitrate: e("The highest sound bitrate"),
  sound_smallest: e("The smallest sound"),
  shared: e("Already fetched for another part"),
  fewer_parts: e("Carries nothing it isn't for"),
  sound_track: e("A sound track the sound tracks choice asks for"),
  subtitle_language: e("In a subtitle language asked for"),
  subtitle_source: e("From the preferred subtitle source"),
  largest: e("The largest one"),
  site_best: e("The one the site ranks highest"),
  // A subtitle track not served in the format asked: the one served that
  // Arroxy converts best.
  converts_best: e("Of the formats served, the one Arroxy converts best"),
};

// A name the core suggests, which a client words in its language and
// writes at a name slot unless the person types another.
// Why a resolved choice doesn't act on what the download makes now: its
// value stays, for an answer or edit that makes it act again, and it
// counts as no change.
export const inactive = {
  not_for_kind: worded(e("Not used for {kind}", { kind: Kind.strict }), {
    kind: {
      as_served: "everything",
      video: "video",
      audio: "audio only",
      picture: "picture only",
      images: "images",
      documents: "documents",
      files: "a file",
      subtitles: "subtitles only",
      transcript: "a transcript",
    },
  }),
  needs_choice: e("Used only with {choice} on", { choice: ChoiceKey.strict }),
  replaced: e("Replaced by {choice}", { choice: ChoiceKey.strict }),
  subtitles_off: e("Used only while subtitles are embedded or saved as files"),
  no_subtitles: e("The item has no subtitles"),
  no_subtitle_languages: e("Used only with a subtitle language picked"),
  no_sound_bitrate: e("Used only where the sound is converted to MP3, M4A or Opus"),
  // A transcript asked for, which the item's captions can't make.
  no_captions: e("The site has no captions for this item"),
  no_spoken_captions: e("No captions in the language it's spoken in"),
  no_chapters: e("The item has fewer than two chapters"),
  not_covered: e("SponsorBlock doesn't cover this site"),
  no_segment_types: e("Used only with a type of segment picked"),
  on_a_part: e("Not used for a part of the item"),
  no_cut: e("Used only to cut out a part or SponsorBlock's segments, or to split into chapters"),
  // Convert, and its quality and speed, under a codec it never makes.
  no_convert_codec: e(
    "Used only with AV1, H.264 or H.265 as the video codec, or with a frame rate cap",
  ),
  // A file name, which one file takes.
  list_has_files: e("Not used for a list, whose files each need a name of their own"),
  // A file name, where the file made is named after the one it goes beside.
  named_beside: e("Not used here: the file is named after the one it goes beside"),
};

export const suggestions = {
  profile_edited: e("{profile} (edited)", { profile: ProfileKey }),
  profile_copy: e("{profile} (copy)", { profile: ProfileKey }), // Duplicate's
  // A group a `new` names none for: the first free of these.
  new_group: e("New group"),
  new_group_n: e("New group {n}", { n: Schema.Int }),
  // A profile a `new` names none for: the first free of these.
  new_profile: e("New profile"),
  new_profile_n: e("New profile {n}", { n: Schema.Int }),
};

// Whether a resolved choice can change now on its task, and how
// (editability: the choice's first reader and the task's state).
export const FixedWhy = phrasesOf("FixedWhy", {
  started: "its step has started",
  downloaded_part: "the downloaded part holds it; Start over changes it",
  delivered: "delivered; Download again changes it",
  outcome: "a remake's outcome was fixed when it was added; another action makes another",
});
export const editability = {
  changes_now: e("Changes now"),
  // `output`: the extra a fetch step gets, which tells it from the main fetch.
  stops_step: e("Changes now, stopping its {step} step", {
    step: StepKind.strict,
    output: Schema.optionalKey(OutputCode.strict),
  }),
  at_retry: e("Applies at Retry"),
  at_retry_discarding: e("Applies at Retry, discarding the downloaded part"),
  rework: e("Changes the file when it's made again"), // a Rework, which an edit offers and never sends
  fixed: e("Fixed: {why}", { why: FixedWhy.strict }),
};

// What a plan still needs before the core can make it.
export const needs = {
  probe: c("site", "A look-up of the link"),
  answer: c("choice", "An answer to {choice}", choice),
  sign_in: c("sign_in", "A sign-in to {site}", site),
  folder: c("folder", "A folder this machine can use", { path: Schema.optionalKey(PathText) }),
  tool: c("tool", "{tool}, which Arroxy sets up", { tool: OwnText }),
};

export const folderStates = {
  ready: c("folder", "Ready"),
  offline: c("folder", "Offline"),
  full: c("folder", "Not enough room", { free: Tallied, need: Tallied }),
  never_seen: c("folder", "On a volume this core has never seen mounted"),
  invalid: c("folder", "A path this machine's OS can't hold"),
  not_shared: c("folder", "Arroxy's Flatpak can't reach it"),
  starts_things: c("folder", "Your computer opens files here by itself"),
  arroxys_own: c("folder", "One of Arroxy's own folders"),
  too_big: c("folder", "The file is too big for its drive"),
};

// What a `stop` would cost now, which Quit shows first.
// `onUpdate`: whether a Quit that installs an update shows it too, so no
// client applies that rule itself.
const q = <const Q extends P>(onUpdate: boolean, message: string, params: Q): Caused<Q> => ({
  cause: "lifetime",
  message,
  params,
  fixed: { cause: "lifetime", onUpdate },
});
export const ifStopped = {
  checks_stop: q(
    false,
    "{count, plural, one {# subscription stops} other {# subscriptions stop}} being checked until Arroxy runs again",
    counted,
  ),
  live_gap: q(
    true,
    "{count, plural, one {# live recording} other {# live recordings}} will have a gap",
    counted,
  ),
  running: q(
    true,
    "{count, plural, one {# download stops and resumes} other {# downloads stop and resume}} at the next start",
    counted,
  ),
  getting_text: q(
    true,
    "{count, plural, one {# transcript being got stops and resumes} other {# transcripts being got stop and resume}} at the next start",
    counted,
  ),
};

// How this install updates (records.ts, the queue's `update`).  `steps`,
// what a person does, comes as one of two: a `command`, which its
// package manager updates it with, with `quit: true` when that manager
// won't replace a program that runs, as Scoop won't, so Arroxy quits
// first; or a `link`, the download page, with `move: true` when moving
// Arroxy into the Applications folder first makes it update from the app.
// The move outranks the link, which goes beside it only for clients that
// predate the move: a client shows the command, else the move, else the
// link, never two of them.
export const updateHow = {
  through_core: c("update", "Arroxy updates itself"),
  from_app: c("update", "Update from the app"),
  steps: c("update", "Update by hand", {
    command: Schema.optionalKey(OwnText),
    quit: Schema.optionalKey(Schema.Boolean),
    link: Schema.optionalKey(OwnText),
    move: Schema.optionalKey(Schema.Boolean),
  }),
};

export const NoticeCode = enumOf("NoticeCode", messagesOf(notices));
export const TurnedAwayCode = enumOf("TurnedAwayCode", messagesOf(turnedAway));
export const DraftTurnedAwayCode = enumOf("DraftTurnedAwayCode", messagesOf(draftTurnedAway));
export const LeftOutCode = enumOf("LeftOutCode", messagesOf(leftOutFor));
export const WaitCode = enumOf("WaitCode", messagesOf(waits));
export const ActionCode = enumOf("ActionCode", messagesOf(actions));
export const SkipCode = enumOf("SkipCode", messagesOf(skips));
export const ProblemCode = enumOf("ProblemCode", messagesOf(problems));
export const IgnoredCode = enumOf("IgnoredCode", messagesOf(ignored));
export const GoBackCode = enumOf("RollbackCode", messagesOf(goBack));
export const ReasonCode = enumOf("ReasonCode", messagesOf(reasons));
export const InactiveCode = enumOf("InactiveCode", messagesOf(inactive));
export const NeedCode = enumOf("NeedCode", messagesOf(needs));
export const FolderStateCode = enumOf("FolderStateCode", messagesOf(folderStates));
export const IfStoppedCode = enumOf("IfStoppedCode", messagesOf(ifStopped));
export const UpdateHowCode = enumOf("UpdateHowCode", messagesOf(updateHow));
export const EditableCode = enumOf("EditableCode", messagesOf(editability));
export const RankReasonCode = enumOf("RankReasonCode", messagesOf(rankReasons));
export const SuggestionCode = enumOf("SuggestionCode", messagesOf(suggestions));
export const TakesCode = enumOf("TakesCode", messagesOf(takes));

// ---- A coded thing: `{code, params, message}` plus the fields it alone
// needs.  On the strict side a union of one member per code, each checking
// its params against the catalog; on the read side one struct whose code
// is open and whose params are JSON, which the client renders from its own
// catalog or, for a code it doesn't know, replaces with `message`.

type Table = { readonly [code: string]: Entry };
// The enum each fixed field's value belongs to, for its message.
const fieldEnums: { readonly [field: string]: string } = { cause: "Cause", movedBy: "Mover" };
const boolMessages: {
  readonly [field: string]: { readonly true: string; readonly false: string };
} = {
  onUpdate: {
    true: "Also when Quit installs an update",
    false: "Not when Quit installs an update",
  },
};
const literalBool = (field: string, v: boolean) =>
  literalOf(field, v, boolMessages[field]?.[v ? "true" : "false"] ?? String(v));
type ParamsOf<Q extends P> = [keyof Q] extends [never]
  ? { readonly params?: { readonly [k: string]: never } }
  : { readonly params: Schema.Struct<Q>["Type"] };
type CodedType<T extends Table, X extends Fields> = {
  [C in keyof T & string]: { readonly code: C; readonly message: string } & ParamsOf<
    T[C]["params"]
  > &
    Schema.Struct<SFields<X>>["Type"];
}[keyof T & string];
type CodedRead<D extends Def, X extends Fields> = Schema.Struct<
  {
    readonly code: LenientOf<D>;
    readonly params: Schema.optionalKey<typeof OwnJsonObject>;
    readonly message: typeof OwnText;
  } & {
    readonly [K in keyof X]: LenientOf<X[K]>;
  }
>;

export const coded = <const T extends Table, D extends Def, const X extends Fields = {}>(
  name: string,
  table: T,
  code: D,
  extra: X = {} as X,
): Def<Schema.Codec<CodedType<T, X>, unknown>, CodedRead<D, X>> => {
  const fixedField = (field: string, v: string | boolean) =>
    typeof v === "boolean"
      ? literalBool(field, v)
      : literal(fieldEnums[field] ?? field, v, registry.get(fieldEnums[field] ?? field)?.[v] ?? v);
  const members = Object.entries(table).map(([k, entry]) => {
    const fixed = Object.fromEntries(
      Object.entries(entry.fixed ?? {})
        .filter(([f]) => f in extra)
        .map(([f, v]) => [f, fixedField(f, v)]),
    );
    const params =
      Object.keys(entry.params).length === 0
        ? Schema.optionalKey(Schema.Struct({}))
        : Schema.Struct(entry.params);
    const member = Schema.Struct({
      code: literal(name, k, entry.message),
      params,
      // The message is the code's English with its params put in, so it
      // holds a site's text exactly when a param can.
      message: holdsSiteText(Schema.Struct(entry.params)) ? SiteText : OwnText,
      ...side(extra, "strict"),
      ...fixed,
    });
    // A code that reports another takes that code's cause.
    return (entry as Partial<Caused>).cause === "of_reason" && "cause" in extra
      ? member.check(
          Schema.makeFilter(
            (v: { readonly cause?: unknown; readonly params?: { readonly reason?: unknown } }) =>
              v.cause === causeOfReason(v.params?.reason),
            takesNote("cause_of_code"),
          ),
        )
      : member;
  });
  const read = Schema.Struct({
    code: code.lenient,
    params: opt(OwnJsonObject).lenient,
    // A client that doesn't know the code can't tell which params are a
    // site's, so it takes the message for one's.
    message: SiteText,
    ...side(extra, "lenient"),
  });
  return pair(Schema.Union(members), read) as never;
};

// What a field takes (takes.ts): one of a refusal's problem's `expected`.
export const Takes = annotate(coded("TakesCode", takes, TakesCode), { identifier: "Takes" });

// Every table, as served.  The handshake's are its own frozen copies.
export const catalog = {
  notice: notices,
  hold: holds,
  failure: failures,
  extra_end: extraEnds,
  turned_away: turnedAway,
  draft_turned_away: draftTurnedAway,
  left_out: leftOutFor,
  wait: waits,
  action: actions,
  skip: skips,
  problem: problems,
  refusal: refusals,
  takes,
  ignored,
  rollback: goBack,
  reason: reasons,
  inactive,
  editable: editability,
  need: needs,
  folder_state: folderStates,
  if_stopped: ifStopped,
  update_how: updateHow,
  rank_reason: rankReasons,
  suggestion: suggestions,
  daemon_state: handshake.daemonStates,
  boot_failure: handshake.bootFailures,
  handshake_refusal: handshake.refusals,
  handshake_update: handshake.updates,
  handshake_update_how: handshake.updateHow,
} as const;
export const CatalogKind = enumOf("CatalogKind", {
  notice: "A notice",
  hold: "A hold",
  failure: "A failure",
  extra_end: "Why an extra wasn't made, with no hold or failure in the way",
  turned_away: "Why an entry was turned away",
  draft_turned_away: "Why a draft answer would turn an entry away",
  left_out: "How many entries a list left out, by why",
  wait: "Why a task isn't moving",
  action: "An action",
  skip: "Why a write skipped a ref",
  problem: "Why a call was refused",
  refusal: "A call refused as a whole",
  takes: "What a field takes",
  ignored: "Why a link isn't downloaded",
  rollback: "A step of going back to old Arroxy",
  reason: "Why a choice has its value",
  inactive: "Why a choice doesn't act on what the download makes",
  editable: "Whether a choice can change now",
  need: "What a plan still needs",
  folder_state: "A folder's state",
  if_stopped: "What stopping now would cost",
  update_how: "How this install updates",
  rank_reason: "Why a part's format was picked",
  suggestion: "A name the core suggests",
  daemon_state: "The daemon's state, in the handshake",
  boot_failure: "Why the daemon failed to start",
  handshake_refusal: "Why the handshake refused a session",
  handshake_update: "The handshake's update progress",
  handshake_update_how: "How the install updates, in the daemon's hello",
  value: "A value of a named enum",
  tag: "A record type or union member",
} satisfies { readonly [K in keyof typeof catalog | "value" | "tag"]: string });
