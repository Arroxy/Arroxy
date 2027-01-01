// `arroxy open <file>`: videos and sound files the person already has, opened
// by themselves, to read, translate and ask about as a download's
// (ARCHITECTURE.md, Texts and answers).  The core reads each and changes none;
// the command that reads what each says follows the report.

import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { WriteReport } from "@arroxy/contract/calls";
import { read } from "@arroxy/contract/decode";
import { commandLine } from "@arroxy/os/commandLine";
import { Core, refused } from "./fixed.ts";
import { Json, stderr } from "./out.ts";
import { reportWrite } from "./report.ts";
import { say } from "./say.ts";
import { recordOf } from "./transcript.ts";
import { onCore } from "./values.ts";

type Obj = { readonly [k: string]: unknown };

export const openCommand = Command.make(
  "open",
  {
    files: Argument.String("file").pipe(
      Argument.withDescription("A video or sound file on this computer, or several"),
      Argument.atLeast(1),
    ),
  },
  ({ files }) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const batch = files.map((f) => ({ ref: { _tag: "found_file" }, patch: { path: onCore(f) } }));
      const report = yield* core.call("edit", { batch });
      const reported = yield* Effect.exit(reportWrite(report));
      for (const { created } of (yield* Json) ? [] : read(WriteReport, report).results) {
        if (created === undefined) continue;
        const has = (yield* recordOf(created as Obj))["transcripts"];
        const command = ["arroxy", "transcript", String((created as Obj)["id"])];
        yield* stderr(
          say("transcript.readIt", {
            command: commandLine(has === undefined ? [...command, "--from-sound"] : command),
          }),
        );
      }
      yield* reported;
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Open a video or sound file you already have, to read what it says; Arroxy reads it and never changes it",
  ),
  Command.withExamples([
    { command: "arroxy open ~/lecture.mp4", description: "It prints the file's id" },
    { command: "arroxy transcript <id> --from-sound", description: "Read what it says" },
  ]),
);
