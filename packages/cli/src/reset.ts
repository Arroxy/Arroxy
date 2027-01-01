// `arroxy reset`: Reset Arroxy from a terminal, a flag for each part the
// window's question has a box for.  With no flag it lists what each part would
// take now and changes nothing; with some it says the same of those and asks,
// or takes `--yes`.  The yes names the record it showed, so the core resets
// nothing new since.

import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { WriteReport } from "@arroxy/contract/calls";
import { read } from "@arroxy/contract/decode";
import { ResetRecord } from "@arroxy/contract/records";
import {
  inOrder,
  resetNames,
  type ResetPart,
  resetPartText,
  resetText,
  resetYes,
} from "@arroxy/client/reset";
import { Core, refused } from "./fixed.ts";
import { confirmed, emit } from "./out.ts";
import { noticesText, reportWrite } from "./report.ts";
import { language, say, wordsFor } from "./say.ts";
import { usageSay } from "./values.ts";
import { Wording } from "./words.ts";

const REF = { _tag: "reset_arroxy" };

const lines = (parts: ReadonlyArray<ResetPart>) =>
  parts.flatMap((p) => {
    const { label, hint } = resetPartText(wordsFor(), p);
    return [`  ${label}`, `    ${hint}`];
  });

const flag = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false));

export const resetCommand = Command.make(
  "reset",
  {
    settings: flag("settings", "Settings and defaults, with the built-in profiles"),
    profiles: flag("profiles", "Your own profiles"),
    sign_ins: flag("sign-ins", "Sign-ins"),
    downloads: flag("downloads", "The downloads list; finished files stay"),
    yes: flag("yes", "Reset without being asked"),
  },
  ({ yes, ...picked }) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const w = yield* Wording;
      const t = wordsFor();
      const went = new Set<string>();
      // What the last answer told beside the parts, such as an account still signed in.
      let told: ReadonlyArray<string> = [];
      const did = () =>
        went.size === 0
          ? resetText(t, "hint.none")
          : resetText(t, "done", { what: resetNames(t, language(), [...went]) });
      for (let grown = false; ; grown = true) {
        const record = yield* core.call("get", { ref: REF });
        const shown = read(ResetRecord, record);
        const parts = inOrder(shown.parts as ReadonlyArray<ResetPart>);
        const asked = parts.filter((p) => picked[p.part as keyof typeof picked]);
        if (asked.length === 0)
          return yield* emit("record", record, () =>
            [resetText(t, "about"), ...lines(parts), say("reset.commands")].join("\n"),
          );
        const question = [
          ...told,
          ...(grown ? [resetText(t, "grown")] : []),
          resetText(t, "title"),
          ...lines(asked),
          resetText(t, "row_hint"),
        ].join("\n");
        if (!(yield* confirmed(question, yes)))
          return yield* went.size === 0
            ? usageSay("reset.needsYes")
            : emit("record", record, () => did());
        const patch = resetYes(
          { revision: shown.revision, parts },
          asked.map((p) => p.part),
        );
        const answer = yield* core.call("edit", { batch: [{ ref: REF, patch }] });
        const { results } = read(WriteReport, answer);
        for (const c of results.flatMap((r) => r.changed)) went.add(String(c[1]));
        told = noticesText(
          w,
          results.flatMap((r) => r.notices),
          "",
        );
        const skipped = results.flatMap((r) => r.skipped);
        // More came since what it said: said and asked again, but for
        // `--yes`, which can't see them and may run again.
        if (!yes && skipped.some((k) => k.code === "reset_unconfirmed")) continue;
        if (skipped.length > 0) return yield* reportWrite(answer);
        return yield* emit("write", answer, () => [did(), ...told].join("\n"));
      }
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Put Arroxy back as it first was, a part at a time: settings, your own profiles, sign-ins or the downloads list. With no flag, say what each would take",
  ),
);
