// What a browser extension's session may ask of the core and see of its
// answers (ARCHITECTURE.md, Security, "The browser extension does only what
// is named").  The front asks here on the way in and on the way out.
//
// Callers can rely on:
// - **What isn't named is refused.**  A call, or a key at any depth, that
//   `asks` doesn't name refuses the whole call as `not_for_extensions` at its
//   path, so a field a later contract adds is closed until it is named here.
// - **What isn't named isn't sent.**  An answer keeps the fields `shows` names:
//   no path, no message (a code's own words may hold a path), and no action's
//   call, only that it is offered.
// - **It sees its own downloads alone:** every set of tasks is the extension's,
//   whatever the call says, and a task another client added reads as absent.
// - **Of the person's own settings it reads one:** the quick profiles they chose
//   on the device its session is, and nothing where they chose none.  It names no
//   device, so it can ask for no other's, and changes none.
// - **Of a sign-in it pushes one site's cookies and reads what became of them**
//   (`pushes`; the contract's `ExtensionSignIn`), never whether another source
//   signs the site in, but where the person is asked about that one.
// - **A press names an action, never a change.**  The front finds that very
//   action on the record as it stands and sends the call the core composed.
// - **No link leads to this computer or its network,** but from a page that
//   stands on that same host; the front refuses one whose public name leads
//   there (`namesOf`), whatever its page.
// - **A download of the browser's own comes over as it is** (`AddFacts.tookOver`):
//   the gate has it kept as its site serves it, since a browser would, and a
//   profile of the person's may make something else of a video.  It is a
//   look-up of one link with what the browser says of its file, or nothing.

import * as util from "node:util";
import { forward } from "@arroxy/contract/decode";
import type { PressEdit } from "@arroxy/contract/extension";
import { isLocalHost } from "@arroxy/os/localAddress";
import { isExtension } from "./clientKind.ts";
import type { Speaks } from "./extensionSignIns.ts";
import { isObj, type Keys, named, type Obj, type Path, unnamed } from "./namedKeys.ts";
import type { ExtensionAsks, PlacePush } from "./signins.ts";
import type { Micros } from "./time.ts";

/** Why a call is refused: the path of what isn't the extension's to send. */
export interface NotMay {
  readonly path: Path;
}

/**
 * How many downloads a call the extension sent makes at the least, none for one that
 * makes none: an add its links' number, since of a list it takes only what the
 * person picks, and a press that answers a question one, since a yes bounds
 * what it takes (`LARGEST_YES`).  What the front holds to the limits below.
 */
export const makesOf = (method: string, payload: unknown): number | undefined => {
  if (!isObj(payload)) return undefined;
  const first = (v: unknown) => (Array.isArray(v) && isObj(v[0]) ? v[0] : undefined);
  if (method === "add") return Array.isArray(payload["inputs"]) ? payload["inputs"].length : 0;
  const patch = method === "edit" ? first(payload["batch"])?.["patch"] : undefined;
  const press = isObj(patch) ? patch["press"] : undefined;
  return isObj(press) && (press["code"] === "answer" || press["code"] === "accept") ? 1 : undefined;
};

/** The download a call pauses since the browser goes on with its own, and why. */
export const browserGoesOn = (
  method: string,
  payload: unknown,
): { readonly task: string; readonly why: string } | undefined => {
  if (method !== "edit") return undefined;
  const [item] = (payload as PressEdit).batch;
  const why = item?.patch.press.browserGoesOn;
  return item === undefined || why === undefined ? undefined : { task: item.ref.id, why };
};

/** The most links one add or plan takes. */
export const MOST_LINKS = 500;
/** The largest known size a yes from the extension covers; a larger one is answered in the app. */
export const LARGEST_YES = 5_000;
/**
 * How much of what it added may wait, and how much it may have added within
 * `LATELY`, each list's entries counted, before it adds more: far past what a
 * person presses, and what bounds a disk a changed extension could fill.
 */
export const MOST_WAITING = 10_000;
export const MOST_LATELY = 2_000;
export const LATELY: Micros = 60_000_000;

const link: Keys = { _tag: true, url: true };
// `*` is `ask`, as a look-up's: the schema takes no other value of it.
const choices: Keys = {
  "*": true,
  itemOrList: true,
  "section.range": true,
  "extras.subtitles": true,
};
const page: Keys = { after: true, limit: true };
const tasksOf: Keys = { _tag: true, where: { ids: true, state: true, add: true } };
const listedOf: Keys = { _tag: true, where: { walk: { task: true, epoch: true } } };
const asks: { readonly [method: string]: Keys } = {
  // Which keys a draft of each kind takes: `draftKeys`.
  plan: { of: true, light: true },
  add: {
    key: true,
    inputs: link,
    profile: true,
    choices,
    facts: {
      page: true,
      oneVideo: true,
      lookUp: true,
      privately: true,
      tookOver: true,
      browserFile: { size: true, ending: true },
      place: true,
      life: true,
      order: true,
    },
    page: { limit: true },
    again: true,
  },
  get: { ref: { _tag: true, id: true, site: true } },
  // Which keys a set of each type takes: `setKeys`.
  find: { of: true, page },
  watch: { of: true, cursor: true },
  edit: {
    batch: {
      ref: { _tag: true, id: true },
      revision: true,
      patch: {
        press: {
          code: true,
          params: true,
          browserGoesOn: true,
          slots: true,
          place: true,
          life: true,
          order: true,
        },
      },
    },
  },
};

// The keys of each draft it may have planned: links, an add, or, for what its
// menu says of each profile, a download of its own under another profile.
const addKeys: Keys = { _tag: true, inputs: link, profile: true, choices, facts: { page: true } };
const draftKeys: { readonly [tag: string]: Keys } = {
  links: addKeys,
  add: addKeys,
  edit: {
    _tag: true,
    batch: { ref: { _tag: true, id: true }, revision: true, patch: { profile: true } },
  },
};
/** The most profiles one plan judges a download under. */
export const MOST_PROFILES = 200;

/** The record types a call may name; the schema settles the rest of each shape. */
const types: { readonly [method: string]: ReadonlyArray<string> } = {
  get: ["task", "signin", "device"],
  find: ["task", "listed", "profile", "profile_group", "signin"],
  watch: ["task", "listed", "profile", "profile_group", "signin"],
  edit: ["task"],
};
// The keys of each set it may name.
const setKeys: { readonly [type: string]: Keys } = {
  task: tasksOf,
  listed: listedOf,
  profile: { _tag: true, where: {} },
  profile_group: { _tag: true, where: {} },
  signin: { _tag: true, where: { ids: true, places: true, life: true, order: true } },
};

/** What a press may do, and whether doing it may delete what was downloaded so far. */
const presses: { readonly [code: string]: { readonly deletes?: true } } = {
  pause: {},
  resume: {},
  try_now: {},
  retry: {},
  new_link: {},
  open_file: {},
  show_folder: {},
  // Of a question, where the entries of a list are picked.
  answer: {},
  accept: {},
  discard: { deletes: true },
  list_more: {},
  list_all: {},
  stop_listing: {},
  list_again: {},
  cancel: { deletes: true },
  // The two answers to a question about the person's sign-in (`asksFirst`).
  try_with_account: {},
  try_without_account: {},
};

const ref: Keys = { _tag: true, id: true, key: true, walk: true, entry: true, site: true };
const trouble: { readonly [k: string]: Keys } = {
  _tag: true,
  code: true,
  // Of a question about the person's sign-in, what it is about too.
  params: {
    site: true,
    tool: true,
    why: true,
    because: true,
    source: true,
    page: true,
    account: true,
  },
  until: true,
};
const progress: Keys = { done: true, total: true, unit: true, rate: true, eta: true };
// Why it isn't moving: with `steps` and `going`, what every client reads a
// download's state from (client, statusOf.ts).
const wait: Keys = {
  _tag: true,
  by: true,
  position: true,
  ahead: true,
  site: true,
  since: true,
  hold: { ...trouble, movedBy: true, progress },
};
const action: Keys = {
  code: true,
  params: { site: true },
  confirm: true,
  size: true,
  slots: { need: true },
};
const state: Keys = {
  _tag: true,
  ended: true,
  failure: trouble,
  wait,
  // What it asks of a list's entries, or which kind it has no part of; that it
  // asks anything else shows only as a prompt with nothing in it.  The app
  // answers all but the first.
  question: {
    step: true,
    pending: true,
    opened: true,
    prompts: {
      _tag: true,
      list: { kind: true, entryWord: true, title: true, newestFirst: true, changes: true },
      listed: true,
      had: true,
      total: true,
      more: true,
      listing: true,
      preselectsRest: true,
      preselectsRestUpTo: true,
      looked: true,
      failed: { code: true },
      howMany: true,
      // Of a kind the link has no part of, which the extension names.
      why: { code: true, params: { kind: true } },
    },
    answer: action,
    actions: action,
  },
};
// What a record shows, by its type.
const shared: Keys = { _tag: true, ref, revision: true };
const profile: Keys = {
  ...shared,
  spec: { name: true, icon: true },
  builtIn: true,
  icon: true,
  order: true,
  group: true,
  state: true,
};
const records: { readonly [type: string]: Keys } = {
  task: {
    ...shared,
    actions: action,
    want: true,
    input: link,
    add: true,
    site: true,
    kind: true,
    state,
    needsPerson: true,
    section: true,
    downloads: { done: true, total: true, section: true },
    trouble: { of: true, code: true },
    going: { count: true },
    steps: { id: true, kind: true, op: true, state: true, progress, hold: trouble, again: trouble },
    size: true,
    name: true,
    privately: true,
    summary: { link: true, title: true, by: true, duration: true, size: true },
    tookOver: true,
  },
  listed: {
    ...shared,
    position: true,
    isList: true,
    title: true,
    by: true,
    duration: true,
    probing: true,
    result: true,
    had: true,
    out: { code: true },
    preselected: true,
  },
  profile,
  profile_group: profile,
  // None where the person chose none: what Arroxy ships is no choice of theirs.
  device: { _tag: true, spec: { quickProfiles: true } },
  // The contract's `ExtensionSignIn`, which the front puts in its record's place.
  signin: {
    _tag: true,
    ref,
    domains: true,
    unsure: true,
    state: true,
    was: true,
    twin: true,
    wanted: true,
  },
};
const skipped: Keys = {
  code: true,
  params: { site: true, why: true },
  path: true,
  count: true,
  copy: ref,
};
const task: Keys = { ref, input: true, state };
const shows: { readonly [method: string]: Keys } = {
  plan: {
    inputs: {
      input: link,
      cleaned: true,
      site: true,
      taken: true,
      names: true,
      list: { kind: true, entryWord: true },
      ignored: { code: true },
      repeatOf: true,
      unclaimed: true,
      verdict: { _tag: true, task: true },
    },
    planned: {
      line: { profile: true },
      offer: true,
      size: { bytes: true, estimate: true, partial: true, another: true },
      lacks: true,
    },
  },
  add: {
    outcome: true,
    add: ref,
    revision: true,
    tasks: task,
    made: { count: true },
    skipped,
  },
  // Their records are cut by type before (`ownRecord`).
  find: { _tag: true, records: true, next: true, total: true },
  watch: { _tag: true, cursor: true, view: true, record: true, ref, total: true },
  edit: { dryRun: true, results: { ref, revision: true, outcome: true, skipped } },
};

// A name the extension made: random and short, so that it says nothing.
const isName = (x: unknown): x is string => typeof x === "string" && /^[\w.-]{16,128}$/.test(x);
// Where a call that names places says which browser it is from: an add's facts,
// a set of sign-ins' `where`, a press or a push.
const speakerOf = (method: string, payload: unknown): readonly [Path, Obj] | undefined => {
  if (!isObj(payload)) return undefined;
  const its = (at: Path, x: unknown): readonly [Path, Obj] | undefined =>
    isObj(x) && (x["place"] !== undefined || x["places"] !== undefined) ? [at, x] : undefined;
  if (method === "add") return its(["facts"], payload["facts"]);
  const of = payload["of"];
  if (isObj(of)) return of["_tag"] === "signin" ? its(["of", "where"], of["where"]) : undefined;
  const item = Array.isArray(payload["batch"]) ? payload["batch"][0] : undefined;
  const patch = isObj(item) ? item["patch"] : undefined;
  if (!isObj(patch)) return undefined;
  return (
    its(["batch", 0, "patch", "push"], patch["push"]) ??
    its(["batch", 0, "patch", "press"], patch["press"])
  );
};
/** What a call says of the browser it is from (the contract's `ExtensionSpeaks`); none where it names no place. */
export const speaksOf = (method: string, payload: unknown): Speaks | undefined => {
  const its = speakerOf(method, payload)?.[1];
  if (its === undefined) return undefined;
  const { place, places = [place], life, order } = its;
  return Array.isArray(places) &&
    places.every(isName) &&
    (life === undefined || isName(life)) &&
    Number.isSafeInteger(order) &&
    Number(order) >= 0
    ? { places, ...(life === undefined ? {} : { life }), order: Number(order) }
    : undefined;
};

const hostOf = (url: unknown): string | undefined => {
  const u = typeof url === "string" ? URL.parse(url) : null;
  return u !== null && /^https?:$/.test(u.protocol) ? u.hostname : undefined;
};

/** Whether a link may be asked for from a page: a web link, and none to this computer's network from elsewhere. */
export const linkMay = (url: unknown, from?: unknown): boolean => {
  const host = hostOf(url);
  return host !== undefined && (!isLocalHost(host) || hostOf(from) === host);
};

/**
 * The public names an add or an edit as `asked` and `pressed` give it would
 * reach, each once, for the front to refuse one that leads to this computer's
 * network.
 */
export const namesOf = (links: ReadonlyArray<unknown>): ReadonlyMap<string, string> => {
  const names = new Map<string, string>();
  for (const url of links) {
    const host = hostOf(url);
    if (host !== undefined && !isLocalHost(host)) names.set(host, String(url));
  }
  return names;
};

/** Whether a call reads the session's own device, which it can't name: the front does (`asked`). */
export const asksDevice = (method: string, payload: Obj): boolean =>
  method === "get" && isObj(payload["ref"]) && payload["ref"]["_tag"] === "device";

/**
 * The call as the core is to take it from the extension, or what in it isn't
 * the extension's to send.
 */
export const asked = (
  method: string,
  payload: unknown,
): { readonly payload: Obj } | { readonly not: NotMay } => {
  const keys = Object.hasOwn(asks, method) ? asks[method]! : undefined;
  if (keys === undefined) return { not: { path: [] } };
  const bad = unnamed(payload, keys, []);
  if (bad !== undefined) return { not: { path: bad } };
  if (!isObj(payload)) return { payload: {} };
  // A place counts only with the browser's own word of who says it, and when.
  const speaker = speakerOf(method, payload);
  if (speaker !== undefined && speaksOf(method, payload) === undefined)
    return { not: { path: speaker[0] } };
  const inputs = (v: unknown, path: Path, from?: unknown): Path | undefined => {
    if (!Array.isArray(v)) return undefined;
    if (v.length > MOST_LINKS) return path;
    const n = v.findIndex((i) => !isObj(i) || i["_tag"] !== "link" || !linkMay(i["url"], from));
    return n < 0 ? undefined : [...path, n];
  };
  if (method === "plan" || method === "add") {
    const of = method === "plan" ? payload["of"] : payload;
    if (method === "plan" && isObj(of)) {
      const tag = String(of["_tag"]);
      if (!Object.hasOwn(draftKeys, tag)) return { not: { path: ["of", "_tag"] } };
      const inDraft = unnamed(of, draftKeys[tag]!, ["of"]);
      if (inDraft !== undefined) return { not: { path: inDraft } };
      if (tag === "edit") {
        const batch = Array.isArray(of["batch"]) ? of["batch"] : [];
        if (batch.length > MOST_PROFILES) return { not: { path: ["of", "batch"] } };
        const n = batch.findIndex(
          (i) => !isObj(i) || !isObj(i["ref"]) || i["ref"]["_tag"] !== "task",
        );
        return n < 0 ? { payload } : { not: { path: ["of", "batch", n, "ref", "_tag"] } };
      }
    }
    const facts = isObj(of) ? of["facts"] : undefined;
    // A second copy is one link's, and never a button's in a page.
    if (
      payload["again"] === true &&
      ((Array.isArray(payload["inputs"]) && payload["inputs"].length > 1) ||
        (isObj(facts) && facts["oneVideo"] === true))
    )
      return { not: { path: ["again"] } };
    const at = isObj(of)
      ? inputs(
          of["inputs"],
          method === "plan" ? ["of", "inputs"] : ["inputs"],
          isObj(facts) ? facts["page"] : undefined,
        )
      : undefined;
    if (at !== undefined) return { not: { path: at } };
    if (method === "plan" || !isObj(facts)) return { payload };
    // The front's alone to read (`speaksOf`).
    const { life: _, order: __, ...rest } = facts;
    const its = { ...payload, facts: rest };
    if (facts["tookOver"] === undefined)
      return facts["browserFile"] === undefined
        ? { payload: its }
        : { not: { path: ["facts", "browserFile"] } };
    // Only looked up until the core has said that it is the browser's file.
    if (
      facts["lookUp"] !== true ||
      !isObj(facts["browserFile"]) ||
      !Array.isArray(payload["inputs"]) ||
      payload["inputs"].length !== 1
    )
      return { not: { path: ["facts", "tookOver"] } };
    const own = isObj(payload["choices"]) ? payload["choices"] : {};
    return { payload: { ...its, choices: { ...own, kind: "as_served" } } };
  }
  const named: ReadonlyArray<readonly [Path, unknown]> =
    method === "edit"
      ? (Array.isArray(payload["batch"]) ? payload["batch"] : []).map((i, n) => [
          ["batch", n, "ref"],
          isObj(i) ? i["ref"] : undefined,
        ])
      : [[[method === "get" ? "ref" : "of"], payload[method === "get" ? "ref" : "of"]]];
  for (const [path, r] of named)
    if (!isObj(r) || !types[method]!.includes(String(r["_tag"])))
      return { not: { path: [...path, "_tag"] } };
  if (asksDevice(method, payload)) {
    const other = unnamed(payload["ref"], { _tag: true }, ["ref"]);
    return other === undefined ? { payload } : { not: { path: other } };
  }
  const of = payload["of"];
  if (!isObj(of)) return { payload };
  const inSet = unnamed(of, setKeys[String(of["_tag"])]!, ["of"]);
  if (inSet !== undefined) return { not: { path: inSet } };
  // Sites it names, never the list of those the person set.
  if (of["_tag"] === "signin") {
    const { ids } = isObj(of["where"]) ? of["where"] : {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MOST_LINKS)
      return { not: { path: ["of", "where", "ids"] } };
    // The places are the front's to read (`signInsOf`): no other client has any.
    return { payload: { ...payload, of: { ...of, where: { ids } } } };
  }
  if (of["_tag"] !== "task") return { payload };
  const where = isObj(of["where"]) ? of["where"] : {};
  return { payload: { ...payload, of: { ...of, where: { ...where, client: ["extension"] } } } };
};

/**
 * The downloads a call as `asked` reads through another thing, each with where
 * it is named, which the front finds to be the extension's first: the one
 * whose list a set of entries is of, and those planned under another profile.
 */
export const readsOf = (payload: Obj): ReadonlyArray<readonly [id: unknown, at: Path]> => {
  const of = payload["of"];
  if (isObj(of) && of["_tag"] === "edit") {
    const seen = new Map<unknown, Path>();
    for (const [n, i] of ((of["batch"] as ReadonlyArray<Obj> | undefined) ?? []).entries()) {
      const id = (i["ref"] as Obj)["id"];
      if (!seen.has(id)) seen.set(id, ["of", "batch", n, "ref"]);
    }
    return [...seen];
  }
  const where = isObj(of) && of["_tag"] === "listed" ? of["where"] : undefined;
  const walk = isObj(where) ? where["walk"] : undefined;
  return isObj(walk) ? [[walk["task"], ["of", "where", "walk", "task"]]] : [];
};

/** What a call about sign-ins says of the extension: the sites, its places and its life. */
export const signInsOf = (payload: unknown): ExtensionAsks => {
  const of = isObj(payload) ? payload["of"] : undefined;
  const where = isObj(of) && of["_tag"] === "signin" && isObj(of["where"]) ? of["where"] : {};
  const { ids } = where;
  const { places, life } = speaksOf("find", payload) ?? { places: [] };
  return {
    ids: Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [],
    places,
    ...(life === undefined ? {} : { life }),
  };
};

/** Whether the extension added the task of this record. */
export const isIts = (task: Obj): boolean =>
  isObj(task["added"]) && isExtension(String(task["added"]["client"]));

// The sign-in `record` asks the person about before it is used, if it does, as
// its window shows it; a yes to the risk of a closed site is given in the app.
type Asked = { readonly site: string; readonly source: unknown; readonly account: unknown };
const asksFirst = (record: Obj): Asked | undefined => {
  const state = record["state"];
  const wait = isObj(state) ? state["wait"] : undefined;
  const hold = isObj(wait) ? wait["hold"] : undefined;
  const params = isObj(hold) ? hold["params"] : undefined;
  if (!isObj(params) || params["why"] !== "ask_first") return undefined;
  const { site, source, account } = params;
  return { site: String(site), source, account };
};
// An action as the extension is offered it by `record`: one it may press, that
// can be pressed now.
const offered = (a: unknown, record: Obj): a is Obj =>
  isObj(a) &&
  Object.hasOwn(presses, String(a["code"])) &&
  (a["code"] !== "try_with_account" || asksFirst(record) !== undefined) &&
  a["unavailable"] === undefined &&
  a["refused"] === undefined;

// The question of a record, if it asks one.
const questionOf = (record: Obj): Obj | undefined => {
  const state = record["state"];
  const question = isObj(state) ? state["question"] : undefined;
  return isObj(question) ? question : undefined;
};
const offeredOf = (r: Obj, record: Obj = r) =>
  Array.isArray(r["actions"]) ? { actions: r["actions"].filter((a) => offered(a, record)) } : {};

// A record as the extension is sent it: only that it is there, of a type it never reads.
const ownRecord = (r: unknown): unknown => {
  if (!isObj(r)) return undefined;
  const type = String(r["_tag"]);
  const question = questionOf(r);
  const state =
    question === undefined
      ? {}
      : { state: { ...(r["state"] as Obj), question: { ...question, ...offeredOf(question, r) } } };
  return named(
    { ...r, ...offeredOf(r), ...state },
    Object.hasOwn(records, type) ? records[type]! : shared,
  );
};

/** An answer, or a watch's event, as the extension is sent it. */
export const answered = (method: string, answer: unknown): unknown => {
  const keys = Object.hasOwn(shows, method) ? shows[method]! : {};
  if (!isObj(answer)) return named(answer, keys);
  if (method === "get")
    return answer["_tag"] === "task" && !isIts(answer) ? { _tag: "absent" } : ownRecord(answer);
  const page = answer["records"];
  return named(
    {
      ...answer,
      ...(Array.isArray(page) ? { records: page.map(ownRecord) } : {}),
      ...(answer["record"] === undefined ? {} : { record: ownRecord(answer["record"]) }),
    },
    keys,
  );
};

/**
 * Why a call was refused, as the extension is sent it: which value, by its
 * code, and what changed since.  Its words stay here, since they may quote
 * what a person set or a path.
 */
export const refusalOf = (refusal: unknown): Obj => {
  const r = isObj(refusal) ? refusal : {};
  return {
    ...(named(r, {
      _tag: true,
      problems: { path: true, code: true },
      changed: { ref, revision: true },
    }) as Obj),
    message: "The core refused this",
  };
};

// ---- The cookie push.

/** The most cookies one push carries, and the most a cookie and a push hold, in characters: more than any browser keeps for a site. */
const MOST_COOKIES = 1_000;
const MOST_COOKIE = 8_192;
const MOST_PUSHED = 1_048_576;
const MOST_AGENT = 512;
const wordOf = (x: unknown): string => (typeof x === "string" ? x : "");

const pushKeys: Keys = {
  batch: {
    ref: { _tag: true, site: true },
    patch: {
      push: {
        source: true,
        cookies: {
          name: true,
          value: true,
          domain: true,
          path: true,
          expires: true,
          secure: true,
          httpOnly: true,
        },
        userAgent: true,
        place: true,
        life: true,
        order: true,
        pressed: true,
        stop: true,
      },
    },
  },
};
/**
 * Whether an edit is the push of one site's cookies, an entry of its own beside
 * the press, and what in it isn't the extension's to send: never another
 * source, a mode, a use or a set of sites, and never more than a browser holds.
 * Which cookies are the site's is Sign-ins' to say.
 */
export const pushes = (
  payload: unknown,
): { readonly site: string; readonly push: PlacePush } | { readonly not: NotMay } | undefined => {
  const batch = isObj(payload) ? payload["batch"] : undefined;
  const item = Array.isArray(batch) ? batch[0] : undefined;
  if (!isObj(item) || !isObj(item["ref"]) || item["ref"]["_tag"] !== "signin") return undefined;
  const no = (...path: Path) => ({ not: { path } });
  const bad = unnamed(payload, pushKeys, []);
  if (bad !== undefined) return { not: { path: bad } };
  if ((batch as ReadonlyArray<unknown>).length !== 1) return no("batch");
  const site = item["ref"]["site"];
  if (typeof site !== "string") return no("batch", 0, "ref");
  const patch = item["patch"];
  const push = isObj(patch) ? patch["push"] : undefined;
  if (!isObj(push) || push["source"] !== "extension") return no("batch", 0, "patch", "push");
  const at = ["batch", 0, "patch", "push"] as const;
  const agent = wordOf(push["userAgent"]);
  if (agent.length > MOST_AGENT || /[^ -~]/.test(agent)) return no(...at, "userAgent");
  if (speaksOf("edit", payload) === undefined) return no(...at, "place");
  const cookies = push["cookies"];
  if (!Array.isArray(cookies) || cookies.length > MOST_COOKIES) return no(...at, "cookies");
  let all = 0;
  for (const [n, c] of cookies.entries()) {
    const words = isObj(c)
      ? ["name", "value", "domain", "path", "expires"].map((k) => wordOf(c[k]))
      : [];
    const size = words.reduce((sum, w) => sum + w.length, 0);
    all += size;
    if (size > MOST_COOKIE || all > MOST_PUSHED) return no(...at, "cookies", n);
  }
  // Its shape is the contract's `CookiePush` once the front has read it so.
  return { site, push: push as unknown as PlacePush };
};

type Press = PressEdit["batch"][number]["patch"]["press"];
// The call of a yes to the person's account, to that one alone.
const yesTo = (payload: Obj, { site, account }: Asked): Obj => ({
  ...payload,
  batch: (payload["batch"] as ReadonlyArray<Obj>).map((i) => ({
    ...i,
    patch: { ...(i["patch"] as Obj), accountOk: [site], accounts: [account] },
  })),
});

// The size a yes covers: one the core showed, counted, and under the cap.
const yesMay = (action: Obj, yes: unknown): boolean => {
  const size = action["size"];
  return (
    isObj(size) &&
    util.isDeepStrictEqual(size, yes) &&
    typeof size["count"] === "number" &&
    size["count"] <= LARGEST_YES
  );
};

/**
 * The edit a press makes: the call the core composed for that very action of
 * `record`, its slots filled, with nothing deleted but by a Cancel.  None
 * where the record, as it stands, offers no such action; `not` names a slot
 * whose value isn't the extension's to give.  `page`: the one the download was
 * added from, whose own host a new link may lead to.
 */
export const pressed = (
  record: Obj,
  press: Press,
  page?: string,
): { readonly payload: Obj } | { readonly not: NotMay } | undefined => {
  if (!isIts(record)) return undefined;
  if (press.browserGoesOn !== undefined && press.code !== "pause")
    return { not: { path: ["browserGoesOn"] } };
  const question = questionOf(record);
  const all = [record["actions"], question?.["actions"], [question?.["answer"]]].flatMap((a) =>
    Array.isArray(a) ? a : [],
  );
  // An answer names the very sign-in the person was shown.
  const isAnswer = press.code === "try_with_account" || press.code === "try_without_account";
  const asks = isAnswer ? asksFirst(record) : undefined;
  if (
    asks !== undefined &&
    !(["site", "source", "account"] as const).every((k) => press.params?.[k] === asks[k])
  )
    return undefined;
  const action = all.find(
    (a): a is Obj =>
      offered(a, record) &&
      a["code"] === press.code &&
      // What the extension was shown of its parameters is what it sends back.
      util.isDeepStrictEqual(
        named(a["params"] ?? {}, { site: true }),
        asks === undefined ? named(press.params ?? {}, { site: true }) : {},
      ),
  );
  // No core call shows a folder for a client that can itself.
  if (action?.["code"] === "show_folder")
    return {
      payload: {
        batch: [{ ref: record["ref"], patch: { open: { _tag: "folder" } } }],
        noDelete: true,
      },
    };
  const call = action?.["call"];
  if (action === undefined || !isObj(call) || call["_tag"] !== "edit") return undefined;
  const slots = (action["slots"] as ReadonlyArray<Obj> | undefined) ?? [];
  const fills: Array<{ at: ReadonlyArray<string | number>; value: unknown }> = [];
  for (const [need, value] of Object.entries(press.slots ?? {})) {
    // `keep`'s own need is the prompt's `answer`, as every prompt's is.
    const slot = slots.find((s) =>
      need === "keep" ? (s["at"] as Path).at(-1) === "keep" : s["need"] === need,
    );
    const may =
      slot !== undefined &&
      (need === "link" ? linkMay(value, page) : need === "sizeOk" ? yesMay(action, value) : true);
    if (!may) return { not: { path: ["slots", need] } };
    fills.push({ at: slot["at"] as ReadonlyArray<string | number>, value });
  }
  const { payload: whole } = forward(call as never, fills as never);
  const payload =
    asks === undefined || press.code === "try_without_account" ? whole : yesTo(whole as Obj, asks);
  return {
    payload: presses[press.code]!.deletes === true ? payload : { ...payload, noDelete: true },
  };
};
