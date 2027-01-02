// The front (ARCHITECTURE.md, Modules, "The front implements the contract
// and holds no rules").  It decodes each call strictly, routes each ref to
// the module that owns it, and encodes every answer with the contract's
// strict codec, so the core never sends what the contract doesn't allow.
// Which verbs apply, what a want or an edit does, what a set's call
// reaches and what a draft resolves to are Tasks'; profiles, the defaults,
// settings and devices are Settings'.
//
// What the contract names and this core doesn't serve yet is refused
// `not_built` (ARCHITECTURE.md, Contract and handshake, "`edit` takes a
// batch").

import { skipAbout } from "./skip-about.ts";
import { deletesMark, deletingParts } from "./deletes.ts";
import { makeReset, type Reset } from "./reset.ts";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { viewOf } from "./db.ts";
import type { SqlClient } from "effect/sql";
import { Clock, Deferred, Duration, Effect, Exit, Result, Schema, Semaphore, Stream } from "effect";
import {
  AddReport,
  FindPage,
  type MethodName,
  methods,
  WaitAnswer,
  WatchEvent,
  WriteReport,
} from "@arroxy/contract/calls";
import {
  DefaultsLayerPatch,
  Layer,
  LayerPatch,
  ProfileLayerPatch,
  TypeLayerPatch,
} from "@arroxy/contract/choices";
import type { Def } from "@arroxy/contract/codec";
import {
  actions,
  goBack as goBackTable,
  holds,
  ifStopped,
  ignored,
  type ImportFailed,
  notices,
  ownComputerOnly,
  problems as problemCodes,
  refusals,
  type ResetPart,
  skips,
} from "@arroxy/contract/codes";
import type { TipId } from "@arroxy/contract/features";
import { commandLine, jsonWord } from "@arroxy/os/commandLine";
import { english, putIn, said } from "./english.ts";
import { decodeRequest, decodeStrict } from "@arroxy/contract/decode";
import {
  FEEDBACK_IMAGE_BYTES,
  FEEDBACK_IMAGE_SIDE,
  FEEDBACK_IMAGES_COUNT,
  type Place,
  placeNames,
} from "@arroxy/contract/base";
import { PlanAnswer, remakeNotBuilt } from "@arroxy/contract/plan";
import {
  AnyRecord,
  GotProjected,
  DiagnosticsRecord,
  type NotesRecord,
  queueCounted,
  strayActions,
  withoutActions,
} from "@arroxy/contract/records";
import { enumInfos, served, servedInParts } from "@arroxy/contract/served";
import {
  areasOff,
  type Area,
  allowedOn,
  askedOn,
  offChoice,
  offIn,
  laterOff,
  partsOff,
  withoutOff,
} from "@arroxy/contract/areas";
import { placesIn } from "@arroxy/contract/places";
import type { Opened } from "@arroxy/os/opening";
import { choiceMessages, settingFields } from "@arroxy/contract/values";
import {
  followAction,
  unfollowAction,
  type EntryAt,
  type EntryWhere,
  type WatchedRef,
  type WatchScope,
} from "./entries.ts";
import { isItemGroupKey, isItemSort, type ItemWhere } from "./library-page.ts";
import { isLineSetting } from "./link-profiles.ts";
import type { SizeOk } from "./lists.ts";
import { itemKeyOf, type Behind, type Change, type Hub, isBehind, type Logged } from "./hub.ts";
import { madeKinds, uses } from "./kindUses.ts";
import { type Log, sitesIn } from "./log.ts";
import { linesOf } from "./lyrics.ts";
import {
  OWN_SITE,
  isResultKey,
  type ItemKey,
  type Library,
  type Removing,
  type ResultKey,
  type ResultPlace,
  type ResultWhere,
} from "./library.ts";
import {
  type AskedTogether,
  bothForget,
  type Forgets,
  forgetsAny,
  type ForgetsToo,
  goesForGood,
  type Held,
  nothingForgotten,
} from "./library-trash.ts";
import type { EncoderNumbers, EncoderRow } from "./media.ts";
import { isBuilt, libraryTypes, ofOneLink, subtitleAsks } from "./planner.ts";
import {
  everyDefaults,
  type Item as SettingsItem,
  notBuiltSettings,
  ownToolNotice,
  resetToolAction,
  languageTag,
  type Settings,
  settingKeys,
  usageReportsAction,
  understandAction,
  firstStartActions,
} from "./settings.ts";
import { serversOf } from "./servers.ts";
import { type Homes, shippedFor } from "./shipped.ts";
import type { SignIns } from "./signins.ts";
import type { Comment, CommentSort } from "@arroxy/pages/reader";
import type {
  CommentsAnswer,
  PageAnswer,
  PageProblem,
  PageRow,
  SiteRules,
  SuggestionsAnswer,
  ThumbnailAnswer,
} from "./sites.ts";
import {
  type AddPatch,
  type Checked,
  type PreviewOf,
  type AddSet,
  addSetFields,
  type Session,
  withSkippedParts,
  splitChoices,
  type TaskPatch,
  type TaskRef,
  type Tasks,
  type TaskWhere,
  taskWhereFields,
  listedState,
  type WriteResult,
  isTaskSort,
  isTaskGroupKey,
  type TaskGroupKey,
} from "./tasks.ts";
import { holdView } from "./hold-view.ts";
import type { Channel, Feed, FeedReaderOf, Refresh } from "./feed.ts";
import { fitted, leftOutOf, type Unfit } from "./fitted.ts";
import { type Micros, now, rfc3339 } from "./time.ts";
import type { Tips } from "./tips.ts";
import { type FetchTorrent, isMagnet, torrentsAmong, withTorrentFiles } from "./torrents/given.ts";
import { waitOnTorrents } from "./torrents/waiting.ts";
import type { Call } from "./uses.ts";
import { type CrashReport, makeCrashes } from "./crashes.ts";
import { makeWhenDone, type WhenDoneView } from "./whenDone.ts";
import { toolWords } from "./tools.ts";
import type { TranscriptFormat } from "./media-transcript.ts";
import type { Which } from "./transcripts.ts";
import { ownEngineWords } from "./english.ts";
import type { FoundTool } from "./found-tools.ts";
import { type RouteOffers, useProxyAction } from "./proxyApps.ts";
import type { InstallCommand } from "./install-commands.ts";
import { type Audience, isPersonsClient } from "./asks.ts";
import {
  type HostNotice,
  type ImportOutcome,
  type ImportQuestion,
  type ImportTicked,
  type SetupLine,
} from "./host.ts";
import { SIGN_INS } from "./old-data.ts";
import { type AllLimits, asksMore, limitNames, type LimitsPatch } from "./site-gates.ts";
import type { Sites } from "./sites.ts";
import { isOwned, isTheirs, makeOwnedFront, type OwnedType } from "./owned-front.ts";
import type { Parts } from "./parts.ts";
import type { Act as FolderAct, Folder, OwnFolders } from "./own-folders.ts";
import { lookKeys, wearAurora, wearOwn } from "./old-look.ts";
import { lengthOf, LONGEST_RECORD, MESSAGE_ROOM } from "./messages.ts";
import { placeOfToken, tokenOf } from "./page-token.ts";
import type { GoBackStep } from "./go-back.ts";
import type { ReleaseNotes } from "./release-notes.ts";
import { makeRecentDownloads, WEEK } from "./recentDownloads.ts";
import { makeVotes, type Votes } from "./votes.ts";
import type { Feedback } from "./feedback.ts";
import { randomId } from "./ids.ts";
import type { ToolRow } from "./tools.ts";
import {
  releaseNotesPage,
  type AppUpdate,
  type InstallStart,
  type Take,
  type NotDownloaded,
  offerOf,
  type LookStart,
  type UpdateCheckState,
  type UpdateState,
} from "./update.ts";

type Obj = { readonly [k: string]: unknown };
// What an edit does with a result's transcript (writes.ts, `ResultW`).
type TranscriptAct =
  | "get"
  | "stop"
  | { readonly subtitles: Obj }
  | { readonly save: TranscriptFormat; readonly which?: Which; readonly under?: string };

type Refusal = { readonly _tag: string; readonly message: string; readonly [k: string]: unknown };
type Path = ReadonlyArray<string | number>;

// Every answer leaves in its strict encoding, and with no action on a record
// type its code isn't served `on`: either is the core's bug.
export const encode = (def: Def, value: unknown) =>
  Effect.try({
    try: () => {
      const stray = strayActions(value);
      if (stray.length > 0)
        throw new Error(`Actions off their record types: ${JSON.stringify(stray)}`);
      return Schema.encodeUnknownSync(def.strict as unknown as Schema.Codec<unknown, unknown>)(
        value,
      );
    },
    catch: (e) => e,
  }).pipe(Effect.orDie);

const notBuilt = (path: Path, what: string, code = "not_built"): Refusal => ({
  _tag: "not_built",
  message: refusals.not_built.message,
  problems: [{ path, code, message: what }],
});

// An input that is a file on disk, which no release builds: refused at that input, in a code
// of its own so every client says to give a link, not that something is "not built".
const fileNotBuilt = (path: Path) =>
  notBuilt(path, "a file on your computer as an input", "file_not_built");

// What `add` refuses of its inputs, at `at`, before it reads anything; the
// plan of an add refuses the same, as the plan of an add that would be
// refused is no plan.
const inputsNotBuilt = (inputs: ReadonlyArray<{ readonly _tag: string }>, at: Path) => {
  const file = inputs.findIndex((i) => i._tag === "file");
  if (file >= 0) return fileNotBuilt([...at, file]);
  const acting = inputs.findIndex((i) => i._tag === "result");
  if (acting >= 0 && inputs.length > 1)
    return notBuilt([...at, acting], "a result beside other inputs");
  return undefined;
};

// A choice of one download's own on an add of several links, at `at`:
// `add` refuses it, and so does the plan of an add (`ofOneLink`).
const ownOnSeveral = (inputs: ReadonlyArray<unknown>, choices: Obj | undefined, at: Path) => {
  const own = inputs.length > 1 ? ofOneLink(choices) : undefined;
  return own === undefined
    ? undefined
    : ({
        _tag: "invalid",
        message: refusals.invalid.message,
        problems: [{ path: [...at, own.key], ...said(own.code) }],
      } satisfies Refusal);
};

// What `add` refuses of the rest of its draft, at `at`, once its inputs and
// choices are checked: a subscription's repeat and start, and an action's
// revision. The plan of an add refuses the same, as it does what
// `inputsNotBuilt` refuses.
const draftNotBuilt = (draft: Obj, at: Path) => {
  if ((draft["schedule"] as Obj | undefined)?.["_tag"] === "repeat")
    return notBuilt([...at, "schedule"], "subscriptions");
  if (draft["start"] !== undefined) return notBuilt([...at, "start"], "subscriptions");
  if (draft["revision"] !== undefined) return notBuilt([...at, "revision"], "an action's add");
  return undefined;
};

// Whether a failure is one the contract names, which a client reads; any
// other is the core's bug.
export const isRefusal = (e: unknown): e is Refusal =>
  typeof e === "object" &&
  e !== null &&
  Object.hasOwn(refusals, String((e as { _tag?: unknown })._tag));

// What `find`'s `fields` entry names in `rec`: a field, or a part of one by a
// dotted path (`state.question.prompts`), which reaches only into objects.  A
// part's own name may hold dots, as a choice's does
// (`resolved.quality.height.value`): at each step the part whose name takes up
// the most of what is left of the path is meant, and no other is tried.
// None when the record has no such field or part.
export const partOf = (rec: Obj, path: string): { readonly value: unknown } | undefined => {
  const [head, ...names] = path.split(".");
  if (head === undefined || !(head in rec)) return undefined;
  let value: unknown = rec[head];
  for (let at = 0; at < names.length;) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    let to = names.length;
    while (to > at && !Object.hasOwn(value, names.slice(at, to).join("."))) to--;
    if (to === at) return undefined;
    value = (value as Obj)[names.slice(at, to).join(".")];
    at = to;
  }
  return { value };
};

// `rec` cut to `fields`, each a field or a part of one by a dotted path, as
// `find` and `get` with fields answer it: a part the record lacks is left out.
const projectionOf = (rec: Obj, fields: ReadonlyArray<string>) => ({
  type: rec["_tag"],
  ref: rec["ref"],
  revision: rec["revision"],
  fields: Object.fromEntries(
    fields.flatMap((f) => {
      const found = partOf(rec, f);
      return found === undefined ? [] : [[f, found.value] as const];
    }),
  ),
});

type Servers = ReadonlyArray<string> | undefined;
const refuse = (r: Refusal) => Effect.fail(r as unknown as { readonly [k: string]: unknown });

type TaskOrAdd =
  | { readonly _tag: "task"; readonly id: string }
  | { readonly _tag: "add"; readonly key: string };
// What a watch sends records of.
type Watched =
  | TaskOrAdd
  | { readonly _tag: "signin"; readonly site: string }
  | { readonly _tag: "queue" }
  | { readonly _tag: "vote" }
  | { readonly _tag: "device"; readonly id: string }
  | { readonly _tag: "own_folder"; readonly id: string }
  | { readonly _tag: OwnedType; readonly id?: string; readonly of?: Obj }
  | { readonly _tag: "gate"; readonly site: string }
  | { readonly _tag: "site"; readonly site: string }
  | { readonly _tag: "setting" | "profile" | "profile_group"; readonly key: string }
  | { readonly _tag: "defaults"; readonly libraryType?: string }
  | { readonly _tag: "listed"; readonly walk: WalkRef; readonly entry: string }
  | { readonly _tag: "result"; readonly id: string }
  | WatchedRef;
type WalkRef = { readonly task: string; readonly epoch: number };

// The records a watch follows by one key each: the key a change is logged
// under, read from a ref, and the ref of a key.  The global defaults' key is "".
const keyed = {
  device: {
    keyOf: (r: Obj) => String(r["id"]),
    refOf: (k: string): Watched => ({ _tag: "device", id: k }),
  },
  own_folder: {
    keyOf: (r: Obj) => String(r["id"]),
    refOf: (k: string): Watched => ({ _tag: "own_folder", id: k }),
  },
  gate: {
    keyOf: (r: Obj) => String(r["site"]),
    refOf: (k: string): Watched => ({ _tag: "gate", site: k }),
  },
  setting: {
    keyOf: (r: Obj) => String(r["key"]),
    refOf: (k: string): Watched => ({ _tag: "setting", key: k }),
  },
  site: {
    keyOf: (r: Obj) => String(r["site"]),
    refOf: (k: string): Watched => ({ _tag: "site", site: k }),
  },
  profile: {
    keyOf: (r: Obj) => String(r["key"]),
    refOf: (k: string): Watched => ({ _tag: "profile", key: k }),
  },
  profile_group: {
    keyOf: (r: Obj) => String(r["key"]),
    refOf: (k: string): Watched => ({ _tag: "profile_group", key: k }),
  },
  defaults: {
    keyOf: (r: Obj) => String(r["libraryType"] ?? ""),
    refOf: (k: string): Watched =>
      k === "" ? { _tag: "defaults" } : { _tag: "defaults", libraryType: k },
  },
} as const;

const skipEntry = (
  code: keyof typeof skips,
  params: Obj,
  path: Path | undefined,
  count: number,
  of: Obj,
  about?: Obj, // the record it is about besides `of` (skip-about.ts)
  // A skip that reports a reason, such as `ignored_input`, says the
  // reason's message.
  message = english(skips[code], params),
) =>
  skipAbout(
    {
      code,
      // A code that declares params always carries `params`, `{}` when every
      // one is optional and unset, as the contract's codes require.
      ...(Object.keys(params).length === 0 && Object.keys(skips[code].params).length === 0
        ? {}
        : { params }),
      message,
      ...(path === undefined ? {} : { path }),
      count,
      of,
    },
    about,
  );
// An add's skips, each group of inputs left out for the same code, params,
// message and ref made one, in the order of its first input: `path` names
// that one and `inputs` every one the group covers.
const groupSkips = (skipped: ReadonlyArray<ReturnType<typeof skipEntry>>) => {
  const groups = new Map<string, Array<ReturnType<typeof skipEntry>>>();
  const out: Array<Array<ReturnType<typeof skipEntry>>> = [];
  for (const s of skipped) {
    if (s.path?.[0] !== "inputs") {
      out.push([s]);
      continue;
    }
    const key = JSON.stringify({ ...s, path: undefined });
    const group = groups.get(key);
    if (group === undefined) {
      const fresh = [s];
      groups.set(key, fresh);
      out.push(fresh);
    } else group.push(s);
  }
  return out.map((g) =>
    g.length === 1 ? g[0]! : { ...g[0]!, inputs: g.map((s) => s.path![1] as number) },
  );
};
const ids = (xs: ReadonlyArray<string>) => ({ _tag: "task", where: { ids: xs } });
const taskOf = (id: string) => ({ _tag: "task", id });
// The record a settings write skipped, as `of` lists it: a profile ref
// without a key, a new profile's, lists none.
const madeOf = (ref: Obj) =>
  ref["_tag"] === "profile" && ref["key"] === undefined
    ? { _tag: "profile", where: { ids: [] } }
    : ref;

// A row's place in a set `find` pages, compared item by item; every row of
// one set has the same shape.
type RowPlace = ReadonlyArray<number | string>;
const comparePlaces = (p: RowPlace, q: RowPlace) => {
  for (let i = 0; i < Math.min(p.length, q.length); i++)
    if (p[i] !== q[i]) return p[i]! < q[i]! ? -1 : 1;
  return p.length - q.length;
};
// How long an edit naming tasks waits for the steps it readied to be
// offered before it answers with what their records say then: short, so a
// dispatcher that never offers one can't hold the call.
const OFFERED_WITHIN = "2 seconds";
// How often a watch of the queue sends a change that only moved progress.
const QUEUE_PROGRESS_EVERY = 1_000_000;
// What a queue's record holds in place of what it hasn't counted
// (`queueCounted`), for a watch that asks for none of it.
const uncounted = {
  needsPerson: { count: 0, of: { _tag: "task", where: { needsPerson: true } } },
  sections: [],
  troubles: [],
  running: [],
  progress: undefined,
  unsized: undefined,
  waiting: undefined,
} as const;
const counts = (fields: ReadonlyArray<string> | undefined) =>
  fields === undefined || fields.some((f) => queueCounted.includes(f.split(".")[0]!));
// How long a watch rests after a batch, `took` being its work since the last
// rest, both in µs: four times as long, and not at all while that is little, as
// after nearly every batch.  Why: what one change moved may take a read of every
// download there is to tell, a tenth of a second with thousands, and seconds
// where the disk's reads are dear.  Watches that did it again after each change
// took the core's whole time: a Pause of 200 took over half a minute, downloads
// didn't start and small calls waited for seconds.  Quick batches in a row count
// together (`unrested`), since a Resume of a thousand logs hundreds of them.  At
// most 2 s, which is as old as a count a window shows may get while downloads
// start and finish.  What a rest is longer than `REST_KEPT` ends with a client's
// write, or once a write of many tasks has told of its last (`pressed`), as its
// person waits to see it; so much holds even then, since a client may write once
// for each of many downloads, but only as far as the last batch was long itself.
// All that changes during a rest is one batch.
const restAfter = (took: number) => (took < 50_000 ? 0 : Math.min(4 * took, 2_000_000));
const REST_KEPT = 500_000;
// How many tasks a set holds before its count waits for the answers to
// clients' writes (`answered`), and the turns it gives up for the last one to
// go out once its write is done.
const COUNT_WAITS = 500;
const ANSWER_TURNS = 8;
// The most tasks one write puts ahead of what its watchers still have to
// read (`wrote`): more than a person picks one by one.
const AHEAD = 64;
const noReach = {
  tasks: { count: 0, of: ids([]) },
  adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
};

// The answers of `feedback` a send may still name (`keptReports`).
const REPORTS_KEPT = 16;
// What of a report a person is shown and a send carries, beside their words.
interface Shown {
  readonly app: string;
  readonly platform: { readonly os: string; readonly release: string; readonly arch: string };
  readonly language: string;
  readonly diagnostics: string;
  // The links it may carry, once the person said yes, by the place of each
  // one's download in the diagnostics.
  readonly links: ReadonlyArray<{
    readonly row: number;
    readonly task: string;
    readonly title: string;
    readonly link: string;
  }>;
}

export const makeFront = (deps: {
  readonly tasks: Tasks;
  readonly settings: Settings;
  readonly signIns: SignIns;
  // Texts and answers (parts.ts); absent, none of it is there.
  readonly parts?: Parts;
  // The person's own folders in the Library; absent, there are none.
  readonly folders?: Pick<
    OwnFolders,
    "add" | "act" | "course" | "folder" | "folders" | "fileAt" | "besideAt" | "forgets"
  >;
  // Whether each site lets Arroxy in, and who waits there; absent, none is asked.
  readonly gates?: Pick<
    Sites,
    | "gate"
    | "gates"
    | "history"
    | "known"
    | "limitsSet"
    | "setLimits"
    | "limitsChanged"
    | "knowsAccount"
    | "ownLimits"
    | "limitsWith"
  >;
  readonly hub: Hub;
  // What Arroxy did and what went wrong (log.ts), which the diagnostics carry.
  readonly log: Pick<Log, "tell" | "recent">;
  // The core's database, for the one Reset Arroxy under way (reset.ts).
  readonly resetSql?: SqlClient.SqlClient;
  // What Sites keeps of accounts sites refused goes with a reset's sign-ins.
  readonly forgetAccounts?: Effect.Effect<void, unknown>;
  readonly startId: string;
  readonly app: string;
  readonly contract: number;
  // The user's folders, which the shipped folders are under.
  readonly homes: Homes;
  // The places the schema offers a client, of the folders in `homes`; every
  // one when absent.
  readonly places?: ReadonlyArray<Place>;
  // The core user's home folder, which `~` names.
  readonly home: string;
  // This core's sites by name with their homes (`SiteRules.names`), and
  // the sites Explore's Home offers (`SiteRules.popular`), which the
  // schema serves.
  readonly sites: SiteRules["names"];
  readonly popular: SiteRules["popular"];
  // The areas this core turns off (areas.ts), which it serves to no
  // client: a release build's core turns `offInRelease` off; none when
  // absent.
  readonly off?: ReadonlyArray<Area>;
  // Told what a read left out of a record the contract refuses (`fitted`);
  // undefined, such a read fails whole, so a test meets the core's bug.
  readonly unfit: Unfit | undefined;
  // What a link is, as the site rules read it: which key and list a follow
  // may name.
  readonly recognize: SiteRules["recognize"];
  // Whether a site key is one a rule names, which the diagnostics may say.
  readonly ruled: SiteRules["ruled"];
  // A download's link as a report may carry it.
  readonly linkForReport: SiteRules["linkForReport"];
  // Host's tools, as the queue's record lists them, and the way past one
  // that keeps failing.
  readonly tools: () => ReadonlyArray<ToolRow>;
  readonly retryTool: (tool: string) => Effect.Effect<void>;
  // Host's `open`: a file in its app, with `ask` in one the person picks,
  // asked in that language, or revealed in its folder; a dry run
  // asks the same policy and starts nothing.  Without it no file opens, as
  // `failed`.
  readonly open?: (
    file: string,
    dryRun: boolean,
    ask?: { readonly language?: string | undefined },
  ) => Effect.Effect<Opened>;
  // Media's encoders on this computer, as the queue's record lists them;
  // Test again of one; and the user's numbers, whose rows Restore drops.
  readonly encoders?: () => ReadonlyArray<EncoderRow>;
  // The folders picked in the Flatpak, each path the core gives one by with
  // the folder's own (Host's `picked`).
  readonly picked?: () => ReadonlyArray<{ readonly at: string; readonly own: string }>;
  readonly testEncoder?: (encoder: string) => Effect.Effect<unknown>;
  readonly encoderNumbers?: Effect.Effect<EncoderNumbers>;
  // The tools Host found on the core's computer, and the command that
  // installs each tool Arroxy can't set up.
  readonly found: () => ReadonlyArray<FoundTool>;
  // What a download that gets no answer is offered of the route (Host's).
  readonly routeOffers?: () => RouteOffers;
  readonly installs: () => ReadonlyArray<InstallCommand>;
  // Host's notices on the core's record: the tools list refused or stale,
  // each tool only a person can get past, and What's new;
  // and a client's Dismiss of them, which answers whether one went.
  // `audience`: who reads them, which decides the asks only a person's
  // client is shown.
  readonly notices: (audience: Audience) => Effect.Effect<ReadonlyArray<HostNotice>>;
  // What an add's report tells this kind of client of what Arroxy is for (Host's).
  readonly termsTold?: (client: string) => Effect.Effect<ReadonlyArray<HostNotice>>;
  // The running version's release notes, the way back to What's new.
  readonly releaseNotes: { readonly version: string; readonly page: string };
  // The notes a person has not been told (release-notes.ts, `unreadNotes`),
  // worded in the language whose catalog fits the one asked, which the
  // `notes` record carries with the name of that language; `offered`, what
  // the update the core offers brings.
  readonly notes: (
    language?: string,
    readOffered?: boolean,
  ) => Effect.Effect<{
    readonly language: string;
    readonly releases: ReadonlyArray<ReleaseNotes>;
    readonly offered?: typeof NotesRecord.strict.Type.offered;
  }>;
  readonly dismiss: (
    ids: ReadonlyArray<string>,
    dryRun: boolean,
    by: Audience,
  ) => Effect.Effect<boolean>;
  // The day's tip, which features were used and that a tip was shown (tips.ts).
  readonly tips?: Pick<Tips, "due" | "used" | "shown"> | undefined;
  // Told of each call answered and each watch opened, which the tips and usage
  // reports count as use where it is (uses.ts).
  readonly called?: (c: Call) => Effect.Effect<void>;
  // Host's part of the diagnostics record, and how it leaves out
  // who the person is.
  readonly diagnostics: Effect.Effect<{
    readonly platform: {
      readonly os: string;
      readonly release: string;
      readonly arch: string;
      readonly runtime: string;
    };
    readonly setups: ReadonlyArray<SetupLine>;
    readonly imported?: (typeof DiagnosticsRecord.strict.Type)["imported"];
  }>;
  readonly redact: <T>(v: T) => T;
  // Feedback to the maintainers; absent where the core has no address
  // for it, which makes the `feedback` and `vote` refs absent.
  readonly feedback?: Feedback;
  // Votes (votes.ts); unless given, over `feedback`, with Arroxy's languages.
  readonly votes?: Votes;
  // Going back to old Arroxy's steps for this install (go-back.ts), and
  // whether it starts at login; undefined where old Arroxy wasn't found,
  // which makes the `rollback` ref absent.
  readonly goBack?: Effect.Effect<
    { readonly steps: ReadonlyArray<GoBackStep>; readonly startsAtLogin: boolean } | undefined
  >;
  // The import's question after old Arroxy (Host's): whether it is open,
  // what it shows, and its answer.  Absent, the `import` ref is absent.
  readonly upgradeImport?: {
    readonly state: Effect.Effect<"not_asked" | "asking" | "answered">;
    readonly question: Effect.Effect<ImportQuestion | undefined>;
    readonly answer: (
      ticked: ImportTicked,
      beside: ReadonlyArray<string>,
      own: boolean,
      by: string,
    ) => Effect.Effect<ImportOutcome>;
    readonly signInsCopied: (
      failed?: typeof ImportFailed.strict.Type,
      spared?: ReadonlyArray<string>,
    ) => Effect.Effect<boolean>;
    // Reset Arroxy takes `part`: what was still to come over of it stays behind.
    readonly leave: (part: typeof ResetPart.strict.Type) => Effect.Effect<void>;
    // Old downloads are being brought over right now, beside the answer.
    readonly bringing: () => boolean;
  };
  // The newer Arroxy Host's update check found, and how this install takes it.
  readonly update: () => AppUpdate | undefined;
  // The servers the person uses in Arroxy by now (servers.ts), on Windows
  // alone, which signs in to a server at a look at its address.
  readonly serversUsed?: Effect.Effect<ReadonlySet<string>>;
  // This core runs on a server, which it never puts to sleep (whenDone.ts).
  readonly server?: boolean;
  // Absent while their area is off: a magnet link is then one of those not taken.
  readonly fetchTorrent?: (client: string) => FetchTorrent;
  // Which torrents download now (`running`), how many with those that wait to, and
  // whether the computer stays awake for any; absent while their area is off.
  readonly torrents?: () => {
    readonly running: ReadonlyArray<string>;
    readonly downloading: number;
    readonly awake: boolean;
  };
  // How many torrents a way of sharing ends the sharing of as the settings' becomes that.
  readonly sharingEnds?: (value: unknown) => Effect.Effect<number, unknown>;
  // What its latest look found while no newer release is offered (`checked`).
  readonly updateCheck?: () => UpdateCheckState | undefined;
  // When that look ended (`lookedAt`), and one asked for (`lookNow`), absent
  // for an install that reads no feed.
  readonly updateLookedAt?: () => Micros | undefined;
  readonly lookForUpdate?: ((dryRun: boolean) => Effect.Effect<LookStart>) | undefined;
  // Its download (see docs/adr/0011-every-request-on-the-users-route.md): where it stands, Install of a version, and its stop.
  readonly updateState?: () => UpdateState;
  readonly installUpdate?: (
    version: string,
    dryRun: boolean,
    take?: Take,
  ) => Effect.Effect<InstallStart>;
  // This is Windows' portable version, which never updates itself.
  readonly portable?: boolean;
  readonly cancelUpdate?: Effect.Effect<void>;
  // Host's own downloads move to the new route, as running steps do.
  readonly routeChanged: Effect.Effect<void>;
  // Any setting changed: the modules that read settings take them again.
  readonly settingsChanged: Effect.Effect<void>;
  // The setting `library.look_in` changed (Library's `lookInChanged`).
  readonly lookInChanged?: Effect.Effect<void>;
  // A device's look was picked (Host's `lookPicked`).
  readonly lookPicked?: Effect.Effect<void>;
  // The `browser` or `cookies_file` setting moved where a sign-in comes from.
  readonly signInSourceChanged: Effect.Effect<void>;
  // An item's thumbnail, from Sites' cache or fetched on the route (see docs/adr/0011-every-request-on-the-users-route.md).
  readonly thumbnail: (item: ItemKey) => Effect.Effect<ThumbnailAnswer>;
  // What a site shows at an address, read by Sites' reader, its titles in the
  // language `titles`; the token is the one a page's answer gave for the rows
  // after it, and `limit` the most rows the answer gives.
  readonly page: (
    address: string,
    titles: string,
    token?: string,
    only?: "recognize",
    limit?: number,
  ) => Effect.Effect<PageAnswer>;
  // A video's comments, read by Sites' reader in `sort`'s order; the token
  // is the one an answer gave for the comments after it, and `limit` the
  // most comments the answer gives.
  readonly comments: (
    address: string,
    sort: CommentSort,
    after?: string,
    limit?: number,
  ) => Effect.Effect<CommentsAnswer>;
  // What a site's search box suggests for the words typed so far.
  readonly suggestions: (site: string, words: string) => Effect.Effect<SuggestionsAnswer>;
  // The newest videos of the channels a person follows, from Sites' cache of
  // each, refreshed as `refresh` says (`feed.ts`).
  readonly feed: (
    channels: ReadonlyArray<Channel>,
    refresh: Refresh,
    reader: FeedReaderOf,
  ) => Effect.Effect<Feed, unknown>;
  // When a followed channel's newest video was put up, as the feed's cache
  // has it, for its record.
  readonly newestUpload: (item: ItemKey) => Effect.Effect<Micros | undefined>;
  // Library's results: each one's record, the ones a `where` names, a
  // page of them, the ones a change touches, and removing one; and their
  // transcripts' hits and passages, and their descriptions.
  readonly results: Pick<
    Library,
    | "resultRecord"
    | "lyricsText"
    | "selectResults"
    | "pageResults"
    | "groupResults"
    | "transcriptHits"
    | "described"
    | "description"
    | "passages"
    | "itemsSaid"
    | "itemsBegin"
    | "itemsRead"
    | "saveTranscript"
    | "resultsTouchedBy"
    | "removeResult"
    | "removing"
    | "mainFile"
    | "locate"
    | "hadItems"
    | "trashes"
    | "forget"
    | "forgets"
  >;
  // Reads a record as one view of the database (db.ts, `snapshot`).
  readonly snapshot: <A, E, R>(read: Effect.Effect<A, E, R>) => Effect.Effect<A, unknown, R>;
}) => {
  // What the off areas own, which the core refuses in a call and leaves
  // out of every answer (areas.ts).
  const offParts = partsOff(deps.off ?? []);
  const laterParts = laterOff(deps.off ?? []);
  // The answer of a read: one record the contract refuses fails no other
  // (ARCHITECTURE.md, Contract and handshake).  A report of a write, or of
  // what one would do, leaves whole or fails (`encode`).
  const readAnswer = (def: Def, answer: Obj) =>
    encode(def, answer).pipe(
      Effect.catchDefect((e) => {
        const fit = deps.unfit === undefined ? undefined : fitted(answer, deps.unfit);
        return fit === undefined ? Effect.die(e) : encode(def, fit);
      }),
    );
  // Whether a record is too long to send at all, which the daemon's log says.
  const unsendable = (record: Obj, length = lengthOf(record)) => {
    if (length <= LONGEST_RECORD) return false;
    deps.unfit?.({ ...leftOutOf(record), whole: ["its length"] });
    return true;
  };
  const servedChoices = Object.keys(choiceMessages).filter((k) => !offParts.choices.has(k));
  const { tasks, settings, hub, startId } = deps;
  const votes =
    deps.votes ??
    makeVotes({
      feedback: () => deps.feedback,
      hub,
      devicesChanged: Effect.suspend(() => settings.votesChanged),
    });
  // Whether a tool or the app's update is being fetched right now.  One held or
  // tried again now and then may never arrive, and a download that waits for
  // its tool counts by itself.
  const settingUp = (tools: ReturnType<typeof deps.tools>, update: UpdateState | undefined) =>
    (update?.phase === "downloading" && update.hold === undefined) ||
    tools.some((t) => t.progress !== undefined);
  // Sleep when done (whenDone.ts).  What a write leaves for after its
  // answer's check, such as a removal's trashing or an import, and a Reset
  // Arroxy a start finishes run inside `busy`, which counts as going on.  Old
  // downloads come over beside the import's answer, so Host says while they do.
  let filing = 0;
  const busy = <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => filing++),
      () => self,
      () => Effect.sync(() => filing--),
    );
  const whenDone = makeWhenDone({
    server: deps.server === true,
    hub,
    outlook: () => ({
      tasks: tasks.dues(),
      setup: settingUp(deps.tools(), deps.updateState?.()),
      files: filing > 0 || deps.upgradeImport?.bringing() === true,
      texts: theirs?.busy() === true,
      torrents: deps.torrents?.() ?? { downloading: 0, awake: false },
    }),
  });
  // Sleep when done's offer: Don't sleep while it is on, else itself where
  // the app can act on it.
  const whenDoneActions = (v: WhenDoneView) => {
    if (v.whenDoneUnavailable !== undefined) return [];
    const code = v.whenDone === undefined ? "sleep_when_done" : "dont_sleep";
    return [
      {
        code,
        message: actions[code].message,
        call: {
          _tag: "edit",
          batch: [
            {
              ref: { _tag: "queue" },
              patch: { whenDone: v.whenDone === undefined ? "sleep" : null },
            },
          ],
        },
      },
    ];
  };
  // Whether the daemon is stopping (`stopping` below), which the queue's
  // record says and which ends every watch.
  let stopping = false;
  const stopped = Deferred.makeUnsafe<void>();
  // Clients' writes: how many run, how many times one began, ended or told the
  // last of its tasks, and what the next such time ends, every watch's long
  // rest (`restAfter`).
  const pressed = { running: 0, seen: 0, next: Deferred.makeUnsafe<void>() };
  const turned = () => {
    pressed.seen++;
    const was = pressed.next;
    // First, as those it wakes run at once and may wait for the next.
    pressed.next = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(was, Exit.void);
  };
  // Done once no client's write runs.
  const noneWriting: Effect.Effect<void> = Effect.suspend(() =>
    pressed.running === 0 ? Effect.void : Effect.andThen(Deferred.await(pressed.next), noneWriting),
  );
  // A write of many tasks answers before it has told of them all, and what it
  // tells last is as much what its person waits to see.
  // It holds the rest back only while an edit holds `writes`, never for what an
  // edit left for after, which may wait for a person's answer.
  tasks.whenInLine(
    turned,
    Effect.suspend(() => writes.withPermits(1)(Effect.void)),
  );
  const writing = <A, E, R>(write: Effect.Effect<A, E, R>) => {
    const count = (by: 1 | -1) =>
      Effect.sync(() => {
        pressed.running += by;
        turned();
      });
    return Effect.acquireUseRelease(
      count(1),
      () => write,
      () => count(-1),
    );
  };
  // The few tasks clients' last writes reached, numbered as they were written:
  // a watch sends them before the rest of a batch.  Why: a Resume of the
  // queue moves every task there is, whose records take a watch many seconds
  // to read, and whoever then pauses five of them waits to see those five.
  // Of one that reached more than a few, as a playlist's own Pause does, the
  // rows of the lists above them, which show it for all.
  const wrote: { count: number; last: ReadonlyArray<{ readonly n: number; readonly id: string }> } =
    { count: 0, last: [] };
  const wroteTasks = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const few = ids.length > AHEAD ? yield* tasks.listsOver(ids) : ids;
      if (few.length > AHEAD) return;
      wrote.last = [...wrote.last, ...few.map((id) => ({ n: ++wrote.count, id }))].slice(
        -4 * AHEAD,
      );
    });
  // What a write reached, by its report: its call may name them by a set, such
  // as the reach of an action.
  const reached = (r: { readonly dryRun: boolean; readonly results: ReadonlyArray<Obj> }) =>
    r.dryRun
      ? []
      : r.results.flatMap((x) => {
          const { tasks } = x["reach"] as { readonly tasks: { readonly of: Obj } };
          return ((tasks.of["where"] as Obj | undefined)?.["ids"] ?? []) as ReadonlyArray<string>;
        });

  const absent = (ref: Obj, what: string) => ({
    _tag: "absent",
    ref,
    message: `No such ${what}`,
    nearest: [],
  });

  // A result's record, its actions that remake the file unavailable while a
  // remake of it hasn't ended (`being_made`): the core refuses a second
  // remake of the same file (`remake_underway`), so this only tells a client
  // not to offer it.
  // Beside it, how the getting of its transcript or subtitles goes, and its
  // Stop in the place of the actions that start it, which only Tasks knows.
  const resultRecord = (id: string) =>
    Effect.gen(function* () {
      const kept = yield* deps.results.resultRecord(id);
      if (kept === undefined) return undefined;
      const rec = theirs === undefined ? kept : theirs.onResult(kept);
      const inPlace = (a: (typeof rec.actions)[number]) =>
        "outcome" in a && a.outcome === "in_place";
      const busy = rec.actions.some(inPlace) ? yield* tasks.remaking(id) : undefined;
      const going = yield* tasks.transcript.going(id);
      if (busy === undefined && going === undefined) return rec;
      return {
        ...rec,
        ...(going === undefined ? {} : { transcriptGetting: going }),
        actions: [
          ...(going === undefined
            ? []
            : [
                {
                  code: "stop_text" as const,
                  message: actions.stop_text.message,
                  call: { _tag: "edit", batch: [{ ref: rec.ref, patch: { transcript: "stop" } }] },
                },
              ]),
          ...rec.actions
            .filter(
              (a) =>
                going === undefined || (a.code !== "get_transcript" && a.code !== "get_subtitles"),
            )
            .map((a) =>
              busy !== undefined && inPlace(a) && !("unavailable" in a)
                ? { ...a, unavailable: "being_made" as const }
                : a,
            ),
        ],
      };
    });

  // Every record is read in one snapshot: built from many queries, one read
  // across a write would mix the two, as a list's question whose row
  // predates a List more while its rows follow it reads as pending.
  const recordOf = (ref: Watched, withOffer: boolean, session: Session) =>
    viewed(ref, readRecord(ref, withOffer, session));
  // `read` of `of` in one snapshot.  A read of items has what their lists
  // hold counted first, since a snapshot writes nothing, unless the Library
  // is off, where no client is told of it.
  const viewed = <A, E, R>(of: Obj, read: Effect.Effect<A, E, R>) =>
    of["_tag"] === "item" && deps.off?.includes("library") !== true
      ? Effect.andThen(tasks.entries.countDue, deps.snapshot(read))
      : deps.snapshot(read);
  // The view a snapshot's read runs at, which a record of a watch says it was read at.
  const viewNow = Effect.flatMap(viewOf, (v) =>
    v === undefined
      ? Effect.die(new Error("a record was read outside a snapshot"))
      : Effect.succeed(v),
  );
  // A record with the view it was read at, as a watch sends it.
  // `fields`: those it will be cut to, so that what costs most can be left out.
  const recordViewed = (ref: Watched, session: Session, fields?: ReadonlyArray<string>) =>
    viewed(
      ref,
      Effect.gen(function* () {
        const view = yield* viewNow;
        const record = yield* ref._tag === "queue"
          ? queueRecord(session, counts(fields))
          : readRecord(ref, false, session);
        return record === undefined ? undefined : { record, view };
      }),
    );
  // Texts and answers: every record, intent and offer of theirs goes through here.
  const theirs =
    deps.parts === undefined
      ? undefined
      : makeOwnedFront({
          parts: deps.parts,
          skip: ({ code, params, count }, path, of) =>
            skipEntry(code, params, path, count ?? 1, of),
          noReach,
          taskIds: (ref) => tasks.textTasksOf(ref as never),
          things: (where) => tasks.entries.items.keys(where as ItemWhere),
          firstLanguage: Effect.map(
            settings.read("your_languages"),
            (r) => (r.value as ReadonlyArray<string> | undefined)?.[0],
          ),
        });
  /** Whether it is an AI agent's: a person's own command line is theirs. */
  const isAgents = (session: Session) => session.client === "mcp";
  const theirRecord = (ref: Obj, whole: boolean, session: Session) =>
    isOwned(ref["_tag"])
      ? (theirs?.record(ref["_tag"], theirs.keyOf(ref["_tag"], ref), whole, isAgents(session)) ??
        Effect.succeed(undefined))
      : Effect.succeed(undefined);
  // Does what `item` asks of them, once `writes` is let go.  A language a
  // person names joins theirs, though the text was there in it already.
  const writeTheirs = (
    item: Item,
    removing: boolean,
    dryRun: boolean,
    own: boolean,
    session: Session,
  ) =>
    Effect.gen(function* () {
      if (theirs === undefined)
        return {
          ref: item.ref,
          outcome: "refused",
          changed: [],
          skipped: [skipEntry("not_built", {}, undefined, 1, item.ref)],
          reach: noReach,
          notices: [],
        } as Obj;
      const agent = isAgents(session);
      // A record of the front's own that the write names as it was then.
      const of = item.ref;
      const stands =
        item.revision === undefined ||
        of["where"] !== undefined ||
        !["result", "item", "task"].includes(String(of["_tag"]))
          ? undefined
          : yield* readRecord(of as Watched, false, session);
      const report = yield* theirs.write(
        item,
        removing,
        { session: session.id ?? "", client: session.client, agent, here: own },
        dryRun,
        stands !== undefined && stands["revision"] !== item.revision,
      );
      const told = theirs.languageNamed(item);
      const named = told === undefined ? undefined : languageTag(told);
      if (named === undefined || dryRun || agent || report["outcome"] === "refused") return report;
      const { value, revision } = yield* settings.read("your_languages");
      const theirOwn = (value ?? []) as ReadonlyArray<string>;
      if (!theirOwn.includes(named))
        yield* settings.write(
          [
            {
              ref: { _tag: "setting", key: "your_languages" },
              patch: { value: [...theirOwn, named] },
              // What the person changed meanwhile stands.
              revision: String(revision),
            },
          ],
          {
            dryRun: false,
            atomic: false,
            who: { device: session.device, client: session.client },
            at: yield* now,
          },
        );
      return report;
    });
  // What each of a folder's acts is offered as, in the order they show.
  const folderActs = {
    sync: { code: "sync_folder", patch: { sync: true } },
    stopSync: { code: "stop_sync", patch: { stopSync: true } },
    forgetNotFound: { code: "forget_not_found", patch: { forgetNotFound: true } },
    readAgain: { code: "read_again", patch: { readAgain: true } },
    remove: { code: "remove_folder", patch: undefined },
  } as const satisfies Readonly<
    Record<FolderAct, { readonly code: string; readonly patch: Obj | undefined }>
  >;
  // A folder of the person's own as its record says it.
  const asFolder = (f: Folder): Obj => {
    const ref = { _tag: "own_folder", id: f.id };
    const { trouble } = f;
    const record = {
      _tag: "own_folder",
      ref,
      message: path.basename(f.path) || f.path,
      notices: [],
      actions: [
        ...f.can.map((act) => {
          const { code, patch } = folderActs[act];
          return {
            code,
            message: actions[code].message,
            call:
              patch === undefined
                ? { _tag: "remove", batch: [{ ref }] }
                : { _tag: "edit", batch: [{ ref, patch }] },
          };
        }),
        ...(f.mayBeCourse
          ? [
              {
                code: "make_course",
                message: actions.make_course.message,
                call: { _tag: "edit", batch: [{ ref, patch: { course: { path: "", is: true } } }] },
              },
            ]
          : []),
      ],
      path: f.path,
      driveAway: f.driveAway,
      state: f.state !== "syncing" ? f.state : f.looking ? "looking" : "reading",
      ...(f.synced === undefined ? {} : { synced: rfc3339(f.synced) }),
      lastSync: f.counts,
      files: f.files,
      toRead: f.toRead,
      subtitlesToRead: f.subtitlesToRead,
      notFound: f.notFound,
      unreadable: f.unreadable,
      ...(trouble === undefined ? {} : { trouble }),
      ...(f.courses.length === 0 ? {} : { courses: f.courses }),
    };
    const digest = createHash("sha256").update(JSON.stringify(record)).digest("hex");
    return { ...record, revision: digest.slice(0, 16) };
  };
  const folderRecord = (id: string) =>
    Effect.map(deps.folders?.folder(id) ?? Effect.succeed(undefined), (f) =>
      f === undefined ? undefined : asFolder(f),
    );
  const foldersIn = (where: Obj) =>
    Effect.map(deps.folders?.folders ?? Effect.succeed([]), (fs) => {
      const named = where["ids"] as ReadonlyArray<string> | undefined;
      return named === undefined ? fs : fs.filter((f) => named.includes(f.id));
    });
  // Every site a link can be from has a gate, open where nothing asked it.
  const gateRecord = (word: string) =>
    Effect.gen(function* () {
      const site = settings.siteKeyOf(word);
      const of = yield* settings.siteRecord(site);
      const gate =
        of === undefined ? undefined : yield* deps.gates?.gate(site) ?? Effect.succeed(undefined);
      if (of === undefined || gate === undefined) return undefined;
      const now_ = gate.connections.find((c) => c.current)!;
      const all = now_.closed;
      const part = now_.closedAccounts.length > 0 || now_.extrasClosed !== undefined;
      const waits = gate.waiting === 0 ? "" : `; ${gate.waiting} waiting`;
      return {
        _tag: "gate",
        ref: { _tag: "gate", site },
        // Of a person's own limits there, all of it that is theirs to write.
        revision: String(deps.gates?.limitsChanged(site) ?? 0),
        message:
          (all?.tries !== undefined
            ? "closed; one download tries it"
            : all !== undefined
              ? "closed"
              : part
                ? "closed to some"
                : "open") + waits,
        notices: [],
        actions: [],
        ...gate,
      } satisfies Obj;
    });
  // What a site answered one request, as its history says it.
  const answerRecord = (
    site: string,
    a: Effect.Success<ReturnType<Sites["history"]>>[number],
  ): Obj => ({
    _tag: "site_answer",
    ref: { _tag: "site_answer", site, id: String(a.id) },
    revision: "1", // only its download's removal changes it
    message: "What a site answered one request",
    notices: [],
    actions: [],
    at: rfc3339(a.at),
    answer: a.answer,
    ...(a.until === undefined ? {} : { until: rfc3339(a.until) }),
    ...(a.named ? { named: true } : {}),
    route: a.route,
    account: a.account,
    ...(a.kind === "play" || a.kind === "page" ? {} : { kind: a.kind }),
    ...(a.downloader === undefined ? {} : { downloader: a.downloader }),
    ...(a.task === undefined ? {} : { task: a.task }),
  });
  // Those something is closed at, under way or waiting, or with `every` all
  // Arroxy knows or has asked, or the ones named.
  const gatesIn = (where: Obj) =>
    Effect.gen(function* () {
      const named = where["sites"] as ReadonlyArray<string> | undefined;
      const sites =
        named === undefined
          ? [
              ...new Set([
                ...(deps.gates?.gates() ?? []),
                ...(where["every"] === true
                  ? [
                      ...(deps.gates?.known ?? []),
                      ...(deps.gates?.limitsSet() ?? []).map((l) => l.site),
                      ...(yield* deps.signIns.siteKeys),
                    ]
                  : []),
              ]),
            ].toSorted()
          : [...new Set(named.map((s) => settings.siteKeyOf(s)))];
      const closed = where["closed"] as boolean | undefined;
      if (closed === undefined) return sites;
      return yield* Effect.filter(sites, (site) =>
        Effect.map(
          gateRecord(site),
          (r) =>
            r !== undefined &&
            closed ===
              r.connections.some(
                (c) =>
                  c.current &&
                  (c.closed !== undefined ||
                    c.extrasClosed !== undefined ||
                    c.closedAccounts.length > 0),
              ),
        ),
      );
    });
  // The command that makes that change, for the person to run: `then`, the
  // numbers that would hold after it.
  const limitsCommand = (
    site: string,
    account: string | undefined,
    to: LimitsPatch | null,
    then: AllLimits,
  ) => [
    "arroxy",
    "limits",
    to === null ? "reset" : "set",
    site,
    ...(account === undefined ? [] : ["--account", account]),
    ...(to?.atOnce === undefined ? [] : ["--at-once", String(then.atOnce)]),
    ...(to?.pause === undefined ? [] : ["--pause", String(then.pause / 1000)]),
    ...(to?.hour === undefined ? [] : ["--hour", String(then.hour)]),
  ];
  // Changes a person's own limits of a site, as `x` says.
  const writeLimits = (
    x: Extract<Planned, { _tag: "limits" }>,
    dryRun: boolean,
    session: Session,
  ) =>
    Effect.gen(function* () {
      const { item, site, account, to } = x;
      const patch = item.patch as Obj;
      const report = (outcome: string, changed: ReadonlyArray<Path>, skipped = x.skips) => ({
        ref: item.ref,
        outcome,
        revision: String(gates.limitsChanged(site)),
        changed,
        skipped,
        reach: noReach,
        notices: [],
      });
      const no = (code: keyof typeof skips, params: Obj = {}, at?: Path) =>
        report("refused", [], [skipEntry(code, params, at, 1, item.ref)]);
      const gates = deps.gates!;
      const before = yield* gateRecord(site);
      if (before === undefined) return no("not_found");
      if (account !== undefined && !gates.knowsAccount(site, account))
        return no("not_found", {}, ["patch", "account"]);
      if (item.revision !== undefined && item.revision !== before.revision)
        return no("changed_since");
      const then = gates.limitsWith(site, account, to);
      if (
        session.client === "mcp" &&
        patch["limitsOk"] !== true &&
        asksMore(then, gates.limitsWith(site, account, {}))
      )
        return no("limits_unconfirmed", {
          site,
          account: account !== undefined,
          command: commandLine(limitsCommand(site, account, to, then)),
        });
      // By what is stored, never by what holds: a number of theirs may be the
      // same as Arroxy's.
      const mine = gates.ownLimits(site, account);
      const changed = limitNames.filter((k) => {
        const next = to === null ? null : to[k];
        return next !== undefined && (next ?? undefined) !== mine[k];
      });
      if (changed.length === 0) return report("unchanged", []);
      if (!dryRun) yield* gates.setLimits(site, account, to);
      return report(
        "changed",
        changed.map((k) => ["limits", k]),
      );
    });
  // A report's `forgets`, absent where nothing goes for good.
  const forgetsOf = (n: Forgets, too?: ForgetsToo): Obj => {
    const more = Object.entries(too ?? {}).filter(([, f]) => f !== undefined && forgetsAny(f));
    return !forgetsAny(n) && more.length === 0
      ? {}
      : { forgets: { ...n, ...Object.fromEntries(more) } };
  };
  // Adds, syncs, stops or takes out a folder, as `x` says.
  const writeFolder = (x: Extract<Planned, { _tag: "own_folder" }>, dryRun: boolean) =>
    Effect.gen(function* () {
      const { item, id, act } = x;
      const report = (outcome: string, changed: ReadonlyArray<Path>, skipped = x.skips) => ({
        ref: item.ref,
        outcome,
        changed,
        skipped,
        reach: noReach,
        notices: [],
      });
      const no = (code: keyof typeof skips, params: Obj = {}, of = item.ref) =>
        report("refused", [], [skipEntry(code, params, undefined, 1, of)]);
      const folders = deps.folders;
      if (folders === undefined) return no("not_built");
      if (act._tag === "add") {
        const r = yield* folders.add(act.path, dryRun);
        // Of no folder there is: a skip can't name one still to be made.
        if (r._tag === "unreadable" || r._tag === "absent" || r._tag === "of_arroxys")
          return no(
            `folder_${r._tag}`,
            { path: act.path },
            {
              _tag: "own_folder",
              where: { ids: [] },
            },
          );
        const f = yield* folders.folder(r.folder);
        if (r._tag !== "added")
          return no(
            `folder_${r._tag}`,
            { path: f?.path ?? act.path },
            { _tag: "own_folder", id: r.folder },
          );
        return {
          ...report("changed", [["path"]]),
          ...(dryRun ? {} : { ref: { _tag: "own_folder", id: r.folder } }),
        };
      }
      if (act._tag === "course") {
        const did = yield* folders.course(id, act.path, act.is, dryRun);
        if (did === undefined) return no("not_found");
        return did ? report("changed", [["courses"]]) : report("unchanged", []);
      }
      // Before the act, after which nobody can tell.
      const forgets =
        act._tag === "remove" || act._tag === "forgetNotFound"
          ? forgetsOf(yield* folders.forgets(id, act._tag))
          : {};
      const did = yield* folders.act(id, act._tag, dryRun);
      if (did === undefined) return no("not_found");
      if (act._tag === "remove") return { ...report("removed", []), ...forgets };
      return did
        ? {
            ...report("changed", [[act._tag === "forgetNotFound" ? "notFound" : "state"]]),
            ...forgets,
          }
        : report("unchanged", []);
    });
  const readRecord = (
    ref: Watched,
    withOffer: boolean,
    session: Session,
  ): Effect.Effect<Obj | undefined, unknown> => {
    switch (ref._tag) {
      case "task":
        return tasks.taskRecord(ref.id, withOffer);
      case "add":
        return tasks.addRecord(ref.key, withOffer);
      case "signin":
        return deps.signIns.record(ref.site);
      case "queue":
        return queueRecord(session);
      case "vote":
        return voteRecord;
      case "device":
        return settings.deviceRecord(ref.id, session.device);
      case "own_folder":
        return folderRecord(ref.id);
      case "text_model":
      case "ai_service":
      case "ai_chat":
      case "ai_answer":
      case "torrent":
      case "torrent_category":
        return theirRecord(ref, false, session);
      case "gate":
        return gateRecord(ref.site);
      case "site":
        return settings.siteRecord(ref.site);
      case "setting":
        return isSettingKey(ref.key) ? settings.settingRecord(ref.key) : Effect.succeed(undefined);
      case "profile":
        return profileRecord(ref.key);
      case "profile_group":
        return settings.groupRecord(ref.key);
      case "defaults":
        return settings.defaultsRecord(ref.libraryType, session.device);
      case "listed":
        return Effect.map(tasks.listed.records(ref.walk, [ref.entry]), (rs) => rs[0]);
      case "result":
        return resultRecord(ref.id);
      case "entry":
        return tasks.entries.entryRecord(ref.at.id, ref.add === undefined ? undefined : [ref.add]);
      case "item":
        return itemRecord({ site: ref.site, id: ref.id });
    }
  };
  // A tool's Set up again, on its notice: forgets its failures and sets it
  // up again, which releases every step waiting on it.
  const retryToolAction = (tool: string, revision: string) => ({
    code: "retry_tool",
    params: { tool },
    message: english(actions.retry_tool, { tool }),
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch: { retryTool: tool }, revision }],
    },
  });
  // The update's actions (see docs/adr/0011-every-request-on-the-users-route.md): Install downloads the offered version
  // and Stop ends that download, on the queue; once it is down, Restart to
  // update, which only the app on the core's own computer carries out
  // (`ownComputerOnly`).
  const updateActions = (u: AppUpdate, st: UpdateState, revision: string) => {
    if (u.how.code !== "from_app" && u.portable === undefined) return [];
    const edit = (patch: Obj) => ({
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch, revision }],
    });
    const offer = (code: "update" | "switch_to_installed" | "download_new_file", patch: Obj) => ({
      code,
      params: { version: u.version },
      message: actions[code].message,
      call: edit(patch),
    });
    // The portable version is never offered an update, only its two ways out.
    const toInstalled = offer("switch_to_installed", { switchToInstalled: u.version });
    const newFile = u.portable?.includes("file")
      ? [offer("download_new_file", { newFile: u.version })]
      : [];
    if (st.phase === "downloading")
      return [
        {
          code: "cancel_update",
          message: actions.cancel_update.message,
          call: edit({ update: null }),
        },
      ];
    if (st.phase === "offered")
      return u.portable === undefined
        ? [offer("update", { update: u.version })]
        : [toInstalled, ...newFile];
    // The other way stays open to a person who changes their mind.
    if (st.phase === "saved") return [showFolderAction(st.file), toInstalled];
    // Downloaded: Install has nothing left to do.
    const params = { version: u.version, file: st.file, size: st.size, sha512: st.sha512 };
    const restart = u.portable === undefined ? "restart_to_update" : "restart_to_install";
    return [{ code: restart, params, message: actions[restart].message }, ...newFile];
  };
  // The update's view on the queue's record.
  const updateView = (u: AppUpdate, st: UpdateState) => ({
    ...offerOf(u),
    page: releaseNotesPage(u.version),
    state: st.phase,
    ...(st.phase === "downloading"
      ? { progress: { done: st.done, total: st.total, unit: "bytes" } }
      : {}),
    ...(st.phase === "downloading" && st.hold !== undefined ? { hold: holdView(st.hold) } : {}),
  });
  const offeredState: UpdateState = { phase: "offered" };
  // The last Install's download ended without a checked copy: every client
  // says so, until the next Install, a newer version or the core's next start; the queue's `update` tries again.
  // It stands in for the offer's notice, so while that one isn't dismissed it
  // carries its Dismiss (`offer`, its id); what failed stays said after it.
  const updateNotDownloaded = (
    version: string,
    failed: { readonly why: NotDownloaded; readonly at: number },
    retry: ReadonlyArray<unknown>,
    offer: string | undefined,
  ) => {
    const params = { version, why: failed.why };
    return {
      id: `update_not_downloaded:${version}`,
      code: "update_not_downloaded",
      params,
      message: english(notices.update_not_downloaded, params),
      cause: notices.update_not_downloaded.cause,
      at: rfc3339(failed.at),
      actions: [
        ...retry,
        ...(offer === undefined
          ? []
          : [{ code: "dismiss", message: actions.dismiss.message, call: dismissCall(offer) }]),
      ],
    };
  };
  // A folder only the person's own computer can show, so it has no call.
  // A setting a person may need to change, which the app opens in
  // Settings and other clients name, so it has no call.
  const showSettingAction = (setting: string) => ({
    code: "show_setting",
    params: { setting },
    message: english(actions.show_setting, { setting }),
  });
  const showFolderAction = (folder: string) => ({
    code: "show_folder",
    params: { path: folder },
    message: english(actions.show_folder, { path: folder }),
  });
  // A version's release notes, which only a client shows, so it has no call.
  const releaseNotesAction = (params: { readonly version: string; readonly page: string }) => ({
    code: "release_notes",
    params,
    message: english(actions.release_notes, params),
  });
  // The import's question: its Preview, which only a client opens, and
  // Start fresh, which answers it with nothing ticked.
  const previewImportAction = () => ({
    code: "preview_import",
    message: actions.preview_import.message,
  });
  // `signIns`: the question lists Explore's sign-ins, which everything
  // brings only when they are named beside it.
  const bringOverEverythingAction = (signIns: boolean) => ({
    code: "bring_over_everything",
    message: actions.bring_over_everything.message,
    call: {
      _tag: "edit",
      batch: [
        {
          ref: { _tag: "import" },
          patch: { everything: true, ...(signIns ? { groups: [SIGN_INS] } : {}) },
        },
      ],
    },
  });
  // Nothing ticked: Start fresh, or to the second question Leave it behind.
  const bringNothingAction = (second: boolean) => {
    const code = second ? "leave_behind" : "start_fresh";
    return {
      code,
      message: actions[code].message,
      call: {
        _tag: "edit",
        batch: [{ ref: { _tag: "import" }, patch: { groups: [], profiles: [] } }],
      },
    };
  };
  // The answers this device may give in one step: none to a question about
  // Explore's sign-ins alone (`only`), which the core's own computer decides.
  const importAnswers = (second: boolean, signIns: boolean | "only", own: boolean) =>
    signIns === "only" && !own
      ? []
      : [bringOverEverythingAction(signIns !== false), bringNothingAction(second)];
  // Choose sites: a browser whose sign-ins came over and no site
  // reads yet; only a client can open its Sign-ins, so it has no call.
  const chooseSitesAction = (params: { readonly browser: string }) => ({
    code: "choose_sites",
    params,
    message: english(actions.choose_sites, params),
  });
  // Aurora for `device`, or, where it was given back, Arroxy's own theme in
  // its place; either way the notice is answered with it.
  const lookAction = (device: string, { id, code: said }: HostNotice) => {
    const [code, patch] =
      said === "aurora_offered"
        ? (["use_aurora", wearAurora] as const)
        : (["use_arroxy_theme", wearOwn] as const);
    return {
      code,
      message: actions[code].message,
      call: {
        _tag: "edit",
        batch: [
          { ref: { _tag: "device", id: device }, patch },
          { ref: { _tag: "queue" }, patch: { dismiss: [id] } },
        ],
      },
    };
  };
  // Who reads a session's notices: a person's client, or an agent's.
  const audienceOf = (session: Session): Audience =>
    isPersonsClient(session.client) ? "person" : "agent";
  // The notice's Not now, and its Dismiss: no revision, a dismiss reaches
  // only its notice, whatever else changed.
  const dismissCall = (id: string) => ({
    _tag: "edit",
    batch: [{ ref: { _tag: "queue" }, patch: { dismiss: [id] } }],
  });
  // Send feedback, which only a client can open (its form), so it has no call.
  const sendFeedbackAction = () => ({
    code: "send_feedback",
    message: actions.send_feedback.message,
  });
  // Show me, for a tip whose feature has a page a client opens, and Got it:
  // both end the tip.
  const tipActions = (id: string, page: HostNotice["page"]) => [
    ...(page === undefined
      ? []
      : [
          {
            code: "show_tip",
            params: { tip: page },
            message: actions.show_tip.message,
            call: dismissCall(id),
          },
        ]),
    { code: "got_it", message: actions.got_it.message, call: dismissCall(id) },
  ];
  // Star on GitHub: the client opens `page` and sends the call, which ends
  // the ask for good.
  const starAction = (page: string, starred: string) => ({
    code: "star_on_github",
    params: { page },
    message: english(actions.star_on_github, { page }),
    call: dismissCall(starred),
  });
  // Host's notices as the core's record carries them to a device, the
  // core's own computer or not (`own`).
  const noticeView = (n: HostNotice, revision: string, own: boolean) => ({
    id: n.id,
    code: n.code,
    ...(Object.keys(n.params).length === 0 ? {} : { params: n.params }),
    message: english(notices[n.code], n.params),
    cause: notices[n.code].cause,
    at: rfc3339(n.at),
    ...(n.needsPerson === true ? { needsPerson: true } : {}),
    ...(n.tool === undefined ? {} : { tool: n.tool }),
    ...(n.noInstall === undefined ? {} : { noInstall: n.noInstall }),
    actions: [
      ...(n.fix === undefined ? [] : [retryToolAction(n.fix.retryTool, revision)]),
      ...(n.show === undefined ? [] : [showFolderAction(n.show)]),
      ...useProxyAction(deps.routeOffers?.(), n.unanswered, actions.use_proxy.message),
      ...(n.showSetting === undefined ? [] : [showSettingAction(n.showSetting)]),
      ...(n.reset === undefined ? [] : [resetToolAction(n.reset)]),
      ...(n.releaseNotes === true ? [releaseNotesAction(deps.releaseNotes)] : []),
      ...(n.offersUpdate === true
        ? ((u) =>
            u === undefined
              ? []
              : updateActions(u, deps.updateState?.() ?? offeredState, revision))(deps.update())
        : []),
      ...(n.importAsk === undefined
        ? []
        : [previewImportAction(), ...importAnswers(n.importAsk.second, n.importAsk.signIns, own)]),
      ...(n.firstStartAsk === undefined ? [] : firstStartActions(n.firstStartAsk)),
      ...(n.chooseSites === undefined ? [] : [chooseSitesAction(n.chooseSites)]),
      ...(n.look === undefined ? [] : [lookAction(n.look.device, n)]),
      ...(n.usageReports === "ask" || n.usageReports === "ask_uses"
        ? [usageReportsAction("allow_usage_reports"), usageReportsAction("decline_usage_reports")]
        : n.usageReports === "notice"
          ? [usageReportsAction("keep_usage_reports"), usageReportsAction("turn_off_usage_reports")]
          : []),
      ...(n.code === "terms_unanswered" ? [understandAction()] : []),
      ...(n.feedbackAsk === true
        ? [
            sendFeedbackAction(),
            { code: "not_now", message: actions.not_now.message, call: dismissCall(n.id) },
          ]
        : []),
      ...(n.starAsk === undefined
        ? []
        : [
            starAction(n.starAsk.page, n.starAsk.starred),
            { code: "not_now", message: actions.not_now.message, call: dismissCall(n.id) },
          ]),
      ...(n.code === "tip" ? tipActions(n.id, n.page) : []),
      ...(n.dismiss === true
        ? [{ code: "dismiss", message: actions.dismiss.message, call: dismissCall(n.id) }]
        : []),
    ],
  });
  // Needs you: the tasks that need a person and the core's own
  // notices that do, counted once here for every client.
  const needsYou = (
    q: { readonly needsPerson: { readonly count: number } },
    told: ReadonlyArray<HostNotice>,
  ) => q.needsPerson.count + told.filter((n) => n.needsPerson === true).length;
  // The queue's view: Tasks' want and counts, with the core's own record.
  // Convert's encoders as the queue lists them, each card's Test again and
  // each changed row's Restore, which writes the table without that row.
  const encoderView = (numbers: EncoderNumbers, revision: string) => {
    const rows = deps.encoders?.() ?? [];
    return {
      rows: rows.map((r) => ({
        encoder: r.encoder,
        codec: r.spec.codec,
        on: r.spec.on,
        test: r.test,
        ...(r.spec.higherIsBetter === true ? { higherIsBetter: true as const } : {}),
        quality: r.spec.quality,
        ...(r.spec.speed === undefined ? {} : { speed: r.spec.speed }),
      })),
      actions: [
        ...rows
          .filter((r) => r.spec.on === "gpu")
          .map((r) => ({
            code: "test_encoder",
            params: { encoder: r.encoder },
            message: actions.test_encoder.message,
            call: {
              _tag: "edit",
              batch: [{ ref: { _tag: "queue" }, patch: { testEncoder: r.encoder }, revision }],
            },
          })),
        ...numbers
          .filter((n) => rows.some((r) => r.encoder === n.encoder))
          .map((n) => ({
            code: "restore_encoder",
            params: { encoder: n.encoder },
            message: actions.restore_encoder.message,
            call: {
              _tag: "edit",
              batch: [{ ref: { _tag: "queue" }, patch: { restoreEncoder: n.encoder } }],
            },
          })),
      ],
    };
  };
  const pickedRows = () => {
    const picked = deps.picked?.() ?? [];
    return picked.length === 0 ? {} : { picked };
  };
  // What the last Get subtitles for several left without some of theirs.
  const incompleteId = "subtitles_incomplete";
  const incompleteView = (last: {
    readonly asked: number;
    readonly at: number;
    readonly count: number;
    readonly inside: boolean;
  }) => {
    const params = { count: last.count, asked: last.asked };
    const again = {
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch: { gettingText: "again" } }],
    };
    return {
      id: incompleteId,
      code: "subtitles_incomplete",
      params,
      message: english(notices.subtitles_incomplete, params),
      cause: notices.subtitles_incomplete.cause,
      at: rfc3339(last.at as Micros),
      actions: [
        {
          code: "text_again",
          message: actions.text_again.message,
          call: again,
          ...deletesMark(again, { againInside: last.inside }),
        },
        { code: "dismiss", message: actions.dismiss.message, call: dismissCall(incompleteId) },
      ],
    };
  };
  // The one Stop of all the text being got (`gettingText`).
  const stopText = {
    code: "stop_text",
    message: actions.stop_text.message,
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch: { gettingText: "stop" } }],
    },
  };
  const lossOf = (
    code: "running" | "getting_text" | "torrents_running",
    params: { readonly count: number; readonly of: Obj },
  ) => ({
    code,
    params,
    message: english(ifStopped[code], params),
    onUpdate: ifStopped[code].fixed?.["onUpdate"] === true,
  });
  // `counted`: false for a read cut to none of `queueCounted`, which then
  // aren't what they say.
  const queueRecord = (session: Session, counted = true) =>
    Effect.flatMap(
      Effect.all([
        counted ? tasks.queueView : Effect.map(tasks.queueBrief, (q) => ({ ...uncounted, ...q })),
        deps.notices(audienceOf(session)),
        Effect.succeed(settings.ownToolActions(deps.found(), deps.installs())),
        deps.encoderNumbers ?? Effect.succeed([] as EncoderNumbers),
        Effect.map(settings.thisDevice, (d) => d === session.device),
        reset?.notices ?? Effect.succeed([]),
        Effect.map(now, whenDone.view),
        tasks.transcript.all,
        tasks.transcript.ended,
        theirs?.onQueue ?? Effect.succeed(undefined),
      ]),
      (read) => {
        const [q, told, , , , ofReset, , , textEnded] = read;
        const reader = audienceOf(session);
        const tips = deps.tips;
        // What the tip gives way to is known once the downloads are counted.
        return Effect.map(
          Effect.all([
            tips === undefined || !counted
              ? Effect.succeed([])
              : tips.due(reader, {
                  needPerson: q.needsPerson.count,
                  notices: [
                    ...[...ofReset, ...told].map((n) => n.code),
                    ...(textEnded === undefined ? [] : [incompleteId]),
                  ],
                  downloads: q.sections.some((g) => g.count > 0),
                  inLine: q.sections.some((g) => g.key.section === "inLine" && g.count > 0),
                }),
            tips?.used(reader) ?? Effect.succeed(undefined),
          ]),
          ([tip, used]) => ({ read, tip, used }),
        );
      },
    ).pipe(
      Effect.map(({ read, tip, used }) => {
        const [
          q,
          core,
          found,
          numbers,
          own,
          ofReset,
          { sleepAt, ...sleep },
          text,
          textEnded,
          making,
        ] = read;
        const told: ReadonlyArray<HostNotice> = [...core, ...tip];
        const enc = deps.encoders === undefined ? undefined : encoderView(numbers, q.revision);
        const need = needsYou(q, told);
        return {
          _tag: "queue",
          ref: { _tag: "queue" },
          revision: q.revision,
          // Paused too when each download left is, by its own button or its
          // add's, as `waiting` says; Downloading only while one does.
          message: `${q.want === "paused" || q.waiting === "paused" ? "Downloads paused" : q.sections.some((g) => g.key.section === "downloading" && g.count > 0) ? "Downloading" : "Nothing downloading"}${
            need === 0 ? "" : `; ${need} need${need === 1 ? "s" : ""} you`
          }`,
          // A tool that can't be set up also offers, on the core's own
          // computer, the command that installs the user's own, on the
          // notice about it.
          notices: [
            ...ofReset.map((n) => ({
              ...n,
              actions: [
                { code: "dismiss", message: actions.dismiss.message, call: dismissCall(n.id) },
              ],
            })),
            ...told
              // The window's old look is this computer's own business.
              .filter((n) => n.look === undefined || own)
              // A download that failed is said by its own notice, with its Install
              // to try again, so the offer's isn't said beside it.
              .filter((n) => {
                const st = deps.updateState?.();
                return (
                  n.code !== "update_available" ||
                  st?.phase !== "offered" ||
                  st.failed === undefined
                );
              })
              .map((n) => {
                const v = noticeView(n, q.revision, own);
                const install = found.filter(
                  (a) => a.code === "install_tool" && a.params.tool === n.tool,
                );
                return install.length === 0 ? v : { ...v, actions: [...v.actions, ...install] };
              }),
            ...(textEnded === undefined ? [] : [incompleteView(textEnded)]),
            ...((u, st) =>
              u !== undefined && st?.phase === "offered" && st.failed !== undefined
                ? [
                    updateNotDownloaded(
                      u.version,
                      st.failed,
                      updateActions(u, st, q.revision),
                      told.find((n) => n.code === "update_available")?.id,
                    ),
                  ]
                : [])(deps.update(), deps.updateState?.()),
          ],
          // The queue's own actions, the running version's What's new, the
          // tools the core found and the app's update; a tool's fixes are on
          // its notice.
          actions: [
            ...q.actions,
            ...(text === undefined ? [] : [stopText]),
            ...(making?.actions ?? []),
            ...whenDoneActions(sleep),
            ...(enc?.actions ?? []),
            releaseNotesAction(deps.releaseNotes),
            ...found.filter((a) => a.code !== "install_tool"),
            ...((u) =>
              u === undefined
                ? []
                : updateActions(u, deps.updateState?.() ?? offeredState, q.revision))(
              deps.update(),
            ),
            // Asked by the page's opening, so of no revision.
            ...(deps.lookForUpdate === undefined
              ? []
              : [
                  {
                    code: "look_for_update",
                    message: actions.look_for_update.message,
                    call: {
                      _tag: "edit",
                      batch: [{ ref: { _tag: "queue" }, patch: { lookForUpdate: true } }],
                    },
                  },
                ]),
          ],
          want: q.want,
          daemon: {
            app: deps.app,
            contract: deps.contract,
            startId,
            state: stopping ? "stopping" : "ready",
          },
          thisDevice: session.device,
          tasks: q.tasks,
          needsPerson: q.needsPerson,
          sections: q.sections,
          needsYou: need,
          ...(q.progress === undefined ? {} : { progress: q.progress }),
          ...(q.unsized === undefined ? {} : { unsized: q.unsized }),
          ...(q.waiting === undefined ? {} : { waiting: q.waiting }),
          troubles: q.troubles,
          tools: deps.tools(),
          ...(enc === undefined ? {} : { encoders: enc.rows }),
          ...pickedRows(),
          ...((u) =>
            u === undefined ? {} : { update: updateView(u, deps.updateState?.() ?? offeredState) })(
            deps.update(),
          ),
          ...(deps.portable === true ? { portable: true } : {}),
          ...((c) => (c === undefined ? {} : { updateCheck: c }))(deps.updateCheck?.()),
          ...((at) => (at === undefined ? {} : { updateLookedAt: rfc3339(at) }))(
            deps.updateLookedAt?.(),
          ),
          ...sleep,
          ...(sleepAt === undefined ? {} : { sleepAt: rfc3339(sleepAt) }),
          ...(text === undefined ? {} : { gettingText: text }),
          ...(making === undefined ? {} : { makingText: making.makingText }),
          ifStopped: [
            ...(q.running.length === 0
              ? []
              : [lossOf("running", { count: q.running.length, of: ids(q.running) })]),
            ...(text === undefined
              ? []
              : [lossOf("getting_text", { count: text.count, of: text.of })]),
            ...((running) =>
              running.length === 0
                ? []
                : [
                    lossOf("torrents_running", {
                      count: running.length,
                      of: { _tag: "torrent", where: { ids: running } },
                    }),
                  ])(deps.torrents?.().running ?? []),
          ],
          ...(used === undefined ? {} : { usedFeatures: used }),
        };
      }),
    );

  // ---- Settings' records.

  const profileRecord = (key: string) =>
    Effect.flatMap(tasks.addsOf(key), (adds) => settings.profileRecord(key, adds));
  // A setting this core serves: one of an off area's is no client's.
  const isSettingKey = (k: unknown): k is (typeof settingKeys)[number] =>
    typeof k === "string" &&
    (settingKeys as ReadonlyArray<string>).includes(k) &&
    !offParts.settings.has(k);

  // The same for the core's whole life, so built once, when first read.  The
  // contract itself, most of the work, is built only when a read reaches it: a
  // window asks for the names alone before it asks for anything else.
  let contract: ReturnType<typeof served> | undefined;
  const contractServed = () => (contract ??= served(deps.off));
  let schema: Obj | undefined;
  const schemaRecord = () =>
    (schema ??= {
      _tag: "schema",
      ref: { _tag: "schema" },
      revision: `${deps.app}/${deps.contract}`,
      message: "The served contract",
      notices: [],
      actions: [],
      get contract() {
        return contractServed().contract;
      },
      get jsonSchema() {
        return contractServed().jsonSchema;
      },
      get codes() {
        return contractServed().codes;
      },
      shipped: libraryTypes.map((t) => ({
        libraryType: t,
        choices: Object.fromEntries(
          Object.entries(shippedFor(t)).filter(([k]) => !offParts.choices.has(k)),
        ),
      })),
      uses: madeKinds
        .filter((kind) => !offChoice(offParts, "kind", kind))
        .map((kind) => ({
          kind,
          choices: uses(kind, servedChoices, !offParts.choices.has("extras.subtitleText")),
        })),
      notBuilt: {
        choices: servedChoices.filter((k) => !isBuilt(k)),
        settings: [...notBuiltSettings(offParts.areas)].filter((k) => !offParts.settings.has(k)),
      },
      ...(deps.off === undefined || deps.off.length === 0 ? {} : { off: areasOff(deps.off) }),
      sites: deps.sites,
      popular: deps.popular,
      tools: Object.entries(toolWords).map(([tool, w]) => ({ tool, ...w })),
      engines: Object.entries(ownEngineWords).map(([engine, name]) => ({ engine, name })),
      places: (deps.places ?? placeNames).map((place) => ({ place, path: deps.homes[place] })),
      home: deps.home,
      enums: enumInfos(),
    });
  // The record for a read of `fields`, all of them when none are named.  A
  // read that reaches the contract builds it a part at a time, with others'
  // calls let in between, since nothing else is answered during a part:
  // `contractFields` are the fields above that are read from it.
  const contractFields = ["contract", "jsonSchema", "codes"];
  const schemaRead = (fields: ReadonlyArray<string> | undefined) =>
    Effect.gen(function* () {
      const reaches =
        fields === undefined || fields.some((f) => contractFields.includes(f.split(".")[0]!));
      if (reaches && contract === undefined) {
        const building = servedInParts(deps.off);
        for (;;) {
          const part = building.next();
          if (part.done) contract ??= part.value;
          yield* Effect.yieldNow;
          if (part.done) break;
        }
      }
      return schemaRecord();
    });

  // Clients' recent crashes, which the diagnostics carry (crashes.ts).
  const crashes = makeCrashes();
  // The most lines of the log a client reads, and those a report carries, of
  // the last week alone: what was removed long ago is no one's to send.
  const LOG_READ = 500;
  const LOG_SENT = 50;
  // What a person sends to get help, redacted whole.  Its revision
  // is its content's hash, so two answers with one revision say the same.
  const recentDownloads = makeRecentDownloads({
    tasks,
    rules: deps,
    fetchedBy: (result) =>
      Effect.map(
        deps.results.resultRecord(result),
        (r) =>
          (r as { readonly fetched?: { readonly engine: string } } | undefined)?.fetched?.engine,
      ),
  });
  const diagnosticsBody = (lines: number, since?: Micros, about?: string) =>
    Effect.map(
      Effect.all([
        deps.notices("none"),
        deps.diagnostics,
        recentDownloads(about),
        deps.log.recent(lines, since),
      ]),
      ([told, host, recent, log]) => ({
        host,
        recent,
        body: deps.redact({
          app: deps.app,
          contract: deps.contract,
          platform: host.platform,
          tools: deps.tools(),
          told: told.map((n) => ({
            code: n.code,
            ...((params) => (Object.keys(params).length === 0 ? {} : { params }))(
              putIn(notices[n.code], n.params),
            ),
            message: english(notices[n.code], n.params),
            at: rfc3339(n.at),
          })),
          setups: host.setups.map((l) => ({
            at: rfc3339(l.at),
            tool: l.tool,
            version: l.version,
            kind: l.kind,
            outcome: l.outcome,
            tries: l.tries,
            seconds: l.elapsed / 1_000_000,
            ...(l.error === undefined ? {} : { error: l.error }),
          })),
          ...(recent.length === 0 ? {} : { recent: recent.map((r) => r.row) }),
          ...(host.imported === undefined ? {} : { imported: host.imported }),
          ...(crashes.recent().length === 0
            ? {}
            : {
                crashes: crashes.recent().map((c) => ({
                  at: rfc3339(c.at),
                  client: c.client,
                  ...(c.part === undefined ? {} : { part: c.part }),
                  message: c.message,
                  ...(c.stack === undefined ? {} : { stack: c.stack }),
                  ...(c.componentStack === undefined ? {} : { componentStack: c.componentStack }),
                  times: c.times,
                })),
              }),
          ...(log.length === 0 ? {} : { log }),
        }),
      }),
    );
  const diagnosticsRecord = Effect.map(diagnosticsBody(LOG_READ), ({ host, body }) => ({
    _tag: "diagnostics",
    ref: { _tag: "diagnostics" },
    revision: createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16),
    message: `Arroxy ${deps.app} on ${host.platform.os}-${host.platform.arch}`,
    notices: [],
    actions: [],
    ...body,
  }));

  // What a report to the maintainers carries beside the person's words:
  // `get` shows it and a send builds its body from the same record,
  // so what leaves is what was shown.  The diagnostics are the record above
  // as text, its log cut to the newest lines of the last week, and less each
  // tool's download progress, which moves every second while a tool sets up.  Absent where the core has no address for feedback.
  //
  // **What was shown is what goes:** the last answers are kept, by the ref
  // and the revision a send names them by, and that one is sent, whatever
  // changed since.  Why: a download that ends moves the text, so on a busy
  // queue a send held to the current one would be refused again and again
  // while the person wrote.  In memory: after a restart a send that names a
  // text since changed is `changed_since`, as is one past the last
  // `REPORTS_KEPT`, and the client shows the current one.
  const keptReports = new Map<string, Shown>();
  const reportKey = (about: string | undefined, revision: string) => `${revision} ${about ?? ""}`;
  const keep = (about: string | undefined, revision: string, shown: Shown) => {
    const key = reportKey(about, revision);
    keptReports.delete(key); // the newest last
    keptReports.set(key, shown);
    if (keptReports.size > REPORTS_KEPT) keptReports.delete(keptReports.keys().next().value!);
  };
  // The language a session's person reads Arroxy in, else the computer's.
  const languageFor = (session: Session) =>
    Effect.map(
      settings.languageOf(session.device),
      (language) => language ?? Intl.DateTimeFormat().resolvedOptions().locale,
    );
  const feedbackRecord = (session: Session, about?: string) =>
    Effect.gen(function* () {
      if (deps.feedback === undefined) return undefined;
      const ref = { _tag: "feedback", ...(about === undefined ? {} : { about }) };
      const { host, body, recent } = yield* diagnosticsBody(LOG_SENT, (yield* now) - WEEK, about);
      const language = yield* languageFor(session);
      const shown: Shown = {
        app: deps.app,
        platform: {
          os: host.platform.os,
          release: host.platform.release,
          arch: host.platform.arch,
        },
        language,
        diagnostics: JSON.stringify(
          { ...body, tools: body.tools.map(({ progress: _progress, ...tool }) => tool) },
          null,
          2,
        ),
        // A report about one download asks for no other's link.
        links: recent.flatMap(({ task, title, link }, row) =>
          link === undefined || (recent[0]?.task === about && row > 0)
            ? []
            : [{ row, task, title, link }],
        ),
      };
      const rows = body.recent ?? [];
      const inLog = sitesIn(body.log ?? []);
      const sites: { readonly named: ReadonlyArray<string>; readonly others?: true } = {
        named: [
          ...new Set([
            ...rows.flatMap((r) => (r.site === undefined ? [] : [r.site])),
            ...inLog.named,
          ]),
        ],
        ...(inLog.others || rows.some((r) => r.site === undefined)
          ? { others: true as const }
          : {}),
      };
      // What a send's screenshots may be and the contact the last report
      // carried: part of the record, but not of its revision, which only the
      // text that leaves moves.
      const contact = yield* deps.feedback.contact();
      const images = {
        count: FEEDBACK_IMAGES_COUNT,
        bytes: FEEDBACK_IMAGE_BYTES,
        side: FEEDBACK_IMAGE_SIDE,
      };
      const revision = createHash("sha256")
        .update(JSON.stringify(shown))
        .digest("hex")
        .slice(0, 16);
      keep(about, revision, shown);
      // The send, as every client makes it: one call sends with the
      // diagnostics or, given `false`, without, and the kept contact unless
      // another is given.
      const patch = ["batch", 0, "patch"];
      const sendReport = {
        code: "send_report",
        message: actions.send_report.message,
        call: {
          _tag: "edit",
          batch: [
            {
              ref,
              revision,
              patch: {
                ...(contact === undefined ? {} : { contact }),
                diagnostics: revision,
              },
            },
          ],
        },
        slots: [
          { at: [...patch, "message"], need: "message" },
          { at: [...patch, "contact"], need: "contact" },
          { at: [...patch, "diagnostics"], need: "diagnostics" },
          { at: [...patch, "images"], need: "images" },
        ],
      };
      return {
        _tag: "feedback",
        ref,
        revision,
        lineRevision: revision,
        message: `Feedback from Arroxy ${deps.app} on ${host.platform.os}-${host.platform.arch}`,
        notices: [],
        actions: [
          sendReport,
          // Its own action rather than a slot of the one above: a client of
          // 1.0.1 sends nothing for a slot it doesn't know.  No link is
          // written in, so a client that leaves the slot sends none.
          ...(shown.links.length === 0
            ? []
            : [
                {
                  ...sendReport,
                  code: "send_report_with_links",
                  message: actions.send_report_with_links.message,
                  slots: [...sendReport.slots, { at: [...patch, "links"], need: "links" }],
                },
              ]),
        ],
        app: shown.app,
        platform: shown.platform,
        language: shown.language,
        diagnostics: shown.diagnostics,
        ...(shown.links.length === 0
          ? {}
          : {
              links: shown.links.map((l) => ({
                task: { _tag: "task", id: l.task },
                title: l.title,
                link: l.link,
              })),
            }),
        ...(sites.named.length === 0 && sites.others === undefined ? {} : { sites }),
        ...(contact === undefined ? {} : { contact }),
        images,
      };
    });

  // A site page (ARCHITECTURE.md, Site pages): read from the site, never
  // kept; its revision is its content's hash.
  const rowFields = (r: PageRow) => ({
    kind: r.kind,
    link: r.link,
    ...(r.item === undefined ? {} : { item: r.item }),
    title: r.title,
    ...(r.channel === undefined
      ? {}
      : {
          channel: {
            name: r.channel.name,
            ...(r.channel.link === undefined ? {} : { link: r.channel.link }),
          },
        }),
    ...(r.length === undefined ? {} : { length: r.length }),
    ...(r.published === undefined ? {} : { published: r.published }),
    ...(r.views === undefined ? {} : { views: r.views }),
    ...(r.count === undefined ? {} : { count: r.count }),
    ...(r.description === undefined ? {} : { description: r.description }),
  });
  // The rows' fields, each that names an item with its `have`
  // (records.ts, RowHave): one read of those items' tasks on their way,
  // quiet look-ups left out, and one of the library, which judges only the
  // items it has a result of.
  const rank = ["none", "downloaded", "paused", "queued", "downloading"] as const;
  const withHave = (rows: ReadonlyArray<PageRow>) =>
    Effect.gen(function* () {
      const items = rows.flatMap((r) => (r.item === undefined ? [] : [r.item]));
      if (items.length === 0) return rows.map(rowFields);
      const { rows: open } = yield* tasks.select({
        item: items,
        state: ["queued", "active"],
        quietLookUp: false,
      });
      const had = yield* deps.results.hadItems(
        rows.flatMap((r) =>
          r.item === undefined
            ? []
            : [{ ...r.item, ...(r.length === undefined ? {} : { length: r.length * 1000 }) }],
        ),
      );
      const keyOf = (i: ItemKey) => JSON.stringify([i.site, i.id]);
      const going = new Map<string, number>();
      for (const { t, f } of open) {
        if (t.item_site === null || t.item_id === null) continue;
        const k = keyOf({ site: t.item_site, id: t.item_id });
        const n = f.pausedBy !== undefined ? 2 : t.state === "active" ? 4 : 3;
        going.set(k, Math.max(going.get(k) ?? 0, n));
      }
      return rows.map((r) =>
        r.item === undefined
          ? rowFields(r)
          : {
              ...rowFields(r),
              have: rank[Math.max(going.get(keyOf(r.item)) ?? 0, had(r.item) ? 1 : 0)]!,
            },
      );
    }).pipe(Effect.orDie);
  const headerOf = (h: NonNullable<Extract<PageAnswer, { _tag: "page" }>["header"]>) => {
    const named = (n: { readonly name: string; readonly link?: string } | undefined) =>
      n === undefined ? {} : { name: n.name, ...(n.link === undefined ? {} : { link: n.link }) };
    switch (h.kind) {
      case "search":
        return {
          _tag: "search",
          words: h.words,
          filters: h.filters,
          ...(h.estimated === undefined ? {} : { estimated: h.estimated }),
        };
      case "channel":
        return {
          _tag: "channel",
          title: h.title,
          link: h.link,
          ...(h.handle === undefined ? {} : { handle: h.handle }),
          ...(h.subscribers === undefined ? {} : { subscribers: h.subscribers }),
          ...(h.description === undefined ? {} : { description: h.description }),
          tab: h.tab,
          tabs: h.tabs,
        };
      case "playlist":
        return {
          _tag: "playlist",
          title: h.title,
          ...(h.owner === undefined ? {} : { owner: named(h.owner) }),
          ...(h.count === undefined ? {} : { count: h.count }),
          ...(h.updated === undefined ? {} : { updated: h.updated }),
          ...(h.description === undefined ? {} : { description: h.description }),
        };
      case "watch":
        return {
          _tag: "watch",
          title: h.title,
          ...(h.channel === undefined ? {} : { channel: named(h.channel) }),
          ...(h.published === undefined ? {} : { published: h.published }),
          ...(h.views === undefined ? {} : { views: h.views }),
          ...(h.description === undefined ? {} : { description: h.description }),
          chapters: h.chapters,
          live: h.live,
          ...(h.starts === undefined ? {} : { starts: h.starts }),
        };
    }
  };
  // A page's problem as the contract carries it: a hold in the catalog's words.
  const problemView = (p: PageProblem) =>
    p._tag === "held" ? { _tag: "held", hold: holdView(p.hold) } : p;
  // A followed item's record with when its channel last put a video up, from
  // the feed's cache: `get`, `find` and `watch` all say it.
  // An item's record with the work on its files' texts, and what can be done with it.
  // `alone`: read by itself (entries.ts, `itemRead`).
  const itemRecord = (key: ItemKey, fields?: ReadonlyArray<string>, alone = false) =>
    Effect.map(tasks.entries.itemRecord(key, fields, alone), withTexts);
  const withTexts = (r: Obj | undefined) =>
    r === undefined || theirs === undefined ? r : theirs.onItem(r);
  const withNewest = (r: Obj | undefined): Effect.Effect<Obj | undefined> =>
    r === undefined || r["followingSince"] === undefined
      ? Effect.succeed(r)
      : Effect.map(
          deps.newestUpload({
            site: String((r["ref"] as Obj)["site"]),
            id: String((r["ref"] as Obj)["id"]),
          }),
          (at) => (at === undefined ? r : { ...r, newestUpload: rfc3339(at) }),
        );
  const hashed = (x: unknown) =>
    createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
  // A site page's answer as the person's settings let it show: a watch
  // page's rows are the videos the site relates to it, which `related_videos`
  // turned off leaves out, with no page after them.
  const relatedOff = Effect.suspend(() =>
    Effect.map(settings.read("related_videos").pipe(Effect.orDie), (s) => s.value === false),
  );
  const shownPage = (a: PageAnswer) =>
    Effect.gen(function* () {
      if (a._tag !== "page" || a.kind !== "watch" || !(yield* relatedOff)) return a;
      const { next: _next, ...rest } = a;
      return { ...rest, rows: [], unread: 0 };
    });
  // The language a session's person reads titles in.
  const titlesFor = (session: Session) =>
    Effect.flatMap(languageFor(session), (language) =>
      settings.titleLanguage(language, session.device),
    ).pipe(Effect.orDie);
  const sitePageRecord = (ref: Obj, session: Session) =>
    Effect.gen(function* () {
      const a = yield* Effect.flatMap(
        deps.page(
          String(ref["address"]),
          yield* titlesFor(session),
          undefined,
          ref["recognize"] === true ? "recognize" : undefined,
        ),
        shownPage,
      );
      const followed =
        a._tag === "page" && a.item !== undefined
          ? yield* tasks.entries.itemWritten(a.item)
          : undefined;
      const since = followed?.followingSince;
      // A video's page offers to follow the channel it names, as that channel's page does.
      const channel =
        a._tag === "page" &&
        a.channel !== undefined &&
        a.header?.kind === "watch" &&
        a.header.channel?.link !== undefined
          ? {
              key: a.channel,
              link: a.header.channel.link,
              name: a.header.channel.name,
              ...(yield* tasks.entries.itemWritten(a.channel)),
            }
          : undefined;
      const fields = a._tag === "page" ? yield* withHave(a.rows) : [];
      const own = {
        notices: [],
        actions:
          a._tag === "page" && a.item !== undefined && a.header?.kind === "channel"
            ? [
                since !== undefined
                  ? unfollowAction(a.item, followed!.revision)
                  : followAction(a.item, a.header.link, a.header.title, followed!.revision),
              ]
            : channel !== undefined
              ? [
                  channel.followingSince !== undefined
                    ? unfollowAction(channel.key, channel.revision)
                    : followAction(channel.key, channel.link, channel.name, channel.revision),
                ]
              : [],
      };
      const body =
        a._tag === "seen"
          ? { viewable: true, kind: a.kind, canonical: a.canonical, rows: [], unread: 0 }
          : a._tag === "none" || a._tag === "bad_token"
            ? {
                viewable: false,
                reason: a._tag === "none" ? a.reason : "no_page",
                rows: [],
                unread: 0,
              }
            : a._tag === "problem"
              ? {
                  viewable: true,
                  kind: a.kind,
                  canonical: a.canonical,
                  rows: [],
                  unread: 0,
                  problem: problemView(a.problem),
                }
              : {
                  viewable: true,
                  kind: a.kind,
                  canonical: a.canonical,
                  ...(a.header === undefined ? {} : { header: headerOf(a.header) }),
                  ...(a.item === undefined ? {} : { item: a.item }),
                  ...(since === undefined ? {} : { followingSince: rfc3339(since) }),
                  rows: fields,
                  ...(a.next === undefined ? {} : { next: a.next }),
                  unread: a.unread,
                };
      return {
        _tag: "site_page",
        ref,
        revision: hashed(body),
        message: "What a site shows at an address",
        ...own,
        ...body,
      };
    });
  // The rows of a page after a token (the page's first read when none), at
  // most `limit` of them, each keyed by the page's canonical address and its
  // own link.
  const sitePageRows = (
    address: string,
    after: string | undefined,
    limit: number,
    session: Session,
  ) =>
    Effect.gen(function* () {
      const titles = yield* titlesFor(session);
      // A later page of a watch page's related videos, while they are off,
      // has none, and the site isn't asked for it.
      if (after !== undefined && (yield* relatedOff)) {
        const seen = yield* deps.page(address, titles, undefined, "recognize");
        if (seen._tag === "seen" && seen.kind === "watch")
          return { rows: [] as ReadonlyArray<Obj> };
      }
      const a = yield* Effect.flatMap(
        deps.page(address, titles, after, undefined, limit),
        shownPage,
      );
      if (a._tag === "none" || a._tag === "bad_token" || a._tag === "seen")
        return { bad: true as const };
      if (a._tag === "problem")
        return { rows: [] as ReadonlyArray<Obj>, problem: problemView(a.problem) };
      const rows = (yield* withHave(a.rows)).map((f) => rowRecord(a.canonical, f));
      return { rows, ...(a.next === undefined ? {} : { next: a.next }) };
    });
  const rowRecord = (page: string, fields: ReturnType<typeof rowFields>) => {
    return {
      _tag: "site_page_row",
      ref: { _tag: "site_page_row", page, link: fields.link },
      revision: hashed(fields),
      message: "A row of a site page",
      notices: [],
      actions: [],
      ...fields,
    } as Obj;
  };
  // A video's comment, keyed by its page's canonical address and the site's id for it.
  const commentRecord = (page: string, c: Comment) => {
    const fields = {
      link: c.link,
      author: {
        name: c.author.name,
        ...(c.author.link === undefined ? {} : { link: c.author.link }),
      },
      text: c.text,
      ...(c.published === undefined ? {} : { published: c.published }),
      ...(c.likes === undefined ? {} : { likes: c.likes }),
      ...(c.replies === undefined ? {} : { replies: c.replies }),
      ...(c.pinned ? { pinned: true } : {}),
      ...(c.hearted ? { hearted: true } : {}),
    };
    return {
      _tag: "site_comment",
      ref: { _tag: "site_comment", page, id: c.id },
      revision: hashed(fields),
      message: "A comment on a video's page",
      notices: [],
      actions: [],
      ...fields,
    } as Obj;
  };
  // A search box's suggestions: none for an ask a newer one replaced, and the
  // site's problem with none when it held them; a site with no search is
  // refused.
  const suggestionsRecord = (ref: Obj) =>
    Effect.gen(function* () {
      const a = yield* deps.suggestions(String(ref["site"]), String(ref["words"]));
      if (a._tag === "none")
        return yield* refuse({
          _tag: "invalid",
          message: refusals.invalid.message,
          problems: [{ path: ["ref", "site"], ...said("no_site_reader") }],
        });
      const body =
        a._tag === "suggestions"
          ? { suggestions: a.suggestions }
          : a._tag === "problem"
            ? { suggestions: [], problem: problemView(a.problem) }
            : { suggestions: [] };
      return {
        _tag: "search_suggestions",
        ref,
        revision: hashed(body),
        message: "What a site's search box suggests",
        notices: [],
        actions: [],
        ...body,
      } as Obj;
    });
  // Following: the newest videos of the followed channels, newest first.  Its
  // first page checks the channels that are due (`refresh` checks them all
  // now) and the next pages read what that check kept; a page's token is
  // the number of rows before it.
  const followingRows = (
    after: string | undefined,
    limit: number,
    refresh: boolean,
    session: Session,
  ) =>
    Effect.gen(function* () {
      if (after !== undefined && !/^\d+$/.test(after)) return { bad: true as const };
      const followed = yield* tasks.entries.following();
      const feed = yield* deps
        .feed(
          followed.map(({ item, link }) => ({ item, link })),
          after !== undefined ? "cached" : refresh ? "now" : "open",
          { device: session.device, titles: yield* titlesFor(session) },
        )
        .pipe(Effect.orDie);
      const at = yield* now;
      for (const g of feed.newlyGone) {
        const f = followed.find((x) => x.item.site === g.site && x.item.id === g.id);
        if (f !== undefined) yield* tasks.entries.markGone(g, f.link, at).pipe(Effect.orDie);
      }
      const from = after === undefined ? 0 : Number(after);
      const shown = feed.rows.slice(from, from + limit);
      const end = from + shown.length;
      return {
        rows: (yield* withHave(shown.map((f) => f.row))).map((f) => rowRecord("following", f)),
        ...(end < feed.rows.length ? { next: String(end) } : {}),
        ...(feed.checked === undefined ? {} : { checked: rfc3339(feed.checked) }),
        ...(feed.hold === undefined
          ? {}
          : { problem: problemView({ _tag: "held", hold: feed.hold }) }),
      };
    });

  // Why a thumbnail couldn't be fetched, in Arroxy's own words: what its
  // fetch met is the site's text (`SiteText`), so only its HTTP status, a
  // number, is passed on, never "Arroxy failed".
  const thumbnailFailed = (f: { readonly code: string; readonly params?: unknown }) => {
    const output = (f.params as { readonly output?: unknown } | undefined)?.output;
    const status = typeof output === "string" ? /^HTTP (\d{3})$/.exec(output)?.[1] : undefined;
    return status === undefined
      ? "No thumbnail: it couldn't be fetched"
      : `No thumbnail: the site answered HTTP ${status}`;
  };
  // A song's words, read from its file outside any snapshot, since its drive
  // may be slow to answer.
  const lyricsRecord = (ref: Obj) =>
    Effect.map(deps.results.lyricsText(String(ref["result"])), (text) =>
      text === undefined
        ? absent(ref, "lyrics")
        : {
            _tag: "lyrics",
            ref,
            revision: createHash("sha256").update(text).digest("hex"),
            message: "A song's lyrics",
            notices: [],
            actions: [],
            lines: linesOf(text),
          },
    );
  // An item's thumbnail, its bytes base64.  None known, or none Sites can
  // fetch now, a hold or a failure, reads as absent with its reason in
  // words, since a picture is never a step a person waits on.
  const notePicture = (item: ItemKey, at: number) =>
    Effect.map(
      theirs?.notePicture(item, at) ?? Effect.succeed(undefined),
      (bytes): ThumbnailAnswer =>
        bytes === undefined
          ? { _tag: "absent" }
          : {
              _tag: "thumbnail",
              type: "image/jpeg",
              bytes,
              revision: createHash("sha256").update(bytes).digest("hex"),
            },
    );
  const thumbnailRecord = (ref: Obj) =>
    Effect.map(
      typeof ref["note"] === "number"
        ? notePicture(ref["item"] as ItemKey, ref["note"])
        : deps.thumbnail(ref["item"] as ItemKey),
      (t) =>
        t._tag === "thumbnail"
          ? {
              _tag: "thumbnail",
              ref,
              revision: t.revision,
              message: "An item's thumbnail",
              notices: [],
              actions: [],
              type: t.type,
              bytes: Buffer.from(t.bytes).toString("base64"),
            }
          : {
              ...absent(ref, "thumbnail"),
              ...(t._tag === "hold"
                ? {
                    message: `No thumbnail now. ${english(holds[t.hold.code], t.hold.params)}`,
                  }
                : t._tag === "failed"
                  ? { message: thumbnailFailed(t.failure) }
                  : {}),
            },
    );

  // The import's question while it is open: what old Arroxy's file brings
  // now, read on each `get`, and its answers; once answered, how old
  // downloads and Explore's sign-ins went; absent otherwise.  Its
  // revision is its content's hash, though an answer carries none: it is
  // read against the file as it is when it comes.
  const importRecord = Effect.fnUntraced(function* (session: Session) {
    const all = yield* deps.upgradeImport?.question ?? Effect.succeed(undefined);
    if (all === undefined) return absent({ _tag: "import" }, "import");
    // Where old Arroxy's cookies are is for this computer alone.
    const own = session.device === (yield* settings.thisDevice);
    const q = own
      ? all
      : {
          ...all,
          groups: all.groups.map((g) => {
            if (g.signIns === undefined) return g;
            const { from: _, keep: __, ...signIns } = g.signIns;
            return { ...g, signIns };
          }),
        };
    return {
      _tag: "import",
      ref: { _tag: "import" },
      revision: createHash("sha256").update(JSON.stringify(q)).digest("hex").slice(0, 16),
      message: q.answered === true ? notices.old_data_came.message : actions.preview_import.message,
      // The person's own tools it would bring, told where they pick what comes.
      notices:
        q.answered === true
          ? []
          : q.groups.flatMap((g) =>
              g.changes.flatMap((c) =>
                c.on === "setting" && c.key.startsWith("tools.") && typeof c.value === "string"
                  ? [{ ...ownToolNotice(c.key.slice("tools.".length), c.value, 0), actions: [] }]
                  : [],
              ),
            ),
      actions:
        q.answered === true
          ? []
          : importAnswers(
              q.second === true,
              q.groups.some((g) => g.group === SIGN_INS) &&
                (q.second !== true ||
                  q.groups.some((g) => g.downloads?.state === "offered") ||
                  "only"),
              own,
            ),
      ...q,
      // The language old Arroxy had, where this build has no words for it,
      // as a device's record names it (votes.ts), and whether a vote for it went.
      groups: yield* Effect.forEach(q.groups, (g) =>
        Effect.map(
          Effect.forEach(g.changes, (c) =>
            Effect.gen(function* () {
              const lacking =
                c.on === "device" &&
                c.key === "language" &&
                typeof c.value === "string" &&
                c.value !== ""
                  ? votes.lacking(c.value, undefined)
                  : undefined;
              if (lacking === undefined) return c;
              return {
                ...c,
                lacking,
                ...((yield* votes.asked(lacking)) ? { asked: true as const } : {}),
              };
            }),
          ),
          (changes) => ({ ...g, changes }),
        ),
      ),
    };
  });

  // Reset Arroxy (reset.ts).  Absent, the `reset_arroxy` ref is absent.
  const reset: Reset | undefined =
    deps.resetSql === undefined
      ? undefined
      : makeReset({
          sql: deps.resetSql,
          tasks,
          settings: {
            resetItems: (device) =>
              Effect.map(settings.resetItems(device), (items) => ({
                ...items,
                settings: [
                  ...items.settings,
                  ...(deps.gates?.limitsSet() ?? []).map(({ site, account, limits }) => ({
                    ref: { _tag: "gate", site },
                    patch: {
                      ...(account === undefined ? {} : { account }),
                      limits: null,
                      limitsOk: true, // the yes to the reset is one to this
                    },
                    was: { value: JSON.stringify([account, limits]) },
                  })),
                ],
              })),
          },
          signIns: deps.signIns,
          leave: (part) => deps.upgradeImport?.leave(part) ?? Effect.void,
          forgetAccounts: deps.forgetAccounts ?? Effect.void,
          ...(theirs === undefined ? {} : { services: theirs.accounts }),
          write: (payload, session, removing): Effect.Effect<unknown, unknown> =>
            write(payload, session, removing, true),
          skip: (code, params) => skipEntry(code, params, undefined, 1, { _tag: "reset_arroxy" }),
          changed: Effect.suspend(() => hub.publish({ type: "queue", key: "" })),
        });

  // Going back to old Arroxy: its steps in the catalog's English, and Don't
  // start at login while this Arroxy starts at login; absent where old
  // Arroxy wasn't found.
  const goBackRecord = Effect.gen(function* () {
    const g = yield* deps.goBack ?? Effect.succeed(undefined);
    if (g === undefined) return absent({ _tag: "rollback" }, "rollback");
    const steps = g.steps.map((st) => ({
      code: st.code,
      ...(st.params === undefined ? {} : { params: st.params }),
      message: english(goBackTable[st.code as keyof typeof goBackTable], st.params ?? {}),
    }));
    return {
      _tag: "rollback",
      ref: { _tag: "rollback" },
      revision: createHash("sha256").update(JSON.stringify(steps)).digest("hex").slice(0, 16),
      message: "How to go back to old Arroxy",
      notices: [],
      actions: g.startsAtLogin
        ? [
            {
              code: "turn_off_start_at_login",
              message: actions.turn_off_start_at_login.message,
              call: {
                _tag: "edit",
                batch: [
                  { ref: { _tag: "setting", key: "start_at_login" }, patch: { value: false } },
                ],
              },
            },
          ]
        : [],
      steps,
    };
  });

  // The release notes: the running version's and those since the version
  // last told, as the build ships them, in the language the ref names where
  // the build has them in it, and what an offered update brings.
  const notesRecord = (ref: Obj) =>
    Effect.gen(function* () {
      const language = typeof ref["language"] === "string" ? ref["language"] : undefined;
      const {
        language: answered,
        releases,
        offered,
      } = yield* deps.notes(language, ref["readOffered"] === true);
      return {
        _tag: "notes",
        ref: { _tag: "notes", ...(language === undefined ? {} : { language }) },
        revision: createHash("sha256")
          .update(JSON.stringify([answered, releases, offered]))
          .digest("hex")
          .slice(0, 16),
        message: "What's new",
        notices: [],
        actions: [],
        version: deps.releaseNotes.version,
        language: answered,
        page: deps.releaseNotes.page,
        releases,
        ...(offered === undefined ? {} : { offered }),
      };
    });

  // A thumbnail, a song's lyrics, the diagnostics and the schema hold no rows; every other
  // record is read in one snapshot, as `recordOf` reads it.
  const get = (ref: Obj, session: Session, fields?: ReadonlyArray<string>) => {
    const tag = ref["_tag"];
    if (tag === "thumbnail") return thumbnailRecord(ref);
    if (tag === "lyrics") return lyricsRecord(ref);
    if (tag === "site_page") return sitePageRecord(ref, session);
    if (tag === "search_suggestions") return suggestionsRecord(ref);
    if (tag === "diagnostics") return diagnosticsRecord;
    if (tag === "feedback")
      return Effect.map(
        feedbackRecord(session, ref["about"] as string | undefined),
        (r) => r ?? absent(ref, "feedback"),
      );
    if (tag === "vote") return Effect.map(voteRecord, (r) => r ?? absent(ref, "vote"));
    if (tag === "import") return importRecord(session);
    if (tag === "rollback") return goBackRecord;
    if (tag === "reset_arroxy") return reset?.record(session) ?? Effect.succeed(absent(ref, tag));
    if (tag === "notes") return notesRecord(ref);
    if (tag === "schema") return schemaRead(fields);
    return viewed(ref, readGot(ref, session, fields));
  };
  const readGot = (ref: Obj, session: Session, fields?: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const tag = ref["_tag"];
      if (tag === "task" || tag === "add") {
        const r = yield* readRecord(ref as TaskOrAdd, true, session);
        return r ?? absent(ref, String(tag));
      }
      if (tag === "queue") return yield* queueRecord(session);
      if (tag === "profile")
        return (
          (yield* profileRecord(String(ref["key"]))) ?? {
            ...absent(ref, "profile"),
            nearest: yield* settings.nearestProfiles(String(ref["key"])),
          }
        );
      if (tag === "profile_group")
        return (
          (yield* settings.groupRecord(String(ref["key"]))) ?? {
            ...absent(ref, "profile group"),
            nearest: yield* settings.nearestGroups(String(ref["key"])),
          }
        );
      if (tag === "defaults")
        return yield* settings.defaultsRecord(
          ref["libraryType"] as string | undefined,
          session.device,
        );
      if (tag === "setting" && isSettingKey(ref["key"]))
        return yield* settings.settingRecord(ref["key"]);
      // Every site has a sign-in record, one no source fed reading as none.
      if (tag === "signin") return yield* deps.signIns.record(String(ref["site"]));
      // Every site has a record of its own, one with no profile reading as none.
      if (tag === "site")
        return (yield* settings.siteRecord(String(ref["site"]))) ?? absent(ref, "site");
      if (tag === "device")
        return (
          (yield* settings.deviceRecord(String(ref["id"]), session.device)) ?? absent(ref, "device")
        );
      if (tag === "own_folder")
        return (yield* folderRecord(String(ref["id"]))) ?? absent(ref, "own_folder");
      if (isOwned(tag)) return (yield* theirRecord(ref, true, session)) ?? absent(ref, tag);
      if (tag === "gate") return (yield* gateRecord(String(ref["site"]))) ?? absent(ref, "gate");
      if (tag === "entry") {
        const add = ref["add"] as string | undefined;
        const r = yield* tasks.entries.resolve(ref["list"] as ItemKey, ref["at"] as EntryAt, add);
        if (r._tag === "absent")
          return {
            ...absent(ref, "entry"),
            ...("message" in r ? { message: r.message } : {}),
            nearest: r.nearest,
          };
        return (
          (yield* tasks.entries.entryRecord(r.id, add === undefined ? undefined : [add])) ??
          absent(ref, "entry")
        );
      }
      if (tag === "item")
        return (
          (yield* Effect.flatMap(
            itemRecord({ site: String(ref["site"]), id: String(ref["id"]) }, fields, true),
            (r) =>
              Effect.flatMap(withNewest(r), (rec) =>
                rec === undefined ||
                theirs === undefined ||
                // An agent may send what it reads elsewhere, so it gets what the
                // person wrote for themselves only where it asks for that.
                !(fields?.includes("notes") ?? !isAgents(session))
                  ? Effect.succeed(rec)
                  : theirs.withNotes(rec),
              ),
          )) ?? absent(ref, "item")
        );
      if (tag === "listed")
        return (
          (yield* tasks.listed.records(ref["walk"] as WalkRef, [String(ref["entry"])]))[0] ??
          absent(ref, "listed entry")
        );
      if (tag === "result") {
        const id = String(ref["id"]);
        const r = yield* resultRecord(id);
        if (r === undefined) return absent(ref, "result");
        const description = yield* deps.results.description(id);
        return description === undefined ? r : { ...r, description };
      }
      if (tag === "passage")
        return (
          (yield* deps.results.passages(String(ref["result"]), {
            transcript: ref["transcript"] as Which | undefined,
          }))
            .find((p) => p.at === ref["at"])
            ?.record() ?? absent(ref, "passage")
        );
      return yield* refuse(notBuilt(["ref"], `get of ${String(tag)}`));
    });

  // A task set's `where`, refusing by path a field the core doesn't evaluate yet.
  const taskWhere = (where: Obj, at: Path) =>
    Effect.gen(function* () {
      const bad = Object.keys(where).find((k) => !taskWhereFields.has(k));
      if (bad !== undefined)
        return yield* refuse(notBuilt([...at, "where", bad], `the ${bad} filter`));
      return where as TaskWhere;
    });
  // One a write or a `wait` names, which rows that stand for several downloads
  // can't answer (contract `TaskWhere.finishedRow`).
  const plainTaskWhere = (where: Obj, at: Path) =>
    where["finishedRow"] === undefined
      ? taskWhere(where, at)
      : refuse({
          _tag: "invalid",
          message: refusals.invalid.message,
          problems: [{ path: [...at, "where", "finishedRow"], ...said("rows_only_read") }],
        });

  // An add set's `where`, the same way.
  const addSetOf = (where: Obj, at: Path) =>
    Effect.gen(function* () {
      const bad = Object.keys(where).find((k) => !addSetFields.has(k));
      if (bad !== undefined)
        return yield* refuse(notBuilt([...at, "where", bad], `the ${bad} filter`));
      return where as AddSet;
    });

  // Whether what no downloader takes at `url` is so as it is a torrent.
  const isTorrent = (url: unknown) => deps.fetchTorrent !== undefined && isMagnet(url);
  // The torrents of an add, each as an edit of a new one makes it.
  const addTorrents = (
    given: ReadonlyArray<{ readonly i: number; readonly patch: Obj }>,
    p: Obj,
    session: Session,
  ) =>
    Effect.gen(function* () {
      if (given.length === 0) return { added: [], skipped: [] };
      const folder = (p["choices"] as Obj | undefined)?.["folder"];
      const more = {
        ...(folder === undefined || folder === "ask" || folder === "accepted" ? {} : { folder }),
        ...(p["want"] === "paused" ? { paused: true } : {}),
        ...(p["taskWant"] === undefined ? {} : { front: true }),
      };
      const batch = given.map(({ patch }) => ({
        ref: { _tag: "torrent" },
        patch: { ...patch, ...more },
      }));
      const { results } = yield* write({ batch }, session, false);
      const each = given.map(({ i }, n) => ({ i, r: results[n] as Obj }));
      return {
        added: each.flatMap(({ i, r }) =>
          r["created"] === undefined
            ? []
            : [
                {
                  ref: r["created"],
                  input: i,
                  ...(r["outcome"] === "unchanged" ? { joined: true } : {}),
                },
              ],
        ),
        skipped: each.flatMap(({ i, r }) =>
          (r["skipped"] as ReadonlyArray<ReturnType<typeof skipEntry>>).map((s) => ({
            ...s,
            path: ["inputs", i],
          })),
        ),
      };
    });
  const add = (p: Obj, session: Session) =>
    Effect.gen(function* () {
      // A choice this core doesn't act on yet is refused, never dropped
      // without a word (ARCHITECTURE.md, Contract and handshake, "One
      // integer contract version"); `ask`, `accepted` and `"*"` are values
      // like any other of a choice it acts on.
      const choices = (p["choices"] as Obj | undefined) ?? {};
      for (const [k, v] of Object.entries(choices))
        if (k !== "*" && !isBuilt(k, v))
          return yield* refuse(notBuilt(["choices", k], `the ${k} choice`));
      const inputs = p["inputs"] as ReadonlyArray<{ _tag: string; url?: string; id?: string }>;
      const unbuilt =
        inputsNotBuilt(inputs, ["inputs"]) ?? ownOnSeveral(inputs, choices, ["choices"]);
      if (unbuilt !== undefined) return yield* refuse(unbuilt);
      const drafted = draftNotBuilt(p, []);
      if (drafted !== undefined) return yield* refuse(drafted);
      const { page, ...payload } = p;
      const acting = inputs.findIndex((i) => i._tag === "result");
      if (acting >= 0) {
        const id = String(inputs[acting]!.id);
        if ((yield* deps.results.resultRecord(id)) === undefined)
          return {
            outcome: "refused",
            tasks: [],
            skipped: [
              skipEntry("not_found", {}, ["inputs", acting], 1, ids([]), {
                _tag: "result",
                id,
              }),
            ],
            notices: [],
          };
      }
      // A look-up starts nothing.
      const isLookUp = (p["facts"] as Obj | undefined)?.["lookUp"] === true;
      const torrents =
        deps.fetchTorrent === undefined || isLookUp
          ? undefined
          : yield* torrentsAmong(inputs, deps.fetchTorrent(session.client), p["schedule"] != null);
      const r = yield* tasks.add(
        (torrents === undefined || torrents.size === 0
          ? payload
          : {
              ...payload,
              inputs: inputs.map((x, i) => ({ ...x, url: torrents.get(i)?.link ?? x.url })),
            }) as never,
        session,
      );
      if (r._tag === "not_built")
        return yield* refuse(notBuilt(["choices"], remakeNotBuilt[r.what]));
      if (r._tag === "changed_since")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            skipEntry("changed_since", {}, ["inputs", r.i], 1, ids([]), {
              _tag: "result",
              id: String(inputs[r.i]!.id),
            }),
          ],
          notices: [],
        };
      if (r._tag === "remake_underway")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            skipEntry("remake_underway", {}, ["inputs", r.i], 1, ids([]), {
              _tag: "task",
              id: r.remake,
            }),
          ],
          notices: [],
        };
      if (r._tag === "would_delete")
        return yield* refuse({
          _tag: "invalid",
          message: "This call would delete something that can't come back",
          problems: r.paths.map((path) => ({ path, ...said("would_delete") })),
        });
      if (r._tag === "key_taken")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            skipEntry("key_taken", { key: r.key }, ["key"], 1, ids([]), {
              _tag: "add",
              key: r.key,
            }),
          ],
          notices: [],
        };
      if (r._tag === "no_profile")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            {
              ...skipEntry("not_found", {}, ["profile"], 1, ids([]), {
                _tag: "profile",
                key: r.profile,
              }),
              nearest: yield* settings.nearestProfiles(r.profile),
            },
          ],
          notices: [],
        };
      // Remember for its sites met a removed profile, which no site keeps:
      // nothing was added, so the add and its sites never disagree.
      if (r._tag === "remember_removed")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            skipEntry("profile_removed", { key: r.profile }, ["remember"], 1, ids([]), {
              _tag: "profile",
              key: r.profile,
            }),
          ],
          notices: [],
        };
      // Remember for its sites moves other pastes' waiting links of those
      // sites (tasks.ts, `followProfiles`).
      if (p["remember"] === true) yield* tasks.recheckVersions;
      // By input: each one Arroxy doesn't download, with its reason, and
      // each repeat or link already in Downloads, naming the task that makes
      // its download.
      const taken = r.skipped.flatMap((s) => {
        const t = torrents?.get(s.i);
        return t !== undefined && "patch" in t ? [{ i: s.i, patch: t.patch }] : [];
      });
      const theirs = yield* addTorrents(taken, p, session);
      const own = r.skipped
        .filter((s) => !taken.some((t) => t.i === s.i))
        .map((s) => {
          const t = torrents?.get(s.i);
          if (t !== undefined && "why" in t) return { i: s.i, code: t.why };
          return isTorrent(inputs[s.i]?.url) ? { i: s.i, code: "torrent" as const } : s;
        });
      const skipped = own
        .map((s) =>
          s.code === "repeat"
            ? skipEntry("repeat", s.params, ["inputs", s.i], 1, ids([]), taskOf(s.task))
            : s.code === "in_downloads"
              ? skipEntry("in_downloads", {}, ["inputs", s.i], 1, ids([]), taskOf(s.task))
              : skipEntry(
                  "ignored_input",
                  {
                    reason: {
                      code: s.code,
                      ...(s.params === undefined ? {} : { params: s.params }),
                    },
                  },
                  ["inputs", s.i],
                  1,
                  ids([]),
                  undefined,
                  english(ignored[s.code], s.params ?? {}),
                ),
        )
        .concat(theirs.skipped);
      const ofTorrents = theirs.added.length === 0 ? {} : { torrents: theirs.added };
      const limit = (page as { readonly limit: number } | undefined)?.limit;
      if (r._tag === "refused")
        return {
          outcome:
            theirs.added.length === 0 ? "refused" : skipped.length > 0 ? "partial" : "created",
          tasks: [],
          ...ofTorrents,
          skipped: limit === undefined ? skipped : groupSkips(skipped),
          notices: [],
        };
      const shown = limit === undefined ? r.tasks : r.tasks.slice(0, limit);
      const added = yield* deps.snapshot(
        Effect.forEach(shown, (t) =>
          Effect.map(tasks.taskRecord(t.id, false, true), (rec) => ({
            ref: { _tag: "task", id: t.id },
            input: t.i,
            state: rec === undefined ? { _tag: "queued" } : listedState(rec.state),
          })),
        ),
      );
      // The profile the add resolved, a removed one included.
      const used = yield* settings.used(r.profile, r.pin);
      // Said here, since a script or an agent may never read the queue.  What
      // works on a file the person has is no new download.
      const terms = yield* acting >= 0 || deps.termsTold === undefined
        ? Effect.succeed([])
        : deps.termsTold(session.client);
      return {
        outcome: skipped.length > 0 ? "partial" : "created",
        add: { _tag: "add", key: r.key },
        revision: r.revision,
        ...(used === undefined ? {} : { profile: used }),
        tasks: added,
        ...ofTorrents,
        ...(shown.length < r.tasks.length
          ? {
              made: {
                count: r.tasks.length,
                of: { _tag: "task", where: { add: [r.key] } },
              },
            }
          : {}),
        skipped: limit === undefined ? skipped : groupSkips(skipped),
        notices: terms.map((n) => noticeView(n, "0", false)),
      };
    });

  // ---- `plan`: decoded here, each draft's choices checked key by key
  // against the layer they would land in, so one bad value never refuses
  // the call; Tasks resolves.

  // A draft's choices: a key this core doesn't know refuses the call
  // (`unsupported`, as everywhere); a value it refuses is reported on that
  // choice (`invalid`) and left out; a question or a choice it doesn't act
  // on yet is reported `not_built`.  `ask`, `accepted` and `"*"` stay in the
  // draft, as the layer would hold them.
  const checkChoices = (choices: Obj | null | undefined, def: Def, at: Path) =>
    Effect.gen(function* () {
      const checked: { invalid: Record<string, Obj>; notBuilt: Array<string> } = {
        invalid: {},
        notBuilt: [],
      };
      if (choices === null || choices === undefined) return { choices, checked };
      const kept: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(choices)) {
        const r = decodeStrict(def, { [k]: v });
        if (Result.isFailure(r)) {
          const f = r.failure as {
            readonly _tag: string;
            readonly message: string;
            readonly problems: ReadonlyArray<{
              readonly path: Path;
              readonly code: string;
              readonly message: string;
              readonly params?: unknown;
              readonly allowed?: ReadonlyArray<unknown>;
              readonly expected?: ReadonlyArray<unknown>;
            }>;
          };
          if (f._tag === "unsupported")
            return yield* refuse({
              _tag: "unsupported",
              message: f.message,
              problems: f.problems
                .filter((x) => x.code === "unsupported")
                .map((x) => ({ ...x, path: [...at, ...x.path] })),
            });
          const first = f.problems[0];
          checked.invalid[k] = {
            value: v,
            code: first?.code ?? "invalid",
            message: first?.message ?? problemCodes.invalid.message,
            ...(first?.params === undefined ? {} : { params: first.params }),
            ...(first?.allowed === undefined ? {} : { allowed: first.allowed }),
            ...(first?.expected === undefined ? {} : { expected: first.expected }),
          };
          continue;
        }
        if (k !== "*" && v !== null && !isBuilt(k, v)) checked.notBuilt.push(k);
        kept[k] = v;
      }
      return { choices: kept, checked: checked as Checked };
    });

  // Refuses a draft under a profile there is none of, as the add or the edit
  // it drafts would skip it, naming those there are.  A hidden one plans.
  const checkProfile = (key: unknown, at: Path) =>
    Effect.gen(function* () {
      if (typeof key !== "string" || (yield* settings.used(key, 0)) !== undefined) return;
      return yield* refuse({
        _tag: "invalid",
        message: refusals.invalid.message,
        problems: [
          {
            path: [...at, "profile"],
            ...said("not_found"),
            allowed: yield* settings.profileKeys(),
          },
        ],
      });
    });

  const plan = (p: Obj, session: Session) =>
    Effect.gen(function* () {
      const offer = p["offer"] as Obj | undefined;
      if (offer?.["_tag"] === "input")
        return yield* refuse(notBuilt(["offer"], "another input's offer"));
      const sample = offer?.["libraryType"] as string | undefined;
      const of = p["of"] as Obj;
      const light = p["light"] === true ? { light: true as const } : {};
      if (p["light"] === true && of["_tag"] !== "links" && of["_tag"] !== "add")
        return yield* refuse(notBuilt(["light"], "a light plan of an edit"));
      const alike = p["alike"] === true ? { alike: true as const } : {};
      if (p["alike"] === true && of["_tag"] !== "links" && of["_tag"] !== "add")
        return yield* refuse(notBuilt(["alike"], "plans an edit's tasks share"));
      if (p["alike"] === true && p["light"] === true)
        return yield* refuse(notBuilt(["alike"], "shared plans in a light plan, which has none"));
      let req: PreviewOf;
      if (of["_tag"] === "links")
        req = { _tag: "links", inputs: of["inputs"] as Array<Obj>, ...light, ...alike };
      else if (of["_tag"] === "add") {
        const inputs = (of["inputs"] as ReadonlyArray<{ _tag: string }> | undefined) ?? [];
        const unbuilt =
          inputsNotBuilt(inputs, ["of", "inputs"]) ??
          ownOnSeveral(inputs, of["choices"] as Obj | undefined, ["of", "choices"]);
        if (unbuilt !== undefined) return yield* refuse(unbuilt);
        const { _tag, ...draft } = of;
        const c = yield* checkChoices(draft["choices"] as Obj | undefined, Layer, [
          "of",
          "choices",
        ]);
        const drafted = draftNotBuilt(of, ["of"]);
        if (drafted !== undefined) return yield* refuse(drafted);
        yield* checkProfile(of["profile"], ["of"]);
        req = {
          _tag: "add",
          draft: { ...draft, ...(c.choices === undefined ? {} : { choices: c.choices }) },
          checked: c.checked,
          ...light,
          ...alike,
        };
      } else {
        const items: Array<{ ref: Obj; patch: Obj; checked: Checked }> = [];
        for (const [n, item] of (of["batch"] as ReadonlyArray<Obj>).entries()) {
          const ref = item["ref"] as Obj;
          const patch = (item["patch"] as Obj | undefined) ?? {};
          // Get subtitles' choices are the draft's of a result, or of downloads.
          const get = (patch["subtitles"] as { readonly get: Obj } | undefined)?.get;
          const at = get === undefined ? (["choices"] as const) : (["subtitles", "get"] as const);
          const given = get ?? (patch["choices"] as Obj | null | undefined);
          const def =
            ref["_tag"] === "profile"
              ? ProfileLayerPatch
              : ref["_tag"] === "defaults"
                ? ref["libraryType"] === undefined
                  ? DefaultsLayerPatch
                  : TypeLayerPatch
                : LayerPatch;
          const c = yield* checkChoices(given, def, ["of", "batch", n, "patch", ...at]);
          if (ref["_tag"] === "task" || ref["_tag"] === "add")
            yield* checkProfile(patch["profile"], ["of", "batch", n, "patch"]);
          items.push({
            ref,
            patch: { ...patch, ...(c.choices === undefined ? {} : { choices: c.choices }) },
            checked: c.checked,
          });
        }
        req = { _tag: "edit", items };
      }
      const answer = yield* tasks.preview(req, session, sample);
      if (deps.fetchTorrent === undefined) return answer;
      const said = (ip: Obj | undefined) =>
        ip?.["ignored"] !== undefined && isTorrent((ip["input"] as Obj)["url"])
          ? { ...ip, ignored: { code: "torrent", message: english(ignored.torrent, {}) } }
          : ip;
      const { inputs, planned } = answer as {
        readonly inputs?: ReadonlyArray<Obj>;
        readonly planned: ReadonlyArray<Obj>;
      };
      return {
        ...answer,
        ...(inputs === undefined ? {} : { inputs: inputs.map(said) }),
        planned: planned.map((x) =>
          x["input"] === undefined ? x : { ...x, input: said(x["input"] as Obj) },
        ),
      };
    });

  // ---- Writes.

  interface Item {
    readonly ref: Obj;
    readonly patch?: Obj;
    readonly revision?: string;
    readonly forGood?: ReadonlyArray<string>; // a removal's
    // An item's removal: what its question listed, and the person's word on
    // what is of unknown origin.
    readonly listed?: string;
    readonly unknownToo?: true;
    // A profile action's rows as the caller reviewed them.
    readonly review?: ReadonlyArray<{
      choice: string;
      before?: unknown;
      after: unknown;
      saved?: { layer: string; version: number };
    }>;
  }

  // A Back intent with the rows its item reviewed, or a choices
  // write the core built with the rows it read them from.
  const reviewOf = (patch: Obj, item: Item) =>
    patch["back"] === undefined
      ? patch["choices"] === undefined || item.review === undefined
        ? {}
        : { review: item.review }
      : {
          back: {
            ...(patch["back"] as Obj),
            ...(item.review === undefined ? {} : { review: item.review }),
          },
        };

  // What one item writes, with a `not_built` skip for each part of it this
  // core doesn't serve (ARCHITECTURE.md, Contract and handshake, "`edit`
  // takes a batch"); `skip` when nothing of it is served.
  type Planned = { readonly skips: ReadonlyArray<Obj> } & (
    | { readonly _tag: "skip"; readonly item: Item }
    | {
        readonly _tag: "follow";
        readonly key: ItemKey;
        readonly follow?: { readonly link: string; readonly title?: string };
        readonly item: Item;
      }
    | { readonly _tag: "take_out"; readonly key: ItemKey; readonly item: Item }
    | { readonly _tag: "put_back"; readonly key: ItemKey; readonly item: Item }
    | { readonly _tag: "itemRemove"; readonly key: ItemKey; readonly item: Item }
    | {
        readonly _tag: "limits";
        readonly site: string;
        readonly account: string | undefined;
        readonly to: LimitsPatch | null;
        readonly item: Item;
      }
    | {
        readonly _tag: "own_folder";
        readonly id: string; // empty for a new one
        readonly act:
          | { readonly _tag: "add"; readonly path: string }
          | { readonly _tag: "course"; readonly path: string; readonly is: boolean }
          | { readonly _tag: FolderAct };
        readonly item: Item;
      }
    | {
        readonly _tag: "get_missing";
        readonly key: ItemKey;
        readonly sizeOk?: SizeOk;
        readonly item: Item;
      }
    | { readonly _tag: "settings"; readonly item: Item; readonly n: number; readonly ends?: number }
    // What the modules of texts and answers do.
    | { readonly _tag: "theirs"; readonly item: Item }
    | { readonly _tag: "tool"; readonly tool: string; readonly item: Item }
    // The queue's Sleep when done, and what only the app sends about it.
    | { readonly _tag: "whenDone"; readonly on: boolean; readonly item: Item }
    | { readonly _tag: "stopText"; readonly item: Item }
    | { readonly _tag: "textAgain"; readonly item: Item }
    | { readonly _tag: "sleep"; readonly item: Item }
    | { readonly _tag: "playing"; readonly plays: boolean; readonly item: Item }
    | { readonly _tag: "encoder"; readonly encoder: string; readonly item: Item }
    | { readonly _tag: "restore_encoder"; readonly encoder: string; readonly item: Item }
    | { readonly _tag: "look_for_update"; readonly item: Item }
    | { readonly _tag: "tip_shown"; readonly tip: typeof TipId.strict.Type; readonly item: Item }
    | {
        readonly _tag: "update";
        readonly version: string | null;
        // The portable version's way of taking it; none for an `update`.
        readonly portable?: Take;
        readonly item: Item;
      }
    | { readonly _tag: "dismiss"; readonly ids: ReadonlyArray<string>; readonly item: Item }
    | {
        readonly _tag: "task";
        readonly ref: TaskRef;
        readonly patch: TaskPatch;
        readonly item: Item;
      }
    | { readonly _tag: "add"; readonly key: string; readonly patch: AddPatch; readonly item: Item }
    // A done task's or a result's main file, or a file or a document in a
    // folder of the person's own, opened in its app (`open`).
    | {
        readonly _tag: "open";
        readonly ref:
          | TaskRef
          | { readonly _tag: "result"; readonly id: string }
          | { readonly _tag: "found_file" | "beside_file"; readonly id: string };
        readonly how: "usual" | "ask";
        readonly item: Item;
      }
    // Find it on a result (`locate`), with the file the user picked, if any.
    | {
        readonly _tag: "locate";
        readonly id: string;
        readonly file: string | undefined;
        readonly item: Item;
      }
    // Get subtitles for the videos of downloads.
    | {
        readonly _tag: "subtitlesOf";
        readonly ref: TaskRef;
        readonly get: Obj;
        readonly item: Item;
      }
    // Get the transcript or subtitles of a result, their Stop, or a save of
    // the transcript (`transcript`, `subtitles`).
    | {
        readonly _tag: "transcript";
        readonly id: string;
        readonly act: TranscriptAct;
        readonly item: Item;
      }
    | { readonly _tag: "removeAdd"; readonly key: string; readonly item: Item }
    | { readonly _tag: "queue"; readonly want: "go" | "paused"; readonly item: Item }
    // A feedback send: its patch is the send itself.
    | {
        readonly _tag: "feedback";
        readonly item: Item;
        // The screenshots, checked and stripped of metadata.
        readonly images: ReadonlyArray<Uint8Array>;
      }
    // A vote, sent as a feedback send is.
    | { readonly _tag: "vote"; readonly item: Item }
    // A client's crash, kept among the diagnostics' (crashes.ts).
    | { readonly _tag: "crash"; readonly item: Item }
    // The import's answer: its patch is what it ticks.
    | { readonly _tag: "import"; readonly item: Item }
    // Reset Arroxy: its patch is the parts and the person's yes to them.
    | { readonly _tag: "reset"; readonly item: Item }
    | { readonly _tag: "signin"; readonly site: string; readonly item: Item }
    // A push to a set of sign-ins, or a sign-in's removal.
    | { readonly _tag: "signinPush"; readonly where: Obj; readonly item: Item }
    | { readonly _tag: "signinRemove"; readonly target: string | Obj; readonly item: Item }
    // A result's removal, by its id or the `where` that names results.
    | { readonly _tag: "resultRemove"; readonly target: string | Obj; readonly item: Item }
  );

  const openHow = (open: unknown) => (open === true ? "usual" : "ask");

  // `open`: a done task's main file, the first of its record's media, or a
  // result's (Library's `mainFile`), or a file in a folder of the person's own, in its app, on the core's own computer
  // alone.  Opened is a change; the file revealed instead is
  // unchanged, and any other answer refused, each with its reason
  // (`not_opened`); a result never recorded, or removed, is `not_found`.
  // Asked with which app, it is unchanged too: what the person picks isn't told.
  const openItem = (
    x: Extract<Planned, { _tag: "open" }>,
    dryRun: boolean,
    session: Session,
    own: boolean,
  ) =>
    Effect.gen(function* () {
      const report = (
        outcome: string,
        skipped: ReadonlyArray<Obj>,
        told: ReadonlyArray<Obj> = [],
      ) => ({
        ref: x.item.ref,
        outcome,
        changed: outcome === "changed" ? [["open"]] : [],
        skipped,
        reach: noReach,
        notices: told,
      });
      const not = (why: string, outcome = "refused") =>
        report(outcome, [skipEntry("not_opened", { why }, ["patch", "open"], 1, x.item.ref)]);
      if (!own) return not("not_here");
      if (!("id" in x.ref))
        return report("refused", [skipEntry("not_settable", {}, ["ref"], 1, x.item.ref)]);
      const notFound = report("refused", [skipEntry("not_found", {}, undefined, 1, x.item.ref)]);
      let file: unknown;
      if (x.ref._tag === "result") {
        const main = yield* deps.results.mainFile(x.ref.id);
        if (main === undefined || main.state === "deleted") return notFound;
        if (main.state === "offline") return not("offline");
        if (main.state !== "present") return not("no_file");
        file = main.path;
      } else if (x.ref._tag === "found_file" || x.ref._tag === "beside_file") {
        const at =
          x.ref._tag === "beside_file"
            ? yield* deps.folders?.besideAt(x.ref.id) ?? Effect.succeed(undefined)
            : ((yield* deps.folders?.fileAt(x.ref.id) ?? Effect.succeed(undefined)) ??
              (yield* theirs?.fileAt(x.ref.id) ?? Effect.succeed(undefined)));
        if (at === undefined) return notFound;
        if (at.driveAway) return not("offline");
        file = at.path;
      } else {
        const rec = yield* tasks.taskRecord(x.ref.id, false);
        if (rec === undefined) return notFound;
        if ((rec["state"] as Obj | undefined)?.["_tag"] !== "done") return not("not_done");
        // Its file on a drive unplugged is offline, never gone.
        if ((rec["result"] as Obj | undefined)?.["state"] === "offline") return not("offline");
        // A subtitles-only task's media is an output per track, one left out
        // having no file.
        file = (rec["outputs"] as ReadonlyArray<Obj>)
          .filter((o) => o["output"] === "media")
          .flatMap((o) => o["files"] as ReadonlyArray<unknown>)[0];
      }
      if (typeof file !== "string") return not("no_file");
      const opened = yield* (
        deps.open?.(
          file,
          dryRun,
          x.how === "ask" ? { language: yield* languageFor(session) } : undefined,
        ) ?? Effect.succeed("failed" as const)
      );
      if (opened === "asked")
        return report(
          "unchanged",
          [],
          dryRun
            ? []
            : [
                {
                  id: randomId("n"),
                  code: "asked_on_screen",
                  message: notices.asked_on_screen.message,
                  cause: notices.asked_on_screen.cause,
                  at: rfc3339(yield* now),
                  actions: [],
                },
              ],
        );
      return opened === "opened"
        ? report("changed", [])
        : opened === "shown" || opened === "no_app"
          ? not(opened, "unchanged")
          : not(opened === "missing" ? "no_file" : opened);
    });

  // `transcript`: a second Get while one goes on, and a Stop with none, change
  // nothing, as does Get subtitles while its file is away; a result removed, or whose item's link nobody knows, is `not_found`.
  // Save writes to the result's drive, so its `saving` runs once the edit's
  // lock is let go, and answers the report.
  const transcriptItem = (
    x: Extract<Planned, { _tag: "transcript" }>,
    dryRun: boolean,
    session: Session,
  ) =>
    Effect.gen(function* () {
      const report = (outcome: string, skipped: ReadonlyArray<Obj> = []) => ({
        ref: x.item.ref,
        outcome,
        changed: outcome === "changed" ? Object.keys(x.item.patch ?? {}).map((k) => [k]) : [],
        skipped,
        reach: noReach,
        notices: [],
      });
      const rec = yield* resultRecord(x.id);
      if (rec === undefined || rec.state === "deleted")
        return {
          report: report("refused", [skipEntry("not_found", {}, undefined, 1, x.item.ref)]),
        };
      if (typeof x.act === "object" && "save" in x.act) {
        const { save, which, under } = x.act;
        // A dry run writes nothing, so it can't say where.
        if (dryRun) return { report: report("changed") };
        const saving = Effect.gen(function* () {
          const s = yield* deps.results.saveTranscript(x.id, save, which, under);
          if (s._tag === "not")
            return report("refused", [
              skipEntry("not_saved", { why: s.why }, ["patch", "transcript"], 1, x.item.ref),
            ]);
          const params = { path: s.path };
          return {
            ...report(s.made ? "changed" : "unchanged"),
            notices: [
              {
                id: randomId("n"),
                code: "file_saved",
                params,
                message: english(notices.file_saved, params),
                cause: notices.file_saved.cause,
                at: rfc3339(yield* now),
                actions: [],
              },
            ],
          };
        });
        return { report: report("unchanged"), saving };
      }
      const code =
        x.act === "stop" ? "stop_text" : x.act === "get" ? "get_transcript" : "get_subtitles";
      const offer = (rec.actions ?? []).find((a) => a.code === code);
      if (offer === undefined || "unavailable" in offer) return { report: report("unchanged") };
      if (dryRun) return { report: report("changed") };
      const done =
        x.act === "stop"
          ? yield* tasks.transcript.stop(x.id, session)
          : (yield* x.act === "get"
              ? tasks.transcript.get(x.id, session)
              : tasks.transcript.getSubtitles(x.id, x.act.subtitles, session)) === "started";
      return { report: report(done ? "changed" : "unchanged") };
    });

  // `locate`, Find it: checked under the edit's lock, where a result never
  // recorded, or removed, is `not_found`, one changed since the revision
  // the item names `changed_since`, and a file named from any computer but
  // the core's own `this_device_only`; what passes searches the disk once
  // the lock is let go (`search`), as a removal trashes.  Its report: per
  // file, `file_relocated` (and `file_differs`) among its notices for one
  // it relocated, `not_located` among its skips for one it didn't, with
  // Point at the file and Use this file for each candidate among its
  // actions; a picked file's folder no look-in folder holds joins the
  // setting `library.look_in`, told by `look_in_added`, unless the core
  // turns the Library off.  A dry run says
  // what it would relocate and writes nothing.
  const locateItem = (
    x: Extract<Planned, { _tag: "locate" }>,
    own: boolean,
    dryRun: boolean,
    write: {
      readonly who: { readonly device: string; readonly client: string };
      readonly at: Micros;
    },
  ) =>
    Effect.gen(function* () {
      const refused = (skip: Obj) => ({
        report: {
          ref: x.item.ref,
          outcome: "refused",
          changed: [],
          skipped: [skip],
          reach: noReach,
          notices: [],
        } as Obj,
      });
      const rec = yield* deps.results.resultRecord(x.id);
      if (rec === undefined || rec["state"] === "deleted")
        return refused(skipEntry("not_found", {}, undefined, 1, x.item.ref));
      if (x.item.revision !== undefined && x.item.revision !== rec["revision"])
        return refused(skipEntry("changed_since", {}, undefined, 1, x.item.ref));
      if (x.file !== undefined && !own)
        return refused(
          skipEntry(
            "this_device_only",
            {
              command: commandLine([
                "arroxy",
                "result",
                "pick-result-file",
                x.id,
                "--file",
                x.file,
              ]),
            },
            ["patch", "locate", "file"],
            1,
            x.item.ref,
          ),
        );
      const search = Effect.gen(function* () {
        const located = yield* deps.results.locate(x.id, x.file, dryRun);
        if (located._tag === "not_found")
          return refused(skipEntry("not_found", {}, undefined, 1, x.item.ref)).report;
        const at = rfc3339(yield* now);
        const notice = (code: keyof typeof notices, params: Obj) => ({
          id: randomId("n"),
          code,
          params,
          message: english(notices[code], params),
          cause: notices[code].cause,
          at,
          actions: [],
        });
        const said_: Array<Obj> = [];
        const skipped: Array<Obj> = [];
        const candidates: Array<string> = [];
        for (const f of located.files)
          if (f._tag === "relocated") {
            said_.push(
              notice("file_relocated", {
                path: f.to,
                from: f.from,
                output: f.output,
                by: f.by,
                ...(f.result === x.id ? {} : { of: { _tag: "result", id: f.result } }),
              }),
            );
            if (f.by === "pick" && f.changed) said_.push(notice("file_differs", { path: f.to }));
          } else {
            candidates.push(...(f.candidates ?? []));
            skipped.push(
              skipEntry(
                "not_located",
                {
                  path: f.from,
                  why: f.why,
                  ...(f.file === undefined ? {} : { file: f.file }),
                  ...(f.candidates === undefined ? {} : { candidates: f.candidates }),
                },
                ["patch", "locate"],
                1,
                x.item.ref,
              ),
            );
          }
        // The pick's folder joins those the user added, written at the
        // revision it was read at, so an edit that lands between is kept;
        // not while the setting's area is off, where no one could see it.
        if (located.lookIn !== undefined && !dryRun && isSettingKey("library.look_in")) {
          const folder = located.lookIn;
          let added = false;
          for (let tries = 0; tries < 5 && !added; tries++) {
            const was = yield* settings.read("library.look_in");
            const before = Array.isArray(was.value) ? (was.value as ReadonlyArray<string>) : [];
            if (before.some((f) => path.resolve(f) === folder)) {
              added = true;
              break;
            }
            const w = yield* settings.write(
              [
                {
                  ref: { _tag: "setting", key: "library.look_in" },
                  patch: { value: [...before, folder] },
                  revision: String(was.revision),
                },
              ],
              { dryRun: false, atomic: false, ...write },
            );
            if (w._tag === "done" && w.results[0]?.outcome !== "refused") {
              yield* deps.lookInChanged ?? Effect.void;
              said_.push(notice("look_in_added", { folder }));
              added = true;
            }
          }
          // Edited by others at every try: the folder isn't added.
          if (!added)
            skipped.push(
              skipEntry("changed_since", {}, ["patch", "locate", "file"], 1, x.item.ref, {
                _tag: "setting",
                key: "library.look_in",
              }),
            );
        }
        const ref = x.item.ref;
        const locate = (file?: string) => ({
          _tag: "edit",
          batch: [{ ref, patch: { locate: file === undefined ? {} : { file } } }],
        });
        const relocated = located.files.some((f) => f._tag === "relocated");
        return {
          ref,
          outcome: relocated ? "changed" : skipped.length > 0 ? "refused" : "unchanged",
          changed: relocated ? [["locate"]] : [],
          skipped,
          reach: noReach,
          notices: said_,
          ...(skipped.length === 0
            ? {}
            : {
                actions: [
                  {
                    code: "pick_result_file",
                    message: actions.pick_result_file.message,
                    call: locate(),
                    slots: [{ at: ["batch", 0, "patch", "locate", "file"], need: "file" }],
                  },
                  ...candidates.map((path) => ({
                    code: "use_this_file",
                    params: { path },
                    message: english(actions.use_this_file, { path }),
                    call: locate(path),
                  })),
                ],
              }),
        } as Obj;
      });
      // Until the search answers, the report says the checks passed.
      return {
        report: {
          ref: x.item.ref,
          outcome: "unchanged",
          changed: [],
          skipped: [],
          reach: noReach,
          notices: [],
        } as Obj,
        search,
      };
    });

  // The import's answer: its check, which `edit` runs under its lock, and
  // the answer, which reads old Arroxy's file before it writes, once the
  // lock is released, as a feedback send runs.  The report is the check's
  // until the answer's takes its place.  No question open refuses it as
  // `not_found`, one answered first as `import_answered`, and settings that
  // couldn't come over then as `import_failed`, the question still open; it carries no
  // revision, since it is read against the file as it is when it comes.
  // What it wrote reaches the modules that read settings as a settings
  // write's does, since it may write any of them.
  const importItem = (item: Item, dryRun: boolean, own: boolean, by: string) =>
    Effect.gen(function* () {
      const ref = item.ref;
      const outcome = (o: ImportOutcome | "asking") =>
        o === "done" || o === "asking" || o === "unchanged"
          ? {
              ref,
              outcome: o === "unchanged" ? o : "changed",
              changed: o === "unchanged" ? [] : [["groups"], ["profiles"]],
              skipped: [],
              reach: noReach,
              notices: [],
            }
          : {
              ref,
              outcome: "refused",
              changed: [],
              skipped: [
                o === "answered"
                  ? skipEntry("import_answered", {}, undefined, 1, ref)
                  : typeof o === "object"
                    ? skipEntry("import_failed", { why: o.failed }, undefined, 1, ref)
                    : skipEntry("not_found", {}, undefined, 1, ref),
              ],
              reach: noReach,
              notices: [],
            };
      const answering = deps.upgradeImport;
      if (item.revision !== undefined)
        return {
          report: {
            ...outcome("not_asked"),
            skipped: [skipEntry("not_built", {}, ["revision"], 1, ref)],
          },
        };
      const answer = item.patch as {
        readonly groups?: ReadonlyArray<string>;
        readonly profiles?: ReadonlyArray<string>;
        readonly everything?: true;
        readonly signIns?: {
          readonly copied?: true;
          readonly spared?: ReadonlyArray<string>;
          readonly failed?: typeof ImportFailed.strict.Type;
        };
      };
      // Explore's sign-ins are this computer's: another device neither
      // takes them nor says they were copied.
      const elsewhere = (args: ReadonlyArray<string>) => ({
        report: {
          ...outcome("not_asked"),
          skipped: [
            skipEntry("this_device_only", { command: commandLine(args) }, ["groups"], 1, ref),
          ],
        },
      });
      const { signIns } = answer;
      if (signIns !== undefined) {
        if (!own) return elsewhere(["arroxy", "import", "show"]);
        const told = (changed: boolean) => ({
          ...outcome("done"),
          outcome: changed ? "changed" : "unchanged",
          changed: changed ? [["signIns"]] : [],
        });
        return {
          report: told(false),
          // It asks each site whether its sign-in stands, which may take a
          // while, so it runs once `writes` is released.
          ...(answering === undefined || dryRun
            ? {}
            : {
                answer: Effect.map(
                  answering.signInsCopied(
                    signIns.copied === true ? undefined : (signIns.failed ?? "error"),
                    signIns.spared,
                  ),
                  told,
                ),
              }),
        };
      }
      const state = answering === undefined ? "not_asked" : yield* answering.state;
      const named = answer.groups ?? [];
      const bringHere = [
        "arroxy",
        "import",
        "bring",
        ...named.flatMap((g) => ["--group", g]),
        ...(answer.profiles ?? []).flatMap((p) => ["--profile", p]),
      ];
      if (state === "asking" && !own && named.includes(SIGN_INS) && answer.everything !== true)
        return elsewhere(bringHere);
      if (answering === undefined || state !== "asking" || dryRun)
        return { report: outcome(state) };
      // Everything: each group and profile old Arroxy's file has as the
      // answer reads it, which Host's answer resolves.
      const ticked: ImportTicked =
        answer.everything === true
          ? "everything"
          : { groups: named, profiles: answer.profiles ?? [] };
      // Every task and sign-in is changing from before the answer commits
      // until the modules have taken what it wrote, as a settings write's;
      // the route and the sign-in source move only with their groups.
      const ticks = (g: string) => ticked === "everything" || ticked.groups.includes(g);
      // Settings announces what the import writes.  A record that follows
      // the answer itself, as a device's first start, which moves on with
      // it, or another record's change, as how many devices a profile has,
      // isn't written, so each that may is announced once the answer has
      // landed.  Without it, a window whose answer writes no setting, as
      // Start fresh, stays on the import's step.
      const announced = Effect.gen(function* () {
        const changes: ReadonlyArray<Change> = [
          ...everyDefaults,
          ...(yield* settings.deviceIds()).map((key): Change => ({ type: "device", key })),
          ...(yield* settings.profileKeys()).map((key): Change => ({ type: "profile", key })),
          ...Object.keys(settingFields).map((key): Change => ({ type: "setting", key })),
        ];
        yield* Effect.forEach(changes, (c) => hub.publish(c), { discard: true });
      }).pipe(Effect.orDie);
      const took = Effect.all([
        announced,
        tasks.recheckVersions,
        deps.settingsChanged,
        ticks("sign_in") ? deps.signInSourceChanged : Effect.void,
        ticks("network") ? deps.routeChanged : Effect.void,
      ]);
      return {
        report: outcome(state),
        answer: hub.changing(
          { type: "task" },
          hub.changing(
            { type: "signin" },
            Effect.flatMap(answering.answer(ticked, named, own, by), (o) =>
              Effect.as(
                // One that failed still turned usage reports off.
                o === "done" || typeof o === "object" ? took : Effect.void,
                // All it asks about is decided on this computer alone.
                o === "unchanged" && !own
                  ? elsewhere(
                      ticked === "everything"
                        ? ["arroxy", "import", "bring", "--group", SIGN_INS]
                        : ["arroxy", "import", "show"],
                    ).report
                  : outcome(o),
              ),
            ),
          ),
        ) as Effect.Effect<Obj, unknown>,
      };
    });

  // A feedback send's check, which `edit` runs under its lock, and the send
  // itself, which it runs once the lock is released: a request on a
  // bad route takes up to ten seconds, and no other write waits for it.  The
  // report is the check's, until the send's takes its place.  A send that
  // names the revision the person was shown, as the item's or as
  // `diagnostics`, sends that record (`keptReports`) or nothing, so it never
  // sends text they didn't see.
  const feedbackItem = (item: Item, images: ReadonlyArray<Uint8Array>, session: Session) =>
    Effect.gen(function* () {
      const ref = item.ref;
      const refused = (skip: ReturnType<typeof skipEntry>, revision?: string) => ({
        ref,
        ...(revision === undefined ? {} : { revision }),
        outcome: "refused",
        changed: [],
        skipped: [skip],
        reach: noReach,
        notices: [],
      });
      // A vote's ref names no download.
      const about = (ref as { readonly about?: string }).about;
      const wrote = item.patch as {
        readonly message: string;
        readonly contact?: string;
        readonly keepContact?: boolean;
        readonly diagnostics?: string | boolean;
        readonly links?: ReadonlyArray<{ readonly id: string }>;
        readonly linksOk?: ReadonlyArray<{ readonly id: string }>;
      };
      // The two places a send names what the person was shown, which must be
      // one record.  Found before the current one is read, which is kept too
      // and may push the oldest out.
      const inPatch = typeof wrote.diagnostics === "string" ? wrote.diagnostics : undefined;
      const named = item.revision ?? inPatch;
      const found = named === undefined ? undefined : keptReports.get(reportKey(about, named));
      const current = yield* feedbackRecord(session, about);
      const feedback = deps.feedback;
      if (current === undefined || feedback === undefined)
        return { report: refused(skipEntry("not_found", {}, undefined, 1, ref)) };
      // A send that names none sends the current one.
      const next = named ?? current.revision;
      const shown = found ?? keptReports.get(reportKey(about, next));
      const stale =
        shown === undefined
          ? item.revision === undefined
            ? ["patch", "diagnostics"]
            : ["revision"]
          : inPatch !== undefined && inPatch !== next
            ? ["patch", "diagnostics"]
            : undefined;
      if (shown === undefined || stale !== undefined)
        // With the revision a client sends next.
        return {
          report: refused(skipEntry("changed_since", {}, stale, 1, ref), current.revision),
        };
      const wanted = new Set((wrote.links ?? []).map((t) => t.id));
      const links = shown.links.filter((l) => wanted.has(l.task));
      const path = ["patch", "links"];
      if (links.length < wanted.size)
        return { report: refused(skipEntry("changed_since", {}, path, 1, ref), current.revision) };
      const agreed = new Set((wrote.linksOk ?? []).map((t) => t.id));
      if (agreed.size !== wanted.size || links.some((l) => !agreed.has(l.task))) {
        const asked = links.map(({ task, title, link }) => ({ task, title, link }));
        const params = { count: links.length, links: asked };
        return { report: refused(skipEntry("links_unconfirmed", params, path, 1, ref), next) };
      }
      const report = {
        ref,
        revision: next,
        outcome: "sent",
        changed: [],
        skipped: [],
        reach: noReach,
        notices: [],
      };
      const contact = wrote.contact?.trim();
      const send = Effect.gen(function* () {
        const sent = yield* feedback.send(
          {
            message: wrote.message.trim(),
            ...(contact === undefined || contact === "" ? {} : { contact }),
            app: shown.app,
            platform: shown.platform,
            language: shown.language,
            ...(wrote.diagnostics === false ? {} : { diagnostics: shown.diagnostics }),
            ...(links.length === 0
              ? {}
              : {
                  links: links.map(({ row, link }) =>
                    wrote.diagnostics === false ? { link } : { row, link },
                  ),
                }),
          },
          images,
          about,
          ref["_tag"] === "vote" ? undefined : audienceOf(session),
        );
        if (sent._tag === "not_sent") {
          const params = { minutes: Math.ceil((sent.seconds ?? 0) / 60) };
          return refused(skipEntry("feedback_not_sent", params, undefined, 1, ref), next);
        }
        if (wrote.keepContact !== true)
          yield* feedback.remember(contact === "" ? undefined : contact);
        const at = rfc3339(yield* now);
        const told = <C extends "feedback_sent" | "feedback_sent_without_images">(
          code: C,
          params: Obj,
        ) => ({
          id: randomId("n"),
          code,
          params,
          message: english(notices[code], params),
          cause: notices[code].cause,
          at,
          actions: [],
        });
        const missing = sent.unstored;
        return {
          ...report,
          notices: [
            told("feedback_sent", { report: sent.report }),
            ...(missing > 0 ? [told("feedback_sent_without_images", { count: missing })] : []),
          ],
        } as Obj;
      });
      return { report, send };
    });

  // The votes this core sent, absent where it has no feedback address.
  const voteRecord = Effect.map(votes.voted, (v) =>
    v === undefined
      ? undefined
      : ({
          _tag: "vote",
          ref: { _tag: "vote" },
          revision: createHash("sha256")
            .update(JSON.stringify([v.features, v.languages]))
            .digest("hex")
            .slice(0, 16),
          message: `${v.features.length + v.languages.length} votes sent`,
          notices: [],
          actions: [],
          features: [...v.features],
          languages: [...v.languages],
        } as Obj),
  );

  // A vote (writes.ts, `VoteSend`), as votes.ts plans it: the feedback send
  // of its words alone, with no diagnostics and the person's contact kept,
  // kept as sent once it went.
  const voteItem = (item: Item, session: Session, dryRun: boolean) =>
    Effect.gen(function* () {
      const ref = item.ref;
      const report = (outcome: string, skipped: ReadonlyArray<Obj> = []) => ({
        report: { ref, outcome, changed: [], skipped, reach: noReach, notices: [] } as Obj,
        send: undefined as Effect.Effect<Obj> | undefined,
      });
      const plan = yield* votes.plan<Obj>(item.patch as never);
      if (plan._tag === "none")
        return report("refused", [skipEntry("not_found", {}, undefined, 1, ref)]);
      if (plan._tag === "shipped")
        return report("refused", [
          skipEntry("language_shipped", { language: plan.language }, ["patch", "code"], 1, ref),
        ]);
      if (plan._tag === "unchanged") return report("unchanged");
      const r = yield* feedbackItem(
        { ref, patch: { message: plan.message, diagnostics: false, keepContact: true } } as Item,
        [],
        session,
      );
      const transport = r.send;
      if (transport === undefined || dryRun) return { report: r.report as Obj, send: undefined };
      const send = plan.send(
        Effect.map(transport, (report) => ({
          report: report as Obj,
          went: (report as Obj)["outcome"] === "sent",
        })),
        { ref, outcome: "unchanged", changed: [], skipped: [], reach: noReach, notices: [] },
      );
      return { report: r.report as Obj, send };
    });

  // What only a person picks: which AI answers, and so who is sent a video's
  // words, the folder of their own that Arroxy writes notes in, what a button
  // over a chat asks that AI, and the languages they read.
  const personsOwn = [
    "translator",
    "answers_model",
    "notes_folder",
    "ready_questions",
    "your_languages",
  ];
  const planItem = (
    item: Item,
    n: number,
    removing: boolean,
    agent: boolean,
  ): Effect.Effect<Planned, { readonly [k: string]: unknown }> =>
    Effect.gen(function* () {
      const at: Path = ["batch", n];
      const tag = item.ref["_tag"];
      const skip = (path: Path) => skipEntry("not_built", {}, path, 1, item.ref);
      if (isTheirs(item, removing)) {
        // A filter this core doesn't act on would make it every download.
        if (tag === "task") yield* taskRef(item.ref, [...at, "ref"]);
        return { _tag: "theirs", item, skips: [] } as Planned;
      }
      if (agent && tag === "setting" && personsOwn.includes(String(item.ref["key"])))
        return {
          _tag: "skip",
          item,
          skips: [skipEntry("person_only", {}, undefined, 1, item.ref)],
        } as Planned;
      // Another way of sharing torrents may end that of many at once.
      if (!removing && tag === "setting" && item.ref["key"] === "torrents.sharing") {
        const { value, sharingOk } = item.patch ?? {};
        const ends =
          value === undefined
            ? 0
            : yield* Effect.orDie(deps.sharingEnds?.(value) ?? Effect.succeed(0));
        if (agent && ends > Number(sharingOk ?? 0))
          return {
            _tag: "skip",
            item,
            skips: [skipEntry("sharing_unconfirmed", { count: ends }, undefined, 1, item.ref)],
          } as Planned;
        if (ends > 0) return { _tag: "settings", item, n, ends, skips: [] } as Planned;
      }
      // Refused as it is picked, never at the first note.
      if (!removing && tag === "setting" && item.ref["key"] === "notes_folder") {
        const to = item.patch?.["value"];
        if (
          typeof to === "string" &&
          (yield* deps.parts?.notes.folderThere(to) ?? Effect.succeed(true)) === false
        )
          return {
            _tag: "skip",
            item,
            skips: [skipEntry("folder_absent", { path: to }, ["patch", "value"], 1, item.ref)],
          } as Planned;
      }
      if (removing) {
        if (tag === "profile" || tag === "profile_group")
          return { _tag: "settings", item, n, skips: [] } as Planned;
        if (tag === "signin")
          return {
            _tag: "signinRemove",
            target:
              item.ref["site"] !== undefined
                ? String(item.ref["site"])
                : (item.ref["where"] as Obj),
            item,
            skips: [],
          } as Planned;
        if (tag === "add" && item.ref["key"] !== undefined)
          return { _tag: "removeAdd", key: String(item.ref["key"]), item, skips: [] } as Planned;
        if (tag === "item")
          return {
            _tag: "itemRemove",
            key: { site: String(item.ref["site"]), id: String(item.ref["id"]) },
            item,
            skips: [],
          } as Planned;
        if (tag === "own_folder")
          return {
            _tag: "own_folder",
            id: String(item.ref["id"]),
            act: { _tag: "remove" },
            item,
            skips: [],
          } as Planned;
        // A list's results never go by what the list has: its own trash
        // keeps what the person also got by itself.
        if (
          tag === "result" &&
          (item.ref["where"] as Obj | undefined)?.["list"] !== undefined &&
          deps.off?.includes("library") !== true
        )
          return yield* refuse({
            _tag: "invalid",
            message: "A list's results are removed by moving the list to the trash",
            problems: [{ path: [...at, "ref", "where", "list"], ...said("trash_the_list") }],
          });
        if (tag === "result")
          return {
            _tag: "resultRemove",
            target:
              item.ref["id"] !== undefined ? String(item.ref["id"]) : (item.ref["where"] as Obj),
            item,
            skips: [],
          } as Planned;
        if (tag !== "task") return { _tag: "skip", item, skips: [skip(["ref"])] } as Planned;
        const ref = yield* taskRef(item.ref, [...at, "ref"]);
        return { _tag: "task", ref, patch: { remove: true }, item, skips: [] } as Planned;
      }
      const patch = item.patch ?? {};
      if (tag === "diagnostics") return { _tag: "crash", item, skips: [] } as Planned;
      if (tag === "feedback") {
        // A send carries the person's words: the schema leaves them optional
        // only for `send_report`'s call, offered before a word is written.
        if ((patch as { readonly message?: string }).message === undefined)
          return yield* refuse({
            _tag: "invalid",
            message: "A report needs a message",
            problems: [
              { path: ["batch", n, "patch", "message"], code: "missing", message: "Required" },
            ],
          });
        // The core's rule on screenshots checks them here, so a dry run
        // refuses what a send would, naming the one at fault.
        const given = (patch as { readonly images?: ReadonlyArray<string> }).images ?? [];
        const checked = deps.feedback?.check(given) ?? { images: [] };
        if ("bad" in checked)
          return yield* refuse({
            _tag: "invalid",
            message: `A screenshot must be a still WebP with no animation or extra chunks, at most ${FEEDBACK_IMAGE_SIDE} pixels on its long side`,
            problems: [
              {
                path: ["batch", n, "patch", "images", checked.bad],
                ...said("not_a_still_webp", { side: FEEDBACK_IMAGE_SIDE }),
              },
            ],
          });
        return { _tag: "feedback", item, images: checked.images, skips: [] } as Planned;
      }
      if (tag === "vote") {
        const code = (patch as { readonly code?: unknown }).code;
        if (typeof code === "string" && votes.named(code) === undefined)
          return yield* refuse({
            _tag: "invalid",
            message: "A vote for a language names one by its tag, such as pl",
            problems: [{ path: [...at, "patch", "code"], ...said("invalid") }],
          });
        return { _tag: "vote", item, skips: [] } as Planned;
      }
      if (tag === "import") return { _tag: "import", item, skips: [] } as Planned;
      if (tag === "reset_arroxy")
        return reset === undefined
          ? ({
              _tag: "skip",
              item,
              skips: [skipEntry("not_built", {}, undefined, 1, item.ref)],
            } as Planned)
          : ({ _tag: "reset", item, skips: [] } as Planned);
      if (
        tag === "profile" ||
        tag === "profile_group" ||
        tag === "defaults" ||
        tag === "setting" ||
        tag === "device" ||
        tag === "site"
      )
        return { _tag: "settings", item, n, skips: [] } as Planned;
      if (tag === "signin" && item.ref["site"] !== undefined)
        return {
          _tag: "signin",
          site: String(item.ref["site"]),
          item,
          skips: [],
        } as Planned;
      // The fields of `patch` beside `allowed`, each skipped `not_built`.
      const beside = (allowed: ReadonlyArray<string>) =>
        Object.keys(patch)
          .filter((k) => !allowed.includes(k))
          .map((k) => skip(["patch", k]));
      if (tag === "found_file" || tag === "beside_file")
        return {
          _tag: "open",
          ref: { _tag: tag, id: String(item.ref["id"]) },
          how: openHow(patch["open"]),
          item,
          skips: [],
        } as Planned;
      if (tag === "gate")
        return {
          _tag: "limits",
          site: settings.siteKeyOf(String(item.ref["site"])),
          account: patch["account"] as string | undefined,
          to: patch["limits"] as LimitsPatch | null,
          item,
          skips: beside(["account", "limits", "limitsOk"]),
        } as Planned;
      // A new folder is one with a path; else one of these at a time.
      if (tag === "own_folder") {
        const act = (["sync", "stopSync", "forgetNotFound", "readAgain"] as const).find(
          (k) => patch[k] !== undefined,
        );
        const course =
          act === undefined
            ? (patch["course"] as { readonly path: string; readonly is: boolean } | undefined)
            : undefined;
        if (item.ref["id"] !== undefined && act === undefined && course === undefined)
          return { _tag: "skip", item, skips: beside([]) } as Planned;
        return {
          _tag: "own_folder",
          id: String(item.ref["id"] ?? ""),
          act:
            course !== undefined
              ? { _tag: "course", ...course }
              : act === undefined
                ? { _tag: "add", path: String(patch["path"]) }
                : { _tag: act },
          item,
          skips: beside(course !== undefined ? ["course"] : act === undefined ? ["path"] : [act]),
        } as Planned;
      }
      // What a person writes of an item: one of these at a time.
      if (tag === "item") {
        const p = patch as {
          readonly follow?: { link: string; title?: string };
          unfollow?: true;
          takeOut?: true;
          putBack?: true;
          getMissing?: { readonly sizeOk?: SizeOk };
        };
        const key = { site: String(item.ref["site"]), id: String(item.ref["id"]) };
        const acts = (["follow", "unfollow", "takeOut", "putBack", "getMissing"] as const).filter(
          (k) => p[k] !== undefined,
        );
        const own = beside(acts.slice(0, 1));
        if (acts[0] === "getMissing")
          return { _tag: "get_missing", key, ...p.getMissing, item, skips: own } as Planned;
        if (acts[0] === "takeOut" || acts[0] === "putBack")
          return {
            _tag: acts[0] === "takeOut" ? "take_out" : "put_back",
            key,
            item,
            skips: own,
          } as Planned;
        if (p.follow === undefined)
          return p.unfollow === true
            ? ({ _tag: "follow", key, item, skips: own } as Planned)
            : ({ _tag: "skip", item, skips: own } as Planned);
        // What a person follows is a channel the core itself recognises
        // by this key, kept under the link it cleans to, never the text
        // a client typed.
        const r = deps.recognize(p.follow.link);
        const channel = r._tag === "link" ? (r.list?.key ?? r.item) : undefined;
        if (
          r._tag !== "link" ||
          r.list?.kind !== "channel" ||
          channel?.site !== key.site ||
          channel.id !== key.id
        )
          return {
            _tag: "skip",
            item,
            skips: [skipEntry("not_settable", {}, [...at, "patch", "follow", "link"], 1, item.ref)],
          } as Planned;
        return {
          _tag: "follow",
          key,
          follow: {
            link: r.cleaned,
            ...(p.follow.title === undefined
              ? {}
              : { title: Array.from(p.follow.title).slice(0, 200).join("") }),
          },
          item,
          skips: own,
        } as Planned;
      }
      // A set takes only a push; its other fields are a site's own.
      if (tag === "signin")
        return (
          patch["push"] === undefined
            ? { _tag: "skip", item, skips: beside([]) }
            : {
                _tag: "signinPush",
                where: item.ref["where"] as Obj,
                item,
                skips: beside(["push"]),
              }
        ) as Planned;
      // A result takes one intent at a time: Open, Find it or its transcript,
      // each a write of its own.  The ref names one result: no `ResultMany` member is in
      // `EditItem`, so none reaches here.
      if (tag === "result") {
        const id = String(item.ref["id"]);
        const asked = Object.keys(patch);
        if (asked.length !== 1)
          return {
            _tag: "skip",
            item,
            skips: asked.map((k) => skipEntry("not_settable", {}, ["patch", k], 1, item.ref)),
          } as Planned;
        if (patch["open"] !== undefined)
          return {
            _tag: "open",
            ref: { _tag: "result", id },
            how: openHow(patch["open"]),
            item,
            skips: [],
          } as Planned;
        const asks = (patch["subtitles"] as { readonly get: Obj } | undefined)?.get;
        const act: TranscriptAct | undefined =
          asks !== undefined
            ? { subtitles: asks }
            : (patch["transcript"] as TranscriptAct | undefined);
        // A choice about anything else is none it takes.
        const strays = Object.keys(asks ?? {}).filter((k) => !subtitleAsks.includes(k));
        if (act !== undefined)
          return {
            _tag: "transcript",
            id,
            act,
            item,
            skips: strays.map((k) =>
              skipEntry("not_settable", {}, ["patch", "subtitles", "get", k], 1, item.ref),
            ),
          } as Planned;
        const file = (patch["locate"] as { readonly file?: string } | undefined)?.file;
        return { _tag: "locate", id, file, item, skips: [] } as Planned;
      }
      if (tag === "task") {
        const ref = yield* taskRef(item.ref, [...at, "ref"]);
        // Open is a write of its own: beside another intent, none is done.
        if (patch["open"] !== undefined) {
          const others = Object.keys(patch).filter((k) => k !== "open");
          return (
            others.length === 0
              ? { _tag: "open", ref, how: openHow(patch["open"]), item, skips: [] }
              : {
                  _tag: "skip",
                  item,
                  skips: Object.keys(patch).map((k) =>
                    skipEntry("not_settable", {}, ["patch", k], 1, item.ref),
                  ),
                }
          ) as Planned;
        }
        // Get subtitles is one too, and changes nothing of the download.
        const get = (patch["subtitles"] as { readonly get: Obj } | undefined)?.get;
        if (get !== undefined) {
          const others = Object.keys(patch).filter((k) => k !== "subtitles");
          return (
            others.length === 0
              ? {
                  _tag: "subtitlesOf",
                  ref,
                  get,
                  item,
                  skips: Object.keys(get)
                    .filter((k) => !subtitleAsks.includes(k))
                    .map((k) =>
                      skipEntry("not_settable", {}, ["patch", "subtitles", "get", k], 1, item.ref),
                    ),
                }
              : {
                  _tag: "skip",
                  item,
                  skips: Object.keys(patch).map((k) =>
                    skipEntry("not_settable", {}, ["patch", k], 1, item.ref),
                  ),
                }
          ) as Planned;
        }
        const skips = beside([
          "choices",
          "versions",
          "retry",
          "startOver",
          "play",
          "signedIn",
          "rework",
          "want",
          "tryAt",
          "accountOk",
          "newLink",
          "pick",
          "rest",
          "list",
          "discard",
          "profile",
          "inheritProfile",
          "again",
          "back",
          "savedAnswer",
          "ticked",
          "speedLimit",
        ]);
        const p: TaskPatch = {
          ...(patch["choices"] === undefined ? {} : { choices: patch["choices"] as Obj | null }),
          ...(patch["versions"] === undefined
            ? {}
            : { versions: patch["versions"] as { to: number } }),
          ...(patch["retry"] === true ? { retry: true } : {}),
          ...(patch["startOver"] === true ? { startOver: true } : {}),
          ...(patch["play"] === true ? { play: true as const } : {}),
          ...(patch["signedIn"] === true ? { signedIn: true } : {}),
          ...(Array.isArray(patch["rework"])
            ? { rework: patch["rework"] as ReadonlyArray<string> }
            : {}),
          ...(patch["want"] === undefined ? {} : { want: patch["want"] as never }),
          ...(patch["tryAt"] === undefined ? {} : { tryAt: true }),
          ...(patch["accountOk"] === undefined
            ? {}
            : { accountOk: patch["accountOk"] as ReadonlyArray<string> }),
          ...(patch["newLink"] === undefined ? {} : { newLink: patch["newLink"] as string }),
          ...(patch["pick"] === undefined ? {} : { pick: patch["pick"] as Obj }),
          ...(patch["rest"] === undefined
            ? {}
            : { rest: patch["rest"] as { readonly entry?: string } }),
          ...(patch["list"] === undefined
            ? {}
            : { list: patch["list"] as NonNullable<TaskPatch["list"]> }),
          ...(patch["discard"] === true ? { discard: true as const } : {}),
          ...(patch["profile"] === undefined ? {} : { profile: patch["profile"] as string }),
          ...(patch["inheritProfile"] === true ? { inheritProfile: true as const } : {}),
          ...(patch["again"] === undefined
            ? {}
            : { again: patch["again"] as NonNullable<TaskPatch["again"]> }),
          ...(patch["savedAnswer"] === undefined
            ? {}
            : { savedAnswer: patch["savedAnswer"] as NonNullable<TaskPatch["savedAnswer"]> }),
          ...(typeof patch["ticked"] === "boolean" ? { ticked: patch["ticked"] } : {}),
          ...(patch["speedLimit"] === undefined
            ? {}
            : { speedLimit: patch["speedLimit"] as number | null }),
          ...reviewOf(patch, item),
        };
        return (
          Object.keys(p).length === 0
            ? { _tag: "skip", item, skips }
            : { _tag: "task", ref, patch: p, item, skips }
        ) as Planned;
      }
      if (tag === "queue" && patch["sleep"] === true)
        return { _tag: "sleep", item, skips: beside(["sleep"]) } as Planned;
      if (tag === "queue" && "playing" in patch)
        return {
          _tag: "playing",
          plays: patch["playing"] === true,
          item,
          skips: beside(["playing"]),
        } as Planned;
      if (tag === "queue" && patch["gettingText"] !== undefined)
        return {
          _tag: patch["gettingText"] === "again" ? "textAgain" : "stopText",
          item,
          skips: beside(["gettingText"]),
        } as Planned;
      if (tag === "queue" && "whenDone" in patch)
        return {
          _tag: "whenDone",
          on: patch["whenDone"] === "sleep",
          item,
          skips: beside(["whenDone"]),
        } as Planned;
      if (tag === "queue" && "update" in patch)
        return {
          _tag: "update",
          version: patch["update"] as string | null,
          item,
          skips: beside(["update"]),
        } as Planned;
      if (tag === "queue" && patch["lookForUpdate"] === true)
        return {
          _tag: "look_for_update",
          item,
          skips: beside(["lookForUpdate"]),
        } as Planned;
      if (tag === "queue" && patch["tipShown"] !== undefined)
        return {
          _tag: "tip_shown",
          tip: patch["tipShown"] as typeof TipId.strict.Type,
          item,
          skips: beside(["tipShown"]),
        } as Planned;
      for (const [field, take] of [
        ["switchToInstalled", "install"],
        ["newFile", "file"],
      ] as const)
        if (tag === "queue" && typeof patch[field] === "string")
          return {
            _tag: "update",
            version: patch[field],
            portable: take,
            item,
            skips: beside([field]),
          } as Planned;
      if (tag === "queue" && typeof patch["restoreEncoder"] === "string")
        return {
          _tag: "restore_encoder",
          encoder: patch["restoreEncoder"],
          item,
          skips: beside(["restoreEncoder"]),
        } as Planned;
      if (tag === "queue" && typeof patch["testEncoder"] === "string")
        return {
          _tag: "encoder",
          encoder: patch["testEncoder"],
          item,
          skips: beside(["testEncoder"]),
        } as Planned;
      if (tag === "queue" && typeof patch["retryTool"] === "string")
        return {
          _tag: "tool",
          tool: patch["retryTool"],
          item,
          skips: beside(["retryTool"]),
        } as Planned;
      if (tag === "add" && item.ref["key"] !== undefined) {
        if ((patch["schedule"] as Obj | null | undefined)?.["_tag"] === "repeat")
          return yield* refuse(notBuilt(["schedule"], "subscriptions"));
        const allowed = [
          "want",
          "choices",
          "profile",
          "versions",
          "inputs",
          "back",
          "accept",
          "clear",
          "restore",
          "remember",
          "inheritProfile",
          "speedLimit",
          "schedule",
        ];
        const p = {
          ...Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k))),
          ...reviewOf(patch, item),
        };
        return (
          Object.keys(p).length === 0 && Object.keys(patch).length > 0
            ? { _tag: "skip", item, skips: beside(allowed) }
            : {
                _tag: "add",
                key: String(item.ref["key"]),
                patch: p as AddPatch,
                item,
                skips: beside(allowed),
              }
        ) as Planned;
      }
      if (tag === "queue" && Array.isArray(patch["dismiss"]))
        return {
          _tag: "dismiss",
          ids: patch["dismiss"] as ReadonlyArray<string>,
          item,
          skips: beside(["dismiss"]),
        } as Planned;
      if (tag === "queue" && patch["want"] !== undefined)
        return {
          _tag: "queue",
          want: patch["want"] as "go" | "paused",
          item,
          skips: beside(["want"]),
        } as Planned;
      if (tag === "queue") return { _tag: "skip", item, skips: beside([]) } as Planned;
      return { _tag: "skip", item, skips: [skip(["ref"])] } as Planned;
    });

  const taskRef = (ref: Obj, at: Path) =>
    Effect.gen(function* () {
      if (typeof ref["id"] === "string") return { _tag: "task", id: ref["id"] } as TaskRef;
      return { _tag: "task", where: yield* plainTaskWhere(ref["where"] as Obj, at) } as TaskRef;
    });

  // A Back item reports where it was sent, not the choices edit it becomes:
  // its `started` skips at `["patch","back",k]` and a record it
  // can't take at `["patch","back"]`, whether the record is a task or an
  // add.  Tasks reports a stale review at `["review"]` itself.
  const backPath =
    (item: Item) =>
    <S extends { readonly code: string; readonly path?: Path | undefined }>(s: S): S => {
      if (item.patch?.["back"] === undefined) return s;
      if (s.code === "started" && s.path?.[0] === "patch" && s.path[1] === "choices")
        return { ...s, path: ["patch", "back", ...s.path.slice(2)] };
      if (s.path === undefined && s.code === "not_settable")
        return { ...s, path: ["patch", "back"] };
      return s;
    };

  // A report's outcome once `skips`, its parts skipped, are added to it.
  const skippedParts = (outcome: string, skips: ReadonlyArray<Obj>) =>
    outcome === "unchanged"
      ? withSkippedParts(
          outcome,
          skips.map((s) => ({ code: String(s["code"]) })),
        )
      : outcome;

  // Tasks' write, as the contract's report for one item.
  const reportOf = (item: Item, r: WriteResult, outcome: string = r.outcome) => ({
    ref: item.ref,
    ...(r.revision === undefined ? {} : { revision: r.revision }),
    outcome,
    changed: r.paths ?? [],
    ...(r.layer === undefined ? {} : { layer: r.layer }),
    skipped: r.skipped
      .map(backPath(item))
      .map((s) =>
        skipEntry(
          s.code as keyof typeof skips,
          s.params ?? {},
          s.path,
          s.ids.length === 0 ? 1 : s.ids.length,
          s.ids.length === 0 ? item.ref : ids(s.ids),
          s.about,
        ),
      ),
    reach: { ...noReach, tasks: { count: r.changed.length, of: ids(r.changed) } },
    notices: r.notices ?? [],
    ...((r.actions ?? []).length === 0 ? {} : { actions: r.actions }),
    ...(r.playback === undefined ? {} : { playback: r.playback }),
  });

  // Settings' items: the choices of a profile or the defaults it doesn't
  // act on yet are skipped `not_built`, never stored and ignored; a
  // `copyOf` is built by Tasks first.
  const settingsItems = (planned: ReadonlyArray<Planned>, session: Session) =>
    Effect.gen(function* () {
      const out: Array<{ n: number; item: SettingsItem; notBuilt: Array<string> }> = [];
      // A copy Tasks can't build, with the skips it reports.
      const failed = new Map<
        number,
        ReadonlyArray<{ readonly code: "not_found" | "changed_since"; path: Path; about: Obj }>
      >();
      for (const x of planned) {
        if (x._tag !== "settings") continue;
        const patch: Record<string, unknown> = { ...x.item.patch };
        let notBuilt: Array<string> = [];
        const tag = x.item.ref["_tag"];
        if ((tag === "profile" || tag === "defaults") && patch["choices"] !== undefined) {
          const s = splitChoices(patch["choices"] as Obj | null);
          notBuilt = s.notBuilt;
          patch["choices"] = s.write;
        }
        let copied: Obj | undefined;
        let saved: SettingsItem["saved"];
        const copy = patch["copyOf"] as Obj | undefined;
        // A profile's copy (Duplicate, Make this your default on a
        // profile) is Settings' own.
        const key = x.item.ref["key"] as string | undefined;
        const target =
          copy === undefined
            ? undefined
            : tag === "defaults" && !("profile" in copy)
              ? ({ to: "defaults" } as const)
              : tag === "profile" && !("profile" in copy)
                ? key === undefined || patch["new"] === true
                  ? ({ to: "new" } as const)
                  : ({ to: "profile", key } as const)
                : undefined;
        if (copy !== undefined && target !== undefined) {
          const c = yield* tasks.copyOf(copy, target, session, x.item.review);
          if (c._tag === "skipped") {
            failed.set(x.n, c.skips);
            continue;
          }
          copied = c.layer;
          saved = c.saved;
        }
        out.push({
          n: x.n,
          item: {
            ref: x.item.ref,
            patch,
            ...(x.item.revision === undefined ? {} : { revision: x.item.revision }),
            ...(copied === undefined ? {} : { copied }),
            ...(saved === undefined ? {} : { saved }),
            at: ["batch", x.n],
          },
          notBuilt,
        });
      }
      return { items: out, failed };
    });

  // `edit` and `remove`, one call at a time: every item checked first, so
  // an atomic call that would skip one as changed since changes nothing,
  // and no other client's write, nor an engine's change to a task it
  // reaches, lands between the check and the writes.
  const writes = Semaphore.makeUnsafe(1);
  // A ref that names one record, keyed whatever its fields' order and
  // however a sign-in's site is spelled; none for a set, which may overlap
  // another without naming it.
  const refKey = (ref: Obj): string | undefined =>
    "where" in ref
      ? undefined
      : JSON.stringify(
          Object.keys(ref)
            .sort()
            .map((k) => [
              k,
              ref["_tag"] === "signin" && k === "site" && typeof ref[k] === "string"
                ? deps.signIns.siteKey(ref[k])
                : ref[k],
            ]),
        );
  const misfit = (n: number): Refusal => ({
    _tag: "invalid",
    message: "A set's action writes its own verb",
    problems: [{ path: ["batch", n, "patch"], ...said("not_the_verb_counted") }],
  });
  // A sign-in write's skips, as the contract reports them, with their params.
  const signInSkip = (item: Item) => (path: Path, code: string, params?: Obj) =>
    skipEntry(
      code as keyof typeof skips,
      params ?? {},
      path.length === 0 ? undefined : path,
      1,
      item.ref,
    );
  // One sign-in's write.
  const signInWrite = (
    x: { readonly site: string; readonly item: Item },
    dryRun: boolean,
    byPersonHere: boolean,
  ) =>
    deps.signIns.write(
      x.site,
      x.item.patch ?? {},
      x.item.revision,
      dryRun,
      signInSkip(x.item),
      byPersonHere,
    );
  // The skips that name the files a removal left.
  const leftSkips = ({ of: whose, files }: Held): ReadonlyArray<Obj> =>
    files.map((f) => {
      const of =
        typeof whose === "string" ? { _tag: "result", id: whose } : { _tag: "item", ...whose };
      if (f.why === "not_deleted")
        return skipEntry("not_deleted", { path: f.path }, undefined, 1, of);
      if (f.why === "unseen" || f.why === "folder_gone") {
        const why = f.why === "unseen" ? "not_found" : f.why;
        return skipEntry("not_located", { path: f.path, why }, undefined, 1, of);
      }
      const code = goesForGood(f) ? "goes_for_good" : "not_trashed";
      return skipEntry(code, { path: f.path, why: f.why }, undefined, 1, of);
    });
  // A removal's report's offer of the files it left that go only for good.
  const deleteForGood = (batch: ReadonlyArray<Obj>) => ({
    code: "delete_for_good",
    message: actions.delete_for_good.message,
    deletes: true,
    confirm: true,
    call: { _tag: "remove", batch },
  });
  // A result's removal, by its id or for every result its `where` names:
  // checked under `writes`, as every write is, against the revision the
  // caller read, giving the report of one that ends there.  The rest is
  // run once `writes` is released, since a file on a slow drive must not hold
  // every other client's write: `look` looks at the files of each result the
  // check passed, and `trash`, unless it is a dry run, then takes those of each
  // the look passed, against the revision found before: a file may have been
  // put back, or found at another place, since, which the caller never saw.
  // Every look of a call comes before its first file goes, so a result that
  // stays is no reason to take a file it shares with one that goes.
  const resultRemoval = (
    x: Extract<Planned, { _tag: "resultRemove" }>,
    dryRun: boolean,
    session: Session,
    at: Micros,
    // Its `together` gains each result the check passed, and is read as
    // `trash` runs, which adds what it removed to its `gone`.
    removing: Removing,
  ) =>
    Effect.gen(function* () {
      const one = typeof x.target === "string";
      const ids = one
        ? [x.target as string]
        : yield* deps.results.selectResults(x.target as ResultWhere);
      const removeEach = (
        each: ReadonlyArray<{ readonly id: string; readonly revision: string | undefined }>,
        how: "judge" | "look" | "remove",
      ) =>
        Effect.gen(function* () {
          const skipped: Array<Obj> = [];
          const passed: Array<{ id: string; revision: string }> = [];
          const forGoodToo: Array<Obj> = [];
          let forgets = nothingForgotten;
          let forGoodForgets = nothingForgotten;
          let revision: string | undefined;
          for (const { id, revision: seen } of each) {
            // A client that goes, as on Ctrl-C, stops `trash` between two
            // results, never within one, and one not reached stays.
            const its = yield* deps.results.forgets([id]);
            const removal = deps.results.removeResult(id, seen, how, at, {
              agreed: x.item.forGood ?? [],
              goesToo: (r) => Effect.sync(() => removing.together.has(r)),
              trashTakes: removing.trashTakes,
            });
            const r = yield* how === "remove" ? whole(removal) : removal;
            // A `where` names each result it took by its id.
            const named = one ? x.item.ref : { _tag: "result", id };
            if (r._tag === "not_found")
              skipped.push(skipEntry("not_found", {}, undefined, 1, named));
            else revision = r.revision;
            if (r._tag === "removed") {
              passed.push({ id, revision: r.revision });
              forgets = bothForget(forgets, its);
              if (how === "remove") {
                removing.gone.push(id);
                yield* tasks.transcript.stop(id, session);
              }
            }
            if (r._tag === "changed_since") {
              // It stays after all, so its file is not one of those that go.
              removing.together.delete(id);
              skipped.push(skipEntry("changed_since", {}, undefined, 1, named));
            }
            if (r._tag === "refused") {
              removing.together.delete(id);
              skipped.push(...leftSkips({ of: id, files: r.files }));
              const asks = r.files.filter(goesForGood);
              if (asks.length > 0) {
                forGoodForgets = bothForget(forGoodForgets, its);
                forGoodToo.push({
                  ref: { _tag: "result", id },
                  revision: r.revision,
                  forGood: asks.map((f) => f.path),
                });
              }
            }
          }
          return { skipped, passed, forGoodToo, forgets, forGoodForgets, revision };
        });
      const removalReport = (
        removed: number,
        skipped: ReadonlyArray<Obj>,
        forgets: Forgets,
        revision?: string,
        forGoodToo: ReadonlyArray<Obj> = [],
        forGood = nothingForgotten,
      ): Obj => ({
        ref: x.item.ref,
        ...(one && revision !== undefined ? { revision } : {}),
        outcome: removed > 0 ? "removed" : skipped.length > 0 ? "refused" : "unchanged",
        changed: [],
        skipped,
        reach: noReach,
        notices: [],
        ...forgetsOf(forgets, { forGood }),
        ...(forGoodToo.length === 0 ? {} : { actions: [deleteForGood(forGoodToo)] }),
      });
      const seen = one ? x.item.revision : undefined;
      const checked = yield* removeEach(
        ids.map((id) => ({ id, revision: seen })),
        "judge",
      );
      for (const { id } of checked.passed) removing.together.add(id);
      const report = removalReport(
        checked.passed.length,
        checked.skipped,
        checked.forgets,
        checked.revision,
      );
      if (checked.passed.length === 0) return { report };
      let looked: Effect.Success<ReturnType<typeof removeEach>>;
      const look = Effect.map(removeEach(checked.passed, "look"), (r) => void (looked = r));
      const trash = Effect.gen(function* () {
        const done = dryRun ? undefined : yield* removeEach(looked.passed, "remove");
        return removalReport(
          (done ?? looked).passed.length,
          [...checked.skipped, ...looked.skipped, ...(done?.skipped ?? [])],
          (done ?? looked).forgets,
          done?.revision ?? looked.revision ?? checked.revision,
          [...looked.forGoodToo, ...(done?.forGoodToo ?? [])],
          bothForget(looked.forGoodForgets, done?.forGoodForgets ?? nothingForgotten),
        );
      });
      return { report, trash: { look, run: trash } };
    });

  // Move to trash of a thing of the Library or a list: a dry run answers its
  // question, with the yes as the report's actions; otherwise what the
  // question listed goes.  Both once `writes` is released, as a result's
  // removal does and for its reason, and both name the files that go only for
  // good and offer that, for exactly those, as a result's removal does.
  const itemRemoval = (
    x: Extract<Planned, { _tag: "itemRemove" }>,
    dryRun: boolean,
    session: Session,
    at: Micros,
    together: AskedTogether,
  ): Effect.Effect<
    { readonly report: Obj; readonly trash?: Effect.Effect<Obj, unknown> },
    unknown
  > =>
    Effect.gen(function* () {
      const reportWith = (outcome: string, skipped: ReadonlyArray<Obj>, more: Obj = {}): Obj => ({
        ref: x.item.ref,
        outcome,
        changed: [],
        skipped,
        reach: noReach,
        notices: [],
        ...more,
      });
      const refused = (code: keyof typeof skips, revision?: string) => ({
        report: reportWith(
          "refused",
          [skipEntry(code, {}, undefined, 1, x.item.ref)],
          revision === undefined ? {} : { revision },
        ),
      });
      const { revision } = yield* tasks.entries.itemWritten(x.key);
      if (x.item.revision !== undefined && x.item.revision !== revision)
        return refused("changed_since", revision);
      const { listed } = x.item;
      // The yes to those of these files that go only for good, with all else
      // that `listed` names.
      const forGoodOffer = (
        revision: string,
        listed: string,
        held: ReadonlyArray<Held>,
        more: Obj = {},
      ) => {
        const forGood = held.flatMap((h) => h.files.filter(goesForGood).map((f) => f.path));
        return forGood.length === 0
          ? []
          : [deleteForGood([{ ref: x.item.ref, revision, listed, ...more, forGood }])];
      };
      // It looks at each file that would go, which may take a while.
      const question = Effect.gen(function* () {
        if (x.key.site === OWN_SITE) return refused("persons_files").report;
        const asked = yield* deps.results.trashes.ask(x.key, at, tasks, together);
        if (asked === undefined) return refused("not_found").report;
        const { held, forgets, forgetsToo, ...q } = asked;
        const yes = (code: "trash_listed" | "trash_unknown_too", more: Obj) => {
          const call = {
            _tag: "remove",
            batch: [{ ref: x.item.ref, revision, listed: q.listed, ...more }],
          };
          return { code, message: actions[code].message, ...deletesMark(call), call };
        };
        const skipped = held.flatMap(leftSkips);
        return reportWith("removed", skipped, {
          revision,
          trash: {
            ...q,
            stays: q.stays.map((s) => ({ ...s, item: { _tag: "item", ...s.item } })),
          },
          actions: [
            yes("trash_listed", {}),
            ...(q.unknown === undefined ? [] : [yes("trash_unknown_too", { unknownToo: true })]),
            ...forGoodOffer(revision, q.listed, held),
          ],
          ...forgetsOf(forgets, forgetsToo),
        });
      });
      if (dryRun) return { report: reportWith("removed", [], { revision }), trash: question };
      if (listed === undefined) return refused("asks_first", revision);
      const trash = Effect.gen(function* () {
        const done = yield* deps.results.trashes.trash(
          x.key,
          listed,
          x.item.unknownToo === true,
          new Set(x.item.forGood),
          at,
          // The transcript being got for one ends with it, as on its own removal.
          { ...tasks, removed: (id) => tasks.transcript.stop(id, session) },
          whole,
        );
        const now = (yield* tasks.entries.itemWritten(x.key)).revision;
        if (done === "asks_again") return refused("asks_first", now).report;
        const skipped = [
          ...done.left.flatMap(({ result, met }) =>
            met._tag === "refused"
              ? leftSkips({ of: result, files: met.files })
              : met._tag === "changed_since" || met._tag === "stays"
                ? [skipEntry("changed_since", {}, undefined, 1, { _tag: "result", id: result })]
                : [],
          ),
          ...done.own.flatMap(leftSkips),
        ];
        const left = [
          ...done.left.flatMap(({ result, met }) =>
            met._tag === "refused" ? [{ of: result, files: met.files }] : [],
          ),
          ...done.own,
        ];
        const more = x.item.unknownToo === true ? { unknownToo: true } : {};
        return reportWith(
          done.removed > 0 || skipped.length === 0 ? "removed" : "refused",
          skipped,
          {
            revision: now,
            ...forgetsOf(done.forgets, done.forgetsToo),
            ...(done.listed === undefined
              ? {}
              : { actions: forGoodOffer(now, done.listed, left, more) }),
          },
        );
      });
      return { report: reportWith("removed", [], { revision }), trash };
    });

  // What goes on to its end though its client goes, as on Ctrl-C: a write
  // brings one task after another in line with what is wanted, and those it
  // hadn't reached would never follow.  Only the daemon's stop ends it.
  // What it stored by then stands, and the next start follows it: settings,
  // a queue's or an add's want and a set's Pause or Resume whole, a set's
  // other writes as far as they came; a search or a send it cut isn't taken
  // up again.  It runs in a fiber of its own, so it wraps the locks it takes,
  // which are a fiber's.
  const whole = <A, E>(self: Effect.Effect<A, E>) =>
    Effect.uninterruptible(
      Effect.raceFirst(
        Effect.interruptible(self),
        Effect.interruptible(Effect.andThen(Deferred.await(stopped), Effect.interrupt)),
      ),
    );
  // A write, then what it left for once `writes` is released, whose report
  // takes the place of its check's.  A client that goes while its write
  // waits its turn takes the write with it.  Once begun, an edit goes on
  // through what it left: an import's answer, whose settings the modules
  // must hear of, a report or a vote being sent, Find it.  A removal left
  // only its results' trashing, which a client that goes stops before the
  // next one (`resultRemoval`).  A dry run ends with its client.
  // `agreed`: a reset's, whose question the person answered, whoever sent their yes.
  const write = (p: Obj, session: Session, removing: boolean, agreed = false) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const goesOn = p["dryRun"] === true ? restore : whole;
        const after: Array<After> = [];
        const proved =
          removing || p["dryRun"] === true
            ? new Map<string, string>()
            : yield* restore(
                settings.askRoutes(
                  (p["batch"] as ReadonlyArray<Item>).filter((i) => i.patch !== undefined) as never,
                  { device: session.device, client: session.client },
                ),
              );
        const locked = (
          part: Obj,
          run = writeLocked(part, session, removing, after, proved, agreed),
          begun = false,
        ) => {
          const turn = writes.takeScoped(1);
          return Effect.scoped(Effect.andThen(begun ? turn : restore(turn), goesOn(run)));
        };
        if (!removing && p["atomic"] !== true && marksItems(p["batch"] as ReadonlyArray<Item>)) {
          // Thousands may be picked at once: a slice at a time, each told of
          // once, with every other call answered between two.  Once the first
          // began, the others follow though the client goes.
          const batch = p["batch"] as ReadonlyArray<Item>;
          const results: Array<Obj> = [];
          for (let i = 0; i < batch.length; i += MARKS) {
            const part = { ...p, batch: batch.slice(i, i + MARKS) };
            const r = yield* locked(
              part,
              tasks.entries.marking(
                writeLocked(part, session, removing, after, proved, agreed),
              ) as ReturnType<typeof writeLocked>,
              i > 0,
            );
            results.push(...(r.results as ReadonlyArray<Obj>));
            yield* Effect.yieldNow;
          }
          return { dryRun: p["dryRun"] === true, results, notices: [] };
        }
        const report = yield* locked(p);
        if (after.length === 0) return report;
        const goes = removing ? restore : goesOn;
        yield* busy(
          Effect.gen(function* () {
            for (const a of after) if (a.look !== undefined) yield* goes(a.look);
            const ran = yield* Effect.exit(
              Effect.gen(function* () {
                for (const a of after) (report.results as Array<unknown>)[a.n] = yield* goes(a.run);
              }),
            );
            // Asked once for all that went, a client that went included,
            // since it reads each download that waits.
            const gone = after.find((a) => a.removing !== undefined)?.removing?.gone ?? [];
            if (gone.length > 0) yield* whole(deps.results.forget(gone, tasks));
            yield* ran;
          }),
        );
        return report;
      }),
    );
  // Held by a Get all that is missing while it adds, which for thousands of
  // entries takes seconds: too long to hold `writes`.
  const gettingMissing = Semaphore.makeUnsafe(1);
  // What a write's item `n` left for once `writes` is released: `run`, whose
  // report takes the place of its check's, once every `look` ran.
  interface After {
    readonly n: number;
    readonly look?: Effect.Effect<void, unknown>;
    readonly run: Effect.Effect<Obj, unknown>;
    readonly removing?: Removing; // the call's, on each removal of results
  }
  // How many items a slice of a write that only takes things out of the
  // Library, or puts them back, marks.
  const MARKS = 200;
  const marksItems = (batch: ReadonlyArray<Item>) =>
    batch.length > 1 &&
    batch.every(
      ({ ref, patch }) =>
        ref["_tag"] === "item" &&
        Object.keys(patch ?? {}).every((k) => k === "takeOut" || k === "putBack"),
    );
  // `write`'s part that holds `writes`, which its caller takes.
  // `proved`: the routes a site answered through just before (`askRoutes`).
  const writeLocked = (
    p: Obj,
    session: Session,
    removing: boolean,
    after: Array<After>,
    proved: ReadonlyMap<string, string>,
    agreed: boolean,
  ) =>
    Effect.gen(function* () {
      const batch = p["batch"] as ReadonlyArray<Item>;
      const dryRun = p["dryRun"] === true;
      const atomic = p["atomic"] === true;
      // A layer's new version written by an atomic edit: Tasks' recheck
      // waits until the edit lets its task locks go.
      let recheckAfter = false;
      // What the call's removals of results share, those its checks passed
      // among it: known whole before the first is trashed.
      let removals: Removing | undefined;
      let together: AskedTogether | undefined; // what the batch's trash questions share
      if (p["managedBy"] !== undefined)
        return yield* refuse(notBuilt(["managedBy"], "configuration as code"));
      // A call that must not delete is refused whole before anything is
      // judged or written, by the one judgment of which writes delete.
      if (p["noDelete"] === true) {
        // A Retry deletes where a task its ref names, one or a set, is an
        // action's remake.
        const remaking = new Set<number>();
        for (const [n, item] of batch.entries())
          if (item.ref["_tag"] === "task" && item.patch?.["retry"] === true)
            for (const id of yield* tasks.taskIdsOf(item.ref as never))
              if (yield* tasks.isRemake(id)) remaking.add(n);
        const deleting = deletingParts(
          { method: removing ? "remove" : "edit", payload: p },
          {
            remaking,
            againInside:
              batch.some((item) => item.patch?.["gettingText"] === "again") &&
              (yield* tasks.transcript.ended)?.inside === true,
          },
        );
        if (deleting.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "This call would delete something that can't come back",
            problems: deleting.map((path) => ({ path, ...said("would_delete") })),
          });
      }
      // An atomic call checks each item on its own before writing any, so
      // one naming a ref twice would pass the check, then meet that ref
      // changed by its own first write: it is refused whole, up front.
      if (atomic) {
        // A feedback send is no change to hold: its check would run again in
        // the atomic call's own, so it is refused here, before either.
        const sends = batch.flatMap((item, n) =>
          item.ref["_tag"] === "feedback" || item.ref["_tag"] === "vote"
            ? [
                {
                  path: ["batch", n, "ref"],
                  ...said(
                    item.ref["_tag"] === "vote" ? "vote_never_atomic" : "feedback_never_atomic",
                  ),
                },
              ]
            : [],
        );
        if (sends.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no feedback send",
            problems: sends,
          });
        // Nor an import answer, which writes once its check has passed.
        const answers = batch.flatMap((item, n) =>
          item.ref["_tag"] === "import"
            ? [
                {
                  path: ["batch", n, "ref"],
                  ...said("import_never_atomic"),
                },
              ]
            : [],
        );
        if (answers.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no import answer",
            problems: answers,
          });
        // Nor Reset Arroxy, whose parts are writes of their own.
        const resets = batch.flatMap((item, n) =>
          item.ref["_tag"] === "reset_arroxy"
            ? [{ path: ["batch", n, "ref"], ...said("reset_never_atomic") }]
            : [],
        );
        if (resets.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no reset",
            problems: resets,
          });
        // Nor Sleep when done, which the core keeps in memory, where no
        // rollback reaches.
        const sleeps = batch.flatMap((item, n) =>
          item.ref["_tag"] === "queue" &&
          ["whenDone", "sleep", "playing"].some((k) => k in ((item.patch as Obj | undefined) ?? {}))
            ? [{ path: ["batch", n, "patch"], ...said("sleep_never_atomic") }]
            : [],
        );
        if (sleeps.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no Sleep when done",
            problems: sleeps,
          });
        // Nor an Open, which starts a program on this computer that no
        // rollback takes back, while the call holds its task locks.
        const opens = batch.flatMap((item, n) =>
          (item.patch as Obj | undefined)?.["open"] !== undefined
            ? [
                {
                  path: ["batch", n, "patch", "open"],
                  ...said("open_never_atomic"),
                },
              ]
            : [],
        );
        if (opens.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no open",
            problems: opens,
          });
        // Nor Find it, whose relocation no rollback takes back.
        const locates = batch.flatMap((item, n) =>
          (item.patch as Obj | undefined)?.["locate"] !== undefined &&
          (item.ref as Obj | undefined)?.["_tag"] === "result"
            ? [
                {
                  path: ["batch", n, "patch", "locate"],
                  ...said("locate_never_atomic"),
                },
              ]
            : [],
        );
        // Nor a transcript, got from its site or written to a drive.
        const texts = batch.flatMap((item, n) =>
          ["result", "queue", "task"].includes(String(item.ref["_tag"]))
            ? ["transcript", "subtitles", "gettingText"]
                .filter((k) => (item.patch as Obj | undefined)?.[k] !== undefined)
                .map((k) => ({
                  path: ["batch", n, "patch", k],
                  ...said("transcript_never_atomic"),
                }))
            : [],
        );
        if (texts.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no transcript",
            problems: texts,
          });
        if (locates.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no Find it",
            problems: locates,
          });
        // Nor Get all that is missing, whose adds no rollback takes back.
        const gets = batch.flatMap((item, n) =>
          (item.patch as Obj | undefined)?.["getMissing"] !== undefined &&
          (item.ref as Obj | undefined)?.["_tag"] === "item"
            ? [{ path: ["batch", n, "patch", "getMissing"], ...said("get_missing_never_atomic") }]
            : [],
        );
        if (gets.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no Get all that is missing",
            problems: gets,
          });
        // Nor a site's limits, which its gate keeps to at once.
        const limits = batch.flatMap((item, n) =>
          (item.ref as Obj | undefined)?.["_tag"] === "gate"
            ? [{ path: ["batch", n, "ref"], ...said("limits_never_atomic") }]
            : [],
        );
        if (limits.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no site's limits",
            problems: limits,
          });
        // Nor what the modules of texts and answers do, beside the call.
        const others = batch.flatMap((item, n) =>
          isTheirs(item, removing) ? [{ path: ["batch", n], ...said("texts_never_atomic") }] : [],
        );
        if (others.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call makes no text and asks no AI",
            problems: others,
          });
        // Nor a folder of the person's own, whose sync no rollback stops.
        const folders = batch.flatMap((item, n) =>
          (item.ref as Obj | undefined)?.["_tag"] === "own_folder"
            ? [{ path: ["batch", n, "ref"], ...said("folder_never_atomic") }]
            : [],
        );
        if (folders.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call holds no folder of your own",
            problems: folders,
          });
        const seen = new Set<string>();
        const twice = batch.flatMap((item, n) => {
          const key = refKey(item.ref);
          if (key === undefined) return [];
          if (seen.has(key)) return [{ path: ["batch", n, "ref"], ...said("named_twice") }];
          seen.add(key);
          return [];
        });
        if (twice.length > 0)
          return yield* refuse({
            _tag: "invalid",
            message: "An atomic call names one thing twice",
            problems: twice,
          });
      }
      // A task's own profile or its add's, never both in one item.
      const both = batch.flatMap((item, n) => {
        const patch = item.patch as Obj | undefined;
        return patch?.["inheritProfile"] === true && patch["profile"] !== undefined
          ? [
              {
                path: ["batch", n, "patch", "inheritProfile"],
                ...said("not_with_own_profile"),
              },
            ]
          : [];
      });
      if (both.length > 0)
        return yield* refuse({
          _tag: "invalid",
          message: "A task goes back to its add's profile or takes one of its own, not both",
          problems: both,
        });
      const planned: Array<Planned> = [];
      for (const [n, item] of batch.entries())
        planned.push(yield* planItem(item, n, removing, session.client === "mcp" && !agreed));

      for (const [n, x] of planned.entries())
        if (x._tag === "task" && tasks.misfits(x.ref, x.patch)) return yield* refuse(misfit(n));

      // From the check to the last write: an atomic call holds every task
      // it reaches, so no engine change lands between them.
      const run = Effect.gen(function* () {
        const at = yield* now;
        const own = session.device === (yield* settings.thisDevice);
        // Neither a paired device's nor an AI agent's.
        const byPersonHere = own && session.client !== "mcp";
        const s = yield* settingsItems(planned, session);
        const opts = (dry: boolean, atom: boolean) => ({
          dryRun: dry,
          atomic: atom,
          who: { device: session.device, client: session.client },
          at,
          proved,
        });
        const settingsWrite = (dry: boolean, atom: boolean) =>
          removing
            ? settings.remove(
                s.items.map((x) => ({
                  ref: x.item.ref,
                  ...(x.item.revision === undefined ? {} : { revision: x.item.revision }),
                })),
                opts(dry, atom),
              )
            : settings.write(
                s.items.map((x) => x.item),
                opts(dry, atom),
              );

        if (atomic) {
          const changed: Array<{ ref: Obj; revision: string }> = [];
          // The choices the call's task items write, by task, which a later
          // add item's Download judges what it copies by; and each add item
          // whose Download that leaves out as already in Downloads.
          const written = new Map<string, Obj>();
          const inDownloads = new Map<number, WriteResult>();
          if (s.items.length > 0) {
            const w = yield* settingsWrite(true, true);
            if (w._tag === "stale") changed.push(...w.changed);
          }
          // One entry per ref, however many of its rows changed.
          const seen = new Set<string>();
          for (const skips of s.failed.values())
            for (const sk of skips)
              if (sk.code === "changed_since" && !seen.has(JSON.stringify(sk.about))) {
                seen.add(JSON.stringify(sk.about));
                changed.push({ ref: sk.about, revision: "" });
              }
          for (const [n, x] of planned.entries()) {
            if (x._tag === "task") {
              const choices = x.patch.choices;
              if ("id" in x.ref && choices !== undefined && choices !== null)
                written.set(x.ref.id, { ...written.get(x.ref.id), ...choices });
              const r = tasks.summarize(
                yield* tasks.writeItem(x.ref, x.patch, x.item.revision, session, true),
              );
              for (const sk of r.skipped)
                if (
                  sk.code === "changed_since" ||
                  sk.code === "no_longer_applies" ||
                  sk.code === "expired"
                )
                  changed.push(
                    ...(sk.ids.length === 0
                      ? [{ ref: x.item.ref, revision: "" }]
                      : yield* Effect.forEach(sk.ids, (id) =>
                          Effect.map(tasks.revisionOf(id), (rev) => ({
                            ref: { _tag: "task", id },
                            revision: String(rev ?? ""),
                          })),
                        )),
                  );
            }
            if (x._tag === "add" || x._tag === "removeAdd") {
              const r =
                x._tag === "add"
                  ? yield* tasks.writeAdd(x.key, x.patch, x.item.revision, session, true, written)
                  : yield* tasks.removeAdd(x.key, x.item.revision, session, true);
              if (r.skipped.some((sk) => sk.code === "changed_since"))
                changed.push({ ref: x.item.ref, revision: r.revision ?? "" });
              else if (
                r.outcome === "refused" &&
                r.skipped.some((sk) => sk.code === "in_downloads")
              )
                inDownloads.set(n, r);
            }
            if (x._tag === "queue") {
              const g = yield* tasks.writeGroupWant(
                { _tag: "queue" },
                x.want,
                x.item.revision,
                session,
                true,
              );
              if (g.outcome === "changed_since")
                changed.push({ ref: x.item.ref, revision: g.revision });
            }
            if (
              (x._tag === "follow" ||
                x._tag === "take_out" ||
                x._tag === "put_back" ||
                x._tag === "itemRemove") &&
              x.item.revision !== undefined
            ) {
              const current = (yield* tasks.entries.itemWritten(x.key)).revision;
              if (current !== x.item.revision) changed.push({ ref: x.item.ref, revision: current });
            }
            if (x._tag === "resultRemove" && typeof x.target === "string") {
              const r = yield* deps.results.removeResult(x.target, x.item.revision, "judge", at);
              if (r._tag === "changed_since")
                changed.push({ ref: x.item.ref, revision: r.revision });
            }
            if (x._tag === "signin") {
              const r = yield* signInWrite(x, true, byPersonHere);
              if (r.skipped.some((sk) => sk["code"] === "changed_since"))
                changed.push({ ref: x.item.ref, revision: r.revision });
            }
          }
          if (changed.length > 0)
            return yield* refuse({ _tag: "stale", message: refusals.stale.message, changed });
          // A Download left out as already in Downloads leaves out the whole
          // call, so a switch sent with it, as Download this video's, never
          // stands without it; its Download again is the same call again.
          if (inDownloads.size > 0)
            return {
              dryRun,
              results: planned.map((x, n) => {
                const r = inDownloads.get(n);
                return r !== undefined
                  ? reportOf(x.item, r, r.outcome)
                  : {
                      ref: x.item.ref,
                      ...(x.item.revision === undefined ? {} : { revision: x.item.revision }),
                      outcome: "unchanged",
                      changed: [],
                      skipped: [],
                      reach: noReach,
                      notices: [],
                    };
              }),
              notices: [],
            };
        }

        // Settings' items, in one batch.
        const settingsResults = new Map<number, Obj>();
        if (s.items.length > 0) {
          // A layer it changes may move which tasks read an older version,
          // and the paste's waiting tasks, with their add's figures, to its
          // new version; a setting which sign-ins a source gives: so every
          // task, add and sign-in is changing until what it moved is logged.
          const w = yield* hub.changing(
            { type: "task" },
            hub.changing(
              { type: "add" },
              hub.changing(
                { type: "signin" },
                Effect.tap(settingsWrite(dryRun, false), (w) => {
                  if (dryRun || w._tag !== "done") return Effect.void;
                  const moved = w.results.filter(
                    (r) => r.outcome === "changed" || r.outcome === "created",
                  );
                  // A line and a device's own profile move a paste's waiting
                  // links (tasks.ts, `followProfiles`), and so does a
                  // profile's removal, which switches its lines off.  A
                  // device's other settings move none: they are changed
                  // often, and thousands of links may wait.
                  return Effect.all([
                    moved.some(
                      (r) =>
                        r.layer !== undefined ||
                        r.ref["_tag"] === "site" ||
                        (r.ref["_tag"] === "device" &&
                          r.changed.some(([k]) => k === "activeProfile" || k === "oneProfile")) ||
                        (r.ref["_tag"] === "setting" && isLineSetting(r.ref["key"])),
                    ) || w.results.some((r) => r.outcome === "hidden")
                      ? // Run once an atomic edit's task locks are let go, since
                        // it takes the locks of a paste's waiting tasks itself.
                        atomic
                        ? Effect.sync(() => void (recheckAfter = true))
                        : tasks.recheckVersions
                      : Effect.void,
                    moved.some((r) => r.ref["_tag"] === "setting")
                      ? deps.settingsChanged
                      : Effect.void,
                    moved.some(
                      (r) => r.ref["_tag"] === "setting" && r.ref["key"] === "library.look_in",
                    )
                      ? (deps.lookInChanged ?? Effect.void)
                      : Effect.void,
                    moved.some(
                      (r) =>
                        r.ref["_tag"] === "device" &&
                        r.changed.some(([k]) => lookKeys.includes(String(k))),
                    )
                      ? (deps.lookPicked ?? Effect.void)
                      : Effect.void,
                    moved.some(
                      (r) =>
                        r.ref["_tag"] === "setting" &&
                        (r.ref["key"] === "browser" || r.ref["key"] === "cookies_file"),
                    )
                      ? deps.signInSourceChanged
                      : Effect.void,
                    moved.some((r) => r.ref["_tag"] === "setting" && r.ref["key"] === "route")
                      ? deps.routeChanged
                      : Effect.void,
                  ]);
                }),
              ),
            ),
          );
          if (w._tag === "invalid")
            return yield* refuse({
              _tag: "invalid",
              message: refusals.invalid.message,
              problems: w.problems,
            });
          const results = w._tag === "done" ? w.results : [];
          for (const [i, x] of s.items.entries()) {
            const r = results[i];
            if (r === undefined) continue;
            // Named by the result's ref: a profile it made has its key.
            const notBuilt = x.notBuilt.map((k) =>
              skipEntry("not_built", {}, ["patch", "choices", k], 1, r.ref),
            );
            settingsResults.set(x.n, {
              ...r,
              outcome: skippedParts(r.outcome, notBuilt),
              skipped: [...r.skipped, ...notBuilt],
            });
          }
        }

        const results: Array<Obj> = [];
        for (const [n, x] of planned.entries()) {
          if (x._tag === "skip") {
            results.push({
              ref: x.item.ref,
              outcome: "refused",
              changed: [],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "settings") {
            const r = settingsResults.get(n);
            const params = { count: x.ends ?? 0 };
            const ends =
              x.ends === undefined || r?.["outcome"] !== "changed"
                ? []
                : [
                    {
                      id: randomId("n"),
                      code: "sharing_ends",
                      params,
                      message: english(notices.sharing_ends, params),
                      cause: notices.sharing_ends.cause,
                      at: rfc3339(at),
                      actions: [],
                    },
                  ];
            results.push(
              (r && ends.length > 0
                ? { ...r, notices: [...(r["notices"] as ReadonlyArray<Obj>), ...ends] }
                : undefined) ??
                r ?? {
                  ref: x.item.ref,
                  outcome: "refused",
                  changed: [],
                  skipped: (s.failed.get(n) ?? []).map((sk) =>
                    skipEntry(sk.code, {}, sk.path, 1, madeOf(x.item.ref), sk.about),
                  ),
                  reach: noReach,
                  notices: [],
                },
            );
            continue;
          }
          if (x._tag === "update") {
            // An Install of a version no longer offered, or of none this
            // install takes from the app, does nothing.
            const started =
              x.version === null
                ? dryRun
                  ? "started"
                  : (yield* deps.cancelUpdate ?? Effect.void, "started")
                : // An `update` never installs over the portable version unasked,
                  // nor does its switch do anything elsewhere.
                  (x.portable !== undefined) !== (deps.portable === true)
                  ? "stale"
                  : yield* (
                      deps.installUpdate?.(x.version, dryRun, x.portable) ??
                        Effect.succeed("stale" as const)
                    );
            const stale = started === "stale";
            results.push({
              ref: x.item.ref,
              outcome: stale ? "refused" : "changed",
              changed: [],
              skipped: stale ? [skipEntry("no_longer_applies", {}, undefined, 1, x.item.ref)] : [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "look_for_update") {
            const look = yield* deps.lookForUpdate?.(dryRun) ?? Effect.succeed("no_feed" as const);
            results.push({
              ref: x.item.ref,
              outcome: look === "no_feed" ? "refused" : look === "recent" ? "unchanged" : "changed",
              changed: [],
              skipped:
                look === "no_feed"
                  ? [skipEntry("no_longer_applies", {}, undefined, 1, x.item.ref)]
                  : [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "restore_encoder") {
            // The table as it is now, less that encoder's row.
            const now = yield* deps.encoderNumbers ?? Effect.succeed([] as EncoderNumbers);
            const rest = now.filter((n) => n.encoder !== x.encoder);
            if (rest.length !== now.length)
              yield* settings.write(
                [
                  {
                    ref: { _tag: "setting", key: "encoders" },
                    patch: { value: rest.length === 0 ? null : rest },
                  },
                ],
                opts(dryRun, false),
              );
            results.push({
              ref: x.item.ref,
              outcome: rest.length !== now.length ? "changed" : "unchanged",
              changed: [],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "encoder") {
            // Only a graphics card's encoder this computer has is tested.
            const known = (deps.encoders?.() ?? []).some(
              (r) => r.encoder === x.encoder && r.spec.on === "gpu",
            );
            if (known && !dryRun && deps.testEncoder !== undefined)
              yield* deps.testEncoder(x.encoder);
            results.push({
              ref: x.item.ref,
              outcome: known ? "changed" : "refused",
              changed: [],
              skipped: known ? [] : [skipEntry("not_found", {}, undefined, 1, x.item.ref)],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "limits") {
            results.push(yield* writeLimits(x, dryRun, session));
            continue;
          }
          if (x._tag === "theirs") {
            // Once `writes` is let go: a file is looked at, a note is written.
            after.push({
              n: results.length,
              run: writeTheirs(x.item, removing, dryRun, own, session),
            });
            results.push({});
            continue;
          }
          if (x._tag === "own_folder") {
            // Once `writes` is let go: an add waits for the person's yes to
            // macOS, and forgetting thousands of files takes seconds.
            after.push({ n: results.length, run: writeFolder(x, dryRun) });
            results.push({});
            continue;
          }
          if (x._tag === "stopText") {
            const going = dryRun
              ? tasks.transcript.results().length > 0
              : yield* tasks.transcript.stopAll(session);
            results.push({
              ref: x.item.ref,
              outcome: going ? "changed" : "unchanged",
              changed: going ? [["gettingText"]] : [],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "whenDone" || x._tag === "sleep" || x._tag === "playing") {
            const ref = x.item.ref;
            const skip = (code: "sleep_unavailable" | "not_sleeping" | "app_only", why?: string) =>
              skipEntry(code, why === undefined ? {} : { why }, undefined, 1, ref);
            const r =
              x._tag === "whenDone"
                ? yield* whenDone.set(x.on, dryRun)
                : x._tag === "sleep"
                  ? yield* whenDone.sleep(session.id, dryRun)
                  : (yield* whenDone.playing(session.id, x.plays, dryRun))
                    ? ("unchanged" as const)
                    : undefined;
            const wrote = r === "changed" || r === "taken";
            const skipped =
              r === undefined
                ? [skip("app_only")]
                : wrote || r === "unchanged"
                  ? []
                  : [skip(x._tag === "sleep" ? "not_sleeping" : "sleep_unavailable", r)];
            results.push({
              ref,
              outcome: skipped.length > 0 ? "refused" : wrote ? "changed" : "unchanged",
              changed: wrote ? [["whenDone"]] : [],
              skipped,
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "tool") {
            // Only a tool this core lists can be set up again.
            const known = deps.tools().some((t) => t.tool === x.tool);
            if (known && !dryRun) yield* deps.retryTool(x.tool);
            results.push({
              ref: x.item.ref,
              outcome: known ? "changed" : "refused",
              changed: [],
              skipped: known ? [] : [skipEntry("not_found", {}, undefined, 1, x.item.ref)],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "tip_shown") {
            // It conflicts with nothing, and a dry run shows no one anything.
            const spent =
              !dryRun &&
              (yield* deps.tips?.shown(audienceOf(session), x.tip) ?? Effect.succeed(false)) ===
                true;
            results.push({
              ref: x.item.ref,
              outcome: spent ? "changed" : "unchanged",
              changed: spent ? [["tipShown"]] : [],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "dismiss") {
            const mine = (yield* reset?.dismiss(x.ids, dryRun) ?? Effect.succeed(false)) === true;
            const batch = x.ids.includes(incompleteId)
              ? (yield* tasks.transcript.ended) !== undefined
              : false;
            if (batch && !dryRun) yield* tasks.transcript.forgetEnded;
            const gone = (yield* deps.dismiss(x.ids, dryRun, audienceOf(session))) || mine || batch;
            results.push({
              ref: x.item.ref,
              outcome: gone ? "changed" : "unchanged",
              changed: gone ? [["dismiss"]] : [],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "import") {
            const r = yield* importItem(x.item, dryRun, own, session.client);
            if (r.answer !== undefined) after.push({ n: results.length, run: r.answer });
            results.push({ ...r.report });
            continue;
          }
          if (x._tag === "reset") {
            const { ref, patch } = x.item;
            const told = (r: Obj): Obj => ({ ref, ...r, reach: noReach });
            const r = yield* reset!.answer(patch as never, session, dryRun);
            if (r.run !== undefined)
              after.push({ n: results.length, run: Effect.map(r.run, told) });
            results.push(told(r.report));
            continue;
          }
          if (x._tag === "crash") {
            // A crash conflicts with nothing, so the item's revision is
            // never checked; a dry run keeps nothing.
            const crash = (x.item.patch as { readonly crash?: CrashReport } | undefined)?.crash;
            if (crash !== undefined && !dryRun) {
              crashes.record(crash, session.client, yield* now);
              yield* deps.log.tell({ of: "crash", client: session.client });
            }
            const after = yield* diagnosticsRecord;
            results.push({
              ref: x.item.ref,
              revision: after.revision,
              outcome: crash === undefined ? "unchanged" : "changed",
              changed: crash === undefined ? [] : [["crash"]],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "feedback") {
            const r = yield* feedbackItem(x.item, x.images, session);
            if (!dryRun && r.send !== undefined) after.push({ n: results.length, run: r.send });
            results.push({ ...r.report });
            continue;
          }
          if (x._tag === "vote") {
            const r = yield* voteItem(x.item, session, dryRun);
            if (!dryRun && r.send !== undefined) after.push({ n: results.length, run: r.send });
            results.push({ ...r.report });
            continue;
          }
          if (x._tag === "follow" || x._tag === "take_out" || x._tag === "put_back") {
            const was = yield* tasks.entries.itemWritten(x.key);
            const { revision } = was;
            if (x.item.revision !== undefined && x.item.revision !== revision) {
              results.push({
                ref: x.item.ref,
                revision,
                outcome: "refused",
                changed: [],
                skipped: [skipEntry("changed_since", {}, undefined, 1, x.item.ref)],
                reach: noReach,
                notices: [],
              });
              continue;
            }
            // An item without files is nowhere to be taken out of.
            if (x._tag !== "follow" && !was.shown) {
              results.push({
                ref: x.item.ref,
                revision,
                outcome: "refused",
                changed: [],
                skipped: [skipEntry("no_longer_applies", {}, undefined, 1, x.item.ref)],
                reach: noReach,
                notices: [],
              });
              continue;
            }
            const unchanged =
              x._tag === "follow"
                ? (x.follow === undefined) === (was.followingSince === undefined)
                : (x._tag === "take_out") === was.takenOut;
            if (!unchanged && !dryRun) {
              if (x._tag === "take_out") yield* tasks.entries.takeOut(x.key, yield* now);
              else if (x._tag === "put_back") yield* tasks.entries.putBack(x.key);
              else if (x.follow !== undefined)
                yield* tasks.entries.follow(x.key, x.follow.link, x.follow.title, yield* now);
              else yield* tasks.entries.unfollow(x.key);
            }
            const after = dryRun ? was : yield* tasks.entries.itemWritten(x.key);
            results.push({
              ref: x.item.ref,
              revision: after.revision,
              outcome: unchanged ? "unchanged" : "changed",
              changed: unchanged ? [] : [[x._tag === "follow" ? "followingSince" : "library"]],
              skipped: [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "queue") {
            const g = yield* tasks.writeGroupWant(
              { _tag: "queue" },
              x.want,
              x.item.revision,
              session,
              dryRun,
            );
            results.push({
              ref: x.item.ref,
              ...(g.outcome === "not_found" ? {} : { revision: g.revision }),
              outcome: g.outcome === "changed" || g.outcome === "unchanged" ? g.outcome : "refused",
              changed: g.outcome === "changed" ? [["want"]] : [],
              skipped:
                g.outcome === "changed_since" || g.outcome === "not_found"
                  ? [skipEntry(g.outcome, {}, undefined, 1, x.item.ref)]
                  : [],
              reach: noReach,
              notices: [],
            });
            continue;
          }
          if (x._tag === "signin") {
            // A switch to the File source beside a cookies file Settings
            // refused, as Use a cookies.txt file sends both: the site keeps
            // the mode it had, for the same reason, and the rest of its patch
            // applies.  Settings' items are written first, so the file is
            // judged before the mode.
            const fileRefused = [...settingsResults.values()]
              .filter((r) => {
                const ref = r["ref"] as Obj;
                return (
                  ref["_tag"] === "setting" &&
                  ref["key"] === "cookies_file" &&
                  r["outcome"] === "refused"
                );
              })
              .flatMap((r) => r["skipped"] as ReadonlyArray<Obj>)[0];
            if (fileRefused !== undefined && x.item.patch?.["mode"] === "file") {
              const { mode: _mode, ...rest } = x.item.patch;
              const r = yield* signInWrite(
                { ...x, item: { ...x.item, patch: rest } },
                dryRun,
                byPersonHere,
              );
              results.push({
                ...r,
                outcome: r.outcome === "unchanged" ? "refused" : r.outcome,
                skipped: [
                  ...r.skipped,
                  skipEntry(
                    fileRefused["code"] as keyof typeof skips,
                    (fileRefused["params"] ?? {}) as Obj,
                    ["patch", "mode"],
                    1,
                    x.item.ref,
                  ),
                ],
                reach: noReach,
              });
              continue;
            }
            results.push({ ...(yield* signInWrite(x, dryRun, byPersonHere)), reach: noReach });
            continue;
          }
          if (x._tag === "signinPush") {
            const r = yield* deps.signIns.pushSet(
              x.where,
              x.item.patch?.["push"] as never,
              dryRun,
              signInSkip(x.item),
            );
            results.push({ ...r, reach: noReach });
            continue;
          }
          if (x._tag === "signinRemove") {
            results.push({ ...(yield* deps.signIns.remove(x.target, dryRun)), reach: noReach });
            continue;
          }
          if (x._tag === "add") {
            const r = yield* tasks.writeAdd(x.key, x.patch, x.item.revision, session, dryRun);
            results.push(reportOf(x.item, r));
            // Remember for its sites moves other pastes' waiting links of
            // those sites (tasks.ts, `followProfiles`), once the write's
            // task locks are let go.
            if (!dryRun && x.patch.remember === true && r.outcome === "changed") {
              if (atomic) recheckAfter = true;
              else yield* tasks.recheckVersions;
            }
            continue;
          }
          if (x._tag === "get_missing") {
            // `dry`: checks it and says what it would do.  Else does it, as
            // checked before, whatever this very call wrote since.
            const get = (dry: boolean) =>
              Effect.gen(function* () {
                const { revision } = yield* tasks.entries.itemWritten(x.key);
                const got =
                  dry && x.item.revision !== undefined && x.item.revision !== revision
                    ? ({ _tag: "stale" } as const)
                    : yield* tasks.getMissing(x.key, x.sizeOk, session, dry);
                const changes = got._tag === "got" && got.tasks + got.adds > 0;
                const skipped =
                  got._tag === "stale"
                    ? [skipEntry("changed_since", {}, undefined, 1, x.item.ref)]
                    : got._tag === "asks"
                      ? [
                          skipEntry(
                            "size_unconfirmed",
                            { count: got.size.count, known: got.size.known, paused: false },
                            ["patch", "getMissing", "sizeOk"],
                            1,
                            x.item.ref,
                          ),
                        ]
                      : [];
                return {
                  ref: x.item.ref,
                  revision,
                  outcome: got._tag !== "got" ? "refused" : changes ? "changed" : "unchanged",
                  changed: [],
                  skipped,
                  reach: noReach,
                  notices: [],
                };
              });
            const would = yield* get(true);
            // One at a time, each asked again what is missing, so two presses
            // never add an entry twice.
            if (!dryRun && would.outcome === "changed")
              after.push({
                n: results.length,
                run: gettingMissing.withPermits(1)(
                  Effect.map(get(false), (r) => ({
                    ...r,
                    outcome: skippedParts(r.outcome, x.skips),
                    skipped: [...r.skipped, ...x.skips],
                  })),
                ),
              });
            results.push(would);
            continue;
          }
          if (x._tag === "itemRemove") {
            const r = yield* itemRemoval(
              x,
              dryRun,
              session,
              at,
              (together ??= deps.results.trashes.askedTogether()),
            );
            if (r.trash !== undefined) after.push({ n: results.length, run: r.trash });
            results.push(r.report);
            continue;
          }
          if (x._tag === "resultRemove") {
            removals ??= deps.results.removing();
            const r = yield* resultRemoval(x, dryRun, session, at, removals);
            if (r.trash !== undefined)
              after.push({ n: results.length, ...r.trash, removing: removals });
            results.push(r.report);
            continue;
          }
          if (x._tag === "open") {
            const run = openItem(x, dryRun, session, own);
            // The window that asks may take seconds to come, and holds up no other edit.
            if (x.how === "ask" && !dryRun) {
              after.push({ n: results.length, run });
              results.push({});
            } else results.push(yield* run);
            continue;
          }
          if (x._tag === "subtitlesOf" || x._tag === "textAgain") {
            const got =
              x._tag === "textAgain"
                ? dryRun
                  ? ((yield* tasks.transcript.ended)?.count ?? 0)
                  : yield* tasks.transcript.again(session)
                : yield* tasks.transcript.getSubtitlesOf(x.ref, x.get, session, dryRun);
            const began = typeof got === "string" ? 0 : got;
            results.push({
              ref: x.item.ref,
              outcome: typeof got === "string" ? "refused" : began > 0 ? "changed" : "unchanged",
              changed: began > 0 ? [[x._tag === "textAgain" ? "gettingText" : "subtitles"]] : [],
              skipped:
                typeof got === "string" ? [skipEntry(got, {}, undefined, 1, x.item.ref)] : [],
              reach:
                x._tag === "textAgain"
                  ? noReach
                  : { ...noReach, tasks: { count: began, of: x.item.ref } },
              notices: [],
            });
            continue;
          }
          if (x._tag === "transcript") {
            const r = yield* transcriptItem(x, dryRun, session);
            // A slow drive holds up no other edit.
            if ("saving" in r) after.push({ n: results.length, run: r.saving });
            results.push(r.report);
            continue;
          }
          if (x._tag === "locate") {
            const r = yield* locateItem(x, own, dryRun, {
              who: { device: session.device, client: session.client },
              at,
            });
            if ("search" in r) after.push({ n: results.length, run: r.search });
            results.push(r.report);
            continue;
          }
          if (x._tag === "removeAdd") {
            const r = yield* tasks.removeAdd(x.key, x.item.revision, session, dryRun);
            results.push(reportOf(x.item, r, r.outcome === "changed" ? "removed" : r.outcome));
            continue;
          }
          const out = yield* tasks.writeItem(x.ref, x.patch, x.item.revision, session, dryRun);
          const summary = tasks.summarize(out, at);
          const revision =
            "id" in x.ref && !removing ? yield* tasks.revisionOf(x.ref.id) : undefined;
          results.push(
            reportOf(x.item, {
              ...summary,
              ...(revision === undefined ? {} : { revision: String(revision) }),
            }),
          );
        }
        // Each part of an item the core doesn't serve yet, skipped; an item
        // that changed nothing else is refused, its skips saying why.
        for (const [n, x] of planned.entries()) {
          if (x.skips.length === 0) continue;
          const r = results[n] as { outcome: string; skipped: ReadonlyArray<Obj> };
          r.skipped = [...r.skipped, ...x.skips];
          r.outcome = skippedParts(r.outcome, x.skips);
        }
        // A removal reports `removed` for what it removed.
        if (removing)
          for (const r of results)
            if (
              r["ref"] !== undefined &&
              (r["ref"] as Obj)["_tag"] === "task" &&
              r["outcome"] === "changed"
            )
              (r as { outcome: string }).outcome = "removed";
        return { dryRun, results, notices: [] };
      });
      if (!atomic) return yield* run;
      const taskItems = [...planned.keys()].filter((n) => planned[n]!._tag === "task");
      const done = yield* tasks.atomically(
        taskItems.map((n) => (planned[n] as Extract<Planned, { _tag: "task" }>).ref),
        (narrowed) =>
          Effect.suspend(() => {
            taskItems.forEach((n, i) => {
              planned[n] = {
                ...(planned[n] as Extract<Planned, { _tag: "task" }>),
                ref: narrowed[i]!,
              };
            });
            return run;
          }),
        removing,
      );
      if (recheckAfter) yield* tasks.recheckVersions;
      return done;
    });

  // ---- Reads.

  const DEFAULT_PAGE = 100;

  // An edit's report.  Each step it readied of the tasks it names by id,
  // never a set's thousands, is offered first, so a record read after
  // Start now or Resume says the download runs or what holds it.
  const edited = (p: Obj, session: Session) =>
    Effect.gen(function* () {
      const report = yield* write(p, session, false);
      const named = ((p["batch"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap((x) => {
        const ref = x["ref"] as Obj;
        return ref["_tag"] === "task" && typeof ref["id"] === "string" ? [ref["id"]] : [];
      });
      if (p["dryRun"] === true) return report;
      yield* wroteTasks([...new Set([...named, ...reached(report)])]);
      if (named.length > 0) {
        yield* tasks.offered(named, OFFERED_WITHIN);
        yield* wroteTasks(named);
      }
      return report;
    });

  // A page is read in one snapshot, as `recordOf` reads one record; a task
  // set's first page carries its total and actions, read in the same one, and
  // an item set's those for the texts of its things, a list's with how the
  // making of its own goes.
  // A site page's rows and a video's comments are read from the site, which
  // holds no reader for the seconds a request takes and writes what it
  // learns (thumbnails, the followed channels' rows), so they are read
  // outside one.
  const find = (p: Obj, session: Session) =>
    ["site_page_row", "site_comment"].includes(String((p["of"] as Obj)["_tag"]))
      ? findIn(p, session)
      : findInSnapshot(p, session);
  const thingsIn = (where: Obj) =>
    Effect.map(
      tasks.entries.items.page(where as ItemWhere, { by: "recorded" }, undefined, 1),
      (got) => (got === "not_a_page" ? 0 : (got.total ?? 0)),
    );
  const findInSnapshot = (p: Obj, session: Session) =>
    viewed(
      p["of"] as Obj,
      Effect.gen(function* () {
        const got = yield* findIn(p, session);
        const of = p["of"] as Obj;
        const after = (p["page"] as Obj | undefined)?.["after"];
        if (of["where"] === undefined || after !== undefined || got._tag === "groups") return got;
        if (of["_tag"] === "item" && theirs !== undefined && deps.off?.includes("speech") !== true)
          return {
            ...got,
            ...(yield* theirs.onItems(of["where"] as Obj, thingsIn, (where) =>
              tasks.entries.items.transcribed(where as ItemWhere),
            )),
          };
        if (of["_tag"] !== "task") return got;
        return {
          ...got,
          ...(yield* tasks.setActions(yield* taskWhere(of["where"] as Obj, ["of"]))),
        };
      }),
    );
  const findIn = (p: Obj, session: Session) =>
    Effect.gen(function* () {
      const of = p["of"] as Obj;
      const groupBy = p["groupBy"] as ReadonlyArray<string> | undefined;
      if (groupBy !== undefined && of["_tag"] === "task") {
        const bad = groupBy.findIndex((k) => !isTaskGroupKey(k));
        if (bad >= 0) return yield* refuse(notBuilt(["groupBy", bad], `counts by ${groupBy[bad]}`));
        // Counts come whole and unordered: a sort or a page is never dropped
        // without a word.
        const paged = (["sort", "reverse", "page"] as const).find((k) => p[k] !== undefined);
        if (paged !== undefined)
          return yield* refuse({
            _tag: "invalid",
            message: refusals.invalid.message,
            problems: [{ path: [paged], ...said("counts_take_no_sort_or_page") }],
          });
        const where = (of["where"] as Obj | undefined) ?? { ids: [of["id"]] };
        const groups = yield* tasks.groups(
          yield* taskWhere(where, ["of"]),
          groupBy as ReadonlyArray<TaskGroupKey>,
        );
        return { _tag: "groups" as const, groups };
      }
      if (groupBy !== undefined && of["_tag"] === "item") {
        const bad = groupBy.findIndex((k) => !isItemGroupKey(k));
        if (bad >= 0) return yield* refuse(notBuilt(["groupBy", bad], `counts by ${groupBy[bad]}`));
        const paged = (["sort", "page"] as const).find((k) => p[k] !== undefined);
        if (paged !== undefined)
          return yield* refuse({
            _tag: "invalid",
            message: refusals.invalid.message,
            problems: [{ path: [paged], ...said("counts_take_no_sort_or_page") }],
          });
        const { _tag: _t, where: many, ...one } = of;
        const groups = yield* tasks.entries.items.groups(
          (many as ItemWhere | undefined) ?? ({ ids: [one] } as unknown as ItemWhere),
          groupBy.filter(isItemGroupKey),
        );
        return {
          _tag: "groups" as const,
          groups: groups.map((g) => ({
            key: g.key,
            count: g.count,
            of: { _tag: "item", where: g.where },
          })),
        };
      }
      if (groupBy !== undefined && of["_tag"] === "result") {
        const bad = groupBy.findIndex((k) => !isResultKey(k));
        if (bad >= 0) return yield* refuse(notBuilt(["groupBy", bad], `counts by ${groupBy[bad]}`));
        const paged = (["sort", "reverse", "page"] as const).find((k) => p[k] !== undefined);
        if (paged !== undefined)
          return yield* refuse({
            _tag: "invalid",
            message: refusals.invalid.message,
            problems: [{ path: [paged], ...said("counts_take_no_sort_or_page") }],
          });
        const where = (of["where"] as ResultWhere | undefined) ?? { ids: [of["id"] as never] };
        const groups = yield* deps.results.groupResults(where, groupBy as ReadonlyArray<ResultKey>);
        return {
          _tag: "groups" as const,
          groups: groups.map((g) => ({
            key: g.key,
            ...(g.levels === undefined ? {} : { levels: g.levels }),
            count: g.count,
            of: { _tag: "result", where: g.where },
            newest: g.newest,
          })),
        };
      }
      const sort = p["sort"];
      const taskSort =
        of["_tag"] === "task" && of["where"] !== undefined && isTaskSort(sort) ? sort : undefined;
      const itemSort =
        of["_tag"] === "item" && of["where"] !== undefined && isItemSort(sort) ? sort : undefined;
      // The order a set of entries always comes in: list by list, by number.
      const byNumber = of["_tag"] === "entry" && sort === "number";
      if (sort !== undefined && taskSort === undefined && itemSort === undefined && !byNumber)
        return yield* refuse(notBuilt(["sort"], "find with sort"));
      const reverse = p["reverse"] === true;
      if (
        reverse &&
        !(of["_tag"] === "task" && of["where"] !== undefined) &&
        itemSort === undefined
      )
        return yield* refuse(notBuilt(["reverse"], "find in reverse"));
      for (const k of ["groupBy", "export"] as const)
        if (p[k] !== undefined) return yield* refuse(notBuilt([k], `find with ${k}`));
      const fields = p["fields"] as ReadonlyArray<string> | undefined;
      const project = (rec: Obj) => projectionOf(rec, fields ?? []);
      const page = (records: ReadonlyArray<Obj>, extra: Obj, next?: string) =>
        fields === undefined
          ? { _tag: "records", records, ...extra, ...(next === undefined ? {} : { next }) }
          : {
              _tag: "projected",
              projected: records.map(project),
              ...extra,
              ...(next === undefined ? {} : { next }),
            };
      const pg = (p["page"] as Obj | undefined) ?? {};
      const after = typeof pg["after"] === "string" ? pg["after"] : undefined;
      const limit = typeof pg["limit"] === "number" ? pg["limit"] : DEFAULT_PAGE;
      const notAPage = () =>
        refuse({
          _tag: "invalid",
          message: refusals.invalid.message,
          problems: [{ path: ["page", "after"], ...said("not_a_page_given") }],
        });
      // The records of a page's rows, read one after another until the next
      // would make the answer too large for a client to read (messages.ts), and
      // `held`, how many rows they took: at least one, so paging always moves on.
      // The core's own read of a whole set (`limit` Infinity) sends no answer
      // and takes all.
      const filled = <R>(
        rows: ReadonlyArray<R>,
        record: (r: R) => Effect.Effect<Obj | undefined, unknown>,
      ) =>
        Effect.gen(function* () {
          const records: Array<Obj> = [];
          let length = 0;
          let held = 0;
          for (const r of rows) {
            const rec = yield* record(r);
            const own =
              rec === undefined || limit === Infinity
                ? 0
                : lengthOf(fields === undefined ? rec : project(rec));
            if (rec !== undefined && !unsendable(rec, own)) {
              length += own;
              if (records.length > 0 && length > MESSAGE_ROOM) break;
              records.push(rec);
            }
            held++;
          }
          return { records, held };
        });
      // The same of records read together, with the cursor for the rest:
      // `next`, or `after` fewer of them where they don't all fit.
      const fitting = (
        together: ReadonlyArray<Obj>,
        next: string | undefined,
        after: (held: number) => Effect.Effect<string | undefined, unknown>,
      ) =>
        Effect.flatMap(
          filled(together, (r) => Effect.succeed(r)),
          ({ records, held }) =>
            Effect.map(held < together.length ? after(held) : Effect.succeed(next), (cursor) => ({
              records,
              next: cursor,
            })),
        );
      // A page of a set the core lists in order, its total on the first
      // page.  Each row comes with its place, a tuple that sorts as the set
      // does, and a page's token is its last row's place, so the next page
      // starts after that place even once its row left the set or rows
      // joined before it; `placeOf` places a token's row again where the
      // set's own order can (Entries' `selectPlaced`).
      const pageOf = <K, P extends RowPlace>(
        rows: ReadonlyArray<{ readonly key: K; readonly at: P }>,
        record: (k: K) => Effect.Effect<Obj | undefined, unknown>,
        placeOf: (at: P) => RowPlace = (at) => at,
      ) =>
        Effect.gen(function* () {
          const from = after === undefined ? undefined : placeOfToken(after);
          if (after !== undefined && from === undefined) return yield* notAPage();
          const at = from === undefined ? undefined : placeOf(from as P);
          const start = at === undefined ? 0 : rows.findIndex((r) => comparePlaces(r.at, at) > 0);
          const shown = start < 0 ? [] : rows.slice(start, start + limit);
          const { records, held } = yield* filled(shown, (r) => record(r.key));
          const last = shown[held - 1];
          return page(
            records,
            after === undefined ? { total: rows.length } : {},
            start + held < rows.length && last !== undefined ? tokenOf(last.at) : undefined,
          );
        });
      // The rows of a short list fixed for the call, placed by where each
      // stands in it.
      const placedIn = <K, R>(all: ReadonlyArray<K>, rows: ReadonlyArray<readonly [K, R]>) =>
        rows.map(([k, r]) => ({ key: r, at: [all.indexOf(k)] as const }));
      const where = (of["where"] as Obj | undefined) ?? undefined;
      const managed = (rec: Obj | undefined) =>
        rec !== undefined &&
        (where?.["managedBy"] === undefined ||
          (where["managedBy"] as ReadonlyArray<string>).includes(String(rec["managedBy"])));

      if (of["_tag"] === "task" && where !== undefined) {
        const w = yield* taskWhere(where, ["of"]);
        const got = yield* tasks.page(w, taskSort ?? "added", after, limit, reverse);
        if (got === undefined) return yield* notAPage();
        // With none of their fields asked for, the page's downloads are answered
        // from their rows, no record worked out for them: a client that only asks
        // which ones the set names.
        const { records, held } = yield* filled(got.rows, (r) =>
          fields?.length === 0
            ? Effect.succeed({
                _tag: "task",
                ref: { _tag: "task", id: r.t.id },
                revision: String(r.t.revision),
              })
            : tasks.taskRecord(r.t.id, false),
        );
        // The set's total and actions come on its first page (`find`).
        return page(records, {}, held < got.rows.length ? got.rows[held - 1]!.token : got.next);
      }
      if (of["_tag"] === "add" && where !== undefined)
        return yield* pageOf(yield* tasks.addPlaces(yield* addSetOf(where, ["of"])), (k) =>
          tasks.addRecord(k, false, fields),
        );
      if (of["_tag"] === "task" || of["_tag"] === "add") {
        const r = yield* recordOf(of as TaskOrAdd, false, session);
        return page(r === undefined ? [] : [r], {});
      }
      if (of["_tag"] === "entry") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        const adds = where["add"] as ReadonlyArray<string> | undefined;
        const placed = yield* tasks.entries.selectPlaced(where as EntryWhere);
        return yield* pageOf(
          placed.rows,
          (id) => tasks.entries.entryRecord(id, adds),
          placed.placeOf,
        );
      }
      if (of["_tag"] === "listed") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        // Paged after the last entry's place in listing order, so an
        // entry List more lists meanwhile never shifts a page.
        const walk = where["walk"] as WalkRef;
        const rows = yield* tasks.listed.order(walk);
        if (after !== undefined && !/^\d+$/.test(after)) return yield* notAPage();
        const from = after !== undefined ? Number(after) : -Infinity;
        const shown = rows.filter((r) => r.seq > from).slice(0, limit);
        const last = shown.at(-1);
        const read = yield* tasks.listed.records(
          walk,
          shown.map((r) => r.entry),
        );
        const { records, next } = yield* fitting(
          read,
          last !== undefined && last !== rows.at(-1) ? String(last.seq) : undefined,
          (held) => {
            const entry = (read[held - 1]!.ref as { readonly entry: string }).entry;
            return Effect.succeed(String(shown.find((r) => r.entry === entry)!.seq));
          },
        );
        return page(records, after === undefined ? { total: rows.length } : {}, next);
      }
      if (of["_tag"] === "item") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        const from = after === undefined ? undefined : placeOfToken(after);
        if (after !== undefined && from === undefined) return yield* notAPage();
        const got = yield* tasks.entries.items.page(
          where as ItemWhere,
          { by: itemSort ?? "recorded", reverse },
          from,
          limit,
        );
        if (got === "not_a_page") return yield* notAPage();
        // As with results: of the whole page at once.
        const { text, textIn } = where as ItemWhere;
        const beyond = (textIn ?? []).filter((x) => x !== "name");
        const said =
          text === undefined || beyond.length === 0
            ? undefined
            : yield* deps.results.itemsSaid(got.keys, text, beyond);
        const reads =
          (where as ItemWhere).read === true ? yield* deps.results.itemsRead(got.keys) : undefined;
        const begins =
          text === undefined &&
          (reads !== undefined || (where as ItemWhere).transcript?.includes("kept") === true)
            ? yield* deps.results.itemsBegin(
                got.keys,
                reads && new Map([...reads].map(([k, r]) => [k, r.of.id])),
              )
            : undefined;
        const { records, held } = yield* filled(got.keys, (k) =>
          Effect.map(Effect.flatMap(itemRecord(k, fields), withNewest), (r) => {
            const readLast = reads?.get(itemKeyOf(k));
            const its = said?.get(itemKeyOf(k));
            const begin = begins?.get(itemKeyOf(k));
            const goes = got.goesOn?.get(itemKeyOf(k));
            const number = goes === undefined ? got.numbers?.get(itemKeyOf(k)) : goes.number;
            return (
              r && {
                ...r,
                ...(its === undefined ? {} : { said: its }),
                ...(begin === undefined ? {} : { begins: begin }),
                ...(number === undefined ? {} : { number }),
                ...(goes === undefined
                  ? {}
                  : {
                      goOn: {
                        ...(goes.list === undefined ? {} : { list: goes.list }),
                        ...(goes.whole === undefined ? {} : { whole: goes.whole }),
                        ...(goes.first === undefined ? {} : { first: true }),
                      },
                    }),
                ...(readLast === undefined ? {} : { read: readLast }),
              }
            );
          }),
        );
        const next = got.after(held);
        return page(
          records,
          got.total === undefined ? {} : { total: got.total },
          next === undefined ? undefined : tokenOf(next),
        );
      }
      if (of["_tag"] === "result") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        // Library pages results itself, reading only a page's rows.  A
        // search by text answers each result's hits beside it.
        const from = after === undefined ? undefined : placeOfToken(after);
        if (after !== undefined && from?.every((x) => typeof x === "number") !== true)
          return yield* notAPage();
        const none = new Map<string, never>();
        const readPage = (most: number) =>
          deps.results.pageResults(where as ResultWhere, from as ResultPlace | undefined, most);
        const got = yield* readPage(limit);
        if (got === "not_a_page") return yield* notAPage();
        const text = (where as ResultWhere).text;
        // Of the whole page at once: a common word's places take one read of the index, not one each.
        const hits = text === undefined ? none : yield* deps.results.transcriptHits(got.keys, text);
        const described = text === undefined ? none : yield* deps.results.described(got.keys, text);
        const { records, held } = yield* filled(got.keys, (id) =>
          Effect.map(
            resultRecord(id),
            (r) =>
              r && {
                ...r,
                ...(hits.has(id) ? { hits: hits.get(id) } : {}),
                ...(described.has(id) ? { described: described.get(id) } : {}),
              },
          ),
        );
        const cut = held < got.keys.length ? yield* readPage(held) : got;
        return page(
          records,
          got.total === undefined ? {} : { total: got.total },
          cut === "not_a_page" || cut.last === undefined ? undefined : tokenOf(cut.last),
        );
      }
      if (of["_tag"] === "passage") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        // Each named one's passages in time order, placed by its place in the
        // list and the passage's start.
        const owners = where["result"] as ReadonlyArray<string>;
        const words = where["text"] as string | undefined;
        const rows = (yield* Effect.forEach(owners, (owner, n) =>
          Effect.map(
            deps.results.passages(owner, {
              from: where["from"] as number | undefined,
              to: where["to"] as number | undefined,
              words,
              transcript: where["transcript"] as Which | undefined,
              lines: where["lines"] as boolean | undefined,
              under: where["under"] as string | undefined,
            }),
            (ps) => ps.map((p) => ({ key: p, at: [n, p.at] as const })),
          ),
        )).flat();
        return yield* pageOf(rows, (p) => Effect.succeed(p.record() as Obj));
      }
      if (of["_tag"] === "queue") return page([yield* queueRecord(session)], {});
      if (of["_tag"] === "vote") {
        const r = yield* voteRecord;
        return page(r === undefined ? [] : [r], {});
      }
      if (of["_tag"] === "schema") return page([yield* schemaRead(fields)], {});
      if (
        where === undefined &&
        (of["_tag"] === "profile" ||
          of["_tag"] === "profile_group" ||
          of["_tag"] === "defaults" ||
          of["_tag"] === "setting" ||
          of["_tag"] === "device" ||
          of["_tag"] === "own_folder" ||
          isOwned(of["_tag"]) ||
          of["_tag"] === "gate")
      ) {
        const r = yield* get(of, session);
        return page(r["_tag"] === "absent" ? [] : [r], {});
      }
      if (of["_tag"] === "profile")
        return yield* pageOf(yield* settings.profilePlaces(where as never), profileRecord);
      if (of["_tag"] === "profile_group")
        return yield* pageOf(yield* settings.groupPlaces(where as never), settings.groupRecord);
      if (of["_tag"] === "defaults") {
        const types = (where?.["ids"] as ReadonlyArray<string> | undefined) ?? [
          undefined,
          ...libraryTypes,
        ];
        const sets = yield* Effect.cached(settings.shownProfilesSet);
        const records = yield* Effect.forEach(types, (t) =>
          Effect.map(settings.defaultsRecord(t, session.device, sets), (r) => [t, r] as const),
        );
        return yield* pageOf(
          placedIn(
            types,
            records.filter(([, r]) => managed(r)),
          ),
          (r) => Effect.succeed(r),
        );
      }
      if (of["_tag"] === "setting") {
        const keys = settingKeys.filter(
          (k) =>
            isSettingKey(k) &&
            ((where?.["ids"] as ReadonlyArray<string> | undefined)?.includes(k) ?? true),
        );
        const records = yield* Effect.forEach(keys, (k) =>
          Effect.map(settings.settingRecord(k), (r) => [k, r as Obj] as const),
        );
        return yield* pageOf(
          placedIn(
            settingKeys,
            records.filter(([, r]) => managed(r)),
          ),
          (r) => Effect.succeed(r),
        );
      }
      if (of["_tag"] === "signin") {
        if (where === undefined) return page([yield* deps.signIns.record(String(of["site"]))], {});
        // In the order the sign-ins list shows, or the order `ids` names them.
        const order = yield* deps.signIns.orderOf(where);
        const records = yield* deps.signIns.select(where);
        return yield* pageOf(
          records.map((r) => ({ key: r as Obj, at: [order.indexOf(r.ref.site)] as const })),
          (r) => Effect.succeed(r),
        );
      }
      if (of["_tag"] === "site") {
        if (where === undefined) {
          const r = yield* settings.siteRecord(String(of["site"]));
          return page(r === undefined ? [] : [r], {});
        }
        return yield* pageOf(yield* settings.sitePlaces(where as never), settings.siteRecord);
      }
      if (of["_tag"] === "gate")
        return yield* pageOf(
          (yield* gatesIn(where ?? {})).map((site) => ({ key: site, at: [site] as const })),
          gateRecord,
        );
      if (isOwned(of["_tag"])) {
        const type = of["_tag"];
        const keys = yield* theirs?.keys(type, where ?? {}) ?? Effect.succeed([]);
        return yield* pageOf(
          keys.map((key, n) => ({ key, at: [n] as const })),
          (key) => theirs?.record(type, key, false, isAgents(session)) ?? Effect.succeed(undefined),
        );
      }
      if (of["_tag"] === "site_answer") {
        const site = settings.siteKeyOf(String(where?.["site"]));
        const before = after === undefined ? undefined : Number(after);
        if (before !== undefined && !Number.isSafeInteger(before)) return yield* notAPage();
        // One more than the page holds says whether another follows.
        const rows = yield* deps.gates?.history(site, limit + 1, before) ?? Effect.succeed([]);
        const shown = rows.slice(0, limit);
        const { records, next } = yield* fitting(
          shown.map((r) => answerRecord(site, r)),
          rows.length > limit ? String(shown.at(-1)!.id) : undefined,
          (held) => Effect.succeed(String(shown[held - 1]!.id)),
        );
        return page(records, {}, next);
      }
      if (of["_tag"] === "own_folder")
        return page((yield* foldersIn(where ?? {})).map(asFolder), {});
      if (of["_tag"] === "device") {
        const records = yield* Effect.forEach(yield* settings.devicePlaces(where as never), (d) =>
          Effect.map(settings.deviceRecord(d.key, session.device), (r) => ({ key: r, at: d.at })),
        );
        return yield* pageOf(
          records.filter(
            ({ key: r }) =>
              r !== undefined &&
              (where?.["thisSession"] === undefined || r.thisSession === where["thisSession"]) &&
              (where?.["paired"] === undefined || r.paired === where["paired"]),
          ),
          (r) => Effect.succeed(r as Obj | undefined),
        );
      }
      if (of["_tag"] === "site_page_row" && where?.["following"] === true) {
        const read = yield* followingRows(after, limit, where["refresh"] === true, session);
        if ("bad" in read) return yield* notAPage();
        const { records, next } = yield* fitting(
          read.rows,
          "next" in read ? read.next : undefined,
          (held) => Effect.succeed(String(Number(after ?? 0) + held)),
        );
        return page(
          records,
          {
            ...("problem" in read ? { problem: read.problem } : {}),
            ...("checked" in read ? { checked: read.checked } : {}),
          },
          next,
        );
      }
      if (of["_tag"] === "site_comment") {
        const address = where?.["page"];
        const invalid = (code: "missing" | "not_a_video_page") =>
          refuse({
            _tag: "invalid",
            message: refusals.invalid.message,
            problems: [{ path: ["of", "where", "page"], ...said(code) }],
          });
        if (typeof address !== "string") return yield* invalid("missing");
        const readUpTo = (most: number) =>
          deps.comments(address, where?.["order"] === "newest" ? "newest" : "top", after, most);
        const read = yield* readUpTo(limit);
        if (read._tag === "bad_token") return yield* notAPage();
        if (read._tag === "none") return yield* invalid("not_a_video_page");
        if (read._tag === "problem") return page([], { problem: problemView(read.problem) });
        const { records, next } = yield* fitting(
          read.comments.map((c) => commentRecord(read.canonical, c)),
          read.next,
          // What a site gave is kept, so this asks it nothing.
          (held) => Effect.map(readUpTo(held), (a) => (a._tag === "comments" ? a.next : undefined)),
        );
        return page(records, read.count === undefined ? {} : { siteCount: read.count }, next);
      }
      if (of["_tag"] === "site_page_row") {
        const address = where?.["page"];
        if (typeof address !== "string")
          return yield* refuse({
            _tag: "invalid",
            message: refusals.invalid.message,
            problems: [{ path: ["of", "where", "page"], ...said("missing") }],
          });
        const read = yield* sitePageRows(address, after, limit, session);
        if ("bad" in read)
          return after !== undefined
            ? yield* notAPage()
            : yield* refuse({
                _tag: "invalid",
                message: refusals.invalid.message,
                problems: [{ path: ["of", "where", "page"], ...said("not_a_page_given") }],
              });
        const { records, next } = yield* fitting(
          read.rows,
          "next" in read ? read.next : undefined,
          // What a site gave is kept, so this asks it nothing.
          (held) =>
            Effect.map(sitePageRows(address, after, held, session), (a) =>
              "next" in a ? a.next : undefined,
            ),
        );
        return page(records, "problem" in read ? { problem: read.problem } : {}, next);
      }
      return yield* refuse(notBuilt(["of"], `find of ${String(of["_tag"])}`));
    });

  const wait = (p: Obj) =>
    Effect.gen(function* () {
      const notThere = refuse({
        _tag: "invalid",
        message: refusals.invalid.message,
        problems: [{ path: ["ref"], ...said("not_found") }],
      });
      const ref = p["ref"] as Obj;
      const limit = typeof p["limit"] === "number" ? p["limit"] : 20;
      const timeout = typeof p["timeout"] === "number" ? p["timeout"] : undefined;
      if (ref["_tag"] === "torrent") {
        const records = deps.parts?.torrents;
        const answer = records && (yield* waitOnTorrents({ records, hub, ref, timeout }));
        return answer ?? (yield* notThere);
      }
      if (ref["_tag"] === "result" || ref["_tag"] === "found_file") {
        const id = String(ref["id"]);
        const of = { _tag: ref["_tag"], id } as const;
        const there =
          of._tag === "found_file"
            ? (yield* theirs?.fileAt(id) ?? Effect.succeed(undefined)) !== undefined
            : yield* Effect.map(
                deps.results.resultRecord(id),
                (rec) => rec !== undefined && rec["state"] !== "deleted",
              );
        if (!there) return yield* notThere;
        // What its site is asked for, and what Arroxy makes of it.
        const both = yield* Effect.all(
          [
            ...(of._tag === "result" ? [tasks.transcript.settled(id, timeout)] : []),
            ...(theirs === undefined ? [] : [theirs.settled(of, timeout)]),
          ],
          { concurrency: "unbounded" },
        );
        return {
          settled: both.every((x) => x.settled),
          groups: [],
          onPerson: { count: both.some((x) => x.held) ? 1 : 0, of: ref, tasks: [] },
        };
      }
      const set = ref["where"] !== undefined;
      // A set of adds waits on the tasks of the adds its `where` names when
      // the call arrives, as `find` of them lists those adds.
      const r = !set
        ? (ref as TaskOrAdd)
        : ref["_tag"] === "add"
          ? {
              _tag: "task" as const,
              where: { add: yield* tasks.addKeys(yield* addSetOf(ref["where"] as Obj, ["ref"])) },
            }
          : { _tag: "task" as const, where: yield* plainTaskWhere(ref["where"] as Obj, ["ref"]) };
      // Its list left it out: it is gone, or about to be.
      const leftOut = Effect.map(
        "id" in r ? tasks.leftOutTask(r.id) : Effect.succeed(undefined),
        (left) =>
          left && {
            settled: true,
            leftOut: left,
            groups: [],
            onPerson: { count: 0, of: ref, tasks: [] },
          },
      );
      if (!("where" in r) && !(yield* tasks.exists(r))) {
        const left = yield* leftOut;
        if (left !== undefined) return left;
        return yield* notThere;
      }
      const answer = yield* tasks.waitOn(r, limit, timeout);
      return (answer.settled ? yield* leftOut : undefined) ?? answer;
    }).pipe(Effect.scoped);

  // The counts of a set of items or results kept live (`watch` with
  // `groupBy`): `reset`, the set's groups as `find` with that `groupBy`
  // answers them, then `live`; then its groups again after each batch of
  // changes to what Library keeps, whenever they differ from those last
  // sent.  A client keeps the Library's counts current this way without
  // holding its records.  It never resumes a cursor; it starts over, as any
  // derived watch does.
  const watchCounts = (p: Obj, session: Session) =>
    Effect.gen(function* () {
      const q = { of: p["of"], groupBy: p["groupBy"] };
      // Refused as `find` refuses it, before anything is sent.
      yield* find(q, session);
      const cursor = (seq: number) => `${startId}:${seq}:${hub.timeOf(seq)}`;
      let last: string | undefined;
      // A count reads the whole set, so counting takes a fifth of the time at
      // most: what changes while it rests, as when thousands of things are
      // taken out, is counted once.  It never rests long, as after a count the
      // computer slept through.  In ms, on a clock no one sets.
      const REST = 2000;
      const now = Effect.map(Clock.monotonicTimeNanos, (n) => Number(n / 1_000_000n));
      let restsUntil = 0;
      const counts = (seq: number) =>
        Effect.gen(function* () {
          const from = yield* now;
          if (restsUntil > from) yield* Effect.sleep(restsUntil - from);
          const began = yield* now;
          const { groups } = (yield* find(q, session)) as { groups: ReadonlyArray<Obj> };
          const ended = yield* now;
          restsUntil = ended + Math.min(REST, 4 * (ended - began));
          const stamp = JSON.stringify(groups);
          if (stamp === last) return [];
          last = stamp;
          return [yield* encode(WatchEvent, { _tag: "counts", cursor: cursor(seq), groups })];
        });
      // Both sets, and every key they are counted by, are read from items,
      // results and list entries alone.
      const moves = (c: Change) =>
        c.progress !== true && (c.type === "item" || c.type === "result" || c.type === "entry");
      const r = yield* hub.resume(undefined, Effect.succeed(new Set<string>()));
      if (stopping) return Stream.empty;
      return r.events.pipe(
        Stream.takeWhile(() => !stopping),
        Stream.flatMap((b) =>
          Stream.fromIterableEffect(
            Effect.gen(function* () {
              const behind = b.find(isBehind);
              if (behind !== undefined) {
                last = undefined;
                return [
                  yield* encode(WatchEvent, { _tag: "reset", cursor: cursor(behind.seq) }),
                  ...(yield* counts(behind.seq)),
                  yield* encode(WatchEvent, { _tag: "live", cursor: cursor(behind.seq) }),
                ];
              }
              return (b as ReadonlyArray<Logged>).some((e) => moves(e.change))
                ? yield* counts(b.at(-1)!.seq)
                : [];
            }),
          ),
        ),
      );
    });

  // `find` kept live, for one task, one add, a task set, whose actions
  // follow each change that moves a verb's count, sign-ins, the queue,
  // devices and settings.
  const watch = (p: Obj, session: Session) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const of = p["of"] as Obj;
        if (p["groupBy"] !== undefined) {
          if ((of["_tag"] !== "item" && of["_tag"] !== "result") || of["where"] === undefined)
            return yield* refuse(
              notBuilt(["groupBy"], "grouped watches of anything but items and results"),
            );
          return yield* watchCounts(p, session);
        }
        const paged = p["paged"] === true;
        if (
          paged &&
          ((of["_tag"] !== "item" && of["_tag"] !== "entry") || of["where"] === undefined)
        )
          return yield* refuse(
            notBuilt(["paged"], "a paged watch of anything but a set of items or entries"),
          );
        // Each record cut to these, as `find` answers it.
        const fields = p["fields"] as ReadonlyArray<string> | undefined;
        // `held`: whether the client holds the changed task as a member,
        // when this watch hasn't told it.
        // A record a match or a snapshot already read rides with its ref.
        type Match = { ref: Watched; left: boolean; record?: Obj; view?: number };
        // What each event of a batch sends, for every watch but a derived one.
        let matches:
          | ((
              c: Change,
              held: boolean,
            ) => Effect.Effect<Match | ReadonlyArray<Match> | undefined, unknown>)
          | undefined;
        // Whether the watch starts over whatever its cursor.
        let fresh = false;
        let snapshot: Effect.Effect<ReadonlyArray<Watched | Omit<Match, "left">>, unknown>;
        let members: Effect.Effect<ReadonlySet<string>, unknown> = Effect.succeed(new Set());
        let where: TaskWhere | undefined;
        // Where a task set's snapshot starts its ended tasks, as a start over
        // sets it from the client's last cursor.
        let endedSince: number | undefined;
        // Whether the client was last told each record is in the set.
        const told = new Map<string, boolean>();
        // For a watch of tasks, those each result's change in the batch under
        // way touches (Tasks' `touchedBy`).
        let touched: ReadonlyMap<string, ReadonlySet<string>> = new Map();
        const touches = (c: Change) =>
          c.type === "result" && c.progress !== true ? touched.get(c.key) : undefined;
        // Which of a batch's tasks are in the set, read at once before its
        // changes are matched one by one; and that read.
        let batchIn:
          | { readonly of: ReadonlySet<string>; readonly in: ReadonlySet<string> }
          | undefined;
        let readMembers:
          | ((ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, unknown>)
          | undefined;
        const membersOf = (of: ReadonlySet<string>) =>
          readMembers === undefined || of.size === 0
            ? Effect.succeed(undefined)
            : Effect.map(readMembers([...of]), (ids) => ({ of, in: new Set(ids) }));
        // A set's membership as a watch reads it: a change to a record of
        // `type` matches while the record is in the set or the client was
        // last told it is, leaving once it isn't; the snapshot counts every
        // member told, though it may send fewer.  Progress moves no record in
        // or out, so one told before is as it was, its set unread.
        const setWatch = (
          type: string,
          inSet: (key: string) => Effect.Effect<boolean, unknown>,
          select: Effect.Effect<ReadonlyArray<string>, unknown>,
          refOf: (key: string) => Watched,
          // What a start sends, where it isn't the whole set.
          start: Effect.Effect<
            { readonly members: ReadonlyArray<string>; readonly send: ReadonlyArray<string> },
            unknown
          > = Effect.map(select, (keys) => ({ members: keys, send: keys })),
        ) => ({
          matches: (c: Change, held: boolean) =>
            c.type !== type
              ? Effect.succeed(undefined)
              : c.progress === true && told.has(c.key)
                ? Effect.succeed(
                    told.get(c.key) === true ? { ref: refOf(c.key), left: false } : undefined,
                  )
                : Effect.map(inSet(c.key), (inside) => {
                    const was = told.get(c.key) ?? held;
                    told.set(c.key, inside);
                    return inside || was ? { ref: refOf(c.key), left: !inside } : undefined;
                  }),
          members: Effect.map(select, (keys): ReadonlySet<string> => new Set(keys)),
          snapshot: Effect.map(start, ({ members, send }) => {
            for (const k of members) told.set(k, true);
            return send.map(refOf);
          }),
        });
        // What a whole batch changed, read once: a derived watch's (`derived`,
        // below), and beyond `matches` the finished rows'.
        let readBatch:
          | ((changes: ReadonlyArray<Change>) => Effect.Effect<ReadonlyArray<Match>, unknown>)
          | undefined;
        // A watch of records the core works out when asked, as a result's:
        // what it last told lives here alone, a stamp per record, so it
        // starts over rather than resuming a cursor.  A batch of changes
        // reads once the records any of them that isn't progress alone, or is of
        // a record that shows it (`progress`), may
        // have changed (`touched`), those of them still in the set, sending
        // each whose stamp moved and `left` for one told before that left
        // the set.  A drive coming or going is a `result` change per result
        // with a file on it (Library's `runChecks`), so it reads only
        // those.  A read updates `stamps` only
        // once it is done, so one that fails changes nothing; a snapshot
        // starts them afresh.  Reads run one at a time, in the order the
        // watch's stream takes the batches.
        const derived = (o: {
          // The set's keys, or those of `keys` in it.
          readonly select: (
            keys?: ReadonlyArray<string>,
          ) => Effect.Effect<ReadonlyArray<string>, unknown>;
          readonly record: (key: string) => Effect.Effect<Obj | undefined, unknown>;
          readonly refOf: (key: string) => Watched | undefined;
          readonly touched: (
            c: Change,
          ) => Effect.Effect<ReadonlyArray<string> | undefined, unknown>;
          // Before a batch's first `touched`.
          readonly start?: Effect.Effect<void>;
          // Once a batch's read succeeded: what `touched` found moved is
          // what the next batch compares with.
          readonly settle?: Effect.Effect<void>;
          // Whose own progress its records show, such as how far a text is.
          readonly progress?: "result" | "item";
          // A start sends none of the set, which its client pages: one it
          // pages may be any, so each that is no longer in the set is told.
          readonly paged?: true;
        }) => {
          fresh = true;
          const stamps = new Map<string, string>();
          const read = (keys?: ReadonlyArray<string>) =>
            Effect.gen(function* () {
              const { view, got } = yield* viewed(
                of,
                Effect.gen(function* () {
                  const view = yield* viewNow;
                  const out: Array<{ key: string; record: Obj | undefined }> = [];
                  for (const key of yield* o.select(keys))
                    out.push({ key, record: yield* o.record(key) });
                  return { view, got: out };
                }),
              );
              const out: Array<Match> = [];
              const there = new Set<string>();
              for (const { key, record } of got) {
                if (record === undefined) continue;
                there.add(key);
                const stamp = JSON.stringify(record);
                if (stamps.get(key) === stamp) continue;
                stamps.set(key, stamp);
                out.push({ ref: o.refOf(key)!, left: false, record, view });
              }
              for (const key of keys ?? [...stamps.keys()])
                if ((o.paged || stamps.has(key)) && !there.has(key)) {
                  stamps.delete(key);
                  const ref = o.refOf(key);
                  if (ref !== undefined) out.push({ ref, left: true });
                }
              return out as ReadonlyArray<Match>;
            });
          return {
            // A batch's changes, each `type` and `key` once: a burst of one
            // record's changes, or of profile writes, asks `touched` once.
            readBatch: (changes: ReadonlyArray<Change>) =>
              Effect.gen(function* () {
                yield* o.start ?? Effect.void;
                const distinct = new Map<string, Change>();
                for (const c of changes)
                  if (c.progress !== true || c.type === o.progress)
                    distinct.set(`${c.type}\u0000${c.key}`, c);
                const keys = new Set<string>();
                for (const c of distinct.values())
                  for (const k of (yield* o.touched(c)) ?? []) keys.add(k);
                const out = keys.size === 0 ? [] : yield* read([...keys]);
                yield* o.settle ?? Effect.void;
                return out;
              }),
            snapshot: Effect.andThen(
              Effect.sync(() => stamps.clear()),
              Effect.map(o.paged ? Effect.succeed([]) : read(), (ms) =>
                ms.flatMap((m) =>
                  m.left ? [] : [{ ref: m.ref, record: m.record!, view: m.view! }],
                ),
              ),
            ),
          };
        };
        if (of["where"] === undefined && (of["_tag"] === "task" || of["_tag"] === "add")) {
          const one = of as TaskOrAdd;
          const k = one._tag === "task" ? one.id : one.key;
          // A task's record also follows the changes Tasks says touch it.
          matches = (c) =>
            c.type === one._tag && c.key === k
              ? Effect.succeed({ ref: one, left: false })
              : one._tag !== "task"
                ? Effect.succeed(undefined)
                : Effect.succeed(
                    touches(c)?.has(k) === true ? { ref: one, left: false } : undefined,
                  );
          snapshot = Effect.map(tasks.exists(one), (e) => (e ? [one] : []));
        } else if (of["_tag"] === "task" && of["where"] !== undefined) {
          const w = yield* taskWhere(of["where"] as Obj, ["of"]);
          where = w;
          readMembers = (ids) =>
            tasks.idsOf({
              ...w,
              ids: w.ids === undefined ? ids : ids.filter((id) => w.ids!.includes(id)),
            });
          const inSet = (id: string) =>
            batchIn?.of.has(id) === true ? Effect.succeed(batchIn.in.has(id)) : tasks.inSet(id, w);
          const set = setWatch(
            "task",
            inSet,
            tasks.idsOf(w),
            (id) => ({ _tag: "task", id }),
            // Membership stays the whole set, so a task the client holds,
            // sent or paged with `find`, hears it left; what the snapshot
            // sends is Tasks' to bound.
            Effect.suspend(() => tasks.watchStart(w, endedSince)),
          );
          ({ members, snapshot } = set);
          if (w.finishedRow === true) {
            const rows = tasks.rowsWatch();
            // One change may move many rows, all at its one cursor, which a resume would go on after.
            fresh = true;
            // Before the members are read: a change between the two is then looked at again.
            snapshot = Effect.andThen(rows.start, snapshot);
            // Read once a batch: each download of a list asks for all under it.
            readBatch = (changes) =>
              Effect.gen(function* () {
                const moved = (yield* rows.moved(
                  changes.flatMap((c) => (c.type === "task" && c.progress !== true ? [c.key] : [])),
                )).filter((id) => w.ids?.includes(id) !== false);
                if (moved.length === 0) return [];
                const inside = new Set(yield* tasks.idsOf({ ...w, ids: moved }));
                const out: Array<Match> = [];
                for (const id of moved) {
                  const is = inside.has(id);
                  if (is === (told.get(id) ?? false)) continue;
                  told.set(id, is);
                  out.push({ ref: { _tag: "task", id }, left: !is });
                }
                return out;
              });
          }
          // A task's record also names the result it made, with that
          // result's state (records.ts, TaskRecord's `result`), which moves
          // as Library tells of the result, a drive coming or going
          // included; neither moves a task in or out of the set, but of one
          // of those with, or without, a transcript.  A file
          // deleted outside Arroxy shows not found at Library's next check of
          // its result, as a result's watch shows it.
          matches = (c, held) =>
            c.type !== "result"
              ? set.matches(c, held)
              : w.transcript !== undefined
                ? Effect.map(
                    Effect.forEach([...(touches(c) ?? [])], (id) =>
                      set.matches({ type: "task", key: id }, false),
                    ),
                    (ms) => ms.flatMap((m) => m ?? []),
                  )
                : Effect.map(Effect.filter([...(touches(c) ?? [])], inSet), (inside) =>
                    inside.map((id): Match => {
                      told.set(id, true);
                      return { ref: { _tag: "task", id }, left: false };
                    }),
                  );
        } else if (of["_tag"] === "add" && of["where"] !== undefined) {
          const w = yield* addSetOf(of["where"] as Obj, ["of"]);
          ({ matches, members, snapshot } = setWatch(
            "add",
            (key) => tasks.addInSet(key, w),
            tasks.addKeys(w),
            (key) => ({ _tag: "add", key }),
          ));
        } else if (of["_tag"] === "signin") {
          // One sign-in is the set of its site alone.
          const w = (of["where"] as Obj | undefined) ?? { ids: [String(of["site"])] };
          // Kept open with the watch, so Sign-ins looks at what tells no one.
          yield* deps.signIns.watching(w);
          const set = setWatch(
            "signin",
            (key) => deps.signIns.inSet(w, key),
            Effect.map(deps.signIns.select(w), (rs) => rs.map((r) => r.ref.site)),
            (site) => ({ _tag: "signin", site }),
          );
          ({ members, snapshot } = set);
          matches = (c, held) => {
            const key = deps.signIns.moved(c);
            return key === undefined
              ? Effect.succeed(undefined)
              : set.matches({ type: "signin", key }, held);
          };
        } else if (of["_tag"] === "queue") {
          // The queue's record reads every task: any task's or add's change
          // may move it.  A download's progress moves it many times a
          // second, so a progress-only change sends it at most once a
          // second; any other change sends it at once, and so does one after
          // the clock was set back.
          let sentAt = -Infinity;
          matches = (c) =>
            c.type !== "queue" && c.type !== "task" && c.type !== "add"
              ? Effect.succeed(undefined)
              : Effect.map(now, (at) => {
                  if (c.progress === true && at >= sentAt && at - sentAt < QUEUE_PROGRESS_EVERY)
                    return undefined;
                  sentAt = at;
                  return { ref: { _tag: "queue" } as const, left: false };
                });
          snapshot = Effect.succeed([{ _tag: "queue" }]);
        } else if (of["_tag"] === "vote") {
          matches = (c) =>
            Effect.succeed(
              c.type === "vote" ? { ref: { _tag: "vote" } as const, left: false } : undefined,
            );
          snapshot = Effect.succeed([{ _tag: "vote" }]);
        } else if (typeof of["_tag"] === "string" && of["_tag"] in keyed) {
          const type = of["_tag"] as keyof typeof keyed;
          const { refOf } = keyed[type];
          // A site is named as a write names it, by a host or a link too:
          // its changes are logged by its key.
          const keyOf =
            type === "site" || type === "gate"
              ? (r: Obj) => settings.siteKeyOf(String(r["site"]))
              : keyed[type].keyOf;
          // One record is the set of its key alone; a set, all `find` lists,
          // past a page of them.  Those that may be many are read by their
          // places, as each change reads the set again.
          const w = of["where"] as never;
          const keysOf = (
            places: Effect.Effect<ReadonlyArray<{ readonly key: string }>, unknown>,
          ) => Effect.map(places, (ps) => ps.map((p) => p.key));
          const select =
            of["where"] === undefined
              ? Effect.succeed([keyOf(of)])
              : type === "own_folder"
                ? Effect.map(foldersIn(w), (fs) => fs.map((f) => f.id))
                : type === "gate"
                  ? gatesIn(w)
                  : type === "profile"
                    ? keysOf(settings.profilePlaces(w))
                    : type === "profile_group"
                      ? keysOf(settings.groupPlaces(w))
                      : type === "site"
                        ? keysOf(settings.sitePlaces(w))
                        : Effect.map(find({ of, page: { limit: Infinity } }, session), (pg) =>
                            ((pg as { records?: ReadonlyArray<Obj> }).records ?? []).map((r) =>
                              keyOf(r["ref"] as Obj),
                            ),
                          );
          ({ matches, members, snapshot } = setWatch(
            type,
            (key) => Effect.map(select, (keys) => keys.includes(key)),
            select,
            refOf,
          ));
        } else if (theirs !== undefined && isOwned(of["_tag"])) {
          const type = of["_tag"];
          const select: Effect.Effect<ReadonlyArray<string>, unknown> = of["where"] === undefined
            ? Effect.succeed([theirs.keyOf(type, of)])
            : theirs.keys(type, of["where"] as Obj);
          ({ matches, members, snapshot } = setWatch(
            type,
            (key) => Effect.map(select, (keys) => keys.includes(key)),
            select,
            (key) => theirs.refOf(type, key) as Watched,
          ));
        } else if (of["_tag"] === "result") {
          // A result changes as Library tells (its record, its files, its
          // item, a drive coming or going, a check that found a file gone or
          // back).
          const one = of["where"] === undefined ? String(of["id"]) : undefined;
          const w = of["where"] as ResultWhere | undefined;
          ({ snapshot, readBatch } = derived({
            select: (keys) =>
              one !== undefined
                ? Effect.succeed((keys ?? [one]).filter((k) => k === one))
                : deps.results.selectResults(w!, keys),
            record: resultRecord,
            refOf: (id) => ({ _tag: "result", id }),
            touched: deps.results.resultsTouchedBy,
            progress: "result",
          }));
        } else if (of["_tag"] === "entry" || of["_tag"] === "item") {
          // Entries and items change as Library and the lists tell, and
          // with what their records read: their tasks, their decisions'
          // walks and adds, the versions those read (Entries' `watcher`),
          // their results' among them, a drive coming or going included.
          const watcher = tasks.entries.watcher(of as WatchScope, paged, fields);
          ({ snapshot, readBatch } = derived({
            ...watcher,
            ...(of["_tag"] === "item"
              ? {
                  progress: "item" as const,
                  record: (key: string) =>
                    Effect.flatMap(Effect.map(watcher.record(key), withTexts), withNewest),
                }
              : {}),
          }));
        } else if (of["_tag"] === "listed") {
          // A question's listed entries change with their walk's task: each
          // change of it that isn't progress alone reads the walk's stamps
          // (`Lists.listedRows`) and sends the records whose stamp moved,
          // read together, and `left` for those no longer listed.  What the
          // watch last told lives here alone, so it never resumes from a
          // cursor: it starts over.
          const one = of["where"] === undefined ? String(of["entry"]) : undefined;
          const walk = (one === undefined ? (of["where"] as Obj)["walk"] : of["walk"]) as WalkRef;
          const refOf = (entry: string): Watched => ({ _tag: "listed", walk, entry });
          const stamps = new Map<string, string>();
          const rows = Effect.map(tasks.listed.rows(walk), (rs) =>
            rs.filter((x) => one === undefined || x.entry === one),
          );
          const recordsOf = (entries: ReadonlyArray<string>) =>
            entries.length === 0 ? Effect.succeed([]) : tasks.listed.records(walk, entries);
          // The rows and the records of those whose stamp moved, read in one
          // snapshot; `stamps` changes only once the read is done, so a read
          // that fails changes nothing.
          const movedOf = (all: boolean) =>
            deps.snapshot(
              Effect.gen(function* () {
                const view = yield* viewNow;
                const rs = yield* rows;
                const moved = rs.filter((x) => all || stamps.get(x.entry) !== x.stamp);
                return { rs, view, records: yield* recordsOf(moved.map((x) => x.entry)) };
              }),
            );
          fresh = true;
          snapshot = Effect.map(movedOf(true), ({ rs, view, records }) => {
            stamps.clear();
            for (const x of rs) stamps.set(x.entry, x.stamp);
            return records.map((record) => ({ ref: record["ref"] as Watched, record, view }));
          });
          matches = (c) =>
            c.type !== "task" || c.key !== walk.task || c.progress === true
              ? Effect.succeed(undefined)
              : Effect.map(movedOf(false), ({ rs, view, records }) => {
                  const now = new Set<string>();
                  for (const x of rs) {
                    now.add(x.entry);
                    stamps.set(x.entry, x.stamp);
                  }
                  const left: Array<Match> = [];
                  for (const entry of stamps.keys())
                    if (!now.has(entry)) {
                      stamps.delete(entry);
                      left.push({ ref: refOf(entry), left: true });
                    }
                  const sent = records.map((record) => ({
                    ref: record["ref"] as Watched,
                    left: false,
                    record,
                    view,
                  }));
                  return [...sent, ...left];
                });
        } else return yield* refuse(notBuilt(["of"], "this watch"));

        // A cursor carries its event's number and the hub's time for it, which
        // a snapshot starting over from it reads (`endedSince`).
        const asked = /^(.+?):(\d+):(\d+)$/.exec(
          typeof p["cursor"] === "string" ? p["cursor"] : "",
        );
        // The time in the last cursor the client was sent: none on a fresh
        // watch.
        let cursorAt: number | undefined = asked === null ? undefined : Number(asked[3]);
        // The event it names.
        let cursorSeq = asked === null ? 0 : Number(asked[2]);
        const cursor = (seq: number) => {
          cursorSeq = seq;
          cursorAt = hub.timeOf(seq);
          return `${startId}:${seq}:${cursorAt}`;
        };
        // A download none of whose fields are asked for says that it changed,
        // its record never worked out: a client of its set's actions, or of
        // which downloads it holds.
        const namedEvent = (ref: Watched, revision: number | undefined, seq: number) =>
          encode(
            WatchEvent,
            revision === undefined
              ? { _tag: "left", cursor: cursor(seq), ref }
              : {
                  _tag: "projected",
                  cursor: cursor(seq),
                  record: { type: "task", ref, revision: String(revision), fields: {} },
                },
          );
        // The last change logged as each record sent was read, by its ref: the
        // record holds every one up to it, so none of those sends it again.  A
        // fill of thousands lasts seconds, in which most may change.
        const readAt = new Map<string, number>();
        let readUpTo = -1;
        const readNow = (ref: Watched) =>
          Effect.suspend(() => {
            readUpTo = hub.current();
            readAt.set(JSON.stringify(ref), readUpTo);
            return recordViewed(ref, session, fields);
          });
        // The queue's record cut to a few fields, as last sent: thousands of
        // downloads move it, and most of those move none of them.
        let queueSent: string | undefined;
        const sameQueue = (e: unknown) => {
          const { _tag, record } = e as Obj;
          if (_tag !== "projected" || of["_tag"] !== "queue") return false;
          const now = JSON.stringify(record);
          if (now === queueSent) return true;
          queueSent = now;
          return false;
        };
        const toldAlready = ({ m, seq }: { readonly m: Match; readonly seq: number }) =>
          !m.left && m.record === undefined && (readAt.get(JSON.stringify(m.ref)) ?? -1) >= seq;
        const recordEvent = (
          ref: Watched,
          seq: number,
          left: boolean,
          read?: { readonly record: Obj; readonly view: number },
        ): Effect.Effect<unknown, unknown> =>
          fields?.length === 0 && !left && ref._tag === "task"
            ? Effect.flatMap(tasks.revisionOf(ref.id), (revision) => namedEvent(ref, revision, seq))
            : Effect.flatMap(
                left
                  ? Effect.succeed(undefined)
                  : read !== undefined
                    ? Effect.succeed(read)
                    : readNow(ref),
                (got) =>
                  readAnswer(
                    WatchEvent,
                    got === undefined || unsendable(got.record)
                      ? { _tag: "left", cursor: cursor(seq), ref }
                      : fields !== undefined
                        ? {
                            _tag: "projected",
                            cursor: cursor(seq),
                            ...(fields.length === 0 ? {} : { view: got.view }),
                            record: projectionOf(got.record, fields),
                          }
                        : {
                            _tag: "record",
                            cursor: cursor(seq),
                            view: got.view,
                            record: got.record,
                          },
                  ),
              );
        // What the batch under way has cost (`restAfter`): the watch's own
        // work, never a wait for its client to take what it sends.
        let worked = 0;
        // The work of the batches before it that neither a rest nor the time
        // between them, at the rate of a rest, has paid off, and when the last
        // of them ended.
        let unrested = 0;
        let batchEnded = 0;
        // The writes seen as it began: one since may have changed what it
        // didn't read.
        let seen = 0;
        const working = <A, E, R>(work: Effect.Effect<A, E, R>) =>
          Effect.flatMap(now, (from) =>
            Effect.ensuring(
              work,
              Effect.map(now, (to) => void (worked += to - from)),
            ),
          );
        const rest = (us: number) => Effect.sleep(Duration.micros(BigInt(us)));
        // Comes after a batch, never before one, so a change after a quiet
        // moment is sent at once.  The log keeps what comes meanwhile, and a
        // stop ends the rest.
        const restAfterBatch = (es: ReadonlyArray<Logged>) =>
          Effect.flatMap(now, (at) => {
            const quiet = Math.max(0, at - worked - batchEnded);
            const took = Math.max(0, unrested - quiet / 4) + worked;
            const pause = restAfter(took);
            unrested = pause === 0 ? took : 0;
            batchEnded = at;
            if (pause === 0) return Effect.void;
            // Once a client's write is done, so that one look tells it, or a
            // while after a long one began, to tell what it did so far.
            const written = Effect.andThen(
              Deferred.await(pressed.next),
              Effect.suspend(() =>
                pressed.running === 0 ? Effect.void : Effect.race(rest(REST_KEPT), noneWriting),
              ),
            );
            // After progress alone a write ends all of it, else a press would
            // wait nearly always while downloads run.
            const kept = es.every((e) => e.change.progress === true)
              ? 0
              : Math.min(restAfter(worked), REST_KEPT);
            return Effect.race(
              Effect.andThen(
                rest(kept),
                Effect.suspend(() =>
                  pause === kept || pressed.seen !== seen
                    ? Effect.void
                    : Effect.race(rest(pause - kept), written),
                ),
              ),
              Deferred.await(stopped),
            );
          });
        // A set's actions, sent when its total or a verb's count changed since
        // the last sent; the reaches of those last sent outlive any number of other
        // reads until the watch ends.
        // A change outside the set reads only what it can move
        // (`outsideCounts`), and the whole set's counts only when that moved.
        let lastCounts: string | undefined;
        let lastOutside: string | undefined;
        // The tasks last counted, sent or not: one that came into the set and
        // left it again by the time its events are read is in no batch as a
        // change, though the counts read between the two hold it.
        let counted: ReadonlySet<string> = new Set();
        const actionsOf = where === undefined ? undefined : yield* tasks.liveActions;
        const outsideOf = where === undefined ? undefined : tasks.outsideCounts(where);
        // Before a set is counted again: counting thousands takes tens of
        // milliseconds, all in one turn, so clients' writes under way are
        // answered first, but for a long one, which holds it `REST_KEPT`.
        const answered = Effect.suspend(() =>
          lastCounts === undefined || counted.size < COUNT_WAITS
            ? Effect.void
            : Effect.andThen(
                pressed.running === 0
                  ? Effect.void
                  : Effect.raceAll([noneWriting, rest(REST_KEPT), Deferred.await(stopped)]),
                Effect.replicateEffect(Effect.yieldNow, ANSWER_TURNS, { discard: true }),
              ),
        );
        // In one view: a press stored between the two reads was sent, and the
        // counts before it remembered, so that a press back to them sent nothing.
        const actionsNow = deps.snapshot(
          Effect.gen(function* () {
            if (where === undefined || actionsOf === undefined) return undefined;
            const c = yield* tasks.setCounts(where);
            return { c, a: c.counts === lastCounts ? undefined : yield* actionsOf(where) };
          }),
        );
        // The event that tells them, none where no count changed.
        const tellActions = (now: Effect.Success<typeof actionsNow>, seq: number) =>
          Effect.gen(function* () {
            if (now === undefined) return [];
            counted = now.c.tasks;
            lastOutside = now.c.outside;
            if (now.a === undefined) return [];
            lastCounts = now.c.counts;
            return [yield* encode(WatchEvent, { _tag: "actions", cursor: cursor(seq), ...now.a })];
          });
        const actionsEvent = (seq: number, outsideOnly = false) =>
          actionsOf === undefined
            ? Stream.empty
            : Stream.unwrap(
                Effect.gen(function* () {
                  if (
                    outsideOnly &&
                    outsideOf !== undefined &&
                    lastCounts !== undefined &&
                    (yield* outsideOf) === lastOutside
                  )
                    return Stream.empty;
                  return Stream.fromIterable(yield* tellActions(yield* actionsNow, seq));
                }).pipe(working, (counting) => Effect.andThen(answered, counting)),
              );
        // What a start sends of a watch that asks for no fields: which records
        // its set holds, then its actions, both of one view, so that thousands
        // are looked through once, and at once, too quick for a client's write
        // to need to go ahead of what is left.
        const naming = (seq: number) =>
          Stream.fromIterableEffect(
            Effect.gen(function* () {
              const { refs, revisions, now } = yield* deps.snapshot(
                Effect.gen(function* () {
                  const refs = (yield* snapshot).map((x) => ("ref" in x ? x.ref : x));
                  const ids = refs.flatMap((r) => (r._tag === "task" ? [r.id] : []));
                  return { refs, revisions: yield* tasks.revisionsOf(ids), now: yield* actionsNow };
                }),
              );
              const named = yield* Effect.forEach(refs, (r) =>
                namedEvent(r, r._tag === "task" ? revisions.get(r.id) : undefined, seq),
              );
              return [...named, ...(yield* tellActions(now, seq))];
            }).pipe(working),
          );
        // Sends `ms`, each at its event's cursor.  The tasks clients write
        // meanwhile (`wrote`) go before what is left, at the last cursor sent:
        // a resume from there still reads all they went ahead of, and their own
        // events, which send again what those records didn't hold yet.  After as many as went
        // ahead, as many of those left go before it looks again: a client that
        // writes without a pause at most doubles what the rest wait.
        let aheadRead = wrote.count;
        const sending = (ms: ReadonlyArray<{ readonly m: Match; readonly seq: number }>) => {
          const left = new Map(ms.map((x) => [JSON.stringify(x.m.ref), x]));
          let owed = 0;
          const ahead = Effect.gen(function* () {
            const out: Array<unknown> = [];
            if (owed > 0) {
              owed--;
              return out;
            }
            if (aheadRead === wrote.count || of["_tag"] !== "task" || matches === undefined)
              return out;
            const ids = new Set(wrote.last.flatMap((x) => (x.n > aheadRead ? [x.id] : [])));
            aheadRead = wrote.count;
            // The one sent right after this look is the first of them.
            owed = ids.size - 1;
            batchIn = yield* membersOf(ids);
            for (const key of ids) {
              const change = { type: "task", key } as const;
              const m = yield* matches(change, held({ seq: hub.current(), change }));
              for (const x of m === undefined ? [] : "ref" in m ? [m] : m) {
                left.delete(JSON.stringify(x.ref));
                out.push(yield* recordEvent(x.ref, cursorSeq, x.left));
              }
            }
            batchIn = undefined;
            return out;
          });
          return Stream.fromIterable([...left]).pipe(
            Stream.mapEffect(([k, { m, seq }]) =>
              Effect.gen(function* () {
                const out = yield* ahead;
                if (!left.has(k)) return out;
                const e = yield* recordEvent(
                  m.ref,
                  seq,
                  m.left,
                  m.record === undefined ? undefined : { record: m.record, view: m.view! },
                );
                if (!sameQueue(e)) out.push(e);
                return out;
              }).pipe(working),
            ),
            Stream.flattenIterable,
          );
        };
        // Starting over: `reset`, the matching records now, the set's
        // actions and `live`, the client holding only what this sends.
        const startOver = (from: number) => {
          // Before this start over's own cursors move it on.
          endedSince = cursorAt;
          const sendingAll = (xs: Effect.Success<typeof snapshot>) =>
            sending(
              xs.map((x) => ({ m: { ...("ref" in x ? x : { ref: x }), left: false }, seq: from })),
            );
          // The finished part's rows and their actions are of one view, as `naming`'s are, so that
          // thousands are looked through once.
          return Stream.concat(
            Stream.fromEffect(
              Effect.andThen(
                Effect.sync(() => {
                  told.clear();
                  queueSent = undefined;
                  lastCounts = undefined;
                  held = () => false;
                }),
                encode(WatchEvent, { _tag: "reset", cursor: cursor(from) }),
              ),
            ),
            Stream.concat(
              fields?.length === 0 && of["_tag"] === "task"
                ? naming(from)
                : where?.finishedRow === true
                  ? Stream.unwrap(
                      Effect.map(
                        deps.snapshot(Effect.all([snapshot, actionsNow])).pipe(working),
                        ([xs, now]) =>
                          Stream.concat(
                            sendingAll(xs),
                            Stream.fromIterableEffect(tellActions(now, from)),
                          ),
                      ),
                    )
                  : Stream.concat(
                      Stream.unwrap(Effect.map(snapshot, sendingAll)),
                      actionsEvent(from),
                    ),
              Stream.fromEffect(encode(WatchEvent, { _tag: "live", cursor: cursor(from) })),
            ),
          );
        };
        // A batch of the log's events, those already waiting when the
        // watch takes the next: the records they concern, each once at the
        // cursor of its newest event or an earlier one, from which a resume
        // reads it again, then the set's actions, worked out once for the
        // batch, when a count moved.
        const batchOf = (es: ReadonlyArray<Logged>, at: number) =>
          Stream.unwrap(
            Effect.gen(function* () {
              worked = 0;
              seen = pressed.seen;
              const sent = new Map<string, { m: Match; seq: number }>();
              const put = (ms: ReadonlyArray<Match>, seq: number) => {
                for (const m of ms) {
                  const k = JSON.stringify(m.ref);
                  sent.delete(k);
                  sent.set(k, { m, seq });
                }
              };
              // Progress moves no verb's count.  A set whose actions count
              // tasks outside it (`outsideCounts`) checks them on any
              // task's change.
              let moved: number | undefined;
              let inside = false;
              if (of["_tag"] === "task") touched = yield* tasks.touchedBy(es.map((e) => e.change));
              const ids = new Set([
                ...es.flatMap((e) =>
                  e.change.type === "task" && e.change.progress !== true ? [e.change.key] : [],
                ),
                ...[...touched.values()].flatMap((x) => [...x]),
              ]);
              batchIn = es.length < 2 ? undefined : yield* membersOf(ids);
              for (const e of es) {
                const m = matches === undefined ? undefined : yield* matches(e.change, held(e));
                const ms = m === undefined ? [] : "ref" in m ? [m] : m;
                put(ms, e.seq);
                if (e.change.progress === true) continue;
                const recount =
                  ms.length > 0 || (e.change.type === "task" && counted.has(e.change.key));
                if (recount) inside = true;
                if (recount || (outsideOf !== undefined && e.change.type === "task")) moved = e.seq;
              }
              if (readBatch !== undefined) {
                const ms = yield* readBatch(es.map((e) => e.change));
                put(ms, at);
                if (ms.length > 0 && es.some((e) => e.change.progress !== true)) {
                  inside = true;
                  moved = at;
                }
              }
              // What was read of the batch's tasks is told; one ahead of the
              // rest is looked at anew.
              batchIn = undefined;
              const xs = [...sent.values()].filter((x) => !toldAlready(x));
              // Every change from here on is after all it read.
              if (es[0]!.seq > readUpTo) readAt.clear();
              if (moved === undefined || actionsOf === undefined) return sending(xs);
              // Until the actions are sent, no record's cursor is past what moved
              // them: a client cut off before them reads that event again, and
              // hears them.
              const before = moved - 1;
              return Stream.concat(
                sending(xs.map((x) => ({ ...x, seq: Math.min(x.seq, before) }))),
                actionsEvent(Math.max(moved, xs.at(-1)?.seq ?? moved), !inside),
              );
            }).pipe(working),
          );
        // A watch resumes from its cursor, or starts over: with no
        // cursor, one the log can't resume, and once its client read too
        // slowly for the log.  After a start over the client holds only what
        // it was sent.
        const r = yield* hub.resume(
          !fresh && asked !== null && asked[1] === startId ? Number(asked[2]) : undefined,
          members,
        );
        let held = r.held;
        // Once the daemon is stopping, a watch ends at the first change to
        // the queue it reads, sending first, if it watches the queue, its
        // record, which a record read then says is stopping.  One
        // asked for while stopping has nothing more to send.
        if (stopping) return Stream.empty;
        const isQueue = (e: Logged | Behind) => !isBehind(e) && e.change.type === "queue";
        // A batch is never empty (Hub's `resume`).
        return r.events.pipe(
          Stream.map((b) => {
            const end = stopping ? b.findIndex(isQueue) : -1;
            return { b: end < 0 ? b : b.slice(0, end + 1), ends: end >= 0 };
          }),
          Stream.takeUntil((x) => x.ends),
          Stream.flatMap(({ b }) => {
            const behind = b.find(isBehind);
            if (behind !== undefined) return startOver(behind.seq);
            const es = b as ReadonlyArray<Logged>;
            return Stream.concat(
              batchOf(es, es.at(-1)!.seq),
              Stream.fromEffectDrain(restAfterBatch(es)),
            );
          }),
        );
      }),
    ).pipe(
      // A refusal reaches the client as one; anything else is the core's bug.
      Stream.catch((e: unknown) => (isRefusal(e) ? Stream.fail(e) : Stream.die(e))),
    ) as Stream.Stream<unknown, { readonly [k: string]: unknown }>;

  // Each session's turns for a plan that may take long, one at a time and the
  // rest in the order asked: a client that asks for one of thousands of links
  // again and again, with no wait for the answers, once ran the core out of
  // memory.  A light plan, which answers in a fraction of the time, waits only
  // for other light ones, and one of a single link or task for none.  A plan
  // its client cancels gives its turn on at once.
  const longPlans = new WeakMap<
    Session,
    { readonly light: Semaphore.Semaphore; readonly whole: Semaphore.Semaphore }
  >();
  const inTurn = <A, E, R>(p: Obj, session: Session, work: Effect.Effect<A, E, R>) => {
    const of = p["of"] as {
      readonly inputs?: ReadonlyArray<unknown>;
      readonly batch?: ReadonlyArray<{ readonly ref: Obj }>;
    };
    // An edit of an add, or of a set, plans each of its tasks.
    const many =
      (of.inputs ?? of.batch ?? []).length > 1 ||
      of.batch?.some(({ ref }) => ref["_tag"] === "add" || "where" in ref) === true;
    if (!many) return work;
    let turns = longPlans.get(session);
    if (turns === undefined)
      longPlans.set(
        session,
        (turns = { light: Semaphore.makeUnsafe(1), whole: Semaphore.makeUnsafe(1) }),
      );
    return turns[p["light"] === true ? "light" : "whole"].withPermits(1)(work);
  };

  // The longest command worth giving a person, a little under the 8,191
  // characters Command Prompt takes.
  const LONGEST_COMMAND = 8_000;

  // The places in what an edit's Get all that is missing would add again, each
  // with its first add's folders, which the edit itself doesn't name.  An entry
  // whose task is still in Downloads is tried again there, and asks no more
  // than its Retry does.
  const placesOfMissing = (p: Obj) =>
    Effect.gen(function* () {
      const batch = p["batch"] as
        | ReadonlyArray<{ readonly ref: Obj; readonly patch?: Obj }>
        | undefined;
      const places = new Set<string>();
      for (const { ref, patch } of batch ?? []) {
        if (ref["_tag"] !== "item" || patch?.["getMissing"] === undefined) continue;
        const list = { site: String(ref["site"]), id: String(ref["id"]) };
        for (const { _tag: _, ...call } of (yield* tasks.entries.missing(list)).again)
          for (const place of placesIn("add", call)) places.add(place);
      }
      return places;
    });

  // An AI agent's call over MCP that names, by its address, a server the
  // person hasn't used in Arroxy, or whose Get all that is missing goes to one,
  // is refused before anything looks there, but for those `ok` names as
  // allowed by them: a look alone signs this computer in to it
  // (ARCHITECTURE.md, Agents).  A person's other device is not asked.
  const serversAsked = (method: string, p: Obj, session: Session, ok: Servers = []) =>
    Effect.gen(function* () {
      if (deps.serversUsed === undefined || session.client !== "mcp") return undefined;
      const named = serversOf([
        ...placesIn(method as MethodName, p),
        ...(yield* placesOfMissing(p)),
      ]);
      for (const s of ok) named.delete(s);
      if (named.size === 0) return undefined;
      const used = yield* deps.serversUsed;
      const servers = [...named].filter((s) => !used.has(s));
      if (servers.length === 0) return undefined;
      const command = commandLine(["arroxy", "call", method, jsonWord(p)]);
      return {
        _tag: "server_unconfirmed",
        message: refusals.server_unconfirmed.message,
        servers,
        ...(command.length > LONGEST_COMMAND ? {} : { command }),
      } satisfies Refusal;
    });

  // A call's payload, decoded strictly, or why it is refused before anything
  // runs: a wrong shape, or a name of what this core turns off.  One that names
  // what a later release brings is told that whatever its shape is, since the
  // contract this core serves doesn't show the right one.
  const asked = (method: string, json: unknown): Result.Result<Obj, Refusal> => {
    const decoded = Result.map(
      decodeRequest(method, json),
      (payload) => askedOn(payload, offParts) as Obj,
    );
    const off = Result.isSuccess(decoded) ? offIn(decoded.success, offParts) : undefined;
    if (Result.isSuccess(decoded) && off === undefined) return decoded;
    const p = Result.isSuccess(decoded) ? decoded.success : json;
    const later = method in methods ? offIn(p, laterParts) : undefined;
    if (later !== undefined)
      return Result.fail(notBuilt(later, problemCodes.comes_later.message, "comes_later"));
    if (off === undefined)
      // A wrong value's refusal names only what this core has.
      return Result.mapError(decoded, (r) =>
        !("problems" in r)
          ? r
          : {
              ...r,
              problems: r.problems.map((x) =>
                x.allowed === undefined ? x : { ...x, allowed: allowedOn(x.allowed, offParts) },
              ),
            },
      ) as Result.Result<Obj, Refusal>;
    return Result.fail(notBuilt(off, "an area this core turns off"));
  };

  // One contract call, answered in the method's strict encoding, or refused.
  const answer = (method: string, json: unknown, session: Session) =>
    Effect.gen(function* () {
      const read = asked(method, json);
      if (Result.isFailure(read)) return yield* refuse(read.failure);
      const { serverOk, ...p } = read.success;
      const servers = yield* serversAsked(method, p, session, serverOk as Servers);
      if (servers !== undefined) return yield* refuse(servers);
      switch (method) {
        case "plan":
          return yield* inTurn(
            p,
            session,
            Effect.flatMap(plan(p, session), (a) => encode(PlanAnswer, a)),
          );
        case "add":
          return yield* encode(
            AddReport,
            yield* writing(
              Effect.tap(whole(add(p, session)), (r) => wroteTasks(r.tasks.map((t) => t.ref.id))),
            ),
          );
        case "get": {
          const ref = p["ref"] as Obj;
          const fields = p["fields"] as ReadonlyArray<string> | undefined;
          // A command that prints paths asks for these each time it runs, so
          // the answer reads no task.
          if (ref["_tag"] === "queue" && fields?.length === 1 && fields[0] === "picked")
            return yield* encode(GotProjected, {
              _tag: "projected",
              ...projectionOf(
                { _tag: "queue", ref, revision: yield* tasks.queueRevision, ...pickedRows() },
                fields,
              ),
            });
          const record = yield* get(ref, session, fields);
          return fields === undefined || record["_tag"] === "absent"
            ? yield* readAnswer(AnyRecord, record)
            : yield* encode(GotProjected, { _tag: "projected", ...projectionOf(record, fields) });
        }
        case "find":
          return yield* readAnswer(FindPage, yield* find(p, session));
        case "edit":
          return yield* encode(
            WriteReport,
            yield* writing(
              Effect.flatMap(
                deps.fetchTorrent === undefined
                  ? Effect.succeed(p["batch"])
                  : withTorrentFiles(
                      p["batch"] as ReadonlyArray<Obj>,
                      deps.fetchTorrent(session.client),
                    ),
                (batch) => edited({ ...p, batch }, session),
              ),
            ),
          );
        case "remove":
          return yield* encode(
            WriteReport,
            yield* writing(Effect.tap(write(p, session, true), (r) => wroteTasks(reached(r)))),
          );
        case "wait":
          return yield* encode(WaitAnswer, yield* wait(p));
        case "watch":
          return yield* refuse(notBuilt([], "watch is a stream: use the watch rpc"));
        default:
          return yield* refuse(notBuilt([], method));
      }
    }).pipe(Effect.catchDefect((d) => Effect.die(d))) as Effect.Effect<
      unknown,
      { readonly [k: string]: unknown }
    >;

  // What `session` is sent of `v`: all of it on the core's own computer,
  // else without the actions only that computer is offered (`ownComputerOnly`);
  // the device is read only when it matters.
  const toSession = (v: unknown, session: Session) => {
    const elsewhere = withoutActions(v, ownComputerOnly);
    return elsewhere === v
      ? Effect.succeed(v)
      : Effect.map(Effect.orDie(settings.thisDevice), (own) =>
          own === session.device ? v : elsewhere,
        );
  };

  const called = (method: string, payload: unknown, session: Session, answer?: unknown) =>
    deps.called?.({
      method,
      payload,
      client: session.client,
      ...(answer === undefined ? {} : { answer }),
      ...(session.agent === undefined ? {} : { agent: session.agent }),
    }) ?? Effect.void;

  return {
    // One contract call, answered to its session's device (`toSession`).
    call: (method: string, json: unknown, session: Session) =>
      Effect.flatMap(answer(method, json, session), (a) =>
        Effect.andThen(
          called(method, json, session, a),
          toSession(withoutOff(a, offParts), session),
        ),
      ),
    watch: (json: unknown, session: Session) => {
      const read = asked("watch", json);
      if (Result.isFailure(read))
        return Stream.fail(read.failure as unknown as { readonly [k: string]: unknown });
      return Stream.unwrap(
        Effect.as(
          called("watch", json, session),
          Stream.mapEffect(watch(read.success, session), (e) =>
            toSession(withoutOff(e, offParts), session),
          ),
        ),
      );
    },
    // A session opened: its app's OS locale, as the session frame reports
    // it, becomes its device's `locale`; `shown`, as that frame says, is kept
    // for titles.
    // A person's window opening on a device starts its first start, once
    // (the `welcome` notice); the CLI's and an agent's sessions don't.
    // (ARCHITECTURE.md, Daemon, "A session is answered once its opening is
    // written".)
    sessionOpened: (session: Session, locale: string | undefined, shown?: string) =>
      Effect.gen(function* () {
        if (shown !== undefined) settings.appShows(session.device, shown);
        const writes = yield* deps.snapshot(
          settings.openingWrites(
            session.device,
            locale,
            isPersonsClient(session.client),
            yield* now,
          ),
        );
        if (writes !== undefined) yield* writes;
      }).pipe(Effect.orDie),
    // A session is served, so its calls are answered from now on until
    // `sessionClosed`: the app's on the core's own computer can put that
    // computer to sleep.
    sessionServed: (session: Session) =>
      Effect.gen(function* () {
        const { id } = session;
        if (session.client !== "shell" || id === undefined) return;
        if ((yield* settings.thisDevice) === session.device) yield* whenDone.appOpened(id);
      }).pipe(Effect.orDie),
    // A session ended: the watch look-up it played goes with it, and so
    // does what it did for Sleep when done.
    sessionClosed: (session: Session) =>
      Effect.andThen(
        tasks.endWatches(session),
        session.id === undefined
          ? Effect.void
          : Effect.andThen(
              whenDone.sessionClosed(session.id),
              deps.parts?.torrents.sessionClosed?.(session.id) ?? Effect.void,
            ),
      ),
    // The daemon is stopping (ARCHITECTURE.md, Daemon, "Startup state").
    stopping: Effect.suspend(() => {
      stopping = true;
      Deferred.doneUnsafe(stopped, Exit.void);
      return hub.publish({ type: "queue", key: "" });
    }),
    methods: Object.keys(methods),
    // Finishes a Reset Arroxy the last run was stopped in the middle of.
    resumeReset: reset === undefined ? Effect.void : busy(reset.resume),
  };
};
export type Front = ReturnType<typeof makeFront>;
