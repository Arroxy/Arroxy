// `arroxy subtitles <download>…`: subtitles for finished videos, got from their
// site and put beside them or inside them, no video downloaded again; it waits, and says
// which files came and what the site has none of, for each as it ends.  It
// composes the calls the window's Get subtitles makes, one write for several,
// and holds no rule of its own: what it leaves out is as each download's
// profile and your defaults say.

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { read } from "@arroxy/contract/decode";
import { WaitAnswer, WriteReport } from "@arroxy/contract/calls";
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
const inside = (r: Obj) => (r["subtitlesInside"] ?? []) as ReadonlyArray<string>;
const files = (r: Obj) =>
  list(r, "files").flatMap((f) => (f["output"] === "subtitles" ? [String(f["path"])] : []));

// What came of asking for one, once it has ended: in lines, and the exit code
// they call for.  A pause of the downloads holds several, so it is told, not
// waited for.
const ended = (download: string, ref: Obj, before: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const w = yield* Wording;
    const wait = read(WaitAnswer, yield* core.call("wait", { ref }));
    const after = (yield* core.call("get", { ref })) as Obj;
    const had = new Set(files(before));
    const came = files(after).filter((f) => !had.has(f));
    const held = new Set(inside(before));
    const put = inside(after).filter((l) => !held.has(l));
    const made = new Set(list(before, "transcripts").map((t) => t["made"]));
    const kept = list(after, "transcripts").filter((t) => !made.has(t["made"]));
    const checked = after["transcriptChecked"] as Obj | undefined;
    const missing =
      checked?.["at"] === (before["transcriptChecked"] as Obj | undefined)?.["at"]
        ? undefined
        : checked;
    const lacks = missing !== undefined && missing["reason"] !== "had";
    if (wait.onPerson.count > 0)
      return { after, lines: [say("subtitles.paused")], code: exitCodes.onPerson };
    const stopped = came.length + put.length + kept.length === 0 && missing === undefined;
    const lines = [
      ...came.map((path) => say("subtitles.saved", { path })),
      ...(put.length === 0
        ? []
        : [say("subtitles.inside", { languages: put.map((l) => w.name.language(l)).join(", ") })]),
      ...(came.length + put.length > 0
        ? []
        : kept.map((t) =>
            say("subtitles.kept", {
              command: `arroxy transcript ${download}${
                t["language"] === undefined ? "" : ` --language ${String(t["language"])}`
              }`,
            }),
          )),
      ...(lacks ? [missingText(missing, w)] : []),
      ...(missing?.["reason"] === "had" ? [say("subtitles.had")] : []),
      ...(stopped ? [say("subtitles.stopped")] : []),
    ];
    return { after, lines, code: lacks || stopped ? exitCodes.failed : exitCodes.done };
  });

export const subtitlesCommand = Command.make(
  "subtitles",
  {
    downloads: Argument.String("download").pipe(
      Argument.withDescription(
        "A finished download, as arroxy task list shows it, or a result; or several downloads",
      ),
      Argument.atLeast(1),
    ),
    language: Flag.String("language").pipe(
      Flag.withDescription(
        "In this language, such as de, or several, such as de,fr; spoken: the one it's spoken in",
      ),
      Flag.optional,
    ),
    where: Flag.ChoiceWithValue(
      "where",
      (["files", "inside", "both", "transcripts"] as const).map((v) => [v, v] as const),
    ).pipe(
      Flag.withDescription(
        "As files beside the video; inside it, which replaces the video's file with one that has them; both; or in transcripts, their text alone, which arroxy transcript reads",
      ),
      Flag.optional,
    ),
    format: Flag.ChoiceWithValue(
      "format",
      (["srt", "vtt", "ass", "lrc"] as const).map((f) => [f, f] as const),
    ).pipe(Flag.withDescription("The files' format"), Flag.optional),
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const asked = yield* Effect.forEach([...new Set(i.downloads)], (download) =>
        Effect.gen(function* () {
          const ref = (yield* resultOf(download)) as Obj;
          const before = (yield* core.call("get", { ref })) as Obj;
          if (before["_tag"] === "absent") return yield* unknown("result", before);
          if (before["transcriptGetting"] === undefined && !offered(before, "get_subtitles"))
            return yield* usageSay("subtitles.notHere", { download });
          return { download, ref, before };
        }),
      );
      const languages = Option.getOrUndefined(i.language)
        ?.split(",")
        .map((l) => l.trim())
        .filter((l) => l !== "");
      const where =
        Option.getOrUndefined(i.where) ??
        (Option.isSome(i.format) ? ("files" as const) : undefined);
      const get = {
        ...(languages === undefined || languages.length === 0
          ? {}
          : { "subtitles.languages": languages.join() === "spoken" ? "spoken" : languages }),
        ...(where === undefined
          ? {}
          : {
              "extras.subtitles": where === "files" || where === "both",
              "embed.subtitles": where === "inside" || where === "both",
              "extras.subtitleText": where === "transcripts",
            }),
        ...(Option.isNone(i.format) ? {} : { "subtitles.format": i.format.value }),
      };
      const fresh = asked.filter((a) => a.before["transcriptGetting"] === undefined);
      const several = asked.length > 1;
      if (several && fresh.some((a) => a.download.startsWith("r_")))
        return yield* usageSay("subtitles.severalDownloads");
      if (fresh.length > 0) {
        const report = yield* core.call("edit", {
          batch: [
            {
              ref: several
                ? { _tag: "task", where: { ids: fresh.map((a) => a.download) } }
                : fresh[0]!.ref,
              patch: { subtitles: { get } },
            },
          ],
        });
        const did = read(WriteReport, report).results[0];
        if (did?.outcome !== "changed") return yield* reportWrite(report);
      }
      yield* stderr(say("transcript.asking"));
      let code: number = exitCodes.done;
      for (const a of asked) {
        const end = yield* ended(a.download, a.ref, a.before);
        code = Math.max(code, end.code);
        yield* emit("record", end.after, () =>
          (several
            ? [String(end.after["message"]), ...end.lines.map((l) => `  ${l}`)]
            : end.lines
          ).join("\n"),
        );
      }
      if (code !== exitCodes.done) return yield* new Exit({ code });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Get subtitles for finished videos, without downloading the videos again",
  ),
  Command.withExamples([
    { command: "arroxy subtitles <id>", description: "In your language, else the spoken one" },
    { command: "arroxy subtitles <id> --language de,fr", description: "In German and French" },
    { command: "arroxy subtitles <id> <id> <id>", description: "For several downloads" },
    {
      command: "arroxy subtitles <id> --where inside",
      description: "Into the video's own file, for a player to turn on",
    },
    {
      command: "arroxy subtitles <id> --where transcripts",
      description: "Their text to read and search, with no file",
    },
  ]),
);
