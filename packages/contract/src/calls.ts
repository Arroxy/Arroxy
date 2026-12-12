// The eight calls, served with effect/rpc once a session is open.
//
// Refusals (ARCHITECTURE.md, Contract and handshake, "`edit` takes a
// batch").  A call refused whole fails with one `Refusal` (below); what
// goes wrong for one ref is that ref's entry in the report, a stale
// revision included (`changed_since`), so no client needs a second error
// path for per-ref problems.

import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { Count, Cursor, Duration, LayerCode, PageToken, Revision, Tallied, View } from "./base.ts";
import {
  annotate,
  anyOf,
  arr,
  checked,
  type Def,
  enumOf,
  type Field,
  Json,
  JsonObject,
  OwnJson,
  oneOf,
  opaque,
  opt,
  struct,
  tagged,
  OwnText,
  SiteText,
} from "./codec.ts";
import { coded, ProblemCode, problems, SkipCode, skips, Takes } from "./codes.ts";
import { takesNote } from "./takes.ts";
import { Action, Notice, PathIn } from "./outcomes.ts";
import { PlanAnswer, PlanPayload, ProfileUsed } from "./plan.ts";
import {
  AddField,
  DefaultsField,
  DeviceField,
  EntryField,
  ItemField,
  ProfileField,
  ProfileGroupField,
  Projected,
  AnyRecord,
  QueueField,
  SchemaField,
  ResultField,
  SettingField,
  SignInField,
  SiteField,
  TaskField,
  ListedTaskState,
} from "./records.ts";
import {
  AddGroupKey,
  AddMany,
  AddOne,
  CoreRef,
  DefaultsGroupKey,
  DefaultsMany,
  DefaultsOne,
  DeviceGroupKey,
  DeviceMany,
  DeviceOne,
  EntryGroupKey,
  EntryMany,
  EntryOne,
  Group,
  ItemGroupKey,
  ItemMany,
  ListedMany,
  ListedOne,
  ItemOne,
  OneRef,
  QueueOne,
  SchemaOne,
  ProfileGroupGroupKey,
  ProfileGroupKey,
  ProfileGroupMany,
  ProfileGroupOne,
  ProfileMany,
  ProfileOne,
  Ref,
  ResultGroupKey,
  ResultMany,
  ResultOne,
  SettingGroupKey,
  SettingMany,
  SettingOne,
  SignInGroupKey,
  SignInMany,
  SignInOne,
  SiteGroupKey,
  SiteMany,
  SiteOne,
  Tally,
  TaskGroupKey,
  TaskMany,
  TaskOne,
  WaitableRef,
} from "./refs.ts";
import {
  AddPayload,
  DeviceNew,
  EditItem,
  EditPayload,
  ProfileGroupNew,
  ProfileNew,
  RemovePayload,
} from "./writes.ts";

// ---- Refusals.

// What a refusal found at one path: a code with its params, which a client
// words from its catalog.  `expected` names what the field takes the same way
// (takes.ts), one code for each kind it may be, which a client words as
// alternatives.
export const Problem = annotate(
  coded("ProblemCode", problems, ProblemCode, {
    path: PathIn,
    allowed: opt(arr(OwnJson)), // the values this core accepts at `path`, when they are few
    expected: opt(arr(Takes)), // otherwise what kind or kinds of value it takes
  }),
  { identifier: "Problem" },
);

// Every problem the call has, the invalid ones beside the unsupported ones;
// the tag is `unsupported` when any field or method is unknown, which a
// client turns into the update offer as it does `invalid` of a value its
// own schema accepts (ARCHITECTURE.md, Contract and handshake, "One integer
// contract version").  `not_built`: this core knows each field its problems
// name but doesn't act on it yet, so no update helps.
export const Refusal = annotate(
  oneOf([
    tagged("unsupported", { message: OwnText, problems: arr(Problem) }),
    tagged("invalid", { message: OwnText, problems: arr(Problem) }),
    tagged("not_built", { message: OwnText, problems: arr(Problem) }),
    tagged("stale", {
      message: OwnText,
      changed: arr(struct({ ref: CoreRef, revision: Revision })),
    }),
  ]),
  { identifier: "Refusal" },
);

// ---- Reports.

// What one ref of a write didn't do: a code, how many records it covers and
// the ref that lists them.  A one ref is the same with count 1, so a client
// reads one list whatever it named.
// `inputs`: only on an add's answer to a call that asked for a page
// (`AddPayload.page`), whose client can't take one skip per input, such as
// 150 copies of a link: the inputs, by index, that were left out for this
// one reason with these params and this `of`, `path` naming the first.
// Absent on a skip of one input, and on every skip of a call without a page,
// which a client reads one by input (Paste, the CLI).
export const Skip = annotate(
  coded("SkipCode", skips, SkipCode, {
    path: opt(PathIn),
    inputs: opt(arr(Schema.Int)),
    count: Tallied,
    of: CoreRef,
    nearest: opt(arr(CoreRef)), // not_found: the keys closest to it
  }),
  { identifier: "Skip" },
);

// The ref an item named: any ref, or a create under a generated key.
const ItemRef = opaque(anyOf([Ref, ProfileNew, ProfileGroupNew, DeviceNew]));

// One per batch item, in order.
export const RefReport = struct({
  // As the item named it, opaque like every ref the core composes: a
  // create under a generated key names no key, and `created` gives it.
  ref: ItemRef,
  // The record's revision now; after a dry run, the one to send with this item.
  revision: opt(Revision),
  outcome: enumOf("RefOutcome", {
    changed: "Changed",
    unchanged: "Already so",
    created: "Created",
    // A feedback report that went out; it makes no record, so there is no ref,
    // and its notice `feedback_sent` carries the report id.
    sent: "Sent",
    adopted: "Adopted into the batch's owner",
    removed: "Removed",
    hidden: "Hidden from pickers",
    refused: "Not changed; skipped says why",
  }),
  created: opt(CoreRef), // the key a create under a generated key got; a feedback send, which makes no record, answers `sent`
  changed: arr(PathIn),
  layer: opt(LayerCode), // where choices landed (an only task's go to its add)
  skipped: arr(Skip),
  reach: struct({ tasks: Tally, adds: Tally }), // how far the change reaches
  notices: arr(Notice),
  // What applies to the change just made, such as Remove's, Update's,
  // Reset's and a site's Forget's Undo, each carrying the revisions the
  // write produced so it is skipped where anything changed since.
  actions: opt(arr(Action)),
});

export const WriteReport = struct({
  dryRun: Schema.Boolean,
  results: arr(RefReport),
  // For the call as a whole: records a managedBy batch owns but no longer
  // names, each with the action that removes it; a filter edit's offer of a
  // one-off add of the earlier entries; a dry run's live-recording gap.
  notices: arr(Notice),
});

// Each task `add` made, with its state (ARCHITECTURE.md, Adds and
// subscriptions, "`add` answers each task's state").
export const AddedTask = struct({
  ref: TaskOne,
  input: Schema.Int, // its input's index in the call
  state: ListedTaskState,
});

// `refused`: nothing was added, such as a repeating schedule with two
// inputs (`one_input`) or a key already taken; `skipped` says why.
// `partial`: some inputs became tasks and `skipped` names the rest by path
// (`["inputs", 2]`).  `existing`: the call named a subscription's cleaned
// link and kind, and this is that subscription, with a notice that applies
// the new choices.
export const AddReport = struct({
  outcome: enumOf("AddOutcome", {
    created: "Added",
    partial: "Added in part; skipped names the rest",
    existing: "The existing subscription",
    refused: "Nothing added; skipped says why",
  }),
  add: opt(AddOne), // absent when refused
  revision: opt(Revision),
  // The profile it resolved, a removed one included.
  profile: opt(ProfileUsed),
  // The first `page.limit` of the add's tasks when the call asked for a page
  // and the add made more; else every task.
  tasks: arr(AddedTask),
  // With a page that cut `tasks`: how many tasks the add made from its
  // inputs, and the ref that lists the add's tasks, a page at a time through
  // `find`; a list's entries, once walked, are listed after those.
  made: opt(Tally),
  skipped: arr(Skip),
  notices: arr(Notice),
});

// ---- find, watch, wait: one query shape per record type, so a field,
// `where` field or group key that doesn't apply to the type is refused.

// A field `find` may name, or a part of one by a dotted path
// (`state.question.prompts`): the path's first name is one of the type's own
// fields, a later one a key of letters, digits, `_` and `-`, and a part the
// record lacks is left out of the answer.  It reaches only into objects,
// never an array's entries.  A refusal names the type's own fields in its
// note, since the pattern can't list them as an enum does.
const fieldOrPart = <F extends Field>(fields: F) => {
  const names = (
    fields as unknown as { readonly strict: { readonly literals: ReadonlyArray<string> } }
  ).strict.literals;
  const part = Schema.String.check(
    Schema.isPattern(
      new RegExp(`^(?:${names.join("|")})(?:\\.[A-Za-z0-9_-]+)+$`),
      takesNote("field_or_part", { fields: names.join(", "), example: `${names[0]}.key` }),
    ),
  );
  return anyOf([fields, part]);
};

const query = <R extends Field, F extends Field, G extends Field>(
  of: R,
  fields: F,
  groupBy: G,
) => ({
  of,
  // Only these fields, or parts of them, of each record, beside its type, ref and revision.
  fields: opt(arr(fieldOrPart(fields))),
  groupBy: opt(arr(groupBy)),
});
const queries = [
  query(oneOf([TaskMany, TaskOne]), TaskField, TaskGroupKey),
  query(oneOf([AddMany, AddOne]), AddField, AddGroupKey),
  { of: QueueOne, fields: opt(arr(fieldOrPart(QueueField))) }, // the queue: updates, tools, counts
  query(oneOf([EntryMany, EntryOne]), EntryField, EntryGroupKey),
  { of: oneOf([ListedMany, ListedOne]) }, // a question's listed entries: whole records only
  query(oneOf([ItemMany, ItemOne]), ItemField, ItemGroupKey),
  query(oneOf([ResultMany, ResultOne]), ResultField, ResultGroupKey),
  query(oneOf([ProfileMany, ProfileOne]), ProfileField, ProfileGroupKey),
  query(oneOf([ProfileGroupMany, ProfileGroupOne]), ProfileGroupField, ProfileGroupGroupKey),
  query(oneOf([DefaultsMany, DefaultsOne]), DefaultsField, DefaultsGroupKey),
  query(oneOf([SettingMany, SettingOne]), SettingField, SettingGroupKey),
  query(oneOf([SignInMany, SignInOne]), SignInField, SignInGroupKey),
  query(oneOf([SiteMany, SiteOne]), SiteField, SiteGroupKey),
  query(oneOf([DeviceMany, DeviceOne]), DeviceField, DeviceGroupKey),
] as const;

// One answer per mode: whole records, projected records (`fields`), counts
// (`groupBy`) or exports (`export`).  A query naming two modes is refused
// with `conflict`.
const oneMode = Schema.makeFilter(
  (q: { readonly [k: string]: unknown }) =>
    ["fields", "groupBy", "export"].filter((k) => q[k] !== undefined).length <= 1,
  {
    ...takesNote("at_most_one_of", { names: "fields, groupBy and export" }),
    "x-problem": "conflict",
  } as never,
);
const findExtras = {
  sort: opt(
    enumOf("Sort", {
      added: "When added, oldest first",
      number: "By entry number",
      updated: "When last changed",
      ended:
        "When ended, newest first; tasks that haven't ended come last. A task that ends while you page won't appear on later pages: watch the set to catch it",
    }),
  ),
  page: opt(struct({ after: opt(PageToken), limit: opt(Count) })),
  // Each writable record as the edit item that recreates it: its spec
  // only, so no want and no status.  `portable` strips every field that
  // names a path on this machine and keeps the record, leaving out only a
  // record that can't exist without its path, such as a file input, with
  // a `left_out_of_export` notice naming it.
  export: opt(
    enumOf("Export", {
      spec: "As this machine holds it",
      portable: "For another machine: no machine paths",
    }),
  ),
};
type Queries = typeof queries;
const findOf = <Qx extends Queries[number]>(q: Qx) =>
  checked(struct({ ...q, ...findExtras }), oneMode as never);
const watchOf = <Qx extends Queries[number]>(q: Qx) =>
  checked(struct({ ...q, cursor: opt(Cursor) }), oneMode as never);
type Finds<T extends ReadonlyArray<unknown>> = {
  readonly [K in keyof T]: T[K] extends Queries[number] ? ReturnType<typeof findOf<T[K]>> : never;
};
type Watches<T extends ReadonlyArray<unknown>> = {
  readonly [K in keyof T]: T[K] extends Queries[number] ? ReturnType<typeof watchOf<T[K]>> : never;
};
const finds = queries.map(findOf) as unknown as Finds<Queries>;
const watches = queries.map(watchOf) as unknown as Watches<Queries>;
// The schema record by `find` alone, since it never changes while a core
// runs, so no watch of it is offered.  `fields` takes a part of it, such as
// the sites' and tools' names, without the whole contract.
const schemaFind = struct({ of: SchemaOne, fields: opt(arr(fieldOrPart(SchemaField))) });

export const FindQuery = annotate(anyOf([...finds, schemaFind]), { identifier: "FindQuery" });

const next = opt(PageToken);
// On a set's first page: how many records the set holds, and its actions,
// each a verb with its reach (outcomes.ts, Action).  The core works out
// which verbs apply to which records; a client shows them and sends their
// calls unread.
const setPage = { total: opt(Tallied), actions: opt(arr(Action)) };
export const FindPage = oneOf([
  tagged("records", { records: arr(AnyRecord), next, ...setPage }),
  tagged("projected", { projected: arr(Projected), next, ...setPage }),
  tagged("groups", { groups: arr(Group) }),
  // Opaque: apply as they came with `edit({ managedBy, batch: exports })`,
  // so a newer core's fields survive the round trip.
  tagged("exports", { exports: arr(opaque(EditItem)), notices: arr(Notice), next }),
]);

// `find` kept live, less paging, sorting and export (ARCHITECTURE.md,
// Contract and handshake, "`watch` is `find` kept live").  Without a
// cursor, or with one from another start or older than the log: `reset`,
// then the snapshot as `record` events, then `live`.  With groupBy,
// `counts` instead of records.  On a set, `actions` after the snapshot and
// whenever a verb's reach changes, each with a fresh reach, so a label and
// its call always agree.  Every event carries the cursor to resume from.
// A client that reads too slowly for the log gets the same `reset`,
// snapshot and `live` mid-stream, then goes on.
export const WatchPayload = annotate(anyOf(watches), { identifier: "WatchPayload" });

// A watch sends these until its session ends.  It ends by itself only
// when its core stops, once it sent the queue's record saying so if it
// watches the queue: a client reads that end as the core stopping.
export const WatchEvent = oneOf([
  tagged("reset", { cursor: Cursor }),
  tagged("record", { cursor: Cursor, view: View, record: AnyRecord }),
  tagged("projected", { cursor: Cursor, record: Projected }),
  // Removed, or no longer in the set.  After a resume it may name a record
  // the client doesn't hold, since the core can't tell which records the
  // client was sent before the cursor; the client ignores it.
  tagged("left", { cursor: Cursor, ref: CoreRef }),
  tagged("counts", { cursor: Cursor, groups: arr(Group) }),
  tagged("actions", { cursor: Cursor, total: Tallied, actions: arr(Action) }),
  tagged("live", { cursor: Cursor }),
]);

export const WaitPayload = struct({
  ref: WaitableRef,
  // Answer after this long, settled or not, measured on the core's clock
  // from when the call arrives, so no client's clock matters.
  timeout: opt(Duration),
  limit: opt(Count), // how many of the tasks that need someone to list
});

// Waiting on a list waits for its tasks: settled once the ref's own tasks
// (a task itself, or an add's tasks) and every task whose origin leads to
// them (`where.under`) have ended or wait on a person; unsettled once the
// payload's `timeout` passes first.  Groups by state and the failure's or
// hold's code, else the wait's kind ({state: done}, {state: failed,
// failure: gone}, {state: active, hold: sign_in}, {state: queued, wait:
// paused}), each with the ref that lists its tasks; `onPerson` lists the
// first `limit` tasks that need someone: those that failed, with their
// failure, and those that wait on a person, with what they wait on.  Why: an
// agent that adds a playlist wants its files, not its expansion, a caller
// with its own time limit, such as an MCP tool call, still gets the
// answer, and a 300-task add answers in one page.
export const WaitAnswer = struct({
  settled: Schema.Boolean,
  groups: arr(Group),
  onPerson: struct({
    count: Schema.Int,
    of: CoreRef,
    tasks: arr(
      struct({
        ref: TaskOne,
        title: SiteText, // the task's `name`
        message: SiteText,
        state: ListedTaskState,
      }),
    ),
  }),
});

export const GetPayload = struct({ ref: OneRef });

// ---- The calls.
//
// Two rpcs carry the eight calls as JSON: `call {method, payload}` and the
// stream `watch {payload}`, so effect/rpc's own decoding never refuses or
// strips anything and the front sees every method name (ARCHITECTURE.md,
// Contract and handshake, "One integer contract version"): `decodeRequest`
// (decode.ts) decodes the payload with that method's strict codec and
// refuses a method not in `methods` as `unsupported`.  The client decodes
// each answer and refusal with the lenient codec.

interface Method {
  readonly payload: Def;
  readonly success: Def;
  readonly stream: boolean;
}
export const methods = {
  plan: { payload: PlanPayload, success: PlanAnswer, stream: false },
  add: { payload: AddPayload, success: AddReport, stream: false },
  edit: { payload: EditPayload, success: WriteReport, stream: false },
  remove: { payload: RemovePayload, success: WriteReport, stream: false },
  get: { payload: GetPayload, success: AnyRecord, stream: false },
  find: { payload: FindQuery, success: FindPage, stream: false },
  wait: { payload: WaitPayload, success: WaitAnswer, stream: false },
  watch: { payload: WatchPayload, success: WatchEvent, stream: true },
} as const satisfies { readonly [name: string]: Method };
export type MethodName = keyof typeof methods;

export const CallRpc = Rpc.make("call", {
  payload: { method: Schema.String, payload: Json },
  success: Json,
  error: JsonObject,
});
export const WatchRpc = Rpc.make("watch", {
  payload: { payload: Json },
  success: Json,
  error: JsonObject,
  stream: true,
});

export class Contract extends RpcGroup.make(CallRpc, WatchRpc) {}

// ARCHITECTURE.md, Contract and handshake, "One integer contract version".
export const CONTRACT_VERSION = 1;
