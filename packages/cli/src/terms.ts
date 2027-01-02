// `arroxy terms`: what Arroxy is for and what is up to the person, and their
// "I understand", which the window then doesn't ask for.  Said once, it shows
// the text alone.  Where nothing can be asked it shows the text and how to answer.

import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { termsPlain } from "@arroxy/client/terms";
import { codeKey } from "@arroxy/client/text";
import { Core, refused } from "./fixed.ts";
import { canAsk, confirmed, emit, Exit, exitCodes, stderr } from "./out.ts";
import { reportWrite } from "./report.ts";
import { say, wordsFor } from "./say.ts";
import { commandLine } from "@arroxy/os/commandLine";

type Obj = { readonly [k: string]: unknown };
const REF = { _tag: "setting", key: "terms" };

const TERMS_COMMAND = commandLine(["arroxy", "terms"]);

export const termsCommand = Command.make(
  "terms",
  {
    yes: Flag.Boolean("yes").pipe(
      Flag.withDescription("Say that you understand without being asked"),
      Flag.withDefault(false),
    ),
  },
  ({ yes }) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const t = wordsFor();
      const text = termsPlain(t);
      const record = (yield* core.call("get", { ref: REF })) as Obj;
      const show = (last: string) => emit("record", record, () => `${text}\n\n${last}`);
      if ((record["spec"] as Obj)["value"] === "understood")
        return yield* show(say("terms.standing"));
      if (
        !(yield* confirmed(
          `${text}\n\n${t(codeKey("action", "understand"), { defaultValue: "I understand" })}`,
          yes,
        ))
      ) {
        // A person who was asked has the text above their answer.
        if (yield* canAsk) yield* stderr(say("terms.unread", { command: TERMS_COMMAND }));
        else yield* show(say("terms.unread", { command: `${TERMS_COMMAND} --yes` }));
        return yield* new Exit({ code: exitCodes.onPerson });
      }
      const answer = (yield* core.call("edit", {
        batch: [{ ref: REF, patch: { value: "understood" } }],
      })) as Obj;
      const skipped = (answer["results"] as ReadonlyArray<Obj>).some(
        (r) => ((r["skipped"] as ReadonlyArray<unknown> | undefined) ?? []).length > 0,
      );
      if (skipped) return yield* reportWrite(answer as never);
      yield* emit("write", answer, () => say("terms.started"));
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Read what Arroxy is for and what is up to you, and say that you understand, so Arroxy's window won't ask you",
  ),
);
