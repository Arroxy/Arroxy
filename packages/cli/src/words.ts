// What the CLI prints for what the core names by code (a notice, a hold, a
// failure, an action, …), for an enum's values the catalog names (a tool's
// state, a choice) and for the core's sites and tools: the client
// catalog's English, as every client words it, so a rewording or a
// translation there reaches the CLI too; the core's own message only for a
// code the catalog lacks, as a newer core sends (ARCHITECTURE.md,
// Contract and handshake, "Everything the core names is a code with parameters").
//
// One exception: an action command's `--help` keeps the schema's own words
// for the action (tree.ts, `helpOf`), since the catalog's are a button's
// label, which may only repeat the command's verb ("Remove"), and its
// `select`s need params no help has.

import { Context } from "effect";
import type { Field, TypeInfo } from "@arroxy/client/schema";
import type { Names, Namer } from "@arroxy/client/names";
import { namer, noNames, profileName } from "@arroxy/client/names";
import type { Imported } from "@arroxy/contract/codes";
import {
  type Coded,
  type CodeKind,
  type Translate,
  choiceValueText,
  settingHintText,
  settingValueText,
  codeKey,
  importedText,
  takesText,
  text,
  waitText,
  holdHelpText,
  failureHelpText,
  triedText,
  skipText,
  noticeWhy,
  leftOutText,
  type LeftOut,
} from "@arroxy/client/text";
import { formatBytes, formatSpeed } from "@arroxy/client/bytes";
import type { BytesKind } from "@arroxy/client/typedBytes";
import { fileFacts, type FileTask } from "@arroxy/client/file";
import {
  formatDateTime,
  formatLeft,
  formatPercent,
  formatDue,
  formatRelative,
  formatTime,
  timeParams,
} from "@arroxy/client/format";
import { folderStanding } from "@arroxy/client/ownFolder";
import {
  bytesText,
  queueLineText,
  sleepWaitsText,
  type Status,
  statusOf,
  statusText,
  troubleStatus,
} from "@arroxy/client/status";
import { codecWords, fileTypeWords, leadOf, leadWords } from "@arroxy/client/formats";
import { answerTyped, flagHint, flagName } from "./flags.ts";
import { language, say, wordsFor } from "./say.ts";
import { lengthText } from "@arroxy/client/length";

type Obj = { readonly [k: string]: unknown };

export type Wording = {
  /** A coded thing's words, naming a `site`, `tool` or `engine` param as `name` does. */
  readonly code: (kind: CodeKind, c: Coded) => string;
  /** What a list left out, in one line (`leftOutText`). */
  readonly leftOut: (left: LeftOut) => string;
  /** Why a write or an add skipped something (`skipText`): an input left out says its reason. */
  readonly skip: (s: {
    readonly code: string;
    readonly message?: string;
    readonly params?: unknown;
  }) => string;
  /** What a field takes, as alternatives (`takesText`); none when the core named none. */
  readonly takes: (expected: ReadonlyArray<Coded> | undefined) => string | undefined;
  /** One value of an enum the catalog names (`value.<enumId>.<value>`), else `fallback`, else the value. */
  readonly value: (enumId: string, value: string, fallback?: string) => string;
  /**
   * A task's one status line as the window says it, from its state, steps and
   * wait; none for a record this catalog can't read, as a newer core's.
   */
  readonly status: (task: Obj) => string | undefined;
  /**
   * A trouble's line (`troubleStatus`) over `count` tasks, in the words of
   * `one` of them, with when the soonest lifts and the reason they share.
   */
  readonly trouble: (
    one: Obj,
    until: string | undefined,
    count: number,
    why: string | undefined,
  ) => string | undefined;
  /**
   * The queue's one line as the window's tray says it, from its want and
   * counts; `fallback`, the core's message, for a record this catalog can't
   * read.
   */
  readonly queue: (queue: Obj, fallback: string) => string;
  /**
   * The queue's one figure from its record's `progress`, as the window's
   * sidebar says it: the downloads' sizes, how far the work is (its `share`,
   * else the sizes' ratio) and how long is left, then how many downloads it
   * leaves out for their sizes (the record's `unsized`); or that the sizes
   * aren't known yet.
   */
  readonly figure: (progress: Obj, unsized?: number) => string;
  /** A setting by the name every client gives it, else `fallback`, the core's message. */
  readonly setting: (key: string, fallback: string) => string;
  /** A setting's value in the words Settings shows it in, where it shows words (`settingValueText`). */
  readonly settingValue: (key: string, value: unknown) => string | undefined;
  /** The line Settings shows under a setting record's name, if any (`settingHintText`). */
  readonly settingHint: (r: Obj) => string | undefined;
  /**
   * One value a choice offers, in the catalog's words, else the core's
   * `message`; one that names languages by their names (`choiceValueText`).
   */
  readonly option: (choice: string, value: unknown, message: string) => string;
  /**
   * A format the formats prompt offers in a few words, from what its option's
   * `detail` says of it: a picture's size, frame rate and codec or a
   * sound's codec and bitrate, else its file type, else `message`.
   */
  readonly format: (detail: Obj, message: string) => string;
  /**
   * The value of a choice, or of a setting by its key, that holds a time (the
   * contract's `Offset` or `Pause`) or a size (its `Bytes`), its parts by
   * their flags' names: a time as its flag takes it (`from 1:30; to 2:00`), a
   * size with its bytes beside it (`min 1.5 GB (1500000000)`), and any other
   * number as it is (`at-once 2; pause 0:05`); undefined for any other value.
   */
  readonly measures: (key: string, value: unknown) => string | undefined;
  /** What the file a task's link leads straight to is (`fileFacts`), in one line; none for any other download. */
  readonly file: (task: Obj) => string | undefined;
  /** How a folder of the person's own stands (`folderStanding`), a few words each. */
  readonly folder: (folder: Obj) => ReadonlyArray<string>;
  /** The core's sites and tools, catalog first. */
  readonly name: Namer;
  /** The import from old Arroxy's report, one line each (`importedText`). */
  readonly imported: (report: typeof Imported.strict.Type) => ReadonlyArray<string>;
  /** How a person types a choice: its flag, or its parts' flags. */
  readonly flag: (choice: string) => string;
  /** The fields each record type's `set` takes, so a command shown is one that runs. */
  readonly setTakes: SetTakes;
  /** What a value typed for a choice sends, read as its flag reads it on `add` (`answerTyped`). */
  readonly typed: (choice: string, text: string) => unknown;
  /** Why a task isn't moving, from its state's `wait` (`waitText`). */
  readonly wait: (wait: TaskWait) => string;
  /** That Sleep when done is on and what it waits for, from the queue's record (`sleepWaitsText`). */
  readonly sleepWaits: (queue: Obj) => string | undefined;
  /** What the person can do about a hold, and what follows (`holdHelpText`). */
  readonly waitHelp: (wait: TaskWait) => string | undefined;
  /** What a failure says under its sentence, where it has such words (`failureHelpText`). */
  readonly failureHelp: (failure: Coded) => string | undefined;
  /** What Arroxy tried, a line for each downloader's turn a hold's or failure's params carry (`triedText`). */
  readonly tried: (reason: Coded) => ReadonlyArray<string>;
};

/** The fields `arroxy <noun> set` has a flag for, by the noun's record type; none for one with no `set`. */
export type SetTakes = (type: string) => ReadonlySet<string>;
/** What the `set` of each of `types` takes: the fields its records' spec has. */
export const setTakesOf =
  (types: ReadonlyArray<TypeInfo>): SetTakes =>
  (type) =>
    new Set(
      types
        .filter((t) => t.type === type)
        .flatMap((t) => t.variants.flatMap((v) => v.spec.map((f) => f.key))),
    );

// The field the setting `key` holds its value in, which `setting set` has the flags of.
const settingField = (types: ReadonlyArray<TypeInfo>, key: string): Field | undefined =>
  types
    .find((t) => t.type === "setting")
    ?.variants.find((v) => v.ref.some((f) => f.words.includes(key)))
    ?.spec.find((f) => f.key === "value");

/** A task state's `wait`, as the CLI reads it off the wire. */
export type TaskWait = Obj & {
  readonly _tag: string;
  readonly message: string;
  readonly hold?: Coded;
};

/** A size or a speed in words, with its bytes, which its flag takes too, beside it. */
export const measureText = (kind: BytesKind, n: number): string =>
  `${kind === "size" ? formatBytes(language(), n) : formatSpeed(language(), n)} (${n})`;

/** The wording of one core, whose schema served `names`, `choices` and `types`. */
export const wordingOf = (
  names: Names,
  choices: ReadonlyArray<Field> = [],
  types: ReadonlyArray<TypeInfo> = [],
): Wording => {
  // Looked up at each use, so what `inEnglish` asks for reaches every word.
  const en: Translate = (key, values) => wordsFor()(key, values);
  // Built at each use, as `en` is, so a language or a list is worded in the
  // language the words around it are.
  // It knows no home folder, so every path stays whole: a script reads these
  // lines, and a pasted path in quotes, or in Windows' cmd, opens nothing with a ~.
  const { home: _, ...whole } = names;
  const named = (): Namer => namer(en, whole, language());
  // A status as the window words it, in this terminal's language; none for
  // a record shaped as no client here knows.
  const line = (status: () => Status) => {
    const lang = language();
    const now = Date.now();
    try {
      const words = statusText(
        {
          t: en,
          has: (key, values) => en(key, { ...values, defaultValue: "" }) !== "",
          bytes: (n) => formatBytes(lang, n),
          relative: (iso) => formatRelative(lang, iso, now),
          due: (iso) => formatDue(lang, iso, now),
          left: (iso) => formatLeft(lang, iso, now),
          percent: (ratio) => formatPercent(lang, ratio),
          timeOfDay: (iso) => formatTime(lang, iso, Date.parse(iso)),
          dateTime: (iso) => formatDateTime(lang, iso),
          code: (kind, c) =>
            text(en, kind, c, timeParams(language(), Date.now(), c.params), named()),
        },
        status(),
        "relative",
      );
      return words === "" ? undefined : words;
    } catch {
      return undefined;
    }
  };
  return {
    code: (kind, c) => text(en, kind, c, timeParams(language(), Date.now(), c.params), named()),
    leftOut: (left) => leftOutText(en, left, named()),
    folder: (f) =>
      folderStanding(en, f as unknown as Parameters<typeof folderStanding>[1], (iso) =>
        formatTime(language(), iso, Date.now()),
      ).map((x) => x.text),
    skip: (s) => skipText(en, s, named()),
    file: (task) =>
      fileFacts(
        { t: en, bytes: (n) => formatBytes(language(), n) },
        task as unknown as FileTask,
      )?.join(" · "),
    takes: (expected) => takesText(en, expected, named()),
    value: (enumId, value, fallback) =>
      en(codeKey("value", `${enumId}.${value}`), { defaultValue: fallback ?? value }),
    setting: (key, fallback) => en(codeKey("setting", key), { defaultValue: fallback }),
    settingValue: (key, value) => settingValueText(en, language(), key, value),
    settingHint: (r) => settingHintText(en, r as Parameters<typeof settingHintText>[1]),
    queue: (queue, fallback) => {
      try {
        return queueLineText(en, queue as Parameters<typeof queueLineText>[1], fallback);
      } catch {
        // A record shaped as no client here knows.
        return fallback;
      }
    },
    figure: (p, unsized) => {
      const lang = language();
      const { done, total, share, eta } = p;
      const left = typeof eta === "string" ? formatLeft(lang, eta, Date.now()) : undefined;
      if (typeof done !== "number" || typeof total !== "number" || total <= 0)
        return say("tree.figureUnknown");
      // Floored, as the tray's percent is: a merge still running is never read as finished.
      const ratio =
        Math.floor(
          100 * Math.min(1, Math.max(0, typeof share === "number" ? share : done / total)),
        ) / 100;
      return [
        en("code.status.fetchingNoRate", {
          done: formatBytes(lang, done),
          total: bytesText(
            { t: en, bytes: (n) => formatBytes(lang, n) },
            total,
            p["estimate"] === true,
          ),
          defaultValue: "",
        }),
        formatPercent(lang, ratio),
        left === undefined ? "" : en("code.status.timeLeft", { left, defaultValue: "" }),
        unsized !== undefined && unsized > 0 ? say("tree.figureUnsized", { count: unsized }) : "",
      ]
        .filter((part) => part !== "")
        .join(" · ");
    },
    status: (task) => line(() => statusOf(task as Parameters<typeof statusOf>[0])),
    trouble: (one, until, count, why) =>
      line(() => troubleStatus(one as Parameters<typeof statusOf>[0], until, count, why)),
    option: (choice, value, message) => choiceValueText(en, choice, value, message, language()),
    format: (detail, message) => {
      const container = fileTypeWords(
        typeof detail["container"] === "string" ? detail["container"] : undefined,
      );
      const fps = typeof detail["frameRate"] === "number" ? detail["frameRate"] : 0;
      const lead = leadWords(
        en,
        leadOf(detail as Parameters<typeof leadOf>[0]),
        container ?? message,
      );
      // As the window's card says it: a picture's frame rate above 30, a
      // muxed format's sound codec, and the file type after the rest.
      const muxed =
        typeof detail["videoCodec"] === "string" && typeof detail["audioCodec"] === "string"
          ? codecWords(en, "audio", detail["audioCodec"])
          : undefined;
      return [
        lead,
        fps > 30
          ? choiceValueText(en, "quality.frameRate", Math.round(fps), `${Math.round(fps)} fps`)
          : undefined,
        muxed,
        lead === container ? undefined : container,
      ]
        .filter((x) => x !== undefined)
        .join(" ");
    },
    measures: (key, value) => {
      const f = choices.find((c) => c.key === key) ?? settingField(types, key);
      if (f === undefined) return undefined;
      const measured = (of: Field | undefined, v: unknown) =>
        typeof v !== "number"
          ? undefined
          : of?.length === true
            ? lengthText(v)
            : of?.bytes === undefined
              ? undefined
              : measureText(of.bytes, v);
      const whole = measured(f, value);
      if (whole !== undefined) return whole;
      if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
      const said = Object.entries(value as Obj).map(
        ([k, v]) =>
          [
            flagName(k),
            measured(
              f.parts?.find((p) => p.key === k),
              v,
            ),
            v,
          ] as const,
      );
      return said.some(([, m]) => m !== undefined) &&
        said.every(([, m, v]) => m !== undefined || typeof v === "number")
        ? said.map(([k, m, v]) => `${k} ${m ?? String(v)}`).join("; ")
        : undefined;
    },
    get name() {
      return named();
    },
    imported: (report) => importedText(en, language(), report, named()),
    flag: (choice) => flagHint(choices, choice),
    setTakes: setTakesOf(types),
    typed: (choice, text) => answerTyped(choices, choice, text),
    sleepWaits: (queue) =>
      sleepWaitsText(en, queue as unknown as Parameters<typeof sleepWaitsText>[1]) || undefined,
    wait: (wait) =>
      waitText(en, wait, named(), timeParams(language(), Date.now(), wait.hold?.params)),
    waitHelp: (wait) =>
      wait.hold === undefined ? undefined : holdHelpText(en, wait.hold, named()),
    failureHelp: (failure) => failureHelpText(en, failure, named()),
    tried: (reason) => triedText(en, reason, named()),
  };
};

/** The wording before any schema is read: a site or tool reads as its key. */
export const plainWording: Wording = wordingOf(noNames);

/** The name the core gives a task, which every client shows for it; none when the record carries none or an empty one. */
const taskTitle = (t: Obj): string | undefined =>
  typeof t["name"] === "string" && t["name"] !== "" ? t["name"] : undefined;

/** An input of a request as the person gave it: its link, a search's words, its file's path, or the result it remakes. */
export const inputText = (input: Obj, { name }: Pick<Wording, "name">): string =>
  input["_tag"] === "link"
    ? String(input["url"])
    : input["_tag"] === "search"
      ? String(input["words"])
      : input["_tag"] === "file"
        ? name.ownPath(String(input["path"]))
        : input["_tag"] === "result"
          ? say("words.resultInput", { id: String(input["id"]) })
          : JSON.stringify(input);

// A request by what was added, how many downloads it made and when, which
// tell one from another: the core's message only counts its tasks.  None
// for a record shaped as no client here knows.
const requestName = (r: Obj, w: Wording): string | undefined => {
  const inputs = (r["spec"] as Obj | undefined)?.["inputs"];
  const at = (r["added"] as Obj | undefined)?.["at"];
  const groups = r["tasks"];
  if (!Array.isArray(inputs) || inputs.length === 0 || typeof at !== "string") return undefined;
  if (!Array.isArray(groups)) return undefined;
  return say("words.request", {
    input: inputText(inputs[0] as Obj, w),
    more: inputs.length - 1,
    count: (groups as ReadonlyArray<Obj>).reduce(
      (n, g) => n + (typeof g["count"] === "number" ? g["count"] : 0),
      0,
    ),
    at: formatDateTime(language(), at),
  });
};

/**
 * A record's name as every client words it: a profile or a starting
 * group by the name its user gave it, else by the catalog's words for the
 * one Arroxy ships, else by the core's message, which is its English name;
 * a task by its title and status, a request by what was added, how many
 * downloads it made and when; any other record by the core's message.
 */
export const recordName = (r: Obj, w: Wording = plainWording): string => {
  if (r["_tag"] === "add") return requestName(r, w) ?? String(r["message"]);
  if (r["_tag"] === "task") {
    // The core's message names the task itself; a status worded here doesn't.
    const status = w.status(r);
    if (status === undefined) return String(r["message"]);
    const title = taskTitle(r);
    return title === undefined ? status : `${title}: ${status}`;
  }
  if (r["_tag"] === "queue") return w.queue(r, String(r["message"]));
  if (r["_tag"] === "setting") {
    const key = (r["ref"] as Obj | undefined)?.["key"];
    return typeof key === "string" ? w.setting(key, String(r["message"])) : String(r["message"]);
  }
  if (r["_tag"] === "profile") return profileName(r, (key, values) => wordsFor()(key, values));
  if (r["_tag"] === "site_page") return pageHeadLines(r).name;
  const spec = r["spec"] as Obj | undefined;
  if (typeof spec?.["name"] === "string" && spec["name"] !== "") return spec["name"];
  const shipped =
    r["_tag"] === "profile_group" && typeof r["starting"] === "string"
      ? w.value("StartingGroupCode", r["starting"], String(r["message"]))
      : undefined;
  return shipped ?? String(r["message"]);
};

/** A length in milliseconds in whole seconds, as a row shows it; none for none or under half a second. */
export const rowLength = (ms: unknown): string | undefined =>
  typeof ms === "number" && ms >= 500 ? lengthText(Math.round(ms / 1000) * 1000) : undefined;

const siteText = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);

/** A site page's row, a record or one of a page's first rows, as `siteRecordLine` says it. */
export const pageRowLine = (r: Obj): string => {
  const length = r["length"];
  const about = [
    siteText((r["channel"] as Obj | undefined)?.["name"]),
    typeof length === "number" ? lengthText(Math.round(length) * 1000) : undefined,
    siteText(r["published"]),
  ].filter((x) => x !== undefined);
  return `${String(r["link"])}  ${String(r["title"])}${about.length === 0 ? "" : `  (${about.join(", ")})`}`;
};

/**
 * A site page by what its header shows, as `show` prints it, never the
 * record's message: its title, a search by its words, else its address;
 * then, under it, what the site shows of who made it and when.
 */
export const pageHeadLines = (r: Obj): { readonly name: string; readonly about?: string } => {
  const h = r["header"] as Obj | undefined;
  const name =
    siteText(h?.["title"]) ??
    (typeof h?.["words"] === "string" ? `"${h["words"]}"` : undefined) ??
    String(r["canonical"] ?? (r["ref"] as Obj | undefined)?.["address"] ?? "");
  const about = [
    siteText(h?.["handle"]),
    siteText((h?.["owner"] as Obj | undefined)?.["name"]),
    siteText((h?.["channel"] as Obj | undefined)?.["name"]),
    siteText(h?.["published"]),
    siteText(h?.["updated"]),
  ].filter((x) => x !== undefined);
  return about.length === 0 ? { name } : { name, about: about.join(", ") };
};

/**
 * A record read from a site as its line in a list: a page's row by its
 * link, then its title and, as far as the site shows them, its channel,
 * length and when it was published; a comment by its author, when it was
 * written and its text.  Each word is the site's: the record's message
 * names only its kind.  Undefined for any other record.
 */
export const siteRecordLine = (r: Obj): string | undefined => {
  if (r["_tag"] === "site_page_row") return pageRowLine(r);
  if (r["_tag"] === "site_comment") {
    const who = [
      siteText((r["author"] as Obj | undefined)?.["name"]),
      siteText(r["published"]),
    ].filter((x) => x !== undefined);
    return who.length === 0 ? String(r["text"]) : `${who.join(", ")}: ${String(r["text"])}`;
  }
  return undefined;
};

/**
 * Why a read from a site gave no records, or stopped short of the next
 * page (contract `SitePageProblem`), in the words the window's bar says it:
 * a page gone in the site's own words, a hold in its status words.
 */
export const pageProblemText = (problem: Obj, w: Wording): string => {
  const tag = problem["_tag"];
  if (tag === "gone")
    return problem["private"] === true
      ? say("words.pagePrivate")
      : say("words.pageGone", { text: String(problem["text"]) });
  if (tag === "held") return w.code("hold", problem["hold"] as Coded);
  if (tag === "empty") return say("words.pageEmpty");
  if (tag === "route") return say("words.pageRoute");
  if (tag === "comments_off") return say("words.commentsOff");
  return say("words.pageUnreadable");
};

/**
 * A sign-in's line in `signin list`, in the words Sites uses for its row:
 * the site, then why it is listed, which the core decides (signins.ts,
 * `holds`): its sign-in's state, the source and use it has of its own, and
 * `profile`, the profile of its own its site record holds. A site no
 * cookie signs in (no `modes`) says only its profile.
 */
export const signInLine = (r: Obj, profile: string | undefined, w: Wording): string => {
  const site = w.name.site(String((r["ref"] as Obj | undefined)?.["site"] ?? ""));
  const spec = (r["spec"] as Obj | undefined) ?? {};
  const takes = Array.isArray(r["modes"]) && r["modes"].length > 0;
  const mode = (m: string) => w.option("sign_in_mode", m, m);
  const state = !takes
    ? undefined
    : r["state"] === "signed_in"
      ? say(r["maybeVisit"] === true ? "signin.maybeVisit" : "signin.signedIn", {
          when:
            typeof r["changed"] === "string"
              ? formatRelative(language(), r["changed"], Date.now())
              : "",
          source: mode(typeof r["source"] === "string" ? r["source"] : "auto"),
        })
      : r["state"] === "expired"
        ? say("signin.expired", { site })
        : say("signin.notSignedIn");
  const own = [
    typeof spec["mode"] !== "string" || !takes
      ? undefined
      : spec["mode"] === "off"
        ? mode("off")
        : say("signin.ownSource", { source: mode(spec["mode"]) }),
    typeof spec["use"] !== "string" || !takes
      ? undefined
      : say("signin.ownUse", { use: spec["use"] }),
    profile === undefined ? undefined : say("signin.profile", { profile: w.name.profile(profile) }),
  ].filter((t) => t !== undefined);
  const why = [state, ...own].filter((t) => t !== undefined).join(" · ");
  // An expired sign-in's words name the site themselves.
  return why === "" ? site : r["state"] === "expired" && takes ? why : `${site}: ${why}`;
};

/**
 * The wording a command prints with: its core's, which `main.ts` provides
 * once it has read the schema; else, as for `daemon` commands, which run
 * before any schema, `plainWording`.
 */
export const Wording = Context.Reference<Wording>("arroxy/cli/Wording", {
  defaultValue: () => plainWording,
});

/**
 * The command that sends an action a record offers, as `show` writes it,
 * which `main.ts` provides from the core's schema beside `Wording`; none
 * before any schema is read, as for `daemon` commands.
 */
export const Offered = Context.Reference<((record: Obj, action: Obj) => string) | undefined>(
  "arroxy/cli/Offered",
  { defaultValue: () => undefined },
);

/**
 * A record in one line, as a list's row says it after its ref: its name,
 * and a setting's value; `main.ts` provides the commands' own, which word a
 * setting's value, else its name alone.
 */
export const Headline = Context.Reference<(record: Obj, w: Wording) => string>(
  "arroxy/cli/Headline",
  { defaultValue: () => (record, w) => recordName(record, w) },
);

/**
 * What a write changed in a record, as `show` prints those fields, by the
 * paths its report names in the record's spec; `main.ts` provides the
 * commands' own, none before any schema is read.
 */
export const ChangedLines = Context.Reference<
  (
    record: Obj,
    changed: ReadonlyArray<ReadonlyArray<string | number>>,
    w: Wording,
  ) => ReadonlyArray<string>
>("arroxy/cli/ChangedLines", { defaultValue: () => () => [] });

/**
 * A notice as its lines: its words, marked when only a person gets past it
 * then why it happened, which its message doesn't say, under it:
 * its `reason` param, in the words of the tool that read it, or a coded
 * reason (a failure or hold that stopped it) in the catalog's, else what the
 * tool that met it said (`said`), in its own words.
 */
export const noticeLines = (w: Wording, notice: Obj): ReadonlyArray<string> => {
  const text = say("words.notice", {
    words: w.code("notice", notice as Coded),
    needsPerson: notice["needsPerson"] === true,
  });
  const why = reasonWords(w, notice);
  if (why === undefined) return [text];
  // A proxy found is no reason, but what its action is about.
  const found = noticeWhy(notice);
  return found !== undefined && "kind" in found && found.kind === "hold_help"
    ? [text, `  ${why}`]
    : [text, `  ${say("words.why", { reason: why })}`];
};
export const reasonWords = (w: Wording, notice: Obj): string | undefined => {
  const reason = (notice["params"] as Obj | undefined)?.["reason"];
  if (typeof reason === "string") return reason;
  const why = noticeWhy(notice);
  if (why === undefined) return undefined;
  return "said" in why ? why.said : w.code(why.kind, why.reason);
};
