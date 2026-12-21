// `arroxy vote feature <id>` and `arroxy vote language <code>`: a vote to
// Arroxy's maintainers through the core's one vote write, which carries the
// feature or the language alone, with no diagnostics and no contact.  Running
// the command is the person's yes; the core says whether it went, refuses a
// language Arroxy has words for, and keeps it as sent for every client, which
// `arroxy vote show` lists.

import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { read } from "@arroxy/contract/decode";
import { WriteReport } from "@arroxy/contract/calls";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, exitCodes } from "./out.ts";
import { noticesText, reportWrite } from "./report.ts";
import { say } from "./say.ts";
import { Wording } from "./words.ts";
import { noAddress } from "./feedback.ts";

type Obj = { readonly [k: string]: unknown };

/** The command that asks for the language `code`, as an output names it. */
export const askCommand = (code: string) => `arroxy vote language ${code}`;

/** The `show` text of the vote record: the votes sent, from any client. */
export const voteText = (r: Obj) => {
  const features = (r["features"] ?? []) as ReadonlyArray<string>;
  const languages = (r["languages"] ?? []) as ReadonlyArray<string>;
  return [
    say("vote.showHeading"),
    `  ${say("vote.showFeatures", { count: features.length, features: features.join(", ") })}`,
    `  ${say("vote.showLanguages", { count: languages.length, languages: languages.join(", ") })}`,
  ].join("\n");
};

const send = (patch: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const answer = yield* core.call("edit", { batch: [{ ref: { _tag: "vote" }, patch }] });
    const { results } = read(WriteReport, answer);
    const result = results[0];
    // Where the core has no feedback address, the ref is not found.
    if (result?.skipped.some((s) => s.code === "not_found")) {
      yield* emit("error", { code: "no_feedback" }, () => noAddress);
      return yield* new Exit({ code: exitCodes.failed });
    }
    if (result?.outcome === "refused") return yield* reportWrite(answer);
    const w = yield* Wording;
    yield* emit("write", answer, () =>
      result?.outcome === "unchanged"
        ? say("vote.already")
        : results.flatMap((r) => noticesText(w, r.notices as ReadonlyArray<Obj>, "")).join("\n"),
    );
  }).pipe(Effect.catchTag("Refused", refused));

export const voteFeature = Command.make(
  "feature",
  {
    id: Argument.String("id").pipe(
      Argument.withDescription(
        "The coming feature, by its id, such as library, subscriptions or browserExtension",
      ),
    ),
  },
  (input) => send({ kind: "feature", id: input.id }),
).pipe(
  Command.withDescription(
    "Tell Arroxy's makers you want a coming feature; it sends the feature's id, your Arroxy version, your system and your language",
  ),
  Command.withExamples([
    { command: "arroxy vote feature library", description: "Vote for Library" },
  ]),
);

export const voteLanguage = Command.make(
  "language",
  {
    code: Argument.String("code").pipe(
      Argument.withDescription("The language, by its tag, such as pl or zh-Hant"),
    ),
  },
  (input) => send({ kind: "language", code: input.code }),
).pipe(
  Command.withDescription(
    "Ask Arroxy's makers for a language Arroxy has no words for; it sends that language's code, your Arroxy version, your system and the language you use Arroxy in",
  ),
  Command.withExamples([{ command: askCommand("hu"), description: "Ask for Hungarian" }]),
);
