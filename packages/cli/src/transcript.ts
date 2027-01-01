// `arroxy transcript <download>`: what a finished download says, its
// paragraphs each led by its time, as the window's Transcript tab reads it;
// `--get` asks the site for it first, `--from-sound` has Arroxy make it and
// `--translate` translate it, `--save` writes it as a file beside the download's
// own and `--note` into the person's notes.  A file of the person's own, in a
// folder of theirs or opened with `arroxy open`, reads the same way.  It composes
// the result's calls and holds no rule of its own: which transcripts there are,
// what a file holds and which words match are the core's.

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { lengthTyped } from "@arroxy/client/length";
import { read } from "@arroxy/contract/decode";
import type { SchemaView } from "@arroxy/client/schema";
import { TranscriptFormat } from "@arroxy/contract/refs";
import { WriteReport } from "@arroxy/contract/calls";
import { commandLine } from "@arroxy/os/commandLine";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, exitCodes, Json, stderr } from "./out.ts";
import {
  absentText,
  inLanguageText,
  namingTranslator,
  noticesText,
  reportWrite,
  sendTexts,
} from "./report.ts";
import { say } from "./say.ts";
import { passageLine, transcriptLines } from "./transcripts.ts";
import { usage, usageSay } from "./values.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };

// How many paragraphs a call asks for: a whole talk takes a few.
const PAGE = 200;

export const unknown = (noun: string, absent: Obj) =>
  Effect.andThen(
    emit("record", absent, () => absentText(noun, absent, true)),
    Effect.fail(new Exit({ code: exitCodes.failed })),
  );

const recordNamed = (noun: string, ref: Obj) =>
  Effect.gen(function* () {
    const record = (yield* (yield* Core).call("get", { ref })) as Obj;
    return record["_tag"] === "absent" ? yield* unknown(noun, record) : record;
  });
const downloadOf = (word: string) => recordNamed("task", { _tag: "task", id: word });
const resultMade = (word: string, task: Obj) =>
  Effect.gen(function* () {
    const ref = (task["result"] as Obj | undefined)?.["ref"] as Obj | undefined;
    return ref ?? (yield* usageSay("transcript.notDone", { download: word }));
  });

// The result a word names: a result's own ref, or a download's, by the
// result it made or was found to have.
export const resultOf = (word: string) =>
  Effect.gen(function* () {
    if (word.startsWith("r_")) return { _tag: "result", id: word };
    return yield* resultMade(word, yield* downloadOf(word));
  });

// A list says nothing itself: the commands that act on all it holds, of those
// the core serves, by the noun and the flag with its value that name those.
const ofList = (
  view: SchemaView,
  word: string,
  noun: "task" | "item",
  held: readonly [flag: string, value: string],
) =>
  usage(() => {
    const command = (verb: string) => commandLine(["arroxy", noun, verb, ...held]);
    const offers = (code: string) =>
      view.types.some((t) => t.type === noun && t.actions.some((a) => a.code === code));
    return [
      say("transcript.ofList", { download: word, command: command("list") }),
      ...(offers("make_text")
        ? [say("transcript.makeAll", { command: command("make-text") })]
        : []),
      ...(offers("translate_text")
        ? [
            say("transcript.translateAll", {
              command: `${command("translate-text")} --language <language>`,
            }),
          ]
        : []),
    ].join("\n");
  });

/**
 * The file a word names: a result, one of the person's own by its id, a
 * finished download's result, or the one video or sound file of a thing, as
 * `arroxy library list` shows it.
 */
export const fileOf = (view: SchemaView, word: string) =>
  Effect.gen(function* () {
    if (word.startsWith("f_")) return { _tag: "found_file", id: word };
    if (word.startsWith("r_")) return { _tag: "result", id: word };
    const slash = word.indexOf("/");
    if (slash <= 0) {
      const task = yield* downloadOf(word);
      return (task["summary"] as Obj | undefined)?.["list"] === undefined
        ? yield* resultMade(word, task)
        : yield* ofList(view, word, "task", ["--under", word]);
    }
    const key = { site: word.slice(0, slash), id: word.slice(slash + 1) };
    const thing = yield* recordNamed("item", { _tag: "item", ...key });
    if (thing["list"] !== undefined) return yield* ofList(view, word, "item", ["--list", word]);
    const files = [
      ...((thing["results"] ?? []) as ReadonlyArray<Obj>).flatMap((g) =>
        g["kind"] === "video" || g["kind"] === "audio" ? (g["results"] as ReadonlyArray<Obj>) : [],
      ),
      ...((thing["found"] ?? []) as ReadonlyArray<Obj>).map((f) => f["ref"] as Obj),
    ];
    return files.length === 1
      ? files[0]!
      : yield* usageSay("transcript.whichFile", {
          command: commandLine(["arroxy", "library", "show", word]),
        });
  });

/**
 * That file's record; one of the person's own is told by its thing's, whose
 * `found` has it, and whose own actions have those that act on that file.
 */
export const recordOf = (ref: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    if (ref["_tag"] !== "found_file") return (yield* core.call("get", { ref })) as Obj;
    const page = (yield* core.call("find", {
      of: { _tag: "item", where: { found: [ref["id"]] } },
    })) as Obj;
    const item = ((page["records"] ?? []) as ReadonlyArray<Obj>)[0];
    const file = ((item?.["found"] ?? []) as ReadonlyArray<Obj>).find(
      (f) => (f["ref"] as Obj)["id"] === ref["id"],
    );
    return file === undefined
      ? ({ _tag: "absent", ref } as Obj)
      : ({
          ...file,
          _tag: "found_file",
          actions: [...actionsOf(file), ...actionsOf(item!).filter((a) => actsOn(a, ref))],
          makingText: workOf(item!, ref),
        } as Obj);
  });
const actionsOf = (record: Obj) => (record["actions"] ?? []) as ReadonlyArray<Obj>;
const actsOn = (action: Obj, ref: Obj) =>
  (
    ((action["call"] as Obj | undefined)?.["batch"] ?? []) as ReadonlyArray<{ readonly ref?: Obj }>
  ).some((b) => b.ref?.["id"] === ref["id"]);
const workOf = (item: Obj, ref: Obj) =>
  ((item["makingText"] ?? []) as ReadonlyArray<Obj>)
    .filter((x) => (x["of"] as Obj)["id"] === ref["id"])
    .map((x) => x["work"]);

export const offered = (record: Obj, code: string) =>
  actionsOf(record).some((a) => a["code"] === code);
const primary = (tag: unknown) => String(tag).toLowerCase().split("-")[0];

// Each format as a flag's word: `timed-text`.
const formats = TranscriptFormat.strict.literals.map((f) => [f.replaceAll("_", "-"), f] as const);

const time = (name: "from" | "to", typed: Option.Option<string>) =>
  Effect.gen(function* () {
    if (Option.isNone(typed)) return {};
    const t = lengthTyped(typed.value);
    return t.ok && t.value !== undefined
      ? { [name]: t.value }
      : yield* usageSay("transcript.badTime", { flag: `--${name}`, given: typed.value });
  });

// What Arroxy makes, translates and adds to the person's notes, for a core that does it (`makingFlags`).
interface Making {
  readonly fromSound?: boolean;
  readonly spoken?: Option.Option<string>;
  readonly translate?: Option.Option<string>;
  readonly again?: boolean;
  readonly both?: boolean;
  readonly note?: boolean;
  readonly yes?: boolean;
}
const flagOf = (flag: Option.Option<string> | undefined) =>
  flag === undefined ? undefined : Option.getOrUndefined(flag);
const makingFlags = (view: SchemaView) => {
  const offers = (code: string) =>
    view.types.some((t) => t.type === "result" && t.actions.some((a) => a.code === code));
  return {
    ...(offers("text_from_sound")
      ? {
          fromSound: Flag.Boolean("from-sound").pipe(
            Flag.withDescription("Make it from the sound first, on this computer; takes minutes"),
            Flag.withDefault(false),
          ),
          spoken: Flag.String("spoken").pipe(
            Flag.withDescription(
              "With --from-sound or --translate: the language spoken in it, such as uk; one made from the sound in another is made again",
            ),
            Flag.optional,
          ),
          yes: Flag.Boolean("yes").pipe(
            Flag.withDescription(
              "With --from-sound or --translate: don't ask first, however many hours of sound it is",
            ),
            Flag.withDefault(false),
          ),
        }
      : {}),
    ...(offers("save_note")
      ? {
          note: Flag.Boolean("note").pipe(
            Flag.withDescription(
              "Add it to your notes, in the folder arroxy setting set notes_folder names; with --from or --to, what is said there as one quote",
            ),
            Flag.withDefault(false),
          ),
        }
      : {}),
    ...(offers("translate_text")
      ? {
          translate: Flag.String("translate").pipe(
            Flag.withDescription(
              "Translate it into this language first, such as de, and read that",
            ),
            Flag.optional,
          ),
          again: Flag.Boolean("again").pipe(
            Flag.withDescription(
              "With --translate: translate it anew, in place of the translation there is",
            ),
            Flag.withDefault(false),
          ),
          both: Flag.Boolean("both").pipe(
            Flag.withDescription(
              "With --translate and --save or --note: what was said too, its translation under it",
            ),
            Flag.withDefault(false),
          ),
        }
      : {}),
    // Read as `Making`, since which of them there are is the core's to say.
  } as {};
};

// The command that answers which language is spoken, with the one Arroxy guesses, for the work that asks.
const sayLanguage = (ref: Obj, work: Obj, making: ReadonlyArray<string>) =>
  say("transcript.sayLanguage", {
    command: commandLine([
      "arroxy",
      "transcript",
      String(ref["id"]),
      ...making,
      "--spoken",
      String(work["guess"] ?? "en"),
    ]),
  });
const asksLanguage = (record: Obj) =>
  ((record["makingText"] ?? []) as ReadonlyArray<Obj>).find(
    (w) => w["state"] === "language_needed",
  );

/**
 * Has `patch` done to the text of `ref`'s file and waits for it: the file's
 * record as it is then, or an exit where it was refused, waits for its
 * language or ended without its text.  `yes`: to however much it is.
 */
const made = (
  ref: Obj,
  patch: { readonly [intent: string]: Obj },
  yes: boolean,
  does: string,
  to?: string,
  spoken?: string,
) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const send = (asked: typeof patch) =>
      Effect.gen(function* () {
        const report = yield* sendTexts((size) => {
          const textsOk = size ?? (yes ? true : undefined);
          const agreed = Object.entries(asked).map(
            ([k, v]) => [k, textsOk === undefined ? v : { ...v, textsOk }] as const,
          );
          const payload = { batch: [{ ref, patch: Object.fromEntries(agreed) }] };
          return Effect.flatMap(
            "translate" in asked ? namingTranslator(payload) : Effect.succeed(payload),
            (p) => core.call("edit", p),
          );
        });
        const [did] = read(WriteReport, report).results;
        if (did?.outcome === "refused") {
          yield* reportWrite(report);
          return yield* new Exit({ code: exitCodes.failed });
        }
        const there = did?.skipped.flatMap((s) => inLanguageText(s) ?? [])[0];
        yield* stderr(there ?? say("transcript.making", { does }));
        yield* core.call("wait", { ref });
        const now = yield* recordOf(ref);
        const works = (now["makingText"] ?? []) as ReadonlyArray<Obj>;
        const work = works.find((w) => w["does"] === does && (to === undefined || w["to"] === to));
        // A translation only waits its turn while the transcript it is made of asks.
        return [now, work && (asksLanguage(now) ?? work)] as const;
      });
    let [record, left] = yield* send(patch);
    // Where nobody says which language a text is in, what `--spoken` names answers it.
    if (to !== undefined && spoken !== undefined && left?.["state"] === "language_needed")
      [record, left] = yield* send({ makeText: { language: spoken } });
    if (left === undefined) return record;
    const w = yield* Wording;
    yield* emit("record", record, () =>
      [
        say("transcript.notMade", {
          does,
          why:
            left["why"] === undefined
              ? w.value("TextState", String(left["state"]))
              : [
                  w.value("TextUnwritten", String(left["why"])),
                  // That one isn't there may also be that none is chosen, as said below.
                  ...(left["ai"] === undefined || left["ai"] === "missing"
                    ? []
                    : [w.value("AiTrouble", String(left["ai"]))]),
                ].join(". "),
        }),
        ...(left["ai"] === "missing"
          ? [
              say("transcript.chooseAi", {
                list: "arroxy ai list",
                command: "arroxy ai translate-with",
              }),
            ]
          : []),
        ...(left["state"] === "language_needed"
          ? [sayLanguage(ref, left, to === undefined ? ["--from-sound"] : ["--translate", to])]
          : []),
      ].join("\n"),
    );
    return yield* new Exit({ code: exitCodes.failed });
  });

export const transcriptCommand = (view: SchemaView) =>
  Command.make(
    "transcript",
    {
      download: Argument.String("download").pipe(
        Argument.withDescription(
          view.types.some((t) => t.type === "text_model")
            ? "A finished download, as arroxy task list shows it, a result, or a file of yours, as arroxy library list or arroxy open names it"
            : view.types.some((t) => t.type === "own_folder")
              ? "A finished download, as arroxy task list shows it, a result, or a file of yours, as arroxy library list names it"
              : "A finished download, as arroxy task list shows it, or a result",
        ),
      ),
      find: Flag.String("find").pipe(
        Flag.withDescription("Only the paragraphs that say these words"),
        Flag.optional,
      ),
      from: Flag.String("from").pipe(
        Flag.withDescription("Only from this time, such as 10:00"),
        Flag.optional,
      ),
      to: Flag.String("to").pipe(
        Flag.withDescription("Only up to this time, such as 20:00"),
        Flag.optional,
      ),
      language: Flag.String("language").pipe(
        Flag.withDescription("The one in this language, such as de, where it has several"),
        Flag.optional,
      ),
      get: Flag.Boolean("get").pipe(
        Flag.withDescription(
          "Get it from the captions on the site first, where there is none yet; the file isn't downloaded again",
        ),
        Flag.withDefault(false),
      ),
      save: Flag.ChoiceWithValue("save", formats).pipe(
        Flag.withDescription("Save it as a file beside the download's own, in this format"),
        Flag.optional,
      ),
      ...makingFlags(view),
    },
    (i) =>
      Effect.gen(function* () {
        const core = yield* Core;
        const w = yield* Wording;
        const times = { ...(yield* time("from", i.from)), ...(yield* time("to", i.to)) };
        const making = i as Making;
        const spoken = flagOf(making.spoken);
        const into = flagOf(making.translate);
        if (spoken !== undefined && making.fromSound !== true && into === undefined)
          return yield* usageSay("transcript.spokenAlone");
        if (making.again === true && into === undefined)
          return yield* usageSay("transcript.againAlone");
        const part = Option.isSome(i.from) || Option.isSome(i.to);
        if (
          making.both === true &&
          (into === undefined || (Option.isNone(i.save) && (making.note !== true || part)))
        )
          return yield* usageSay("transcript.bothAlone");
        if (making.note === true && (Option.isSome(i.save) || Option.isSome(i.find)))
          return yield* usageSay("transcript.noteAlone");
        const ref = yield* fileOf(view, i.download);
        if (ref["_tag"] === "found_file" && Option.isSome(i.save) && making.note !== undefined)
          return yield* usageSay("transcript.notBesideYours");
        const edit = (transcript: unknown) =>
          core.call("edit", { batch: [{ ref, patch: { transcript } }] });
        let record = yield* recordOf(ref);
        if (record["_tag"] === "absent") return yield* unknown("result", record);
        if (i.get && offered(record, "get_transcript")) {
          const report = yield* edit("get");
          if (read(WriteReport, report).results[0]?.outcome === "refused")
            return yield* reportWrite(report);
        }
        if (i.get && (offered(record, "get_transcript") || offered(record, "stop_text"))) {
          yield* stderr(say("transcript.asking"));
          yield* core.call("wait", { ref });
          record = yield* recordOf(ref);
        }
        if (making.fromSound === true)
          record = yield* made(
            ref,
            {
              makeText: { fromSound: true, ...(spoken === undefined ? {} : { language: spoken }) },
            },
            making.yes === true,
            "speech",
          );
        if (into !== undefined)
          record = yield* made(
            ref,
            { translate: { to: into, ...(making.again === true ? { again: true } : {}) } },
            making.yes === true,
            "translation",
            into,
            spoken,
          );
        const kept = (record["transcripts"] ?? []) as ReadonlyArray<Obj>;
        if (kept.length === 0) {
          const asks = asksLanguage(record);
          yield* emit("record", record, () =>
            [
              ...(record["transcriptChecked"] === undefined
                ? [say("transcript.none")]
                : transcriptLines(record, w).map((l) => l.trim())),
              ...(!i.get && offered(record, "get_transcript")
                ? [say("transcript.getIt", { command: `arroxy transcript ${i.download} --get` })]
                : []),
              ...(offered(record, "text_from_sound") ||
              (ref["_tag"] === "found_file" && offered(record, "make_text"))
                ? [
                    say("transcript.hearIt", {
                      command: `arroxy transcript ${i.download} --from-sound`,
                    }),
                  ]
                : []),
              ...(asks === undefined ? [] : [sayLanguage(ref, asks, ["--from-sound"])]),
            ].join("\n"),
          );
          return yield* new Exit({ code: exitCodes.failed });
        }
        // What was just translated is what it reads.
        const language = into ?? Option.getOrUndefined(i.language);
        const inIt = (those: ReadonlyArray<Obj>, tongue: string) =>
          those.find((t) => String(t["language"]).toLowerCase() === tongue.toLowerCase()) ??
          those.find((t) => primary(t["language"]) === primary(tongue));
        // Before the site's own in that language, such as its automatic captions.
        const translated =
          into === undefined
            ? undefined
            : inIt(
                kept.filter((t) => t["source"] === "translated"),
                into,
              );
        const one = translated ?? (language === undefined ? undefined : inIt(kept, language));
        if (into !== undefined && translated?.["madeWith"] !== undefined)
          yield* stderr(say("transcript.translatedBy", { by: String(translated["madeWith"]) }));
        const without = Number(translated?.["untranslated"] ?? 0);
        if (translated?.["earlier"] === true)
          yield* stderr(
            say("transcript.earlier", {
              command: commandLine([
                "arroxy",
                "transcript",
                i.download,
                "--translate",
                into!,
                "--again",
              ]),
            }),
          );
        else if (without > 0) yield* stderr(say("transcript.untranslated", { count: without }));
        if (language !== undefined && one === undefined)
          return yield* usageSay("transcript.noLanguage", {
            given: language,
            languages: [...new Set(kept.flatMap((t) => t["language"] ?? []))].join(", "),
          });
        const which =
          one === undefined
            ? undefined
            : {
                source: one["source"],
                ...(one["language"] === undefined ? {} : { language: one["language"] }),
              };
        // A text that is gone has left its translation nothing to stand under.
        const under = making.both === true ? translated?.["of"] : undefined;
        if (making.both === true && under === undefined) yield* stderr(say("transcript.bothGone"));
        const all =
          under === undefined ? undefined : { which: under, under: translated!["language"] };
        if (making.note === true) {
          const whole = kept.find((t) => t["current"] === true) ?? kept[0]!;
          const { from = 0, to = Number((one ?? whole)["duration"]) } = times as {
            readonly from?: number;
            readonly to?: number;
          };
          const said = which ?? {
            source: whole["source"],
            ...(whole["language"] === undefined ? {} : { language: whole["language"] }),
          };
          return yield* reportWrite(
            yield* core.call("edit", {
              batch: [
                {
                  ref,
                  patch: {
                    saveNote: !part
                      ? all === undefined
                        ? { whole: said }
                        : { whole: all.which, under: all.under }
                      : { lines: { transcript: said, from, to } },
                  },
                },
              ],
            }),
          );
        }
        const save = Option.getOrUndefined(i.save);
        if (save !== undefined) {
          const report = yield* edit({ save, ...(all ?? (which === undefined ? {} : { which })) });
          const [did] = read(WriteReport, report).results;
          if (did === undefined || did.outcome === "refused") return yield* reportWrite(report);
          return yield* emit("write", report, () =>
            noticesText(w, did.notices as ReadonlyArray<Obj>, "").join("\n"),
          );
        }
        const of = {
          _tag: "passage",
          where: {
            result: [ref["id"]],
            ...times,
            ...(which === undefined ? {} : { transcript: which }),
            ...(Option.isNone(i.find) ? {} : { text: i.find.value }),
          },
        };
        let some = false;
        for (let after: unknown = undefined; ;) {
          const page = (yield* core.call("find", {
            of,
            page: { limit: PAGE, ...(after === undefined ? {} : { after }) },
          })) as Obj;
          const records = (page["records"] ?? []) as ReadonlyArray<Obj>;
          some ||= records.length > 0;
          yield* emit("page", page, () => records.map(passageLine).join("\n"));
          after = page["next"];
          if (after === undefined) break;
        }
        if (!some && !(yield* Json))
          yield* emit("page", {}, () =>
            say(Option.isNone(i.find) ? "transcript.nothing" : "transcript.noMatch"),
          );
      }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(
    Command.withDescription(
      "Read what a finished download says, with times; get it, find words, save it",
    ),
    Command.withExamples([
      { command: "arroxy transcript <id> --get", description: "Get it from the site and read it" },
      {
        command: 'arroxy transcript <id> --find "measure twice"',
        description: "Where these words are said",
      },
      { command: "arroxy transcript <id> --save srt", description: "Save it as subtitles" },
      ...(view.types.some((t) => t.type === "task" && t.actions.some((a) => a.code === "make_text"))
        ? [
            {
              command: "arroxy task make-text --under <playlist>",
              description: "Make the transcripts of a whole playlist",
            },
          ]
        : []),
    ]),
  );
