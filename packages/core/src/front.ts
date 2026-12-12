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

import { deletingParts } from "./deletes.ts";
import { createHash } from "node:crypto";
import { viewOf } from "./db.ts";
import { Effect, Result, Schema, Semaphore, Stream } from "effect";
import {
  AddReport,
  FindPage,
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
  ifStopped,
  ignored,
  notices,
  ownComputerOnly,
  problems as problemCodes,
  refusals,
  skips,
  updateNotDownloaded as updateNotDownloadedWhy,
} from "@arroxy/contract/codes";
import { english, said } from "./english.ts";
import { decodeRequest, decodeStrict } from "@arroxy/contract/decode";
import {
  FEEDBACK_IMAGE_BYTES,
  FEEDBACK_IMAGE_SIDE,
  FEEDBACK_IMAGES_COUNT,
  type Place,
  placeNames,
} from "@arroxy/contract/base";
import { PlanAnswer } from "@arroxy/contract/plan";
import {
  AnyRecord,
  DiagnosticsRecord,
  strayActions,
  withoutActions,
} from "@arroxy/contract/records";
import { enumInfos, served } from "@arroxy/contract/served";
import type { Opened } from "@arroxy/os/opening";
import { choiceMessages, settingFields } from "@arroxy/contract/values";
import type { EntryAt, EntryWhere, ItemWhere, WatchedRef, WatchScope } from "./entries.ts";
import { type Behind, type Change, type Hub, isBehind, type Logged } from "./hub.ts";
import { madeKinds, uses } from "./kindUses.ts";
import type { ItemKey, Library, ResultWhere } from "./library.ts";
import type { EncoderNumbers, EncoderRow } from "./media.ts";
import { isBuilt, libraryTypes } from "./planner.ts";
import {
  type Item as SettingsItem,
  notBuiltSettings,
  resetToolAction,
  type Settings,
  settingKeys,
  usageReportsAction,
} from "./settings.ts";
import { type Homes, shippedFor } from "./shipped.ts";
import type { SignIns } from "./signins.ts";
import type { SiteRules, ThumbnailAnswer } from "./sites.ts";
import {
  type AddPatch,
  type Checked,
  type PreviewOf,
  type AddSet,
  addSetFields,
  type Session,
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
import { type Micros, now, rfc3339 } from "./time.ts";
import { type CrashReport, makeCrashes } from "./crashes.ts";
import { toolWords } from "./tools.ts";
import { ownEngineWords } from "./english.ts";
import type { FoundTool } from "./found-tools.ts";
import type { InstallCommand } from "./install-commands.ts";
import { type Audience, isPersonsClient } from "./asks.ts";
import type { HostNotice, ImportQuestion, SetupLine } from "./host.ts";
import type { GoBackStep } from "./go-back.ts";
import type { ReleaseNotes } from "./release-notes.ts";
import type { Feedback } from "./feedback.ts";
import { randomId } from "./ids.ts";
import type { ToolRow } from "./tools.ts";
import {
  type AppUpdate,
  type InstallStart,
  type NotDownloaded,
  offerOf,
  type UpdateState,
} from "./update.ts";

type Obj = { readonly [k: string]: unknown };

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
const fileNotBuilt = (path: Path) => notBuilt(path, "a file on disk as an input", "file_not_built");

// Whether a failure is one the contract names, which a client reads; any
// other is the core's bug.
export const isRefusal = (e: unknown): e is Refusal =>
  typeof e === "object" &&
  e !== null &&
  ["unsupported", "invalid", "stale", "not_built"].includes(
    (e as { _tag?: unknown })._tag as string,
  );

// What `find`'s `fields` entry names in `rec`: a field, or a part of one by a
// dotted path (`state.question.prompts`), which reaches only into objects.
// None when the record has no such field or part.
const partOf = (rec: Obj, path: string): { readonly value: unknown } | undefined => {
  const [head, ...rest] = path.split(".");
  if (head === undefined || !(head in rec)) return undefined;
  let value: unknown = rec[head];
  for (const key of rest) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    if (!Object.hasOwn(value, key)) return undefined;
    value = (value as Obj)[key];
  }
  return { value };
};

const refuse = (r: Refusal) => Effect.fail(r as unknown as { readonly [k: string]: unknown });

type TaskOrAdd =
  | { readonly _tag: "task"; readonly id: string }
  | { readonly _tag: "add"; readonly key: string };
// What a watch sends records of.
type Watched =
  | TaskOrAdd
  | { readonly _tag: "signin"; readonly site: string }
  | { readonly _tag: "queue" }
  | { readonly _tag: "device"; readonly id: string }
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
  // A skip that reports a reason, such as `ignored_input`, says the
  // reason's message.
  message = english(skips[code].message, params),
) => ({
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
});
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
    const key = JSON.stringify([s.code, "params" in s ? s.params : null, s.message, s.count, s.of]);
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

// A row's place in a set `find` pages, compared item by item; every row of
// one set has the same shape.
type RowPlace = ReadonlyArray<number | string>;
const comparePlaces = (p: RowPlace, q: RowPlace) => {
  for (let i = 0; i < Math.min(p.length, q.length); i++)
    if (p[i] !== q[i]) return p[i]! < q[i]! ? -1 : 1;
  return p.length - q.length;
};
// The place a page token names, null for a token no page gave out.
const placeOfToken = (token: string): RowPlace | null => {
  try {
    const at: unknown = JSON.parse(token);
    return Array.isArray(at) &&
      at.length > 0 &&
      at.every((x) => typeof x === "string" || (typeof x === "number" && Number.isFinite(x)))
      ? at
      : null;
  } catch {
    return null;
  }
};
// How often a watch of the queue sends a change that only moved progress.
const QUEUE_PROGRESS_EVERY = 1_000_000;
const noReach = {
  tasks: { count: 0, of: ids([]) },
  adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
};

export const makeFront = (deps: {
  readonly tasks: Tasks;
  readonly settings: Settings;
  readonly signIns: SignIns;
  readonly hub: Hub;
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
  // Host's tools, as the queue's record lists them, and the way past one
  // that keeps failing.
  readonly tools: () => ReadonlyArray<ToolRow>;
  readonly retryTool: (tool: string) => Effect.Effect<void>;
  // Host's `open`: a file in its app, or revealed in its folder; a dry run
  // asks the same policy and starts nothing.  Without it no file opens, as
  // `failed`.
  readonly open?: (file: string, dryRun: boolean) => Effect.Effect<Opened>;
  // Media's encoders on this computer, as the queue's record lists them;
  // Test again of one; and the user's numbers, whose rows Restore drops.
  readonly encoders?: () => ReadonlyArray<EncoderRow>;
  readonly testEncoder?: (encoder: string) => Effect.Effect<unknown>;
  readonly encoderNumbers?: Effect.Effect<EncoderNumbers>;
  // The tools Host found on the core's computer, and the command that
  // installs each tool Arroxy can't set up.
  readonly found: () => ReadonlyArray<FoundTool>;
  readonly installs: () => ReadonlyArray<InstallCommand>;
  // Host's notices on the core's record: the tools list refused or stale,
  // each tool only a person can get past, and What's new;
  // and a client's Dismiss of them, which answers whether one went.
  // `audience`: who reads them, which decides the asks only a person's
  // client is shown.
  readonly notices: (audience: Audience) => Effect.Effect<ReadonlyArray<HostNotice>>;
  // The running version's release notes, the way back to What's new.
  readonly releaseNotes: { readonly version: string; readonly page: string };
  // The notes a person has not been told, newest first (release-notes.ts),
  // worded in the language whose catalog fits the one asked, which the
  // `notes` record carries with the name of that language.
  readonly notes: (language?: string) => Effect.Effect<{
    readonly language: string;
    readonly releases: ReadonlyArray<ReleaseNotes>;
  }>;
  readonly dismiss: (ids: ReadonlyArray<string>, dryRun: boolean) => Effect.Effect<boolean>;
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
  // for it, which makes the `feedback` ref absent.
  readonly feedback?: Feedback;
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
    readonly answer: (ticked: {
      readonly groups: ReadonlyArray<string>;
      readonly profiles: ReadonlyArray<string>;
    }) => Effect.Effect<"not_asked" | "answered" | "done">;
  };
  // The newer Arroxy Host's update check found, and how this install takes it.
  readonly update: () => AppUpdate | undefined;
  // Its download (see docs/adr/0011-every-request-on-the-users-route.md): where it stands, Install of a version, and its stop.
  readonly updateState?: () => UpdateState;
  readonly installUpdate?: (version: string, dryRun: boolean) => Effect.Effect<InstallStart>;
  readonly cancelUpdate?: Effect.Effect<void>;
  // Host's own downloads move to the new route, as running steps do.
  readonly routeChanged: Effect.Effect<void>;
  // Any setting changed: the modules that read settings take them again.
  readonly settingsChanged: Effect.Effect<void>;
  // The `browser` or `cookies_file` setting moved where a sign-in comes from.
  readonly signInSourceChanged: Effect.Effect<void>;
  // An item's thumbnail, from Sites' cache or fetched on the route (see docs/adr/0011-every-request-on-the-users-route.md).
  readonly thumbnail: (item: ItemKey) => Effect.Effect<ThumbnailAnswer>;
  // Library's results: each one's record, the ones a `where` names or a
  // change touches, the drive changes after which their files may read
  // otherwise, and removing one.
  readonly results: Pick<
    Library,
    | "resultRecord"
    | "selectResults"
    | "selectResultsPlaced"
    | "resultsTouchedBy"
    | "volumesSeen"
    | "untilVolumesChange"
    | "removeResult"
  >;
  // Reads a record as one view of the database (db.ts, `snapshot`).
  readonly snapshot: <A, E, R>(read: Effect.Effect<A, E, R>) => Effect.Effect<A, unknown, R>;
}) => {
  const { tasks, settings, hub, startId } = deps;
  // Whether the daemon is stopping (`stopping` below), which the queue's
  // record says and which ends every watch.
  let stopping = false;

  const absent = (ref: Obj, what: string) => ({
    _tag: "absent",
    ref,
    message: `No such ${what}`,
    nearest: [],
  });

  // Every record is read in one snapshot: built from many queries, one read
  // across a write would mix the two, as a list's question whose row
  // predates a List more while its rows follow it reads as pending.
  const recordOf = (ref: Watched, withOffer: boolean, session: Session) =>
    deps.snapshot(readRecord(ref, withOffer, session));
  // The view a snapshot's read runs at, which a record of a watch says it was read at.
  const viewNow = Effect.flatMap(viewOf, (v) =>
    v === undefined
      ? Effect.die(new Error("a record was read outside a snapshot"))
      : Effect.succeed(v),
  );
  // A record with the view it was read at, as a watch sends it.
  const recordViewed = (ref: Watched, session: Session) =>
    deps.snapshot(
      Effect.gen(function* () {
        const view = yield* viewNow;
        const record = yield* readRecord(ref, false, session);
        return record === undefined ? undefined : { record, view };
      }),
    );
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
      case "device":
        return settings.deviceRecord(ref.id, session.device);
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
        return deps.results.resultRecord(ref.id);
      case "entry":
        return tasks.entries.entryRecord(ref.at.id, ref.add === undefined ? undefined : [ref.add]);
      case "item":
        return tasks.entries.itemRecord({ site: ref.site, id: ref.id });
    }
  };
  // A tool's Set up again, on its notice: forgets its failures and sets it
  // up again, which releases every step waiting on it.
  const retryToolAction = (tool: string, revision: string) => ({
    code: "retry_tool",
    params: { tool },
    message: english(actions.retry_tool.message, { tool }),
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
    if (u.how.code !== "from_app") return [];
    const edit = (update: string | null) => ({
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch: { update }, revision }],
    });
    const install = {
      code: "update",
      params: { version: u.version },
      message: actions.update.message,
      call: edit(u.version),
    };
    if (st.phase === "downloading")
      return [{ code: "cancel_update", message: actions.cancel_update.message, call: edit(null) }];
    if (st.phase === "offered") return [install];
    // Downloaded: Install has nothing left to do.
    const params = { version: u.version, file: st.file, size: st.size, sha512: st.sha512 };
    return [{ code: "restart_to_update", params, message: actions.restart_to_update.message }];
  };
  // The update's view on the queue's record.
  const updateView = (u: AppUpdate, st: UpdateState) => ({
    ...offerOf(u),
    state: st.phase,
    ...(st.phase === "downloading"
      ? { progress: { done: st.done, total: st.total, unit: "bytes" } }
      : {}),
    ...(st.phase === "downloading" && st.hold !== undefined ? { hold: holdView(st.hold) } : {}),
  });
  const offeredState: UpdateState = { phase: "offered" };
  // The last Install's download ended without a checked copy: every client
  // says so, until the next Install; the queue's `update` tries again.
  const updateNotDownloaded = (
    version: string,
    failed: { readonly why: NotDownloaded; readonly at: number },
    retry: ReadonlyArray<unknown>,
  ) => {
    const params = { version, why: failed.why };
    return {
      id: `update_not_downloaded:${version}`,
      code: "update_not_downloaded",
      params,
      message: english(notices.update_not_downloaded.message, {
        version,
        why: updateNotDownloadedWhy[failed.why],
      }),
      cause: notices.update_not_downloaded.cause,
      at: rfc3339(failed.at),
      actions: retry,
    };
  };
  // A folder only the person's own computer can show, so it has no call.
  // A setting a person may need to change, which the app opens in
  // Settings and other clients name, so it has no call.
  const showSettingAction = (setting: string) => ({
    code: "show_setting",
    params: { setting },
    message: english(actions.show_setting.message, { setting }),
  });
  const showFolderAction = (folder: string) => ({
    code: "show_folder",
    params: { path: folder },
    message: english(actions.show_folder.message, { path: folder }),
  });
  // A version's release notes, which only a client shows, so it has no call.
  const releaseNotesAction = (params: { readonly version: string; readonly page: string }) => ({
    code: "release_notes",
    params,
    message: english(actions.release_notes.message, params),
  });
  // The import's question: its Preview, which only a client opens, and
  // Start fresh, which answers it with nothing ticked.
  const previewImportAction = () => ({
    code: "preview_import",
    message: actions.preview_import.message,
  });
  const startFreshAction = () => ({
    code: "start_fresh",
    message: actions.start_fresh.message,
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "import" }, patch: { groups: [], profiles: [] } }],
    },
  });
  // Choose sites: a browser whose sign-ins came over and no site
  // reads yet; only a client can open its Sign-ins, so it has no call.
  const chooseSitesAction = (params: { readonly browser: string }) => ({
    code: "choose_sites",
    params,
    message: english(actions.choose_sites.message, params),
  });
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
  // Star on GitHub: the client opens `page` and sends the call, which ends
  // the ask for good.
  const starAction = (page: string, starred: string) => ({
    code: "star_on_github",
    params: { page },
    message: english(actions.star_on_github.message, { page }),
    call: dismissCall(starred),
  });
  // Host's notices as the core's record carries them.
  const noticeView = (n: HostNotice, revision: string) => ({
    id: n.id,
    code: n.code,
    ...(Object.keys(n.params).length === 0 ? {} : { params: n.params }),
    message: english(notices[n.code].message, n.params),
    cause: notices[n.code].cause,
    at: rfc3339(n.at),
    ...(n.needsPerson === true ? { needsPerson: true } : {}),
    ...(n.tool === undefined ? {} : { tool: n.tool }),
    ...(n.noInstall === undefined ? {} : { noInstall: n.noInstall }),
    actions: [
      ...(n.fix === undefined ? [] : [retryToolAction(n.fix.retryTool, revision)]),
      ...(n.show === undefined ? [] : [showFolderAction(n.show)]),
      ...(n.showSetting === undefined ? [] : [showSettingAction(n.showSetting)]),
      ...(n.reset === undefined ? [] : [resetToolAction(n.reset)]),
      ...(n.releaseNotes === true ? [releaseNotesAction(deps.releaseNotes)] : []),
      ...(n.offersUpdate === true
        ? ((u) =>
            u === undefined
              ? []
              : updateActions(u, deps.updateState?.() ?? offeredState, revision))(deps.update())
        : []),
      ...(n.importAsk === true ? [previewImportAction(), startFreshAction()] : []),
      ...(n.chooseSites === undefined ? [] : [chooseSitesAction(n.chooseSites)]),
      ...(n.usageReports === "ask"
        ? [usageReportsAction("allow_usage_reports"), usageReportsAction("decline_usage_reports")]
        : n.usageReports === "notice"
          ? [usageReportsAction("keep_usage_reports"), usageReportsAction("turn_off_usage_reports")]
          : []),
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
  const queueRecord = (session: Session) =>
    Effect.map(
      Effect.all([
        tasks.queueView,
        deps.notices(audienceOf(session)),
        Effect.succeed(settings.ownToolActions(deps.found(), deps.installs())),
        deps.encoderNumbers ?? Effect.succeed([] as EncoderNumbers),
      ]),
      ([q, told, found, numbers]) => {
        const enc = deps.encoders === undefined ? undefined : encoderView(numbers, q.revision);
        const need = needsYou(q, told);
        return {
          _tag: "queue",
          ref: { _tag: "queue" },
          revision: q.revision,
          message: `${q.want === "paused" ? "Downloads paused" : "Downloading"}${
            need === 0 ? "" : `; ${need} need${need === 1 ? "s" : ""} you`
          }`,
          // A tool that can't be set up also offers, on the core's own
          // computer, the command that installs the user's own, on the
          // notice about it.
          notices: [
            ...told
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
                const v = noticeView(n, q.revision);
                const install = found.filter(
                  (a) => a.code === "install_tool" && a.params.tool === n.tool,
                );
                return install.length === 0 ? v : { ...v, actions: [...v.actions, ...install] };
              }),
            ...((u, st) =>
              u !== undefined && st?.phase === "offered" && st.failed !== undefined
                ? [updateNotDownloaded(u.version, st.failed, updateActions(u, st, q.revision))]
                : [])(deps.update(), deps.updateState?.()),
          ],
          // The queue's own actions, the running version's What's new, the
          // tools the core found and the app's update; a tool's fixes are on
          // its notice.
          actions: [
            ...q.actions,
            ...(enc?.actions ?? []),
            releaseNotesAction(deps.releaseNotes),
            ...found.filter((a) => a.code !== "install_tool"),
            ...((u) =>
              u === undefined
                ? []
                : updateActions(u, deps.updateState?.() ?? offeredState, q.revision))(
              deps.update(),
            ),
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
          troubles: q.troubles,
          tools: deps.tools(),
          ...(enc === undefined ? {} : { encoders: enc.rows }),
          ...((u) =>
            u === undefined ? {} : { update: updateView(u, deps.updateState?.() ?? offeredState) })(
            deps.update(),
          ),
          ifStopped:
            q.running.length === 0
              ? []
              : [
                  {
                    code: "running",
                    params: { count: q.running.length, of: ids(q.running) },
                    message: english(ifStopped.running.message, { count: q.running.length }),
                    onUpdate: ifStopped.running.fixed?.["onUpdate"] === true,
                  },
                ],
        };
      },
    );

  // ---- Settings' records.

  const profileRecord = (key: string) =>
    Effect.flatMap(tasks.addsOf(key), (adds) => settings.profileRecord(key, adds));
  const isSettingKey = (k: unknown): k is (typeof settingKeys)[number] =>
    typeof k === "string" && (settingKeys as ReadonlyArray<string>).includes(k);

  // The same for the core's whole life, so built once, when first read.
  let schema: Obj | undefined;
  const schemaRecord = () =>
    (schema ??= {
      _tag: "schema",
      ref: { _tag: "schema" },
      revision: `${deps.app}/${deps.contract}`,
      message: "The served contract",
      notices: [],
      actions: [],
      ...served(),
      shipped: libraryTypes.map((t) => ({ libraryType: t, choices: shippedFor(t) })),
      uses: madeKinds.map((kind) => ({ kind, choices: uses(kind, Object.keys(choiceMessages)) })),
      notBuilt: {
        choices: Object.keys(choiceMessages).filter((k) => !isBuilt(k)),
        settings: [...notBuiltSettings],
      },
      sites: deps.sites,
      popular: deps.popular,
      tools: Object.entries(toolWords).map(([tool, w]) => ({ tool, ...w })),
      engines: Object.entries(ownEngineWords).map(([engine, name]) => ({ engine, name })),
      places: (deps.places ?? placeNames).map((place) => ({ place, path: deps.homes[place] })),
      home: deps.home,
      enums: enumInfos(),
    });

  // Clients' recent crashes, which the diagnostics carry (crashes.ts).
  const crashes = makeCrashes();
  // What a person sends to get help, redacted whole.  Its revision
  // is its content's hash, so two answers with one revision say the same.
  const diagnosticsBody = Effect.map(
    Effect.all([deps.notices("none"), deps.diagnostics]),
    ([told, host]) => ({
      host,
      body: deps.redact({
        app: deps.app,
        contract: deps.contract,
        platform: host.platform,
        tools: deps.tools(),
        told: told.map((n) => ({
          code: n.code,
          message: english(notices[n.code].message, n.params),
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
      }),
    }),
  );
  const diagnosticsRecord = Effect.map(diagnosticsBody, ({ host, body }) => ({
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
  // as text, less each tool's download progress, which moves every second
  // while a tool sets up and would change the revision under a person who
  // is writing.  Absent where the core has no address for feedback.
  const feedbackRecord = (session: Session) =>
    Effect.gen(function* () {
      if (deps.feedback === undefined) return undefined;
      const { host, body } = yield* diagnosticsBody;
      const language =
        (yield* settings.languageOf(session.device)) ??
        Intl.DateTimeFormat().resolvedOptions().locale;
      const shown = {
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
      return {
        _tag: "feedback",
        ref: { _tag: "feedback" },
        revision: createHash("sha256").update(JSON.stringify(shown)).digest("hex").slice(0, 16),
        lineRevision: createHash("sha256")
          .update(JSON.stringify([shown.app, shown.platform, shown.language]))
          .digest("hex")
          .slice(0, 16),
        message: `Feedback from Arroxy ${deps.app} on ${host.platform.os}-${host.platform.arch}`,
        notices: [],
        actions: [],
        ...shown,
        ...(contact === undefined ? {} : { contact }),
        images,
      };
    });

  // An item's thumbnail, its bytes base64.  None known, or none Sites can
  // fetch now, a hold or a failure, reads as absent with its reason, since
  // a picture is never a step a person waits on.
  const thumbnailRecord = (ref: Obj) =>
    Effect.map(deps.thumbnail(ref["item"] as ItemKey), (t) =>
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
              ? { message: `No thumbnail now: ${t.hold.code}` }
              : t._tag === "failed"
                ? { message: `No thumbnail: ${t.failure.code}` }
                : {}),
          },
    );

  // The import's question while it is open: what old Arroxy's file brings
  // now, read on each `get`, and Start fresh; absent otherwise.  Its
  // revision is its content's hash, though an answer carries none: it is
  // read against the file as it is when it comes.
  const importRecord = Effect.gen(function* () {
    const q = yield* deps.upgradeImport?.question ?? Effect.succeed(undefined);
    if (q === undefined) return absent({ _tag: "import" }, "import");
    return {
      _tag: "import",
      ref: { _tag: "import" },
      revision: createHash("sha256").update(JSON.stringify(q)).digest("hex").slice(0, 16),
      message: actions.preview_import.message,
      notices: [],
      actions: [startFreshAction()],
      ...q,
    };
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
      message: english(goBackTable[st.code as keyof typeof goBackTable].message, st.params ?? {}),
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
  // the build has them in it.
  const notesRecord = (ref: Obj) =>
    Effect.gen(function* () {
      const language = typeof ref["language"] === "string" ? ref["language"] : undefined;
      const { language: answered, releases } = yield* deps.notes(language);
      return {
        _tag: "notes",
        ref: { _tag: "notes", ...(language === undefined ? {} : { language }) },
        revision: createHash("sha256")
          .update(JSON.stringify([answered, releases]))
          .digest("hex")
          .slice(0, 16),
        message: "What's new",
        notices: [],
        actions: [],
        version: deps.releaseNotes.version,
        language: answered,
        page: deps.releaseNotes.page,
        releases,
      };
    });

  // A thumbnail, the diagnostics and the schema hold no rows; every other
  // record is read in one snapshot, as `recordOf` reads it.
  const get = (ref: Obj, session: Session) => {
    const tag = ref["_tag"];
    if (tag === "thumbnail") return thumbnailRecord(ref);
    if (tag === "diagnostics") return diagnosticsRecord;
    if (tag === "feedback")
      return Effect.map(feedbackRecord(session), (r) => r ?? absent(ref, "feedback"));
    if (tag === "import") return importRecord;
    if (tag === "rollback") return goBackRecord;
    if (tag === "notes") return notesRecord(ref);
    if (tag === "schema") return Effect.sync(schemaRecord);
    return deps.snapshot(readGot(ref, session));
  };
  const readGot = (ref: Obj, session: Session) =>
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
          (yield* tasks.entries.itemRecord({ site: String(ref["site"]), id: String(ref["id"]) })) ??
          absent(ref, "item")
        );
      if (tag === "listed")
        return (
          (yield* tasks.listed.records(ref["walk"] as WalkRef, [String(ref["entry"])]))[0] ??
          absent(ref, "listed entry")
        );
      if (tag === "result")
        return (yield* deps.results.resultRecord(String(ref["id"]))) ?? absent(ref, "result");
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

  // An add set's `where`, the same way.
  const addSetOf = (where: Obj) =>
    Effect.gen(function* () {
      const bad = Object.keys(where).find((k) => !addSetFields.has(k));
      if (bad !== undefined)
        return yield* refuse(notBuilt(["of", "where", bad], `the ${bad} filter`));
      return where as AddSet;
    });

  const add = (p: Obj, session: Session) =>
    Effect.gen(function* () {
      if ((p["schedule"] as Obj | undefined)?.["_tag"] === "repeat")
        return yield* refuse(notBuilt(["schedule"], "subscriptions"));
      if (p["start"] !== undefined) return yield* refuse(notBuilt(["start"], "subscriptions"));
      if (p["revision"] !== undefined)
        return yield* refuse(notBuilt(["revision"], "an action's add"));
      // A choice this core doesn't act on yet is refused, never dropped
      // without a word (ARCHITECTURE.md, Contract and handshake, "One
      // integer contract version"); `ask`, `accepted` and `"*"` are values
      // like any other of a choice it acts on.
      const choices = (p["choices"] as Obj | undefined) ?? {};
      for (const [k, v] of Object.entries(choices))
        if (k !== "*" && !isBuilt(k, v))
          return yield* refuse(notBuilt(["choices", k], `the ${k} choice`));
      const inputs = p["inputs"] as ReadonlyArray<{ _tag: string; url?: string }>;
      const file = inputs.findIndex((i) => i._tag !== "link");
      if (file >= 0) return yield* refuse(fileNotBuilt(["inputs", file]));
      const { page, ...payload } = p;
      const r = yield* tasks.add(payload as never, session);
      if (r._tag === "key_taken")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            skipEntry("key_taken", { key: r.key }, ["key"], 1, { _tag: "add", key: r.key }),
          ],
          notices: [],
        };
      if (r._tag === "no_profile")
        return {
          outcome: "refused",
          tasks: [],
          skipped: [
            skipEntry("not_found", {}, ["profile"], 1, { _tag: "profile", key: r.profile }),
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
            skipEntry("profile_removed", { key: r.profile }, ["remember"], 1, {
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
      // each repeat, naming the task that makes its download.
      const skipped = r.skipped.map((s) =>
        s.code === "repeat"
          ? skipEntry("repeat", s.params, ["inputs", s.i], 1, { _tag: "task", id: s.task })
          : skipEntry(
              "ignored_input",
              { reason: { code: s.code, ...(s.params === undefined ? {} : { params: s.params }) } },
              ["inputs", s.i],
              1,
              ids([]),
              english(ignored[s.code].message, s.params ?? {}),
            ),
      );
      const limit = (page as { readonly limit: number } | undefined)?.limit;
      if (r._tag === "refused")
        return {
          outcome: "refused",
          tasks: [],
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
      return {
        outcome: skipped.length > 0 ? "partial" : "created",
        add: { _tag: "add", key: r.key },
        revision: r.revision,
        ...(used === undefined ? {} : { profile: used }),
        tasks: added,
        ...(shown.length < r.tasks.length
          ? {
              made: {
                count: r.tasks.length,
                of: { _tag: "task", where: { add: [r.key] } },
              },
            }
          : {}),
        skipped: limit === undefined ? skipped : groupSkips(skipped),
        notices: [],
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
      let req: PreviewOf;
      if (of["_tag"] === "links")
        req = { _tag: "links", inputs: of["inputs"] as Array<Obj>, ...light };
      else if (of["_tag"] === "add") {
        // As `add` refuses it: the plan of an add that would be refused is no plan.
        const file = (
          (of["inputs"] as ReadonlyArray<{ _tag: string }> | undefined) ?? []
        ).findIndex((i) => i._tag !== "link");
        if (file >= 0) return yield* refuse(fileNotBuilt(["of", "inputs", file]));
        const { _tag, ...draft } = of;
        const c = yield* checkChoices(draft["choices"] as Obj | undefined, Layer, [
          "of",
          "choices",
        ]);
        req = {
          _tag: "add",
          draft: { ...draft, ...(c.choices === undefined ? {} : { choices: c.choices }) },
          checked: c.checked,
          ...light,
        };
      } else {
        const items: Array<{ ref: Obj; patch: Obj; checked: Checked }> = [];
        for (const [n, item] of (of["batch"] as ReadonlyArray<Obj>).entries()) {
          const ref = item["ref"] as Obj;
          const patch = (item["patch"] as Obj | undefined) ?? {};
          const def =
            ref["_tag"] === "profile"
              ? ProfileLayerPatch
              : ref["_tag"] === "defaults"
                ? ref["libraryType"] === undefined
                  ? DefaultsLayerPatch
                  : TypeLayerPatch
                : LayerPatch;
          const c = yield* checkChoices(patch["choices"] as Obj | null | undefined, def, [
            "of",
            "batch",
            n,
            "patch",
            "choices",
          ]);
          items.push({
            ref,
            patch: { ...patch, ...(c.choices === undefined ? {} : { choices: c.choices }) },
            checked: c.checked,
          });
        }
        req = { _tag: "edit", items };
      }
      return yield* tasks.preview(req, session, sample);
    });

  // ---- Writes.

  interface Item {
    readonly ref: Obj;
    readonly patch?: Obj;
    readonly revision?: string;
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
    | { readonly _tag: "settings"; readonly item: Item; readonly n: number }
    | { readonly _tag: "tool"; readonly tool: string; readonly item: Item }
    | { readonly _tag: "encoder"; readonly encoder: string; readonly item: Item }
    | { readonly _tag: "restore_encoder"; readonly encoder: string; readonly item: Item }
    | { readonly _tag: "update"; readonly version: string | null; readonly item: Item }
    | { readonly _tag: "dismiss"; readonly ids: ReadonlyArray<string>; readonly item: Item }
    | {
        readonly _tag: "task";
        readonly ref: TaskRef;
        readonly patch: TaskPatch;
        readonly item: Item;
      }
    | { readonly _tag: "add"; readonly key: string; readonly patch: AddPatch; readonly item: Item }
    // A done task's main file opened in its app (`open`).
    | { readonly _tag: "open"; readonly ref: TaskRef; readonly item: Item }
    | { readonly _tag: "removeAdd"; readonly key: string; readonly item: Item }
    | { readonly _tag: "queue"; readonly want: "go" | "paused"; readonly item: Item }
    // A feedback send: its patch is the send itself.
    | {
        readonly _tag: "feedback";
        readonly item: Item;
        // The screenshots, checked and stripped of metadata.
        readonly images: ReadonlyArray<Uint8Array>;
      }
    // A client's crash, kept among the diagnostics' (crashes.ts).
    | { readonly _tag: "crash"; readonly item: Item }
    // The import's answer: its patch is what it ticks.
    | { readonly _tag: "import"; readonly item: Item }
    | { readonly _tag: "signin"; readonly site: string; readonly item: Item }
    // A push to a set of sign-ins, or a sign-in's removal.
    | { readonly _tag: "signinPush"; readonly where: Obj; readonly item: Item }
    | { readonly _tag: "signinRemove"; readonly target: string | Obj; readonly item: Item }
    // A result's removal, by its id or the `where` that names results.
    | { readonly _tag: "resultRemove"; readonly target: string | Obj; readonly item: Item }
  );

  // `open`: a done task's main file, the first file of its record's media
  // output, in its app, on the core's own computer alone.  Opened is a change;
  // the file revealed instead is unchanged, and any other answer refused, each
  // with its reason (`not_opened`).
  const openItem = (
    x: { readonly ref: TaskRef; readonly item: Item },
    dryRun: boolean,
    own: boolean,
  ) =>
    Effect.gen(function* () {
      const report = (outcome: string, skipped: ReadonlyArray<Obj>) => ({
        ref: x.item.ref,
        outcome,
        changed: outcome === "changed" ? [["open"]] : [],
        skipped,
        reach: noReach,
        notices: [],
      });
      const not = (why: string, outcome = "refused") =>
        report(outcome, [skipEntry("not_opened", { why }, ["patch", "open"], 1, x.item.ref)]);
      if (!own) return not("not_here");
      if (!("id" in x.ref))
        return report("refused", [skipEntry("not_settable", {}, ["ref"], 1, x.item.ref)]);
      const rec = yield* tasks.taskRecord(x.ref.id, false);
      if (rec === undefined)
        return report("refused", [skipEntry("not_found", {}, undefined, 1, x.item.ref)]);
      if ((rec["state"] as Obj | undefined)?.["_tag"] !== "done") return not("not_done");
      const media = (rec["outputs"] as ReadonlyArray<Obj>).find((o) => o["output"] === "media");
      const file = (media?.["files"] as ReadonlyArray<unknown> | undefined)?.[0];
      if (typeof file !== "string") return not("no_file");
      const opened = yield* deps.open?.(file, dryRun) ?? Effect.succeed("failed" as const);
      return opened === "opened"
        ? report("changed", [])
        : opened === "shown"
          ? not("shown", "unchanged")
          : not(opened === "missing" ? "no_file" : opened);
    });

  // The import's answer: its check, which `edit` runs under its lock, and
  // the answer, which reads old Arroxy's file before it writes, once the
  // lock is released, as a feedback send runs.  The report is the check's
  // until the answer's takes its place.  No question open refuses it as
  // `not_found`, one answered first as `import_answered`; it carries no
  // revision, since it is read against the file as it is when it comes.
  // What it wrote reaches the modules that read settings as a settings
  // write's does, since it may write any of them.
  const importItem = (item: Item, dryRun: boolean) =>
    Effect.gen(function* () {
      const ref = item.ref;
      const outcome = (o: "not_asked" | "answered" | "done" | "asking") =>
        o === "done" || o === "asking"
          ? {
              ref,
              outcome: "changed",
              changed: [["groups"], ["profiles"]],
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
      const state = answering === undefined ? "not_asked" : yield* answering.state;
      if (answering === undefined || state !== "asking" || dryRun)
        return { report: outcome(state) };
      const ticked = item.patch as {
        readonly groups: ReadonlyArray<string>;
        readonly profiles: ReadonlyArray<string>;
      };
      // Every task and sign-in is changing from before the answer commits
      // until the modules have taken what it wrote, as a settings write's;
      // the route and the sign-in source move only with their groups.
      const ticks = (g: string) => ticked.groups.includes(g);
      // Settings announces each write as its own savepoint ends, which here
      // is inside Host's transaction, before the answer commits: a watcher
      // reading on its own snapshot then still sees the values before, and
      // hears nothing more.  So each record the import may write is
      // announced again once the answer has landed.
      const announced = Effect.gen(function* () {
        const changes: ReadonlyArray<Change> = [
          { type: "defaults", key: "" },
          { type: "defaults", key: "general" },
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
            Effect.flatMap(answering.answer(ticked), (o) =>
              Effect.as(o === "done" ? took : Effect.void, outcome(o)),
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
  // `diagnostics`, goes only while it is current, so it never sends text
  // they didn't see.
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
      const shown = yield* feedbackRecord(session);
      const feedback = deps.feedback;
      if (shown === undefined || feedback === undefined)
        return { report: refused(skipEntry("not_found", {}, undefined, 1, ref)) };
      const wrote = item.patch as {
        readonly message: string;
        readonly contact?: string;
        readonly keepContact?: boolean;
        readonly diagnostics?: string | boolean;
      };
      // The record a person was shown is named by the item's revision or, with
      // the diagnostics, by `diagnostics`; either not current skips the send.
      // A send without the diagnostics needs only the line that leaves with
      // every report, so the diagnostics moving doesn't refuse it.
      const current =
        wrote.diagnostics === false ? [shown.lineRevision, shown.revision] : [shown.revision];
      const stale =
        item.revision !== undefined && !current.includes(item.revision)
          ? ["revision"]
          : typeof wrote.diagnostics === "string" && wrote.diagnostics !== shown.revision
            ? ["patch", "diagnostics"]
            : undefined;
      // The revision a client sends next, which a dry run and a refusal give.
      const next = wrote.diagnostics === false ? shown.lineRevision : shown.revision;
      if (stale !== undefined)
        return {
          report: refused(skipEntry("changed_since", {}, stale, 1, ref), next),
        };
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
          },
          images,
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
          message: english(notices[code].message, params),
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

  const planItem = (
    item: Item,
    n: number,
    removing: boolean,
  ): Effect.Effect<Planned, { readonly [k: string]: unknown }> =>
    Effect.gen(function* () {
      const at: Path = ["batch", n];
      const tag = item.ref["_tag"];
      const skip = (path: Path) => skipEntry("not_built", {}, path, 1, item.ref);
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
      if (tag === "import") return { _tag: "import", item, skips: [] } as Planned;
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
      if (tag === "task") {
        const ref = yield* taskRef(item.ref, [...at, "ref"]);
        // Open is a write of its own: beside another intent, none is done.
        if (patch["open"] === true) {
          const others = Object.keys(patch).filter((k) => k !== "open");
          return (
            others.length === 0
              ? { _tag: "open", ref, item, skips: [] }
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
          "signedIn",
          "rework",
          "want",
          "tryAt",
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
        ]);
        const p: TaskPatch = {
          ...(patch["choices"] === undefined ? {} : { choices: patch["choices"] as Obj | null }),
          ...(patch["versions"] === undefined
            ? {}
            : { versions: patch["versions"] as { to: number } }),
          ...(patch["retry"] === true ? { retry: true } : {}),
          ...(patch["startOver"] === true ? { startOver: true } : {}),
          ...(patch["signedIn"] === true ? { signedIn: true } : {}),
          ...(Array.isArray(patch["rework"])
            ? { rework: patch["rework"] as ReadonlyArray<string> }
            : {}),
          ...(patch["want"] === undefined ? {} : { want: patch["want"] as never }),
          ...(patch["tryAt"] === undefined ? {} : { tryAt: true }),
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
          ...reviewOf(patch, item),
        };
        return (
          Object.keys(p).length === 0
            ? { _tag: "skip", item, skips }
            : { _tag: "task", ref, patch: p, item, skips }
        ) as Planned;
      }
      if (tag === "queue" && "update" in patch)
        return {
          _tag: "update",
          version: patch["update"] as string | null,
          item,
          skips: beside(["update"]),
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
      return { _tag: "task", where: yield* taskWhere(ref["where"] as Obj, at) } as TaskRef;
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

  // Tasks' write, as the contract's report for one item.
  const reportOf = (item: Item, r: WriteResult, outcome?: string) => ({
    ref: item.ref,
    ...(r.revision === undefined ? {} : { revision: r.revision }),
    // A set that matched nothing is unchanged; refused when all it reached
    // was skipped, or when it changed nothing and asked for a choice this
    // core doesn't build (ARCHITECTURE.md, Contract and handshake, "`edit`
    // takes a batch").
    outcome:
      outcome ??
      (r.changed.length > 0
        ? "changed"
        : r.skipped.some((s) => s.code === "not_built")
          ? "refused"
          : r.unchanged.length > 0 || r.skipped.length === 0
            ? "unchanged"
            : "refused"),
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
          s.of ?? (s.ids.length === 0 ? item.ref : ids(s.ids)),
        ),
      ),
    reach: { ...noReach, tasks: { count: r.changed.length, of: ids(r.changed) } },
    notices: r.notices ?? [],
    ...((r.actions ?? []).length === 0 ? {} : { actions: r.actions }),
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
        ReadonlyArray<{ readonly code: "not_found" | "changed_since"; path: Path; of: Obj }>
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
    fromOwnComputer: boolean,
  ) =>
    deps.signIns.write(
      x.site,
      x.item.patch ?? {},
      x.item.revision,
      dryRun,
      signInSkip(x.item),
      fromOwnComputer,
    );
  // A result's removal, by its id or for every result its `where` names:
  // checked under `writes`, as every write is, against the revision the
  // caller read, giving its report when it is a dry run; otherwise `trash`,
  // run once `writes` is released, since a file on a slow drive must not
  // hold every other client's write, takes the files of each result the
  // check passed.  It checks no revision again: the call was judged under
  // `writes`, and an extra landing since only adds a file to take.
  const resultRemoval = (
    x: Extract<Planned, { _tag: "resultRemove" }>,
    dryRun: boolean,
    at: Micros,
  ) =>
    Effect.gen(function* () {
      const one = typeof x.target === "string";
      const ids = one
        ? [x.target as string]
        : yield* deps.results.selectResults(x.target as ResultWhere);
      const removeEach = (
        each: ReadonlyArray<{ readonly id: string; readonly revision: string | undefined }>,
        dry: boolean,
      ) =>
        Effect.gen(function* () {
          const skipped: Array<Obj> = [];
          const passed: Array<{ id: string; revision: string }> = [];
          let revision: string | undefined;
          for (const { id, revision: seen } of each) {
            const r = yield* deps.results.removeResult(id, seen, dry, at);
            // A `where` names each result it took by its id.
            const named = one ? x.item.ref : { _tag: "result", id };
            if (r._tag === "not_found")
              skipped.push(skipEntry("not_found", {}, undefined, 1, named));
            else revision = r.revision;
            if (r._tag === "removed") passed.push({ id, revision: r.revision });
            if (r._tag === "changed_since")
              skipped.push(skipEntry("changed_since", {}, undefined, 1, named));
            if (r._tag === "refused")
              for (const f of r.files)
                skipped.push(
                  skipEntry("not_trashed", { path: f.path, why: f.why }, undefined, 1, {
                    _tag: "result",
                    id,
                  }),
                );
          }
          return { skipped, passed, revision };
        });
      const removalReport = (
        removed: number,
        skipped: ReadonlyArray<Obj>,
        revision?: string,
      ): Obj => ({
        ref: x.item.ref,
        ...(one && revision !== undefined ? { revision } : {}),
        outcome: removed > 0 ? "removed" : skipped.length > 0 ? "refused" : "unchanged",
        changed: [],
        skipped,
        reach: noReach,
        notices: [],
      });
      const checked = yield* removeEach(
        ids.map((id) => ({ id, revision: one ? x.item.revision : undefined })),
        true,
      );
      const report = removalReport(checked.passed.length, checked.skipped, checked.revision);
      if (dryRun || checked.passed.length === 0) return { report };
      const trash = Effect.map(
        removeEach(
          checked.passed.map((r) => ({ id: r.id, revision: undefined })),
          false,
        ),
        (done) =>
          removalReport(
            done.passed.length,
            [...checked.skipped, ...done.skipped],
            done.revision ?? checked.revision,
          ),
      );
      return { report, trash };
    });

  // A write, then what it left for once `writes` is released: each
  // result's trashing, whose report takes the place of its check's.
  const write = (p: Obj, session: Session, removing: boolean) =>
    Effect.gen(function* () {
      const after: Array<{ readonly n: number; readonly run: Effect.Effect<Obj, unknown> }> = [];
      const report = yield* writeLocked(p, session, removing, after);
      for (const a of after) (report.results as Array<unknown>)[a.n] = yield* a.run;
      return report;
    });
  const writeLocked = (
    p: Obj,
    session: Session,
    removing: boolean,
    after: Array<{ readonly n: number; readonly run: Effect.Effect<Obj, unknown> }>,
  ) =>
    Effect.gen(function* () {
      const batch = p["batch"] as ReadonlyArray<Item>;
      const dryRun = p["dryRun"] === true;
      const atomic = p["atomic"] === true;
      // A layer's new version written by an atomic edit: Tasks' recheck
      // waits until the edit lets its task locks go.
      let recheckAfter = false;
      if (p["managedBy"] !== undefined)
        return yield* refuse(notBuilt(["managedBy"], "configuration as code"));
      // A call that must not delete is refused whole before anything is
      // judged or written, by the one judgment of which writes delete.
      if (p["noDelete"] === true) {
        const deleting = deletingParts({ method: removing ? "remove" : "edit", payload: p });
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
          item.ref["_tag"] === "feedback"
            ? [
                {
                  path: ["batch", n, "ref"],
                  ...said("feedback_never_atomic"),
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
        // Nor an Open, which starts a program on this computer that no
        // rollback takes back, while the call holds its task locks.
        const opens = batch.flatMap((item, n) =>
          (item.patch as Obj | undefined)?.["open"] === true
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
      for (const [n, item] of batch.entries()) planned.push(yield* planItem(item, n, removing));

      for (const [n, x] of planned.entries())
        if (
          x._tag === "task" &&
          "where" in x.ref &&
          x.ref.where.reach !== undefined &&
          (yield* tasks.writeItem(x.ref, x.patch, undefined, session, true)).misfit
        )
          return yield* refuse(misfit(n));

      // From the check to the last write: an atomic call holds every task
      // it reaches, so no engine change lands between them.
      const run = Effect.gen(function* () {
        const at = yield* now;
        const own = session.device === (yield* settings.thisDevice);
        const s = yield* settingsItems(planned, session);
        const opts = (dry: boolean, atom: boolean) => ({
          dryRun: dry,
          atomic: atom,
          who: { device: session.device, client: session.client },
          at,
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
          if (s.items.length > 0) {
            const w = yield* settingsWrite(true, true);
            if (w._tag === "stale") changed.push(...w.changed);
          }
          // One entry per ref, however many of its rows changed.
          const seen = new Set<string>();
          for (const skips of s.failed.values())
            for (const sk of skips)
              if (sk.code === "changed_since" && !seen.has(JSON.stringify(sk.of))) {
                seen.add(JSON.stringify(sk.of));
                changed.push({ ref: sk.of, revision: "" });
              }
          for (const x of planned) {
            if (x._tag === "task") {
              const r = tasks.summarize(
                (yield* tasks.writeItem(x.ref, x.patch, x.item.revision, session, true)).outcomes,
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
                  ? yield* tasks.writeAdd(x.key, x.patch, x.item.revision, session, true)
                  : yield* tasks.removeAdd(x.key, x.item.revision, session, true);
              if (r.skipped.some((sk) => sk.code === "changed_since"))
                changed.push({ ref: x.item.ref, revision: r.revision ?? "" });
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
            if (x._tag === "resultRemove" && typeof x.target === "string") {
              const r = yield* deps.results.removeResult(x.target, x.item.revision, true, at);
              if (r._tag === "changed_since")
                changed.push({ ref: x.item.ref, revision: r.revision });
            }
            if (x._tag === "signin") {
              const r = yield* signInWrite(x, true, own);
              if (r.skipped.some((sk) => sk["code"] === "changed_since"))
                changed.push({ ref: x.item.ref, revision: r.revision });
            }
          }
          if (changed.length > 0)
            return yield* refuse({ _tag: "stale", message: refusals.stale.message, changed });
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
                  // A site's profile and a device's own move a paste's
                  // waiting links (tasks.ts, `followProfiles`), and so does
                  // a profile's removal, which forgets it on its sites.
                  return Effect.all([
                    moved.some(
                      (r) =>
                        r.layer !== undefined ||
                        r.ref["_tag"] === "site" ||
                        r.ref["_tag"] === "device",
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
            settingsResults.set(x.n, {
              ...r,
              skipped: [
                ...r.skipped,
                // Named by the result's ref: a profile it made has its key.
                ...x.notBuilt.map((k) =>
                  skipEntry("not_built", {}, ["patch", "choices", k], 1, r.ref),
                ),
              ],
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
            results.push(
              r ?? {
                ref: x.item.ref,
                outcome: "refused",
                changed: [],
                skipped: (s.failed.get(n) ?? []).map((sk) =>
                  skipEntry(sk.code, {}, sk.path, 1, sk.of),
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
                : yield* (
                    deps.installUpdate?.(x.version, dryRun) ?? Effect.succeed("stale" as const)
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
          if (x._tag === "dismiss") {
            const gone = yield* deps.dismiss(x.ids, dryRun);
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
            const r = yield* importItem(x.item, dryRun);
            if (r.answer !== undefined) after.push({ n: results.length, run: r.answer });
            results.push({ ...r.report });
            continue;
          }
          if (x._tag === "crash") {
            // A crash conflicts with nothing, so the item's revision is
            // never checked; a dry run keeps nothing.
            const crash = (x.item.patch as { readonly crash?: CrashReport } | undefined)?.crash;
            if (crash !== undefined && !dryRun) crashes.record(crash, session.client, yield* now);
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
            results.push({ ...(yield* signInWrite(x, dryRun, own)), reach: noReach });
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
            results.push(reportOf(x.item, r, r.outcome));
            // Remember for its sites moves other pastes' waiting links of
            // those sites (tasks.ts, `followProfiles`), once the write's
            // task locks are let go.
            if (!dryRun && x.patch.remember === true && r.outcome === "changed") {
              if (atomic) recheckAfter = true;
              else yield* tasks.recheckVersions;
            }
            continue;
          }
          if (x._tag === "resultRemove") {
            const r = yield* resultRemoval(x, dryRun, at);
            if (r.trash !== undefined) after.push({ n: results.length, run: r.trash });
            results.push(r.report);
            continue;
          }
          if (x._tag === "open") {
            results.push(yield* openItem(x, dryRun, own));
            continue;
          }
          if (x._tag === "removeAdd") {
            const r = yield* tasks.removeAdd(x.key, x.item.revision, session, dryRun);
            results.push(reportOf(x.item, r, r.outcome === "changed" ? "removed" : r.outcome));
            continue;
          }
          const out = yield* tasks.writeItem(x.ref, x.patch, x.item.revision, session, dryRun);
          const summary = tasks.summarize(out.outcomes, at);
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
          if (r.outcome === "unchanged") r.outcome = "refused";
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
      );
      if (recheckAfter) yield* tasks.recheckVersions;
      return done;
    }).pipe(writes.withPermits(1));

  // ---- Reads.

  const DEFAULT_PAGE = 100;

  // A page is read in one snapshot, as `recordOf` reads one record; a task
  // set's first page carries its total and actions, read in the same one.
  const find = (p: Obj, session: Session) =>
    deps.snapshot(
      Effect.gen(function* () {
        const got = yield* findIn(p, session);
        const of = p["of"] as Obj;
        const after = (p["page"] as Obj | undefined)?.["after"];
        if (
          of["_tag"] !== "task" ||
          of["where"] === undefined ||
          after !== undefined ||
          got._tag === "groups"
        )
          return got;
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
        const paged = (["sort", "page"] as const).find((k) => p[k] !== undefined);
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
      const sort = p["sort"];
      const taskSort =
        of["_tag"] === "task" && of["where"] !== undefined && isTaskSort(sort) ? sort : undefined;
      if (sort !== undefined && taskSort === undefined)
        return yield* refuse(notBuilt(["sort"], "find with sort"));
      for (const k of ["groupBy", "export"] as const)
        if (p[k] !== undefined) return yield* refuse(notBuilt([k], `find with ${k}`));
      const fields = p["fields"] as ReadonlyArray<string> | undefined;
      const project = (rec: Obj) => ({
        type: rec["_tag"],
        ref: rec["ref"],
        revision: rec["revision"],
        fields: Object.fromEntries(
          (fields ?? []).flatMap((f) => {
            const found = partOf(rec, f);
            return found === undefined ? [] : [[f, found.value] as const];
          }),
        ),
      });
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
          if (from === null) return yield* notAPage();
          const at = from === undefined ? undefined : placeOf(from as P);
          const start = at === undefined ? 0 : rows.findIndex((r) => comparePlaces(r.at, at) > 0);
          const shown = start < 0 ? [] : rows.slice(start, start + limit);
          const records = (yield* Effect.forEach(shown, (r) => record(r.key))).filter(
            (r): r is Obj => r !== undefined,
          );
          const last = shown.at(-1);
          return page(
            records,
            after === undefined ? { total: rows.length } : {},
            start >= 0 && start + limit < rows.length && last !== undefined
              ? JSON.stringify(last.at)
              : undefined,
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
        const got = yield* tasks.page(w, taskSort ?? "added", after, limit);
        if (got === undefined) return yield* notAPage();
        const records = (yield* Effect.forEach(got.rows, (r) =>
          tasks.taskRecord(r.t.id, false),
        )).filter((r): r is NonNullable<typeof r> => r !== undefined);
        // The set's total and actions come on its first page (`find`).
        return page(records, {}, got.next);
      }
      if (of["_tag"] === "add" && where !== undefined)
        return yield* pageOf(yield* tasks.addPlaces(yield* addSetOf(where)), (k) =>
          tasks.addRecord(k),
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
        return page(
          yield* tasks.listed.records(
            walk,
            shown.map((r) => r.entry),
          ),
          after === undefined ? { total: rows.length } : {},
          last !== undefined && last !== rows.at(-1) ? String(last.seq) : undefined,
        );
      }
      if (of["_tag"] === "item") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        return yield* pageOf(yield* tasks.entries.selectItemsPlaced(where as ItemWhere), (k) =>
          tasks.entries.itemRecord(k),
        );
      }
      if (of["_tag"] === "result") {
        if (where === undefined) {
          const r = yield* get(of, session);
          return page(r["_tag"] === "absent" ? [] : [r], {});
        }
        return yield* pageOf(
          yield* deps.results.selectResultsPlaced(where as ResultWhere),
          deps.results.resultRecord,
        );
      }
      if (of["_tag"] === "queue") return page([yield* queueRecord(session)], {});
      if (of["_tag"] === "schema") return page([schemaRecord()], {});
      if (
        where === undefined &&
        (of["_tag"] === "profile" ||
          of["_tag"] === "profile_group" ||
          of["_tag"] === "defaults" ||
          of["_tag"] === "setting" ||
          of["_tag"] === "device")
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
        const records = yield* Effect.forEach(types, (t) =>
          Effect.map(settings.defaultsRecord(t), (r) => [t, r] as const),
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
          (k) => (where?.["ids"] as ReadonlyArray<string> | undefined)?.includes(k) ?? true,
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
        const order =
          (where["ids"] as ReadonlyArray<string> | undefined) ?? (yield* deps.signIns.siteKeys);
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
      return yield* refuse(notBuilt(["of"], `find of ${String(of["_tag"])}`));
    });

  const wait = (p: Obj) =>
    Effect.gen(function* () {
      const ref = p["ref"] as Obj;
      const limit = typeof p["limit"] === "number" ? p["limit"] : 20;
      const set = ref["where"] !== undefined;
      if (set) {
        const bad = Object.keys(ref["where"] as Obj).find((k) => !taskWhereFields.has(k));
        if (bad !== undefined) return yield* refuse(notBuilt(["ref", "where", bad], bad));
      }
      const r = set
        ? { _tag: "task" as const, where: ref["where"] as TaskWhere }
        : (ref as TaskOrAdd);
      const timeout = typeof p["timeout"] === "number" ? p["timeout"] : undefined;
      return yield* tasks.waitOn(r, limit, timeout);
    }).pipe(Effect.scoped);

  // `find` kept live, for one task, one add, a task set, whose actions
  // follow each change that moves a verb's count, sign-ins, the queue,
  // devices and settings.
  const watch = (p: Obj, session: Session) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const of = p["of"] as Obj;
        for (const k of ["fields", "groupBy"] as const)
          if (p[k] !== undefined)
            return yield* refuse(notBuilt([k], "projected or grouped watches"));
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
        // A set's membership as a watch reads it: a change to a record of
        // `type` matches while the record is in the set or the client was
        // last told it is, leaving once it isn't; the snapshot counts every
        // member told, though it may send fewer.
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
          matches: (c: { type: string; key: string }, held: boolean) =>
            c.type !== type
              ? Effect.succeed(undefined)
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
        // A derived watch's (`derived`, below) read of what a whole batch
        // changed, what besides a logged event ends its wait for the next
        // batch, and the wait on the drives it keeps open for its life.
        let readBatch:
          | ((changes: ReadonlyArray<Change>) => Effect.Effect<ReadonlyArray<Match>, unknown>)
          | undefined;
        let wake: Effect.Effect<void> | undefined;
        let watchDrives: Effect.Effect<never> | undefined;
        // A watch of records the core works out when asked, as a result's:
        // what it last told lives here alone, a stamp per record, so it
        // starts over rather than resuming a cursor.  A batch of changes
        // reads once the records any of them that isn't progress alone may
        // have changed (`touched`), those of them still in the set, sending
        // each whose stamp moved and `left` for one told before that left
        // the set; a drive coming or going, which also ends the wait for a
        // batch, reads the whole set again.  A read updates `stamps` only
        // once it is done, so one that fails changes nothing; a snapshot
        // starts them afresh.  Reads run one at a time, in the order the
        // watch's stream takes the batches.
        const derived = (o: {
          // The set's keys, or those of `keys` in it.
          readonly select: (
            keys?: ReadonlyArray<string>,
          ) => Effect.Effect<ReadonlyArray<string>, unknown>;
          readonly record: (key: string) => Effect.Effect<Obj | undefined, unknown>;
          readonly refOf: (key: string) => Watched;
          readonly touched: (
            c: Change,
          ) => Effect.Effect<ReadonlyArray<string> | undefined, unknown>;
          // Library's count of drive changes, and a wait past a count.
          readonly volumes?: {
            readonly seen: () => number;
            readonly until: (since: number) => Effect.Effect<void>;
          };
          // Before a batch's first `touched`.
          readonly start?: Effect.Effect<void>;
          // Once a batch's read succeeded: what `touched` found moved is
          // what the next batch compares with.
          readonly settle?: Effect.Effect<void>;
        }) => {
          fresh = true;
          const stamps = new Map<string, string>();
          const read = (keys?: ReadonlyArray<string>) =>
            Effect.gen(function* () {
              const { view, got } = yield* deps.snapshot(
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
                out.push({ ref: o.refOf(key), left: false, record, view });
              }
              for (const key of keys ?? [...stamps.keys()])
                if (stamps.has(key) && !there.has(key)) {
                  stamps.delete(key);
                  out.push({ ref: o.refOf(key), left: true });
                }
              return out as ReadonlyArray<Match>;
            });
          // Counted from before the snapshot, so a drive change during it
          // still sets off a read.
          let seen = o.volumes?.seen();
          const v = o.volumes;
          // Library looks at the drives only while something waits on a
          // change: this waits the watch's life long, so a change while
          // the client reads still reaches the next batch.
          let looked = seen!;
          const drives =
            v === undefined
              ? {}
              : {
                  wake: Effect.suspend(() => v.until(seen!)),
                  watchDrives: Effect.forever(
                    Effect.suspend(() =>
                      Effect.map(v.until(looked), () => void (looked = v.seen())),
                    ),
                  ),
                };
          return {
            ...drives,
            // A batch's changes, each `type` and `key` once: a burst of one
            // record's changes, or of profile writes, asks `touched` once.
            readBatch: (changes: ReadonlyArray<Change>) =>
              Effect.gen(function* () {
                if (v !== undefined && v.seen() !== seen) {
                  seen = v.seen();
                  return yield* read();
                }
                yield* o.start ?? Effect.void;
                const distinct = new Map<string, Change>();
                for (const c of changes)
                  if (c.progress !== true) distinct.set(`${c.type}\u0000${c.key}`, c);
                const keys = new Set<string>();
                for (const c of distinct.values())
                  for (const k of (yield* o.touched(c)) ?? []) keys.add(k);
                const out = keys.size === 0 ? [] : yield* read([...keys]);
                yield* o.settle ?? Effect.void;
                return out;
              }),
            snapshot: Effect.andThen(
              Effect.sync(() => stamps.clear()),
              Effect.map(read(), (ms) =>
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
                : Effect.map(tasks.touchedBy(c), (ids) =>
                    ids?.includes(k) === true ? { ref: one, left: false } : undefined,
                  );
          snapshot = Effect.map(tasks.exists(one), (e) => (e ? [one] : []));
        } else if (of["_tag"] === "task" && of["where"] !== undefined) {
          const w = yield* taskWhere(of["where"] as Obj, ["of"]);
          where = w;
          const set = setWatch(
            "task",
            (key) => tasks.inSet(key, w),
            Effect.map(tasks.select(w), ({ rows }) => rows.map((r) => r.t.id)),
            (id) => ({ _tag: "task", id }),
            // Membership stays the whole set, so a task the client holds,
            // sent or paged with `find`, hears it left; what the snapshot
            // sends is Tasks' to bound.
            Effect.suspend(() => tasks.watchStart(w, endedSince)),
          );
          ({ members, snapshot } = set);
          // A task's record also names the result it made, with that
          // result's state (records.ts, TaskRecord's `result`), which moves
          // as Library tells of the result, a drive coming or going
          // included; neither moves a task in or out of the set.  A file
          // deleted outside Arroxy shows not found only at the next read or
          // send, as a result's watch shows it.
          matches = (c, held) =>
            Effect.flatMap(
              tasks.touchedBy(c),
              (ids): Effect.Effect<Match | ReadonlyArray<Match> | undefined, unknown> =>
                ids === undefined
                  ? set.matches(c, held)
                  : Effect.map(
                      Effect.filter(ids, (id) => tasks.inSet(id, w)),
                      (inside): ReadonlyArray<Match> =>
                        inside.map((id) => {
                          told.set(id, true);
                          return { ref: { _tag: "task", id }, left: false };
                        }),
                    ),
            );
        } else if (of["_tag"] === "add" && of["where"] !== undefined) {
          const w = yield* addSetOf(of["where"] as Obj);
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
          ({ matches, members, snapshot } = setWatch(
            "signin",
            (key) => deps.signIns.inSet(w, key),
            Effect.map(deps.signIns.select(w), (rs) => rs.map((r) => r.ref.site)),
            (site) => ({ _tag: "signin", site }),
          ));
        } else if (of["_tag"] === "queue") {
          // The queue's record reads every task: any task's or add's change
          // may move it.  A download's progress moves it many times a
          // second, so a progress-only change sends it at most once a
          // second; any other change sends it at once.
          let sentAt = -Infinity;
          matches = (c) =>
            c.type !== "queue" && c.type !== "task" && c.type !== "add"
              ? Effect.succeed(undefined)
              : Effect.map(now, (at) => {
                  if (c.progress === true && at - sentAt < QUEUE_PROGRESS_EVERY) return undefined;
                  sentAt = at;
                  return { ref: { _tag: "queue" } as const, left: false };
                });
          snapshot = Effect.succeed([{ _tag: "queue" }]);
        } else if (typeof of["_tag"] === "string" && of["_tag"] in keyed) {
          const type = of["_tag"] as keyof typeof keyed;
          const { refOf } = keyed[type];
          // A site is named as a write names it, by a host or a link too:
          // its changes are logged by its key.
          const keyOf =
            type === "site" ? (r: Obj) => settings.siteKeyOf(String(r["site"])) : keyed[type].keyOf;
          // One record is the set of its key alone; a set, those `find` lists.
          const select =
            of["where"] === undefined
              ? Effect.succeed([keyOf(of)])
              : Effect.map(find({ of }, session), (pg) =>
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
        } else if (of["_tag"] === "result") {
          // A result changes as Library tells (its record, its files, its
          // item), and in what its files read once a drive comes or goes.
          // A file deleted outside Arroxy shows at the next of those.
          const one = of["where"] === undefined ? String(of["id"]) : undefined;
          const w = of["where"] as ResultWhere | undefined;
          ({ snapshot, readBatch, wake, watchDrives } = derived({
            select: (keys) =>
              one !== undefined
                ? Effect.succeed((keys ?? [one]).filter((k) => k === one))
                : deps.results.selectResults(w!, keys),
            record: deps.results.resultRecord,
            refOf: (id) => ({ _tag: "result", id }),
            touched: deps.results.resultsTouchedBy,
            volumes: { seen: deps.results.volumesSeen, until: deps.results.untilVolumesChange },
          }));
        } else if (of["_tag"] === "entry" || of["_tag"] === "item") {
          // Entries and items change as Library and the lists tell, and
          // with what their records read: their tasks, their decisions'
          // walks and adds, the versions those read (Entries' `watcher`),
          // and what their results' files read once a drive comes or goes.
          ({ snapshot, readBatch, wake, watchDrives } = derived({
            ...tasks.entries.watcher(of as WatchScope),
            volumes: { seen: deps.results.volumesSeen, until: deps.results.untilVolumesChange },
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
        const asked = /^(.+?):(\d+)(?::(\d+))?$/.exec(
          typeof p["cursor"] === "string" ? p["cursor"] : "",
        );
        // The time in the last cursor the client was sent: none on a fresh
        // watch; the start of time for a cursor without one, as a core
        // before cursors carried a time gave out.
        let cursorAt: number | undefined =
          asked === null ? undefined : asked[3] === undefined ? 0 : Number(asked[3]);
        const cursor = (seq: number) => {
          cursorAt = hub.timeOf(seq);
          return `${startId}:${seq}:${cursorAt}`;
        };
        const recordEvent = (
          ref: Watched,
          seq: number,
          left: boolean,
          read?: { readonly record: Obj; readonly view: number },
        ) =>
          Effect.flatMap(
            left
              ? Effect.succeed(undefined)
              : read !== undefined
                ? Effect.succeed(read)
                : recordViewed(ref, session),
            (got) =>
              encode(
                WatchEvent,
                got === undefined
                  ? { _tag: "left", cursor: cursor(seq), ref }
                  : { _tag: "record", cursor: cursor(seq), view: got.view, record: got.record },
              ),
          );
        // A set's actions, sent when a verb's count changed since the last
        // sent; the reaches of those last sent outlive any number of other
        // reads until the watch ends.
        let lastCounts: string | undefined;
        const actionsOf = where === undefined ? undefined : yield* tasks.liveActions;
        const actionsEvent = (seq: number) =>
          actionsOf === undefined
            ? Stream.empty
            : Stream.unwrap(
                Effect.gen(function* () {
                  const c = yield* tasks.setCounts(where!);
                  if (c.counts === lastCounts) return Stream.empty;
                  lastCounts = c.counts;
                  const a = yield* actionsOf(where!);
                  return Stream.fromEffect(
                    encode(WatchEvent, { _tag: "actions", cursor: cursor(seq), ...a }),
                  );
                }),
              );
        // Starting over: `reset`, the matching records now, the set's
        // actions and `live`, the client holding only what this sends.
        const startOver = (from: number) => {
          // Before this start over's own cursors move it on.
          endedSince = cursorAt;
          return Stream.concat(
            Stream.fromEffect(
              Effect.andThen(
                Effect.sync(() => {
                  told.clear();
                  lastCounts = undefined;
                  held = () => false;
                }),
                encode(WatchEvent, { _tag: "reset", cursor: cursor(from) }),
              ),
            ),
            Stream.concat(
              Stream.fromIterableEffect(snapshot).pipe(
                Stream.mapEffect((x) =>
                  "ref" in x
                    ? recordEvent(
                        x.ref,
                        from,
                        false,
                        x.record === undefined ? undefined : { record: x.record, view: x.view! },
                      )
                    : recordEvent(x, from, false),
                ),
              ),
              Stream.concat(
                actionsEvent(from),
                Stream.fromEffect(encode(WatchEvent, { _tag: "live", cursor: cursor(from) })),
              ),
            ),
          );
        };
        // A batch of the log's events, those already waiting when the
        // watch takes the next: the records they concern, each once at the
        // cursor of its newest event, which a resume from any earlier
        // cursor reads again, then the set's actions, worked out once for
        // the batch, when a count moved.
        const batchOf = (es: ReadonlyArray<Logged>, at: number) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const sent = new Map<string, { m: Match; seq: number }>();
              const put = (ms: ReadonlyArray<Match>, seq: number) => {
                for (const m of ms) {
                  const k = JSON.stringify(m.ref);
                  sent.delete(k);
                  sent.set(k, { m, seq });
                }
              };
              // Progress moves no verb's count.
              let moved = false;
              for (const e of es) {
                const m = matches === undefined ? undefined : yield* matches(e.change, held(e));
                const ms = m === undefined ? [] : "ref" in m ? [m] : m;
                put(ms, e.seq);
                if (ms.length > 0 && e.change.progress !== true) moved = true;
              }
              if (readBatch !== undefined) put(yield* readBatch(es.map((e) => e.change)), at);
              const xs = [...sent.values()];
              return xs.length === 0
                ? Stream.empty
                : Stream.concat(
                    Stream.fromIterable(xs).pipe(
                      Stream.mapEffect(({ m, seq }) =>
                        recordEvent(
                          m.ref,
                          seq,
                          m.left,
                          m.record === undefined ? undefined : { record: m.record, view: m.view! },
                        ),
                      ),
                    ),
                    moved ? actionsEvent(xs.at(-1)!.seq) : Stream.empty,
                  );
            }),
          );
        // A watch resumes from its cursor, or starts over: with no
        // cursor, one the log can't resume, and once its client read too
        // slowly for the log.  After a start over the client holds only what
        // it was sent.
        if (watchDrives !== undefined) yield* Effect.forkScoped(watchDrives);
        const r = yield* hub.resume(
          !fresh && asked !== null && asked[1] === startId ? Number(asked[2]) : undefined,
          members,
          wake,
        );
        let held = r.held;
        // Once the daemon is stopping, a watch ends at the first change to
        // the queue it reads, sending first, if it watches the queue, its
        // record, which a record read then says is stopping.  One
        // asked for while stopping has nothing more to send.
        if (stopping) return Stream.empty;
        const isQueue = (e: Logged | Behind) => !isBehind(e) && e.change.type === "queue";
        // The newest event read, whose cursor a batch only `wake` ended carries.
        let last: number | undefined;
        return r.events.pipe(
          Stream.map((b) => {
            const end = stopping ? b.findIndex(isQueue) : -1;
            return { b: end < 0 ? b : b.slice(0, end + 1), ends: end >= 0 };
          }),
          Stream.takeUntil((x) => x.ends),
          Stream.flatMap(({ b }) => {
            last = b.at(-1)?.seq ?? last;
            const behind = b.find(isBehind);
            return behind !== undefined
              ? startOver(behind.seq)
              : last === undefined
                ? Stream.empty
                : batchOf(b as ReadonlyArray<Logged>, last);
          }),
        );
      }),
    ).pipe(
      // A refusal reaches the client as one; anything else is the core's bug.
      Stream.catch((e: unknown) => (isRefusal(e) ? Stream.fail(e) : Stream.die(e))),
    ) as Stream.Stream<unknown, { readonly [k: string]: unknown }>;

  // One contract call: decoded strictly, answered in the method's strict
  // encoding, or refused.
  const answer = (method: string, json: unknown, session: Session) =>
    Effect.gen(function* () {
      const decoded = decodeRequest(method, json);
      if (decoded._tag === "Failure") return yield* refuse(decoded.failure as Refusal);
      const p = decoded.success as Obj;
      switch (method) {
        case "plan":
          return yield* encode(PlanAnswer, yield* plan(p, session));
        case "add":
          return yield* encode(AddReport, yield* add(p, session));
        case "get":
          return yield* encode(AnyRecord, yield* get(p["ref"] as Obj, session));
        case "find":
          return yield* encode(FindPage, yield* find(p, session));
        case "edit":
          return yield* encode(WriteReport, yield* write(p, session, false));
        case "remove":
          return yield* encode(WriteReport, yield* write(p, session, true));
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

  return {
    // One contract call, answered to its session's device (`toSession`).
    call: (method: string, json: unknown, session: Session) =>
      Effect.flatMap(answer(method, json, session), (a) => toSession(a, session)),
    watch: (json: unknown, session: Session) => {
      const decoded = decodeRequest("watch", json);
      if (decoded._tag === "Failure")
        return Stream.fail(decoded.failure as unknown as { readonly [k: string]: unknown });
      return Stream.mapEffect(watch(decoded.success as Obj, session), (e) => toSession(e, session));
    },
    // A session opened: its app's OS locale, as the session frame reports
    // it, becomes its device's `locale`.
    // A person's window opening on a device starts its first start, once
    // (the `welcome` notice); the CLI's and an agent's sessions don't.
    sessionOpened: (session: Session, locale: string | undefined) =>
      Effect.andThen(
        locale === undefined ? Effect.void : settings.localeReported(session.device, locale),
        isPersonsClient(session.client)
          ? Effect.flatMap(now, (at) => settings.windowOpened(session.device, at))
          : Effect.void,
      ),
    // The daemon is stopping (ARCHITECTURE.md, Daemon, "Startup state").
    stopping: Effect.suspend(() => {
      stopping = true;
      return hub.publish({ type: "queue", key: "" });
    }),
    methods: Object.keys(methods),
  };
};
export type Front = ReturnType<typeof makeFront>;
