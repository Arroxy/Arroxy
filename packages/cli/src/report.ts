// How the commands name records and report a write, shared by the
// commands built from the schema and those that answer questions.

import { domainToUnicode } from "node:url";
import { Effect } from "effect";
import { type Skip, WriteReport } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { read } from "@arroxy/contract/decode";
import { commandLine, jsonWord, shellWord } from "@arroxy/os/commandLine";
import { typedLink } from "@arroxy/client/links";
import { namer, noNames } from "@arroxy/client/names";
import { fixAfterText } from "@arroxy/client/text";
import { Core } from "./fixed.ts";
import { confirmed, emit, exact, Exit, exitCodes, Json, stderr } from "./out.ts";
import type { CodeKind, Coded } from "@arroxy/client/text";
import { say, wordsFor } from "./say.ts";
import {
  ChangedLines,
  Headline,
  noticeLines,
  Offered,
  type SetTakes,
  type Wording as Words,
  Wording,
} from "./words.ts";

import { flagName } from "./flags.ts";

type Obj = { readonly [k: string]: unknown };

// The noun on the command line: the record type in kebab case, as a
// command's words are (`profile-group`), but the contract's `add` record
// is a `request`, so that `add` stays the verb; its flags say so too
// (flags.ts, `flagName`; `entryFlagTable`, `answer`'s `--request`).  A folder
// of the person's own is a `folder`, no other kind having records, and what a
// site's `gate` says is its `limits`.
const ownNouns: { readonly [type: string]: string } = {
  add: "request",
  own_folder: "folder",
  found_file: "file",
  gate: "limits",
  text_model: "models",
  ai_service: "ai",
  telegram_bot: "telegram",
};
export const nounOf = (type: string) => ownNouns[type] ?? type.replaceAll("_", "-");
// A noun as a sentence says it, in the glossary's words: `profile group`
// for the command's `profile-group`.
// What the library holds are items.
// Whose limits: a site's.
export const wordsOf = (noun: string) =>
  ({ library: "item", limits: "site", models: "model", ai: "AI", telegram: "Telegram bot" })[
    noun
  ] ?? noun.replaceAll("-", " ");

// Each noun's line in the help, in a user's words; a record type a newer
// core adds shows the contract's own message.
export const nounHelp: { readonly [type: string]: string } = {
  task: "Your downloads: list, show, wait on and act on them",
  add: "What you added: each request with its choices, subscriptions included",
  queue: "The download queue as a whole",
  entry: "The entries of a list, such as a playlist's videos",
  item: "What a site serves, such as a video or a track, and what Arroxy knows of it",
  result:
    "Your downloaded files, as the library records them. An action on one makes a copy beside it or makes it again, such as `arroxy result trim <id> --section.range-from 0:30 --section.range-to 1:30`; `result show <id>` lists the actions that fit it",
  own_folder:
    "Folders of videos and music you already have, which the Library shows beside your downloads: `arroxy folder add ~/Movies` adds one. Arroxy only reads them and never changes your files",
  text_model:
    "The models on this computer that make transcripts from the sound and translate them. What is needed comes by itself; `arroxy models get tinyasr --language uk` gets a language ahead of need",
  ai_service:
    "The AIs that sum up videos and answer about them: your own Claude Code, Codex or OpenCode, an app such as Ollama, or a company's with your key. `arroxy ai key openai` gives a key, which only this computer keeps",
  telegram_bot:
    "Your own Telegram bot: send it a link from your phone, and it is downloaded here. `arroxy telegram connect` connects one you made at BotFather; it answers only you",
  webhook:
    "A web address of yours that Arroxy calls when a download ends, for your own programs such as Home Assistant: `arroxy webhook address` gives it",
  gate: "Whether each site lets Arroxy in now, how much of its limits is used and what goes next there: `arroxy limits list` shows the sites in use, with `--every true` all, and `arroxy limits show youtube` one",
  site_answer:
    "What a site answered each of Arroxy's latest requests, the newest first, such as why it is closed: `arroxy site-answer list --site youtube`",
  profile: "Saved sets of choices, such as quality and folder",
  profile_group: "The groups your profiles are sorted in, such as Video and For TVs",
  defaults: "Your default choices",
  setting: "Arroxy's settings",
  signin:
    "The sites you signed in to or gave a source, a use or a profile of their own; `arroxy signin list --every` lists every site Arroxy can sign in to",
  site: "The profile each site's links get when you name none, such as `arroxy site set instagram --profile images`",
  device: "The devices paired with this Arroxy",
  diagnostics: "What to send when asking for help: versions, this computer and its tools' setups",
  feedback:
    "Send feedback to Arroxy's maintainers with no account, and see what a report carries. Arroxy's window asks for feedback now and then; the CLI never does",
  import:
    "After an earlier Arroxy: see what its settings and profiles would become here, and choose what comes over",
  rollback: "After an earlier Arroxy: the steps to go back to it from this install",
  lyrics: "A downloaded song's lyrics, as its lyrics file has them now",
  notes:
    "What's new: what changed in this Arroxy and in each release since the one you last saw, and what an update brings before you take it",
};

// A `show`'s examples in its help, by type, where naming one record takes
// more than a word: copyable, as a person types them.
export const showExamples: {
  readonly [type: string]: ReadonlyArray<{
    readonly command: string;
    readonly description: string;
  }>;
} = {
  lyrics: [
    {
      command: "arroxy lyrics show r1",
      description: "The lyrics of the song that result r1 is, as `arroxy result list` names it",
    },
  ],
  search_suggestions: [
    {
      command: "arroxy search-suggestions show blender --site youtube",
      description: "What YouTube's search box suggests for blender",
    },
  ],
};

const DOWNLOAD_PASTE =
  "Download what a paste looked up: each list its first entries, as many as --how-many says, else the load limit setting";
const ADD_PASTE =
  "Add what a paste looked up without starting it: each list its first entries, as many as --how-many says, else the load limit setting";
// The same as `actionHelp`, for a core that searches sites for words.
const TOP = ", and a search its top result";
export const searchActionHelp: {
  readonly [type: string]: { readonly [code: string]: string };
} = {
  add: {
    accept: `${DOWNLOAD_PASTE}${TOP}`,
    answer_paused: `${ADD_PASTE}${TOP}`,
  },
};

// What a file's text takes, the same on a result and a thing of the Library.
const textHelp = {
  say_language:
    "Say which language is spoken, such as --language uk, where its transcript waits for that, or where it was made from the sound in the wrong one, which makes it again",
  translate_text: "Translate its transcript, such as --language de",
  remove_text: "Remove a transcript Arroxy made, from the sound or as a translation",
};

// An action's line in the help where its message, written for one record,
// says less than the command does, by type and code, in a user's words:
// help has no record to fill a message's `{path}` or `{output}` from.
export const actionHelp: {
  readonly [type: string]: { readonly [code: string]: string };
} = {
  // `{kind}` names the list's kind on a record; help has no record, so it
  // says "list".
  add: {
    download_list: "Download the list",
    download_list_paused: "Add the list without starting",
    clear: "Clear what a paste looked up, keeping the downloads it started",
    restore_paste: "Bring back the paste a new paste or Clear set aside",
    choose_list: "Open the list",
    accept: DOWNLOAD_PASTE,
    answer_paused: ADD_PASTE,
  },
  queue: {
    retry: "Retry every download that failed, except those removed at their site",
    show_folder: "Show the folder it names, or where it is",
    show_setting: "Show the setting one of its notices says to change",
    show_telegram: "Say how to see what keeps your Telegram bot from working",
    use_proxy: "Connect through the proxy found on the core's computer, for every site",
    use_found_tool: "Use the copy of the tool found on this computer as your own",
    dismiss: "Dismiss one of its notices",
    not_now: "Answer an ask, such as for feedback or a star, with not now",
    got_it: "End a tip, which only Arroxy's window shows",
    keep_usage_reports: "Keep usage reports on, as their notice offers",
    decline_usage_reports: "Don't allow usage reports",
    look_for_update: "Check now whether a newer Arroxy is out",
    test_encoder: "Test one of Convert's encoders again",
    restore_encoder: "Give one of Convert's encoders back Arroxy's numbers",
    install_tool: "Install the tool with this computer's package manager",
    stop_making_text: "Stop making every transcript and translation",
    start_fresh: "Bring nothing over from old Arroxy",
    leave_behind: "Leave behind what old Arroxy still holds",
  },
  text_model: {
    get_model: "Get a language ahead of need, such as --language uk",
    stop_model: "Stop getting its languages",
    remove_model: "Remove its languages from this computer; each comes again when needed",
  },
  ai_service: {
    check_service: "Look again whether it can answer",
    sign_in_service: "Sign in to it, in the browser of the computer Arroxy runs on",
    switch_account: "Sign in with another account in place of this one",
    sign_out_service: "Sign it out",
    add_account: "Add a second account of the same program, for Arroxy alone",
  },
  telegram_bot: {
    telegram_try_now: "Try Telegram again now, or take the bot back from another program",
    disconnect_telegram: "Forget the bot and its key; the bot itself stays in Telegram",
  },
  webhook: {
    test_webhook: "Call it once now, and say how that went",
    remove_webhook: "Forget the address, and the calls still to arrive",
  },
  own_folder: {
    sync_folder: "Look through it for new, changed and missing files",
    stop_sync: "Stop looking through it or reading its files; sync goes on from there",
    forget_not_found: "Forget the files the last sync didn't find; it deletes none",
    read_again: "Try again to read the files Arroxy couldn't",
    make_course: "Make it a course, whose videos play in order as its lessons",
    remove_folder:
      "Take it out of the Library; its files stay where they are, and what was played there is forgotten",
  },
  import: {
    bring_over_everything: "Bring everything over, sign-ins made in Explore included",
    leave_behind: "Leave behind what old Arroxy still holds",
  },
  device: {
    dismiss: "Dismiss one of its notices",
  },
  setting: {
    use_browser_profile: "Use the sign-ins of one of a browser's profiles",
  },
  signin: {
    dismiss: "Dismiss one of its notices",
    use_browser_profile: "Use the sign-ins of one of a browser's profiles",
  },
  listed: {
    show_folder: "Show where the file of one you have is",
    open_file: "Open the file of one you have",
    open_with: "Open the file of one you have in an app you choose on the screen",
  },
  item: {
    show_folder: "Show where your own file of it is",
    open_file: "Open your own file of it",
    ...textHelp,
    stop_making_text:
      "Stop making its transcript and translations, or those of all a playlist holds with --list",
    make_texts_again:
      "Try again the transcripts and translations that failed of what a playlist holds, with --list",
    dismiss_unwritten: "Leave those of what a playlist holds, with --list, that failed without one",
  },
  result: {
    ...textHelp,
    open_with: "Open it in an app you choose on the screen",
    show_folder: "Show its file in its folder, or where it is",
    use_this_file: "Use a file found by its name as this result's file",
  },
  task: {
    make_text: "Make transcripts of finished downloads, such as all of a playlist's with --under",
    stop_making_text:
      "Stop making and translating the transcripts of finished downloads, such as all of a playlist's with --under",
    translate_text:
      "Translate the transcripts of finished downloads, such as --under <playlist> --language de",
    open_with: "Open it in an app you choose on the screen",
    take_kind: "Download the entries it turned away as the kind they are, such as images",
    use_container: "Make it in the file format offered, such as mkv",
    take_languages: "Download the subtitles in the languages the site has",
    use_track_languages: "Use the languages of the subtitles you picked instead",
    use_found_tool_and_retry:
      "Use the copy of the tool found on this computer as your own, and retry",
    show_folder: "Show its file or folder, or where it is",
    show_setting: "Show the setting its hold or notice says to change",
    use_proxy:
      "Connect through the proxy found on the core's computer, for every site, if its site answers through it",
    go_back_route: "Connect as before the proxy that isn't answering, for every site",
    tick: "Tick its link in its paste, to download it",
    untick: "Untick its link in its paste, to leave it out",
    accept: "Answer its question as it offers",
    discard: "Remove the download its question asks about, or once answered, take nothing more",
    drop_extra: "Don't make an extra file, such as its subtitles or thumbnail",
    make_extra: "Make an extra file, such as its subtitles or thumbnail",
    rework: "Make a file again from the finished download, such as the video or its subtitles",
  },
};

// The flags that name an entry in its list, beside the list itself, by the
// command's input key: each flag's name, what it says, and the field of
// the entry's ref it gives, one of `at`'s (`EntryAt`) or the ref's own.
export const entryFlagTable = {
  refAt: {
    name: "at",
    what: "The entry by the site's own number for it, as entry show prints it",
    at: "number",
  },
  refId: { name: "id", what: "The entry by its id", at: "id" },
  refItem: {
    name: "item",
    what: "The entry by the item it leads to: <site>/<id> or a link",
    at: "item",
  },
  refRequest: { name: "request", what: "Only what this request decided of it", field: "add" },
} as const;

const isRef = (v: unknown): v is Obj => typeof (v as Obj | null)?.["_tag"] === "string";
// A record a write named that the core has none of (`missing`): the record
// itself, or, when a field of the patch named it (`path`), that field and
// the kind its name ends in, such as `activeProfile`'s profile; a `place`
// names one of the written record's own kind, beside which it goes, by the
// key its params give.
const notFoundText = (s: {
  readonly path?: ReadonlyArray<unknown>;
  readonly missing?: unknown;
  readonly params?: unknown;
}) => {
  const field = s.path?.at(-1);
  if (field === "place" && s.path![0] === "patch" && isRef(s.missing)) {
    const key = (s.params as Obj | undefined)?.["key"];
    const noun = wordsOf(nounOf(String(s.missing["_tag"])));
    return typeof key === "string"
      ? say("report.notFoundBeside", { noun, key: shellWord(key) })
      : say("report.notFoundBesideUnnamed", { noun });
  }
  if (typeof field === "string" && s.path![0] === "patch") {
    const words = flagName(field).replaceAll("-", " ");
    const kind = words.split(" ").at(-1)!;
    return words === kind
      ? say("report.notFoundKind", { kind })
      : say("report.notFoundNames", { field: words, kind });
  }
  if (isRef(s.missing) && typeof s.missing["where"] === "object" && s.missing["where"] !== null) {
    // A set of records that vanished, named by their keys: the set's own
    // ref is a filter no person reads.
    const keys = (s.missing["where"] as Obj)["ids"];
    return Array.isArray(keys) && keys.every((k) => typeof k === "string") && keys.length > 0
      ? say("report.notFoundRecord", {
          record: `${wordsOf(nounOf(String(s.missing["_tag"])))} ${keys.map((k) => shellWord(k)).join(", ")}`,
        })
      : say("report.notFoundNone");
  }
  return isRef(s.missing)
    ? say("report.notFoundRecord", { record: named(nounOf(String(s.missing["_tag"])), s.missing) })
    : say("report.notFoundNone");
};
/** What says that a text isn't translated since it is in that language already; undefined for any other skip. */
export const inLanguageText = (s: Read<typeof Skip>) =>
  s.code === "no_text_from" && (s.params as Obj | undefined)?.["why"] === "same_language"
    ? say("report.inLanguage", { count: s.count })
    : undefined;
// What says that a text is being made already, which is no refusal either.
const underWayText = (s: Read<typeof Skip>) =>
  s.code === "no_text_from" && (s.params as Obj | undefined)?.["why"] === "under_way"
    ? say("report.underWay", { count: s.count })
    : undefined;
// A skip's lines, at `indent`: why, a missing record named, and the keys
// nearest it.
export const skipLines = (w: Words, s: Read<typeof Skip>, indent: string) => {
  const there = inLanguageText(s) ?? underWayText(s);
  return there === undefined ? whyLines(w, s, indent) : [`${indent}${there}`];
};
const whyLines = (w: Words, s: Read<typeof Skip>, indent: string) => [
  `${indent}${say("report.skipped", { why: s.code === "not_found" ? notFoundText(s) : w.skip(s) })}`,
  ...nearestText(s.nearest as ReadonlyArray<Obj> | undefined, `${indent}  `),
];
// An item's key as the commands take it, `<site>/<id>`.  A link no site's
// rule claims is its host's, its id the link's path: it reads as that link
// without its scheme, the host as a person reads it (`пример.com/a`, never
// `xn--e1afmkfd.com//a`), where that reads back as a link (`typedLink`),
// which the core keys by the same host and path; one that doesn't, as an
// IP address's, keeps `<site>/<id>`.
const isKey = (v: unknown): v is { readonly site: string; readonly id: string } =>
  typeof (v as Obj | null)?.["site"] === "string" && typeof (v as Obj)["id"] === "string";
const keyWord = (key: { readonly site: string; readonly id: string }) => {
  if (key.id.startsWith("/") && key.site.includes(".")) {
    const word = `${domainToUnicode(key.site)}${key.id}`;
    if (typedLink(word)?.startsWith("https://") === true) return word;
  }
  return `${key.site}/${key.id}`;
};

// An entry's ref as its list and the flags that find it there, unless its
// `at` is one this CLI has no flag for.
const entryWords = (ref: Obj): ReadonlyArray<string> | undefined => {
  const at = ref["at"] as Obj | undefined;
  const list = ref["list"];
  const flag = [entryFlagTable.refAt, entryFlagTable.refId, entryFlagTable.refItem].find(
    (f) => at?.[f.at] !== undefined,
  );
  if (flag === undefined || !isKey(list)) return undefined;
  const v = at![flag.at];
  const value = isKey(v) ? keyWord(v) : typeof v === "string" ? v : undefined;
  if (value === undefined) return undefined;
  const add = ref[entryFlagTable.refRequest.field];
  const request = typeof add === "string" ? [`--${entryFlagTable.refRequest.name}`, add] : [];
  return [keyWord(list), `--${flag.name}`, value, ...request];
};

/**
 * The short form of a ref as the words the commands take and `refOf` in
 * tree.ts reads back: an entry's is its list and the flags that find it
 * there (`entryRef`), an item's key as `keyWord` names it; none for a type's only
 * record.
 */
export const refWords = (ref: Obj): ReadonlyArray<string> => {
  const entry = ref["_tag"] === "entry" ? entryWords(ref) : undefined;
  if (entry !== undefined) return entry;
  // A listed entry by its task and its id, in the listing its question shows.
  const walk = ref["walk"] as Obj | undefined;
  if (ref["_tag"] === "listed" && typeof walk?.["task"] === "string")
    return [`${walk["task"]}/${String(ref["entry"])}`];
  // A ref made of an item's key, such as an item's own.
  const fields = Object.keys(ref).filter((k) => k !== "_tag");
  if (fields.length === 2 && isKey(ref)) return [keyWord(ref)];
  const parts = Object.entries(ref)
    .filter(([k]) => k !== "_tag")
    .map(([, v]) => (typeof v === "string" ? v : isKey(v) ? keyWord(v) : jsonWord(v)));
  return parts.length === 0 ? [] : [parts.join("/")];
};

/** `refWords` as a shell reads them back, or the ref's type for a type's only record. */
export const refText = (ref: Obj) => {
  const words = refWords(ref);
  return words.length === 0 ? String(ref["_tag"]) : words.map((w) => shellWord(w)).join(" ");
};

// The records the core finds nearest one it has none of (`nearest`), such
// as the entries that lead to an item, each as the words that name it,
// which the commands take back.
const nearestText = (nearest: ReadonlyArray<Obj> | undefined, indent: string) =>
  nearest === undefined || nearest.length === 0
    ? []
    : [
        `${indent}${say("report.didYouMean")}`,
        ...nearest.map((ref) => `${indent}  ${refText(ref)}`),
      ];

// What `get` answers for a record it has none of, named as it was looked
// up, then the records nearest it and, when the noun lists, the command
// that shows those there are.
export const absentText = (noun: string, r: Obj, lists: boolean) => {
  const ref = r["ref"] as Obj | undefined;
  const list =
    !lists || ref === undefined
      ? undefined
      : ref["_tag"] === "listed"
        ? typeof (ref["walk"] as Obj | undefined)?.["task"] === "string"
          ? [noun, "list", String((ref["walk"] as Obj)["task"])]
          : undefined
        : ref["_tag"] !== "entry"
          ? [noun, "list"]
          : isKey(ref["list"])
            ? [noun, "list", keyWord(ref["list"])]
            : undefined;
  return [
    ref === undefined ? String(r["message"]) : say("report.absent", { record: named(noun, ref) }),
    ...nearestText(r["nearest"] as ReadonlyArray<Obj> | undefined, ""),
    ...(list === undefined
      ? []
      : [say("report.seeThem", { command: commandLine(["arroxy", ...list]) })]),
  ].join("\n");
};

// The command that shows a record.
const showOf = (noun: string, ref: Obj) => commandLine(["arroxy", noun, "show", ...refWords(ref)]);

// A record as a sentence names it: the noun in words, then its ref as the
// commands take it, unless it is the type's only record.
export const named = (noun: string, ref: Obj) => {
  const text = refText(ref);
  return text === ref["_tag"] ? wordsOf(noun) : `${wordsOf(noun)} ${text}`;
};

/** Whether `ref` names a set of records (`where`), not one. */
export const isSet = (ref: Obj) => typeof ref["where"] === "object" && ref["where"] !== null;

// A set a write named, in words: how many downloads it changed, which the
// report counts for tasks, else the kind alone. The set's own ref is a
// filter or a reach, neither of which a person reads.
const setWords = (type: string, reach: Obj) => {
  const count = (reach["tasks"] as Obj | undefined)?.["count"];
  return type === "task" && typeof count === "number"
    ? say("report.set", { count })
    : say("report.setOther", { noun: wordsOf(nounOf(type)) });
};

// How many downloads a list's answer or Download the rest starts, from the
// size the core gives it (contract `Size`) or the params it skips with: the
// count less the entries the duplicates choice skips, which it names.
export const sizeText = (size: Obj) => {
  if (typeof size["count"] !== "number") return say("report.sizeUnknown");
  const skipped = typeof size["skipped"] === "number" ? size["skipped"] : 0;
  return say("report.size", {
    known: size["known"] === true,
    count: size["count"] - skipped,
    skipped,
  });
};
// Whether a write's report skipped a ref for want of a yes to its size.
export const sizeSkip = (json: unknown) =>
  read(WriteReport, json)
    .results.flatMap((r) => r.skipped)
    .find((s) => s.code === "size_unconfirmed");

/**
 * Sends a write that may make many texts, and where the core asks for a yes
 * to how many first (contract `TextsSize`), asks the person and sends it again
 * with the size they were told, as long as it grows meanwhile; with `yes`, given
 * to any size before, it only says it.  Its last report:
 * the refusal where nobody can be asked or they say no, which `reportWrite` words.
 */
export const sendTexts = <E, R>(
  send: (textsOk: Obj | undefined) => Effect.Effect<unknown, E, R>,
  yes = false,
) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    let report = yield* send(undefined);
    for (;;) {
      const skip = read(WriteReport, report)
        .results.flatMap((r) => r.skipped)
        .find((s) => s.code === "texts_unconfirmed");
      const size = (skip?.params as Obj | undefined)?.["size"] as Obj | undefined;
      if (skip === undefined || size === undefined) return report;
      if (yes) yield* stderr(w.skip(skip));
      else if (!(yield* confirmed(say("report.textsAsk", { size: w.skip(skip) }), false)))
        return report;
      report = yield* send(size);
    }
  });

/** What the setting `key` holds. */
/** What the setting `key` is set to, or ships as. */
export const setTo = (key: string) =>
  Effect.gen(function* () {
    const r = (yield* (yield* Core).call("get", { ref: { _tag: "setting", key } })) as Obj;
    return (r["spec"] as Obj | undefined)?.["value"];
  });
/** The AI `pick` names as a line says it, one that was removed by its model alone, and whether it can cost money. */
const aiSaid = (pick: Obj) =>
  Effect.gen(function* () {
    const { service, model } = pick;
    const ref = { _tag: "ai_service", id: service };
    const s = exact((yield* (yield* Core).call("get", { ref })) as Obj);
    const m = ((s["models"] ?? []) as ReadonlyArray<Obj>).find((x) => x["id"] === model);
    const name = String(m?.["name"] ?? model);
    return {
      by: s["_tag"] === "absent" ? name : `${name}, ${String(s["message"])}`,
      costs: s["costs"] === true || m?.["elsewhere"] === true,
    };
  });
/**
 * Who answers as it is set now, as the line that says it has them, and as a
 * write's `told` does; undefined where that is nobody.
 */
export const whoAnswers = Effect.gen(function* () {
  const pick = yield* setTo("answers_model");
  if (typeof pick !== "object" || pick === null) return undefined;
  const said = yield* aiSaid(pick as Obj);
  return { said, told: { pick, ...(said.costs ? { costs: true } : {}) } };
});
/**
 * `payload`, a write that has texts translated, with who does it named in it, so
 * that the words go to no other, such as an AI picked since where Arroxy's own
 * does it or nobody; where that is an AI and there is anything to translate, it is
 * said first, and that it can cost money.
 */
export const namingTranslator = (payload: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const kept = yield* setTo("translator");
    const by = (kept === "main" ? yield* setTo("answers_model") : undefined) ?? kept ?? "computer";
    const said = typeof by === "object" ? yield* aiSaid(by as Obj) : undefined;
    const told = {
      pick: said === undefined ? "computer" : by,
      ...(said?.costs === true ? { costs: true } : {}),
    };
    const named: Obj = {
      ...payload,
      batch: (payload["batch"] as ReadonlyArray<Obj>).map((i) => {
        const patch = i["patch"] as Obj;
        return {
          ...i,
          patch: { ...patch, translate: { ...(patch["translate"] as Obj), by, told } },
        };
      }),
    };
    if (said === undefined) return named;
    const dry = read(WriteReport, yield* core.call("edit", { ...named, dryRun: true }));
    // One that goes on already is only moved ahead, and stays with whom it was asked of.
    if (dry.results.some((r) => r.outcome === "changed" && r.changed.length > 0))
      yield* stderr(say("report.askingToTranslate", said));
    return named;
  });

// What a skip's words don't say: how to go on after it.
const afterSkip = (s: Read<typeof Skip>) =>
  s.code === "texts_unconfirmed"
    ? [say("report.textsAnyway")]
    : s.code === "note_not_saved" && (s.params as Obj | undefined)?.["why"] === "no_folder"
      ? [say("report.pickNotes", { command: "arroxy setting set notes_folder ~/Notes" })]
      : [];

/**
 * How a folder of the person's own stands: how many files it has, then what
 * goes on with it or what its last sync found.
 */
export const folderFacts = (f: Obj, w: Words): string =>
  [say("tree.folderFiles", { count: Number(f["files"]) }), ...w.folder(f)].join(" · ");

// What a write did to a folder of the person's own, as it is now: that it is
// in the Library, or being looked through, which goes on after the command
// ends and is followed in the list.
const folderNow = (f: Obj, added: boolean, w: Words): ReadonlyArray<string> => {
  const name = String(f["message"]);
  const goesOn = f["state"] === "looking" || f["state"] === "reading";
  return [
    added
      ? say("report.folderAdded", { name })
      : goesOn
        ? say("report.folderGoesOn", { name })
        : name,
    `  ${folderFacts(f, w)}`,
    ...(goesOn ? [`  ${say("report.folderFollow", { command: "arroxy folder list" })}`] : []),
  ];
};

// A write's report: each ref's outcome, and the actions it offers (Undo)
// with the command that sends each.  A ref `refused` exits 1; one refused
// because its record changed since it was read, or its reach expired, says
// to read it again.  `added`: the command adds the folders it names, which
// their reports don't tell from a change.
export const reportWrite = (json: unknown, added = false) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const { results, notices } = read(WriteReport, json);
    // Each record read back once, for what the report doesn't say: what one
    // it changed is now, as `show` heads it, and the commands its notices'
    // actions are sent with.  Text alone: --json prints the report as the
    // core sent it.
    const headline = yield* Headline;
    const changedOf = yield* ChangedLines;
    const offered = yield* Offered;
    const records = (yield* Json)
      ? []
      : yield* Effect.forEach(results, (r) =>
          r.outcome === "changed" || offersActions(r.notices as ReadonlyArray<Obj>)
            ? recordAt((r.created ?? r.ref) as Obj)
            : Effect.succeed(undefined),
        );
    const nows = results.map((r, i) => {
      const g = records[i];
      return r.outcome !== "changed" || g === undefined
        ? undefined
        : {
            headline: headline(g, w),
            changed: changedOf(
              g,
              (r.changed ?? []) as ReadonlyArray<ReadonlyArray<string | number>>,
              w,
            ),
          };
    });
    yield* emit("write", json, () =>
      results
        .map((r, i) => {
          // A create under a generated key names the record by the key it got.
          const ref = (r.created ?? r.ref) as Obj;
          const noun = nounOf(String(ref["_tag"]));
          const stale = r.skipped.some((s) => s.code === "changed_since" || s.code === "expired");
          const now = nows[i];
          const folder = now !== undefined && ref["_tag"] === "own_folder" ? records[i] : undefined;
          return [
            // `refused` is the contract's word; a person reads what happened.
            ...(folder !== undefined
              ? folderNow(folder, added, w)
              : [
                  say("report.outcome", {
                    what: isSet(ref)
                      ? setWords(String(ref["_tag"]), r.reach as Obj)
                      : named(noun, ref),
                    outcome: r.outcome,
                  }),
                ]),
            ...(ref["_tag"] === "own_folder" && r.outcome === "removed"
              ? [`  ${say("report.folderFilesStay")}`]
              : []),
            ...(now === undefined || folder !== undefined
              ? []
              : [
                  `  ${say("report.now", { now: now.headline })}`,
                  ...now.changed.map((l) => `    ${l}`),
                ]),
            ...r.skipped.flatMap((s) => [
              ...skipLines(w, s, "  "),
              ...afterSkip(s).map((l) => `    ${l}`),
              // A remake of a file another remake of it hasn't finished: that remake.
              ...(s.code === "remake_underway" && s.remaking?._tag === "task" && "id" in s.remaking
                ? [
                    `    ${say("report.remakeUnderway", { show: commandLine(["arroxy", "task", "show", String(s.remaking.id)]) })}`,
                  ]
                : []),
              // The copy it would have made again; its Download again is among the actions.
              ...(s.code === "in_downloads" && s.copy?._tag === "task" && "id" in s.copy
                ? [
                    `    ${say("report.inDownloads", { show: commandLine(["arroxy", "task", "show", String(s.copy.id)]) })}`,
                  ]
                : []),
            ]),
            ...(stale
              ? [
                  `  ${say("report.readAgain", {
                    command: isSet(ref) ? commandLine(["arroxy", noun, "list"]) : showOf(noun, ref),
                  })}`,
                ]
              : []),
            ...r.skipped
              .filter((s) => s.code === "size_unconfirmed")
              .slice(0, 1)
              .map(
                (s) =>
                  `  ${say((s.params as Obj | undefined)?.["paused"] === true ? "report.addAnyway" : "report.startAnyway")}`,
              ),
            ...noticesText(
              w,
              r.notices as ReadonlyArray<Obj>,
              "  ",
              offeredOn(offered, records[i]),
            ),
            // What deletes something comes last.
            ...[...(r.actions ?? [])]
              .sort((x, y) => Number(x.deletes === true) - Number(y.deletes === true))
              .map((a) => `  ${actionText(w, a as Obj)}`),
          ].join("\n");
        })
        .concat(noticesText(w, notices as ReadonlyArray<Obj>, ""))
        .join("\n"),
    );
    if (results.some((r) => r.outcome === "refused"))
      return yield* new Exit({ code: exitCodes.failed });
  });
/**
 * An action as its words and the command that sends it: `shown`, the one
 * `show` writes for the record that offers it, where that is known, else the
 * one its call makes; or where it is done when only the app does it.
 */
export const actionText = (w: Words, a: Obj, shown?: string) => {
  const action = w.code("action", a as Coded);
  if (appOnly(a)) return say("report.actionInApp", { action });
  const command =
    shown ??
    (a["call"] === undefined ? reportCommand(a) : callCommand(a["call"] as Obj, w.setTakes));
  return command === undefined ? action : say("report.actionRun", { action, command });
};

const actionsOf = (n: Obj) => (n["actions"] as ReadonlyArray<Obj> | undefined) ?? [];
/** Whether any of a report's `notices` offers an action, whose command its record tells. */
export const offersActions = (notices: ReadonlyArray<Obj>) =>
  notices.some((n) => actionsOf(n).length > 0);
/** The one record at `ref` as it is now; none for a set, or where the core gives no such record. */
export const recordAt = (ref: Obj) =>
  Effect.gen(function* () {
    if (isSet(ref)) return undefined;
    const got = (yield* (yield* Core).call("get", { ref })) as Obj;
    return got["_tag"] === ref["_tag"] ? got : undefined;
  }).pipe(Effect.orElseSucceed(() => undefined));
/**
 * The command `show` writes (`Offered`) for an action of a notice that is on
 * `record`, found there by the notice's id and the action's code and params;
 * none where the record no longer offers it, or there is none.
 */
export const offeredOn =
  (offered: ((record: Obj, action: Obj) => string) | undefined, record: Obj | undefined) =>
  (n: Obj, a: Obj): string | undefined => {
    if (offered === undefined || record === undefined) return undefined;
    const its = ((record["notices"] as ReadonlyArray<Obj> | undefined) ?? [])
      .filter((m) => m["id"] === n["id"])
      .flatMap(actionsOf)
      .find(
        (b) =>
          b["code"] === a["code"] && JSON.stringify(b["params"]) === JSON.stringify(a["params"]),
      );
    return its === undefined ? undefined : offered(record, its);
  };

/**
 * The notices a report carries, each with why and, under it, its actions
 * with the commands that send them, `shown`'s where it knows one
 * (`offeredOn`), else the action's own (`reportCommand`); `indent` puts them
 * under what they are about.
 */
export const noticesText = (
  w: Words,
  notices: ReadonlyArray<Obj>,
  indent: string,
  shown: (n: Obj, a: Obj) => string | undefined = () => undefined,
) =>
  notices
    .flatMap((n) => [
      ...noticeLines(w, n),
      ...actionsOf(n).map((a) => `  ${actionText(w, a, shown(n, a) ?? reportCommand(a))}`),
    ])
    .map((l) => `${indent}${l}`);

/**
 * The command that does an action which has one of its own: Report this on a
 * failed download, with words for the person to replace, and I understand,
 * whose command shows what is understood first; undefined for any other.
 */
export const reportCommand = (a: Obj): string | undefined => {
  const about = (a["params"] as Obj | undefined)?.["about"];
  if (a["code"] === "understand") return commandLine(["arroxy", "terms"]);
  return a["code"] === "report_download" && typeof about === "string"
    ? commandLine(["arroxy", "feedback", "send", "--about", about, say("report.reportWords")])
    : undefined;
};

// An action the core sends no call for that a terminal still carries out
// by showing it: a folder on the core's machine, as its path, the command
// that reads what's new, and a tool's install command, which
// the person runs in a terminal on the core's computer, as is how to set
// a site to read a browser's sign-ins; and where in Arroxy's window a
// site's sign-in is.
export const shownInTerminal = (
  a: Obj,
  label?: (a: Obj) => string,
  on?: "hold" | "failure",
): { readonly code: string; readonly params: Obj; readonly text: string } | undefined => {
  const params = (a["params"] ?? {}) as Obj;
  const { path, command, browser } = params;
  if (a["code"] === "show_folder" && typeof path === "string")
    return { code: "folder", params: { path }, text: path };
  if (a["code"] === "install_tool" && typeof command === "string")
    return {
      code: "command",
      params,
      text: say("report.runInTerminal", { command }),
    };
  // Choose sites: `signin set` sets a site to read the browser,
  // naming it by the key `signin list` shows.
  if (a["code"] === "choose_sites" && typeof browser === "string") {
    const set = "arroxy signin set youtube --mode browser";
    return {
      code: "command",
      params: { command: set, browser },
      text: say("report.readBrowserSignIns", {
        browser: namer(wordsFor(), noNames).browser(browser),
        command: set,
      }),
    };
  }
  // The site's sign-in in the window, which a terminal can't open: where
  // it is there.  `label` names the site as the core does.
  if (a["code"] === "sign_in_in_window" && typeof params["site"] === "string")
    return {
      code: "in_window",
      params: { site: params["site"] },
      text: say("report.signInInWindow", { label: label?.(a) ?? String(a["message"]) }),
    };
  // The import's question, which `arroxy import show` prints with what to bring.
  if (a["code"] === "preview_import")
    return {
      code: "command",
      params: { command: "arroxy import show" },
      text: say("report.previewImport", { command: "arroxy import show" }),
    };
  // A setting the app opens in Settings, which `arroxy setting show` prints.
  if (a["code"] === "show_setting" && typeof params["setting"] === "string") {
    const command = `arroxy setting show ${params["setting"]}`;
    return { code: "command", params: { command }, text: say("report.showSetting", { command }) };
  }
  // How the person's Telegram bot stands, which `arroxy telegram show` prints.
  if (a["code"] === "show_telegram")
    return {
      code: "command",
      params: { command: "arroxy telegram show" },
      text: say("report.showTelegram", { command: "arroxy telegram show" }),
    };
  // What's new, which `arroxy notes show` prints with every release missed.
  if (a["code"] === "release_notes")
    return {
      code: "command",
      params: { command: "arroxy notes show" },
      text: say("report.releaseNotes", { command: "arroxy notes show" }),
    };
  // A sign-in's fix for a source Explore doesn't hold, which names
  // no page: a terminal can't open Explore, and the person does it where
  // the words name, so they are shown, with what follows.  `label`: the
  // catalog's words for the action, else the core's English.
  const source = params["source"] as Obj | undefined;
  if (
    typeof source?.["_tag"] === "string" &&
    source["_tag"] !== "explore" &&
    params["page"] === undefined
  ) {
    const after = fixAfterText(wordsFor(), { code: String(a["code"]), params }, on);
    return {
      code: "sign_in_source",
      params: { site: params["site"], source },
      text:
        after === undefined
          ? say("report.signInSource", { label: label?.(a) ?? String(a["message"]) })
          : say("report.signInSourceThen", { label: label?.(a) ?? String(a["message"]), after }),
    };
  }
  return undefined;
};

/**
 * The update a core offers and how to take it, in lines: from the
 * app, or one step, as the contract's `updateHow` ranks them: the command
 * its package manager updates it with, run on the core's computer, after
 * Arroxy quits where the core says so, else moving Arroxy into
 * Applications there, else the download link.  `kind`
 * is the catalog the offer's `how` is in: the queue's or the hello's.
 * `intro: false` leaves out the sentence that says the version is out, for
 * lines under a notice that says so.  `portable`: of Windows' portable
 * version, which never updates itself: where its two ways stand, which are
 * the queue's actions, shown with their commands.
 */
export const updateLines = (
  u: Obj,
  kind: Extract<CodeKind, "update_how" | "handshake_update_how">,
  w: Words,
  intro = true,
  portable = false,
): ReadonlyArray<string> => {
  const how = u["how"] as Coded;
  const p = (how.params ?? {}) as Obj;
  const version = String(u["version"]);
  const shown = intro ? "yes" : "no";
  if (portable)
    return [
      say("report.updatePortable", { version, intro: shown, state: String(u["state"] ?? "") }),
    ];
  if (how.code === "steps" && typeof p["command"] === "string")
    return [
      say(p["quit"] === true ? "report.updateQuitRun" : "report.updateRun", {
        version,
        intro: shown,
      }),
      `  ${p["command"]}`,
    ];
  if (how.code === "steps" && p["move"] === true)
    return [say("report.updateMove", { version, intro: shown })];
  if (how.code === "steps" && typeof p["link"] === "string")
    return [say("report.updateDownload", { version, intro: shown, link: p["link"] })];
  return [say("report.updateOther", { version, intro: shown, how: w.code(kind, how) })];
};

/**
 * Whether only the Arroxy app carries out `a`: the core sends no call for
 * it, and a terminal can't show it; or its call, `play_file`'s, gives paths
 * for a player of the session that asks.  Every such action in the catalog is
 * the desktop app's (Restart to update, sign-ins in Explore); one another
 * client carries out would need the catalog to say whose it is.
 */
export const appOnly = (a: Obj) =>
  a["code"] === "play_file" ||
  (a["call"] === undefined && shownInTerminal(a) === undefined && reportCommand(a) === undefined);

// The command that does what a call does: an edit that sets
// one record's plain fields, unguarded by a revision, as that record's
// `set` with a flag per field (`arroxy device set d1 --active-profile
// work`), where `set` takes them all (`takes`, by record type), a setting's
// unsetting as `arroxy setting unset`, and any other, such as one that starts
// a download over, as `arroxy call`, the call whole.
export const callCommand = (call: Obj, takes: SetTakes) => {
  const batch = call["_tag"] === "edit" ? (call["batch"] as ReadonlyArray<Obj> | undefined) : [];
  const item = batch?.length === 1 ? batch[0] : undefined;
  const ref = item?.["ref"] as Obj | undefined;
  const patch = item?.["patch"] as Obj | undefined;
  const words = ref === undefined ? [] : refWords(ref);
  const plain = (v: unknown) =>
    typeof v === "string" || typeof v === "number" || typeof v === "boolean";
  if (
    ref?.["_tag"] === "setting" &&
    typeof ref["key"] === "string" &&
    item?.["revision"] === undefined &&
    call["atomic"] === undefined &&
    JSON.stringify(patch) === '{"value":null}'
  )
    return commandLine(["arroxy", "setting", "unset", ref["key"]]);
  if (
    ref !== undefined &&
    patch !== undefined &&
    item?.["revision"] === undefined &&
    call["atomic"] === undefined &&
    words.length === 1 &&
    Object.keys(patch).length > 0 &&
    Object.entries(patch).every(([k, v]) => plain(v) && takes(String(ref["_tag"])).has(k))
  )
    return commandLine([
      "arroxy",
      nounOf(String(ref["_tag"])),
      "set",
      ...words,
      ...Object.entries(patch).flatMap(([k, v]) => [`--${flagName(k)}`, String(v)]),
    ]);
  return commandLine(["arroxy", "call", String(call["_tag"]), jsonWord(withoutTag(call))]);
};
const withoutTag = (call: Obj) =>
  Object.fromEntries(Object.entries(call).filter(([k]) => k !== "_tag"));
