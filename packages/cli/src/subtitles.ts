// `arroxy subtitles <download>`: subtitles for a finished video, got from its
// site and put beside it, the video never downloaded again; it waits, and says
// which files came and what the site has none of.  It composes the result's
// calls, as the window's Get subtitles does, and holds no rule of its own:
// what it leaves out is as the download's profile and your defaults say.

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { read } from "@arroxy/contract/decode";
import { WriteReport } from "@arroxy/contract/calls";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, exitCodes, stderr } from "./out.ts";
import { reportWrite } from "./report.ts";
import { say } from "./say.ts";
import { offered, resultOf, unknown } from "./transcript.ts";
import { missingText } from "./transcripts.ts";
import { usageSay } from "./values.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };
const list = (r: Obj, k: string) => (r[k] ?? []) as ReadonlyArray<Obj>;
const files = (r: Obj) =>
  list(r, "files").flatMap((f) => (f["output"] === "subtitles" ? [String(f["path"])] : []));

export const subtitlesCommand = Command.make(
  "subtitles",
  {
    download: Argument.String("download").pipe(
      Argument.withDescription("A finished download, as arroxy task list shows it, or a result"),
    ),
    language: Flag.String("language").pipe(
      Flag.withDescription(
        "In this language, such as de, or several, such as de,fr; spoken: the one it's spoken in",
      ),
      Flag.optional,
    ),
    textOnly: Flag.Boolean("text-only").pipe(
      Flag.withDescription("Make no file: keep their text, which arroxy transcript reads"),
      Flag.withDefault(false),
    ),
    format: Flag.ChoiceWithValue(
      "format",
      (["srt", "vtt", "ass", "lrc"] as const).map((f) => [f, f] as const),
    ).pipe(Flag.withDescription("The files' format"), Flag.optional),
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const w = yield* Wording;
      const ref = yield* resultOf(i.download);
      const now = Effect.map(core.call("get", { ref }), (r) => r as Obj);
      const before = yield* now;
      if (before["_tag"] === "absent") return yield* unknown("result", before);
      const languages = Option.getOrUndefined(i.language)
        ?.split(",")
        .map((l) => l.trim())
        .filter((l) => l !== "");
      const get = {
        ...(languages === undefined || languages.length === 0
          ? {}
          : { "subtitles.languages": languages.join() === "spoken" ? "spoken" : languages }),
        ...(i.textOnly
          ? { "extras.subtitles": false, "extras.subtitleText": true }
          : Option.isSome(i.format)
            ? { "extras.subtitles": true }
            : {}),
        ...(Option.isNone(i.format) ? {} : { "subtitles.format": i.format.value }),
      };
      if (before["transcriptGetting"] === undefined) {
        if (!offered(before, "get_subtitles"))
          return yield* usageSay("subtitles.notHere", { download: i.download });
        const report = yield* core.call("edit", {
          batch: [{ ref, patch: { subtitles: { get } } }],
        });
        const did = read(WriteReport, report).results[0];
        if (did?.outcome !== "changed") return yield* reportWrite(report);
      }
      yield* stderr(say("transcript.asking"));
      yield* core.call("wait", { ref });
      const after = yield* now;
      const had = new Set(files(before));
      const came = files(after).filter((f) => !had.has(f));
      const made = new Set(list(before, "transcripts").map((t) => t["made"]));
      const kept = list(after, "transcripts").filter((t) => !made.has(t["made"]));
      const checked = after["transcriptChecked"] as Obj | undefined;
      const missing =
        checked?.["at"] === (before["transcriptChecked"] as Obj | undefined)?.["at"]
          ? undefined
          : checked;
      yield* emit("record", after, () =>
        [
          ...came.map((path) => say("subtitles.saved", { path })),
          ...(came.length > 0
            ? []
            : kept.map((t) =>
                say("subtitles.kept", {
                  command: `arroxy transcript ${i.download}${
                    t["language"] === undefined ? "" : ` --language ${String(t["language"])}`
                  }`,
                }),
              )),
          ...(missing === undefined ? [] : [missingText(missing, w)]),
          ...(came.length + kept.length > 0 || missing !== undefined ? [] : [say("subtitles.had")]),
        ].join("\n"),
      );
      if (missing !== undefined) return yield* new Exit({ code: exitCodes.failed });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Get subtitles for a finished video, without downloading the video again",
  ),
  Command.withExamples([
    { command: "arroxy subtitles <id>", description: "In your language, else the spoken one" },
    { command: "arroxy subtitles <id> --language de,fr", description: "In German and French" },
    {
      command: "arroxy subtitles <id> --text-only",
      description: "Their text to read and search, with no file",
    },
  ]),
);
