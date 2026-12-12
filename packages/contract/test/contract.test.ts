// Runtime proofs of the decoding rules (ARCHITECTURE.md, Contract and
// handshake, "One integer contract version"), of the served schema, of the
// journeys a client depends on, and of the structural rules the types alone
// can't show.

import { Result, Schema } from "effect";
import { expect, test } from "vitest";
import { AddReport, FindPage, methods, Refusal, WatchEvent, WriteReport } from "../src/calls.ts";
import { Layer } from "../src/choices.ts";
import { catalog, notices } from "../src/codes.ts";
import {
  decodeRequest,
  decodeStrict,
  edit,
  forward,
  inspectCall,
  messageFor,
  read,
  readProjected,
  writeBack,
} from "../src/decode.ts";
import { DaemonFrame } from "../src/handshake.ts";
import { Hold, Notice } from "../src/outcomes.ts";
import { AnyRecord, Check, ResultRecord, strayActions, withoutActions } from "../src/records.ts";
import { Tally } from "../src/refs.ts";
import { served } from "../src/served.ts";
import { SeedLimit } from "../src/values.ts";
import {
  AddW,
  DefaultsW,
  DeviceW,
  EditPayload,
  ProfileW,
  QueueW,
  SettingW,
  SignInW,
  TaskW,
  TypeDefaultsW,
} from "../src/writes.ts";

declare const URL: new (path: string, base: string) => object;

// Each proof is computed while the file loads and asserted as its own test,
// named by the promise it checks (registered at the end of the file).
const proofs: Array<readonly [name: string, ok: boolean, detail: unknown]> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  proofs.push([name, ok, detail]);
};
// One test for a feature's promises: it names each one that no longer holds.
const unmet = (promises: { readonly [promise: string]: boolean }) =>
  Object.entries(promises)
    .filter(([, ok]) => !ok)
    .map(([promise]) => promise);
// Equal as JSON, whatever the order of keys.
const canon = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(canon)
    : typeof x === "object" && x !== null
      ? Object.fromEntries(
          Object.entries(x)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, canon(v)]),
        )
      : x;
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const refusal = (method: string, json: unknown) => {
  const r = decodeRequest(method, json);
  return Result.isFailure(r) ? r.failure : undefined;
};
const accepted = (method: string, json: unknown) => Result.isSuccess(decodeRequest(method, json));
const has = (r: ReturnType<typeof refusal>, path: ReadonlyArray<string | number>, code?: string) =>
  r !== undefined &&
  r._tag !== "stale" &&
  r.problems.some((x) => same(x.path, path) && (code === undefined || x.code === code));
type Json = Schema.Json;
const at = "2026-11-05T10:00:00Z";
const env = (ref: object, revision = "r1") => ({
  ref,
  revision,
  message: "…",
  notices: [],
  actions: [],
});
const where = (tag: string, w: object) => ({ _tag: tag, where: w });
const records = (rs: ReadonlyArray<unknown>) => read(FindPage, { _tag: "records", records: rs });
const recordsOf = (p: ReturnType<typeof records>) => (p._tag === "records" ? p.records : []);

// ---- The lenient read codec keeps what a newer core added.

const call = {
  _tag: "edit",
  batch: [
    { ref: { _tag: "task", id: "t1" }, patch: { want: "go", tryHarder: true }, revision: "r1" },
  ],
  futureFlag: { nested: [1, 2] },
};
const signIn = {
  _tag: "signin",
  ...env({ _tag: "signin", site: "youtube" }),
  spec: { mode: "browser" },
  hosts: ["youtube.com"],
  modes: ["auto", "vault", "off"], // a mode added after this client
  state: "locked", // an enum value added after this client
  notices: [
    {
      id: "n1",
      code: "cookie_jar_rotated", // a notice code added after this client
      message: "The site rotated its cookies",
      cause: "sign_in",
      at,
      actions: [{ code: "retry", message: "Retry", call }],
    },
  ],
  sparkle: 1, // a field added after this client
};
const profile = (choices: object, version: unknown = 3) => ({
  _tag: "profile",
  ...env({ _tag: "profile", key: "hq" }),
  spec: { name: "HQ", choices },
  state: "active",
  modified: false,
  layer: {},
  order: "a0",
  group: "builtin.yours",
  version: version === 3 ? { seq: 3, at } : version,
  followers: {
    adds: { count: 1, of: where("add", { profile: ["hq"] }) },
    devices: { count: 0, of: where("device", { profile: ["hq"] }) },
  },
});
const newer = {
  kind: "video",
  soundTracks: { _tag: "nearest", message: "The nearest language" }, // a union member added after this client
  "filter.duration": { max: 600000 },
};
const playlistFile = {
  _tag: "playlist_file",
  ref: { _tag: "playlist_file", id: "p1" },
  message: "A playlist file",
};

const [s, p, u] = recordsOf(records([signIn, profile(newer), playlistFile]));
check(
  "a page with a newer record type, member and value still decodes",
  s !== undefined && p !== undefined && u !== undefined,
);
check(
  "an unknown enum value stays in place, an unknown field is absent",
  s?._tag === "signin" && s.state === "locked" && s.modes[1] === "vault" && !("sparkle" in s),
  s,
);
check(
  "an unknown notice code keeps its code and message",
  s?._tag === "signin" &&
    s.notices[0]?.code === "cookie_jar_rotated" &&
    s.notices[0]?.message === "The site rotated its cookies",
);
const tracks = p?._tag === "profile" ? p.spec.choices?.soundTracks : undefined;
check(
  "an unknown union member stays in place as unknown, with its message",
  typeof tracks === "object" &&
    tracks !== null &&
    "_tag" in tracks &&
    tracks._tag === "unknown" &&
    tracks.tag === "nearest" &&
    tracks.message === "The nearest language",
  tracks,
);
check(
  "the record around it still decodes, other fields intact",
  p?._tag === "profile" &&
    p.spec.choices?.kind === "video" &&
    same(p.spec.choices["filter.duration"], { max: 600000 }),
);
check(
  "an unknown record type stays in place as unknown",
  u?._tag === "unknown" && u.tag === "playlist_file" && u.message === "A playlist file",
  u,
);

const ev = read(WatchEvent, { _tag: "record", cursor: "c1", view: 1, record: playlistFile });
check(
  "an event carrying an unknown record type still decodes",
  ev._tag === "record" && ev.record._tag === "unknown",
);
const ev2 = read(WatchEvent, { _tag: "compacted", cursor: "c2", message: "The log was compacted" });
check("an unknown event type stays in place", ev2._tag === "unknown" && ev2.tag === "compacted");

// A record whose own body is malformed (not something a same-version core
// sends) degrades to unknown, keeping its message; its page survives.
const bad = recordsOf(records([profile({}, { seq: "three", at }), signIn]));
check(
  "a malformed known record reads as unknown, and its page still decodes",
  bad[0]?._tag === "unknown" && bad[1]?._tag === "signin",
);

// Choice and setting values keep keys a newer core added, at any depth.
const layerIn = {
  "extras.thumbnail": true,
  "quality.formats": [{ format: "137", parts: ["picture"], seen: { height: 1080, hdr: true } }],
  "filter.duration": { max: 600000, inclusive: false },
  "names.show": "{show}",
  newChoice: "x",
};
const layer = read(Layer, layerIn);
check(
  "a layer keeps unknown choices and unknown keys inside struct-valued ones",
  same(layer, layerIn),
  layer,
);
check("a layer writes unknown choices back as they came", same(writeBack(Layer, layer), layerIn));
const browser = read(SettingW.browser.spec, { value: { name: "firefox", container: "Work" } });
check(
  "a setting's struct value keeps unknown keys",
  same(browser, { value: { name: "firefox", container: "Work" } }),
  browser,
);

// Refs, sets and exports the core composes are opaque.
const tallyIn = { count: 3, of: where("task", { add: ["a1"], seededBy: ["x"] }) };
check(
  "a count's ref keeps a newer where field, so following it never widens the set",
  same(read(Tally, tallyIn), tallyIn),
);
const exportIn = {
  ref: { _tag: "profile", key: "hq" },
  patch: {
    name: "HQ",
    choices: { kind: "video", newChoice: "x", "filter.title": { matches: ["a"], regex: true } },
  },
};
const exported = read(FindPage, { _tag: "exports", exports: [exportIn], notices: [] });
check(
  "an export reads back unchanged",
  exported._tag === "exports" && same(exported.exports, [exportIn]),
  exported,
);

// A newer seed limit never reads as no limit; an empty one is refused.
const seedNew = read(SeedLimit, { _tag: "bytes", bytes: 5000 });
check(
  "a newer seed limit stays in place as unknown",
  typeof seedNew === "object" &&
    seedNew !== null &&
    "_tag" in seedNew &&
    seedNew._tag === "unknown",
  seedNew,
);
check(
  "an untagged, empty seed limit is refused",
  !accepted("edit", {
    batch: [{ ref: { _tag: "task", id: "t" }, patch: { choices: { seedLimit: {} } } }],
  }),
);

// An action's call is opaque on the read side: forwarding sends what the core wrote.
const action = s?._tag === "signin" ? s.notices[0]?.actions[0] : undefined;
const sent = action?.call === undefined ? undefined : forward(action.call);
const { _tag: _, ...payload } = call;
check(
  "an action's call is forwarded unread, unknown fields included",
  sent?.method === "edit" && same(sent.payload, payload),
  sent,
);
const typed = action?.call === undefined ? undefined : inspectCall(action.call);
check(
  "a typed look at the call never changes what is sent",
  typed?._tag === "edit" && same(sent?.payload, payload),
);
const folderCall = {
  _tag: "edit",
  batch: [
    { ref: { _tag: "task", id: "t1" }, patch: { choices: { folder: null } }, revision: "r1" },
  ],
};
const picked = forward(folderCall, [
  { at: ["batch", 0, "patch", "choices", "folder"], value: "/Volumes/Media" },
]);
check(
  "forward fills an action's slot and nothing else",
  same(picked.payload, {
    batch: [
      {
        ref: { _tag: "task", id: "t1" },
        patch: { choices: { folder: "/Volumes/Media" } },
        revision: "r1",
      },
    ],
  }) && folderCall.batch[0]?.patch.choices.folder === null,
  picked,
);

// A projected row reads each field with its record type's codec.
const proj = read(FindPage, {
  _tag: "projected",
  projected: [
    {
      type: "task",
      ref: { _tag: "task", id: "t1" },
      revision: "r1",
      fields: { state: { _tag: "queued" }, want: "later", future: 1 },
    },
  ],
});
const row =
  proj._tag === "projected" && proj.projected[0] !== undefined
    ? readProjected(proj.projected[0])
    : undefined;
check(
  "a projected row reads each named field leniently",
  same(row, { state: { _tag: "queued" }, want: "later" }),
  row,
);

// ---- Journey: write back.  An older client reads records a
// newer core filled, changes one known field, writes the record back, and
// no newer field or value is lost.

const addNewer = {
  _tag: "add",
  ...env({ _tag: "add", key: "s1" }),
  spec: {
    inputs: [{ _tag: "link", url: "https://x.test/c", referer: "https://x.test" }],
    schedule: { _tag: "repeat", every: 3600000, window: "night" },
    profile: "hq",
    choices: {
      kind: "audio",
      newChoice: { a: 1 },
      "filter.title": { matches: ["a"], regex: true },
    },
    start: at,
  },
  list: { site: "x.test", id: "c" },
  want: "go",
  added: { at, client: "cli" },
  facts: { page: "https://x.test", tab: 3 },
  profileFrom: "download",
  repeats: [],
  tasks: [],
};
const addRead = recordsOf(records([addNewer]))[0];
const addBack =
  addRead?._tag === "add"
    ? writeBack(AddW.spec, { ...addRead.spec, choices: { ...addRead.spec.choices, kind: "video" } })
    : undefined;
check(
  "an add's spec comes back with its newer input, schedule and choice keys, and only the changed field changed",
  same(addBack, { ...addNewer.spec, choices: { ...addNewer.spec.choices, kind: "video" } }),
  addBack,
);
check(
  "the add record names its list's key",
  addRead?._tag === "add" && same(addRead.list, { site: "x.test", id: "c" }),
);
const editCall =
  addBack === undefined
    ? undefined
    : edit([{ ref: { _tag: "add", key: "s1" }, patch: addBack, revision: "r1" }]);
check(
  "edit sends that JSON as the item's patch, as forward does",
  same(editCall?.payload, {
    batch: [{ ref: { _tag: "add", key: "s1" }, patch: addBack, revision: "r1" }],
  }),
);

const backOf = <D extends Parameters<typeof writeBack>[0]>(
  def: D,
  rec: object,
  change: (spec: never) => object,
) => {
  const r = recordsOf(records([rec]))[0] as { readonly spec?: unknown } | undefined;
  return r?.spec === undefined ? undefined : writeBack(def, change(r.spec as never) as never);
};
const signInNewer = {
  _tag: "signin",
  ...env({ _tag: "signin", site: "youtube" }),
  spec: { mode: "browser", container: "Work" },
  hosts: ["youtube.com"],
  modes: ["auto", "browser", "off"],
  state: "signed_in",
};
check(
  "a sign-in's spec keeps a newer field",
  same(
    backOf(SignInW.spec, signInNewer, (x: object) => x),
    signInNewer.spec,
  ),
);
const deviceNewer = {
  _tag: "device",
  ...env({ _tag: "device", id: "d1" }),
  spec: { name: "Mac", activeProfile: "builtin.1080p", theme: "sepia", fontSize: 14 },
  shipped: {},
  thisSession: true,
  paired: false,
};
check(
  "a device's spec keeps a newer value and a newer field when one known field changes",
  same(
    backOf(DeviceW.spec, deviceNewer, (x: object) => ({ ...x, name: "MacBook" })),
    { ...deviceNewer.spec, name: "MacBook" },
  ),
);
const profileNewer = profile({
  soundTracks: { _tag: "nearest" },
  "filter.title": { matches: ["a"], regex: true },
  seedLimit: { _tag: "ratio", ratio: 2, orSeeded: 5 },
  "quality.height": "native",
});
check(
  "a profile's choices keep a newer member, deep keys and newer values",
  same(
    backOf(ProfileW.spec, profileNewer, (x: object) => x),
    profileNewer.spec,
  ),
);
const routeNewer = {
  _tag: "setting",
  ...env({ _tag: "setting", key: "route" }),
  spec: { value: { _tag: "proxy", url: "socks5://h", auth: "x" } },
  userSet: true,
};
check(
  "a setting's tagged value keeps a newer key",
  same(
    backOf(SettingW.route.spec, routeNewer, (x: object) => x),
    routeNewer.spec,
  ),
);
const knownBack = writeBack(
  ProfileW.spec,
  read(ProfileW.spec, {
    name: "HQ",
    choices: { kind: "video", "quality.height": 1080, "names.item": "{title}" },
  }),
);
check(
  "a known write-back is accepted by this core's strict codec",
  accepted(
    "edit",
    edit([{ ref: { _tag: "profile", key: "hq" }, patch: knownBack, revision: "r1" }]).payload,
  ),
);
check(
  "writing back unchanged inputs is an ordinary patch",
  accepted("edit", {
    batch: [
      {
        ref: { _tag: "add", key: "a1" },
        patch: { inputs: [{ _tag: "link", url: "https://x.test/c" }] },
        revision: "r1",
      },
    ],
  }),
);
const taskNewer = {
  _tag: "task",
  ...env({ _tag: "task", id: "t1" }),
  name: "u",
  spec: { choices: { newChoice: 1 } },
  choicesReach: "task",
  readsProfile: "builtin.1080p",
  want: "go",
  input: { _tag: "link", url: "u" },
  add: "a",
  origin: [],
  state: { _tag: "seeding", ended: at, ratio: 1.5 },
  needsPerson: false,
  added: { at, client: "cli" },
  epoch: 0,
  steps: [{ id: "s", kind: "subtitle_fetch", state: "throttled", outputs: [] }],
  outputs: [],
  resolved: {
    newChoice: {
      value: 1,
      layer: "task",
      source: "set",
      reason: { code: "layer", message: "Set in task" },
    },
  },
};
const tRead = recordsOf(records([taskNewer]))[0];
check(
  "a task's newer resolved choice, state and step values stay visible",
  tRead?._tag === "task" &&
    "newChoice" in tRead.resolved &&
    tRead.state._tag === "unknown" &&
    tRead.state.tag === "seeding" &&
    tRead.state.body["ratio"] === 1.5 &&
    tRead.steps[0]?.state === "throttled",
  tRead,
);

// A list's answer that gives entries another profile, and an entry task's
// profile, cross the wire as sent.
const profiled = decodeRequest("edit", {
  batch: [
    {
      ref: { _tag: "task", id: "t1" },
      revision: "r1",
      patch: {
        pick: {
          keep: { allBut: ["e2"] },
          again: ["e1"],
          profiles: [{ entries: ["e1", { from: 3, to: 4 }], profile: "small" }],
        },
        profile: "small",
      },
    },
  ],
});
check(
  "an answer's everything-but, Download again and profiles for entries, and a task's own profile, decode as sent",
  Result.isSuccess(profiled) &&
    same(profiled.success, {
      batch: [
        {
          ref: { _tag: "task", id: "t1" },
          revision: "r1",
          patch: {
            pick: {
              keep: { allBut: ["e2"] },
              again: ["e1"],
              profiles: [{ entries: ["e1", { from: 3, to: 4 }], profile: "small" }],
            },
            profile: "small",
          },
        },
      ],
    }),
  profiled,
);

// ---- Journey: answer a question.  The core composes the
// answer; the client fills one slot per prompt and builds no patch, so a
// choice a newer core asks about is answered too.

const url = "https://www.youtube.com/playlist?list=PL1";
const offer = {
  item: { site: "youtube", id: "PL1" },
  link: url,
  catalog: { title: "PL" },
  signInNeeded: false,
  parts: [],
  formats: [],
  entries: { kind: "playlist", newestFirst: false, total: 3 },
  outputs: ["media", "playlist"],
};
// A question's listed entries are records of their own, which the prompt's
// `listed.of` finds.
const askingWalk = { task: "t1", epoch: 1 };
const listedEntry = (i: number) => ({
  _tag: "listed",
  ...env({ _tag: "listed", walk: askingWalk, entry: `e${i}` }, "rt1"),
  list: { site: "youtube", id: "PL" },
  numbers: { place: i },
  position: i,
  leadsTo: { site: "youtube", id: `v${i}` },
  isList: false,
  result: "none",
  title: `V${i}`,
  probing: false,
});
const why = { code: "layer", params: { layer: "profile" }, message: "Set in profile" };
const at0 = ["batch", 0, "patch"];
const answer = {
  code: "answer",
  message: "Answer",
  call: {
    _tag: "edit",
    batch: [
      {
        ref: { _tag: "task", id: "t1" },
        revision: "rt1",
        patch: {
          pick: { keep: ["e1", "e2", "e3"] },
          choices: { "quality.height": 1080, audioLanguage: "en" },
        },
      },
    ],
  },
  slots: [
    { at: [...at0, "pick", "keep"], need: "answer", prompt: 0 },
    { at: [...at0, "choices", "quality.height"], need: "answer", prompt: 1 },
    { at: [...at0, "choices", "audioLanguage"], need: "answer", prompt: 2 },
  ],
};
const questionTask = {
  ...taskNewer,
  ...env({ _tag: "task", id: "t1" }, "rt1"),
  spec: {},
  steps: [],
  resolved: {},
  state: {
    _tag: "queued",
    wait: {
      _tag: "question",
      message: "Waiting for an answer",
      movedBy: "person",
      cause: "choice",
      step: "s-screen",
    },
    question: {
      step: "s-screen",
      opened: at,
      offer,
      prompts: [
        {
          _tag: "entries",
          message: "Which entries?",
          list: { item: { site: "youtube", id: "PL" }, kind: "playlist", entryWord: "videos" },
          listed: { count: 3, of: { _tag: "listed", where: { walk: askingWalk } } },
          had: 0,
          total: 3,
          more: false,
          looked: 0,
          positions: true,
          howMany: false,
        },
        {
          _tag: "choice",
          message: "Which quality?",
          choice: "quality.height",
          options: [
            { value: 1080, message: "1080p" },
            { value: 720, message: "720p" },
          ],
          preselected: 1080,
          why,
        },
        // A choice a newer core asks about, which this client doesn't know.
        {
          _tag: "choice",
          message: "Which audio language?",
          choice: "audioLanguage",
          options: [
            { value: "en", message: "English" },
            { value: "uk", message: "Ukrainian" },
          ],
          why,
        },
      ],
      plan: { planned: [] },
      answer,
      actions: [],
    },
  },
};
const qt = recordsOf(records([questionTask]))[0];
const q =
  qt?._tag === "task" && (qt.state._tag === "queued" || qt.state._tag === "active")
    ? qt.state.question
    : undefined;
check(
  "a question with a newer choice reads, its answer action intact",
  q !== undefined && q.prompts.length === 3 && q.answer?.slots?.length === 3,
  qt,
);
const choiceValue = (i: number, o: number): Json => {
  const pr = q?.prompts[i];
  return pr !== undefined && pr._tag === "choice" ? (pr.options?.[o]?.value ?? null) : null;
};
const answered =
  q?.answer?.call === undefined
    ? undefined
    : forward(q.answer.call, [
        { at: q.answer.slots![0]!.at, value: ["e1", "e3"] },
        { at: q.answer.slots![1]!.at, value: choiceValue(1, 1) },
        { at: q.answer.slots![2]!.at, value: choiceValue(2, 1) },
      ]);
check(
  "the answer fills every slot, the newer choice's included, and is sent unread",
  answered?.method === "edit" &&
    same(answered.payload, {
      batch: [
        {
          ref: { _tag: "task", id: "t1" },
          revision: "rt1",
          patch: {
            pick: { keep: ["e1", "e3"] },
            choices: { "quality.height": 720, audioLanguage: "uk" },
          },
        },
      ],
    }),
  answered,
);
const knownAnswer =
  answered === undefined
    ? undefined
    : JSON.parse(JSON.stringify(answered.payload).replace(',"audioLanguage":"uk"', ""));
check(
  "the same answer without the newer choice is accepted by this core",
  knownAnswer !== undefined && accepted("edit", knownAnswer),
  refusal("edit", knownAnswer),
);
const coreQuestion = decodeStrict(AnyRecord, {
  ...questionTask,
  state: {
    ...questionTask.state,
    question: {
      ...questionTask.state.question,
      prompts: questionTask.state.question.prompts.slice(0, 2),
      answer: {
        ...answer,
        call: {
          _tag: "edit",
          batch: [
            {
              ...answer.call.batch[0]!,
              patch: {
                pick: { keep: ["e1", "e2", "e3"] },
                choices: { "quality.height": 1080 },
              },
            },
          ],
        },
        slots: answer.slots.slice(0, 2),
      },
    },
  },
});
// A question its choices make certain before the probe: pending, with no
// offer, no prompts and no answer yet, only Discard; the asked choice
// resolves as its preselection, never as `ask`.
const pendingTask = {
  ...questionTask,
  resolved: {
    kind: {
      value: "as_served",
      asked: { layer: "add" },
      layer: "shipped",
      source: "automatic",
      reason: { code: "library_type", params: { libraryType: "general" }, message: "x" },
    },
  },
  state: {
    ...questionTask.state,
    question: {
      step: "s-fetch",
      opened: at,
      pending: true,
      prompts: [],
      plan: { planned: [] },
      actions: [{ code: "discard", message: "Discard" }],
    },
  },
};
check(
  "a pending question encodes, its asked choice resolved as the preselection",
  Result.isSuccess(decodeStrict(AnyRecord, pendingTask)) &&
    Result.isFailure(
      decodeStrict(AnyRecord, {
        ...pendingTask,
        resolved: { kind: { ...pendingTask.resolved.kind, value: "ask" } },
      }),
    ),
  decodeStrict(AnyRecord, pendingTask),
);
check(
  "the core can send that question: its record encodes strictly",
  Result.isSuccess(coreQuestion),
  Result.isFailure(coreQuestion) ? coreQuestion.failure : undefined,
);
const coreListed = decodeStrict(AnyRecord, listedEntry(1));
check(
  "the core can send that question's listed entries: their records encode strictly",
  Result.isSuccess(coreListed),
  Result.isFailure(coreListed) ? coreListed.failure : undefined,
);

// ---- The strict input codec.

const r1 = refusal("edit", {
  batch: [{ ref: { _tag: "task", id: "t1" }, patch: { want: "go", colour: "red" } }],
});
check(
  "an unknown field is refused unsupported, with its path",
  r1?._tag === "unsupported" && has(r1, ["batch", 0, "patch", "colour"]),
  r1,
);
const r2 = refusal("edit", {
  batch: [{ ref: { _tag: "task", id: "t1" }, patch: { want: "later" } }],
});
check(
  "an unknown value is refused invalid, with its path and allowed values",
  r2?._tag === "invalid" &&
    r2.problems.some(
      (x) =>
        same(x.path, ["batch", 0, "patch", "want"]) &&
        same(x.allowed, ["go", "paused", "now", "cancelled"]),
    ),
  r2,
);
// A choice that takes a number or a few words, given a word it doesn't
// take: its words, and the kind of value it takes besides, in a person's
// words.
const tall = decodeStrict(Layer, { "quality.height": "tall" });
check(
  "a value of none of a union's kinds is refused with its words and its other kinds, in words",
  Result.isFailure(tall) &&
    tall.failure._tag === "invalid" &&
    tall.failure.problems.some(
      (x) =>
        same(x.path, ["quality.height"]) &&
        (x.allowed ?? []).includes("any") &&
        x.expected?.[0]?.code === "number",
    ),
  tall,
);
// What a field takes goes out as a code with its params, which a client
// words in its own language, and with its English for a client that lacks
// the code.
const takes = decodeStrict(Layer, {
  "filter.date": { after: "nope" },
  "names.item": "{nothing}",
  "quality.height": "tall",
});
const takenAt = (path: ReadonlyArray<string | number>) =>
  Result.isFailure(takes) && takes.failure._tag === "invalid"
    ? takes.failure.problems.find((x) => same(x.path, path))?.expected
    : undefined;
const nameTaken = takenAt(["names.item"])?.[0];
const heightTaken = takenAt(["quality.height"]) ?? [];
check(
  "a refused field names what it takes as a code with its params and its English",
  JSON.stringify(takenAt(["filter.date", "after"])) ===
    JSON.stringify([{ code: "rfc3339_date", message: "an RFC 3339 date" }]) &&
    nameTaken?.code === "item_name_template" &&
    typeof (nameTaken.params as { readonly fields?: unknown } | undefined)?.fields === "string" &&
    heightTaken.length > 0 &&
    heightTaken.every((x) => x.code === "number"),
  takes,
);
// Why a name template was refused is a code with its params, never only
// English, so a client says the cause in its language.
const templates = decodeStrict(Layer, { "names.item": "{uploader}", "names.season": "{nothing}" });
const reasonAt = (path: string) =>
  Result.isFailure(templates) && templates.failure._tag === "invalid"
    ? templates.failure.problems.find((x) => same(x.path, [path]))
    : undefined;
check(
  "a name template the core refuses gives its reason as a code with its params",
  reasonAt("names.item")?.code === "template_no_title_or_id" &&
    reasonAt("names.season")?.code === "template_no_field" &&
    JSON.stringify((reasonAt("names.season") as { params?: unknown } | undefined)?.params) ===
      JSON.stringify({ part: "{nothing}", field: "nothing" }),
  templates,
);
// A codec mistyped: the codecs to pick from, never an older core's
// `compatible`, which the core still takes but offers no one.
const h266 = decodeStrict(Layer, { "quality.codec": "h266" });
check(
  "a value refused lists the values a person picks from, never an older core's",
  Result.isFailure(h266) &&
    h266.failure._tag === "invalid" &&
    h266.failure.problems.some(
      (x) =>
        same(x.path, ["quality.codec"]) &&
        (x.allowed ?? []).includes("h264") &&
        !(x.allowed ?? []).includes("compatible"),
    ) &&
    Result.isSuccess(decodeStrict(Layer, { "quality.codec": "compatible" })),
  h266,
);
const wrongKind = refusal("edit", {
  batch: [{ ref: { _tag: "task", id: "t1" }, patch: { want: "go" }, revision: 5 }],
});
check(
  "a value of the wrong kind is refused with the kind it takes, in words",
  wrongKind?._tag === "invalid" &&
    wrongKind.problems.some(
      (x) => same(x.path, ["batch", 0, "revision"]) && x.expected?.[0]?.code === "text",
    ),
  wrongKind,
);
// What a user reads of a refusal, which the CLI prints: never the
// contract's own words.
const contractWords = /\b(call|field|method|client)s?\b/i;
check(
  "a refusal's messages speak a user's words, never the contract's",
  [r1, r2, wrongKind].every(
    (r) =>
      r !== undefined &&
      r._tag !== "stale" &&
      !contractWords.test(r.message) &&
      r.problems.every((x) => !contractWords.test(x.message)),
  ),
  [r1, r2, wrongKind],
);
const r5 = refusal("edit", {
  batch: [{ ref: { _tag: "task", id: "t" }, patch: { want: "later", colour: 1 } }],
});
check(
  "a refusal lists every problem, invalid ones beside unsupported ones",
  r5?._tag === "unsupported" &&
    has(r5, ["batch", 0, "patch", "colour"], "unsupported") &&
    has(r5, ["batch", 0, "patch", "want"], "invalid"),
  r5,
);
const r3 = refusal("find", { of: where("task", { failure: ["gnoe"] }) });
check(
  "a misspelled code in where is refused with the codes allowed",
  r3?._tag === "invalid" &&
    r3.problems.some(
      (x) => same(x.path, ["of", "where", "failure", 0]) && (x.allowed ?? []).includes("gone"),
    ),
  r3,
);
check(
  "where tells a notice from a failure with the same code",
  accepted("find", { of: where("task", { failure: ["wrong_kind"] }) }) &&
    accepted("find", { of: where("task", { notice: ["wrong_kind"] }) }),
);

// A field, value, list field or group key that doesn't apply to the record type.
const r4 = refusal("find", {
  of: where("task", { result: ["present"], catalog: { album: "x" }, removed: true }),
});
check(
  "where fields of another record type are refused on a task set",
  ["result", "catalog", "removed"].every((k) => has(r4, ["of", "where", k], "unsupported")),
  r4,
);
const r4b = refusal("find", { of: where("add", { state: ["queued"] }) });
check(
  "a state of another record type is refused, with the type's own",
  r4b?._tag === "invalid" &&
    r4b.problems.some(
      (x) =>
        same(x.path, ["of", "where", "state", 0]) &&
        same(x.allowed, ["active", "paused", "stopped"]),
    ),
  r4b,
);
check(
  "fields of another record type are refused",
  has(
    refusal("find", { of: where("add", {}), fields: ["shipped", "jsonSchema"] }),
    ["fields", 0],
    "invalid",
  ),
);
check(
  "find's fields name a part of a field by a dotted path, whose first name is one of the type's own fields",
  accepted("find", { of: where("task", {}), fields: ["state.question.prompts", "want"] }) &&
    has(
      refusal("find", { of: where("add", {}), fields: ["shipped.x"] }),
      ["fields", 0],
      "invalid",
    ) &&
    ["state.", ".state", "state..question"].every(
      (f) => !accepted("find", { of: where("task", {}), fields: [f] }),
    ),
);
const badField = refusal("find", { of: where("task", {}), fields: ["shipped"] });
check(
  "a bad field in find's fields is refused naming the type's own fields, and only its own",
  badField?._tag === "invalid" &&
    badField.problems.some(
      (x) =>
        same(x.path, ["fields", 0]) &&
        JSON.stringify(x.expected).includes("state") &&
        !JSON.stringify(x.expected).includes("shipped"),
    ),
  badField,
);
check(
  "a group key of another record type is refused",
  has(
    refusal("find", { of: where("setting", {}), groupBy: ["catalog.album"] }),
    ["groupBy", 0],
    "invalid",
  ),
);
const r4e = refusal("find", { of: where("playlist_file", {}) });
check(
  "a query of an unknown record type names the types",
  r4e?._tag === "invalid" &&
    r4e.problems.some((x) => same(x.path, ["of", "_tag"]) && (x.allowed ?? []).includes("entry")),
  r4e,
);

const r6 = refusal("edit", {
  batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: "many" } }],
});
check(
  "a setting's value is checked against its own key's type",
  r6?._tag === "invalid" && r6.problems.length === 1 && has(r6, ["batch", 0, "patch", "value"]),
  r6,
);
const r7 = refusal("get", { ref: { _tag: "playlist_file", id: "p1" } });
check(
  "an unknown record type in a ref is refused invalid, naming the types",
  r7?._tag === "invalid" &&
    r7.problems.some((x) => same(x.path, ["ref", "_tag"]) && (x.allowed ?? []).includes("task")),
  r7,
);
const untagged = refusal("add", { key: "k", inputs: [{ url: "https://example.com/v" }] });
check(
  "an add's input with no _tag is refused as missing its _tag, naming the kinds it may be, such as link",
  untagged?._tag === "invalid" &&
    untagged.problems.length === 1 &&
    untagged.problems.some(
      (x) =>
        same(x.path, ["inputs", 0, "_tag"]) &&
        x.code === "missing" &&
        same(x.allowed ?? [], ["link", "file"]),
    ),
  untagged,
);
// A choice's value is a tagged object beside its ask's words and null.
const untaggedChoice = refusal("edit", {
  batch: [
    {
      ref: { _tag: "task", id: "t1" },
      patch: { choices: { seedLimit: { seeded: 5 } } },
      revision: "r1",
    },
  ],
});
check(
  "a choice's value with no _tag is refused as missing its _tag, naming the kinds it may be",
  untaggedChoice?._tag === "invalid" &&
    untaggedChoice.problems.length === 1 &&
    untaggedChoice.problems.some(
      (x) =>
        same(x.path, ["batch", 0, "patch", "choices", "seedLimit", "_tag"]) &&
        x.code === "missing" &&
        (x.allowed ?? []).includes("seeded"),
    ),
  untaggedChoice,
);
check("an unknown method is refused unsupported", refusal("explode", {})?._tag === "unsupported");

// What each call may name, and the bounds of every value.
check(
  "the queue can be found and watched",
  accepted("find", { of: { _tag: "queue" } }) &&
    accepted("watch", { of: { _tag: "queue" }, fields: ["update", "tools"] }),
);
check(
  "the schema can be found, whole or just its sites' and tools' names, and never watched",
  accepted("find", { of: { _tag: "schema" } }) &&
    accepted("find", { of: { _tag: "schema" }, fields: ["sites", "tools"] }) &&
    !accepted("find", { of: { _tag: "schema" }, fields: ["state"] }) &&
    !accepted("watch", { of: { _tag: "schema" } }),
);
check(
  "one task and one sign-in can be watched",
  accepted("watch", { of: { _tag: "task", id: "t1" } }) &&
    accepted("watch", { of: { _tag: "signin", site: "youtube" } }),
);
check(
  "an item set takes item keys as ids",
  accepted("find", { of: where("item", { ids: [{ site: "youtube", id: "abc" }] }) }) &&
    !accepted("find", { of: where("item", { ids: ["youtube:abc"] }) }),
);
check(
  "a library type's defaults can't set the library type",
  has(
    refusal("edit", {
      batch: [
        {
          ref: { _tag: "defaults", libraryType: "music" },
          patch: { choices: { libraryType: "shows" } },
        },
      ],
    }),
    ["batch", 0, "patch", "choices", "libraryType"],
    "unsupported",
  ),
);
check(
  "the global defaults can set the library type",
  accepted("edit", {
    batch: [{ ref: { _tag: "defaults" }, patch: { choices: { libraryType: "shows" } } }],
  }),
);
const r8 = refusal("edit", {
  batch: [
    {
      ref: { _tag: "profile", key: "p" },
      patch: {
        choices: {
          files: ["p1"],
          "section.range": { from: 1 },
          "quality.formats": [{ format: "f", parts: ["p"] }],
        },
      },
    },
  ],
});
check(
  "a profile takes no choice about one input and no exact formats",
  ["files", "section.range", "quality.formats"].every((k) =>
    has(r8, ["batch", 0, "patch", "choices", k], "unsupported"),
  ),
  r8,
);
check(
  "a profile takes the cut, a preference",
  accepted("edit", {
    batch: [{ ref: { _tag: "profile", key: "p" }, patch: { choices: { cut: "exact" } } }],
  }),
);
const liveEndIn = (ref: object) =>
  refusal("edit", {
    batch: [{ ref, patch: { choices: { liveEnd: "2026-11-05T12:00:00Z" } } }],
  });
check(
  "a profile and the defaults take no live end, a choice about one input",
  [{ _tag: "profile", key: "p" }, { _tag: "defaults" }, { _tag: "defaults", libraryType: "music" }]
    .map(liveEndIn)
    .every((r) => has(r, ["batch", 0, "patch", "choices", "liveEnd"], "unsupported")),
  liveEndIn({ _tag: "profile", key: "p" }),
);
const extraLayers = [
  { ref: { _tag: "defaults" }, patch: { choices: { "extras.thumbnail": true } } },
  { ref: { _tag: "profile", key: "p" }, patch: { choices: { "extras.nfo": true } } },
];
check(
  "each extra is a choice of its own, so layers setting different extras both apply",
  accepted("edit", { batch: extraLayers }) &&
    !accepted("edit", {
      batch: [{ ref: { _tag: "defaults" }, patch: { choices: { extras: { thumbnail: true } } } }],
    }),
  refusal("edit", { batch: extraLayers }),
);
check(
  "an add takes choices about one input and exact formats",
  accepted("add", {
    inputs: [{ _tag: "link", url: "u" }],
    choices: {
      files: ["p1"],
      "section.range": { from: 1 },
      "quality.formats": [{ format: "f", parts: ["p"] }],
    },
  }),
);
check(
  "an add takes a page of tasks to answer, at least one, and no after, which find's page alone takes",
  accepted("add", { inputs: [{ _tag: "link", url: "u" }], page: { limit: 2 } }) &&
    has(
      refusal("add", { inputs: [{ _tag: "link", url: "u" }], page: { limit: 0 } }),
      ["page", "limit"],
      "invalid",
    ) &&
    !accepted("add", { inputs: [{ _tag: "link", url: "u" }], page: { limit: 2, after: "x" } }),
);
check(
  "an instant that isn't real is refused",
  has(
    refusal("add", { inputs: [{ _tag: "link", url: "u" }], start: "2026-13-45T99:99:99Z" }),
    ["start"],
    "invalid",
  ),
);
check(
  "a real instant with an offset and a fraction is accepted",
  accepted("add", { inputs: [{ _tag: "link", url: "u" }], start: "2028-02-29T23:59:59.5+02:00" }),
);
const r9 = refusal("edit", {
  batch: [
    { ref: { _tag: "task", id: "t" }, patch: { choices: { howMany: -3 } } },
    { ref: { _tag: "setting", key: "load_limit" }, patch: { value: 0 } },
    { ref: { _tag: "setting", key: "incoming_port" }, patch: { value: 99999 } },
  ],
});
check(
  "counts and ports have bounds",
  has(r9, ["batch", 0, "patch", "choices", "howMany"]) &&
    has(r9, ["batch", 1, "patch", "value"]) &&
    has(r9, ["batch", 2, "patch", "value"]),
  r9,
);
check(
  "a range's min may not pass its max",
  has(
    refusal("edit", {
      batch: [
        {
          ref: { _tag: "task", id: "t" },
          patch: { choices: { "filter.duration": { min: 9, max: 1 } } },
        },
      ],
    }),
    ["batch", 0, "patch", "choices", "filter.duration"],
  ),
);
// A part of a video has a length: its end comes after its start, the
// beginning when it names none.
const part = (range: object) => ({
  batch: [{ ref: { _tag: "task", id: "t" }, patch: { choices: { "section.range": range } } }],
});
check(
  "a part's end comes after its start",
  has(refusal("edit", part({ from: 300_000, to: 300_000 })), [
    "batch",
    0,
    "patch",
    "choices",
    "section.range",
  ]) &&
    has(refusal("edit", part({ to: 0 })), ["batch", 0, "patch", "choices", "section.range"]) &&
    accepted("edit", part({ from: 300_000, to: 300_001 })) &&
    accepted("edit", part({ from: 300_000 })),
);
// Exact subtitle tracks are one input's and name at least one: None is the
// subtitles off.
const exactTracks = (ref: object, value: unknown) => ({
  batch: [{ ref, patch: { choices: { "subtitles.tracks": value } } }],
});
check(
  "exact subtitle tracks name at least one, and no profile holds them",
  has(refusal("edit", exactTracks({ _tag: "task", id: "t" }, [])), [
    "batch",
    0,
    "patch",
    "choices",
    "subtitles.tracks",
  ]) &&
    accepted("edit", exactTracks({ _tag: "task", id: "t" }, ["subtitle:en"])) &&
    !accepted("edit", exactTracks({ _tag: "profile", key: "p" }, ["subtitle:en"])),
);
// A position range counts from the list's top, which is 1.
const r11 = refusal("edit", {
  batch: [
    {
      ref: { _tag: "task", id: "t" },
      patch: { choices: { "filter.position": { min: 9, max: 1 } } },
    },
    { ref: { _tag: "task", id: "t" }, patch: { choices: { "filter.position": { min: 0 } } } },
  ],
});
check(
  "a position range starts at 1 and its start may not pass its end",
  has(r11, ["batch", 0, "patch", "choices", "filter.position"]) &&
    has(r11, ["batch", 1, "patch", "choices", "filter.position", "min"]) &&
    accepted("edit", {
      batch: [
        {
          ref: { _tag: "profile", key: "p" },
          patch: { choices: { "filter.position": { min: 51, max: 100 } } },
        },
      ],
    }),
  r11,
);
// List order or reversed; and a search's channels are a kind of nested list.
const listChoices = { order: "reversed", "filter.tab": ["videos", "channels"] };
const listEdit = (choices: object) => ({
  batch: [{ ref: { _tag: "profile", key: "p" }, patch: { choices } }],
});
check(
  "a layer orders a list's entries and picks the channels a list holds",
  accepted("edit", listEdit(listChoices)) && !accepted("edit", listEdit({ order: "newest" })),
  refusal("edit", listEdit(listChoices)),
);
check(
  "Download the rest names a nested list's entry, or none for the task's own list",
  accepted("edit", {
    batch: [
      { ref: { _tag: "task", id: "t" }, patch: { rest: {} } },
      { ref: { _tag: "task", id: "t" }, patch: { rest: { entry: "e1" }, retry: true } },
    ],
  }) &&
    !accepted("edit", {
      batch: [{ ref: { _tag: "add", key: "a" }, patch: { rest: {} } }],
    }),
  refusal("edit", { batch: [{ ref: { _tag: "task", id: "t" }, patch: { rest: {} } }] }),
);
check(
  "an Add it again names the entry it came from",
  accepted("add", { inputs: [{ _tag: "link", url: "u" }], facts: { entry: "e1" } }),
);
check(
  "an add never takes the core's own keep set from a client",
  !accepted("add", {
    inputs: [{ _tag: "link", url: "u" }],
    facts: { keepOnly: ["e1"] },
  }) && !accepted("add", { inputs: [{ _tag: "link", url: "u" }], facts: { again: {} } }),
);
check(
  "an interval is positive",
  has(
    refusal("add", {
      inputs: [{ _tag: "link", url: "u" }],
      schedule: { _tag: "repeat", every: 0 },
    }),
    ["schedule", "every"],
  ),
);
const r10 = refusal("find", { of: where("profile", {}), fields: ["state"], export: "portable" });
check(
  "find names one mode: fields, groupBy or export",
  r10?._tag === "invalid" && r10.problems.some((x) => x.code === "conflict"),
  r10,
);

// Entries are named by the items they lead to, and wait has bounds.
check(
  "an entry is named by the item it leads to",
  accepted("get", {
    ref: {
      _tag: "entry",
      list: { site: "youtube", id: "UCchan" },
      at: { item: { site: "youtube", id: "vX" } },
      add: "sub1",
    },
  }),
);
check(
  "entries are found by the items they lead to",
  accepted("find", { of: where("entry", { item: [{ site: "youtube", id: "vX" }] }) }),
);
// A device's hotkey must not take keys other apps need: typing,
// their own Ctrl/Cmd shortcuts, or Alt/Option letters; only F1–F24 may
// stand alone; nor, on every OS, redo, reopening a tab or pasting as plain
// text. What only one OS refuses, such as macOS's screenshot keys,
// is the core's to check against its own.
const hotkey = (key: string, modifiers: ReadonlyArray<string>) =>
  accepted("edit", {
    batch: [{ ref: { _tag: "device", id: "d1" }, patch: { hotkey: { key, modifiers } } }],
  });
check(
  "a device's hotkey takes a letter, digit or named key only with Ctrl/Cmd and Shift or Alt/Option, but not redo, reopen tab or plain paste, and F1–F24 alone, leaving macOS's screenshot keys to the core",
  hotkey("D", ["primary", "shift"]) &&
    hotkey("Z", ["primary", "alt", "shift"]) &&
    hotkey("3", ["primary", "shift"]) &&
    !hotkey("Z", ["primary", "shift"]) &&
    !hotkey("T", ["primary", "shift"]) &&
    !hotkey("V", ["primary", "shift"]) &&
    hotkey("7", ["primary", "alt"]) &&
    hotkey("Space", ["primary", "alt", "shift"]) &&
    hotkey("F5", []) &&
    hotkey("F24", ["shift"]) &&
    !hotkey("D", []) &&
    !hotkey("D", ["shift"]) &&
    !hotkey("C", ["primary"]) &&
    !hotkey("Space", ["primary"]) &&
    !hotkey("7", ["alt"]) &&
    !hotkey("K", ["alt", "shift"]) &&
    !hotkey("F25", []),
);
// An item's thumbnail is got by its item and never found, watched or
// removed (see docs/adr/0011-every-request-on-the-users-route.md); its record carries the picture and its type, never SVG.
const thumb = { _tag: "thumbnail", item: { site: "youtube", id: "vX" } };
const thumbRecord = (type: string) =>
  decodeStrict(AnyRecord, {
    _tag: "thumbnail",
    ref: thumb,
    revision: "9f86d081884c7d65",
    message: "",
    notices: [],
    actions: [],
    type,
    bytes: "/9j/4AAQ",
  });
check(
  "an item's thumbnail is got by its item, no other call takes it, and its record carries the picture and its type, never SVG",
  accepted("get", { ref: thumb }) &&
    !accepted("find", { of: thumb }) &&
    !accepted("watch", { of: thumb }) &&
    !accepted("remove", { ref: thumb }) &&
    Result.isSuccess(thumbRecord("image/jpeg")) &&
    !Result.isSuccess(thumbRecord("image/svg+xml")) &&
    Result.isSuccess(
      decodeStrict(AnyRecord, { _tag: "absent", ref: thumb, message: "", nearest: [] }),
    ),
);
check(
  "wait refuses a negative timeout and a zero limit",
  has(refusal("wait", { ref: { _tag: "add", key: "a1" }, timeout: -1, limit: 0 }), ["timeout"]) &&
    has(refusal("wait", { ref: { _tag: "add", key: "a1" }, limit: 0 }), ["limit"]),
);
check(
  "wait takes a timeout in milliseconds and refuses a deadline",
  accepted("wait", { ref: { _tag: "task", id: "t" }, timeout: 600000 }) &&
    refusal("wait", { ref: { _tag: "task", id: "t" }, deadline: at })?._tag === "unsupported",
);

// Where expresses every ref the notes require.
check(
  "`wait` on a task is the set `under` it",
  accepted("find", { of: where("task", { under: ["t1"], state: ["done"] }) }),
);
check(
  "completeness's and a check's counts are sets of entries",
  accepted("find", { of: where("entry", { add: ["a1"], gone: true }) }) &&
    accepted("find", { of: where("entry", { add: ["a1"], taskRemoved: true }) }) &&
    accepted("find", {
      of: where("entry", { walk: [{ task: "t1", epoch: 4 }], duplicate: true }),
    }) &&
    accepted("find", {
      of: where("entry", { walk: [{ task: "t1", epoch: 4 }], decision: ["undecided"] }),
    }) &&
    accepted("find", { of: where("entry", { number: { by: "place", from: "5", to: "8" } }) }),
);
check(
  "a check carries the entries it left undecided, and its turned-away counts as groups",
  "undecided" in Check.strict.fields && "turnedAway" in Check.strict.fields,
);

// An add the core refuses, or takes in part, says why.
const refusedAdd = {
  outcome: "refused",
  tasks: [],
  skipped: [
    {
      code: "one_input",
      message: "A repeating schedule takes one input",
      path: ["inputs"],
      count: 2,
      of: where("add", {}),
    },
  ],
  notices: [],
};
check(
  "AddReport carries a refused add with its reason",
  Result.isSuccess(decodeStrict(AddReport, refusedAdd)) &&
    read(AddReport, refusedAdd).skipped[0]?.code === "one_input",
);

const good = decodeStrict(EditPayload, {
  batch: [
    { ref: { _tag: "task", id: "t1" }, patch: { want: "go" }, revision: "r1" },
    { ref: { _tag: "setting", key: "speed_limit" }, patch: { value: null } },
    {
      ref: { _tag: "setting", key: "browser" },
      patch: { value: { name: "firefox", profile: "/p" } },
    },
    { ref: { _tag: "signin", site: "youtube" }, patch: { mode: "file", adopt: true } },
    {
      ref: where("add", { ids: ["a1", "a2"] }),
      patch: { choices: { "filter.title": { excludes: ["#shorts"] } } },
    },
  ],
  dryRun: true,
});
check(
  "a valid batch decodes, the global sign-in sources and an adopted sign-in included",
  Result.isSuccess(good),
  Result.isFailure(good) ? good.failure : undefined,
);
// yt-dlp takes a browser's profile as a folder name it looks for in each
// folder it keeps the browser's profiles in, or as a folder (cookies.py).
const browserProfile = (profile: string) =>
  decodeStrict(EditPayload, {
    batch: [
      { ref: { _tag: "setting", key: "browser" }, patch: { value: { name: "chrome", profile } } },
    ],
  });
check(
  "a browser's profile is a folder name or an absolute folder, never a folder relative to somewhere, a dot or two, or blank",
  ["Profile 1", "abc.default-release", "/p", "C:\\Users\\jo\\Profile 1", "~/p"].every((p) =>
    Result.isSuccess(browserProfile(p)),
  ) &&
    ["Profiles/abc", "Profiles\\abc", "..", ".", "", "  "].every((p) =>
      Result.isFailure(browserProfile(p)),
    ),
);
const knownPage = { _tag: "records", records: [profile({ kind: "audio" })] };
const strictPage = decodeStrict(FindPage, knownPage);
check(
  "a known record reads the same under both codecs",
  Result.isSuccess(strictPage) && same(strictPage.success, read(FindPage, knownPage)),
);

// ---- Choices one per field, profiles, devices and settings.

const addChoices = (choices: object) =>
  refusal("add", { inputs: [{ _tag: "link", url: "u" }], choices });
const editChoices = (ref: object, choices: object) =>
  refusal("edit", { batch: [{ ref, patch: { choices } }] });
check(
  "names take one template per listed level, and a level the contract doesn't list is refused as any unknown choice",
  addChoices({ "names.item": "{title} [{id}]", "names.show": "{show}" }) === undefined &&
    has(addChoices({ "names.show": 1 }), ["choices", "names.show"], "invalid") &&
    has(addChoices({ "name.show": "x" }), ["choices", "name.show"], "unsupported") &&
    has(addChoices({ "names.chapter": "{title}" }), ["choices", "names.chapter"], "unsupported"),
  addChoices({ "names.chapter": "{title}" }),
);
check(
  "any and auto are values of their own, never a way to unset",
  addChoices({
    "quality.height": "any",
    "quality.frameRate": 60,
    "quality.hdr": "auto",
    "quality.codec": "compatible",
    "quality.channels": "surround",
    "container.video": "auto",
    "subtitles.languages": "auto",
  }) === undefined && has(addChoices({ "quality.height": 0 }), ["choices", "quality.height"]),
);
const builtIn = { _tag: "profile", key: "builtin.1080p" };
check(
  "inherit is a profile's value only; the core judges where it is honored",
  editChoices(builtIn, { "quality.height": "inherit", "names.item": "inherit" }) === undefined &&
    has(editChoices({ _tag: "defaults" }, { "quality.height": "inherit" }), [
      "batch",
      0,
      "patch",
      "choices",
      "quality.height",
    ]) &&
    has(addChoices({ "quality.height": "inherit" }), ["choices", "quality.height"]),
);
check(
  "accepted is an add's or a task's value only, as a question's answer writes it",
  addChoices({ "*": "ask" }) === undefined &&
    addChoices({ "*": "accepted", "quality.height": "accepted", "names.item": "accepted" }) ===
      undefined &&
    editChoices({ _tag: "task", id: "t1" }, { "*": "accepted" }) === undefined &&
    has(editChoices({ _tag: "defaults" }, { "*": "accepted" }), [
      "batch",
      0,
      "patch",
      "choices",
      "*",
    ]) &&
    editChoices({ _tag: "task", id: "t1" }, { kind: "accepted" }) === undefined &&
    has(editChoices(builtIn, { "quality.height": "accepted" }), [
      "batch",
      0,
      "patch",
      "choices",
      "quality.height",
    ]) &&
    has(editChoices({ _tag: "defaults" }, { kind: "accepted" }), [
      "batch",
      0,
      "patch",
      "choices",
      "kind",
    ]),
);
check(
  "a profile is named, iconed, placed, reset and made from a task or a draft, less what is omitted",
  accepted("edit", {
    batch: [
      { ref: builtIn, patch: { name: null, icon: "video", place: { after: "builtin.720p" } } },
      { ref: builtIn, patch: { reset: true } },
      { ref: { _tag: "profile", key: "mine" }, patch: { place: "first" } },
      {
        ref: { _tag: "profile", key: "hq" },
        patch: { new: true, name: "HQ", copyOf: { task: "t1", omit: ["folder"] } },
      },
      {
        ref: { _tag: "profile" },
        patch: {
          name: "Draft",
          copyOf: {
            add: { _tag: "add", inputs: [{ _tag: "link", url: "u" }], choices: { kind: "audio" } },
          },
        },
      },
    ],
  }) &&
    has(
      refusal("edit", { batch: [{ ref: builtIn, patch: { icon: "rocket" } }] }),
      ["batch", 0, "patch", "icon"],
      "invalid",
    ),
);
check(
  "Use current versions carries the pin it showed; Start over is an intent",
  accepted("edit", {
    batch: [
      { ref: where("task", { versions: "older" }), patch: { versions: { to: 41 } } },
      { ref: { _tag: "add", key: "a1" }, patch: { versions: { to: 41 } } },
      { ref: { _tag: "task", id: "t1" }, patch: { startOver: true } },
    ],
  }) &&
    !accepted("edit", {
      batch: [{ ref: { _tag: "task", id: "t1" }, patch: { versions: "current" } }],
    }),
);
check(
  "an add takes the pin plan showed",
  accepted("add", { inputs: [{ _tag: "link", url: "u" }], profile: "builtin.720p", pin: 41 }) &&
    has(refusal("add", { inputs: [{ _tag: "link", url: "u" }], pin: -1 }), ["pin"]) &&
    // A download always has a profile: none is no value.
    has(refusal("add", { inputs: [{ _tag: "link", url: "u" }], profile: null }), ["profile"]),
);
check(
  "a device reports its locale, and its profile is never unset",
  accepted("edit", {
    batch: [
      {
        ref: { _tag: "device", id: "d1" },
        patch: { locale: "uk-UA", activeProfile: "builtin.720p" },
      },
    ],
  }) &&
    refusal("edit", {
      batch: [{ ref: { _tag: "device", id: "d1" }, patch: { activeProfile: null } }],
    }) !== undefined,
);
const setting = (key: string, value: unknown) =>
  refusal("edit", { batch: [{ ref: { _tag: "setting", key }, patch: { value } }] });
check(
  "slots are one setting per resource, at least 1; Gentle has levels and a custom factor",
  ["slots.network", "slots.probe", "slots.cpu", "slots.gpu", "slots.upload", "connections"].every(
    (k) => setting(k, 1) === undefined && setting(k, 0) !== undefined,
  ) &&
    ["off", "balanced", "careful", { _tag: "custom", factor: 1.5 }].every(
      (v) => setting("gentle", v) === undefined,
    ) &&
    setting("gentle", { _tag: "custom", factor: 0.5 }) !== undefined &&
    setting("gentle", true) !== undefined,
);
check(
  "plan takes a draft's choices as any object, which the core checks per choice",
  accepted("plan", {
    of: { _tag: "add", inputs: [{ _tag: "link", url: "u" }], choices: { "quality.height": 0 } },
  }) &&
    accepted("plan", {
      of: {
        _tag: "edit",
        batch: [{ ref: { _tag: "profile", key: "p" }, patch: { choices: { colour: 1 } } }],
      },
    }) &&
    has(
      refusal("plan", {
        of: {
          _tag: "edit",
          batch: [{ ref: { _tag: "profile", key: "p" }, patch: { colour: 1 } }],
        },
      }),
      ["of", "batch", 0, "patch", "colour"],
      "unsupported",
    ),
);
const resolvedHeight = {
  value: 1080,
  layer: "profile",
  source: "built_in",
  reason: { code: "built_in", message: "What the built-in profile ships" },
  beneath: { value: "any", layer: "shipped", source: "automatic" },
  editable: { code: "fixed", params: { why: "delivered" }, message: "Fixed: delivered" },
};
const planned = {
  offer: "sample",
  sample: "general",
  profile: { key: "builtin.1080p", version: 7, state: "active" },
  pin: 41,
  choices: {
    "quality.height": resolvedHeight,
    "embed.chapters": {
      layer: "shipped",
      source: "automatic",
      reason: { code: "not_built", message: "Not built in this core yet" },
    },
    "names.item": {
      value: "{title} [{id}]",
      layer: "shipped",
      source: "automatic",
      reason: { code: "library_type", params: { libraryType: "general" }, message: "m" },
      pending: true,
      invalid: {
        value: "{titel}",
        code: "invalid",
        message: "No such field",
        allowed: ["title", "id"],
      },
    },
  },
  names: [
    {
      output: "media",
      segments: [
        { text: "Sample", field: "title", state: "present" },
        { text: " [" },
        { text: "", field: "id", state: "unknown" },
        { text: "]" },
      ],
    },
  ],
  needs: [],
  notices: [],
  actions: [{ code: "save_as_profile", params: {}, message: "Save as new profile" }],
};
const planAnswer = decodeStrict(methods.plan.success, { planned: [planned] });
check(
  "plan answers sources, editability, not_built per choice, the pin and names in segments",
  Result.isSuccess(planAnswer),
  Result.isFailure(planAnswer) ? planAnswer.failure : undefined,
);
check(
  "a resolved choice no longer says userSet or started",
  Result.isFailure(
    decodeStrict(methods.plan.success, {
      planned: [
        {
          ...planned,
          choices: { "quality.height": { ...resolvedHeight, userSet: false, started: true } },
        },
      ],
    }),
  ),
);
const tv = {
  ...profile({ "quality.height": 720 }),
  ...env({ _tag: "profile", key: "builtin.tv_1080p" }),
  spec: { icon: "video", choices: { "quality.height": 720, "container.video": "inherit" } },
  builtIn: "tv_1080p",
  group: "builtin.tvs",
  modified: true,
  layer: {
    "quality.height": { value: 720, source: "set" },
    "quality.codec": { value: "compatible", source: "built_in" },
  },
};
check(
  "a built-in's record names its code and resolves its layer, each value with its source",
  Result.isSuccess(decodeStrict(AnyRecord, tv)) &&
    Result.isFailure(decodeStrict(AnyRecord, { ...tv, builtIn: true })),
  decodeStrict(AnyRecord, tv),
);
check(
  "an add reports the profile it resolved, a removed one included",
  Result.isSuccess(
    decodeStrict(AddReport, {
      outcome: "created",
      add: { _tag: "add", key: "a1" },
      profile: { key: "old", version: 3, state: "removed" },
      tasks: [],
      skipped: [],
      notices: [],
    }),
  ),
);
check(
  "not_built is a refusal of its own, a skip and a reason, never unsupported",
  Result.isSuccess(
    decodeStrict(Refusal, {
      _tag: "not_built",
      message: "m",
      problems: [{ path: ["choices", "embed.cover"], code: "not_built", message: "m" }],
    }),
  ) &&
    "not_built" in catalog.skip &&
    "not_built" in catalog.reason &&
    "not_built" in catalog.problem &&
    read(FindPage, {
      _tag: "records",
      records: [
        {
          _tag: "setting",
          ...env({ _tag: "setting", key: "connections" }),
          spec: {},
          userSet: false,
          notBuilt: true,
        },
      ],
    })._tag === "records",
);

// ---- The catalog.

check(
  "an engine's raw output travels only as engine_error",
  "engine_error" in catalog.failure && !("unknown" in catalog.failure),
);
const reason = Schema.Struct(
  notices.extra_not_made.params,
) as unknown as Schema.ConstraintDecoder<unknown>;
const reasonOk = (r: object) =>
  Result.isSuccess(Schema.decodeUnknownResult(reason)({ output: "transcript", reason: r }));
check(
  "an extra not made says why with another code, carrying that code's own params",
  reasonOk({
    code: "engine_error",
    params: { engine: "vibe-server", output: "CUDA out of memory" },
  }) &&
    reasonOk({ code: "cooldown", params: { site: "youtube" } }) &&
    !reasonOk({ code: "engine_error" }) &&
    !reasonOk({ code: "whatever" }),
);
check(
  "an extra dropped, or not made because the result was had, has its own reason",
  reasonOk({ code: "dropped" }) && reasonOk({ code: "had" }),
);
check(
  "every action says whether it carries a call, an input or neither",
  Object.values(catalog.action).every((a) => ["call", "input", "none"].includes(a.carries)) &&
    catalog.action.pick_folder.carries === "input",
);
const notice = (code: string, params: object) => ({
  id: "n",
  code,
  params,
  message: "m",
  cause: "choice",
  at,
  actions: [],
});
// Each level a library type names is a choice of its own: a list
// that names choices takes a listed level's key and refuses an unlisted one.
check(
  "where a choice is named, a listed level is taken and a level the contract doesn't list refused",
  accepted("edit", {
    batch: [
      {
        ref: { _tag: "profile" },
        patch: { name: "Shows", copyOf: { task: "t1", omit: ["names.show", "folder"] } },
      },
    ],
  }) &&
    !accepted("edit", {
      batch: [
        {
          ref: { _tag: "profile" },
          patch: { name: "Shows", copyOf: { task: "t1", omit: ["names.chapter"] } },
        },
      ],
    }) &&
    Result.isSuccess(decodeStrict(Notice, notice("not_honored", { choice: "names.show" }))) &&
    Result.isFailure(decodeStrict(Notice, notice("not_honored", { choice: "names.chapter" }))),
);
check(
  "an extra not made names one subtitle track of several by its language",
  Result.isSuccess(
    decodeStrict(Notice, {
      ...notice("extra_not_made", {
        output: "subtitles",
        language: "de",
        reason: { code: "cooldown", params: { site: "youtube" } },
      }),
      cause: "site",
    }),
  ),
);
check(
  "the strict codec checks each code's params against the catalog",
  Result.isSuccess(
    decodeStrict(Notice, notice("kept_first", { count: 50, entryWord: "videos" })),
  ) &&
    Result.isFailure(
      decodeStrict(Notice, notice("kept_first", { count: "fifty", entryWord: "videos" })),
    ),
);
check(
  "counts in params carry their ref",
  "of" in catalog.notice.live_gap_ahead.params &&
    "of" in catalog.notice.profile_removed_active.params &&
    Object.values(catalog.if_stopped).every((e) => "of" in e.params),
);
check("a built-in profile is removed and restored like any other", !("built_in" in catalog.skip));
check(
  "a result made from a file on disk needs no fetch",
  !("fetched" in ResultRecord.strict.fields) ||
    ResultRecord.strict.fields.fetched.ast.context?.isOptional === true,
);

// ---- A code's cause, who moves it and its fixed fields come from the catalog,
// never from a client.

check(
  "a notice whose cause isn't its code's is refused",
  Result.isFailure(
    decodeStrict(Notice, {
      ...notice("kept_first", { count: 5, entryWord: "videos" }),
      cause: "network",
    }),
  ),
);
const holdOf = (o: object) => ({
  code: "sign_in",
  params: { site: "y", why: "unknown", tried: [] },
  message: "m",
  cause: "sign_in",
  movedBy: "person",
  since: at,
  passes: { startNow: false, tryNow: false },
  actions: [],
  ...o,
});
check(
  "a hold's cause and who moves it are its code's",
  Result.isSuccess(decodeStrict(Hold, holdOf({}))) &&
    Result.isFailure(decodeStrict(Hold, holdOf({ movedBy: "arroxy" }))) &&
    Result.isFailure(decodeStrict(Hold, holdOf({ cause: "folder" }))),
);
check(
  "a slot hold names a real resource",
  Result.isFailure(
    decodeStrict(Hold, {
      ...holdOf({}),
      code: "slot",
      params: { resource: "banana" },
      cause: "resource",
      movedBy: "arroxy",
    }),
  ),
);
const queue = (ifStopped: ReadonlyArray<object>) => ({
  _tag: "queue",
  ...env({ _tag: "queue" }),
  want: "go",
  daemon: { app: "1.2.0", contract: 1, startId: "s", state: "ready" },
  thisDevice: "d1",
  tasks: [],
  needsPerson: { count: 0, of: { _tag: "task", where: { needsPerson: true } } },
  sections: [],
  troubles: [],
  tools: [],
  ifStopped,
  update: {
    version: "1.3.0",
    how: { code: "from_app", message: "Update from the app" },
    state: "offered",
  },
});
const stopsIn = [
  {
    code: "checks_stop",
    params: { count: 3, of: where("add", { subscription: true }) },
    message: "m",
    onUpdate: false,
  },
  {
    code: "live_gap",
    params: { count: 1, of: where("task", { ids: ["t1"] }) },
    message: "m",
    onUpdate: true,
  },
];
check(
  "Quit's warnings say whether an update's Quit shows them, as each code fixes it",
  Result.isSuccess(decodeStrict(AnyRecord, queue(stopsIn))) &&
    Result.isFailure(decodeStrict(AnyRecord, queue([{ ...stopsIn[0], onUpdate: true }]))),
);

// ---- Sign-ins (ARCHITECTURE.md, Sign-ins).

const cookie = {
  name: "SID",
  value: "secret",
  domain: ".youtube.com",
  path: "/",
  secure: true,
  httpOnly: true,
  expires: "2027-01-01T00:00:00Z",
};
check(
  "the first push to a site with no sign-in record creates it, with no `new`",
  accepted("edit", {
    batch: [
      {
        ref: { _tag: "signin", site: "forum.example.org" },
        patch: { push: { source: "explore", cookies: [cookie] } },
      },
    ],
  }),
);
const signInRec = {
  _tag: "signin",
  ...env({ _tag: "signin", site: "youtube" }),
  spec: { mode: "auto" },
  hosts: ["youtube.com", "google.com"],
  state: "signed_in",
  source: "explore",
  modes: ["auto", "explore", "off"],
  changed: at,
};
check(
  "a sign-in's record holds its state, source and hosts, and no read carries its cookies",
  Result.isSuccess(decodeStrict(AnyRecord, signInRec)) &&
    Result.isFailure(decodeStrict(AnyRecord, { ...signInRec, cookies: [cookie] })) &&
    Result.isFailure(
      decodeStrict(AnyRecord, {
        ...signInRec,
        spec: { mode: "auto", push: { source: "explore", cookies: [cookie] } },
      }),
    ),
);
check(
  "an action on a record its type isn't listed on is stray, and a client still reads it",
  strayActions({
    ...signInRec,
    actions: [{ code: "remove", message: "Remove", call: { _tag: "remove", batch: [] } }],
  }).length === 0 &&
    same(
      strayActions({
        records: [
          {
            ...signInRec,
            actions: [{ code: "cancel", message: "Cancel", call: { _tag: "edit", batch: [] } }],
          },
        ],
      }),
      [["cancel", "signin"]],
    ) &&
    // On a notice of the record, its fix counts as the record's own.
    same(
      strayActions({
        ...signInRec,
        notices: [
          {
            code: "browser_unreadable",
            message: "m",
            actions: [{ code: "cancel", message: "Cancel", call: { _tag: "edit", batch: [] } }],
          },
        ],
      }),
      [["cancel", "signin"]],
    ) &&
    // A question's composed answer is its task's action.
    same(
      strayActions({
        _tag: "task",
        ref: { _tag: "task", id: "t" },
        actions: [],
        question: {
          prompts: [],
          answer: { code: "place_profile", message: "m", call: { _tag: "edit", batch: [] } },
        },
      }),
      [["place_profile", "task"]],
    ) &&
    Result.isSuccess(
      decodeStrict(AnyRecord, {
        ...signInRec,
        actions: [{ code: "cancel", message: "Cancel", call: { _tag: "edit", batch: [] } }],
      }),
    ),
);
check(
  "an entry's record showing its task's failure carries that failure's fixes as the task's, never stray",
  // An entry's kept decision shows its task's failure, whose fix is the
  // task's action, not the entry's.
  same(
    strayActions({
      _tag: "entry",
      ref: { _tag: "entry", id: "e" },
      actions: [],
      decisions: [
        {
          decision: {
            _tag: "kept",
            taskState: {
              _tag: "failed",
              failure: {
                code: "own_tool_missing",
                actions: [
                  {
                    code: "reset_tool_and_retry",
                    message: "m",
                    call: { _tag: "edit", batch: [] },
                  },
                ],
              },
            },
          },
        },
      ],
    }),
    [],
  ),
);
{
  const use = { code: "use_found_tool", message: "m" };
  const keep = { code: "retry_tool", message: "m" };
  const answer = {
    records: [
      {
        _tag: "task",
        actions: [use, keep],
        notices: [{ code: "tool_blocked", actions: [keep, use] }],
        profileActions: [use],
        question: { prompts: [], answer: use },
      },
    ],
    // A catalog row names a code; it is no action.
    codes: [{ kind: "action", code: "use_found_tool" }],
  };
  check(
    "an answer without an action code has it nowhere an action stands, keeps every other code, and is the same answer when it had none",
    same(withoutActions(answer, new Set(["use_found_tool"])), {
      records: [
        {
          _tag: "task",
          actions: [keep],
          notices: [{ code: "tool_blocked", actions: [keep] }],
          profileActions: [],
          question: { prompts: [] },
        },
      ],
      codes: [{ kind: "action", code: "use_found_tool" }],
    }) && withoutActions(answer, new Set(["install_tool"])) === answer,
  );
}
check(
  "the global sign-in mode never reads the local browser; one site's may",
  !accepted("edit", {
    batch: [{ ref: { _tag: "setting", key: "sign_in_mode" }, patch: { value: "browser" } }],
  }) &&
    accepted("edit", {
      batch: [{ ref: { _tag: "signin", site: "youtube" }, patch: { mode: "browser" } }],
    }),
);

// ---- Features planned after release 1, which are requirements on the
// contract now: each test below names what one of them needs the
// contract to carry, so that shipping it only adds to the contract and never
// breaks a client of release 1.

const reach0 = {
  tasks: { count: 0, of: where("task", {}) },
  adds: { count: 0, of: where("add", {}) },
};
const report = (results: ReadonlyArray<object>, reportNotices: ReadonlyArray<object> = []) =>
  Result.isSuccess(decodeStrict(WriteReport, { dryRun: false, results, notices: reportNotices }));
const skippedAs = (ref: object, code: string, of: object) => ({
  ref,
  outcome: "refused",
  changed: [],
  skipped: [{ code, message: "m", count: 1, of }],
  reach: reach0,
  notices: [],
});

// Configuration as code: an `edit` batch with `managedBy` (ARCHITECTURE.md,
// Choices, profiles and settings), for a headless core on a NAS.
const sub = (key: string, u: string) => ({
  ref: { _tag: "add", key },
  patch: {
    inputs: [{ _tag: "link", url: u }],
    profile: "music-hq",
    schedule: { _tag: "repeat" },
    choices: { kind: "audio", libraryType: "music" },
  },
});
const nas = {
  managedBy: "nas-config",
  batch: [
    {
      ref: { _tag: "profile", key: "music-hq" },
      patch: {
        name: "Music HQ",
        choices: { kind: "audio", "quality.sound": "lossless", "extras.nfo": true },
      },
    },
    {
      ref: { _tag: "defaults" },
      patch: { choices: { folder: "/volume1/media", duplicates: "skip_ever_had" } },
    },
    {
      ref: { _tag: "defaults", libraryType: "music" },
      patch: { choices: { folder: "/volume1/music" } },
    },
    sub("chan-a", "https://www.youtube.com/@a/videos"),
    sub("chan-b", "https://www.youtube.com/@b/videos"),
    { ref: { _tag: "setting", key: "load_limit" }, patch: { value: 200 } },
    { ref: { _tag: "setting", key: "slots.network" }, patch: { value: 2 } },
    { ref: { _tag: "setting", key: "gentle" }, patch: { value: { _tag: "custom", factor: 2 } } },
  ],
};
const unmanaged = (of: object, action: object) => ({
  id: "n1",
  code: "unmanaged",
  params: { owner: "nas-config", of },
  message: "m",
  cause: "config",
  at,
  actions: [action],
});
const removeSub = {
  code: "remove",
  message: "Remove",
  call: { _tag: "remove", batch: [{ ref: { _tag: "add", key: "chan-b" }, revision: "r7" }] },
};
const unsetSetting = {
  code: "unset",
  message: "Unset",
  call: {
    _tag: "edit",
    batch: [
      { ref: { _tag: "setting", key: "load_limit" }, patch: { value: null }, revision: "r8" },
    ],
  },
};
test("the contract can carry configuration as code without a breaking change", () => {
  expect(
    unmet({
      "a managedBy batch creates a profile, both defaults, two subscriptions and settings, dry run or not":
        accepted("edit", nas) && accepted("edit", { ...nas, dryRun: true }),
      "a managedBy batch adopts the user's profile, sign-in and setting": accepted("edit", {
        managedBy: "nas-config",
        batch: [
          { ref: { _tag: "profile", key: "hq" }, patch: { name: "HQ", adopt: true } },
          { ref: { _tag: "signin", site: "youtube" }, patch: { mode: "file", adopt: true } },
          {
            ref: { _tag: "setting", key: "route" },
            patch: { value: { _tag: "direct" }, adopt: true },
          },
        ],
      }),
      "every ownable record type is found by its owner": [
        "profile",
        "defaults",
        "setting",
        "signin",
        "add",
      ].every((t) => accepted("find", { of: where(t, { managedBy: ["nas-config"] }) })),
      "a report names each record its owner no longer declares, with that record's fix": report(
        [],
        [
          unmanaged({ _tag: "add", key: "chan-b" }, removeSub),
          unmanaged({ _tag: "setting", key: "load_limit" }, unsetSetting),
        ],
      ),
      "a record the user made is skipped user_made": report([
        skippedAs({ _tag: "profile", key: "hq" }, "user_made", { _tag: "profile", key: "hq" }),
      ]),
      "a create under a generated key is skipped generated_key": report([
        skippedAs({ _tag: "profile" }, "generated_key", where("profile", {})),
      ]),
    }),
  ).toEqual([]);
});

// Torrents and magnet links: choosing files first, and a seeding step that may
// run after its task is done, until a limit.
const magnet = { _tag: "link", url: "magnet:?xt=urn:btih:abc&dn=film" };
const seeding = {
  _tag: "task",
  ...env({ _tag: "task", id: "t1" }),
  name: magnet.url,
  spec: {},
  choicesReach: "task",
  readsProfile: "builtin.1080p",
  want: "go",
  input: magnet,
  add: "a1",
  item: { site: "bittorrent", id: "abc" },
  origin: [],
  state: { _tag: "done", ended: at },
  needsPerson: false,
  added: { at, client: "renderer" },
  epoch: 0,
  steps: [
    {
      id: "s-seed",
      kind: "seed",
      state: "running",
      outputs: [],
      resource: "upload",
      progress: { done: 1.2, total: 2, unit: "ratio" },
    },
  ],
  outputs: [{ output: "media", required: true, state: "delivered", files: ["/m/film.mkv"] }],
  resolved: {
    seedLimit: {
      value: { _tag: "ratio", ratio: 2 },
      layer: "add",
      source: "set",
      reason: { code: "layer", params: { layer: "add" }, message: "Set in add" },
    },
  },
};
const taskPatch = (patch: object) =>
  accepted("edit", { batch: [{ ref: { _tag: "task", id: "t1" }, revision: "r1", patch }] });
test("the contract can carry torrents and seeding without a breaking change", () => {
  expect(
    unmet({
      "a magnet is added asking which files, seeding to a ratio": accepted("add", {
        inputs: [magnet],
        choices: { files: "ask", seedLimit: { _tag: "ratio", ratio: 2 } },
      }),
      "a done task carries its running seed step, its progress a ratio": Result.isSuccess(
        decodeStrict(AnyRecord, seeding),
      ),
      "Stop seeding is an intent, so the seeding limit stays as the user set it":
        taskPatch({ stop: "seeding" }) && TaskW.intents.includes("stop"),
      "Seed again is Retry, and no seeding limit means now":
        taskPatch({ retry: true }) && !taskPatch({ choices: { seedLimit: "now" } }),
      "what seeds now is found by its running step": accepted("find", {
        of: where("task", { step: ["seed"] }),
      }),
      "a seeding problem is a code, never text":
        Result.isSuccess(
          decodeStrict(Notice, {
            ...notice("seeding", { problem: "port_closed" }),
            cause: "network",
          }),
        ) &&
        Result.isFailure(
          decodeStrict(Notice, {
            ...notice("seeding", { problem: "Port 51413 is closed" }),
            cause: "network",
          }),
        ),
      "removing a seeding result says it stopped seeding": Result.isSuccess(
        decodeStrict(Notice, { ...notice("seeding_stopped", {}), cause: "want" }),
      ),
    }),
  ).toEqual([]);
});

// A task's state is one object carrying only its own fields, so a
// done task with a failure, a failed one without, or an unended one with an
// end time never reaches a client.
const gone = {
  code: "gone",
  params: { site: "fake.test" },
  message: "Removed at its site",
  cause: "site",
  movedBy: "person",
  at,
  actions: [],
};
const inState = (state: object) => decodeStrict(AnyRecord, { ...seeding, state });
check(
  "a task's state carries an end once ended and a failure only when failed",
  Result.isSuccess(inState({ _tag: "done", ended: at })) &&
    Result.isSuccess(inState({ _tag: "failed", ended: at, failure: gone })) &&
    Result.isSuccess(inState({ _tag: "queued" })) &&
    Result.isFailure(inState({ _tag: "done", ended: at, failure: gone })) &&
    Result.isFailure(inState({ _tag: "failed", ended: at })) &&
    Result.isFailure(inState({ _tag: "cancelled" })) &&
    Result.isFailure(inState({ _tag: "active", ended: at })) &&
    Result.isFailure(inState({ _tag: "queued", failure: gone })),
);

// Live recordings, which pause like any task and end when their stream or
// their recording end does.
const live = { _tag: "link", url: "https://www.youtube.com/watch?v=LIVE1" };
test("the contract can carry live recordings without a breaking change", () => {
  expect(
    unmet({
      "a live stream is added ending at a time": accepted("add", {
        inputs: [live],
        choices: { liveEnd: "2026-11-05T12:00:00Z" },
      }),
      "End recording is an intent, so `now` is no recording end":
        taskPatch({ stop: "recording" }) && !taskPatch({ choices: { liveEnd: "now" } }),
      "live recordings are found, and a task says it is one":
        accepted("find", { of: where("task", { live: true }) }) &&
        Result.isSuccess(
          decodeStrict(AnyRecord, {
            ...taskNewer,
            spec: {},
            state: { _tag: "active" },
            steps: [],
            resolved: {},
            live: "live",
          }),
        ),
    }),
  ).toEqual([]);
});

// The phone web app: a paired device is a device record, and its client
// offers the update the core has (ARCHITECTURE.md, Contract and handshake).
const created = (ref: object) =>
  report([
    {
      ref,
      outcome: "created",
      created: { _tag: "profile", key: "p9" },
      changed: [],
      skipped: [],
      reach: reach0,
      notices: [],
    },
  ]);
const hello = {
  _tag: "hello",
  versions: { app: "1.2.0", contract: 1 },
  capabilities: [],
  daemon: { startId: "s", pid: 10, startedAt: at },
  state: { code: "ready", message: "Ready" },
};
const withOffer = Schema.decodeUnknownSync(DaemonFrame)({
  ...hello,
  update: { version: "1.3.0", how: { code: "through_core", message: "Arroxy updates itself" } },
}) as { readonly update?: { readonly version: string } };
test("the contract can carry paired devices without a breaking change", () => {
  expect(
    unmet({
      "pairing creates a device under a generated key, and the phone finds its own":
        accepted("edit", { batch: [{ ref: { _tag: "device" }, patch: { name: "Pixel" } }] }) &&
        accepted("find", { of: where("device", { thisSession: true }) }),
      "an edit report names whatever ref its item named, a generated key or a set included": [
        { _tag: "profile" },
        { _tag: "device" },
        { _tag: "defaults" },
        { _tag: "setting", key: "load_limit" },
        where("profile", { builtIn: true }),
      ].every(created),
      "the daemon's hello carries the update it has available":
        withOffer.update?.version === "1.3.0",
    }),
  ).toEqual([]);
});

// The media library and subscriptions: the core serves the library view by
// each library type's levels and a list's completeness, which no client
// works out (ARCHITECTURE.md, Library types).
const show = { site: "youtube", id: "PLshow" };
const kept = (counts: boolean | undefined, result: string) => ({
  _tag: "kept",
  walk: { task: "lt", epoch: 2 },
  check: true,
  at,
  task: { _tag: "task", id: "t1" },
  kind: "video",
  parts: ["v", "a"],
  result,
  counts,
});
const entryRec = (d: object) => ({
  _tag: "entry",
  ...env({ _tag: "entry", list: show, at: { id: "e1" } }),
  list: show,
  numbers: { site: "1", place: 1 },
  leadsTo: { site: "youtube", id: "v1" },
  isList: false,
  catalog: { show: "S", season: 1, episode: 1 },
  reached: true,
  decisions: [{ add: "sub-show", decision: d }],
  gone: false,
});
// An answer that lists tasks carries their wait and never their
// question, and an entry's view of its task neither, so no client looks
// for them there.
const askingWait = questionTask.state.wait;
const addedWith = (state: object) =>
  decodeStrict(AddReport, {
    outcome: "created",
    add: { _tag: "add", key: "a1" },
    tasks: [{ ref: { _tag: "task", id: "t1" }, input: 0, state }],
    skipped: [],
    notices: [],
  });
const entryWith = (taskState: object) =>
  decodeStrict(AnyRecord, entryRec({ ...kept(true, "present"), taskState }));
check(
  "an add's tasks carry their wait and never their question, and an entry's task neither",
  Result.isSuccess(addedWith({ _tag: "queued", wait: askingWait })) &&
    Result.isFailure(
      addedWith({ _tag: "queued", wait: askingWait, question: questionTask.state.question }),
    ) &&
    Result.isSuccess(entryWith({ _tag: "active" })) &&
    Result.isFailure(entryWith({ _tag: "active", wait: askingWait })),
);
const levelsPage = {
  _tag: "groups",
  groups: [
    {
      key: {},
      levels: {
        libraryType: "shows",
        levels: [
          { level: "show", value: "S" },
          { level: "season", value: 1 },
        ],
      },
      count: 9,
      of: where("result", {}),
    },
  ],
};
test("the contract can carry the library view and a show's completeness without a breaking change", () => {
  expect(
    unmet({
      "a season's completeness is a count grouped by catalog field":
        accepted("find", {
          of: where("entry", { list: [show], add: ["sub-show"], decision: ["kept"] }),
          groupBy: ["catalog.season", "counts"],
        }) &&
        accepted("find", {
          of: where("entry", { list: [show], catalog: { season: 2 }, counts: false }),
        }) &&
        accepted("find", {
          of: where("entry", { list: [show] }),
          groupBy: ["catalog.season", "taskRemoved"],
        }),
      "a kept decision always says whether it counts, a deleted result's included":
        Result.isSuccess(decodeStrict(AnyRecord, entryRec(kept(true, "deleted")))) &&
        Result.isFailure(decodeStrict(AnyRecord, entryRec(kept(undefined, "deleted")))),
      "groups by levels carry the library type and its levels in order":
        Result.isSuccess(decodeStrict(FindPage, levelsPage)) &&
        Result.isFailure(
          decodeStrict(FindPage, {
            ...levelsPage,
            groups: [{ ...levelsPage.groups[0]!, levels: { levels: ["S", 1] } }],
          }),
        ),
    }),
  ).toEqual([]);
});

// ---- A writable record's spec is exactly its patch less its intents.

const writables = {
  task: TaskW,
  add: AddW,
  queue: QueueW,
  profile: ProfileW,
  defaults: DefaultsW,
  typeDefaults: TypeDefaultsW,
  signin: SignInW,
  device: DeviceW,
  ...SettingW,
};
for (const [name, w] of Object.entries(writables)) {
  const spec = Object.keys(w.spec.strict.fields).sort();
  const patch = Object.keys(w.patch.strict.fields).sort();
  const intents = [...w.intents].sort();
  const less = patch.filter((k) => !intents.includes(k as never));
  check(
    `${name}: spec = patch less intents`,
    same(spec, less) && intents.every((i) => !spec.includes(i)),
    { spec, patch, intents },
  );
}

// ---- The served schema.

const doc = served();
const schema = doc.jsonSchema as {
  readonly $schema?: string;
  readonly $defs: { readonly [k: string]: unknown };
};
const text = JSON.stringify(schema);
const refs = new Set<string>();
// Every closed value in the served schema, with the description beside it.
const enums: Array<{
  readonly path: string;
  readonly values: ReadonlyArray<unknown>;
  readonly described: { readonly [value: string]: string } | undefined;
}> = [];
const walk = (n: unknown, path: string): void => {
  if (typeof n !== "object" || n === null) return;
  const r = (n as { readonly $ref?: unknown }).$ref;
  if (typeof r === "string") refs.add(r);
  const values = (n as { readonly enum?: unknown }).enum;
  if (Array.isArray(values))
    enums.push({
      path,
      values,
      described: (n as { readonly "x-values"?: { readonly [value: string]: string } })["x-values"],
    });
  Object.entries(n).forEach(([k, v]) => walk(v, `${path}/${k}`));
};
walk(schema, "");
const resolve = (ref: string) =>
  ref
    .replace(/^#\//, "")
    .split("/")
    .reduce<unknown>(
      (o, k) =>
        typeof o === "object" && o !== null
          ? (o as { readonly [k: string]: unknown })[k.replace(/~1/g, "/").replace(/~0/g, "~")]
          : undefined,
      schema,
    );
const dangling = [...refs].filter((r) => resolve(r) === undefined);
check(
  "the served document names its dialect and holds $defs",
  schema.$schema === "https://json-schema.org/draft/2020-12/schema" &&
    typeof schema.$defs === "object",
);
check(
  `every $ref resolves (${refs.size} distinct)`,
  refs.size > 0 && dangling.length === 0,
  dangling,
);
const defs = Object.keys(schema.$defs);
const copies = defs.filter((d) => /_\d+$/.test(d));
check("no identified schema is defined twice", copies.length === 0, copies);
// A schema that grows with the number of choices, such as a coded thing
// left unnamed inside each one, reached 22 MB: the whole served document
// stays small enough for one frame.
check(
  "the served document stays under 2 MB",
  JSON.stringify(served()).length < 2_000_000,
  JSON.stringify(served()).length,
);
for (const id of [
  "Kind",
  "LibraryType",
  "Stamp",
  "Progress",
  "TaskWhere",
  "EntryWhere",
  "Layer",
  "ProfileLayer",
  "TypeLayer",
  "Ref",
  "TaskState",
]) {
  check(
    `${id} is defined once and referred to`,
    defs.includes(id) && text.includes(`"#/$defs/${id}"`),
  );
}
const kind = (schema.$defs["Layer"] as { readonly properties: { readonly [k: string]: unknown } })
  .properties["kind"];
check(
  "a choice's description sits on its key, beside a ref to the shared schema",
  JSON.stringify(kind).includes('"#/$defs/Kind"') && JSON.stringify(kind).includes("description"),
  kind,
);
const servedMethods = Object.keys(
  (schema as { readonly properties?: { readonly methods?: { readonly properties?: object } } })
    .properties?.methods?.properties ?? {},
);
check(
  "the served schema covers the eight calls and no other",
  same(servedMethods.toSorted(), ["add", "edit", "find", "get", "plan", "remove", "wait", "watch"]),
  servedMethods,
);
// Each code of every catalog table, as an agent with no docs reads it from
// the core: its message, its parameters' names and, for a caused code, its cause.
const unserved = Object.entries(catalog).flatMap(([kind, table]) =>
  Object.entries(
    table as {
      readonly [code: string]: {
        readonly message: string;
        readonly params: object;
        readonly cause?: string;
      };
    },
  ).flatMap(([code, entry]) => {
    const info = doc.codes.find((c) => c.kind === kind && c.code === code) as
      | {
          readonly message: string;
          readonly cause?: string;
          readonly params: { readonly properties?: object };
        }
      | undefined;
    const ok =
      info !== undefined &&
      entry.message !== "" &&
      info.message === entry.message &&
      same(
        Object.keys(info.params.properties ?? {}).toSorted(),
        Object.keys(entry.params).toSorted(),
      ) &&
      info.cause === entry.cause;
    return ok ? [] : [`${kind}.${code}`];
  }),
);
check("every code is served with its message and parameters", unserved.length === 0, unserved);
check(
  "a wait held by a hold has a code of its own",
  doc.codes.some((c) => c.kind === "wait" && c.code === "held"),
);
check(
  "no cause is the vague `app`",
  !doc.codes.some((c) => (c as { readonly cause?: string }).cause === "app"),
);
// A client meets a value it doesn't know with only the served codes to name
// it, so every closed value in the schema is described there, and a `_tag`
// as a tag.
const unnamed = enums.flatMap(({ path, values, described }) =>
  values
    .map(String)
    .filter((v) => {
      const message = described?.[v];
      const isTag = path.endsWith("/properties/_tag");
      return (
        message === undefined ||
        message === "" ||
        !doc.codes.some(
          (c) => c.code === v && c.message === message && (!isTag || c.kind === "tag"),
        )
      );
    })
    .map((v) => `${path}: ${v}`),
);
check(
  "every enum value and tag is served with its message",
  enums.length > 0 && unnamed.length === 0,
  unnamed.slice(0, 10),
);
// A newer core's catalog names a value this client doesn't know; the client
// shows that message for the task's state it read as unknown.
const newerCodes = [
  ...doc.codes,
  { kind: "value", enum: "StepState", code: "throttled", message: "Slowed by the site" },
  { kind: "tag", code: "seeding", message: "Seeding after done" },
];
check(
  "a client shows an unknown value's or state's served message",
  tRead?._tag === "task" &&
    messageFor(newerCodes, "value", tRead.steps[0]!.state, "StepState") === "Slowed by the site" &&
    tRead.state._tag === "unknown" &&
    messageFor(newerCodes, "tag", tRead.state.tag) === "Seeding after done",
);

// ---- The handshake is frozen apart from the contract.

const fs = (await import("node:fs" as string)) as { readFileSync(p: object, e: "utf8"): string };
const hs = fs.readFileSync(
  new URL("../src/handshake.ts", (import.meta as unknown as { readonly url: string }).url),
  "utf8",
);
check(
  "handshake.ts imports nothing from the contract",
  [...hs.matchAll(/from "([^"]+)"/g)].every((m) => m[1] === "effect"),
);

// The proof and the frame bytes are frozen with the frames: any newer client
// must prove itself to any older daemon (proof.ts).
const proof = await import("../src/proof.ts");
const sevens = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
check(
  "the daemon's token_hmac proof is HMAC-SHA256 over the role and both nonces",
  (await proof.proofMac(sevens, "daemon", "cn", "dn")) ===
    "D3Qz/zZB5Mu+ylN6T2NGjWH25MtYotunemqHnN7mGDQ=",
);
check(
  "the client's proof differs from the daemon's over the same nonces",
  (await proof.proofMac(sevens, "client", "cn", "dn")) ===
    "gaeAZKzeiP9XeMpcMbB3hETVKI1zEiopdVgHKDEwlKc=",
);
check(
  "a frame is one line of JSON",
  proof.encodeFrame({ _tag: "challenge", nonce: "cn", kinds: ["token_hmac"] }) ===
    '{"_tag":"challenge","nonce":"cn","kinds":["token_hmac"]}\n',
);
const handshake = await import("../src/handshake.ts");
check(
  "a failed lifecycle line whose reason isn't a boot failure reads as no line",
  handshake.readLifecycle('{"event":"failed","reason":"start_failed","cause":"in use"}') ===
    undefined,
);
const lr = proof.lineReader();
lr.push(Uint8Array.from("a\nb\npar", (c) => c.charCodeAt(0)));
check(
  "a line reader hands on every byte it wasn't asked for, whole lines included",
  (await lr.next()) === "a" && String.fromCharCode(...lr.rest()) === "b\npar",
);
const pf = fs.readFileSync(
  new URL("../src/proof.ts", (import.meta as unknown as { readonly url: string }).url),
  "utf8",
);
check("proof.ts imports nothing", [...pf.matchAll(/from "([^"]+)"/g)].length === 0);

test.each(proofs)("%s", (_, ok, detail) => {
  expect(ok, detail === undefined ? undefined : JSON.stringify(detail, null, 2)).toBe(true);
});
