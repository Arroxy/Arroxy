// `arroxy transcript <download>`: what a finished download says, its
// paragraphs each led by its time, as the window's Transcript tab reads it;
// `--get` asks the site for it first, `--save` writes it as a file beside the
// download's own.  It composes the result's calls and holds no rule of its
// own: which transcripts there are, what a file holds and which words match
// are the core's.

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { lengthTyped } from "@arroxy/client/length";
import { read } from "@arroxy/contract/decode";
import { TranscriptFormat } from "@arroxy/contract/refs";
import { WriteReport } from "@arroxy/contract/calls";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, exitCodes, Json, stderr } from "./out.ts";
import { absentText, noticesText, reportWrite } from "./report.ts";
import { say } from "./say.ts";
import { passageLine, transcriptLines } from "./transcripts.ts";
import { usageSay } from "./values.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };

// How many paragraphs a call asks for: a whole talk takes a few.
const PAGE = 200;

export const unknown = (noun: string, absent: Obj) =>
  Effect.andThen(
    emit("record", absent, () => absentText(noun, absent, true)),
    Effect.fail(new Exit({ code: exitCodes.failed })),
  );

// The result a word names: a result's own ref, or a download's, by the
// result it made or was found to have.
export const resultOf = (word: string) =>
  Effect.gen(function* () {
    const core = yield* Core;
    if (word.startsWith("r_")) return { _tag: "result", id: word };
    const task = (yield* core.call("get", { ref: { _tag: "task", id: word } })) as Obj;
    if (task["_tag"] === "absent") return yield* unknown("task", task);
    const ref = (task["result"] as Obj | undefined)?.["ref"] as Obj | undefined;
    return ref ?? (yield* usageSay("transcript.notDone", { download: word }));
  });

export const offered = (record: Obj, code: string) =>
  ((record["actions"] ?? []) as ReadonlyArray<Obj>).some((a) => a["code"] === code);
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

export const transcriptCommand = Command.make(
  "transcript",
  {
    download: Argument.String("download").pipe(
      Argument.withDescription("A finished download, as arroxy task list shows it, or a result"),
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
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const w = yield* Wording;
      const times = { ...(yield* time("from", i.from)), ...(yield* time("to", i.to)) };
      const ref = yield* resultOf(i.download);
      const edit = (transcript: unknown) =>
        core.call("edit", { batch: [{ ref, patch: { transcript } }] });
      let record = (yield* core.call("get", { ref })) as Obj;
      if (record["_tag"] === "absent") return yield* unknown("result", record);
      if (i.get && offered(record, "get_transcript")) {
        const report = yield* edit("get");
        if (read(WriteReport, report).results[0]?.outcome === "refused")
          return yield* reportWrite(report);
      }
      if (i.get && (offered(record, "get_transcript") || offered(record, "stop_text"))) {
        yield* stderr(say("transcript.asking"));
        yield* core.call("wait", { ref });
        record = (yield* core.call("get", { ref })) as Obj;
      }
      const kept = (record["transcripts"] ?? []) as ReadonlyArray<Obj>;
      if (kept.length === 0) {
        yield* emit("record", record, () =>
          [
            ...(record["transcriptChecked"] === undefined
              ? [say("transcript.none")]
              : transcriptLines(record, w).map((l) => l.trim())),
            ...(!i.get && offered(record, "get_transcript")
              ? [say("transcript.getIt", { command: `arroxy transcript ${i.download} --get` })]
              : []),
          ].join("\n"),
        );
        return yield* new Exit({ code: exitCodes.failed });
      }
      const language = Option.getOrUndefined(i.language);
      const one =
        language === undefined
          ? undefined
          : (kept.find((t) => String(t["language"]).toLowerCase() === language.toLowerCase()) ??
            kept.find((t) => primary(t["language"]) === primary(language)));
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
      const save = Option.getOrUndefined(i.save);
      if (save !== undefined) {
        const report = yield* edit({ save, ...(which === undefined ? {} : { which }) });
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
  ]),
);
