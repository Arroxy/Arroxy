// The eight tools over the contract's calls: `describe`, `plan`, `add`,
// `get`, `find`, `wait`, `write` and `delete`.  The same eight for every
// core of this contract version, so a host lists them with no core running
// and caches them: a feature that adds fields, refs or actions adds no tool.
// A tool holds no product rule.  It sends the call the agent composed or the
// action's call the core composed, and the core is the validator; the one
// choice an agent makes is whether a write destroys, and `add` and `write`
// hold it to that choice by sending `noDelete`, which the core refuses any
// part of that would delete something that can't come back, a remake of a
// downloaded file in place included (ARCHITECTURE.md, Agents).

import * as fs from "node:fs";
import { forGoodOf } from "@arroxy/client/forGood";
import { type Names, names, namesQuery, noNames } from "@arroxy/client/names";
import { laterView } from "@arroxy/client/later";
import { songsIn } from "@arroxy/client/song-list";
import { SEARCH_WORDS_MAX } from "@arroxy/contract/values";
import { readSchema, type SchemaView } from "@arroxy/client/schema";
import { decodeStrict, forward } from "@arroxy/contract/decode";
import { catalog, problems as problemCodes } from "@arroxy/contract/codes";
import { served } from "@arroxy/contract/served";
import { FindQuery, isPartKey } from "@arroxy/contract/calls";
import { areasOff, choicesNotBuilt, offInRelease } from "@arroxy/contract/areas";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";
import { Result } from "effect";
import { CallFailed, type Core } from "./core.ts";
import { describeCode, describeType, index } from "./describe.ts";
import { sizeSkip, sizeWorded } from "./form.ts";
import { enumWords, payloadWords, shallow } from "./schemas.ts";
import { RESULT_LIMIT, WAIT_LIMIT_MS } from "./limits.ts";
import {
  answeredTrash,
  MOST,
  resultsAsked,
  resultsForm,
  thingsNamed,
  trashAsked,
  trashForm,
} from "./trash.ts";
import { answerOf, unwrap, wrap, wrapPlanPayload } from "./untrusted.ts";
import { answeredForGood, forGoodForm, noOwnForGood } from "./forGood.ts";
import { answeredForgetting, forgetting, forgettingForm, namesIn } from "./forgetting.ts";
import { answeredTakeOut, takeOutWith, takesOut } from "./ownFolders.ts";
import { answeredTexts, noOwnTextsYes, textsAsked } from "./manyTexts.ts";
import { resets, resetWith } from "./reset.ts";
import { shortened } from "./shortened.ts";
import { answeredLinks, linksAmongOthers, linksForm, linksSkip, noOwnYes } from "./links.ts";
import {
  answeredSetting,
  askedSetting,
  noOwnSettingYes,
  settingAmongOthers,
  settingForm,
  settingSkip,
} from "./personSettings.ts";
import { askedServers, withServers } from "./servers.ts";
import { Ask, type Host, waitRun } from "./wait.ts";

export { Ask, type Host, RESULT_LIMIT, WAIT_LIMIT_MS };

type Obj = { readonly [k: string]: unknown };

/** Records a `find` lists when its call names no page size. */
const PAGE = 10;

/**
 * The find that describe's jobs and find's own description show an agent for
 * listing many records, written as find takes it: a page of the fields it
 * names, where a page of whole records holds few (a download's is 16 KB).
 */
const FIND_EXAMPLE = JSON.stringify({
  of: { _tag: "task", where: {} },
  fields: ["message", "state"],
});

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly annotations: ToolAnnotations;
  readonly inputSchema: { readonly [k: string]: unknown };
  /** What the agent does about an answer too big for one result; absent, what it does about a record. */
  readonly smaller?: string;
  /** Its answer, or a form for the host to show the person (wait.ts, links.ts, forGood.ts). */
  readonly run: (args: Obj, core: Core, host: Host) => Promise<Obj | Ask>;
}

/** What a tool says to the agent when its input is no call. */
class Bad extends Error {}

const object = (v: unknown, what: string): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new Bad(`${what} must be an object`);
  return v as Obj;
};

// ---- describe

let schemaView: SchemaView | undefined;
// The served schema this adapter ships with, read once: `describe` answers
// with no core, from the contract version this adapter was built with, as
// the release's core serves it, without the areas it turns off and the choices
// none acts on yet.
const shipped = () => ({
  ...served(offInRelease),
  off: areasOff(offInRelease),
  notBuilt: { choices: choicesNotBuilt },
});
const schema = (): SchemaView => (schemaView ??= readSchema(shipped() as never));

/**
 * The add the server's instructions and describe's jobs show an agent,
 * written as add takes it, so an agent that copies it is never refused.
 */
export const ADD_EXAMPLE = JSON.stringify({
  key: "any-key-of-yours",
  inputs: [{ _tag: "link", url: "https://example.com/watch?v=1" }],
});

/**
 * What an agent does once it has added, said the same in the server's
 * instructions, add's description and describe's jobs.  Waiting in the
 * foreground is the rule, since no server knows whether its host wakes an
 * agent whose turn has ended.
 */
export const FOLLOW =
  "Once its answer names tasks, tell the person the download has started, then wait {ref} and make the call each answer's next names, until it settles. Keep waiting in the foreground: they hear that it is done only from you. Only where a background shell command wakes you as it ends, `arroxy task wait --request <key>` there does as well, and leaves you free to talk.";

/** A plan of one link, written as plan takes it. */
export const PLAN_EXAMPLE = JSON.stringify({
  of: { _tag: "links", inputs: [{ _tag: "link", url: "https://example.com/watch?v=1" }] },
});

/** The same add keeping a list's first 5 entries. */
const FIRST_N_EXAMPLE = JSON.stringify({
  key: "another-key-of-yours",
  inputs: [{ _tag: "link", url: "https://example.com/playlist?list=1" }],
  choices: { howMany: 5 },
});

/** An add of words, written as add takes it. */
const SEARCH_EXAMPLE = JSON.stringify({
  key: "a-third-key-of-yours",
  inputs: [{ _tag: "search", words: "lofi mix" }],
});

// Whether a release searches sites for words, so the tools speak of it.
const searches = !offInRelease.includes("search");

const JOBS = [
  `See what a link would download, without adding it: plan ${PLAN_EXAMPLE}.`,
  "See what a link holds, its title and a list's size, without downloading it: write plan's look_up action, wait on its add, then get its task. The look-up is this session's: a second replaces it, and it goes when the session ends.",
  `Download a link or a playlist: add ${ADD_EXAMPLE}. ${FOLLOW}`,
  `Download a list's first N, or all of it: add ${FIRST_N_EXAMPLE}, then wait as above; howMany takes a number or all; under all, a list no one has seen yet keeps at most 1,000, and its task then offers take_rest, which asks the person past that. For a link that doesn't say whether it is a list (plan's names: unsaid), howMany 1 takes just one item. A paste's Download, its add's accept action, takes it in its howMany slot.`,
  ...(searches
    ? [
        `Find a video or song by its name: add ${SEARCH_EXAMPLE}, then wait as above: it takes the top result. choices {"entries":"ask"} lists the results as its task's question instead, to pick from, and howMany takes more of them. Its on names the site, by a key plan's searches lists. For a list of names, one input each with match {}: each takes the one result that fits its name, and a check_match notice says what to look at where none does. For a song list saved as a file, such as a Spotify playlist saved with Exportify, add's songs in place of inputs.`,
      ]
    : []),
  "Answer what a download asks: get its task, then write the question's answer action with its slots filled.",
  "Find out why something is stuck or failed: find tasks, or get one task.",
  "Fix what holds many downloads at once: get the queue and read its troubles, each a hold or failure about one site, tool or folder with how many it holds; find a trouble's of, then write the fix action that set offers, which reaches every download in it. Retry all failed is the queue's own retry action.",
  "Pause, resume or cancel: get the task, then write the action it offers. A list's task that has ended offers these over its downloads that haven't, each action's reach saying how many; once that task is removed, find tasks by origin, its id, with state queued and active, for them.",
  "Find a file: get a task or find tasks, and read where its files are.",
  "Put the computer to sleep once downloads are done: get the queue, then write its sleep_when_done action, or dont_sleep to cancel; where it isn't offered, the queue's whenDoneUnavailable says why.",
  ...(offInRelease.includes("transcripts")
    ? []
    : [
        "Read what a download says: find passages of its result, all or those that say some words. With no transcript kept, write the result's get_transcript action, which downloads no video again, then wait on the result; its transcriptChecked says why there is none.",
        "Get subtitles for a finished video, in more languages, as files beside it or inside it, with no video downloaded again: write its result's get_subtitles action, its choices slot holding subtitles.languages such as [\"de\"], then wait on the result; its files, subtitlesInside and transcripts say what came, its transcriptChecked what didn't. Inside, embed.subtitles, replaces the video's file, so ask the person and send it through delete. For many downloads at once: find the tasks, then write the set's get_subtitles action the same way; the queue's gettingText says how it goes, and once it ends, its notice subtitles_incomplete how many lack some, with a way to ask again.",
      ]),
  ...(offInRelease.includes("transcript_search")
    ? []
    : [
        "Search downloads for words said in them: find results by text; those whose transcript says the words come with their hits, those whose description does with described.",
      ]),
  `List many downloads: find ${FIND_EXAMPLE}, then get the one to read whole.`,
];

// The Library's job, where the core whose schema is `view` serves the Library.
const libraryJobs = (view: SchemaView): ReadonlyArray<string> =>
  view.types.some((t) => t.type === "item" && t.actions.some((a) => a.code === "move_to_trash"))
    ? [
        `See what the person has: find ${LIBRARY_EXAMPLE}: each video, song or document once, and each playlist with what it holds; where also takes text, chip, site, listGroup (playlists, albums or channels) and transcriptWithin. Get one for its actions: take_out hides it and keeps its files, put_back brings it back. Its move_to_trash, sent through delete, only asks: tell the person how many files would go and what stays and why (askPerson.trash), and on their yes send the answer's trash_listed action through delete, or trash_unknown_too where they want what is of unknown origin gone too; a host with forms then asks the person itself.`,
      ]
    : [];

// Whether the core whose schema is `view` serves the person's own folders.
const makesTexts = (view: SchemaView) => view.types.some((t) => t.type === "text_model");
const servesFolders = (view: SchemaView) => view.types.some((t) => t.type === "own_folder");
const folderJobs = (view: SchemaView): ReadonlyArray<string> =>
  servesFolders(view)
    ? [
        `Show videos and music the person already has in the Library: write ${FOLDER_EXAMPLE} with a folder they named, which Arroxy reads and changes nothing in; find own_folder lists them, each with how far its reading is (toRead, subtitlesToRead). Get one for its actions: sync_folder looks through it again, forget_not_found forgets files no longer there, make_course, where offered, makes one course of it, its videos the lessons in order (its courses name each, whose item's not_a_course undoes it), and remove_folder, sent through delete, takes it out of the Library and keeps its files: that is the person's to say, so a host with forms asks them itself; elsewhere the answer's askPerson.folders names each, and only on their yes send it again with those ids as foldersOk. A thing's files there are its item's found, each with its path and an open_file action; find items by inFolder, or by text with textIn transcript for what the files say, whose said tells where.`,
      ]
    : [];

/** The write that adds a folder of the person's own, as write takes it. */
export const FOLDER_EXAMPLE = JSON.stringify({
  edit: { batch: [{ ref: { _tag: "own_folder" }, patch: { path: "/Users/me/Movies" } }] },
});

// The jobs of texts Arroxy makes, adds to notes and translates, where the core serves them.
// Asking an AI is said to be the person's: an agent reads the text and answers by itself, and
// changes no AI of the person's.
const textJobs = (view: SchemaView): ReadonlyArray<string> => {
  const onResult = (code: string) =>
    view.types.some((t) => t.type === "result" && t.actions.some((a) => a.code === code));
  const translates = onResult("translate_text");
  return [
    ...(view.types.some((t) => t.type === "text_model")
      ? [
          `Make a transcript where the site has no captions: write {"makeText": {}} on the result, which asks the site first and then listens to the sound on the person's computer, or {"makeText": {"fromSound": true}} for the sound alone; then wait on the result, which takes minutes for an hour of speech, and find its passages. Its makingText says how far it is, or why there is none: language_needed asks the person which language is spoken, which say_language's slot takes. One made from the sound in the wrong language is made again with the right one, {"makeText": {"fromSound": true, "language": "en"}}, and stays until the new one is there. Of a playlist, find its things by where.list: that page's makingText says how far they are, and its stop_making_text ends them alone, where the queue's ends everything. Many at once need the person's yes, which a host with forms asks for itself; elsewhere askPerson.textsOk says how much it is: ask them, and only on their yes send the same write with that size as textsOk beside what it asks for.`,
          `Read a video or sound file the person has on this computer: write ${FILE_EXAMPLE} with its path. The report's created names it, a found_file, or the result it was downloaded as: write makeText on that ref, wait on it, then find passages with where.result its id. It is read and never changed.`,
        ]
      : []),
    ...(onResult("save_note")
      ? [
          `Save what a video says to the person's own notes, such as their Obsidian vault: write {"saveNote": {"whole": {"source": "uploaded", "language": "en"}}} on the result, its transcript named as its transcripts name it${translates ? ', and "under": "uk" beside whole where its translation into that language is to stand under each paragraph,' : ","} or {"saveNote": {"lines": {"from": 61000, "to": 75000}}} for what is said between two times in milliseconds, kept as one quote. It only ever adds, at the end of the video's note, and the report's note_saved names the file. Skipped for want of a folder, ask the person to pick one in Arroxy's Settings: only they can.`,
        ]
      : []),
    ...(translates
      ? [
          `Translate a transcript so that the person can read it in Arroxy: write {"translate": {"to": "uk"}} on the result, then wait on it; its transcripts then have one whose source is translated, with untranslated for the lines that got none, which the same write tries again. One marked earlier is of a transcript that another took the place of: it is shown as it is, and only "again": true beside "to" translates the current one in its place, which loses that one, so ask the person first. language_needed asks which language the text is in: ask the person, then write say_language with it. It is skipped person_only where an AI service of the person's translates, which may cost them: ask them to translate it in Arroxy. For your own reading, translate the passages yourself.`,
        ]
      : []),
    ...(view.types.some((t) => t.type === "ai_chat")
      ? [
          `Sum up a video, answer about it or explain a word in it: find its passages and do it yourself, with their times. Arroxy's own summaries and chats are the person's, asked of an AI they picked and may pay for, so only they can ask for one. Read what they have with get {"ref": {"_tag": "ai_chat", "of": {"_tag": "result", "id": "r_1"}}} and find {"of": {"_tag": "ai_answer", "where": {"of": {"_tag": "result", "id": "r_1"}}}}.`,
        ]
      : []),
  ];
};

/** The write that opens a file of the person's own, as write takes it. */
export const FILE_EXAMPLE = JSON.stringify({
  edit: { batch: [{ ref: { _tag: "found_file" }, patch: { path: "/Users/me/lecture.mp4" } }] },
});

/** The search for what stands in the Library by itself, written as find takes it. */
export const LIBRARY_EXAMPLE = JSON.stringify({
  of: { _tag: "item", where: { shown: ["entry"] } },
  sort: "newest",
});

const describeTool: Tool = {
  name: "describe",
  description:
    "Describe what Arroxy can do: the kinds of records (downloads, playlists, profiles, settings), their filters, fields and actions, the choices a download takes, and what a code means.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      type: { type: "string", description: "A record type, or `choices`." },
      path: {
        type: "array",
        items: { type: "string" },
        description:
          "With `type`, narrows to one part: `filters`, `fields` or `actions`, all it holds, or then its key, then its parts.",
      },
      code: { type: "string", description: "A code an answer named, to read its words." },
    },
    required: [],
  },
  run: async (args) => {
    const view = schema();
    // What this release lacks and a later one has is no typo: that is said of it.
    const orLater = (of: (view: SchemaView) => Obj): Obj => {
      const found = of(view);
      if (typeof found["error"] !== "string") return found;
      const later = laterView(shipped());
      if (later === undefined || typeof of(later)["error"] === "string") return found;
      const { message } = problemCodes.comes_later;
      throw new CallFailed({ code: "comes_later", message });
    };
    const named = args["code"];
    if (typeof named === "string") {
      const kinds = [...Object.keys(catalog), "value", "choice"];
      const code = orLater((v) => describeCode(v, named, kinds));
      if (typeof code["error"] === "string") throw new Bad(code["error"]);
      return code;
    }
    const type = args["type"];
    if (typeof type !== "string")
      return {
        ...index(view),
        jobs: [...JOBS, ...libraryJobs(view), ...folderJobs(view), ...textJobs(view)],
      };
    const path = args["path"];
    if (path !== undefined && !(Array.isArray(path) && path.every((p) => typeof p === "string")))
      throw new Bad("path must be a list of words");
    const found = orLater((v) => describeType(v, type, path as ReadonlyArray<string> | undefined));
    // A typo is no answer: the agent reads what it may name instead.
    if (typeof found["error"] === "string")
      throw new Bad(
        `${found["error"]}${Array.isArray(found["allowed"]) ? `: ${found["allowed"].join(", ")}` : ""}`,
      );
    return found;
  },
};

// ---- the reads

const answer = async (
  core: Core,
  method: string,
  payload: Obj,
  signal?: AbortSignal,
): Promise<Obj> => {
  const a = await core.call(method, payload, signal);
  // A site's text reaches the agent marked as data (`untrusted.ts`).
  const w = wrap(a, answerOf(method));
  return typeof w === "object" && w !== null && !Array.isArray(w) ? (w as Obj) : { value: w };
};

const read = (
  name: string,
  method: string,
  description: string,
  o: Parameters<typeof shallow>[1] = {},
): Tool => ({
  name,
  description,
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: shallow(method, o),
  run: (args, core, host) => answer(core, method, args, host.signal),
});

// A record's fields a fitted answer always keeps: what names it.
const NAMING = new Set(["_tag", "ref", "revision", "message"]);

/** The get that reads `path`, a field or a dotted part of one, of the record `ref` names. */
const readOf = (ref: unknown, path: string): Obj => ({
  tool: "get",
  arguments: { ref, fields: [path] },
});

const size = (v: unknown) => JSON.stringify(v).length;
// Whether a dotted path reaches every part of `v`, as the core's projection
// does: an object's keys a path can name, never an array's entries or a
// site's text, which the adapter wraps whole as `{untrusted}`.
const openable = (v: unknown): v is { [k: string]: unknown } =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.keys(v).length > 0 &&
  !("untrusted" in v && Object.keys(v).length === 1) &&
  Object.keys(v).every(isPartKey);

/** How an answer's parts are left out and named, by the call that reads them. */
interface Leaving {
  /** Whether the part at a dotted path always stays. */
  readonly keeps: (path: string) => boolean;
  /** Whether a part of `n` characters that a path splits is left out by its own parts, not whole. */
  readonly opens: (path: string, n: number) => boolean;
  /** The parts left out, each with the call that reads it. */
  readonly omitted: (paths: ReadonlyArray<string>) => ReadonlyArray<Obj>;
}

/**
 * `whole` in `room` characters: as it is when it fits, else without its
 * biggest parts, biggest first, until it does, each named in `omitted`.  A
 * part is a field, or, inside one `opens` picks, a part of it by its dotted
 * path: that field stays, opened.  Never cut.  Still over when what stays
 * passes the room.
 */
const fitted = (whole: Obj, room: number, { keeps, opens, omitted }: Leaving): Obj => {
  if (size(whole) <= room) return whole;
  const kept = structuredClone(whole) as { [k: string]: unknown };
  const left: Array<string> = [];
  const opened = new Set<string>();
  type Part = { parent: { [k: string]: unknown }; key: string; path: string; n: number };
  // The parts it could leave out: every field but what stays, and inside an
  // opened one, its parts.
  const parts = (parent: { [k: string]: unknown }, at: string): Array<Part> =>
    Object.keys(parent).flatMap((key) => {
      const path = at === "" ? key : `${at}.${key}`;
      if (keeps(path)) return [];
      return opened.has(path)
        ? parts(parent[key] as { [k: string]: unknown }, path)
        : [{ parent, key, path, n: size(parent[key]) }];
    });
  while (size({ ...kept, omitted: omitted(left) }) > room) {
    const [top] = parts(kept, "").sort((a, b) => b.n - a.n);
    if (top === undefined) break;
    if (opens(top.path, top.n) && openable(top.parent[top.key])) {
      opened.add(top.path);
      continue;
    }
    delete top.parent[top.key];
    left.push(top.path);
  }
  return { ...kept, omitted: omitted(left) };
};

/**
 * A record in `room` characters (one result's, by default), each part left
 * out named with the `get` that reads it; whole when it has no ref to read
 * the rest by.  A field too big to read alone is opened where a path splits
 * it, so an asking download whose question passes the limit keeps its
 * state's tag and its question's prompts; one no path splits (an array, a
 * site's text) is named all the same, and its get answers too_big.  A
 * download's choices take most of the limit once it is looked up, and its
 * question more, and an agent that reads its actions or files needs none of
 * them.
 */
const fittedRecord = (record: Obj, room = RESULT_LIMIT): Obj => {
  const ref = record["ref"];
  if (ref === undefined) return record;
  // What a get of one part answers beside the part itself.
  const envelope = size({
    _tag: "projected",
    type: record["_tag"],
    ref,
    revision: record["revision"],
    fields: {},
  });
  return fitted(record, room, {
    keeps: (path) => NAMING.has(path),
    opens: (path, n) => envelope + path.length + 3 + n > RESULT_LIMIT,
    omitted: (paths) => paths.map((path) => ({ fields: [path], read: readOf(ref, path) })),
  });
};

/**
 * A plan of several links that fits one result: each link gets an equal
 * share of it, and an entry over its share leaves out its biggest parts,
 * all named together, since one call reads them: the same plan of that link
 * alone.  Its `input`, what the link is, is never left out whole and always
 * says which link.  A plan of one link comes as it is, since nothing
 * narrower reads its parts, so the call named answers too_big where a
 * draft's own choices are long enough to take one link past the limit.
 */
const fittedPlan = (a: Obj, args: Obj): Obj => {
  const planned = a["planned"];
  if (size(a) <= RESULT_LIMIT || !Array.isArray(planned) || planned.length < 2) return a;
  const room = Math.floor((RESULT_LIMIT - size({ ...a, planned: [] })) / planned.length) - 1;
  const asked = wrapPlanPayload(args);
  return {
    ...a,
    planned: planned.map((entry: Obj) => {
      const link = (entry["input"] as Obj | undefined)?.["input"];
      if (link === undefined) return entry;
      const of = { ...(asked["of"] as Obj), inputs: [link] };
      const read = { tool: "plan", arguments: { ...asked, of } };
      return fitted(entry, room, {
        // Which link it is, and which earlier link it repeats: a plan of it alone can't say that.
        keeps: (path) => path === "input.input" || path === "input.repeatOf",
        opens: (path) => path === "input",
        omitted: (fields) => [{ fields, read }],
      });
    }),
  };
};

// Measured with links of 40 and 100 characters: 30 and 20 fit, 60 and 40 read light.
const NEVER_FITS =
  "Nothing was planned: one result holds the plan of about 20 to 30 links, or of 40 to 60 with light: true, which reads only what each one is. Plan them in several calls.";
// Whether a plan of these links passes the limit however little it says of
// each: its link alone.  Known before the core plans thousands of them.
const neverFits = (args: Obj): boolean => {
  const inputs = (args["of"] as Obj | undefined)?.["inputs"];
  return (
    Array.isArray(inputs) &&
    inputs.length > 1 &&
    size({ planned: inputs.map((input) => ({ input: { input } })) }) > RESULT_LIMIT
  );
};

const planRead = read(
  "plan",
  "plan",
  `Read what links are and what adding them would download, without adding anything: a dry run of add for a link, a video, a playlist, a channel${searches ? " or a search's words" : ""}. Each link's input says what it names (unsaid: the link doesn't say whether it is one video or a list, known once looked up) and its verdict: the person has it, or it is already in Downloads, where its actions offer Download again, which makes another copy. For one link: plan ${PLAN_EXAMPLE}. Several links too big for one result come without each link's biggest parts, named in its omitted with the plan of that link alone, which reads them.`,
  { omit: ["serverOk", "alike"] },
);

const plan: Tool = {
  ...planRead,
  smaller:
    "plan fewer links, or an edit of fewer records or of one of an add's downloads, in one call. For links, light: true reads only what each one is.",
  run: async (args, core, host) => {
    if (neverFits(args)) throw new CallFailed({ ...tooBig(plan), message: NEVER_FITS });
    return withServers(args, host, async (p) =>
      fittedPlan(await answer(core, "plan", p, host.signal), args),
    );
  },
};

const getRead = read(
  "get",
  "get",
  "Get one record: a download's state, why it waits, is stuck or failed, its question, its notices, its files and the actions that apply now. A record too big for one result comes without its biggest parts, each named in omitted with the get of its field or dotted path that reads it.",
  { required: ["ref"] },
);

// The schema is `describe`'s, never a result: it is 930 KB.
const get: Tool = {
  ...getRead,
  inputSchema: {
    ...getRead.inputSchema,
    properties: {
      ...(getRead.inputSchema["properties"] as Obj),
      fields: {
        type: "array",
        items: { type: "string" },
        description:
          "Only these fields of the record, or parts of them by a dotted path such as state.question.prompts: how an omitted part is read.",
      },
    },
  },
  run: async (args, core, { signal }) => {
    const ref = args["ref"];
    if (typeof ref === "object" && ref !== null && (ref as Obj)["_tag"] === "schema")
      throw new Bad("the schema is too big to read whole: call describe");
    const got = await answer(core, "get", args, signal);
    // The agent's own pick of fields comes whole or too big.
    return args["fields"] === undefined ? fittedRecord(got) : got;
  },
};

// A page whose one record passes the limit, with the record fitted in the
// room the rest of the page leaves; a projection's fields are the agent's
// own pick, and come whole or too big (its page holds `projected`, never
// `records`).  Still over when the record has no ref or the rest of the
// page alone passes the limit.
const fittedPage = (a: Obj): Obj => {
  const records = a["records"];
  if (!Array.isArray(records) || records.length !== 1) return a;
  const room = RESULT_LIMIT - JSON.stringify({ ...a, records: [] }).length;
  return { ...a, records: [fittedRecord(records[0] as Obj, room)] };
};

// Whether the contract's find takes `fields` for these records, asked of the
// contract itself: a page of a site's rows or comments takes none.
const takesFields = (of: unknown) =>
  Result.isSuccess(decodeStrict(FindQuery, { of, fields: [] } as never));

// What a page cut to fit one result says of itself: that it is cut, so its
// length is no sign of the list's end, and how one call lists more, where
// the query has a way.
const fewer = (held: number, projected: boolean, of: unknown) =>
  `Only ${held} ${held === 1 ? "record" : "records"}, to fit one result.${
    projected
      ? " To list more in one call, name fewer fields, or a part of one by a dotted path."
      : takesFields(of)
        ? " Whole records are big: to list more in one call, name the ones to read in fields; describe lists a type's."
        : ""
  }`;

// A page of records that fits one result, by its size, never cut: when the
// answer is over the limit, the same page is asked again at half its size,
// and a page of one record over it has the record fitted as get fits it.
// A page whose rows the smaller size cut says so in `fewer`, the one field
// here that is the adapter's own, so that an agent neither takes a short page
// for the end of the list nor reads whole records one call at a time.  One
// projected row that fits only without that sentence, which nothing here
// makes smaller, goes without it.
const find: Tool = {
  ...read(
    "find",
    "find",
    `Find a page of records by any filter, with counts by group: which downloads are stuck, failed, done, added since, or from which site; the queue, the library, profiles and settings. Whole records are big, so a result holds few: to list many, name the fields to read, as find ${FIND_EXAMPLE} does; describe lists a type's. A record too big for one result comes as a page of one without its biggest parts, as get's does; read a part of a field by a dotted path in fields, such as state.question.prompts.`,
  ),
  run: async (args, core, { signal }) => {
    // The schema's own query takes no page; every record's does.
    const of = args["of"] as Obj | undefined;
    if (of?.["_tag"] === "schema") return answer(core, "find", args, signal);
    const page = (args["page"] ?? {}) as Obj;
    // A limit that is no number goes to the core as it is, which refuses it.
    if (page["limit"] !== undefined && typeof page["limit"] !== "number")
      return answer(core, "find", args, signal);
    const asked = typeof page["limit"] === "number" ? Math.min(page["limit"], 50) : PAGE;
    let limit = asked;
    for (;;) {
      const a = await answer(core, "find", { ...args, page: { ...page, limit } }, signal);
      const rows = a["records"] ?? a["projected"];
      // A page short of the smaller size it was asked for ended by itself.
      const cut = limit < asked && Array.isArray(rows) && rows.length === limit;
      const said = cut ? { ...a, fewer: fewer(rows.length, a["records"] === undefined, of) } : a;
      if (size(said) <= RESULT_LIMIT) return said;
      // A page may hold fewer records than its limit: halve what it holds.
      const held = Array.isArray(rows) ? rows.length : limit;
      if (held <= 1 || limit === 1) return a["records"] === undefined ? a : fittedPage(said);
      limit = Math.max(1, Math.floor(Math.min(limit, held) / 2));
    }
  },
};

// A wait never outlives a host's tool timeout, names the next call, and
// asks the person a question where the host shows forms (`wait.ts`).
const wait: Tool = {
  ...read(
    "wait",
    "wait",
    `Wait for a download, or for the downloads of an add, to settle: done, failed, asking you something, or waiting for what may take hours or weeks, such as a newer downloader or a site that keeps Arroxy out for half an hour or more; that one goes on by itself. Returns within ${WAIT_LIMIT_MS / 1000} seconds, settled or not, naming the next call while there is one. Settled, its made is what to tell the person: how many downloads brought files, how many they already had, the folder, each file with its quality where they are few, and what is less than they asked for. When many downloads need someone, onPerson's count says how many, and what it lists and finds may be the first of them: wait again for the rest once those are dealt with. On a result, it waits for its transcript being got.`,
    {
      required: ["ref"],
      // The cap is this tool's own, under a host's tool timeout.
      say: {
        timeout: `Milliseconds to wait before answering, settled or not: at most ${WAIT_LIMIT_MS}, which is also the default.`,
      },
    },
  ),
  run: waitRun,
};

// ---- the writes

const plainAdd = (o: Parameters<typeof shallow>[1]) => shallow("add", o);
// `add`'s schema, with `songs`, which this adapter reads and the contract has
// no field for.
const withSongs = (o: Parameters<typeof shallow>[1]) => {
  const schema = shallow("add", o);
  return {
    ...schema,
    properties: {
      ...(schema["properties"] as Obj),
      songs: {
        type: "object",
        description:
          "In place of inputs, a song list saved as a file on this computer, such as a Spotify playlist saved with Exportify, the ZIP of all of them, or a table with columns named Title and Artist: each song is searched for by name, as an input with match is. on names the site, by a key plan's searches lists.",
        properties: { file: { type: "string" }, on: { type: "string" } },
        required: ["file"],
      },
    },
  };
};
/**
 * `args` with the songs of its `songs.file` as inputs, and what the answer
 * tells of those left out: how many are longer than a search takes, and which
 * of a ZIP's tables gave none.  Only what can be nothing but songs is
 * read, a table with titles and artists or Spotify's data: its words go to a
 * site, and an agent may be told by a page to send it something private.
 */
const songsRead = (args: Obj): { readonly payload: Obj; readonly told: Obj } => {
  const { songs, ...own } = args;
  if (songs === undefined) return { payload: args, told: {} };
  if (own["inputs"] !== undefined) throw new Bad("give inputs or songs, not both");
  const { file, on } = object(songs, "songs");
  if (typeof file !== "string" || !/\.(?:csv|tsv|json|zip)$/i.test(file))
    throw new Bad("songs.file must be the path of a .csv, .tsv, .json or .zip file");
  let read;
  try {
    read = songsIn(file, new Uint8Array(fs.readFileSync(file)));
  } catch {
    throw new Bad(`can't read ${file}`);
  }
  if (!("lists" in read) || read.by !== "songs")
    throw new Bad(
      "lacks" in read && read.lacks === "saving"
        ? `can't read ${file} as it is: it has to be saved as CSV UTF-8`
        : `no song list in ${file}: it needs a column named Title or Song and one named Artist`,
    );
  const names = new Map(read.lists.flatMap((l) => l.songs).map((s) => [s.words, s]));
  const fit = [...names.values()].filter((s) => [...s.words].length <= SEARCH_WORDS_MAX);
  if (fit.length === 0) throw new Bad(`every song in ${file} is too long to search for`);
  return {
    payload: {
      ...own,
      inputs: fit.map(({ words, length }) => ({
        _tag: "search",
        words,
        ...(on === undefined ? {} : { on }),
        match: length === undefined ? {} : { length },
      })),
    },
    told: {
      ...(fit.length === names.size ? {} : { songsTooLong: names.size - fit.length }),
      ...(read.unread === undefined ? {} : { filesWithoutSongs: read.unread }),
    },
  };
};

// What becomes of a torrent among an add's links, once a release downloads them.
const addsTorrents = offInRelease.includes("torrents")
  ? ""
  : " A magnet link, or the address of a torrent file, becomes a torrent, which the answer names in torrents: wait on its ref as on a task's.";
/** The add tool; `searches`: with searches for words, and a song list's songs. */
export const addTool = (searches: boolean): Tool => ({
  name: "add",
  description: `Download links: add one or more links, a playlist or channel${searches ? `, or words to search a site for ({"_tag":"search","words":"…"}, with on for another site than the person's own)` : ""}, to Arroxy's queue. A key is required, so a retried call never adds twice. ${FOLLOW} A big add answers its first tasks, and made.of lists all of them through find. An action on a downloaded file (a result's trim, extract audio, convert) is an add too: one that would change the file itself, sending the old one to the OS trash, is refused would_delete: send that action's call through delete.${addsTorrents}`,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  inputSchema: (searches ? withSongs : plainAdd)({
    required: ["key"],
    omit: ["noDelete", "serverOk"],
    say: {
      // This tool requires the key the contract lets a client leave out.
      key: "Your own key for this add: the same key again never adds twice",
      choices: 'The download\'s choices: describe {"type": "choices"} says each',
    },
  }),
  // The answer of an add can't be asked again, so the page is asked for in
  // the call: a task list past one result would be the agent's only refs.
  // An additive tool can't destroy: a remake of a file in place is refused.
  run: (args, core, host) => {
    const limit = ((args["page"] ?? {}) as Obj)["limit"];
    const page =
      // A limit that is no number goes to the core as it is, which refuses it.
      limit !== undefined && typeof limit !== "number"
        ? {}
        : { page: { limit: limit === undefined ? PAGE : Math.min(limit, 50) } };
    const { payload, told } = songsRead(args);
    return withServers({ ...payload, noDelete: true, ...page }, host, async (p) => ({
      ...(await answer(core, "add", p, host.signal)),
      ...told,
    }));
  },
});

const FILL = {
  type: "array",
  description: `A value for each slot the action named: [{at, value}], \`at\` being the slot's own path. A slot left out keeps what the call holds there. What each slot's need takes: ${enumWords("SlotNeed")}.`,
  items: {
    type: "object",
    properties: {
      at: { type: "array", items: { anyOf: [{ type: "string" }, { type: "integer" }] } },
      // Any value: what a slot takes is its need's.
      value: {},
    },
    required: ["at", "value"],
  },
} as const;

const PAYLOADS = ["call", "edit", "remove"] as const;
/** The one call a write or a delete sends, from what the agent gave. */
const composed = (args: Obj, destroys: boolean): { method: string; payload: Obj } => {
  const given = PAYLOADS.filter((k) => args[k] !== undefined);
  if (given.length !== 1)
    throw new Bad(
      destroys
        ? "give exactly one of call (with fill), edit or remove"
        : "give exactly one of call (with fill) or edit",
    );
  const which = given[0]!;
  if (which === "remove" && !destroys)
    throw new Bad("a remove deletes: send it through the delete tool");
  if (which === "call") {
    const fill = args["fill"] ?? [];
    if (
      !Array.isArray(fill) ||
      !fill.every(
        (f) =>
          typeof f === "object" && f !== null && Array.isArray((f as Obj)["at"]) && "value" in f,
      )
    )
      throw new Bad("fill must be a list of {at, value}");
    const sent = forward(object(args["call"], "call") as never, fill as never);
    return { method: sent.method, payload: sent.payload as Obj };
  }
  if (args["fill"] !== undefined) throw new Bad("fill goes with call");
  return { method: which, payload: object(args[which], which) };
};

const writes =
  (destroys: boolean): Tool["run"] =>
  async (args, core, host) => {
    const { method, payload } = composed(args, destroys);
    // An answer about servers is `withServers`' alone: the call goes on as if no other form had been asked.
    const { round: _, ...first } = host;
    const rest = askedServers(host.round?.state) ? first : host;
    return withServers(payload, host, (p) =>
      written(method, p, destroys, core, rest, args["foldersOk"]),
    );
  };
const written = async (
  method: string,
  given: Obj,
  destroys: boolean,
  core: Core,
  host: Host,
  foldersOk: unknown,
): Promise<Obj | Ask> => {
  const { signal, forms, round } = host;
  const find = async (p: Obj) => (await core.call("find", p, signal)) as Obj;
  // Whether a folder leaves the Library is the person's to say (ownFolders.ts).
  const out = method === "remove" && given["dryRun"] !== true && takesOut(given);
  if (out !== false) {
    if (!destroys)
      throw new Bad(
        "taking a folder out of the Library keeps its files, but is the person's to say: send it through the delete tool, which asks them",
      );
    if (out === "mixed") throw new Bad("take folders out of the Library in a call of its own");
    const remove = (p: Obj) => answer(core, "remove", p, signal);
    const yes = round === undefined ? undefined : answeredTakeOut(round.state, round.response);
    if (yes === "kept") return { asked: { outcome: "kept" } };
    return yes === undefined ? takeOutWith(given, foldersOk, host, find, remove) : remove(yes);
  }
  // What a reset takes is the person's to say too (reset.ts); `write` is refused one below.
  if (destroys && method === "edit" && resets(given) && given["dryRun"] !== true) {
    if ((given["batch"] as ReadonlyArray<Obj>).length > 1)
      throw new Bad("reset Arroxy in a call of its own");
    return resetWith(
      given,
      host,
      (ref) => answer(core, "get", { ref }, signal),
      (payload) => answer(core, "edit", payload, signal),
    );
  }
  // Which links a report carries is the person's to say (links.ts).
  if (forms === true && linksAmongOthers(given))
    throw new Bad("send a report with links in a call of its own");
  const doing = forms === true ? settingAmongOthers(given) : undefined;
  if (doing !== undefined) throw new Bad(`${doing} in a call of its own`);
  const own = noOwnTextsYes(
    noOwnSettingYes(forms === true ? noOwnForGood(noOwnYes(given)) : given),
    forms === true,
  );
  // An additive tool can't destroy: the core refuses a whole call, naming each
  // ref, when any part of it deletes something that can't come back.
  const guard = (p: Obj) =>
    !destroys && (method === "edit" || method === "remove" || method === "add")
      ? { ...p, noDelete: true }
      : p;
  if (round !== undefined) {
    const made = await answeredTexts(round.state, round.response, (p) =>
      answer(core, method, guard(p), signal),
    );
    if (made !== undefined) {
      // More to make by now than the person was told.
      const more = made["asked"] === undefined ? textsAsked(made, own, forms === true) : undefined;
      return more === undefined ? made : "form" in more ? new Ask(...more.form) : more.told;
    }
    const finished = await answeredForGood(round.state, round.response, (p) =>
      answer(core, "remove", p, signal),
    );
    if (finished !== undefined) return finished;
    const went = answeredForgetting(round.state, round.response);
    if (went === "kept") return { asked: { outcome: "kept" } };
    if (went !== undefined) return answer(core, went.method, went.payload, signal);
  }
  // What goes for good while the files stay is the person's to say (forgetting.ts).
  const goes =
    destroys && forms === true && round === undefined && makesTexts(schema())
      ? forgetting(method, own)
      : undefined;
  if (goes === "mixed")
    throw new Bad(
      "remove transcripts, files not found or an opened file each in a call of its own, since the person is asked",
    );
  if (goes !== undefined) {
    const dry = unwrap(await answer(core, method, { ...own, dryRun: true }, signal)) as Obj;
    const form = forgettingForm(goes, method, own, dry, await namesIn(goes, own, find));
    if (form !== undefined) return new Ask(...form);
  }
  // What goes to the trash is the person's to say (trash.ts): the yes sent is theirs.
  const said = round === undefined ? undefined : answeredTrash(round.state, round.response);
  if (said === "kept") return { asked: { outcome: "kept" } };
  const things = destroys && forms === true && method === "remove" && said === undefined;
  const asking = things ? trashAsked(own) : undefined;
  if (asking === "mixed")
    throw new Bad("move things of the Library to the trash in a call of its own");
  if (asking !== undefined) {
    const found = await answer(core, "remove", asking, signal);
    const form = trashForm(unwrap(found) as Obj, await thingsNamed(asking, find));
    if (form !== undefined) return new Ask(...form);
    const forGood = forGoodOf(unwrap(found) as Obj);
    return forGood === undefined
      ? found
      : new Ask(...forGoodForm(forGood, found, await namesOf(core)));
  }
  let sends = own;
  if (things && own["dryRun"] !== true) {
    const of = await resultsAsked(own, find);
    if (of === "mixed")
      throw new Bad(
        "remove results, or torrents whose files go to the trash, in a call of their own",
      );
    if (of === "many")
      throw new Bad(`remove at most ${MOST} of them in one call, since the person is asked`);
    if (of?.named !== undefined) {
      const report = makesTexts(schema())
        ? (unwrap(await answer(core, "remove", { ...of.payload, dryRun: true }, signal)) as Obj)
        : {};
      return new Ask(...resultsForm({ ...of, named: of.named, report }));
    }
    if (of !== undefined) sends = of.payload;
  }
  const payload =
    said !== undefined
      ? said.payload
      : round === undefined
        ? sends
        : (askedSetting(round.state) ? answeredSetting : answeredLinks)(
            sends,
            round.state,
            round.response,
          );
  if (payload === undefined) return { asked: { outcome: "not_sent" } };
  const guarded = guard(payload);
  // A record's offered add, such as a channel's videos, is still an add,
  // whose answer can't be asked again: its tasks are asked for a page at a
  // time, as the add tool asks.
  const sent = method === "add" ? { ...guarded, page: { limit: PAGE } } : guarded;
  const answered = await answer(core, method, sent, signal);
  // What the core refused before the person was asked is said beside what their yes did.
  const report =
    said === undefined || said.refused.length === 0
      ? answered
      : { ...answered, results: [...(answered["results"] as ReadonlyArray<Obj>), ...said.refused] };
  // Files the trash won't take (forGood.ts); `write` never deletes them.
  const forGood = destroys && method === "remove" ? forGoodOf(unwrap(report) as Obj) : undefined;
  if (forGood !== undefined && payload["dryRun"] !== true)
    return forms === true
      ? new Ask(...forGoodForm(forGood, report, await namesOf(core)))
      : { ...report, askPerson: { forGood: forGood.files.length } };
  // Where nothing can ask them, the skip names the command they run.
  const setting = settingSkip(report);
  if (setting !== undefined && forms === true && payload["dryRun"] !== true)
    return new Ask(...settingForm(setting, payload));
  // Past 1,000 downloads, or an unknown number, the yes is the person's,
  // never the agent's: the size to put to them, as data.
  const links = linksSkip(report);
  if (links !== undefined && forms === true && payload["dryRun"] !== true)
    return new Ask(...linksForm(links));
  if (links !== undefined) return { ...report, askPerson: { links } };
  const texts =
    payload["dryRun"] === true ? undefined : textsAsked(report, payload, forms === true);
  if (texts !== undefined) return "form" in texts ? new Ask(...texts.form) : texts.told;
  // What would go to the trash, and stay (contract `TrashQuestion`).
  const trash = (report["results"] as ReadonlyArray<Obj> | undefined)?.flatMap((x) =>
    x["trash"] === undefined ? [] : [x["trash"]],
  );
  if (trash !== undefined && trash.length > 0) return { ...report, askPerson: { trash } };
  const size = sizeSkip(report);
  return size === undefined ? report : { ...sizeWorded(report), askPerson: { sizeOk: size } };
};

// The core's names, which a form's words are said with; none where it won't say.
const namesOf = (core: Core): Promise<Names> =>
  core.call("find", namesQuery).then(names, () => noNames);

const write: Tool = {
  name: "write",
  description:
    "Do what a record offers or change what you may change: pause, resume, retry, a fix or a question's answer, settings, profiles, your defaults, a download's choices, a vote to Arroxy's makers for a coming feature or a language Arroxy has no words for (the vote ref). Where a look-up of a video the person has, or has in Downloads, offers download_again beside its Download or its question's answer, only download_again makes another copy: write it when they want one. To make a profile or a profile group, give its ref a key of your own and its patch new: true, so a retried call never makes a second. Never deletes: use delete for that. A report to Arroxy's developers is the feedback record's action. Links of downloads go with it only on the person's yes: write send_report_with_links with the downloads of the record's links in its links slot, and a host with forms then asks the person itself; send_report asks nothing and sends none. Where an answer has askPerson.links, show the person each title and link and ask, and only on their yes send it again with those downloads as links and linksOk.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  inputSchema: {
    type: "object",
    properties: {
      call: { type: "object", description: "An action's call, exactly as the record offered it." },
      fill: FILL,
      edit: { type: "object", description: `An edit's payload. ${payloadWords("edit")}` },
    },
    required: [],
  },
  run: writes(false),
};

const del: Tool = {
  name: "delete",
  description:
    'Delete what can\'t come back: cancel a download and its partial files, remove a record, a sign-in\'s cookies, a result\'s files, or change a downloaded file itself (an action such as change container, loudness tags or embed, whose old file goes to the OS trash). Your agent host asks first. It also resets Arroxy, a part at a time: get {"ref": {"_tag": "reset_arroxy"}} says what each part would take; send its action with its slot naming the parts, and a host with forms asks the person itself, whatever yes is in it. Where an answer has askPerson.reset, show the person each of its parts with its count, and only on their yes send it again with the parts they picked as parts and its revision as shown.',
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  inputSchema: {
    type: "object",
    properties: {
      call: { type: "object", description: "An action's call, exactly as the record offered it." },
      fill: FILL,
      edit: { type: "object", description: `An edit's payload. ${payloadWords("edit")}` },
      remove: { type: "object", description: `A remove's payload. ${payloadWords("remove")}` },
      ...(servesFolders(schema())
        ? {
            foldersOk: {
              type: "array",
              items: { type: "string" },
              description:
                "Taking folders out of the Library: the id of each the person agreed to, asked about since the answer's askPerson.folders named it.",
            },
          }
        : {}),
    },
    required: [],
  },
  run: writes(true),
};

/** The eight tools, in the order a host lists them. */
export const tools: ReadonlyArray<Tool> = [
  describeTool,
  plan,
  addTool(searches),
  get,
  find,
  wait,
  write,
  del,
];

// ---- results

const RECORD_SMALLER =
  "ask for a narrower record, get the record by its ref, which leaves out its biggest parts, or read a part of it by a dotted path in get's or find's fields, such as state.question.prompts.";

const tooBig = (tool: Tool) => ({
  code: "too_big",
  message: `This answer is over ${RESULT_LIMIT} characters, more than one result holds, and can't be made smaller: ${tool.smaller ?? RECORD_SMALLER}`,
});

const result = (value: Obj, isError: boolean): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value as { [k: string]: unknown },
  ...(isError ? { isError: true } : {}),
});

// Refuses a field `tool`'s schema doesn't name, which a tool that reads only
// some of its input would drop without a word: a `dryRun` beside a `remove`
// would delete.  The answer shows the call with the field inside its payload,
// unless that is long.  A `remove` given to `write` has words of its own (`composed`).
const onlyNamed = (tool: Tool, args: Obj) => {
  const takes = Object.keys(tool.inputSchema["properties"] as Obj);
  const other = Object.keys(args).filter((k) => !takes.includes(k) && k !== "remove");
  if (other.length === 0) return;
  const said = `Nothing was sent: ${tool.name} takes ${takes.join(", ")}, not ${other.join(", ")}.`;
  const payload = PAYLOADS.find((k) => takes.includes(k) && args[k] !== undefined);
  if (payload === undefined) throw new Bad(said);
  const beside = Object.fromEntries(other.map((k) => [k, args[k]]));
  const right = JSON.stringify({ [payload]: { ...object(args[payload], payload), ...beside } });
  const example = right.length > 300 ? "" : `: ${tool.name} ${right}`;
  throw new Bad(`${said} What belongs to the ${payload} goes inside it${example}`);
};

/**
 * Runs `tool`: its answer as JSON in `structuredContent` and in one text
 * block; a core's refusal as the core sent it, and a failure as a code with
 * its words, both marked as errors, so the agent reads what to change; a
 * form for the person (`Ask`) as the tool gave it, for the server to send.
 */
export const call = async (
  tool: Tool,
  args: Obj,
  core: Core,
  host: Host = {},
): Promise<{ readonly result: CallToolResult | Ask; readonly outdated: boolean }> => {
  try {
    const given = unwrap(args) as Obj;
    onlyNamed(tool, given);
    const answered = await tool.run(given, core, host);
    if (answered instanceof Ask) return { result: answered, outdated: false };
    // A result nothing shrinks (a record with no ref, a projection over the limit) is said, never cut by a host.
    // Only a read: an add or a write has taken effect, and its answer is the
    // agent's only refs to it, told short (shortened.ts).
    if (tool.annotations.readOnlyHint !== true)
      return {
        result: result(shortened(answered), false),
        outdated: false,
      };
    return JSON.stringify(answered).length > RESULT_LIMIT
      ? { result: result(tooBig(tool), true), outdated: false }
      : { result: result(answered, false), outdated: false };
  } catch (e) {
    if (e instanceof CallFailed)
      return { result: result(shortened(e.body, true), true), outdated: e.outdated };
    if (e instanceof Bad)
      return { result: result({ code: "bad_input", message: e.message }, true), outdated: false };
    throw e;
  }
};
