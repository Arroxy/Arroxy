// How the commands name records and report a write, shared by the
// commands built from the schema and those that answer questions.

import { Effect } from "effect";
import { WriteReport } from "@arroxy/contract/calls";
import { read } from "@arroxy/contract/decode";
import { commandLine, jsonWord, shellWord } from "@arroxy/os/commandLine";
import { namer, noNames } from "@arroxy/client/names";
import { fixAfterText } from "@arroxy/client/text";
import { emit, Exit, exitCodes } from "./out.ts";
import type { CodeKind, Coded } from "@arroxy/client/text";
import { say, wordsFor } from "./say.ts";
import { noticeLines, type Wording as Words, Wording } from "./words.ts";

import { flagName } from "./flags.ts";

type Obj = { readonly [k: string]: unknown };

// The noun on the command line: the record type in kebab case, as a
// command's words are (`profile-group`), but the contract's `add` record
// is a `request`, so that `add` stays the verb; its flags say so too
// (flags.ts, `flagName`; `entryFlagTable`, `answer`'s `--request`).
export const nounOf = (type: string) => (type === "add" ? "request" : type.replaceAll("_", "-"));
// A noun as a sentence says it, in the glossary's words: `profile group`
// for the command's `profile-group`.
export const wordsOf = (noun: string) => noun.replaceAll("-", " ");

// Each noun's line in the help, in a user's words; a record type a newer
// core adds shows the contract's own message.
export const nounHelp: { readonly [type: string]: string } = {
  task: "Your downloads: list, show, follow and act on them",
  add: "What you added: each request with its choices, subscriptions included",
  queue: "The download queue as a whole",
  entry: "The entries of a list, such as a playlist's videos",
  item: "What a site serves, such as a video or a track, and what Arroxy knows of it",
  result: "Your downloaded files, as the library records them",
  profile: "Saved sets of choices, such as quality and folder",
  profile_group: "The groups your profiles are sorted in, such as Video and For TVs",
  defaults: "Your default choices",
  setting: "Arroxy's settings",
  signin: "Your sign-ins at sites",
  site: "The profile each site's links get when you name none, such as `arroxy site set instagram --profile images`",
  device: "The devices paired with this Arroxy",
  diagnostics: "What to send when asking for help: versions, this computer and its tools' setups",
  feedback:
    "Send feedback to Arroxy's maintainers with no account, and see what a report carries. Arroxy's window asks for feedback now and then; the CLI never does",
  import:
    "After an earlier Arroxy: see what its settings and profiles would become here, and choose what comes over",
  rollback: "After an earlier Arroxy: the steps to go back to it from this install",
  notes: "What's new: what changed in this Arroxy and in each release since the one you last saw",
};

// An action's line in the help where its message, written for one record,
// says less than the command does, by type and code, in a user's words.
export const actionHelp: {
  readonly [type: string]: { readonly [code: string]: string };
} = {
  queue: {
    retry: "Retry every download that failed, except those removed at their site",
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
// A record a write named that the core has none of: the record itself
// (`of`), or, when a field of the patch named it (`path`; `of` is then the
// record written), that field and the kind its name ends in, such as
// `activeProfile`'s profile; a `place` names one of the written record's
// own kind, beside which it goes, by the key its params give.
const notFoundText = (s: {
  readonly path?: ReadonlyArray<unknown>;
  readonly of?: unknown;
  readonly params?: unknown;
}) => {
  const field = s.path?.at(-1);
  if (field === "place" && s.path![0] === "patch" && isRef(s.of)) {
    const key = (s.params as Obj | undefined)?.["key"];
    const noun = wordsOf(nounOf(String(s.of["_tag"])));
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
  if (isRef(s.of) && typeof s.of["where"] === "object" && s.of["where"] !== null) {
    // A set of records that vanished, named by their keys: the set's own
    // ref is a filter no person reads.
    const keys = (s.of["where"] as Obj)["ids"];
    return Array.isArray(keys) && keys.every((k) => typeof k === "string") && keys.length > 0
      ? say("report.notFoundRecord", {
          record: `${wordsOf(nounOf(String(s.of["_tag"])))} ${keys.map((k) => shellWord(k)).join(", ")}`,
        })
      : say("report.notFoundNone");
  }
  return isRef(s.of)
    ? say("report.notFoundRecord", { record: named(nounOf(String(s.of["_tag"])), s.of) })
    : say("report.notFoundNone");
};
// An item's key as the commands take it, `<site>/<id>`.
const isKey = (v: unknown): v is { readonly site: string; readonly id: string } =>
  typeof (v as Obj | null)?.["site"] === "string" && typeof (v as Obj)["id"] === "string";
const keyWord = (key: { readonly site: string; readonly id: string }) => `${key.site}/${key.id}`;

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
 * there (`entryRef`), an item's key `<site>/<id>`; none for a type's only
 * record.
 */
export const refWords = (ref: Obj): ReadonlyArray<string> => {
  const entry = ref["_tag"] === "entry" ? entryWords(ref) : undefined;
  if (entry !== undefined) return entry;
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

// A ref that names a set of records (`where`), not one.
const isSet = (ref: Obj) => typeof ref["where"] === "object" && ref["where"] !== null;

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

// A write's report: each ref's outcome, and the actions it offers (Undo)
// with the command that sends each.  A ref `refused` exits 1; one refused
// because its record changed since it was read, or its reach expired, says
// to read it again.
export const reportWrite = (json: unknown) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const { results, notices } = read(WriteReport, json);
    yield* emit("write", json, () =>
      results
        .map((r) => {
          // A create under a generated key names the record by the key it got.
          const ref = (r.created ?? r.ref) as Obj;
          const noun = nounOf(String(ref["_tag"]));
          const stale = r.skipped.some((s) => s.code === "changed_since" || s.code === "expired");
          return [
            // `refused` is the contract's word; a person reads what happened.
            say("report.outcome", {
              what: isSet(ref) ? setWords(String(ref["_tag"]), r.reach as Obj) : named(noun, ref),
              outcome: r.outcome,
            }),
            ...r.skipped.flatMap((s) => [
              `  ${say("report.skipped", { why: s.code === "not_found" ? notFoundText(s) : w.skip(s) })}`,
              ...nearestText(s.nearest as ReadonlyArray<Obj> | undefined, "    "),
            ]),
            ...(stale
              ? [
                  `  ${say("report.readAgain", {
                    command: isSet(ref) ? commandLine(["arroxy", noun, "list"]) : showOf(noun, ref),
                  })}`,
                ]
              : []),
            ...(r.skipped.some((s) => s.code === "size_unconfirmed")
              ? [`  ${say("report.startAnyway")}`]
              : []),
            ...noticesText(w, r.notices as ReadonlyArray<Obj>, "  "),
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
// An action as its words and the command that sends it, or where it is
// done when the core sends no call for it.
export const actionText = (w: Words, a: Obj) => {
  const action = w.code("action", a as Coded);
  if (a["call"] !== undefined)
    return say("report.actionRun", { action, command: callCommand(a["call"] as Obj) });
  return appOnly(a) ? say("report.actionInApp", { action }) : action;
};

/**
 * The notices a report carries, each with why and, under it, its actions
 * with the commands that send them; `indent` puts them under what they
 * are about.
 */
export const noticesText = (w: Words, notices: ReadonlyArray<Obj>, indent: string) =>
  notices
    .flatMap((n) => [
      ...noticeLines(w, n),
      ...((n["actions"] as ReadonlyArray<Obj> | undefined) ?? []).map(
        (a) => `  ${actionText(w, a)}`,
      ),
    ])
    .map((l) => `${indent}${l}`);

// An action the core sends no call for that a terminal still carries out
// by showing it: a folder on the core's machine, as its path, the command
// that reads what's new, and a tool's install command, which
// the person runs in a terminal on the core's computer, as is how to set
// a site to read a browser's sign-ins.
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
    const after = fixAfterText(wordsFor(), params, on);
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
 * lines under a notice that says so.
 */
export const updateLines = (
  u: Obj,
  kind: Extract<CodeKind, "update_how" | "handshake_update_how">,
  w: Words,
  intro = true,
): ReadonlyArray<string> => {
  const how = u["how"] as Coded;
  const p = (how.params ?? {}) as Obj;
  const version = String(u["version"]);
  const shown = intro ? "yes" : "no";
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
 * it, and a terminal can't show it.  Every such action in the catalog is
 * the desktop app's (Restart to update, sign-ins in Explore); one another
 * client carries out would need the catalog to say whose it is.
 */
export const appOnly = (a: Obj) => a["call"] === undefined && shownInTerminal(a) === undefined;

// The command that does what a call does: an edit that sets
// one record's plain fields, unguarded by a revision, as that record's
// `set` with a flag per field (`arroxy device set d1 --active-profile
// work`), a setting's unsetting as `arroxy setting unset`, and any other as
// `arroxy call`, the call whole.
export const callCommand = (call: Obj) => {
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
    Object.values(patch).every(plain)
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
