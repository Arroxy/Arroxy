// The commands built from the core's schema (main.ts): per
// record type `list`, `show` and `set` where they apply, and one subcommand
// per action the type offers.  A verb only fills the action's slots and
// picks which action by code and params.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect, Option, Schema, Stream } from "effect";
import { Argument, Command, Flag, type GlobalFlag } from "effect/cli";
import { bytesOf, formatBytes } from "@arroxy/client/bytes";
import { afterForGood, forGoodOf } from "@arroxy/client/forGood";
import { bothForget, type Forgets, forgetsIn, forgetsText } from "@arroxy/client/forgets";
import { lengthText } from "@arroxy/client/length";
import { typedLink } from "@arroxy/client/links";
import { lyricsFrom } from "@arroxy/client/lyrics";
import { partWord } from "@arroxy/client/partWord";
import { dayAhead, startTimeAhead } from "@arroxy/client/startTime";
import { formatDateTime, formatPercent, formatTime } from "@arroxy/client/format";
import { type Fill, fillSlots, type SlotValues } from "@arroxy/client/slots";
import type { ActionInfo, Field, SchemaView, TypeInfo } from "@arroxy/client/schema";
import {
  checksLink,
  keptOf,
  rowNoticeOf,
  soonOver,
  type Task,
  triesSameAccount,
  troubleFixes,
} from "@arroxy/client/status";
import {
  codeKey,
  type Coded,
  type LeftOut,
  profileFromText,
  routeFixIn,
} from "@arroxy/client/text";
import { FindPage } from "@arroxy/contract/calls";
import { placeNames, recordedStates } from "@arroxy/contract/base";
import { actions as actionMessages, skips } from "@arroxy/contract/codes";
import { noInstallReasons } from "@arroxy/contract/outcomes";
import { toolStates } from "@arroxy/contract/records";
import { HowMany } from "@arroxy/contract/values";
import { forward, read } from "@arroxy/contract/decode";
import { PlanAnswer } from "@arroxy/contract/plan";
import { commandLine, jsonTyped, jsonWord, pathTyped, shellWord } from "@arroxy/os/commandLine";
import { lengthTyped } from "@arroxy/client/length";
import { type FieldFlags, fieldFlags, flagName, keyOf, overFlags, valueOf } from "./flags.ts";
import { decidedLegend, picksText } from "./why.ts";
import { coreStopped, dataFolder } from "./core.ts";
import { Core, refused } from "./fixed.ts";
import { feedbackSend, feedbackText, noAddress } from "./feedback.ts";
import { lineValueWords } from "./links.ts";
import { askCommand, voteFeature, voteLanguage, voteText } from "./vote.ts";
import { aiCommands } from "./ai.ts";
import {
  telegramCommands,
  telegramLines,
  telegramState,
  webhookCommands,
  webhookLines,
  webhookState,
} from "./telegram.ts";
import { resetCommand } from "./reset.ts";
import { importBring, importedParts, importText, noQuestion } from "./import.ts";
import { goBackText, noWayBack } from "./go-back.ts";
import { notesText } from "./notes.ts";
import {
  answerLine,
  asksLines,
  continuesText,
  refusedText,
  startOverTells,
  exitOf,
  notFound,
  reportAdded,
  searchesFor,
  restartLine,
  settle,
  timeoutFlag,
} from "./follow.ts";
import { canAsk, confirmed, emit, exact, Exit, exitCodes, Json, secret, stdout } from "./out.ts";
import {
  actionHelp,
  folderFacts,
  searchActionHelp,
  appOnly,
  callCommand,
  entryFlagTable,
  recordAt,
  reportCommand,
  shownInTerminal,
  named,
  nounHelp,
  nounOf,
  wordsOf,
  refText,
  refWords,
  absentText,
  reportWrite,
  namingTranslator,
  sendTexts,
  showExamples,
  sizeText,
  actionText,
  updateLines,
} from "./report.ts";
import { language, say, wordsFor } from "./say.ts";
import { howManyValue, lengthOf, onCore, setPairs, stateOf, usage, usageSay } from "./values.ts";
import {
  inputText,
  measureText,
  noticeLines,
  pageHeadLines,
  pageProblemText,
  pageRowLine,
  plainWording,
  recordName,
  rowLength,
  type SetTakes,
  setTakesOf,
  siteRecordLine,
  signInLine,
  type TaskWait,
  Wording,
} from "./words.ts";
import { hitLines, passageLines, passagePageLines, transcriptLines } from "./transcripts.ts";

type Obj = { readonly [k: string]: unknown };
type Needs =
  | GlobalFlag.Setting.Identifier<"json">
  | GlobalFlag.Setting.Identifier<"no-input">
  | Core;
// A command built at run time: its name and input are the schema's.
type Built = Command.Command<any, any, any, any, Needs>;
type Mutable = { [k: string]: unknown };

// The notices of a file that began again from the beginning by itself.
const startedOver: ReadonlySet<string> = new Set(["started_over", "started_over_drive"]);
const kebab = (code: string) => code.replaceAll("_", "-");

// The values a command's flags gave, with `--set`'s over them.
const withSet = (given: Mutable, input: Obj) =>
  Effect.flatMap(setPairs(input["set"] as ReadonlyArray<string>), (pairs) => {
    for (const [k, v] of pairs) given[k] = overFlags(given[k], v);
    return withNamed(given);
  });

// A filter whose lists are named as an item is, and whose folders of the
// person's own as `folderRef` takes them.  A folder that isn't there is
// refused: it would read as an empty one.
const withNamed = (where: Mutable) =>
  Effect.gen(function* () {
    if (Array.isArray(where["list"]))
      where["list"] = yield* Effect.forEach(where["list"] as ReadonlyArray<unknown>, (word) =>
        typeof word === "string" ? itemKeyOf(word, "list") : Effect.succeed(word),
      );
    const named = where["inFolder"];
    if (!Array.isArray(named)) return where;
    where["inFolder"] = yield* Effect.forEach(named as ReadonlyArray<string>, (word) =>
      Effect.flatMap(foldersNamed(word), (those) =>
        those.length === 1
          ? Effect.succeed((those[0]!["ref"] as Obj)["id"])
          : those.length > 1
            ? severalFolders(word, those)
            : Effect.andThen(
                emit("error", { code: "not_found" }, () =>
                  absentText("folder", { ref: { _tag: "own_folder", id: word } }, true),
                ),
                Effect.fail(new Exit({ code: exitCodes.failed })),
              ),
      ),
    );
    return where;
  });

// A ref from its short form: one field takes the word, two `<first>/<second>`,
// such as an item's `<site>/<id>` or a passage's `<result>/<start in ms>`.
// A ref's fields that name nothing but say how the read is made, which only a
// ref given as JSON takes here.
const readOptions = new Set(["readOffered"]);
const refFields = (t: TypeInfo) => {
  const seen = new Map<string, Field>();
  for (const v of t.variants)
    for (const f of v.ref) if (!readOptions.has(f.key) && !seen.has(f.key)) seen.set(f.key, f);
  return [...seen.values()];
};
// Whether a type's ref, of several fields, takes a flag per field beside its
// word (`refOf`): not an entry, a listed entry or an item's key, which are
// named their own way.
const refFlagged = (t: TypeInfo) => {
  const fields = refFields(t);
  return (
    t.type !== "entry" &&
    t.type !== "listed" &&
    fields.length > 1 &&
    !(fields.length === 2 && fields[0]!.key === "site" && fields[1]!.key === "id")
  );
};
// Whether the type's ref names the language its words come in.
const takesLanguage = (t: TypeInfo) =>
  t.variants.some((v) => v.ref.some((f) => f.key === "language"));
// A type named by the type alone: the queue, or the global defaults beside
// each library type's.
const byType = (t: TypeInfo) => t.variants.some((v) => v.ref.every((f) => !f.required));
// An item's key, `<site>/<id>`, or a link typed as `add` takes one
// (`typedLink`), which the core resolves as `plan` does, asking no site:
// what it names, its list first for `list`.  A generic site's key is its
// host and its id the link's path, so `example.com//clip.mp4`, as Arroxy
// prints it: a key, though it reads as a link without its scheme.  A word that
// is neither, such as a title, is refused with the command that finds its key:
// `noun`'s list.
const itemKeyOf = (word: string, want: "item" | "list", noun = "item") =>
  Effect.gen(function* () {
    const i = word.indexOf("/");
    // `https://…` is a link: its scheme ends where its slashes start.
    const generic = i > 0 && word[i + 1] === "/" && !word.slice(0, i).endsWith(":");
    const url = generic ? undefined : typedLink(word);
    if (url === undefined) {
      if (i > 0) return { site: word.slice(0, i), id: word.slice(i + 1) } as Obj;
      return yield* usage(() =>
        [
          say(want === "list" ? "tree.nameListAs" : "tree.nameItemAs", { form: "<site>/<id>" }),
          say("tree.findItsName", {
            command: commandLine(["arroxy", noun, "list", "--text", word]),
          }),
        ].join("\n"),
      );
    }
    const answer = yield* send({
      _tag: "plan",
      of: { _tag: "add", inputs: [{ _tag: "link", url }] },
    });
    const input = read(PlanAnswer, answer).planned[0]?.input;
    const sent = read(PlanAnswer, exact(answer)).planned[0]?.input;
    const item = sent?.item?.key as Obj | undefined;
    const list = sent?.list?.key as Obj | undefined;
    // A list is an item too, never the other way round.
    const key = want === "list" ? list : (item ?? list);
    if (key !== undefined) return key;
    const ignored = input?.ignored;
    const why = ignored === undefined ? undefined : (yield* Wording).code("ignored", ignored);
    yield* emit(
      "error",
      {
        code: "names_none",
        want,
        link: word,
        input: ((answer["planned"] as ReadonlyArray<Obj> | undefined)?.[0] ?? {})["input"],
      },
      () => say("tree.coreNamesNo", { want, word, why: why === undefined ? "none" : String(why) }),
    );
    return yield* new Exit({ code: exitCodes.failed });
  });

const entryFlags = Object.fromEntries(
  Object.entries(entryFlagTable).map(([k, { name, what }]) => [
    k,
    Flag.String(name).pipe(Flag.withDescription(what), Flag.optional),
  ]),
) as { readonly [K in keyof typeof entryFlagTable]: Flag.Flag<Option.Option<string>> };
const entryFlagNames = Object.values(entryFlagTable).map(({ name }) => name);
// An entry flag given with no list to find the entry in, which would
// otherwise be dropped, reaching every entry.
const strayEntryFlags = (t: TypeInfo, input: Obj) =>
  t.type === "entry" &&
  Object.keys(entryFlagTable).some((k) => {
    const v = input[k];
    return Option.isOption(v) && Option.isSome(v);
  })
    ? usageSay("tree.entryFlagsNeedList", { flags: `--${entryFlagNames.join(", --")}` })
    : Effect.void;

// An entry's ref from its list and its flags, as `refText` writes it.
const entryRef = (list: string, input: Obj) =>
  Effect.gen(function* () {
    const opt = (k: string) => Option.getOrUndefined(input[k] as Option.Option<string>);
    const given = (["refAt", "refId", "refItem"] as const).filter((k) => opt(k) !== undefined);
    if (given.length !== 1) return yield* usageSay("tree.entryOneOf");
    const k = given[0]!;
    const value = opt(k)!;
    const request = opt("refRequest");
    return {
      _tag: "entry",
      list: yield* itemKeyOf(list, "list"),
      at: { [entryFlagTable[k].at]: k === "refItem" ? yield* itemKeyOf(value, "item") : value },
      ...(request === undefined ? {} : { [entryFlagTable.refRequest.field]: request }),
    } as Obj;
  });

// A ref from `--ref`'s JSON, else from its word and, for a type whose ref
// takes them (`refFlagged`), `given`, the fields its flags gave.
const refOf = (
  t: TypeInfo,
  word: string | undefined,
  json: string | undefined,
  input: Obj,
  given: Obj = {},
  // The noun whose `list` shows an item's key, where the type is an item.
  noun = "item",
) => {
  if (json !== undefined)
    return Effect.try({ try: () => JSON.parse(jsonTyped(json)) as Obj, catch: () => json }).pipe(
      Effect.catch(() => usageSay("tree.refJson")),
    );
  const fields = refFields(t);
  if (refFlagged(t)) return flaggedRef(t, word, given);
  if (word === undefined)
    return byType(t)
      ? // A type whose ref takes a language is asked in the one this terminal shows, as the window
        // asks in its own; `--json` stays in English, as the CLI's own words do.
        Effect.map(takesLanguage(t) ? Json : Effect.succeed(true), (asJson) => {
          return (
            asJson || !takesLanguage(t) ? { _tag: t.type } : { _tag: t.type, language: language() }
          ) as Obj;
        })
      : ownSubcommands(t).has("list")
        ? usageSay("tree.nameFromList", { words: wordsOf(nounOf(t.type)), noun: nounOf(t.type) })
        : usageSay("tree.nameIt", { words: wordsOf(nounOf(t.type)) });
  if (t.type === "entry") return entryRef(word, input);
  if (t.type === "listed") return listedRef(word);
  // A ref made of an item's key (`site` and `id`), such as an item's own:
  // `<site>/<id>`, or a link the core resolves.
  if (fields.length === 2 && fields[0]!.key === "site" && fields[1]!.key === "id")
    return Effect.map(itemKeyOf(word, "item", noun), (key) => ({ _tag: t.type, ...key }) as Obj);
  if (t.type === "own_folder") return folderRef(word);
  if (fields.length === 1) return Effect.succeed({ _tag: t.type, [fields[0]!.key]: word } as Obj);
  return usageSay("tree.namedWithRef", { words: wordsOf(nounOf(t.type)) });
};

// The folders of the person's own that `word` names: the one with that key or
// at that path, as the shell reads it or under the person's home, else each
// of that name.
const foldersNamed = (word: string) =>
  Effect.gen(function* () {
    const page = yield* send({ _tag: "find", of: { _tag: "own_folder", where: {} } });
    const folders = (page["records"] as ReadonlyArray<Obj> | undefined) ?? [];
    const typed = path.resolve(pathTyped(word).replace(/^~(?=[\\/]|$)/, () => os.homedir()));
    // The core keeps where the folder really is, past any link to it.
    const real = yield* Effect.sync(() => {
      try {
        return fs.realpathSync.native(typed);
      } catch {
        return typed;
      }
    });
    const one = folders.filter(
      (f) => (f["ref"] as Obj)["id"] === word || f["path"] === typed || f["path"] === real,
    );
    return one.length > 0 ? one : folders.filter((f) => f["message"] === word);
  });
const severalFolders = (name: string, those: ReadonlyArray<Obj>) =>
  usage(() =>
    [say("tree.severalFolders", { name }), ...those.map((f) => `  ${String(f["path"])}`)].join(
      "\n",
    ),
  );
const folderRef = (word: string) =>
  Effect.flatMap(foldersNamed(word), (those) =>
    those.length > 1
      ? severalFolders(word, those)
      : Effect.succeed((those[0]?.["ref"] ?? { _tag: "own_folder", id: word }) as Obj),
  );

// A ref of several fields: its flags give any of them, and the word the last
// required field they leave, such as a page's address or the words typed
// into a search box, or an item by `<site>/<id>` or a link, as for its thumbnail.  With no flag, a word `<a>/<b>` gives two required
// fields, as `refText` writes the ref, and reads back what `refWords`
// writes there: a number is its raw value, so a passage printed as
// `r1/5000` starts at 5000 ms.  Any other word, and a lone word beside the
// flags, for a field that takes no text is typed as its flag would type it,
// so `--result r1 90` starts at 90 s, as `--at 90` does.
const flaggedRef = (t: TypeInfo, word: string | undefined, given: Obj) => {
  const required = refFields(t).filter((f) => f.required);
  const left = required.filter((f) => given[f.key] === undefined);
  const named = (more: Obj) => Effect.succeed({ _tag: t.type, ...given, ...more } as Obj);
  const typed = (f: Field, text: string) => (f.takes.includes("string") ? text : valueOf(f, text));
  const printed = (f: Field, text: string) =>
    !f.takes.includes("string") && /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : typed(f, text);
  if (word === undefined && left.length === 0 && Object.keys(given).length > 0) return named({});
  if (word !== undefined && left.length === 1)
    return left[0]!.key === "item"
      ? Effect.flatMap(itemKeyOf(word, "item"), (item) => named({ item }))
      : named({ [left[0]!.key]: typed(left[0]!, word) });
  const i = word?.indexOf("/") ?? -1;
  if (word !== undefined && left.length === 2 && Object.keys(given).length === 0 && i > 0)
    return named({
      [left[0]!.key]: printed(left[0]!, word.slice(0, i)),
      [left[1]!.key]: printed(left[1]!, word.slice(i + 1)),
    });
  const last = required.at(-1);
  const form = [
    ...(last === undefined ? [] : [`<${flagName(last.key)}>`]),
    ...required.slice(0, -1).map((f) => `--${flagName(f.key)} <${flagName(f.key)}>`),
  ].join(" ");
  return usageSay("tree.refForm", { words: wordsOf(nounOf(t.type)), form });
};

// What a task's question lists, as `find` takes it: its entries prompt's
// own set, whose walk is the listing the question shows now.
const listingOf = (task: string) =>
  Effect.gen(function* () {
    const record = yield* send({ _tag: "get", ref: { _tag: "task", id: task } });
    if (record["_tag"] === "absent")
      return yield* emit("record", record, () => absentText("task", record, true)).pipe(
        Effect.andThen(Effect.fail(new Exit({ code: exitCodes.failed }))),
      );
    const prompts = (stateOf(record).fields["question"] as Obj | undefined)?.["prompts"];
    const of = ((prompts as ReadonlyArray<Obj> | undefined) ?? []).find(
      (p) => p["_tag"] === "entries",
    )?.["listed"] as Obj | undefined;
    const listed = of?.["of"] as Obj | undefined;
    if (listed === undefined) return yield* usageSay("tree.noListing", { task });
    return listed;
  });
// A listed entry as `refWords` names it, `<task>/<entry>`, in the listing
// the task's question shows now.
const listedRef = (word: string) => {
  const i = word.indexOf("/");
  if (i <= 0) return usageSay("tree.listedWords");
  return Effect.map(listingOf(word.slice(0, i)), (of) => ({
    _tag: "listed",
    walk: (of["where"] as Obj)["walk"],
    entry: word.slice(i + 1),
  }));
};

const send = (call: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const { _tag, ...payload } = call;
    return (yield* core.call(String(_tag), payload)) as Obj;
  });

// Prints the notices `call`'s dry run reports, and gives their codes: what the
// person should know before it is sent.  Nothing with --json, whose reader gets
// them on the write's report.
const tellFirst = (call: Obj) =>
  Effect.gen(function* () {
    if (yield* Json) return [];
    const report = yield* send({ ...call, dryRun: true });
    const notices = [
      ...((report["results"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap(
        (r) => (r["notices"] as ReadonlyArray<Obj> | undefined) ?? [],
      ),
      ...((report["notices"] as ReadonlyArray<Obj> | undefined) ?? []),
    ];
    const w = yield* Wording;
    for (const line of notices.flatMap((n) => noticeLines(w, n))) yield* stdout(line);
    return notices.map((n) => String(n["code"]));
  });

// The line that says what goes for good with a removal; none for nothing.
const goesForGood = (of: Forgets) => forgetsText(wordsFor(), language(), of);

// An action with where it sits on its record: `from` as `--from` takes it,
// absent for the record's own.
interface Placed {
  readonly from?: string;
  readonly action: Obj;
}
const own = (o: unknown) => ((o as Obj | undefined)?.["actions"] as ReadonlyArray<Obj>) ?? [];
const placed = (from: string | undefined, acts: ReadonlyArray<Obj>): ReadonlyArray<Placed> =>
  acts.map((action) => (from === undefined ? { action } : { from, action }));
// Every action a record carries, its own and those on its failure, hold,
// question and notices.
const placesOf = (record: Obj): ReadonlyArray<Placed> => [
  ...placed(undefined, own(record)),
  // Save as new, Update and Back: the record's own, with no `--from`.
  ...placed(undefined, (record["profileActions"] as ReadonlyArray<Obj> | undefined) ?? []),
  ...placed("failure", own(stateOf(record).fields["failure"])),
  ...placed("hold", own((stateOf(record).fields["wait"] as Obj | undefined)?.["hold"])),
  ...placed("question", own(stateOf(record).fields["question"])),
  ...((record["notices"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap((n) =>
    placed(`notice:${String(n["id"] ?? n["code"])}`, own(n)),
  ),
];
// The actions at the place `--from` names.
const placedAt = (all: ReadonlyArray<Placed>, from: string) =>
  all.filter((p) => (from === "own" ? p.from === undefined : p.from === from));
// The actions where `from` says, or every one the record carries.
const actionsAt = (record: Obj, from: string | undefined): ReadonlyArray<Placed> | undefined => {
  const all = placesOf(record);
  if (from === undefined) return all;
  const there = placedAt(all, from);
  const known = ["own", "failure", "hold", "question"].includes(from) || from.startsWith("notice:");
  return there.length > 0 || known ? there : undefined;
};

// What an action's slots take from the flags: `--folder` and `--file`,
// resolved against the working directory while the core is local, except a
// folder the core takes as typed, such as a place, and a path under `~`,
// which the core reads under its own home; `--name`; `--how-many`;
// and `--omit` and `--include`, which move rows of a change list in or out
// of the choices the call leaves out (the rows marked `leftOut`, plus
// `--omit`, less `--include`).  The slot walk is `client`'s (`fillSlots`);
// this words what it found in the flags' terms.  `missing`: the first slot
// this CLI has nothing for, such as a kind a newer core added; `bad`: the
// catalog sentence that says what a flag's value got wrong, but for the
// action's label.
interface Fills extends Omit<SlotValues, "omit" | "include"> {
  readonly omit?: ReadonlyArray<string>;
  readonly include?: ReadonlyArray<string>;
}
const fillsFor = (
  action: Obj,
  o: Fills,
):
  | { readonly fills: ReadonlyArray<Fill> }
  | { readonly missing: string }
  | {
      readonly bad: { readonly key: string; readonly values: Readonly<Record<string, string>> };
    } => {
  const f = fillSlots(
    exact(action),
    {
      ...o,
      ...(o.omit === undefined ? {} : { omit: o.omit.map(keyOf) }),
      ...(o.include === undefined ? {} : { include: o.include.map(keyOf) }),
    },
    onCore,
  );
  if (!("bad" in f)) return f;
  const b = f.bad;
  const takesNo = (flag: string) => ({ bad: { key: "tree.takesNo", values: { flag } } });
  return b.kind === "position"
    ? { bad: { key: "tree.toPosition", values: { given: b.given } } }
    : b.kind === "row"
      ? {
          bad: {
            key: "tree.notARow",
            values: { row: flagName(b.row), rows: b.rows.map(flagName).join(", ") },
          },
        }
      : b.need === "choices"
        ? { bad: { key: "tree.takesNoChoices", values: {} } }
        : b.need === "omit"
          ? { bad: { key: "tree.takesNoOmit", values: {} } }
          : takesNo(b.need === "byteRate" ? "--speed-limit" : `--${flagName(b.need)}`);
};

// The actions that ask for a language, of the types whose commands take one.
const spoken = (t: TypeInfo) => t.actions.some((a) => asksLanguage.has(a.code));
const asksLanguage: ReadonlySet<string> = new Set(["get_model", "say_language", "translate_text"]);
// The flags every action command has; its params' and the filters' come
// after them.
const actionFixed = (t: TypeInfo) => [
  "ref",
  "set",
  "from",
  "yes",
  "to",
  "folder",
  "file",
  "name",
  "omit",
  "include",
  ...(t.type === "task" || t.type === "add" ? ["speed-limit", "start-at"] : []),
  ...(t.type === "entry" ? entryFlagNames : []),
  ...(t.type === "add" ? ["how-many"] : []),
  ...(t.type === "result" ? ["for-good"] : []),
  ...(spoken(t) ? ["language"] : []),
  ...(t.type === "item" ? ["unknown-too", "for-good"] : []),
];

// The flags every `list` command has; the filters' come after them.
const listFixed = ["set", "sort", "reverse", "limit", "after", "count-by"];

type Verbs = { readonly [code: string]: string };
/**
 * A second noun over one record type: the same commands, over the part of
 * its records a person means by the noun.
 */
interface Shelf {
  readonly noun: string;
  readonly help: string;
  /** The actions it has, each by its verb here. */
  readonly verbs: Verbs;
  /** What `list` keeps besides what its flags, `asked`, say, which stand over it. */
  readonly where: (asked: Obj) => Obj;
  readonly sort: (asked: Obj) => string | undefined;
  /** `beside`: what `read` gave. */
  readonly line: (r: Obj, beside: ReadonlyMap<string, Obj>) => string;
  /** What the lines need besides a page's own records, by the key its `line` looks it up by. */
  readonly read: (
    records: ReadonlyArray<Obj>,
  ) => Effect.Effect<ReadonlyMap<string, Obj>, Effect.Error<ReturnType<typeof send>>, Core>;
  /** What an empty list says; nothing where its flags left none. */
  readonly none: (asked: Obj) => ReadonlyArray<string> | undefined;
  /** Commands of its own, over what the noun's others read a record by. */
  readonly more: (a: {
    readonly ref: Argument.Argument<Option.Option<string>>;
    readonly refJson: Flag.Flag<Option.Option<string>>;
    readonly pick: (input: Obj) => ReturnType<typeof refOf>;
  }) => ReadonlyArray<Built>;
}

// What a shelf's page says of each record, and of none.
const shelfLines = (shelf: Shelf, json: Obj, asked: Obj) =>
  Effect.gen(function* () {
    const records = (json["records"] as ReadonlyArray<Obj> | undefined) ?? [];
    const beside = (yield* Json) ? new Map<string, Obj>() : yield* shelf.read(records);
    const none = shelf.none(asked);
    return {
      of: (r: Obj) => shelf.line(r, beside),
      ...(none === undefined ? {} : { none }),
    };
  });

// What a type's noun has, for printing commands a user can run: its own
// subcommands, which an action code with one of their names gives way to
// (sent with `call`), and the filters' flags each action's command takes,
// past its params'.
interface NounCommands {
  readonly own: ReadonlySet<string>;
  readonly filterFlagsOf: (code: string) => FieldFlags;
  readonly paramFlagsOf: (code: string) => FieldFlags;
  /** An action's params' keys, in the catalog's order. */
  readonly paramKeysOf: (code: string) => ReadonlyArray<string>;
  /** The subcommand an action's code is, as `verbOf` names it. */
  readonly verb: (code: string) => string;
  /** The noun that has it, where this one, a `Shelf`, has only some of its type's. */
  readonly elsewhere: (code: string) => string | undefined;
  /** What its `set` takes, for `callCommand`; nothing of another type's. */
  readonly setTakes: SetTakes;
  /** Whether an action takes files off Arroxy's records, and with them the texts it made of them. */
  readonly forgets: (code: string) => boolean;
}
// Those actions.  An item's Move to trash has a question of its own (`trashItem`).
const forgetting: ReadonlySet<string> = new Set([
  "remove",
  "remove_folder",
  "forget_not_found",
  "take_out_file",
]);
// The types whose files Arroxy makes texts of, where the core makes any.
const hasTexts = (t: TypeInfo) =>
  t.type === "own_folder" ||
  t.actions.some((a) => a.code === "remove_text" || a.code === "take_out_file");
// An action's command's flags: its params', then the filters'.
const actionFlags = (t: TypeInfo, params: ReadonlyArray<Field>) => {
  const own = fieldFlags(params, actionFixed(t));
  return { own, filters: fieldFlags(t.filters ?? [], [...actionFixed(t), ...own.names]) };
};
const nounCommands = (t: TypeInfo, verbs?: Verbs): NounCommands => ({
  own: ownSubcommands(t),
  filterFlagsOf: (code) =>
    actionFlags(t, t.actions.find((a) => a.code === code)?.params ?? []).filters,
  paramFlagsOf: (code) => actionFlags(t, t.actions.find((a) => a.code === code)?.params ?? []).own,
  paramKeysOf: (code) => (t.actions.find((a) => a.code === code)?.params ?? []).map((f) => f.key),
  verb: (code) => verbs?.[code] ?? verbOf(t, code),
  elsewhere: (code) =>
    verbs === undefined || verbs[code] !== undefined ? undefined : nounOf(t.type),
  setTakes: setTakesOf([t]),
  forgets: (code) => forgetting.has(code) && hasTexts(t),
});
// An action's subcommand: its code in kebab case, less a last word that
// repeats the noun it sits under (`profile duplicate`, not
// `profile duplicate-profile`), unless that shorter name is taken.
const verbOf = (t: TypeInfo, code: string) => {
  const special = specialVerbs[t.type]?.[code];
  if (special !== undefined) return special;
  const suffix = `_${t.type}`;
  if (!code.endsWith(suffix)) return kebab(code);
  const short = kebab(code.slice(0, -suffix.length));
  const taken =
    ownSubcommands(t).has(short) ||
    Object.values(specialVerbs[t.type] ?? {}).includes(short) ||
    t.actions.some((a) => a.code !== code && kebab(a.code) === short);
  return taken ? kebab(code) : short;
};
// The actions whose verb isn't their code's: a profile's place in the list,
// which no record offers and whose command this CLI builds itself, is `move`
// (`moveCommand`).
const specialVerbs: { readonly [type: string]: { readonly [code: string]: string } } = {
  profile: { place_profile: "move" },
  own_folder: {
    sync_folder: "sync",
    stop_sync: "stop",
    forget_not_found: "forget",
    remove_folder: "take-out",
  },
  text_model: { get_model: "get", stop_model: "stop", remove_model: "remove" },
  telegram_bot: {
    new_telegram_code: "code", // a command of its own, which waits too (telegram.ts)
    telegram_try_now: "try-now",
    disconnect_telegram: "disconnect",
  },
  ai_service: {
    check_service: "check",
    sign_in_service: "sign-in",
    stop_signing_in: "stop-signing-in",
    sign_out_service: "sign-out",
    remove_service: "remove",
  },
};
// A result's actions that make no download.  Any other, a newer core's
// included, is taken as an add of the result, whose command also takes the
// choices of the download it makes; the schema doesn't say which call an
// action sends.
const makesNoDownload: ReadonlySet<string> = new Set([
  "find_it",
  "pick_result_file",
  "use_this_file",
  "open_file",
  "open_with",
  "show_folder",
  "download_again",
  "get_transcript",
  "stop_text",
  "save_transcript",
  "make_text",
  "text_from_sound",
  "say_language",
  "translate_text",
  "stop_making_text",
  "remove_text",
  "save_note",
  "remove",
]);
// An action on a set of downloads and never on a download's own record, so the
// ones named by their ids are a set too.
const ofSetAlone = (t: { readonly type: string }, a: { readonly code: string }) =>
  t.type === "task" &&
  ["get_subtitles", "make_text", "translate_text", "stop_making_text"].includes(a.code);
// Translate for a set of downloads, which the core takes as it does for a set
// of things but offers on those alone.
const translateSet = (where: Obj): Obj => ({
  code: "translate_text",
  message: actionMessages.translate_text.message,
  call: {
    _tag: "edit",
    batch: [{ ref: { _tag: "task", where }, patch: { translate: {} } }],
  },
  slots: [
    { at: ["batch", 0, "patch", "translate", "to"], need: "language" },
    { at: ["batch", 0, "patch", "translate", "textsOk"], need: "textsOk" },
  ],
});
const aboutSubtitles =
  /^(subtitles\.(languages|sources|format|place)|extras\.subtitle.*|embed\.subtitles)$/;
// Of one record each, which `show` prints.
const alone: ReadonlySet<string> = new Set(["queue", "telegram_bot", "webhook"]);
const ownSubcommands = (t: TypeInfo): ReadonlySet<string> =>
  new Set([
    ...(t.gets ? ["show"] : []),
    ...(t.filters !== undefined && !alone.has(t.type) ? ["list"] : []),
    ...(t.filters !== undefined && t.watches ? ["watch"] : []),
    ...(t.variants.some((v) => v.spec.length > 0) ? ["set"] : []),
    ...(t.type === "task" ? ["wait"] : []),
  ]);

// What follows an action's code to reach the same records again: a
// record's short ref, or a set's filter as the flags of the action's
// command that give it.
const targetWords = (ref: Obj, flags: FieldFlags): ReadonlyArray<string> => {
  const where = ref["where"] as Obj | undefined;
  return where === undefined ? refWords(ref) : flags.words(where).flat();
};

const sourceWords: Obj = { set: "yours", built_in: "built-in", automatic: "Automatic" };
// A value in the words its flags take: a word, number or switch as itself,
// a list's items joined, and a tagged value its tag then each field by its
// flag's name (`custom; factor 2.5`), as an object is without a tag.  What
// those words would leave unclear prints as JSON: a value nested deeper, an
// empty one, or a piece holding the separator that joins it.
const valueText = (v: unknown, nested = false): string => {
  if (typeof v === "string") return v;
  if (typeof v !== "object" || v === null) return String(v);
  const joined = (pieces: ReadonlyArray<string>, by: string) =>
    pieces.length === 0 || pieces.some((p) => p.includes(by.trim()))
      ? JSON.stringify(v)
      : pieces.join(by);
  if (Array.isArray(v))
    return v.every((x) => typeof x !== "object" || x === null)
      ? joined(
          v.map((x) => valueText(x)),
          ", ",
        )
      : JSON.stringify(v);
  const { _tag, ...fields } = v as Obj;
  if (nested || (_tag !== undefined && typeof _tag !== "string")) return JSON.stringify(v);
  // A text of its own, such as a file's name, whose flag takes it as it is.
  if (_tag === undefined && Object.keys(fields).join() === "text") return String(fields["text"]);
  return joined(
    [
      ...(_tag === undefined ? [] : [String(_tag)]),
      ...Object.entries(fields).map(([k, x]) => `${flagName(k)} ${valueText(x, true)}`),
    ],
    "; ",
  );
};
// A profile action's change list, a row to a line: the choice, what
// the profile gives (and whose), this download's value, if the row waits
// for `--include`, and, on Make this your default, why the download keeps its
// own value.
const staysWords: Readonly<Record<string, string>> = {
  type_defaults: "a library type's defaults set another value",
  subtitles: "without it, subtitles would turn on or off",
};
const changeLines = (action: Obj) =>
  ((action["changes"] as ReadonlyArray<Obj> | undefined) ?? []).map((r) => {
    const before = r["before"] as Obj;
    const was =
      before["value"] === undefined
        ? "nothing set"
        : `${valueText(before["value"])} (${String(sourceWords[String(before["source"])] ?? before["source"])})`;
    const left = r["leftOut"] === true ? "  left out: --include to write it" : "";
    const stays =
      r["stays"] === undefined
        ? ""
        : `  stays as it is for this download: ${staysWords[String(r["stays"])] ?? r["stays"]}`;
    return `      ${flagName(String(r["choice"]))}: ${was} -> ${valueText(r["after"])}${left}${stays}`;
  });

// One action the record carries in two places, such as What's new on the
// record and on its notice, is one choice: the record's own, if it has it.
const once = (acts: ReadonlyArray<Placed>) => {
  const seen = new Set<string>();
  return [...acts]
    .sort((x, y) => Number(x.from !== undefined) - Number(y.from !== undefined))
    .filter(({ action: a }) => {
      const same = JSON.stringify([a["code"], a["params"] ?? {}, a["call"] ?? null]);
      if (seen.has(same)) return false;
      seen.add(same);
      return true;
    });
};

const paramsOf = (a: Obj) => (a["params"] as Obj | undefined) ?? {};

// What a command with this code and these params may send among `acts`, as
// `run` reads it: each action with the code whose params hold every one
// given, an action carried in two places counted once.
const picked = (acts: ReadonlyArray<Placed>, code: string, params: Obj) => {
  const held = once(acts).filter(
    ({ action: a }) =>
      a["code"] === code &&
      Object.entries(params).every(
        ([k, v]) => JSON.stringify(paramsOf(a)[k]) === JSON.stringify(v),
      ),
  );
  // Where several fit, a command that names none of an action's extra params
  // means the action that has none: Make this your default for every choice
  // of a profile, beside its one for each choice (`--choice`).
  const bare = held.filter(({ action: a }) => Object.keys(paramsOf(a)).every((k) => k in params));
  return held.length > 1 && bare.length > 0 ? bare : held;
};

// The params, of `keys`, that tell apart the actions sharing a code: each
// that splits what the ones before it left alike, so a label that differs
// only where the profile does adds nothing to the profile.
const tellingParams = (acts: ReadonlyArray<Obj>, keys: ReadonlyArray<string>) => {
  const kinds = (told: ReadonlyArray<string>) =>
    new Set(acts.map((a) => JSON.stringify(told.map((k) => paramsOf(a)[k] ?? null)))).size;
  return keys.reduce<ReadonlyArray<string>>(
    (told, k) => (kinds([...told, k]) > kinds(told) ? [...told, k] : told),
    [],
  );
};

// The command that sends one offered action and no other of `all`, every
// action its record carries: its verb, the records, the params that tell it
// from the others with its code, then any more of its params that narrow
// what the line picks, and where it sits, `--from own` too where nothing
// else tells it from one elsewhere. A param it lacks can't be given, so an
// action whose params another's hold, in the same place, is sent by its
// call (`arroxy call`).
const commandText = (
  noun: string,
  ref: Obj,
  n: NounCommands,
  p: Placed,
  all: ReadonlyArray<Placed>,
) => {
  const code = String(p.action["code"]);
  const its = paramsOf(p.action);
  const peers = once(all).filter((q) => q.action["code"] === code);
  const declared = n.paramKeysOf(code);
  const given = (keys: ReadonlyArray<string>) => Object.fromEntries(keys.map((k) => [k, its[k]]));
  const at = (from: string | undefined) => (from === undefined ? all : placedAt(all, from));
  const sends = (keys: ReadonlyArray<string>, from = p.from) =>
    picked(at(from), code, given(keys)).length;
  const keys = declared
    .filter((k) => its[k] !== undefined)
    .reduce<ReadonlyArray<string>>(
      (told, k) =>
        told.includes(k) || sends(told) === 1 || sends([...told, k]) === sends(told)
          ? told
          : [...told, k],
      tellingParams(
        peers.map((q) => q.action),
        declared,
      ).filter((k) => its[k] !== undefined),
    );
  // The one action that takes a link is written without its place, which nothing else shares, so
  // the link follows the task.
  const takesLink = ((p.action["slots"] ?? []) as ReadonlyArray<Obj>).some(
    (s) => s["need"] === "link",
  );
  const from =
    takesLink && sends(keys, undefined) === 1
      ? undefined
      : (p.from ?? (sends(keys) === 1 ? undefined : "own"));
  if (sends(keys, from) > 1 && p.action["call"] !== undefined)
    return callCommand(p.action["call"] as Obj, n.setTakes);
  // A file, a folder, a language or a speed the action asks for is the person's to give:
  // its flag is shown with a placeholder, so the command shown is one that runs.
  const asks = [
    ...new Set(
      ((p.action["slots"] ?? []) as ReadonlyArray<Obj>)
        .map((s) => s["need"])
        .flatMap((need) =>
          need === "file" || need === "folder"
            ? [`--${need} <${need}>`]
            : need === "byteRate" && code === "limit_speed"
              ? ["--speed-limit <speed>"]
              : need === "startAt" && code === "change_start_time"
                ? ["--start-at <time>"]
                : need === "language" && asksLanguage.has(code)
                  ? ["--language <language>"]
                  : [],
        ),
    ),
  ];
  return (
    commandLine([
      "arroxy",
      n.elsewhere(code) ?? noun,
      n.verb(code),
      ...targetWords(ref, n.filterFlagsOf(code)),
      ...n.paramFlagsOf(code).words(given(keys)).flat(),
      ...(from === undefined ? [] : ["--from", from]),
    ]) +
    (takesLink ? ' "<link>"' : "") +
    asks.map((flag) => ` ${flag}`).join("")
  );
};

// The command one offered action's line shows: its call where a command of
// the noun's own has its verb.
const lineCommand = (
  noun: string,
  ref: Obj,
  n: NounCommands,
  p: Placed,
  all: ReadonlyArray<Placed>,
) =>
  reportCommand(p.action) ??
  (n.own.has(n.verb(String(p.action["code"]))) && p.action["call"] !== undefined
    ? callCommand(p.action["call"] as Obj, n.setTakes)
    : commandText(noun, ref, n, p, all));

/**
 * The command that sends `action`, one of the actions `record` offers, as
 * `show` writes it; its call where `view` has no type for the record.
 */
export const offeredCommand = (view: SchemaView, record: Obj, action: Obj): string => {
  const t = view.types.find((x) => x.type === record["_tag"]);
  const all = placesOf(record);
  const p = all.find((q) => q.action === action);
  return t === undefined || p === undefined
    ? callCommand(action["call"] as Obj, setTakesOf(view.types))
    : lineCommand(nounOf(t.type), record["ref"] as Obj, nounCommands(t), p, all);
};

// The most of the diagnostics' log lines `show` prints, so the versions above
// them stay on the screen.
const LOG_SHOWN = 50;
// One recent download of the diagnostics: how it went, then its choices,
// each with its value where the core says it and the layer that set it.
const recentLines = (d: Obj): ReadonlyArray<string> => {
  const list = (key: string) => (d[key] as ReadonlyArray<Obj> | undefined) ?? [];
  const names = d["names"] as Obj | undefined;
  const went = [
    `${String(d["state"])}${d["code"] === undefined ? "" : ` (${String(d["code"])})`}`,
    d["site"] === undefined ? "another site" : String(d["site"]),
    ...(d["list"] === true ? ["a list"] : []),
    ...(d["kind"] === undefined ? [] : [String(d["kind"])]),
    ...(d["downloader"] === undefined ? [] : [`by ${String(d["downloader"])}`]),
    ...list("tried").map((t) => `${String(t["downloader"])} answered ${String(t["answer"])}`),
    ...(d["renamed"] === true ? ["renamed, its name was taken"] : []),
  ];
  const chosen = [
    ...list("choices").map(
      (c) =>
        `${String(c["choice"])}${c["value"] === undefined ? "" : ` ${JSON.stringify(c["value"])}`} (${String(c["layer"])})`,
    ),
    ...(names === undefined
      ? []
      : [`names ${JSON.stringify(names["pattern"])} (${String(names["layer"])})`]),
  ];
  return [
    `  download: ${went.join(", ")}, ${String(d["at"])}`,
    ...(chosen.length === 0 ? [] : [`    choices: ${chosen.join(", ")}`]),
  ];
};

// How many records an offered action reaches, as its label's tail, and for
// the queue's Resume downloads, which lifts only the queue's own pause, how
// many of the `paused` downloads stay paused after it (ARCHITECTURE.md,
// Waits, "The queue's pause has one way back").
const reachText = (a: Obj, paused: number | undefined) => {
  const reach = a["reach"] as Obj | undefined;
  const count = reach?.["count"];
  // The tasks it leaves out for another remake of their result that hasn't ended.
  const leftOut = (a["leftOut"] as Obj | undefined)?.["count"];
  const left = typeof leftOut === "number" ? ` ${say("tree.leftOut", { count: leftOut })}` : "";
  if (typeof count !== "number") return left;
  const stay =
    a["code"] === "resume_downloads" && paused !== undefined ? Math.max(0, paused - count) : 0;
  return ` ${say("tree.reach", { count, stay })}${left}`;
};

// An action's label.  An add's `accept` is always its paste's Download
// (ARCHITECTURE.md, Adds and subscriptions, "A paste is one look-up add"),
// which the catalog's `accept`, a question's, words as using the suggestion.
const labelOf = (ref: Obj, a: Obj, w: Wording) =>
  w.code(
    "action",
    (ref["_tag"] === "add" && a["code"] === "accept"
      ? { code: "download", message: "Download" }
      : a) as Coded,
  );

// One offered action's line: the command that sends it, then its words and
// `tail`; or its words and where it is done when only the app does it.
const actionLine = (
  noun: string,
  ref: Obj,
  n: NounCommands,
  w: Wording,
  p: Placed,
  all: ReadonlyArray<Placed>,
  tail = "",
) => {
  const a = p.action;
  const label = labelOf(ref, a, w);
  if (appOnly(a)) return `${label}: in the Arroxy app`;
  return `${lineCommand(noun, ref, n, p, all)}  ${label}${tail}`;
};

// Why the core lists an action unavailable, as its tail: `being_made` is a
// second remake the core would refuse (`remake_underway`, the words the
// window shows); any other state is the file's own.
const heldText = (a: Obj, w: Wording) => {
  const refused = a["refused"] as { readonly code: string; readonly message: string } | undefined;
  if (refused !== undefined) return ` ${say("tree.held", { why: w.code("skip", refused) })}`;
  const state = a["unavailable"];
  // A set's action that leaves tasks out says why in its `leftOut` tail.
  if (typeof state !== "string" || a["leftOut"] !== undefined) return "";
  const why =
    state === "being_made"
      ? w.code("skip", { code: "remake_underway", message: skips.remake_underway.message })
      : w.value(
          "RecordedState",
          state,
          (recordedStates as { readonly [k: string]: string })[state],
        );
  return ` ${say("tree.held", { why })}`;
};

const offeredText = (
  noun: string,
  ref: Obj,
  acts: ReadonlyArray<Placed>,
  n: NounCommands,
  w: Wording,
  all: ReadonlyArray<Placed> = acts,
  paused?: number,
  // What an action does that its words don't say, on a line under it.
  tells: (code: unknown) => string | undefined = () => undefined,
) => {
  const words = wordsOf(noun);
  if (acts.length === 0) return `This ${words} offers no actions now`;
  const offered = once(acts);
  return [
    `This ${"where" in ref ? `set of ${words} records` : words} offers:`,
    // What deletes something comes last.
    ...offered
      .toSorted(
        (x, y) => Number(x.action["deletes"] === true) - Number(y.action["deletes"] === true),
      )
      .flatMap((p) => [
        `  ${actionLine(noun, ref, n, w, p, all, reachText(p.action, paused))}${heldText(p.action, w)}`,
        ...[tells(p.action["code"])].flatMap((l) => (l === undefined ? [] : [`    ${l}`])),
        ...changeLines(p.action),
      ]),
  ].join("\n");
};

// A removal's report, and its question: files the trash won't take stay until
// the person says yes, here or before with `--for-good`.  What went to the
// trash is said before the question, so whoever leaves at it knows; where
// nobody can be asked, the report ends with the command that deletes them.
const reportRemoval = (sent: Obj, forGood: boolean) =>
  Effect.gen(function* () {
    const asked = forGoodOf(sent);
    const json = yield* Json;
    // Said before the yes, and to whoever has to give it in another command.
    const goes = asked && !json ? goesForGood(asked.forgets) : undefined;
    const sayGoes = goes === undefined ? Effect.void : emit("write", sent, () => goes);
    if (asked === undefined || !(forGood || (!json && (yield* canAsk)))) {
      yield* sayGoes;
      return yield* reportWrite(sent);
    }
    const remove = Effect.flatMap(Core, (core) => core.call("remove", asked.payload));
    if (json)
      return yield* reportWrite(
        afterForGood(
          sent,
          (yield* remove.pipe(Effect.tapError(() => Effect.exit(reportWrite(sent))))) as Obj,
        ),
      );
    const before = yield* Effect.exit(reportWrite(asked.soFar));
    yield* sayGoes;
    const yes = yield* confirmed(say("tree.forGoodAsk", { count: asked.files.length }), forGood);
    if (!yes) return yield* before;
    const done = (yield* remove) as Obj;
    yield* reportWrite(done);
    // What the first report refused and the yes didn't settle still fails.
    const results = afterForGood(sent, done)["results"] as ReadonlyArray<Obj>;
    if (results.some((r) => r["outcome"] === "refused"))
      return yield* new Exit({ code: exitCodes.failed });
  });

// Why the queue doesn't offer Sleep when done, as its record says.
const noSleepText = (queue: Obj, w: Wording): string | undefined =>
  typeof queue["whenDoneUnavailable"] === "string"
    ? w.code("skip", {
        code: "sleep_unavailable",
        params: { why: queue["whenDoneUnavailable"] },
        message: "",
      })
    : undefined;

// Move to trash of a thing or a list: `asked` is its dry run's answer, which
// says what would go and what stays; the yes, here or as `--yes`, sends back
// what it listed.  Things nobody recorded who asked for stay, but with
// `--unknown-too`.  Where no file may go to the trash, those that may go for
// good are asked about, as after a removal.
const trashItem = (
  asked: Obj,
  o: { readonly yes: boolean; readonly unknownToo: boolean; readonly forGood: boolean },
) =>
  Effect.gen(function* () {
    const result = (asked["results"] as ReadonlyArray<Obj>)[0]!;
    const q = result["trash"] as Obj | undefined;
    if (q === undefined) return yield* reportWrite(asked);
    const w = yield* Wording;
    const unknown = q["unknown"] as Obj | undefined;
    const code = o.unknownToo && unknown !== undefined ? "trash_unknown_too" : "trash_listed";
    const yes = (result["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === code);
    const sum = (k: string) => Number(q[k]) + (o.unknownToo ? Number(unknown?.[k] ?? 0) : 0);
    const gone = sum("notFound");
    const files = sum("files") - gone;
    const stays = q["stays"] as ReadonlyArray<Obj>;
    const left = Number(q["staying"]) - stays.length;
    const text = [
      say("tree.trashGoes", { count: files }),
      ...(gone > 0 ? [say("tree.trashGone", { count: gone })] : []),
      ...stays.map((x) =>
        say("tree.trashStays", {
          title: String(x["title"]),
          why: say(`tree.trashWhy.${String(x["why"])}`),
        }),
      ),
      ...(left > 0 ? [say("tree.trashStaysMore", { count: left })] : []),
      ...(unknown === undefined || o.unknownToo || Number(unknown["things"]) === 0
        ? []
        : [say("tree.trashUnknown", { count: unknown["things"] })]),
      ...[
        goesForGood(
          bothForget(forgetsIn(asked), o.unknownToo ? forgetsIn(asked, "unknownToo") : undefined),
        ),
      ].flatMap((l) => (l === undefined ? [] : [l])),
    ];
    const label = w.code("action", (yes ?? {}) as Coded);
    // What the yes sends may be of unknown origin alone, with no file for the trash.
    const nothing = files + gone === 0 && code === "trash_listed";
    if (yes === undefined || nothing) {
      if (forGoodOf(asked) === undefined) {
        yield* emit("write", asked, () => text.join("\n"));
        return yield* new Exit({ code: exitCodes.failed });
      }
      if (!(yield* Json)) yield* emit("write", asked, () => text.join("\n"));
      // Nothing was sent: what the dry run says would go hasn't gone.
      const still = { ...asked, dryRun: false, results: [{ ...result, outcome: "refused" }] };
      return yield* reportRemoval(still, o.forGood);
    }
    if (!(o.yes && (yield* Json))) yield* emit("write", asked, () => text.join("\n"));
    if (!(yield* confirmed(say("tree.trashAsk", { count: files }), o.yes)))
      return yield* usageSay("tree.needsYes", () => ({ label }));
    const { _tag: _, ...payload } = yes["call"] as Obj;
    yield* reportRemoval((yield* (yield* Core).call("remove", payload)) as Obj, o.forGood);
  });

// Sends the one action that matches the code and the params given.
const run = (
  noun: string,
  n: NounCommands,
  ref: Obj,
  acts: ReadonlyArray<Placed>,
  code: string,
  params: Obj,
  o: {
    readonly yes: boolean;
    readonly at?: { readonly from: string; readonly all: ReadonlyArray<Placed> } | undefined;
    // A result's Remove and an item's Move to trash: the person's yes to
    // files the trash won't take, which `--yes` never is.
    readonly forGood?: boolean;
    readonly unknownToo?: boolean; // Move to trash's (`trashItem`)
    // An action that is an add, followed as `arroxy add` follows one.
    readonly noWait?: boolean;
    readonly timeout?: number | undefined;
    // Why the record doesn't offer it now, where the record says.
    readonly whyNot?: string | undefined;
  } & Fills,
) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    // One action the record carries in two places, such as a tool's Set up
    // again on the record and on its notice, is one choice: the record's own.
    // An action with nothing to reach, as a set's Retry is when every task it
    // would reach waits for another remake, is named but not sent.
    const reachesNone = (a: Obj) =>
      a["unavailable"] !== undefined && (a["reach"] as Obj | undefined)?.["count"] === 0;
    const matchingPlaced = picked(acts, code, params).filter((p) => !reachesNone(p.action));
    const matching = matchingPlaced.map((p) => p.action);
    if (matching.length === 0) {
      const verb = n.verb(code);
      // `--from` looked at one place: the verb may sit at another, and what
      // the record offers is told whole, each with its own place.
      const elsewhere = o.at?.all.filter((p) => p.action["code"] === code) ?? [];
      const shown = o.at === undefined ? acts : elsewhere.length > 0 ? elsewhere : o.at.all;
      const why =
        o.whyNot ??
        (picked(acts, code, params).some((p) => reachesNone(p.action))
          ? say("tree.reachesNone", { verb })
          : acts.some((p) => p.action["code"] === code)
            ? say("tree.takesNoValues", { verb })
            : elsewhere.length > 0
              ? say("tree.notOfferedFrom", { verb, from: o.at!.from })
              : "where" in ref
                ? say("tree.doesntApplySet", { verb })
                : say("tree.doesntApply", { verb, what: wordsOf(noun) }));
      yield* emit(
        "error",
        {
          code: "not_offered",
          offered: shown.map((p) =>
            p.from === undefined ? p.action : { ...p.action, from: p.from },
          ),
        },
        () => `${why}\n${offeredText(noun, ref, shown, n, w, o.at?.all ?? acts)}`,
      );
      return yield* new Exit({ code: exitCodes.failed });
    }
    if (matching.length > 1) {
      const text = () =>
        [
          say("tree.severalActions", { verb: n.verb(code) }),
          ...matchingPlaced.map(
            (p) =>
              `  ${commandText(noun, ref, n, p, o.at?.all ?? acts)}  ${labelOf(ref, p.action, w)}`,
          ),
        ].join("\n");
      return yield* usage(text);
    }
    const action = matching[0]!;
    const label = () => labelOf(ref, action, w);
    const from = matchingPlaced[0]!.from;
    const shown = shownInTerminal(
      action,
      (x) => w.code("action", x as Coded),
      from === "hold" || from === "failure" ? from : undefined,
    );
    if (shown !== undefined) {
      yield* emit("status", { code: shown.code, params: shown.params }, () => shown.text);
      return;
    }
    if (appOnly(action)) {
      const why = say("tree.needsApp", { label: label() });
      yield* emit("error", { code: "needs_app", action }, () => why);
      return yield* new Exit({ code: exitCodes.failed });
    }
    // Texts that can't come back are said first, and ask for a yes of their own.
    const dry = n.forgets(code)
      ? yield* send({ ...(exact(action)["call"] as Obj), dryRun: true })
      : undefined;
    const forGood = dry === undefined ? undefined : goesForGood(forgetsIn(dry));
    if (dry !== undefined && forGood !== undefined && !(o.yes && (yield* Json)))
      yield* emit("write", dry, () => forGood);
    if (action["confirm"] !== undefined || forGood !== undefined) {
      // One that deletes nothing says what it costs, as its dry run tells.
      if (action["deletes"] === undefined && !o.yes)
        yield* tellFirst(exact(action)["call"] as Obj).pipe(Effect.catchTag("Refused", refused));
      if (!(yield* confirmed(label(), o.yes)))
        return yield* usageSay("tree.needsYes", () => ({ label: label() }));
    }
    // When its size asks (contract `Size`), a list's answer or Download
    // the rest needs the person's yes (contract `SizeOk`): the size it
    // showed, or `true` with `--yes`.
    // It says whether its yes starts them or adds them paused (`Size.paused`).
    const size = action["size"] as Obj | undefined;
    const paused = size?.["paused"] === true;
    const sizeOk = o.yes
      ? (true as const)
      : size?.["ask"] === true &&
          (yield* confirmed(
            say(paused ? "tree.addsAsk" : "tree.startsAsk", {
              label: label(),
              size: sizeText(size),
            }),
            false,
          ))
        ? size
        : undefined;
    if (size?.["ask"] === true && sizeOk === undefined)
      return yield* usageSay(paused ? "tree.addsYes" : "tree.startsYes", () => ({
        label: label(),
        size: sizeText(size),
      }));
    // Trying texts again with a yes to any size still says first which AI they go to.
    const textsYes = o.yes && code === "make_texts_again";
    const f = fillsFor(action, {
      ...o,
      ...(sizeOk === undefined || textsYes ? {} : { sizeOk }),
    });
    if ("bad" in f) return yield* usageSay(f.bad.key, () => ({ label: label(), ...f.bad.values }));
    if ("missing" in f && f.missing === "link")
      return yield* usageSay("tree.newLinkNeeds", () => ({
        label: label(),
        command: commandText(noun, ref, n, matchingPlaced[0]!, o.at?.all ?? acts),
      }));
    if ("missing" in f && (f.missing === "folder" || f.missing === "file"))
      return yield* usageSay("tree.needsFlag", () => ({ label: label(), flag: f.missing }));
    if (action["code"] === "limit_speed" && o.byteRate === undefined)
      return yield* usageSay("tree.needsFlag", () => ({ label: label(), flag: "speed-limit" }));
    // Without one it would say nothing, or take the guess Arroxy asks about unseen.
    if (action["code"] === "say_language" && o.language === undefined)
      return yield* usageSay("tree.needsFlag", () => ({ label: label(), flag: "language" }));
    if (action["code"] === "change_start_time" && o.startAt === undefined)
      return yield* usageSay("tree.needsFlag", () => ({ label: label(), flag: "start-at" }));
    if ("missing" in f) {
      const why = say("tree.cantSupply", { label: label(), missing: f.missing });
      yield* emit("error", { code: "cant_fill", need: f.missing, action }, () => why);
      return yield* new Exit({ code: exitCodes.failed });
    }
    const core = yield* Core;
    const { method, payload } = forward(exact(action)["call"] as never, f.fills as never);
    // An action on a result is an add, which the core sorts by the choices
    // it ends with: a remake in place sends the old file to the trash, so
    // it asks first.
    const onResult =
      method === "add" &&
      ((payload as Obj)["inputs"] as ReadonlyArray<Obj> | undefined)?.some(
        (i) => i["_tag"] === "result",
      ) === true;
    if (onResult) {
      // Only the sort is read: what else the plan holds is the screens'.
      const plan = (yield* core.call("plan", { of: { _tag: "add", ...payload } })) as {
        readonly planned?: ReadonlyArray<{
          readonly outcome?: unknown;
          readonly notBuilt?: unknown;
        }>;
      };
      const sorted = plan.planned?.[0];
      // One this core can't make yet says why, where `add` would only refuse it.
      if (sorted?.outcome === "not_built") {
        const why = say("tree.remakeNotBuilt", {
          label: label(),
          why: w.value("RemakeNotBuilt", String(sorted.notBuilt ?? "")),
        });
        yield* emit("error", { code: "not_built", notBuilt: sorted.notBuilt }, () => why);
        return yield* new Exit({ code: exitCodes.failed });
      }
      // A plan that names no sort is read as the action's own, never as a copy.
      if (
        (sorted?.outcome ?? action["outcome"]) === "in_place" &&
        !(yield* confirmed(say("tree.remakeAsk", { label: label() }), o.yes))
      )
        return yield* usageSay("tree.needsYes", () => ({ label: label() }));
    }
    // Read before the write, so a look that ends at once is still told apart.
    const lookedBefore =
      code === "look_for_update"
        ? ((yield* core.call("get", { ref })) as Obj)["updateLookedAt"]
        : undefined;
    const takesTexts = ((action["slots"] ?? []) as ReadonlyArray<Obj>).some(
      (s) => s["need"] === "textsOk",
    );
    const answer = yield* takesTexts
      ? sendTexts((textsOk) => {
          const again = textsOk && fillsFor(action, { ...o, sizeOk: textsOk });
          const now =
            again !== undefined && "fills" in again
              ? forward(exact(action)["call"] as never, again.fills as never).payload
              : payload;
          return Effect.flatMap(
            code === "translate_text" ? namingTranslator(now as Obj) : Effect.succeed(now),
            (p) => core.call(method, p),
          );
        }, textsYes)
      : core.call(method, payload);
    if (code === "new_link") return yield* reportNewLink(ref, answer, o.link!);
    if (code === "look_for_update") return yield* reportLook(ref, answer, lookedBefore);
    if (code === "move_to_trash")
      return yield* trashItem(answer as Obj, {
        yes: o.yes,
        unknownToo: o.unknownToo === true,
        forGood: o.forGood === true,
      });
    // An offered add answers as `add` does, not as a write.  An action on a
    // result is followed as `arroxy add` follows one; any other, such as a
    // notice's fix, returns once it is sent, as every verb does: its tasks
    // are followed with `arroxy task wait`.
    yield* method === "add"
      ? reportAdded(
          answer,
          onResult
            ? { noWait: o.noWait === true, timeout: o.timeout }
            : { noWait: true, timeout: undefined },
        )
      : method === "remove"
        ? reportRemoval(answer as Obj, o.forGood === true)
        : reportWrite(answer);
    // Try now on a set says what it let go: the one trial and those that follow.
    if (code === "try_now" && "where" in ref && !(yield* Json)) yield* triedNow(answer as Obj, w);
    // With no limit of its own, a download may still follow another's.
    if (code === "limit_speed" && o.byteRate === null && !(yield* Json)) {
      const now = yield* recordAt(ref);
      const followed = now === undefined ? [] : followedLimit(now);
      if (followed.length > 0) yield* stdout(followed.map((l) => `  ${l}`).join("\n"));
    }
  });

// What a look for a newer Arroxy found, once it ended: the update offered, or
// how the look went.  Where the core looked moments ago, so that it makes no
// new look (`unchanged`), what that look found.
const reportLook = (ref: Obj, answer: unknown, lookedBefore: unknown) =>
  Effect.gen(function* () {
    yield* reportWrite(answer);
    const outcome = ((answer as Obj)["results"] as ReadonlyArray<Obj>)[0]?.["outcome"];
    if (outcome === "refused") return;
    const w = yield* Wording;
    const core = yield* Core;
    const got = yield* core.watch({ of: ref }).pipe(
      Stream.map((e) => ((e as Obj)["_tag"] === "record" ? ((e as Obj)["record"] as Obj) : {})),
      Stream.filter(
        (r) =>
          r["updateLookedAt"] !== undefined &&
          (outcome === "unchanged" || r["updateLookedAt"] !== lookedBefore),
      ),
      Stream.runHead,
      // A watch ends only when its core stops.
      Effect.flatMap(
        Option.match({
          onNone: () => coreStopped(dataFolder()),
          onSome: (r) => Effect.succeed(r),
        }),
      ),
      Effect.timeoutOption("2 minutes"),
    );
    if (Option.isNone(got)) {
      // As while the route is down.
      const now = (yield* core.call("get", { ref })) as Obj;
      yield* emit("status", { code: "looking_for_update" }, () =>
        [say("follow.stillGoing"), ...found(now, w)].join("\n"),
      );
      return yield* new Exit({ code: exitCodes.timedOut });
    }
    yield* emit("record", got.value, () => found(got.value, w).join("\n"));
  });

// What a look found, from the queue's record `r`: how it stands on updates
// and, on the portable version, the commands of its two ways to a newer
// Arroxy, which `queue show` lists with the queue's other actions.
const found = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const ways = r["portable"] === true ? ["switch_to_installed", "download_new_file"] : [];
  return [
    ...updateStands(r, w),
    ...((r["actions"] ?? []) as ReadonlyArray<Obj>)
      .filter((a) => ways.includes(String(a["code"])))
      .map((a) => {
        const verb = String(a["code"]).replaceAll("_", "-");
        return `  ${actionText(w, a, commandLine(["arroxy", "queue", verb]))}`;
      }),
  ];
};

// How the queue's record `r` stands on updates: the one the core offers and
// how to take it, or, while none is offered, what the core's last look at the
// update feeds found: up to date, or that no feed answered, which never reads
// as the newest version.
const updateStands = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const update = r["update"] as Obj | undefined;
  if (update !== undefined) {
    const [first, ...rest] = updateLines(update, "update_how", w, true, r["portable"] === true);
    return [`update: ${first}`, ...rest];
  }
  const checked = r["updateCheck"];
  if (typeof checked !== "string") return [];
  const at = r["updateLookedAt"];
  return [
    `update: ${w.value("UpdateCheck", checked)}`,
    ...(checked === "current" && typeof at === "string"
      ? [`  ${say("tree.updateChecked", { time: formatTime(language(), at, Date.now()) })}`]
      : []),
  ];
};

// What a new link given to the file's download `ref` came to, once its site
// has answered: the download goes on, or it is as it was and why.
const reportNewLink = (ref: Obj, answer: unknown, link: string) =>
  Effect.gen(function* () {
    yield* reportWrite(answer);
    if (((answer as Obj)["results"] as ReadonlyArray<Obj>)[0]?.["outcome"] === "refused") return;
    const w = yield* Wording;
    const core = yield* Core;
    const holdOf = (t: Obj) =>
      (stateOf(t).fields["wait"] as { readonly hold?: Coded & Obj } | undefined)?.hold;
    const paused = (t: Obj) =>
      (stateOf(t).fields["wait"] as Obj | undefined)?.["_tag"] === "paused";
    const running = (t: Obj) => ["queued", "active"].includes(stateOf(t).name ?? "");
    const overs = (t: Obj) =>
      JSON.stringify(
        (t["notices"] as ReadonlyArray<Obj>).filter((n) => startedOver.has(String(n["code"]))),
      );
    // Whether it goes on from what was kept is known once its first new bytes
    // came: begun again, it says so only then.  A hold, or its end, comes first
    // where it doesn't get that far.
    let before: { readonly overs: string; readonly done: number | undefined } | undefined;
    // Its file wasn't found before this link, so nothing was kept to go on from.
    let unfound = false;
    const known = (t: Obj) => {
      if (running(t) && (t["summary"] as Obj | undefined)?.["sort"] === undefined) unfound = true;
      const now = { overs: overs(t), done: keptOf(t as never).done };
      const hold = holdOf(t);
      if (!running(t) || hold?.["movedBy"] === "person") return true;
      if (paused(t)) return true;
      // Its site is asked about the link only once its full hour lets it.
      if ((hold?.params as Obj | undefined)?.["hour"] === true)
        return !soonOver(hold as never, Date.now());
      if (checksLink(t as never)) return false;
      if (hold !== undefined) return hold.code !== "slot" && hold.code !== "pacing";
      before ??= now;
      return now.overs !== before.overs || now.done !== before.done;
    };
    const got = yield* core.watch({ of: ref }).pipe(
      Stream.map((e) => e as Obj),
      Stream.filter(
        (e) => e["_tag"] === "left" || (e["_tag"] === "record" && known(e["record"] as Obj)),
      ),
      Stream.runHead,
      // A watch ends only when its core stops.
      Effect.flatMap(
        Option.match({
          onNone: () => coreStopped(dataFolder()),
          onSome: (e) => Effect.succeed(e),
        }),
      ),
      Effect.timeoutOption("2 minutes"),
    );
    if (Option.isNone(got)) {
      yield* emit("status", { code: "checking_link" }, () => say("follow.stillGoing"));
      return yield* new Exit({ code: exitCodes.timedOut });
    }
    // Gone meanwhile, reading it says so, as for any task there is none of.
    const task = (
      got.value["_tag"] === "left" ? yield* core.call("get", { ref }) : got.value["record"]
    ) as Obj;
    const hold = holdOf(task);
    if (hold?.code !== "link_stopped") {
      const goesOn =
        !unfound &&
        running(task) &&
        hold === undefined &&
        !paused(task) &&
        (before === undefined || overs(task) === before.overs);
      const over = (task["notices"] as ReadonlyArray<Coded>).find((n) => startedOver.has(n.code));
      yield* emit("record", task, () =>
        goesOn
          ? continuesText(task)
          : over !== undefined && running(task) && hold === undefined
            ? w.code("notice", over)
            : [
                w.status(task) ?? String(task["message"]),
                // Its new link needs the person first, as for a sign-in.
                ...(hold?.["movedBy"] === "person"
                  ? [
                      `  ${say("follow.seeNeeds", { command: commandLine(["arroxy", "task", "show", String(ref["id"])]) })}`,
                    ]
                  : []),
              ].join("\n"),
      );
      if (hold?.["movedBy"] === "person") return yield* new Exit({ code: exitCodes.onPerson });
      if (running(task) && (hold !== undefined || paused(task)))
        return yield* new Exit({ code: exitCodes.waiting });
      if (["failed", "cancelled"].includes(stateOf(task).name ?? ""))
        return yield* new Exit({ code: exitCodes.failed });
      return;
    }
    const { refused, size } = hold.params as {
      readonly refused?: { readonly why: string; readonly size?: number };
      readonly size?: number;
    };
    const bytes = (n: number | undefined) => (n === undefined ? "" : formatBytes(language(), n));
    const sized = refused?.size !== undefined && size !== undefined && refused.size !== size;
    const startOver = `  ${say("follow.startOverWith", { command: commandLine(["arroxy", "task", "start-over", String(ref["id"])]) })}`;
    yield* emit("record", task, () =>
      refused?.why === "another_file"
        ? [
            say("follow.anotherFile", {
              sized: sized ? "yes" : "no",
              size: bytes(refused.size),
              id: ref["id"],
              yours: bytes(size),
            }),
            // Its own link given again, whose file changed since.
            (hold["actions"] as ReadonlyArray<Obj> | undefined)?.some(
              (a) => a["code"] === "start_over",
            )
              ? startOver
              : `  ${say("follow.separately", { command: commandLine(["arroxy", "add", link]) })}`,
          ].join("\n")
        : refused?.why === "cannot_continue"
          ? [say("follow.linkCannotContinue"), startOver].join("\n")
          : say("follow.linkNotWorking"),
    );
    return yield* new Exit({ code: exitCodes.failed });
  });

// A page of a set: as the core sent it, and as this CLI reads it, where a
// record of a shape it doesn't know stays as unknown.
const findPage = (type: string, where: Obj, extra: Obj = {}) =>
  Effect.map(send({ _tag: "find", of: { _tag: type, where }, ...extra }), (json) => ({
    json,
    page: read(FindPage, json),
  }));

/** A trouble in words, and its fixes as lines, each the command that sends it (`actionLine`). */
type TroubleText = {
  readonly words: string;
  readonly fixes: ReadonlyArray<string>;
  readonly help?: string;
};
// Each of `groups`' troubles as the window's trouble row says it, in their
// order: one of its tasks' status (`Wording.trouble`), else that task's own
// message, and the fixes on its set (`troubleFixes`) where `view` is
// given, read with one `find` of the group's ref each; none for a group
// with no trouble, or none of whose tasks is left, as when they moved on
// since the count: such a group is no longer the tasks' trouble, and its
// code is never a line's title (`shownTrouble`).
const troubleWords = (groups: ReadonlyArray<Obj>, w: Wording, view?: SchemaView) =>
  Effect.forEach(groups, (g) =>
    (g["key"] as Obj | undefined)?.["trouble"] === undefined
      ? Effect.succeed(undefined)
      : Effect.map(
          send({ _tag: "find", of: g["of"], page: { limit: 1 } }),
          (json): TroubleText | undefined => {
            const one = (json["records"] as ReadonlyArray<Obj> | undefined)?.[0];
            if (one === undefined) return undefined;
            const until = typeof g["until"] === "string" ? g["until"] : undefined;
            const why = typeof g["why"] === "string" ? g["why"] : undefined;
            const of = g["of"] as Obj;
            const t = view?.types.find((x) => x.type === of["_tag"]);
            const all = placed(
              undefined,
              (json["actions"] as ReadonlyArray<Obj> | undefined) ?? [],
            );
            const fixes =
              t === undefined
                ? []
                : troubleFixes(
                    one as Parameters<typeof troubleFixes>[0],
                    all.map((p) => p.action as { readonly code: string }),
                    why,
                  ).map((a) =>
                    actionLine(
                      nounOf(t.type),
                      of,
                      nounCommands(t),
                      w,
                      all.find((p) => p.action === a)!,
                      all,
                    ),
                  );
            // Which proxy its fix is about, which the fix itself doesn't say.
            const wait = (one["state"] as { readonly wait?: TaskWait } | undefined)?.wait;
            const hold = wait?.hold as Parameters<typeof routeFixIn>[0] | undefined;
            const help =
              wait !== undefined && hold !== undefined && routeFixIn(hold) !== undefined
                ? w.waitHelp(wait)
                : undefined;
            return {
              words: w.trouble(one, until, Number(g["count"]), why) ?? String(one["message"]),
              fixes,
              ...(help === undefined ? {} : { help }),
            };
          },
        ),
  );

// A page of sign-ins' lines (`signInLine`), with each listed site's own
// profile read from its site record, and, for the list of the sites you set
// with nothing in it, Sites' empty words and the command that lists every
// site.
const signInLines = (json: Obj, where: Obj, w: Wording) =>
  Effect.gen(function* () {
    const records = (json["records"] as ReadonlyArray<Obj> | undefined) ?? [];
    const ids = records.map((r) => String((r["ref"] as Obj)["site"]));
    const sites =
      ids.length === 0
        ? {}
        : yield* send({
            _tag: "find",
            of: { _tag: "site", where: { ids } },
            page: { limit: ids.length },
          });
    const profiles = new Map(
      ((sites["records"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap((s) => {
        const p = (s["spec"] as Obj | undefined)?.["profile"];
        return typeof p === "string" ? [[String((s["ref"] as Obj)["site"]), p] as const] : [];
      }),
    );
    const setOnly = Object.keys(where).length === 0;
    return {
      of: (r: Obj) => signInLine(r, profiles.get(String((r["ref"] as Obj)["site"])), w),
      ...(setOnly
        ? {
            none: [
              say("signin.none"),
              say("signin.every", { command: "arroxy signin list --every" }),
            ],
          }
        : {}),
    };
  });

// What follows "No task matches" for a set its --trouble or --site named:
// the command that lists the troubles or the sites its type's records have
// now, each with the value its flag takes, as a typo, a site's other name
// or a trouble without its colon finds none.
const unmatched = (noun: string, where: Obj) => [
  ...(where["trouble"] === undefined
    ? []
    : [say("tree.noTroubleMatch", { command: `arroxy ${noun} list --count-by trouble` })]),
  ...(where["site"] === undefined
    ? []
    : [say("tree.noSiteMatch", { command: `arroxy ${noun} list --count-by site` })]),
];

// Whether the line for group `i` of a count shows: one with no trouble in
// its key, or one whose trouble `troubleWords` worded; a group none of
// whose tasks is left has no words, and shows no line.
const shownTrouble = (g: Obj, text: TroubleText | undefined) =>
  (g["key"] as Obj | undefined)?.["trouble"] === undefined || text !== undefined;

// A set's tasks counted by trouble, each worded (`troubleWords`): counted
// again while a group's tasks all moved on before one was read, as the
// ones a Try now let go do when its trial is held again at once, so the
// lines say where the tasks are now; at most three times, then without the
// groups that are gone.
const troublesNow = (of: unknown, w: Wording) =>
  Effect.gen(function* () {
    for (let tries = 1; ; tries++) {
      const json = yield* send({ _tag: "find", of, groupBy: ["trouble"] });
      const groups = (json["groups"] as ReadonlyArray<Obj> | undefined) ?? [];
      const words = yield* troubleWords(groups, w);
      const kept = groups.flatMap((g, i) =>
        words[i] === undefined ? [] : [{ g, words: words[i].words }],
      );
      if (kept.length === groups.length || tries === 3) return kept;
    }
  });

// What the downloads a Try now on a set let go wait on now, by trouble: the
// one trial and those that follow it if it gets through (`after_trial`),
// or what holds them again, read from each write's reach as soon as it
// answers.
const triedNow = (answer: Obj, w: Wording) =>
  Effect.gen(function* () {
    for (const r of (answer["results"] as ReadonlyArray<Obj> | undefined) ?? []) {
      const tasks = (r["reach"] as Obj | undefined)?.["tasks"] as Obj | undefined;
      if (tasks === undefined || tasks["count"] === 0) continue;
      const kept = yield* troublesNow(tasks["of"], w);
      yield* emit("status", { code: "tried_now", groups: kept.map((k) => k.g) }, () =>
        kept.map((k) => `${k.words}: ${String(k.g["count"])}`).join("\n"),
      );
    }
  });

const commandsFor = (view: SchemaView, t: TypeInfo, shelf?: Shelf) => {
  const noun = shelf?.noun ?? nounOf(t.type);
  const words = wordsOf(noun);
  const filters = t.filters ?? [];
  const settable = t.variants.some((v) => v.spec.length > 0);
  const hasChoices = t.variants.some((v) => v.spec.some((f) => f.key === "choices"));
  const n = nounCommands(t, shelf?.verbs);
  const refArg = Argument.String(shelf === undefined ? noun : nounOf(t.type)).pipe(
    Argument.withDescription(
      takesLanguage(t)
        ? `The language to read the ${words} in, a tag such as de or pt-BR (the one this terminal shows by default)`
        : t.type === "feedback"
          ? "A download the report is about, as arroxy task list shows it: its row comes first"
          : n.own.has("list")
            ? `Which ${words}, as arroxy ${noun} list shows it`
            : `Which ${words}`,
    ),
    Argument.optional,
  );
  // An action's command takes several, each acted on by itself.
  const refsArg = Argument.String(noun).pipe(
    Argument.withDescription(
      n.own.has("list")
        ? `Which ${words}, or several, as arroxy ${noun} list shows them`
        : `Which ${words}, or several`,
    ),
    Argument.atLeast(0),
  );
  const refFlag = Flag.String("ref").pipe(
    Flag.withDescription(`Which ${words}, as --json prints its "ref", for scripts`),
    Flag.optional,
  );
  const setFlag = Flag.String("set").pipe(
    Flag.withDescription("key=<JSON>, for a value no flag types"),
    Flag.atLeast(0),
  );
  // A choice back to what the layer below gives, as the window's Undo puts
  // it: `null` for it in the layer's patch.
  const unsetFlag = Flag.String("unset").pipe(
    Flag.withDescription(
      "A choice to unset, as its flag names it, such as filter.duration; repeat for more",
    ),
    Flag.atLeast(0),
  );
  const unsetFlags: { readonly [key: string]: Flag.Flag<unknown> } = hasChoices
    ? { unset: unsetFlag }
    : {};
  // A ref of several fields takes a flag per field beside its word, typed
  // as the schema types each.
  const refFieldFlags = refFlagged(t)
    ? fieldFlags(refFields(t), ["ref", "field", "out", "set"])
    : undefined;
  const pick = (input: Obj) =>
    refOf(
      t,
      Option.getOrUndefined(input["ref"] as Option.Option<string>),
      Option.getOrUndefined(input["refJson"] as Option.Option<string>),
      input,
      refFieldFlags?.values(input),
      shelf?.noun,
    );
  // An entry is named in its list, by flags beside the list.
  const refFlags = t.type === "entry" ? entryFlags : {};
  const refNames = t.type === "entry" ? entryFlagNames : [];
  const get = (ref: Obj) => send({ _tag: "get", ref });

  // A picture's record carries its bytes, which a file holds, not a terminal.
  const outFlag =
    t.type === "thumbnail"
      ? {
          out: Flag.String("out").pipe(
            Flag.withDescription("Save the picture to this file"),
            Flag.optional,
          ),
        }
      : {};
  // Only some of a record, as the core's get with fields answers it: for a
  // script, or a record too long to read whole.
  const fieldFlag = Flag.String("field").pipe(
    Flag.withDescription("Only this field, or a part of it as field.key; repeat for more"),
    Flag.atLeast(0),
  );
  const show = Command.make(
    "show",
    {
      ref: refArg,
      refJson: refFlag,
      ...refFlags,
      ...refFieldFlags?.flags,
      ...outFlag,
      field: fieldFlag,
    },
    (input) =>
      Effect.gen(function* () {
        const fields = (input as Obj)["field"] as ReadonlyArray<string>;
        const ref = yield* pick(input as Obj);
        const record =
          fields.length > 0 ? yield* send({ _tag: "get", ref, fields }) : yield* get(ref);
        if (record["_tag"] === "projected")
          return yield* emit("record", record, () =>
            Object.entries(record["fields"] as Obj)
              .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`)
              .join("\n"),
          );
        if (record["_tag"] === "thumbnail") {
          const out = Option.getOrUndefined((input as Obj)["out"] as Option.Option<string>);
          const bytes = Buffer.from(String(record["bytes"]), "base64");
          if (out !== undefined) {
            const failed = yield* Effect.try(() => fs.writeFileSync(out, bytes)).pipe(
              Effect.as(undefined),
              Effect.catch((e) => Effect.succeed(String((e as { cause?: unknown }).cause ?? e))),
            );
            if (failed !== undefined) {
              yield* emit(
                "error",
                { code: "not_saved", out, error: failed },
                () => `Can't save the picture to ${out}: ${failed}`,
              );
              return yield* new Exit({ code: exitCodes.failed });
            }
          }
          return yield* emit("record", record, () =>
            out === undefined
              ? `A ${String(record["type"])} picture of ${bytes.length} bytes: save it with --out <file>`
              : `Saved the ${String(record["type"])} picture to ${out}`,
          );
        }
        const w = yield* Wording;
        // A task names the profile it reads by the name the window shows.
        const reads = record["_tag"] === "task" ? record["readsProfile"] : undefined;
        const profile =
          typeof reads === "string" ? yield* get({ _tag: "profile", key: reads }) : undefined;
        const profileName =
          profile !== undefined &&
          profile["_tag"] === "profile" &&
          typeof profile["message"] === "string"
            ? recordName(profile, w)
            : undefined;
        // The settings of converting video show this computer's encoders,
        // which the queue's record lists, as the window does.
        const key = record["_tag"] === "setting" ? (record["ref"] as Obj)["key"] : undefined;
        const queue =
          (key === "encoder" || key === "encoders") && !(yield* Json)
            ? yield* get({ _tag: "queue" })
            : undefined;
        const valueLines =
          queue === undefined ? undefined : encoderLines(String(key), record, queue, view, w);
        // The queue's troubles, each in one of its tasks' words.
        const troubles =
          record["_tag"] === "queue" && !(yield* Json)
            ? yield* troubleWords(
                (record["troubles"] as ReadonlyArray<Obj> | undefined) ?? [],
                w,
                view,
              )
            : undefined;
        const nextLines =
          record["_tag"] === "gate" && !(yield* Json) ? yield* nextInLine(record, w) : [];
        yield* emit("record", record, () =>
          [
            recordText(
              noun,
              n,
              record,
              w,
              listOf(view, shelf?.noun),
              profileName,
              valueLines,
              troubles,
            ),
            ...nextLines,
          ].join("\n"),
        );
        if (record["_tag"] === "absent") return yield* new Exit({ code: exitCodes.failed });
      }).pipe(Effect.catchTag("Refused", (r) => refused(r, { fields: "field" }))),
  ).pipe(
    Command.withDescription(byType(t) ? "Show it" : "Show one"),
    Command.withExamples(showExamples[t.type] ?? []),
  );

  // Only the verbs the core's calls take for this type: a site page's rows
  // are found, never got or watched.
  const commands: Array<Built> = t.gets ? [show] : [];

  if (t.filters !== undefined && !alone.has(t.type)) {
    const flags = fieldFlags(filters, listFixed);
    commands.push(
      Command.make(
        "list",
        {
          // A listed entry's list is the task whose question lists it.
          ...(t.type === "listed"
            ? {
                task: Argument.String("task").pipe(
                  Argument.withDescription(
                    "The task whose question lists them, as arroxy task list shows it",
                  ),
                  Argument.optional,
                ),
              }
            : {}),
          ...flags.flags,
          set: setFlag,
          // A sort and counts only where the type's find takes them: a
          // site's rows are paged by the site alone.
          ...(t.sorts.length === 0
            ? {}
            : {
                sort: Flag.String("sort").pipe(
                  Flag.withDescription(`The order (${t.sorts.join(", ")})`),
                  Flag.optional,
                ),
                reverse: Flag.Boolean("reverse").pipe(
                  Flag.withDescription("Turn the order around"),
                  Flag.withDefault(false),
                ),
              }),
          limit: Flag.Int("limit").pipe(Flag.withDescription("At most this many"), Flag.optional),
          after: Flag.String("after").pipe(
            Flag.withDescription("The next page, as the More: line gives it"),
            Flag.optional,
          ),
          ...(t.groupKeys.length === 0
            ? {}
            : {
                countBy: Flag.String("count-by").pipe(
                  Flag.withDescription(
                    `Count them by this instead of listing them; repeat for more (${t.groupKeys.join(", ")})`,
                  ),
                  Flag.atLeast(0),
                ),
              }),
        },
        (input) =>
          Effect.gen(function* () {
            const i = input as Obj;
            const w = yield* Wording;
            const typed = yield* withSet(flags.values(i), i);
            const task = Option.getOrUndefined(
              (i["task"] as Option.Option<string> | undefined) ?? Option.none(),
            );
            if (t.type === "listed" && task === undefined && typed["walk"] === undefined)
              return yield* usageSay("tree.listedNeedsTask");
            const where =
              task === undefined
                ? typed
                : { ...((yield* listingOf(task))["where"] as Obj), ...typed };
            const sort = Option.getOrUndefined(
              (i["sort"] as Option.Option<string> | undefined) ?? Option.none(),
            );
            const limit = Option.getOrUndefined(i["limit"] as Option.Option<number>);
            const after = Option.getOrUndefined(i["after"] as Option.Option<string>);
            const countBy = (i["countBy"] as ReadonlyArray<string> | undefined) ?? [];
            const counts = countBy.length > 0;
            const order = sort ?? (counts ? undefined : shelf?.sort(where));
            const { json, page } = yield* findPage(
              t.type,
              { ...shelf?.where(where), ...where },
              {
                ...(order === undefined ? {} : { sort: order }),
                ...(i["reverse"] === true ? { reverse: true } : {}),
                ...(countBy.length === 0 ? {} : { groupBy: countBy }),
                ...(limit === undefined && after === undefined
                  ? {}
                  : {
                      page: {
                        ...(limit === undefined ? {} : { limit }),
                        ...(after === undefined ? {} : { after }),
                      },
                    }),
              },
            );
            const next = page._tag === "unknown" || page._tag === "groups" ? undefined : page.next;
            // A profile's line names the group it is in, by the name that group shows.
            const groups =
              t.type === "profile" && json["_tag"] === "records"
                ? yield* Effect.map(
                    send({ _tag: "find", of: { _tag: "profile_group", where: {} } }),
                    (g) =>
                      new Map(
                        ((g["records"] as ReadonlyArray<Obj> | undefined) ?? []).map((r) => [
                          String((r["ref"] as Obj)["key"]),
                          recordName(r, w),
                        ]),
                      ),
                  )
                : undefined;
            // A sign-in's line says why its site is listed, as Sites does,
            // its site's own profile included; an empty list of the sites
            // you set says so and how to see every site.
            const ofType =
              t.type === "gate"
                ? {
                    of: (r: Obj) => `${gateLines(r, w)[0]!.trim()}; ${gateLimits(r)[0]!}`,
                    ...(Object.keys(where).length === 0
                      ? { none: [say("tree.gatesIdle", { command: "arroxy limits list --every" })] }
                      : {}),
                  }
                : t.type === "site_answer"
                  ? {
                      of: (r: Obj) => siteAnswerLine(r, w),
                      none: [
                        say("tree.siteAnswersNone", { site: w.name.site(String(where["site"])) }),
                      ],
                    }
                  : t.type === "signin" && json["_tag"] === "records" && !(yield* Json)
                    ? yield* signInLines(json, where, w)
                    : t.type === "own_folder"
                      ? {
                          of: (r: Obj) => `${String(r["path"])}  (${folderFacts(r, w)})`,
                          ...(Object.keys(where).length === 0
                            ? {
                                none: [
                                  say("tree.folderEmpty", {
                                    command: "arroxy folder add ~/Movies",
                                  }),
                                ],
                              }
                            : {}),
                        }
                      : shelf === undefined
                        ? undefined
                        : yield* shelfLines(shelf, json, where);
            // Counts by trouble say each in one of its tasks' words.
            const troubles =
              json["_tag"] === "groups" && countBy.includes("trouble") && !(yield* Json)
                ? yield* troubleWords(json["groups"] as ReadonlyArray<Obj>, w, view)
                : undefined;
            const none =
              ((json["records"] ?? json["groups"]) as ReadonlyArray<unknown> | undefined)
                ?.length === 0;
            const lines: PageLines = {
              ...ofType,
              several: Array.isArray(where["result"]) && where["result"].length > 1,
              hits: (result, transcript) =>
                listOf(view)({
                  _tag: "passage",
                  where: {
                    result: [result],
                    text: where["text"],
                    ...(transcript === undefined ? {} : { transcript }),
                  },
                }),
            };
            yield* emit("page", json, () =>
              [
                pageText(noun, json, next, listOf(view, shelf?.noun), w, groups, troubles, lines),
                ...(none && json["problem"] === undefined && t.type !== "site_answer"
                  ? unmatched(noun, where)
                  : []),
              ].join("\n"),
            );
          }).pipe(Effect.catchTag("Refused", (r) => refused(r, { groupBy: "countBy" }))),
      ).pipe(Command.withDescription("List them; the flags below narrow the list")),
    );
  }

  if (t.filters !== undefined && t.watches) {
    const flags = fieldFlags(filters, ["ref", "set", ...refNames]);
    commands.push(
      Command.make(
        "watch",
        {
          // The task is the one name a person has for the walk its
          // question lists, as `list` takes it.
          ref:
            t.type === "listed"
              ? Argument.String("task").pipe(
                  Argument.withDescription(
                    "The task whose question lists them, as arroxy task list shows it, or one of them as <task>/<entry>, as arroxy listed list shows it",
                  ),
                  Argument.optional,
                )
              : refArg,
          refJson: refFlag,
          ...refFlags,
          ...flags.flags,
          set: setFlag,
        },
        (input) =>
          Effect.gen(function* () {
            const i = input as Obj;
            const word = Option.getOrUndefined(i["ref"] as Option.Option<string>);
            const json = Option.getOrUndefined(i["refJson"] as Option.Option<string>);
            const w = yield* Wording;
            const where = yield* withSet(flags.values(i), i);
            const singleton = byType(t);
            const task =
              t.type === "listed" && json === undefined && word?.includes("/") === false
                ? word
                : undefined;
            if (word === undefined && json === undefined) yield* strayEntryFlags(t, i);
            if (
              t.type === "listed" &&
              word === undefined &&
              json === undefined &&
              where["walk"] === undefined
            )
              return yield* usageSay("tree.listedWatchNeedsTask");
            const of =
              task !== undefined
                ? {
                    _tag: t.type,
                    where: { ...((yield* listingOf(task))["where"] as Obj), ...where },
                  }
                : word === undefined && json === undefined && !singleton
                  ? { _tag: t.type, where }
                  : yield* pick(i);
            const core = yield* Core;
            yield* core
              .watch({ of })
              .pipe(Stream.runForEach((e) => emit("event", e, () => eventText(noun, e as Obj, w))));
            // A watch ends only when its core stops.
            return yield* coreStopped(dataFolder());
          }).pipe(Effect.catchTag("Refused", refused)),
      ).pipe(
        Command.withDescription(
          byType(t)
            ? "Follow it as it changes, until Ctrl-C"
            : "Follow them as they change, until Ctrl-C",
        ),
      ),
    );
  }

  if (settable) {
    // One flag per spec field of any variant, typed by the variant the ref
    // names.  A type whose value differs by its key gets a command per key
    // instead (`keyed` below).
    const specFields = [
      ...new Map(t.variants.flatMap((v) => v.spec).map((f) => [f.key, f])).values(),
    ].map((f) => {
      const all = t.variants.flatMap((v) => v.spec.filter((x) => x.key === f.key));
      const typed = all.filter((x) => !x.takes.includes("json"));
      // One flag stands for the field of every variant, so a description
      // only one variant gives is wrong for the rest.
      const description = all.every((x) => x.description === f.description)
        ? {}
        : { description: `Its ${flagName(f.key)}; what it takes depends on the key` };
      return typed.length === 0
        ? { ...f, ...description }
        : {
            ...f,
            ...description,
            takes: [...new Set(typed.flatMap((x) => x.takes))],
            words: [...new Set(typed.flatMap((x) => x.words))],
          };
    });
    const variantOf = (ref: Obj) =>
      t.variants.find((v) =>
        v.ref.every((f) => f.words.length === 0 || f.words.includes(String(ref[f.key]))),
      ) ?? t.variants[0]!;
    const choiceFields = hasChoices ? view.choices : [];
    // The flags of a command that writes a patch, past `fixed`: the spec
    // fields', each typed by the variant `ref` names, then the choices'.
    const patchFlags = (
      fixed: ReadonlyArray<string>,
      ref?: Obj,
      fields: ReadonlyArray<Field> = ref === undefined
        ? specFields
        : specFields.map((f) => variantOf(ref).spec.find((x) => x.key === f.key) ?? f),
    ) => {
      const spec = fieldFlags(fields, fixed);
      const choices = fieldFlags(choiceFields, [...fixed, ...spec.names], { ask: true });
      return { spec, choices, flags: { ...spec.flags, ...choices.flags } };
    };
    type PatchFlags = ReturnType<typeof patchFlags>;
    // The patch the command's flags and `--set` give.
    const patchOf = (i: Obj, flags: PatchFlags) =>
      Effect.gen(function* () {
        const patch: Mutable = flags.spec.values(i);
        const choices: Mutable = flags.choices.values(i);
        // A key no spec field has is a choice where the type takes
        // choices, else a field of the patch, which the core judges.
        for (const [k, v] of yield* setPairs(i["set"] as ReadonlyArray<string>)) {
          if (hasChoices && !specFields.some((f) => f.key === k))
            choices[k] = overFlags(choices[k], v);
          else patch[k] = overFlags(patch[k], v);
        }
        for (const name of (i["unset"] as ReadonlyArray<string> | undefined) ?? []) {
          if (choices[keyOf(name)] !== undefined)
            return yield* usageSay("tree.setAndUnset", { flag: name });
          choices[keyOf(name)] = null;
        }
        if (Object.keys(choices).length > 0)
          patch["choices"] = { ...(patch["choices"] as Obj), ...choices };
        return patch;
      });
    const setTo = (i: Obj, ref: Obj, flags: PatchFlags) =>
      Effect.gen(function* () {
        const record = yield* get(ref);
        if (record["_tag"] === "absent")
          return yield* emit("record", record, () =>
            absentText(noun, record, n.own.has("list")),
          ).pipe(Effect.andThen(Effect.fail(new Exit({ code: exitCodes.failed }))));
        const patch = yield* patchOf(i, flags);
        if (Object.keys(patch).length === 0) return yield* usageSay("tree.nothingToSet");
        const revision = record["revision"];
        const call = {
          _tag: "edit",
          batch: [{ ref, patch, ...(revision === undefined ? {} : { revision }) }],
        };
        // A tool's own file asks first, as the core's offer of one does; a
        // script isn't asked, and reads the same words on the report.
        const tool = /^tools\.(.+)$/.exec(String(ref["key"]))?.[1];
        const file = patch["value"];
        if (tool !== undefined && typeof file === "string" && (yield* canAsk)) {
          const costs = yield* tellFirst(call);
          const w = yield* Wording;
          const use = w.code("action", {
            code: "use_found_tool",
            message: file,
            params: { tool, path: file },
          });
          if (costs.includes("own_tool") && !(yield* confirmed(use, false))) return;
        }
        yield* reportWrite(yield* send(call));
        // A setting the app can't apply here says why after its change, as
        // `show` does; a script reads it on the record.
        const why = record["unsupported"];
        if (typeof why === "string" && !(yield* Json)) {
          const w = yield* Wording;
          yield* stdout(`  can't apply here: ${w.value("SettingUnsupported", why)}`);
        }
      }).pipe(Effect.catchTag("Refused", refused));
    // A type whose value differs by its key, as a setting's does, gets one
    // `set <key>` per key, so each key's help shows the flags its own value
    // takes, an object's parts included, rather than every key's at once.
    const keyed =
      t.variants.length > 1 &&
      t.variants.every((v) => v.ref.length === 1 && v.ref[0]!.words.length === 1);
    commands.push(
      keyed
        ? (Command.make("set").pipe(
            Command.withDescription("Change one; null unsets a value"),
            Command.withSubcommands(
              t.variants.map((v) => {
                const key = v.ref[0]!.words[0]!;
                const ref: Obj = { _tag: t.type, [v.ref[0]!.key]: key };
                // The served schema puts the key's own message on its value,
                // which describes the command; its flags say what they type:
                // the value, or each part of it.
                const message = v.spec.find((f) => f.description !== undefined)?.description;
                const flags = patchFlags(
                  ["set"],
                  ref,
                  v.spec.map((f): Field => {
                    if (f.parts === undefined) return { ...f, description: "The new value" };
                    const { description, ...parts } = f;
                    return description === undefined ? f : parts;
                  }),
                );
                // A site's own key is a secret, so it is typed at a prompt or
                // piped with --stdin, never on the command line, where shell
                // history and process lists keep it: no flag of its own takes
                // it, and `--set value=…` and a key typed after the setting's
                // are refused, rather than echoed back in a parse error.
                if (key.startsWith("site_key.")) {
                  const own = patchFlags(["set"], ref, []);
                  return Command.make(
                    key,
                    {
                      ...own.flags,
                      typedKey: Argument.String("value").pipe(
                        Argument.withDescription(
                          "Never taken: pipe the key in with --stdin, or type it at the prompt",
                        ),
                        Argument.optional,
                      ),
                      set: setFlag,
                      stdin: Flag.Boolean("stdin").pipe(
                        Flag.withDescription(say("tree.keyFromStdin")),
                        Flag.withDefault(false),
                      ),
                    },
                    (input) =>
                      Effect.gen(function* () {
                        // By the pair's name alone, before its value is read
                        // as JSON, so an unquoted key is refused alike.
                        const pairs = ((input as Obj)["set"] as ReadonlyArray<string>) ?? [];
                        if (
                          Option.isSome((input as Obj)["typedKey"] as Option.Option<string>) ||
                          pairs.some(
                            (p) => keyOf(p.slice(0, Math.max(0, p.indexOf("=")))) === "value",
                          )
                        )
                          return yield* usageSay("tree.keyOnCommandLine", {
                            command: `arroxy setting set ${key} --stdin`,
                          });
                        const typed = (input as Obj)["stdin"] === true;
                        const given = yield* secret(say("tree.keyPrompt", { key }), typed);
                        if (given === "") return yield* usageSay("tree.keyNone");
                        return yield* setTo(
                          {
                            ...(input as Obj),
                            set: [
                              ...(((input as Obj)["set"] as ReadonlyArray<string>) ?? []),
                              `value=${JSON.stringify(given)}`,
                            ],
                          },
                          ref,
                          own,
                        );
                      }),
                  ).pipe(Command.withDescription(message ?? `Change ${key}`));
                }
                // The value typed after the key, as `git config` takes one,
                // reads as `--value` does, where that flag types it: the
                // value itself, or a tagged value's word.
                const typedAs = ["value", "value:_tag"].find((k) => k in flags.spec.flags);
                return Command.make(
                  key,
                  {
                    ...flags.flags,
                    ...(typedAs === undefined
                      ? {}
                      : {
                          valueWord: Argument.String("value").pipe(
                            Argument.withDescription("The new value, as --value takes it"),
                            Argument.optional,
                          ),
                        }),
                    set: setFlag,
                  },
                  (input) =>
                    Effect.gen(function* () {
                      const i = input as Obj;
                      const word = Option.getOrUndefined(
                        (i["valueWord"] ?? Option.none()) as Option.Option<string>,
                      );
                      if (typedAs === undefined || word === undefined)
                        return yield* setTo(i, ref, flags);
                      const flagged = i[typedAs];
                      const pairs = (i["set"] as ReadonlyArray<string> | undefined) ?? [];
                      if (
                        (Array.isArray(flagged)
                          ? flagged.length > 0
                          : Option.isOption(flagged) && Option.isSome(flagged)) ||
                        pairs.some(
                          (p) => keyOf(p.slice(0, Math.max(0, p.indexOf("=")))) === "value",
                        )
                      )
                        return yield* usageSay("tree.valueTwice", { key });
                      return yield* setTo(
                        { ...i, [typedAs]: Array.isArray(flagged) ? [word] : Option.some(word) },
                        ref,
                        flags,
                      );
                    }),
                ).pipe(Command.withDescription(message ?? `Change ${key}`));
              }),
            ),
          ) as Built)
        : Command.make(
            "set",
            {
              ref: refArg,
              refJson: refFlag,
              ...refFlags,
              ...patchFlags(["ref", "set", "unset", ...refNames]).flags,
              set: setFlag,
              ...unsetFlags,
            },
            (input) =>
              Effect.flatMap(pick(input as Obj), (ref) =>
                // Read back typed by the variant the ref names.
                setTo(input as Obj, ref, patchFlags(["ref", "set", "unset", ...refNames], ref)),
              ),
          ).pipe(
            Command.withDescription(
              `${byType(t) ? "Change it" : "Change one"}; null unsets a value`,
            ),
          ),
    );
    // A record made from scratch, under the key given or one the core
    // makes up.  Not an add: the `add` verb already makes one, from inputs
    // `new` has no flags for.  A record with a name takes it as the one
    // word after `new`, as a person names what they make, and its key, which
    // scripts name, as `--key`.
    const keyField = t.variants[0]?.ref.find((f) => f.required)?.key;
    const named = t.variants[0]?.spec.some((f) => f.key === "name") === true;
    const keyWhat = "Its key; without one, Arroxy makes one up";
    if (t.creates && t.type !== "add")
      commands.push(
        Command.make(
          "new",
          {
            ...(named
              ? {
                  nameWord: Argument.String("name").pipe(
                    Argument.withDescription("Its name, such as Small 360"),
                    Argument.optional,
                  ),
                  key: Flag.String("key").pipe(Flag.withDescription(keyWhat), Flag.optional),
                }
              : {
                  key: Argument.String("key").pipe(
                    Argument.withDescription(keyWhat),
                    Argument.optional,
                  ),
                }),
            ...patchFlags(["key", "set"]).flags,
            set: setFlag,
          },
          (input) =>
            Effect.gen(function* () {
              const i = input as Obj;
              const key = Option.getOrUndefined(i["key"] as Option.Option<string>);
              const name = named
                ? Option.getOrUndefined(i["nameWord"] as Option.Option<string>)
                : undefined;
              if (key !== undefined && keyField === undefined)
                return yield* usageSay("tree.noKey", { words });
              const ref: Obj =
                key === undefined || keyField === undefined
                  ? { _tag: t.type }
                  : { _tag: t.type, [keyField]: key };
              const flagged = yield* patchOf(i, patchFlags(["key", "set"], ref));
              if (name !== undefined && flagged["name"] !== undefined)
                return yield* usageSay("tree.nameTwice", { words });
              const patch = name === undefined ? flagged : { name, ...flagged };
              yield* reportWrite(
                yield* send({ _tag: "edit", batch: [{ ref, patch: { ...patch, new: true } }] }),
              );
            }).pipe(Effect.catchTag("Refused", refused)),
        ).pipe(Command.withDescription(`Create a ${words}`)),
      );
  }

  // `task wait`: one task, one request, or the tasks a filter names, followed
  // to the end.  A request named alone is waited for as itself, since a link
  // of it may go on as another request's download, which no filter of its own
  // tasks finds.
  const waitFlags = fieldFlags(filters, ["ref", "set", "timeout"]);
  if (t.type === "task")
    commands.push(
      Command.make(
        "wait",
        {
          ref: refArg,
          refJson: refFlag,
          ...waitFlags.flags,
          set: setFlag,
          timeout: timeoutFlag,
        },
        (input) =>
          Effect.gen(function* () {
            const i = input as Obj;
            const word = Option.getOrUndefined(i["ref"] as Option.Option<string>);
            const json = Option.getOrUndefined(i["refJson"] as Option.Option<string>);
            const where = yield* withSet(waitFlags.values(i), i);
            const requests = Object.keys(where).length === 1 ? where["add"] : undefined;
            const ref: Obj =
              word !== undefined || json !== undefined
                ? yield* pick(i)
                : Array.isArray(requests) && requests.length === 1
                  ? { _tag: "add", key: requests[0] }
                  : { _tag: "task", where };
            const wait = yield* settle(
              ref,
              Option.getOrUndefined(i["timeout"] as Option.Option<number>),
            ).pipe(
              // A task or a request the core has none of is said as `show` says it.
              Effect.catchTag("Refused", (r) =>
                Effect.gen(function* () {
                  if (!notFound(r)) return yield* r;
                  yield* emit("refusal", r.refusal, () =>
                    absentText(
                      ref["_tag"] === "add" ? "request" : noun,
                      { ref },
                      n.own.has("list"),
                    ),
                  );
                  return yield* new Exit({ code: exitCodes.failed });
                }),
              ),
            );
            const code = exitOf(wait);
            if (code !== 0) return yield* new Exit({ code });
          }).pipe(Effect.catchTag("Refused", refused)),
      ).pipe(
        Command.withDescription(
          "Wait until the tasks have ended, need you, or go on by themselves later, as after a yt-dlp update (exit codes: 0 done, 1 failed or cancelled, 3 needs you, 5 timed out, 6 later)",
        ),
      ),
    );
  // `answer` is its own command, which fills the question's prompts.  A
  // saved answer (`save_answer`) is a paste's, held for its Download, and
  // only a person's window makes a paste; the CLI answers a question in
  // turn instead, so it offers no command for it.
  // An action code one of the noun's own subcommands already names is sent
  // with `call`, as `show` prints it, which the noun's help says.
  // A profile's place in the list is a write of its own, which no record
  // offers as an action: `move` writes it, as the app's drag does.
  if (t.type === "feedback") commands.push(feedbackSend);
  // A vote names a feature or a language, which `feature` and `language` take.
  if (t.type === "vote") commands.push(voteFeature, voteLanguage);
  if (t.type === "own_folder") commands.push(folderAdd);
  if (t.type === "ai_service") commands.push(...aiCommands);
  if (t.type === "telegram_bot") commands.push(...telegramCommands);
  if (t.type === "webhook") commands.push(...webhookCommands);
  if (t.type === "gate") commands.push(limitsSet, limitsReset);
  if (shelf !== undefined) commands.push(...shelf.more({ ref: refArg, refJson: refFlag, pick }));
  // The import's answer names groups and profiles, which `bring` takes.
  if (t.type === "import") commands.push(importBring);
  const own = ownSubcommands(t);
  const clashing: Array<string> = [];
  // What only the record's notices offer, which its help lists apart, as
  // offered by a notice it has.
  const fromNotices: Array<Built> = [];
  for (const a of t.actions) {
    if (a.code === "answer" || a.code === "save_answer") continue;
    if (shelf !== undefined && shelf.verbs[a.code] === undefined) continue;
    // The feedback record's send is `feedback send`, which fills its slots.
    if (a.code === "send_report" || a.code === "send_report_with_links") continue;
    // A report about a download is `feedback send --about`, as `show` prints it.
    if (a.code === "report_download") continue;
    // I understand is `arroxy terms`, which shows what is understood first.
    if (a.code === "understand") continue;
    // `arroxy telegram code` makes it and waits for it.
    if (a.code === "new_telegram_code") continue;
    // Its paths are for a player of the session that asks, which a command has none of.
    if (a.code === "play_file") continue;
    if (t.type === "profile" && a.code === "place_profile") {
      commands.push(moveCommand(a, refArg, refFlag, pick, get));
      continue;
    }
    if (own.has(n.verb(a.code))) clashing.push(n.verb(a.code));
    else
      (a.onNotice === true ? fromNotices : commands).push(
        actionCommand(
          t,
          t.type === "result" || ofSetAlone(t, a) ? view.choices : [],
          n,
          a,
          noun,
          // A new link is one download's, and a type of one record has no other to name.
          a.code === "new_link" || byType(t) ? refArg : refsArg,
          refFlag,
          setFlag,
          pick,
          refFlags,
          hasChoices ? view.choices : [],
          searchesFor(view),
        ),
      );
  }
  const also =
    clashing.length === 0
      ? ""
      : ` (${clashing.join(", ")}: an action, not this command's own; send it with arroxy call, from what show prints)`;
  return Command.make(noun).pipe(
    Command.withDescription(`${shelf?.help ?? nounHelp[t.type] ?? t.description ?? noun}${also}`),
    Command.withSubcommands(
      fromNotices.length === 0
        ? commands
        : [
            ...commands,
            {
              group: `From the ${noun}'s notices (arroxy ${noun} show lists those it has)`,
              commands: fromNotices,
            },
          ],
    ),
  ) as Built;
};

const actionCommand = (
  t: TypeInfo,
  choiceFields: ReadonlyArray<Field>,
  n: NounCommands,
  a: ActionInfo,
  noun: string,
  // The record it acts on, or each of several.
  refArg: Argument.Argument<Option.Option<string> | ReadonlyArray<string>>,
  refFlag: Flag.Flag<Option.Option<string>>,
  setFlag: Flag.Flag<ReadonlyArray<string>>,
  pick: (input: Obj) => ReturnType<typeof refOf>,
  refFlags: typeof entryFlags | {},
  unsettable: ReadonlyArray<Field>,
  searches: boolean,
) => {
  const flags = actionFlags(t, a.params);
  // A result's action that is an add takes an add's choices, past what the
  // core wrote in its call: a section to trim, a codec to convert to.
  // Get subtitles takes the choices about them alone.
  const adds = choiceFields.length > 0 && !makesNoDownload.has(a.code);
  // It makes no download to follow; `arroxy subtitles` waits for it.
  const follows = adds && a.code !== "get_subtitles";
  const choiceFlags = fieldFlags(
    !adds
      ? []
      : a.code === "get_subtitles"
        ? choiceFields.filter((f) => aboutSubtitles.test(f.key))
        : choiceFields,
    [...actionFixed(t), ...flags.own.names, ...flags.filters.names],
    { ask: true },
  );
  return Command.make(
    n.verb(a.code),
    {
      ref: refArg,
      // A new link follows the download it is for.
      ...(a.code === "new_link"
        ? {
            link: Argument.String("link").pipe(
              Argument.withDescription("A new link to the same file"),
              Argument.optional,
            ),
          }
        : {}),
      refJson: refFlag,
      ...refFlags,
      ...flags.own.flags,
      ...flags.filters.flags,
      ...choiceFlags.flags,
      set: setFlag,
      from: Flag.String("from").pipe(
        Flag.withDescription("Where the action sits: notice:<id>, failure, hold or question"),
        Flag.optional,
      ),
      yes: Flag.Boolean("yes").pipe(Flag.withDescription("Confirm it"), Flag.withDefault(false)),
      ...((t.type !== "result" || a.code !== "remove") && a.code !== "move_to_trash"
        ? {}
        : {
            forGood: Flag.Boolean("for-good").pipe(
              Flag.withDescription(
                "Delete a file for good where the trash won't take it, without asking",
              ),
              Flag.withDefault(false),
            ),
          }),
      ...(a.code !== "move_to_trash"
        ? {}
        : {
            unknownToo: Flag.Boolean("unknown-too").pipe(
              Flag.withDescription(
                "Also move what was here before Arroxy kept track of what you added yourself",
              ),
              Flag.withDefault(false),
            ),
          }),
      // An add is followed as `arroxy add` follows one.
      ...(!follows
        ? {}
        : {
            noWait: Flag.Boolean("no-wait").pipe(
              Flag.withDescription("Return once added, without following"),
              Flag.withDefault(false),
            ),
            timeout: timeoutFlag,
          }),
      folder: Flag.String("folder").pipe(
        Flag.withDescription(
          `A folder on the core's machine, for an action that asks for one: a path, or one of its usual folders, in any case, ${placeNames.slice(0, -1).join(", ")} or ${placeNames.at(-1)} (videos is Movies on a Mac), optionally with folders under it like videos/Talks or Videos\\Talks. ./videos is a folder in the one you run this from`,
        ),
        Flag.optional,
      ),
      file: Flag.String("file").pipe(
        Flag.withDescription("A file on the core's machine, for an action that asks for one"),
        Flag.optional,
      ),
      to: Flag.String("to").pipe(
        Flag.withDescription("List more: the position in the list to list to"),
        Flag.optional,
      ),
      name: Flag.String("name").pipe(
        Flag.withDescription("The new profile's name, when the action makes one"),
        Flag.optional,
      ),
      ...(spoken(t) && asksLanguage.has(a.code)
        ? {
            language: Flag.String("language").pipe(
              Flag.withDescription(
                a.code === "translate_text"
                  ? "Into this language, such as uk or zh-Hant; without it, the first one you picked"
                  : "The language, such as uk or zh-Hant",
              ),
              Flag.optional,
            ),
          }
        : {}),
      omit: Flag.String("omit").pipe(
        Flag.withDescription("A choice of the change list to leave out; repeat for more"),
        Flag.atLeast(0),
      ),
      include: Flag.String("include").pipe(
        Flag.withDescription("A choice the change list leaves out by default, to write"),
        Flag.atLeast(0),
      ),
      // An add's Download, as a paste offers it, keeps each list's first N.
      ...(t.type === "add"
        ? {
            howMany: Flag.String("how-many").pipe(
              Flag.withDescription(
                "For Download: how many of each list's entries to keep, its first: a number, or all",
              ),
              Flag.optional,
            ),
          }
        : {}),
      ...(t.type === "task" || t.type === "add"
        ? {
            speedLimit: Flag.String("speed-limit").pipe(
              Flag.withDescription(
                "For Limit speed and Download: each download's own speed limit, such as 5M or 500K, or none for no limit of its own",
              ),
              Flag.filterMap(
                (text) => {
                  if (text.trim().toLowerCase() === "none") return Option.some<number | null>(null);
                  const n = bytesOf(text);
                  return n !== undefined && n > 0 ? Option.some<number | null>(n) : Option.none();
                },
                () => say("tree.speedLimitExpected"),
              ),
              Flag.optional,
            ),
            startAt: Flag.String("start-at").pipe(
              Flag.withDescription(
                `For Change start time and Download: when the downloads start, such as 02:00 or ${dayAhead()} 02:00 on this computer, or none for at once`,
              ),
              Flag.filterMap(
                (text) => {
                  if (text.trim().toLowerCase() === "none") return Option.some<string | null>(null);
                  return Option.fromUndefinedOr<string | null | undefined>(startTimeAhead(text));
                },
                () => say("tree.startAtExpected", { day: dayAhead() }),
              ),
              Flag.optional,
            ),
          }
        : {}),
    },
    (input) =>
      Effect.gen(function* () {
        const i = input as Obj;
        const howMany = Option.getOrUndefined(
          (i["howMany"] ?? Option.none()) as Option.Option<string>,
        );
        const counted = howMany === undefined ? undefined : howManyValue(howMany);
        if (howMany !== undefined && !Schema.is(HowMany.strict)(counted))
          return yield* usageSay("tree.howManyBad", { given: howMany });
        const byteRate = Option.getOrUndefined(
          (i["speedLimit"] ?? Option.none()) as Option.Option<number | null>,
        );
        const startAt = Option.getOrUndefined(
          (i["startAt"] ?? Option.none()) as Option.Option<string | null>,
        );
        const params = flags.own.values(i);
        const where: Mutable = flags.filters.values(i);
        const choices: Mutable = choiceFlags.values(i);
        for (const [k, v] of yield* setPairs(i["set"] as ReadonlyArray<string>)) {
          if (a.params.some((p) => p.key === k)) params[k] = overFlags(params[k], v);
          else if (choiceFields.some((f) => f.key === k) && !(k in where))
            choices[k] = overFlags(choices[k], v);
          else where[k] = overFlags(where[k], v);
        }
        yield* withNamed(where);
        const given = i["ref"] as Option.Option<string> | ReadonlyArray<string>;
        const typed = Option.isOption(given) ? Option.toArray(given) : given;
        const asSet = ofSetAlone(t, a) && typed.length > 0;
        if (asSet) where["ids"] = typed;
        const words = asSet ? [] : typed;
        const word = words[0];
        const json = Option.getOrUndefined(i["refJson"] as Option.Option<string>);
        const from = Option.getOrUndefined(i["from"] as Option.Option<string>);
        // `defaults unset <choice>`: the word names the layer, never a choice
        // in it, which `set --unset` unsets.  Named alone, it is the layer
        // `show` reads with no word, as `set` writes it.
        if (
          a.code === "unset" &&
          word !== undefined &&
          byType(t) &&
          unsettable.some((f) => f.key === keyOf(word))
        )
          return yield* usageSay("tree.unsetChoice", {
            choice: word,
            command: commandLine(["arroxy", noun, "set", "--unset", word]),
          });
        // On a named result the filters name nothing to find, and a choice
        // whose flag a filter's or the folder slot's name took first would be
        // dropped or misread (`--kind` reads a list): it is refused with the
        // way to write the choice, or, by an action that takes none, as such.
        if (choiceFields.length > 0 && (word !== undefined || json !== undefined)) {
          const taken = [
            ...Object.keys(where).filter((k) => choiceFields.some((f) => f.key === k)),
            ...(Option.isSome(i["folder"] as Option.Option<string>) ? ["folder"] : []),
          ];
          if (taken.length > 0 && !adds)
            return yield* usageSay("tree.takesNoChoices", { label: n.verb(a.code) });
          if (taken.length > 0)
            return yield* usageSay("tree.choiceTaken", () => ({
              action: n.verb(a.code),
              flags: taken.map(flagName).join(", "),
              count: taken.length,
              first: taken[0],
            }));
        }
        const o = {
          yes: i["yes"] as boolean,
          forGood: i["forGood"] === true,
          unknownToo: i["unknownToo"] === true,
          ...(!follows
            ? {}
            : {
                noWait: i["noWait"] === true,
                timeout: Option.getOrUndefined(i["timeout"] as Option.Option<number>),
              }),
          ...optionalField("to", i),
          ...(Option.isSome(i["folder"] as Option.Option<string>)
            ? { folder: pathTyped((i["folder"] as Option.Some<string>).value) }
            : {}),
          ...optionalField("file", i),
          ...optionalField("name", i),
          ...(i["language"] === undefined ? {} : optionalField("language", i)),
          ...newLinkOf(i),
          ...listField("omit", i),
          ...listField("include", i),
          ...(counted === undefined ? {} : { howMany: counted as number | "all" }),
          ...(Object.keys(choices).length === 0 ? {} : { choices }),
          ...(byteRate === undefined ? {} : { byteRate }),
          ...(startAt === undefined ? {} : { startAt }),
        };
        const singleton = byType(t);
        // A set: the tasks or records a filter names, and its own action.
        if (word === undefined && json === undefined && !singleton) {
          yield* strayEntryFlags(t, i);
          if (Object.keys(where).length === 0)
            return yield* usageSay("tree.nameOrFilter", { words: wordsOf(noun) });
          const { json, page } = yield* findPage(t.type, where);
          // A set page's total and actions; a page of a kind this CLI
          // doesn't know has neither, and offers nothing it can send.
          const set = page._tag === "records" || page._tag === "projected" ? page : undefined;
          if (set?.total === 0)
            return yield* emit("page", json, () =>
              [say("tree.noMatch", { words: wordsOf(noun) }), ...unmatched(noun, where)].join("\n"),
            );
          return yield* run(
            noun,
            n,
            { _tag: t.type, where },
            placed(undefined, [
              ...((set?.actions ?? []) as ReadonlyArray<Obj>),
              ...(t.type === "task" && a.code === "translate_text" ? [translateSet(where)] : []),
            ]),
            a.code,
            params,
            o,
          );
        }
        const one = (named: string | undefined) =>
          Effect.gen(function* () {
            const ref = yield* pick({ ...i, ref: Option.fromUndefinedOr(named) });
            const record = yield* send({ _tag: "get", ref });
            if (record["_tag"] === "absent") {
              yield* emit("record", record, () => absentText(noun, record, n.own.has("list")));
              return yield* new Exit({ code: exitCodes.failed });
            }
            const acts = actionsAt(record, from);
            if (acts === undefined) return yield* usageSay("tree.fromNothing", { from });
            yield* run(noun, n, ref, acts, a.code, params, {
              ...o,
              at: from === undefined ? undefined : { from, all: placesOf(record) },
              whyNot:
                a.code === "sleep_when_done" ? noSleepText(record, yield* Wording) : undefined,
            });
          }).pipe(Effect.catchTag("Refused", refused));
        if (words.length < 2) return yield* one(word);
        if (json !== undefined) return yield* usageSay("tree.refAlone", { given: words.join(" ") });
        // Each by itself, so one that can't take it stops none after it; the
        // command ends as the first that didn't go.
        let failed: Exit | undefined;
        for (const w of words)
          yield* one(w).pipe(
            Effect.catchTag("Exit", (e) => Effect.sync(() => void (failed ??= e))),
          );
        if (failed !== undefined) return yield* failed;
      }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(
    Command.withDescription(
      (searches ? searchActionHelp[t.type]?.[a.code] : undefined) ??
        actionHelp[t.type]?.[a.code] ??
        helpOf(a.message),
    ),
  );
};

// An action's catalog message names each param as `{param}`, which the
// record's own action fills and its command takes as a flag: in help, with
// no record, the flag's words, after "the" unless a word such as "your"
// already says whose ("Make the output", "Use your tool at the path").
const helpOf = (message: string) => {
  const help = message.replace(
    /(\S*\s)?\{([\w.]+)\}/g,
    (_, before: string | undefined, key: string) => {
      const words = flagName(key).replaceAll(/[-.]/g, " ");
      const owned = before !== undefined && /^(own|your|its|their|the|a|an)\s$|'s\s$/i.test(before);
      return `${before ?? ""}${owned ? "" : "the "}${words}`;
    },
  );
  return help.charAt(0).toUpperCase() + help.slice(1);
};

// `folder add`: each folder shows in the Library as it is read.
const folderAdd = Command.make(
  "add",
  {
    folders: Argument.String("folder").pipe(
      Argument.withDescription("A folder of videos or music, or several"),
      Argument.atLeast(1),
    ),
  },
  ({ folders }) =>
    Effect.gen(function* () {
      const batch = folders.map((f) => ({
        ref: { _tag: "own_folder" },
        patch: { path: onCore(f) },
      }));
      yield* reportWrite(yield* send({ _tag: "edit", batch }), true);
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Add a folder you already have to the Library, its folders included; Arroxy reads it and changes nothing in it",
  ),
  Command.withExamples([
    { command: "arroxy folder add ~/Movies", description: "Show what is in ~/Movies" },
    { command: "arroxy folder list", description: "See how far Arroxy has read it" },
  ]),
);

// `limits set` and `limits reset`: a person's own limits of a site, or of an
// account there, by the id `limits show` prints.
const limitsOf = {
  site: Argument.String("site").pipe(
    Argument.withDescription("A site, by its name or address, such as youtube or vimeo.com"),
  ),
  account: Flag.String("account").pipe(
    Flag.withDescription("Of one account there, by the id arroxy limits show prints"),
    Flag.optional,
  ),
};
const writeLimits = (site: string, account: Option.Option<string>, limits: Obj | null) =>
  Effect.gen(function* () {
    const ref = { _tag: "gate", site };
    const patch = {
      ...Option.match(account, { onNone: () => ({}), onSome: (a) => ({ account: a }) }),
      limits,
    };
    yield* reportWrite(yield* send({ _tag: "edit", batch: [{ ref, patch }] }));
  }).pipe(Effect.catchTag("Refused", refused));
const limitsSet = Command.make(
  "set",
  {
    ...limitsOf,
    atOnce: Flag.Int("at-once").pipe(
      Flag.withDescription("Downloads that may run at once there"),
      Flag.optional,
    ),
    pause: Flag.String("pause").pipe(
      Flag.withDescription("The pause between links it looks up, such as 10s or 1m30s; 0 for none"),
      Flag.optional,
    ),
    hour: Flag.Int("hour").pipe(
      Flag.withDescription("Links it looks up in an hour; 0 for any number"),
      Flag.optional,
    ),
  },
  ({ site, account, atOnce, pause, hour }) =>
    Effect.gen(function* () {
      const ms = Option.isNone(pause)
        ? undefined
        : pause.value === "0"
          ? 0
          : Option.getOrElse(lengthOf(pause.value), () => {
              const read = lengthTyped(pause.value);
              return read.ok ? read.value : undefined;
            });
      if (Option.isSome(pause) && ms === undefined)
        return yield* usageSay("tree.pauseNotTime", { value: pause.value });
      if (Option.isNone(atOnce) && Option.isNone(hour) && ms === undefined)
        return yield* usageSay("tree.limitsNone", {
          command: "arroxy limits set youtube --pause 10s",
        });
      yield* writeLimits(site, account, {
        ...(Option.isNone(atOnce) ? {} : { atOnce: atOnce.value }),
        ...(ms === undefined ? {} : { pause: ms }),
        ...(Option.isNone(hour) ? {} : { hour: hour.value }),
      });
    }),
).pipe(
  Command.withDescription(
    "Set your own limits of a site: how many files at once, the pause between links and how many an hour. What you leave out stays",
  ),
  Command.withExamples([
    {
      command: "arroxy limits set youtube --pause 10s --hour 200",
      description: "Go slower at YouTube",
    },
    {
      command: "arroxy setting set other_sites --value-pause 5",
      description: "Go slower at every site Arroxy has no limits of its own for",
    },
  ]),
);
const limitsReset = Command.make("reset", limitsOf, ({ site, account }) =>
  writeLimits(site, account, null),
).pipe(Command.withDescription("Go back to Arroxy's own limits of a site"));

// `profile move`: the profile's `place` in the one list, beside another
// profile or at an end, written at the revision it was read at.
const moveCommand = (
  a: ActionInfo,
  refArg: Argument.Argument<Option.Option<string>>,
  refFlag: Flag.Flag<Option.Option<string>>,
  pick: (input: Obj) => ReturnType<typeof refOf>,
  get: (ref: Obj) => ReturnType<typeof send>,
) =>
  Command.make(
    "move",
    {
      ref: refArg,
      refJson: refFlag,
      first: Flag.Boolean("first").pipe(
        Flag.withDescription("To the top of the list"),
        Flag.withDefault(false),
      ),
      last: Flag.Boolean("last").pipe(
        Flag.withDescription("To the bottom of the list"),
        Flag.withDefault(false),
      ),
      before: Flag.String("before").pipe(
        Flag.withDescription("Just above this profile"),
        Flag.optional,
      ),
      after: Flag.String("after").pipe(
        Flag.withDescription("Just below this profile"),
        Flag.optional,
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const i = input as Obj;
        const before = Option.getOrUndefined(i["before"] as Option.Option<string>);
        const after = Option.getOrUndefined(i["after"] as Option.Option<string>);
        const places = [
          ...(i["first"] === true ? ["first" as const] : []),
          ...(i["last"] === true ? ["last" as const] : []),
          ...(before === undefined ? [] : [{ before }]),
          ...(after === undefined ? [] : [{ after }]),
        ];
        if (places.length !== 1) return yield* usageSay("tree.sayWhere");
        const ref = yield* pick(i);
        const record = yield* get(ref);
        if (record["_tag"] === "absent") {
          yield* emit("record", record, () => absentText("profile", record, true));
          return yield* new Exit({ code: exitCodes.failed });
        }
        const revision = record["revision"];
        yield* reportWrite(
          yield* send({
            _tag: "edit",
            batch: [
              { ref, patch: { place: places[0] }, ...(revision === undefined ? {} : { revision }) },
            ],
          }),
        );
      }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(Command.withDescription(helpOf(a.message)));

// Text that is no link is as one left out: the usage says what the command needs.
const newLinkOf = (i: Obj) => {
  const given = i["link"];
  const typed = Option.isOption(given) ? Option.getOrUndefined(given) : undefined;
  const link = typeof typed === "string" ? typedLink(typed) : undefined;
  return link === undefined ? {} : { link };
};
const optionalField = (key: string, i: Obj) => {
  const v = Option.getOrUndefined(i[key] as Option.Option<string>);
  return v === undefined ? {} : { [key]: v };
};

const listField = (key: string, i: Obj) => {
  const v = i[key] as ReadonlyArray<string>;
  return v.length === 0 ? {} : { [key]: v };
};

// The command that lists a set a record counts, such as a queue section's
// tasks: its type's `list` with the filters' flags.
const listOf = (view: SchemaView, noun?: string) => (of: Obj) => {
  const type = view.types.find((x) => x.type === of["_tag"]);
  return commandLine([
    "arroxy",
    (of["_tag"] === "item" ? noun : undefined) ?? nounOf(String(of["_tag"])),
    "list",
    ...targetWords(of, fieldFlags(type?.filters ?? [], listFixed)),
  ]);
};

// What a setting or a device's preference with no value in its spec is:
// one the user set whose value the core never sends, as a site's own key;
// else what the core says leaving it unset means (`unset`, beside what
// Arroxy ships where both are given, as usage reports not yet answered)
// or what Arroxy ships; from a core that says neither, that it is unset.
const unsetValue = (r: Obj, w: Wording) => {
  if (r["userSet"] === true) return say("tree.setHidden");
  const means =
    typeof r["unset"] === "string" ? w.value("UnsetMeaning", r["unset"], r["unset"]) : undefined;
  if (r["shipped"] === undefined) return means ?? say("tree.notSet");
  const key = (r["ref"] as Obj | undefined)?.["key"];
  const words = typeof key === "string" ? settingWords(key, r["shipped"], w) : undefined;
  const why = means ?? say("tree.shipped");
  if (words !== undefined) return `${words}, ${why}`;
  const measured = typeof key === "string" ? w.measures(key, r["shipped"]) : undefined;
  return `${measured ?? valueText(r["shipped"])} (${why})`;
};
// A setting's value in the words Settings shows it in, with the value
// `setting set` takes beside it; undefined where Settings shows no words.
const settingWords = (key: string, value: unknown, w: Wording) => {
  const words = lineValueWords(key, value, w) ?? w.settingValue(key, value);
  return words === undefined ? undefined : `${words} (${valueText(value)})`;
};
// A setting record's value as `setting show` and `setting list` say it:
// the user's, else what leaving it unset means.
const settingValueOf = (r: Obj, w: Wording) => {
  const value = (r["spec"] as Obj | undefined)?.["value"];
  if (value === undefined) return unsetValue(r, w);
  const key = String((r["ref"] as Obj)["key"]);
  return settingWords(key, value, w) ?? w.measures(key, value) ?? valueText(value);
};

// A recorded result's or file's state in the contract's words.
const stateWords = (state: string): string | undefined =>
  (recordedStates as { readonly [k: string]: string })[state];

// How a song's lyrics were last looked up, and the command that prints them;
// none for a record that says nothing of any.
const lyricsState = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const lyrics = r["_tag"] === "result" ? (r["lyrics"] as Obj | undefined) : undefined;
  if (lyrics === undefined) return [];
  const state = String(lyrics["state"]);
  const read = commandLine(["arroxy", "lyrics", "show", String((r["ref"] as Obj)["id"])]);
  const site = w.name.site(String((r["item"] as Obj)["site"]));
  const from = lyricsFrom(String(lyrics["source"]), site);
  const has = state === "timed" || state === "plain";
  return [`lyrics state: ${w.value("LyricsState", state)}${has ? `, from ${from}: ${read}` : ""}`];
};

// A song's words, a line each, with when each is sung where it is known.
const lyricsLines = (r: Obj): ReadonlyArray<string> =>
  (r["lines"] as ReadonlyArray<Obj>).map((l) =>
    typeof l["at"] === "number"
      ? `${lengthText(Math.floor(l["at"] / 1000) * 1000).padStart(5)}  ${String(l["text"])}`.trimEnd()
      : String(l["text"]),
  );

const folderLines = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const { unread = [], drives = [] } = (r["trouble"] as Obj | undefined) ?? {};
  const parts = (key: string, those: unknown) =>
    (those as ReadonlyArray<string>).map((folder) => `  ${say(key, { folder })}`);
  return [
    `  ${String(r["path"])}`,
    `  ${folderFacts(r, w)}`,
    ...parts("tree.folderUnread", unread),
    ...parts("tree.folderDrive", drives),
    ...((r["courses"] ?? []) as ReadonlyArray<Obj>).flatMap((c) =>
      c["item"] === undefined
        ? []
        : [
            `  ${say("tree.folderCourse", {
              folder: String(c["path"]) || path.basename(String(r["path"])),
              command: commandLine(["arroxy", "library", "show", ...refWords(c["item"] as Obj)]),
            })}`,
          ],
    ),
    `  ${commandLine(["arroxy", "library", "list", "--in-folder", ...refWords(r["ref"] as Obj)])}`,
  ];
};

// A model's languages: those here, then those it can get, and how badly it
// knows the weak ones.
const modelLines = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const all = (r["languages"] ?? []) as ReadonlyArray<Obj>;
  const names = (those: ReadonlyArray<Obj>) =>
    those.map((l) => `${w.name.language(String(l["language"]))} (${String(l["language"])})`);
  const marked = (mark: string, key: string) => {
    const those = names(all.filter((l) => l["mark"] === mark && l["state"] !== "here"));
    return those.length === 0 ? [] : [`  ${say(key, { languages: those.join(", ") })}`];
  };
  const here = names(all.filter((l) => l["state"] === "here"));
  return [
    `  ${here.length === 0 ? say("tree.modelNone") : say("tree.modelHere", { languages: here.join(", ") })}`,
    ...marked("good", "tree.modelGood"),
    ...marked("weak", "tree.modelWeak"),
  ];
};
// How an AI stands, and what it offers.
const aiState = (r: Obj, w: Wording) =>
  r["state"] === "trouble" && r["trouble"] !== undefined
    ? w.value("AiTrouble", String(r["trouble"]))
    : w.value("AiState", String(r["state"]));
const aiLines = (r: Obj, w: Wording): ReadonlyArray<string> => [
  `  ${aiState(r, w)}`,
  ...(r["account"] === undefined ? [] : [`  ${String(r["account"])}`]),
  ...(r["program"] === undefined || r["program"] === (r["ref"] as Obj)["id"]
    ? []
    : [`  ${say("ai.second", { ai: String(r["program"]) })}`]),
  ...(r["address"] === undefined
    ? []
    : [
        `  ${r["elsewhere"] === true ? say("ai.elsewhere", { address: String(r["address"]) }) : String(r["address"])}`,
      ]),
  ...((r["models"] ?? []) as ReadonlyArray<Obj>).map(
    (m) =>
      `    ${String(m["id"])}  ${m["elsewhere"] === true ? say("ai.cloud", { model: String(m["name"]) }) : String(m["name"])}`,
  ),
];

// How much of a site's limits is used, then of those of each account there, the
// person's own beside Arroxy's.
const gateLimits = (r: Obj): ReadonlyArray<string> => {
  const seconds = (ms: unknown) => Math.round(Number(ms) / 100) / 10;
  // Its three numbers, or an account's there, and Arroxy's own beside them where
  // a person set others.
  const limitsIn = (of: Obj) =>
    (["atOnce", "pause", "hour"] as const).map((k) => (of[k] ?? { most: 0, own: 0 }) as Obj);
  const numbers = (of: Obj) => {
    const [atOnce, pause, hour] = limitsIn(of) as [Obj, Obj, Obj];
    return {
      used: Number(atOnce["used"]),
      most: Number(atOnce["most"]),
      seconds: seconds(pause["most"]),
      asked: Number(hour["used"]),
      hour: Number(hour["most"]),
    };
  };
  const own = (of: Obj, whose: "site" | "account") => {
    const [atOnce, pause, hour] = limitsIn(of) as [Obj, Obj, Obj];
    const all = [atOnce, pause, hour];
    if (all.every((n) => n["most"] === n["own"] && n["by"] === undefined)) return [];
    return [
      say("tree.gateOwn", {
        most: Number(atOnce["own"]),
        seconds: seconds(pause["own"]),
        hour: Number(hour["own"]),
        over: all.some((n) => n["over"] === true) ? whose : "no",
        by:
          all.some((n) => n["by"] !== "other_sites" && n["most"] !== n["own"]) ||
          all.some((n) => n["by"] === "person")
            ? "person"
            : "others",
      }),
    ];
  };
  return [
    say("tree.gateLimits", numbers(r)),
    ...own(r, "site"),
    ...(r["accounts"] as ReadonlyArray<Obj>).flatMap((a) => [
      say("tree.gateAccount", { ...numbers(a), id: String(a["account"]) }),
      ...own(a, "account"),
    ]),
  ];
};
// A download in a site's line without the time its site's spacing ends: only the
// first goes then, and what holds the line, with its time, is said above it.
const inTurn = (t: Obj): Obj => {
  const state = t["state"] as Obj | undefined;
  const wait = state?.["wait"] as TaskWait | undefined;
  if (wait?.hold?.code !== "pacing") return t;
  const { until: _, ...hold } = wait.hold as Coded & Obj;
  return { ...t, state: { ...state, wait: { ...wait, hold } } };
};
// The downloads whose turn at a site comes next, by name, the first to go on top:
// a few, as a site may hold thousands.
const NEXT_SHOWN = 5;
const nextInLine = (gate: Obj, w: Wording) =>
  Effect.gen(function* () {
    const { count, first } = (gate["inLine"] ?? { count: 0, first: [] }) as {
      readonly count: number;
      readonly first: ReadonlyArray<string>;
    };
    const ids = first.slice(0, NEXT_SHOWN);
    if (ids.length === 0) return [];
    const found = yield* send({ _tag: "find", of: { _tag: "task", where: { ids } } });
    const byId = new Map(
      ((found["records"] as ReadonlyArray<Obj> | undefined) ?? []).map((t) => [
        String((t["ref"] as Obj)["id"]),
        t,
      ]),
    );
    // One that ended since has no place any more.
    const shown = ids.flatMap((id): ReadonlyArray<Obj> => {
      const t = byId.get(id);
      return t === undefined ? [] : [t];
    });
    return shown.length === 0
      ? []
      : [
          `  ${say("tree.gateNext")}`,
          ...shown.map(
            (t, i) =>
              `    ${i + 1}. ${recordName(inTurn(t), w)}  (${refWords(t["ref"] as Obj).join(" ")})`,
          ),
          ...(count > shown.length
            ? [`    ${say("tree.gateNextMore", { count: count - shown.length })}`]
            : []),
        ];
  });
// Whether a site lets Arroxy in, how much of its limits is used and who waits
// there for what (contract `GateRecord`).
const gateLines = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const time = (iso: unknown) => formatTime(language(), String(iso), Date.now());
  const connections = r["connections"] as ReadonlyArray<Obj>;
  const who = (account: unknown) => (account === "anonymous" ? "out" : "in");
  const proxied = (c: Obj) => (c["route"] === "proxy" ? "yes" : "no");
  const shut = (c: Obj, of: unknown, to: string, downloader = "") => {
    const { why, until, named, tries } = of as Obj;
    return say("tree.gateClosed", {
      to,
      by: downloader,
      only: downloader === "" ? "no" : "yes",
      why: String(why),
      time: time(until),
      named: named === true ? "yes" : "no",
      proxy: c["current"] === true ? "no" : proxied(c) === "yes" ? "proxy" : "direct",
      // One with no download of its own, as a page opened in Explore, has no name.
      trying: tries !== undefined || Date.parse(String(until)) <= Date.now() ? "yes" : "no",
    });
  };
  const shuts = (c: Obj) => [
    ...(c["closed"] === undefined ? [] : [shut(c, c["closed"], "all")]),
    ...(c["closedAccounts"] as ReadonlyArray<Obj>).map((a) =>
      shut(
        c,
        a["closed"],
        who(a["account"]),
        a["downloader"] === undefined ? undefined : w.name.engine(String(a["downloader"])),
      ),
    ),
    ...(c["extrasClosed"] === undefined ? [] : [shut(c, c["extrasClosed"], "extras")]),
  ];
  const closed = connections.filter((c) => c["current"] === true).flatMap(shuts);
  return [
    ...(closed.length === 0 ? [say("tree.gateOpen")] : closed),
    ...connections.filter((c) => c["current"] !== true).flatMap(shuts),
    ...gateLimits(r),
    ...connections.flatMap((c) =>
      (c["lines"] as ReadonlyArray<Obj>).map((l) => {
        const held = l["held"] as Obj | undefined;
        return say("tree.gateLine", {
          count: Number(l["waiting"]),
          // `search` is a kind of list too, which this isn't.
          kind: l["kind"] === "search" ? "namedsearch" : String(l["kind"]),
          account: who(l["account"]),
          by: held === undefined ? "nothing" : String(held["by"]),
          time: held?.["until"] === undefined ? "" : time(held["until"]),
        });
      }),
    ),
  ].map((line) => `  ${line}`);
};

/** What a site answered one request (contract `SiteAnswerRecord`), as its history lists it. */
const siteAnswerLine = (r: Obj, w: Wording): string => {
  const time = (iso: unknown) => formatTime(language(), String(iso), Date.now());
  return say("tree.siteAnswer", {
    time: time(r["at"]),
    // `search` is a kind of list too, which this isn't.
    kind: r["kind"] === "search" ? "namedsearch" : String(r["kind"]),
    account: r["account"] === "anonymous" ? "out" : "in",
    proxy: r["route"] === "proxy" ? "yes" : "no",
    by: r["downloader"] === undefined ? "none" : w.name.engine(String(r["downloader"])),
    answer: String(r["answer"]),
    until: r["until"] === undefined ? "none" : time(r["until"]),
    named: r["named"] === true ? "yes" : "no",
    task: String(r["task"] ?? "none"),
  });
};

// The speed limit a task follows that isn't its own, whose it is, and the
// command that shows that or takes it off.
const followedLimit = (r: Obj): ReadonlyArray<string> => {
  const follows = r["followsSpeedLimit"] as Obj | undefined;
  if (typeof follows?.["limit"] !== "number" || follows["from"] === "own") return [];
  const limit = measureText("rate", follows["limit"]);
  if (typeof follows["task"] === "string")
    return [
      say("tree.speedLimitOfList", {
        limit,
        command: commandLine(["arroxy", "task", "show", follows["task"]]),
      }),
    ];
  return [
    say("tree.speedLimitOfAdd", { limit }),
    ...(typeof r["add"] === "string"
      ? [
          `  ${say("tree.speedLimitLift", {
            command: commandLine(["arroxy", "request", "set", r["add"], "--speed-limit", "null"]),
          })}`,
        ]
      : []),
  ];
};

const recordText = (
  noun: string,
  n: NounCommands,
  r: Obj,
  w: Wording,
  list: (of: Obj) => string,
  profileName?: string,
  // What a setting's value line gives way to, as `encoderLines` words it.
  valueLines?: ReadonlyArray<string>,
  // The queue's troubles in words, in `troubles`' order (`troubleWords`).
  troubleLines?: ReadonlyArray<TroubleText | undefined>,
) => {
  // A tool as people know it, with the key a command takes when it differs.
  const tool = (key: string) => {
    const name = w.name.tool(key);
    return name === key ? key : `${name} (${key})`;
  };
  // An attempt's engine: a tool as above, else by the core's name for it,
  // as SponsorBlock's or Arroxy's own work.
  const engine = (key: string) => (w.name.tool(key) !== key ? tool(key) : w.name.engine(key));
  if (r["_tag"] === "absent")
    return noun === "feedback" || noun === "vote"
      ? noAddress
      : noun === "import"
        ? noQuestion
        : noun === "rollback"
          ? noWayBack
          : absentText(noun, r, n.own.has("list"));
  if (r["_tag"] === "feedback") return feedbackText(r, w);
  if (r["_tag"] === "vote") return voteText(r);
  if (r["_tag"] === "import") return importText(r, w);
  if (r["_tag"] === "rollback") return goBackText(r);
  if (r["_tag"] === "notes") return notesText(r);
  if (r["_tag"] === "passage")
    return [`${named(noun, r["ref"] as Obj)}:`, ...passageLines(r)].join("\n");
  if (r["_tag"] === "lyrics") return lyricsLines(r).join("\n");
  const acts = placesOf(r);
  const lines = [
    r["_tag"] === "telegram_bot" || r["_tag"] === "webhook"
      ? headline(r, w)
      : `${named(noun, r["ref"] as Obj)}: ${recordName(r, w)}`,
  ];
  // A site page: who made it and when, then its first rows, or why the site
  // gave none, and the command that lists the rest.
  if (r["_tag"] === "site_page") {
    const about = pageHeadLines(r).about;
    if (about !== undefined) lines.push(`  ${about}`);
    if (r["viewable"] === false)
      lines.push(`  ${say("words.noPage", { reason: String(r["reason"] ?? "no_page") })}`);
    for (const row of (r["rows"] as ReadonlyArray<Obj> | undefined) ?? [])
      lines.push(`  ${pageRowLine(row)}`);
    if (typeof r["unread"] === "number" && r["unread"] > 0)
      lines.push(`  ${say("words.pagePartly")}`);
    if (r["problem"] !== undefined) lines.push(`  ${pageProblemText(r["problem"] as Obj, w)}`);
    if (typeof r["next"] === "string")
      lines.push(
        `  More: ${commandLine(["arroxy", "site-page-row", "list", "--page", String(r["canonical"] ?? (r["ref"] as Obj)["address"]), "--after", r["next"]])}`,
      );
  }
  // What a search box suggests, the site's words, or why the site gave none.
  if (r["_tag"] === "search_suggestions") {
    const suggestions = (r["suggestions"] as ReadonlyArray<unknown> | undefined) ?? [];
    for (const x of suggestions) lines.push(`  ${String(x)}`);
    if (r["problem"] !== undefined) lines.push(`  ${pageProblemText(r["problem"] as Obj, w)}`);
    else if (suggestions.length === 0) lines.push(`  ${say("tree.noSuggestions")}`);
  }
  // What Settings says under the setting's name.
  const hint = r["_tag"] === "setting" ? w.settingHint(r) : undefined;
  if (hint !== undefined) lines.push(`  ${hint}`);
  const state = stateOf(r);
  // Cookies that may be a visit's alone are called no sign-in: its message says what they are.
  if (r["_tag"] === "gate")
    lines.push(
      ...gateLines(r, w),
      `  ${say("tree.gateHistory", {
        command: commandLine([
          "arroxy",
          "site-answer",
          "list",
          "--site",
          String((r["ref"] as Obj)["site"]),
        ]),
      })}`,
    );
  else if (r["_tag"] === "own_folder") lines.push(...folderLines(r, w));
  else if (r["_tag"] === "text_model") lines.push(...modelLines(r, w));
  else if (r["_tag"] === "ai_service") lines.push(...aiLines(r, w));
  else if (r["_tag"] === "telegram_bot") lines.push(...telegramLines(r));
  else if (r["_tag"] === "webhook") lines.push(...webhookLines(r));
  else if (state.name !== undefined && r["maybeVisit"] !== true)
    lines.push(`  state: ${state.name}`);
  if (r["_tag"] === "signin" && r["source"] === "extension")
    lines.push(
      `  ${say("signin.fromExtension", {
        command: commandLine(["arroxy", "signin", "remove", String((r["ref"] as Obj)["site"])]),
      })}`,
    );
  if (typeof r["want"] === "string") lines.push(`  want: ${r["want"]}`);
  // What it offers isn't known yet, so its actions below may change.
  if (r["pending"] === true)
    lines.push("  still looking for what it offers: the actions below may change");
  // A device whose person asked for a language Arroxy has no words for: the
  // command that asks the maintainers for it, while it hasn't been asked.
  if (r["_tag"] === "device" && typeof r["lacking"] === "string") {
    const language = w.name.language(r["lacking"]);
    const offered = ((r["actions"] ?? []) as ReadonlyArray<Obj>).some(
      (a) => a["code"] === "ask_for_language",
    );
    lines.push(
      `  ${say(offered ? "vote.lacking" : "vote.lackingAsked", { language, command: askCommand(r["lacking"]) })}`,
    );
  }
  // An entry's numbers, fixed when Arroxy first listed it: the site's own
  // one is what `--at` takes.
  const numbers = r["numbers"] as Obj | undefined;
  if (typeof numbers?.["site"] === "string")
    lines.push(`  site's number: ${numbers["site"]} (--at ${shellWord(numbers["site"])})`);
  const date = numbers?.["date"] as Obj | undefined;
  if (date !== undefined)
    lines.push(
      `  date: ${String(date["day"])}${typeof date["count"] === "number" ? `, number ${date["count"]} that day` : ""}`,
    );
  if (typeof numbers?.["place"] === "number")
    lines.push(`  place in the list: ${numbers["place"]}, when Arroxy first listed it`);
  // Who made its item and how long it runs, as its row in the window says.
  const summary = r["summary"] as Obj | undefined;
  if (r["_tag"] === "task" && typeof summary?.["by"] === "string")
    lines.push(`  by: ${summary["by"]}`);
  const length = r["_tag"] === "task" ? rowLength(summary?.["duration"]) : undefined;
  if (length !== undefined) lines.push(`  length: ${length}`);
  // A page's media embedded from another site, which follows the page's site.
  const embedded = summary?.["embeddedFrom"] as Obj | undefined;
  if (typeof embedded?.["host"] === "string" && typeof embedded["page"] === "string")
    lines.push(`  ${say("tree.embeddedFrom", { host: embedded["host"], page: embedded["page"] })}`);
  lines.push(...restartLine(r).map((l) => `  ${l}`));
  if (r["_tag"] === "result") lines.push(...transcriptLines(r, w));
  // Why it ended or isn't moving, which its fixes below act on.
  const failure = state.fields["failure"] as Coded | null | undefined;
  if (failure) {
    lines.push(`  failure: ${w.code("failure", failure)}`);
    const why = w.failureHelp(failure);
    if (why !== undefined) lines.push(`  why: ${why}`);
    lines.push(...triedLines(w.tried(failure)));
  }
  const wait = state.fields["wait"] as TaskWait | null | undefined;
  if (wait) {
    lines.push(
      `  wait: ${w.wait(wait)}${percentOf((wait["hold"] as Obj | undefined)?.["progress"])}`,
    );
    lines.push(...asksLines(r, w).map((l) => `  ${l}`));
    const hold = wait["hold"] as Coded | undefined;
    const refused = hold && refusedText(hold);
    if (refused !== undefined) lines.push(`  why: ${refused}`);
    const help = w.waitHelp(wait);
    if (help !== undefined) lines.push(`  to do: ${help}`);
    if (hold !== undefined) lines.push(...triedLines(w.tried(hold)));
    // A wait Arroxy only guessed at lets Try now pass it, by trying without
    // a sign-in, and one for another account by asking again with this one.
    const heldHold = wait["hold"] as Obj | undefined;
    // A shared key's spent allowance ends at once with a key of the person's
    // own, where the core offers one, which is typed or piped, never written
    // in the command.
    const ownKey = ((heldHold?.["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find(
      (a) => a["code"] === "use_own_key",
    );
    if (ownKey !== undefined)
      lines.push(
        `  ${say("tree.ownKey", {
          command: commandLine([
            "arroxy",
            "setting",
            "set",
            `site_key.${String((ownKey["params"] as Obj)["site"])}`,
            "--stdin",
          ]),
        })}`,
      );
    // What the core names first, unless the line above is its command.
    const first = ownKey
      ? undefined
      : acts.find((p) => p.action["code"] === heldHold?.["firstFix"]);
    if (first !== undefined)
      lines.push(
        `  ${say("tree.firstFix", { fix: actionLine(noun, r["ref"] as Obj, n, w, first, acts) })}`,
      );
    const trying =
      heldHold?.["code"] === "sign_in" &&
      (heldHold["passes"] as Obj | undefined)?.["tryNow"] === true
        ? acts
        : [];
    const tryNow = trying.find((p) => p.action["code"] === "try_now");
    if (tryNow !== undefined)
      lines.push(
        `  or try ${
          triesSameAccount(hold as Coded) ? "again" : "without a sign-in"
        }: ${commandText(noun, r["ref"] as Obj, n, tryNow, acts)}`,
      );
  }
  // What a list left out, and the command that lists it.
  const left = r["_tag"] === "task" ? (r["leftOut"] as LeftOut | undefined) : undefined;
  if (left !== undefined)
    lines.push(
      `  ${w.leftOut(left)}`,
      `  ${say("report.seeThem", { command: list(left.of as Obj) })}`,
    );
  // What a download is to get.
  const toGet = r["_tag"] === "task" ? r["size"] : undefined;
  if (typeof toGet === "number") lines.push(`  size: ${formatBytes("en-US", toGet)}`);
  // An ended task's result, whether its files are still there, and what the
  // download got.
  const result = r["_tag"] === "task" ? (r["result"] as Obj | undefined) : undefined;
  if (result !== undefined) {
    const state = String(result["state"]);
    const words = stateWords(state);
    const images = typeof result["images"] === "number" ? `, ${result["images"]} images` : "";
    // Beside an image count, the images' own bytes, as Downloads says them.
    const bytes = typeof result["imagesSize"] === "number" ? result["imagesSize"] : result["size"];
    const size = typeof bytes === "number" ? `, ${formatBytes("en-US", bytes)}` : "";
    lines.push(
      `  result: ${refText(result["ref"] as Obj)}, ${w.value("RecordedState", state, words)}${images}${size}`,
    );
  }
  // Where the file it made is, which Show in folder names (contract
  // `show_folder`: a client that can't show it names its path), as `result
  // show` says it.
  const shown =
    r["_tag"] === "task"
      ? ((r["actions"] ?? []) as ReadonlyArray<Obj>).find((a) => a["code"] === "show_folder")
      : undefined;
  const at = (shown?.["params"] as Obj | undefined)?.["path"];
  if (typeof at === "string") {
    const output = "media";
    lines.push(`    ${say("follow.output", { output, fallback: output, path: at })}`);
  }
  // A result's files where they are, since its task may be gone, each by
  // its kind as `plan` names it; one not there says why, an offline one
  // naming the drive it waits for.
  if (r["_tag"] === "result")
    for (const f of (r["files"] as ReadonlyArray<Obj> | undefined) ?? []) {
      const output = String(f["output"]);
      const at = String(f["state"]);
      const gone =
        at === "present"
          ? ""
          : at === "offline" && typeof f["drive"] === "string"
            ? ` (${say("tree.fileOnDrive", { drive: f["drive"] })})`
            : ` (${w.value("RecordedState", at, stateWords(at))})`;
      lines.push(
        `  ${say("follow.output", { output, fallback: output.replaceAll("_", " "), path: String(f["path"]) })}${gone}`,
      );
    }
  lines.push(...lyricsState(r, w).map((l) => `  ${l}`));
  // Of one the Library shows, its files, by the command that shows them, or
  // looks for one not found; and what a list has of all its adds kept, and where.
  if (r["_tag"] === "item" && r["library"] !== undefined) {
    for (const g of (r["results"] as ReadonlyArray<Obj> | undefined) ?? []) {
      const state = String(g["state"]);
      if (state === "deleted") continue;
      const kind = w.value("Kind", String(g["kind"]));
      const making = state === "being_made";
      if (making) lines.push(`  ${say("tree.itemMaking", { kind })}`);
      // The state is the first's: another copy's own is in its record.
      for (const [n, x] of (g["results"] as ReadonlyArray<Obj>).entries()) {
        const known = n === 0 && !making;
        const verb = known && state === "not_found" ? "find-it" : "show";
        lines.push(
          `  ${kind}${known ? `: ${w.value("RecordedState", state, stateWords(state))}` : ""}  (arroxy result ${verb} ${refText(x)})`,
        );
      }
    }
    for (const p of (r["parts"] as ReadonlyArray<Obj> | undefined) ?? []) {
      const at = String(p["state"]);
      const verb = at === "not_found" ? "find-it" : "show";
      lines.push(
        `  ${say("tree.itemPart", { kind: w.value("Kind", String(p["kind"])), state: w.value("RecordedState", at, stateWords(at)) })}  (arroxy result ${verb} ${refText(p["result"] as Obj)})`,
      );
    }
    for (const f of (r["found"] as ReadonlyArray<Obj> | undefined) ?? []) {
      const at = f["readable"] === false ? "unreadable" : String(f["state"]);
      lines.push(
        `  ${say("tree.foundFile", { kind: w.value("Kind", String(f["kind"])), path: String(f["path"]), state: at })}${at === "present" ? `  (${commandLine(["arroxy", "library", "open", ...refWords(r["ref"] as Obj)])})` : ""}`,
        ...transcriptLines(f, w).map((l) => `  ${l}`),
        ...(f["transcripts"] === undefined
          ? []
          : [`    ${list({ _tag: "passage", where: { result: [(f["ref"] as Obj)["id"]] } })}`]),
      );
    }
    const beside = r["beside"] as Obj | undefined;
    const documents = (beside?.["files"] as ReadonlyArray<Obj> | undefined) ?? [];
    for (const f of documents) {
      const open = (f["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "open_file");
      const command = open && callCommand(open["call"] as Obj, () => new Set());
      lines.push(
        `  ${say("tree.besideFile", { path: String(f["path"]) })}${command === undefined ? "" : `  (${command})`}`,
      );
    }
    const unnamed = Number(beside?.["count"] ?? 0) - documents.length;
    if (unnamed > 0) lines.push(`  ${say("tree.besideMore", { count: unnamed })}`);
    const notes = r["notes"] as Obj | undefined;
    if (notes !== undefined) {
      lines.push(`  ${say("tree.notesIn", { path: String(notes["path"]) })}`);
      for (const m of notes["all"] as ReadonlyArray<Obj>)
        lines.push(
          `    ${lengthText(Number(m["at"]))}  ${String(m["text"]).replaceAll("\n", "\n      ")}`,
        );
    }
    const holds = r["list"] as Obj | undefined;
    const tallies = ((holds?.["completeness"] as ReadonlyArray<Obj> | undefined) ?? []).map(
      (c) => c["completeness"] as Obj,
    );
    const total = (k: string) =>
      tallies.reduce((n, c) => n + Number((c[k] as Obj | undefined)?.["count"] ?? 0), 0);
    if (total("kept") > 0)
      lines.push(`  ${say("tree.itemHas", { have: total("have"), kept: total("kept") })}`);
    for (const f of (holds?.["folders"] as ReadonlyArray<Obj> | undefined) ?? [])
      lines.push(`  ${say("tree.itemFolder", { folder: String(f["folder"]) })}`);
  }
  // Each field and choice by its flag's name, which sets it, and its value
  // in the words that flag takes.
  // A choice handed to another layer (Make this your default, Update) stays
  // stored in the record's own, but the core says it is that layer's now, as
  // the window shows it; `waits` marks a task still reading its own.
  const handed = (r["handed"] as ReadonlyArray<Obj> | undefined) ?? [];
  const layerWords = (to: unknown) =>
    to === "defaults" ? "your defaults" : `profile ${String(to).replace(/^profile:/, "")}`;
  for (const [k, v] of Object.entries((r["spec"] as Obj | undefined) ?? {}))
    if (k === "choices" && typeof v === "object" && v !== null && !Array.isArray(v)) {
      const of = (c: string) => handed.find((h) => h["choice"] === c);
      const own = Object.entries(v).filter(([c]) => of(c) === undefined);
      if (own.length > 0 || handed.length === 0) lines.push("  choices:");
      // A default the session's profile sets too: its downloads read the
      // profile's value, as the window's defaults say.
      const overridden = (r["overridden"] as ReadonlyArray<Obj> | undefined) ?? [];
      const setBy = (r["setBy"] as ReadonlyArray<Obj> | undefined) ?? [];
      for (const [c, x] of own) {
        const o = overridden.find((y) => y["choice"] === c);
        const sets =
          o === undefined
            ? ""
            : `  ${say("tree.profileSets", { profile: String(o["profile"]), value: w.measures(c, o["value"]) ?? valueText(o["value"]) })}`;
        const others = setBy
          .filter((y) => y["choice"] === c && y["profile"] !== o?.["profile"])
          .map((y) => String(y["profile"]));
        const theirs =
          others.length === 0
            ? ""
            : `  ${say("tree.othersSet", { count: others.length, profiles: [...others.slice(0, 3), ...(others.length > 3 ? ["…"] : [])].join(", ") })}`;
        lines.push(`    ${flagName(c)}: ${w.measures(c, x) ?? valueText(x)}${sets}${theirs}`);
      }
      for (const to of new Set(handed.map((h) => h["to"]))) {
        lines.push(`  from ${layerWords(to)}:`);
        for (const [c, x] of Object.entries(v)) {
          const h = of(c);
          if (h === undefined || h["to"] !== to) continue;
          const waits =
            h["waits"] === true ? "  (this download reads its own until Use current versions)" : "";
          lines.push(`    ${flagName(c)}: ${w.measures(c, x) ?? valueText(x)}${waits}`);
        }
      }
    } else if (r["_tag"] === "setting" && k === "value") {
      if (valueLines === undefined)
        lines.push(`  ${say("tree.settingValue", { value: settingValueOf(r, w) })}`);
    } else if (k === "inputs" && r["_tag"] === "add" && Array.isArray(v))
      lines.push("  inputs:", ...(v as ReadonlyArray<Obj>).map((x) => `    ${inputText(x, w)}`));
    else if (k === "speedLimit" && typeof v === "number")
      lines.push(`  ${flagName(k)}: ${measureText("rate", v)}`);
    // Once at a time: by the flag that sets it, on the person's own clock.
    else if (k === "schedule" && typeof (v as Obj | null)?.["at"] === "string")
      lines.push(
        `  ${flagName("startAt")}: ${formatDateTime(language(), (v as Obj)["at"] as string)}`,
      );
    // A task's profile has its line below, with why it has that one.
    else if (k !== "profile" || typeof r["readsProfile"] !== "string")
      lines.push(`  ${flagName(k)}: ${valueText(v)}`);
  lines.push(...followedLimit(r).map((l) => `  ${l}`));
  if (typeof r["speedLimitLater"] === "string") lines.push(`  ${say("tree.speedLimitLater")}`);
  // A setting with no value in its spec, and each preference a device's
  // leaves unset, by what `unsetValue` says of it.
  if (
    r["_tag"] === "setting" &&
    valueLines === undefined &&
    (r["spec"] as Obj | undefined)?.["value"] === undefined
  )
    lines.push(`  ${say("tree.settingValue", { value: settingValueOf(r, w) })}`);
  if (r["_tag"] === "device")
    for (const [k, v] of Object.entries((r["shipped"] as Obj | undefined) ?? {}))
      if ((r["spec"] as Obj | undefined)?.[k] === undefined)
        lines.push(`  ${flagName(k)}: ${unsetValue({ shipped: v }, w)}`);
  if (valueLines !== undefined) lines.push(...valueLines.map((l) => `  ${l}`));
  // The profile a task reads (always one), and the rows it gives it that
  // nothing of the task's own or handed to another layer replaces.
  const reads = typeof r["readsProfile"] === "string" ? r["readsProfile"] : undefined;
  if (reads !== undefined) {
    const named =
      profileName === undefined || profileName === reads ? reads : `${profileName} (${reads})`;
    // From a core older than the lines, its name alone.
    const from = r["profileFrom"];
    const site = String((r["line"] as Obj | undefined)?.["site"] ?? r["site"] ?? "");
    lines.push(
      typeof from === "string"
        ? `  ${say("follow.profile", { why: profileFromText(wordsFor(), from, { profile: named, site: w.name.site(site) }) })}`
        : `  profile: ${named}`,
    );
    const resolved = (r["resolved"] as Obj | undefined) ?? {};
    const fromIt = Object.entries(resolved).filter(
      ([c, x]) =>
        (x as Obj | undefined)?.["layer"] === "profile" && handed.every((h) => h["choice"] !== c),
    );
    if (fromIt.length > 0) {
      lines.push(`  ${profileName ?? `its profile ${reads}`} sets:`);
      // A value the download doesn't use, as a height under audio only,
      // says why, so it never reads as one in force.
      for (const [c, x] of fromIt) {
        const off = (x as Obj)["inactive"] as Coded | undefined;
        lines.push(
          `    ${flagName(c)}: ${w.measures(c, (x as Obj)["value"]) ?? valueText((x as Obj)["value"])}${off === undefined ? "" : `  (${w.code("inactive", off)})`}`,
        );
      }
    }
  }
  // The notices that say an update is out, or that it didn't download: each names its version.
  const updateNotices: ReadonlySet<string> = new Set(["update_available", "update_not_downloaded"]);
  // The queue's Needs you, every client's one figure: its tasks that
  // need a person and its own notices below that do; then its tasks by
  // section of Downloads, in its order, each counted with the command
  // that lists it, and under each, its held and failed tasks by trouble,
  // counted the same way.
  if (r["_tag"] === "queue") {
    const troubles = (r["troubles"] as ReadonlyArray<Obj> | undefined) ?? [];
    const troublesIn = (section: string, indent: string) =>
      troubles.flatMap((g, i) => {
        const key = (g["key"] as Obj | undefined) ?? {};
        const text = troubleLines?.[i];
        if (key["section"] !== section || text === undefined) return [];
        const fix = text.fixes[0];
        return [
          `${indent}${text.words}: ${String(g["count"])}  ${list(g["of"] as Obj)}`,
          ...(text.help === undefined ? [] : [`${indent}  ${text.help}`]),
          ...(fix === undefined ? [] : [`${indent}  ${fix}`]),
        ];
      });
    const figure = r["progress"] as Obj | undefined;
    if (figure !== undefined)
      lines.push(`  progress: ${w.figure(figure, r["unsized"] as number | undefined)}`);
    if (r["doneForNow"] === true) lines.push(`  ${say("tree.doneForNow")}`);
    // The transcripts being got, which are no downloads, and what they wait for.
    const text = r["gettingText"] as Obj | undefined;
    if (text !== undefined) {
      const together = text["together"] as Obj | undefined;
      lines.push(
        `  getting subtitles or transcripts: ${String(text["count"])}${
          together === undefined
            ? ""
            : `, ${String(together["done"])} of ${String(together["asked"])} asked for together done`
        }  ${list(text["of"] as Obj)}`,
      );
      if (text["paused"] === true) lines.push("    paused with the downloads");
      const wait = text["wait"] as Obj | undefined;
      const hold = wait?.["hold"] as Coded | undefined;
      if (wait !== undefined)
        lines.push(`    ${hold === undefined ? "waiting their turn" : w.code("hold", hold)}`);
    }
    // The texts Arroxy makes itself, in their own line, and those that need a person.
    lines.push(...makingLines(r["makingText"] as Obj | undefined, list).map((l) => `  ${l}`));
    // Sleep when done: its countdown, what it waits for, or why it isn't offered.
    const sleeps =
      typeof r["sleepAt"] === "string"
        ? say("tree.sleepsAt", { at: formatTime(language(), r["sleepAt"], Date.now()) })
        : (w.sleepWaits(r) ?? noSleepText(r, w));
    if (sleeps !== undefined) lines.push(`  ${sleeps}`);
    const tally = r["needsPerson"] as Obj | undefined;
    const tasks = Number(tally?.["count"] ?? 0);
    const all = Number(r["needsYou"] ?? 0);
    const notices = all - tasks;
    const split = notices > 0 ? say("tree.needsSplit", { tasks, notices }) : "";
    if (tally !== undefined) {
      lines.push(`  needs you: ${all}${split}  ${list(tally["of"] as Obj)}`);
      lines.push(...troublesIn("needsYou", "    "));
    }
    const groups = r["sections"] as ReadonlyArray<Obj> | undefined;
    if (groups !== undefined && groups.length > 0) {
      lines.push("  tasks:");
      for (const g of groups) {
        const key = String(((g["key"] as Obj | undefined) ?? {})["section"]);
        if (key === "needsYou") continue;
        const words = key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
        lines.push(`    ${words}: ${String(g["count"])}  ${list(g["of"] as Obj)}`);
        lines.push(...troublesIn(key, "      "));
      }
    }
  }
  // The queue's updates.  The notice of an offered one, where it still
  // stands, says it is out, and the way to take it goes under that notice, so
  // the update is never said twice.
  const update = r["update"] as Obj | undefined;
  const portable = r["portable"] === true;
  const noticed = ((r["notices"] as ReadonlyArray<Obj> | undefined) ?? []).some((notice) =>
    updateNotices.has(String(notice["code"])),
  );
  if (update === undefined || !noticed) lines.push(...updateStands(r, w).map((l) => `  ${l}`));
  // A setting the app can't apply on this computer, and why.
  if (typeof r["unsupported"] === "string")
    lines.push(`  can't apply here: ${w.value("SettingUnsupported", r["unsupported"])}`);
  // How this computer goes out now, which the route's `system` value follows.
  const computer = r["computer"] as Obj | undefined;
  if (computer !== undefined) lines.push(`  this computer: ${computerWords(computer)}`);
  // Where Arroxy's extension can be added, once a browser can reach this Arroxy.
  const extension = r["extension"] as Obj | undefined;
  if (extension !== undefined && typeof r["unsupported"] !== "string")
    lines.push(...extensionLines(extension, r, w).map((l) => `  ${l}`));
  // Whom `set` reaches on a task's own choices.
  const reach = r["choicesReach"];
  if (typeof reach === "string") lines.push(`  set reaches: ${w.value("ChoicesReach", reach)}`);
  // Notices about a tool go under it.
  const notices = (r["notices"] as ReadonlyArray<Obj> | undefined) ?? [];
  const toolOf = (notice: Obj) => (typeof notice["tool"] === "string" ? notice["tool"] : undefined);
  for (const notice of notices)
    if (toolOf(notice) === undefined) {
      lines.push(...noticeLines(w, notice).map((l) => `  ${l}`));
      if (notice["code"] === "subtitles_incomplete")
        lines.push("    which, by result: arroxy result list --text-missing true");
      if (updateNotices.has(String(notice["code"])) && update !== undefined)
        lines.push(...updateLines(update, "update_how", w, false, portable).map((l) => `    ${l}`));
      // What the upgrade from old Arroxy brought over, under its notice.
      const imported = (notice["params"] as Obj | undefined)?.["imported"];
      if (typeof imported === "object" && imported !== null) {
        const report = imported as Parameters<Wording["imported"]>[0];
        // The second question brought no settings, so only its two groups tell.
        const said = notice["code"] === "old_data_came" ? [] : w.imported(report);
        lines.push(...[...said, ...importedParts(report, w)].map((l) => `    ${l}`));
      }
    }
  // The queue's: each tool Arroxy runs, with the version that runs, its
  // state and the newest listed when that isn't it, or the user's own
  // file, with the version it says it is; then any other a
  // notice is about, such as one with no build for this computer.
  const rows = (r["tools"] as ReadonlyArray<Obj> | undefined) ?? [];
  const toolNames = [
    ...new Set([
      ...rows.map((t) => String(t["tool"])),
      ...notices.flatMap((notice) => toolOf(notice) ?? []),
    ]),
  ];
  for (const name of toolNames) {
    const t = rows.find((row) => row["tool"] === name);
    if (t === undefined) lines.push(`  tool ${tool(name)}`);
    else {
      const state = String(t["state"]);
      const own = typeof t["path"] === "string" ? t["path"] : undefined;
      const stateText =
        own !== undefined
          ? state === "ready"
            ? `your own, ${own}`
            : `your own file isn't at ${own}`
          : w.value("ToolState", state, (toolStates as { readonly [k: string]: string })[state]);
      const version = typeof t["version"] === "string" ? ` ${t["version"]}` : "";
      // A newer build of the same release reads as the one that runs.
      const newest =
        typeof t["newest"] === "string" && t["newest"] !== t["version"]
          ? ` (newest ${t["newest"]})`
          : "";
      lines.push(
        `  tool ${tool(name)}${version}: ${stateText}${newest}${percentOf(t["progress"])}`,
      );
    }
    for (const notice of notices.filter((x) => toolOf(x) === name)) {
      lines.push(...noticeLines(w, notice).map((l) => `    ${l}`));
      // Why no command installs the user's own while Arroxy's can't run.
      const why = notice["noInstall"];
      if (typeof why === "string")
        lines.push(
          `    ${w.value("NoInstall", why, (noInstallReasons as { readonly [k: string]: string })[why])}`,
        );
    }
  }
  // The diagnostics record's: this machine, the core's notices in words,
  // Host's recent tool setups, each with the error its downloads last met,
  // clients' recent crashes and the log's newest lines.
  const platform = r["platform"] as Obj | undefined;
  if (platform !== undefined)
    lines.push(
      `  contract: ${String(r["contract"])}`,
      `  platform: ${String(platform["os"])} ${String(platform["release"])} ${String(platform["arch"])}, ${String(platform["runtime"])}`,
    );
  for (const t of (r["told"] as ReadonlyArray<Obj> | undefined) ?? [])
    lines.push(`  notice: ${plainWording.code("notice", t as Coded)} (since ${String(t["at"])})`);
  // The upgrade from old Arroxy's report, as codes and counts.
  const imported = r["imported"] as Obj | undefined;
  if (imported !== undefined)
    lines.push(
      `  import: ${String(imported["settings"])} settings, ${String(imported["profiles"])} profiles, sign-in source ${imported["signInSource"] === true ? "yes" : "no"}, folder ${imported["folder"] === true ? "yes" : "no"}${typeof imported["failed"] === "string" ? `; failed: ${imported["failed"]}` : ""}`,
      `  import left: ${((imported["left"] as ReadonlyArray<string> | undefined) ?? []).join(", ") || "nothing"}`,
    );
  for (const l of (r["setups"] as ReadonlyArray<Obj> | undefined) ?? [])
    lines.push(
      `  ${say("tree.setupLine", {
        at: String(l["at"]),
        tool: tool(String(l["tool"])),
        version: String(l["version"]),
        kind: String(l["kind"]),
        outcome: String(l["outcome"]),
        tries: Number(l["tries"]),
        seconds: String(l["seconds"]),
        error: typeof l["error"] === "string" ? l["error"] : "none",
      })}`,
    );
  // How the last downloads went, each with its choices and who set them.
  for (const d of (r["recent"] as ReadonlyArray<Obj> | undefined) ?? [])
    lines.push(...recentLines(d));
  // Clients' recent crashes, each with its stacks as they were kept.
  for (const c of (r["crashes"] as ReadonlyArray<Obj> | undefined) ?? []) {
    const part = typeof c["part"] === "string" ? ` ${c["part"]}` : "";
    lines.push(
      `  crash: ${String(c["client"])}${part}, times ${String(c["times"])}, last ${String(c["at"])}: ${String(c["message"])}`,
    );
    for (const stack of [c["stack"], c["componentStack"]])
      if (typeof stack === "string")
        lines.push(
          ...stack
            .split("\n")
            .filter((l) => l.trim() !== "")
            .map((l) => `    ${l.trim()}`),
        );
  }
  // The newest lines of what Arroxy did and what went wrong, in the log's own English.
  const log = (r["log"] as ReadonlyArray<Obj> | undefined) ?? [];
  for (const l of log.slice(0, LOG_SHOWN))
    lines.push(
      `  log: ${String(l["at"])} ${l["problem"] === true ? "problem: " : ""}${String(l["message"])}`,
    );
  if (log.length > LOG_SHOWN)
    lines.push(`  log: ${log.length - LOG_SHOWN} older lines: arroxy diagnostics show --json`);
  for (const step of (r["steps"] as ReadonlyArray<Obj> | undefined) ?? []) {
    const a = step["attempt"] as Obj | undefined;
    if (step["kind"] === "pass") lines.push(`  ${passText(step, w)}`);
    else if (a !== undefined) lines.push(`  ${String(step["kind"])}: ${attemptText(a, engine)}`);
  }
  // A task's picks and why, on `show` only.
  const picks = r["picks"] as ReadonlyArray<Obj> | undefined;
  lines.push(...picksText(picks, w), ...decidedLegend(picks));
  // What the queue's Paused section holds, for what its Resume downloads leaves there.
  const paused = (
    (r["_tag"] === "queue" ? r["sections"] : undefined) as ReadonlyArray<Obj> | undefined
  )?.find((g) => (g["key"] as Obj | undefined)?.["section"] === "paused")?.["count"];
  if (acts.length > 0)
    lines.push(
      offeredText(
        noun,
        r["ref"] as Obj,
        acts,
        n,
        w,
        acts,
        typeof paused === "number" ? paused : undefined,
        (code) => (code === "start_over" ? startOverTells(r) : undefined),
      ),
    );
  return lines.join("\n");
};

// ", 40%" for progress with a known total, else nothing.
const percentOf = (p: unknown) => {
  const { done, total } = (p ?? {}) as Obj;
  return typeof done === "number" && typeof total === "number" && total > 0
    ? `, ${Math.floor((done * 100) / total)}%`
    : "";
};
// Each scale's words, in the order Settings shows them.
const scaleWords = {
  quality: ["higher", "auto", "smaller"],
  speed: ["faster", "auto", "slower"],
} as const;
// The settings of converting video, from the rows of this computer's
// encoders the queue's record lists (undefined from a core that lists
// none): under `encoder`, its value and each graphics card's test; under
// `encoders`, in place of its value, each encoder by its name for people,
// with its card's test, which way its quality scale runs, Arroxy's number
// or preset for each word and the user's over it, its row's Test again and
// Restore as the queue offers them, then the command that writes the table.
const encoderLines = (
  key: string,
  setting: Obj,
  queue: Obj,
  view: SchemaView,
  w: Wording,
): ReadonlyArray<string> | undefined => {
  const rows = queue["encoders"] as ReadonlyArray<Obj> | undefined;
  if (rows === undefined) return undefined;
  const value = (setting["spec"] as Obj | undefined)?.["value"];
  const name = (row: Obj) => w.value("EncoderId", String(row["encoder"]));
  const tested = (row: Obj) =>
    row["on"] === "gpu"
      ? `${name(row)}: ${w.value("EncoderTest", String(row["test"]))}`
      : name(row);
  if (key === "encoder") {
    const cards = rows.filter((row) => row["on"] === "gpu");
    return [
      say("tree.settingValue", { value: settingValueOf(setting, w) }),
      ...(cards.length === 0
        ? ["graphics cards: none Arroxy can convert on was found, so the processor converts"]
        : ["graphics cards:", ...cards.map((row) => `  ${tested(row)}`)]),
      `each encoder's numbers: ${commandLine(["arroxy", "setting", "show", "encoders"])}`,
    ];
  }
  const own = Array.isArray(value) ? (value as ReadonlyArray<Obj>) : [];
  const queueType = view.types.find((t) => t.type === "queue");
  const acts = placesOf(queue);
  const command = (p: Placed) =>
    queueType === undefined
      ? callCommand(p.action["call"] as Obj, setTakesOf(view.types))
      : commandText("queue", queue["ref"] as Obj, nounCommands(queueType), p, acts);
  const lines: Array<string> = [];
  for (const row of rows) {
    const mine = own.find((o) => o["encoder"] === row["encoder"]);
    const scale = (s: keyof typeof scaleWords, label: string) => {
      const arroxy = row[s] as Obj | undefined;
      if (arroxy === undefined) return [];
      const yours = mine?.[s] as Obj | undefined;
      const words = scaleWords[s].map((word) =>
        yours?.[word] === undefined
          ? `${word} ${String(arroxy[word])}`
          : `${word} ${String(yours[word])} (yours; Arroxy's ${String(arroxy[word])})`,
      );
      return [`  ${label}: ${words.join(", ")}`];
    };
    lines.push(
      tested(row),
      `  a ${row["higherIsBetter"] === true ? "higher" : "lower"} number is a better picture and a larger file`,
      ...scale("quality", "conversion quality"),
      ...scale("speed", "conversion speed"),
      ...acts
        .filter((p) => paramsOf(p.action)["encoder"] === row["encoder"])
        .map((p) => `  ${w.code("action", p.action as Coded)}: ${command(p)}`),
    );
  }
  const first = rows[0];
  const example =
    first === undefined
      ? []
      : [{ encoder: first["encoder"], quality: { auto: (first["quality"] as Obj)["auto"] } }];
  lines.push(
    say("tree.changeNumber", {
      command: commandLine([
        "arroxy",
        "setting",
        "set",
        "encoders",
        "--set",
        `value=${jsonWord(own.length > 0 ? own : example)}`,
      ]),
    }),
    `  ${say(own.length > 0 ? "tree.encodersOwn" : "tree.encodersExample")}`,
    `  ${say("tree.encodersOrder", { encoders: rows.map((row) => String(row["encoder"])).join(", ") })}`,
  );
  return lines;
};
// A length of time to go, rounded as a person reads it: 31 s, 4 min, 1 h 5 min.
const timeLeft = (seconds: number) => {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 === 0 ? "" : ` ${m % 60} min`}`;
};
// Media's files of their own, each the output of a pass of its own.
const ownOutputs = [
  "subtitles",
  "thumbnail",
  "transcript",
  "description",
  "metadata",
  "lyrics",
  "list_files",
];
// The key of the words for a pass that makes one file of its own: a list's
// two files read apart by their part, and a subtitles-only task's tracks,
// whose output is its media, by theirs.
const ownOutputOf = (step: Obj) => {
  const outputs = step["outputs"] as ReadonlyArray<string> | undefined;
  const part = typeof step["part"] === "string" ? step["part"] : undefined;
  const output = outputs?.length === 1 ? outputs[0] : undefined;
  if (output === "media") return part?.startsWith("subtitle:") ? "subtitles" : undefined;
  if (output === "list_files")
    return part === "nfo" ? "list_nfo" : part === "image" ? "list_image" : "list_files";
  return output !== undefined && ownOutputs.includes(output) ? output : undefined;
};
// A pass, as the window's details list it: what it does, its state, where
// a conversion runs and with which encoder, and while it runs how far it
// is and, at a known rate, the time left.  A pass Media hasn't read yet,
// or an op this CLI doesn't know, works on the files.
const passText = (step: Obj, w: Wording) => {
  const op = typeof step["op"] === "string" ? step["op"] : undefined;
  const own = op === undefined ? ownOutputOf(step) : undefined;
  const what =
    own !== undefined
      ? say(`tree.passOutput.${own}`)
      : op === undefined
        ? "Work on the files"
        : w.value("PassOp", op, "Work on the files");
  const encoder = step["encoder"] as Obj | undefined;
  const p = (step["progress"] ?? {}) as Obj;
  const { done, total, rate } = p;
  const left =
    step["state"] === "running" &&
    typeof done === "number" &&
    typeof total === "number" &&
    typeof rate === "number" &&
    rate > 0 &&
    total > done
      ? `, about ${timeLeft((total - done) / rate)} left`
      : "";
  return [
    `${what}: ${w.value("StepState", String(step["state"]))}`,
    ...(step["secondRun"] === true
      ? [`, ${wordsFor()(codeKey("status", "secondRun"), { defaultValue: "" })}`]
      : []),
    ...(encoder === undefined
      ? []
      : [`, on ${w.value("EncoderPlace", String(encoder["on"]))} (${String(encoder["name"])})`]),
    step["state"] === "running" ? percentOf(p) : "",
    left,
  ].join("");
};
// How the route record's `computer` says this computer goes out.
const computerWords = (c: Obj) =>
  c["_tag"] === "proxy"
    ? say("tree.computerProxy", { address: String(c["url"]) })
    : c["_tag"] === "script"
      ? say("tree.computerScript", { command: "arroxy setting set route --value-url <address>" })
      : say("tree.computerDirect");
// The feature a vote names to have the extension in a browser it hasn't come to.
const browserWishes: { readonly [browser: string]: string } = {
  edge: "extensionInEdge",
  opera: "extensionInOpera",
};
// What the `browser_extension` record's `extension` says: each browser here,
// with the page to open in it or why there is none, under what comes first.
const extensionLines = (e: Obj, r: Obj, w: Wording) => {
  const browsers = e["browsers"] as ReadonlyArray<Obj>;
  const limit = e["limit"];
  const on = ((r["spec"] as Obj | undefined)?.["value"] ?? r["shipped"]) !== false;
  return [
    ...(on
      ? []
      : [say("tree.extensionOff", { command: "arroxy setting set browser_extension true" })]),
    ...(browsers.length === 0 ? [say("tree.extensionNoBrowser")] : []),
    ...(typeof limit === "string" ? [w.value("ExtensionLimit", limit)] : []),
    ...browsers.map((b) => {
      const name = w.value("ExtensionBrowser", String(b["browser"]));
      const sandbox = b["sandbox"];
      const browser =
        typeof sandbox === "string" ? `${name} (${w.value("BrowserSandbox", sandbox)})` : name;
      const page = b["page"];
      const reach = String(b["reach"]);
      const share = b["share"] as Obj | undefined;
      const wish = browserWishes[String(b["browser"])];
      const otherStore =
        b["otherStore"] === true ? [`  ${say("tree.extensionOtherStore", { browser: name })}`] : [];
      if (share !== undefined)
        return [
          say(typeof page === "string" ? "tree.extensionShare" : "tree.extensionNoPage", {
            browser,
            files: (share["files"] as ReadonlyArray<string>).join(", "),
            command: String(share["command"]),
            page,
          }),
          ...otherStore,
        ].join("\n  ");
      return [
        typeof page === "string"
          ? say(b["unsure"] === true ? "tree.extensionUnsure" : "tree.extensionAdd", {
              browser,
              page,
            })
          : `${browser}: ${reach === "sandboxed" || reach === "coming" ? w.value("BrowserReach", reach) : say("tree.extensionNoPage")}`,
        ...(typeof page === "string" && reach === "asks"
          ? [`  ${w.value("BrowserReach", reach)}`]
          : []),
        ...otherStore,
        ...(typeof page === "string" || reach === "sandboxed" || wish === undefined
          ? []
          : [`  ${say("tree.extensionVote", { command: `arroxy vote feature ${wish}` })}`]),
      ].join("\n  ");
    }),
  ];
};
// What Arroxy tried, a line for each turn, the first labelled.
const triedLines = (turns: ReadonlyArray<string>) =>
  turns.map((t, i) => (i === 0 ? `  tried: ${t}` : `         ${t}`));
// A step's attempt, running or last ended: who it went out as, where, and
// whether it carried its site's proof.
const attemptText = (a: Obj, engine: (key: string) => string) =>
  [
    `attempt ${String(a["n"])} with ${engine(String(a["engine"]))}`,
    a["identity"] === "signed_in" ? "signed in" : "not signed in",
    a["route"] === "proxy" ? "through a proxy" : "direct",
    ...(typeof a["strategy"] === "string" ? [a["strategy"]] : []),
    ...(a["siteProof"] === "sent" ? ["site proof sent"] : []),
    ...(a["siteProof"] === "none" ? ["no site proof"] : []),
  ].join(", ");

// One line per change while following; what has no line of its own, such
// as the end of the first batch, prints nothing.
const eventText = (noun: string, e: Obj, w: Wording) => {
  if (e["_tag"] === "record") {
    const r = e["record"] as Obj;
    const name = stateOf(r).name;
    const state = name === undefined ? "" : ` [${name}]`;
    return `${named(noun, r["ref"] as Obj)}${state}: ${recordName(r, w)}`;
  }
  if (e["_tag"] === "left") return `${named(noun, e["ref"] as Obj)}: gone`;
  if (e["_tag"] === "reset") return "(starting over)";
  return "";
};

// How a page's records read where their type or the list asked for has its
// own way: `of`, each record's line; `none`, what an empty page says;
// `several`, the list spans several results' paragraphs, so each result
// heads its own; `hits`, the command that lists every moment a search
// found in a result, by its id.
interface PageLines {
  readonly of?: (r: Obj) => string;
  readonly none?: ReadonlyArray<string>;
  readonly several?: boolean;
  readonly hits?: (result: unknown, transcript: unknown) => string;
}

// How the making of texts goes, as the queue says it or as a page of what
// lists hold does of that alone, and those that need a person; none for none.
const makingLines = (making: Obj | undefined, list: (of: Obj) => string): ReadonlyArray<string> => {
  if (making === undefined) return [];
  const now = making["now"] as Obj | undefined;
  const done = (now?.["work"] as Obj | undefined)?.["done"];
  const tallied = (key: string, words: string) => {
    const t = making[key] as Obj | undefined;
    return t === undefined ? [] : [`  ${words}: ${String(t["count"])}  ${list(t["of"] as Obj)}`];
  };
  return [
    say("tree.makingTexts", making["together"] as { asked: number; done: number }),
    ...(now === undefined
      ? []
      : [
          `  ${say("tree.makingTextNow", {
            title: String(now["title"] ?? ""),
            share: typeof done === "number" ? formatPercent(language(), done) : "none",
          })}`,
        ]),
    ...tallied("paused", say("tree.textsPaused")),
    ...tallied("languageNeeded", say("tree.textsNeedLanguage")),
    ...tallied("unwritten", say("tree.textsUnwritten")),
  ];
};

// A page's records as the core sent them, whatever their type, and the
// token of the next page; or its counts, each by its values with their
// flags' names and the command that lists what it counts.
// `groupNames`: the name each profile group shows, by its key, which a
// profile's line gives after its own.
const pageText = (
  noun: string,
  json: Obj,
  next: string | undefined,
  list: (of: Obj) => string,
  w: Wording,
  groupNames?: ReadonlyMap<string, string>,
  // Counts by trouble: each group's trouble in words and its fixes, in their order.
  troubles?: ReadonlyArray<TroubleText | undefined>,
  lines?: PageLines,
) => {
  if (json["_tag"] === "groups") {
    const groups = json["groups"] as ReadonlyArray<Obj>;
    if (groups.length === 0) return `No ${wordsOf(noun)} matches`;
    return groups
      .flatMap((g, i) => {
        if (!shownTrouble(g, troubles?.[i])) return [];
        const key = Object.entries(g["key"] as Obj)
          .map(([k, v]) =>
            k === "trouble" ? troubles![i]!.words : `${flagName(k)} ${valueText(v)}`,
          )
          .join(", ");
        return [
          `${key}: ${String(g["count"])}  (${list(g["of"] as Obj)})`,
          ...[troubles?.[i]?.help ?? [], troubles?.[i]?.fixes ?? []].flat().map((f) => `  ${f}`),
        ];
      })
      .join("\n");
  }
  const records = (json["records"] as ReadonlyArray<Obj> | undefined) ?? [];
  const line = (r: Obj) => {
    const read = siteRecordLine(r);
    if (read !== undefined) return read;
    const group =
      typeof r["group"] === "string" ? (groupNames?.get(r["group"]) ?? r["group"]) : undefined;
    const text = lines?.of?.(r) ?? headline(r, w);
    const row = `${refText(r["ref"] as Obj)}  ${text}${group === undefined ? "" : `  (in ${group})`}`;
    // A setting's row, with what Settings says under its name; a finished
    // task's, with the notice the window's row says.
    const told =
      r["_tag"] === "task" && r["state"] !== undefined && r["notices"] !== undefined
        ? rowNoticeOf(r as unknown as Task)
        : undefined;
    const hint =
      r["_tag"] === "setting" ? w.settingHint(r) : told && w.code("notice", told as Coded);
    const answer = r["_tag"] === "task" ? answerLine(r) : undefined;
    return [
      row,
      ...(hint === undefined ? [] : [`  ${hint}`]),
      ...(answer === undefined ? [] : [`  ${answer}`]),
      ...(lines?.hits === undefined
        ? []
        : // A thing's files each say where they do.
          [r, ...((r["said"] as ReadonlyArray<Obj> | undefined) ?? [])].flatMap((x) =>
            hitLines({ ...x, ref: x["ref"] ?? x["result"] ?? x["found"] }, lines.hits!),
          )),
    ].join("\n");
  };
  const out =
    noun === "passage"
      ? [...passagePageLines(records, lines?.several === true, refText)]
      : records.map(line);
  // A site read that gave none, or held its next page, says why, never that none matches.
  const problem = json["problem"] as Obj | undefined;
  if (problem !== undefined) out.push(pageProblemText(problem, w));
  else if (records.length === 0) out.push(...(lines?.none ?? [`No ${wordsOf(noun)} matches`]));
  out.push(...makingLines(json["makingText"] as Obj | undefined, list));
  if (next !== undefined) out.push(`More: --after ${next}`);
  return out.join("\n");
};

/**
 * The fields a write changed, each as `show` prints it: a choice by its
 * flag's name and value, or as not set once unset; any other field of the
 * record type's spec likewise, an unset one as `unsetValue` says it.  A
 * setting's change is its headline's already, and a field outside the
 * spec, such as a task's want, is what its headline says.
 */
export const changedLines = (
  view: SchemaView,
  r: Obj,
  changed: ReadonlyArray<ReadonlyArray<string | number>>,
  w: Wording,
): ReadonlyArray<string> => {
  if (r["_tag"] === "setting") return [];
  if (r["_tag"] === "gate") return gateLimits(r).slice(1);
  const spec = (r["spec"] as Obj | undefined) ?? {};
  const fields = new Map(
    view.types
      .filter((t) => t.type === r["_tag"])
      .flatMap((t) => t.variants.flatMap((v) => v.spec.map((f) => [f.key, f] as const))),
  );
  return changed.flatMap((p) => {
    const [field, choice] = p;
    if (p.length === 2 && field === "choices" && typeof choice === "string") {
      const x = (spec["choices"] as Obj | undefined)?.[choice];
      return [
        `${flagName(choice)}: ${x === undefined ? say("follow.notSet") : (w.measures(choice, x) ?? valueText(x))}`,
      ];
    }
    if (p.length !== 1 || typeof field !== "string" || !fields.has(field)) return [];
    const x = spec[field];
    const shipped = (r["shipped"] as Obj | undefined)?.[field];
    const bytes = fields.get(field)!.bytes;
    return [
      `${flagName(field)}: ${x === undefined ? unsetValue({ shipped }, w) : bytes !== undefined && typeof x === "number" ? measureText(bytes, x) : valueText(x)}`,
    ];
  });
};

/** A record in one line: its name, and a setting's value beside it, so one list shows what is set. */
export const headline = (r: Obj, w: Wording) =>
  r["_tag"] === "gate"
    ? gateLimits(r)[0]!
    : r["_tag"] === "ai_service"
      ? `${recordName(r, w)}: ${aiState(r, w)}`
      : r["_tag"] === "telegram_bot"
        ? `${recordName(r, w)}: ${telegramState(r)}`
        : r["_tag"] === "webhook"
          ? `${recordName(r, w)}: ${webhookState(r)}`
          : `${recordName(r, w)}${r["_tag"] === "setting" ? `: ${settingValueOf(r, w)}` : ""}`;

// One command per record type the core serves.
export const fromSchema = (view: SchemaView): ReadonlyArray<Built> =>
  view.types.flatMap((t) => [
    // The Library, where the core serves it, comes before what it is made of.
    ...(t.type === "item" && t.actions.some((a) => a.code === "take_out")
      ? [commandsFor(view, t, library)]
      : []),
    // What an AI answered is `arroxy ask`'s to say.
    ...(t.type === "ai_chat" || t.type === "ai_answer"
      ? []
      : [t.type === "reset_arroxy" ? resetCommand : commandsFor(view, t)]),
  ]);

// The file of a thing's record that a write names where it is about the thing: its video, where it
// has one beside a sound copy.
const fileOfThing = (record: Obj) => {
  const list = (key: string) => (record[key] as ReadonlyArray<Obj> | undefined) ?? [];
  const files = [
    ...list("results").flatMap((g) =>
      (g["results"] as ReadonlyArray<Obj>).map((ref) => ({ ...g, ref })),
    ),
    ...list("found").map((f) => ({ ...f, ref: f["ref"] as Obj })),
  ] as ReadonlyArray<Obj & { readonly ref: Obj }>;
  const here = files.filter((f) => f["state"] === "present");
  const video = here.find((f) => f["kind"] === "video");
  return (video ?? here[0] ?? files[0])?.ref;
};
/** Whether one of them is a video, wherever it is now: a note then keeps its picture if it can. */
const hasVideo = (record: Obj) =>
  (["results", "found"] as const).some((key) =>
    ((record[key] as ReadonlyArray<Obj> | undefined) ?? []).some((f) => f["kind"] === "video"),
  );

// The Library: each thing the person has files of, once, a playlist with
// what it holds as one (ARCHITECTURE.md, Library, "The Library shows each
// thing it has files of once").
const library: Shelf = {
  noun: "library",
  help: "What you have: each video, song or document once, and each playlist or album with what it holds. `library remove` moves files to the trash and asks first; `library take-out` hides a thing and keeps its files",
  verbs: {
    take_out: "take-out",
    put_back: "put-back",
    get_missing: "get-missing",
    make_course: "make-course",
    not_a_course: "not-a-course",
    move_to_trash: "remove",
  },
  // A file opened by itself doesn't show in the Library, so whoever asks for one means it.
  // What to go on with is a part of a list, and has an order of its own.
  // A search looks inside lists too, where a lesson or a song lies.
  where: ({ opened, found, goOn, text }) =>
    opened !== undefined || found !== undefined || goOn !== undefined
      ? {}
      : { shown: text === undefined ? ["entry"] : ["entry", "inside"] },
  sort: ({ goOn }) => (goOn === undefined ? "newest" : undefined),
  // The lists its things go on in.
  read: (records) =>
    Effect.gen(function* () {
      const lists = records.flatMap((r) => {
        const list = (r["goOn"] as Obj | undefined)?.["list"] as Obj | undefined;
        return list === undefined ? [] : [list];
      });
      if (lists.length === 0) return new Map<string, Obj>();
      const { records: read } = yield* send({
        _tag: "find",
        of: { _tag: "item", where: { ids: lists } },
      });
      return new Map(
        ((read as ReadonlyArray<Obj> | undefined) ?? []).map((r) => [refText(r["ref"] as Obj), r]),
      );
    }),
  line: (r, beside) => {
    const l = (r["library"] as Obj | undefined) ?? {};
    const list = (r["goOn"] as Obj | undefined)?.["list"] as Obj | undefined;
    const its = list && beside.get(refText({ _tag: "item", ...list }));
    const named = list && String(its?.["message"] ?? list["id"]);
    const at = r["goOn"] && (r["played"] as Obj | undefined)?.["leftAt"];
    const facts = [
      ...(named === undefined
        ? []
        : [
            r["number"] === undefined
              ? say("tree.goesOnIn", { list: named })
              : say("tree.goesOnPart", {
                  word: partWord(
                    (its?.["list"] as Obj | undefined)?.["libraryType"] as string | undefined,
                    (its?.["library"] as Obj | undefined)?.["chip"] as string | undefined,
                  ),
                  number: r["number"],
                  list: named,
                }),
          ]),
      ...(typeof at === "number" ? [say("tree.goesOnFrom", { at: lengthText(at) })] : []),
      ...(Number(l["things"] ?? 0) > 0 ? [say("tree.libraryHolds", { count: l["things"] })] : []),
      ...(Number(l["takenOut"] ?? 0) > 0
        ? [say("tree.libraryTakenOut", { count: l["takenOut"] })]
        : []),
    ];
    const name = String(r["message"]);
    return facts.length === 0 ? name : `${name}  (${facts.join(", ")})`;
  },
  none: (asked) =>
    Object.keys(asked).length === 0
      ? [say("tree.libraryEmpty")]
      : asked["goOn"] !== undefined && Object.keys(asked).length === 1
        ? [say("tree.goOnNone")]
        : undefined,
  // A thing's file, whichever has it: a download's, or one in a folder of the
  // person's own.
  more: ({ ref, refJson, pick }) => [
    Command.make("open", { ref, refJson }, (input) =>
      Effect.gen(function* () {
        const of = yield* pick(input as Obj);
        const record = yield* send({ _tag: "get", ref: of });
        if (record["_tag"] === "absent") {
          yield* emit("record", record, () => absentText("library", record, true));
          return yield* new Exit({ code: exitCodes.failed });
        }
        const list = (key: string) => (record[key] as ReadonlyArray<Obj> | undefined) ?? [];
        const files = [
          ...list("results").flatMap((g) =>
            (g["results"] as ReadonlyArray<Obj>).map((x) => ({ state: g["state"], ref: x })),
          ),
          ...list("found").map((f) => ({ state: f["state"], ref: f["ref"] as Obj })),
          ...list("parts").map((p) => ({ state: p["state"], ref: p["result"] as Obj })),
        ];
        const file = files.find((f) => f.state === "present");
        if (file === undefined) {
          yield* emit("error", { code: "no_file" }, () => say("tree.nothingToOpen"));
          return yield* new Exit({ code: exitCodes.failed });
        }
        yield* reportWrite(
          yield* send({ _tag: "edit", batch: [{ ref: file.ref, patch: { open: true } }] }),
        );
      }).pipe(Effect.catchTag("Refused", refused)),
    ).pipe(Command.withDescription("Open its file in the app this computer opens such files with")),
    ...[true, false].map((played) =>
      Command.make(played ? "mark-played" : "mark-not-played", { ref, refJson }, (input) =>
        Effect.gen(function* () {
          const report = yield* send({
            _tag: "edit",
            batch: [{ ref: yield* pick(input as Obj), patch: { played } }],
          });
          const outcome = (report["results"] as ReadonlyArray<Obj> | undefined)?.[0]?.["outcome"];
          if (outcome !== "changed" && outcome !== "unchanged") return yield* reportWrite(report);
          yield* emit("write", report, () =>
            say(
              outcome === "unchanged"
                ? "tree.markUnchanged"
                : played
                  ? "tree.markedPlayed"
                  : "tree.markedNotPlayed",
            ),
          );
        }).pipe(Effect.catchTag("Refused", refused)),
      ).pipe(
        Command.withDescription(
          played
            ? "Count it, or all a playlist holds, as played to its end, so that --go-on passes it over"
            : "Count it, or all a playlist holds, as never played",
        ),
      ),
    ),
    Command.make(
      "note",
      {
        ref,
        refJson,
        text: Flag.String("text").pipe(Flag.withDescription("What to write")),
        at: Flag.String("at").pipe(
          Flag.withDescription("The moment it is about, such as 1:23"),
          Flag.withDefault("0:00"),
        ),
        picture: Flag.Boolean("picture").pipe(
          Flag.withDescription("Save what the video shows at that moment beside it"),
          Flag.withDefault(false),
        ),
      },
      (input) =>
        Effect.gen(function* () {
          const { text, at, picture } = input as {
            readonly text: string;
            readonly at: string;
            readonly picture: boolean;
          };
          const time = lengthTyped(at);
          if (!time.ok || time.value === undefined)
            return yield* usageSay("transcript.badTime", { flag: "--at", given: at });
          const record = yield* send({ _tag: "get", ref: yield* pick(input as Obj) });
          if (record["_tag"] === "absent") {
            yield* emit("record", record, () => absentText("library", record, true));
            return yield* new Exit({ code: exitCodes.failed });
          }
          const file = fileOfThing(record);
          if (picture && file !== undefined && !hasVideo(record))
            return yield* usageSay("tree.noPictureToNote", { flag: "--picture" });
          if (file === undefined) {
            yield* emit("error", { code: "no_file" }, () => say("tree.nothingToNote"));
            return yield* new Exit({ code: exitCodes.failed });
          }
          const saveNote = { at: time.value, text, ...(picture ? { picture: true } : {}) };
          yield* reportWrite(
            yield* send({ _tag: "edit", batch: [{ ref: file, patch: { saveNote } }] }),
          );
        }).pipe(Effect.catchTag("Refused", refused)),
    ).pipe(
      Command.withDescription(
        "Write a note of your own on a moment of it, in the folder arroxy setting set notes_folder names; library show lists them",
      ),
      Command.withExamples([
        {
          command: 'arroxy library note <id> --at 1:23 --text "Hold the brush far from the tip"',
          description: "A note on the moment 1:23",
        },
      ]),
    ),
    Command.make("stop-go-on", { ref, refJson }, (input) =>
      Effect.gen(function* () {
        const record = yield* send({ _tag: "get", ref: yield* pick(input as Obj) });
        if (record["_tag"] === "absent") {
          yield* emit("record", record, () => absentText("library", record, true));
          return yield* new Exit({ code: exitCodes.failed });
        }
        const file = fileOfThing(record);
        const report =
          file && (yield* send({ _tag: "edit", batch: [{ ref: file, patch: { goOn: false } }] }));
        const result = (report?.["results"] as ReadonlyArray<Obj> | undefined)?.[0];
        if (result?.["outcome"] === "changed")
          return yield* emit("write", report, () => say("tree.goOnOff"));
        if (report !== undefined && result?.["outcome"] !== "unchanged")
          return yield* reportWrite(report);
        yield* emit("write", report ?? { code: "no_file" }, () => say("tree.goOnNotThere"));
      }).pipe(Effect.catchTag("Refused", refused)),
    ).pipe(
      Command.withDescription(
        "Take it, or the list it goes on in, off what library list --go-on shows, until it is played again",
      ),
    ),
  ],
};
