// `arroxy import`: the import's question after old Arroxy, as the window's
// pane shows it, and its answer from a terminal or an agent.  `show`
// prints what each group of settings and each old profile would become,
// under the names `bring` takes; `bring` answers with what it names, or
// with everything the question lists; `start-fresh`, the record's own
// action, answers with nothing.  The core reads old Arroxy's file again
// when the answer comes, so `bring` names groups and profiles, never values.

import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { WriteReport } from "@arroxy/contract/calls";
import { read } from "@arroxy/contract/decode";
import { languageShown } from "@arroxy/client/language";
import { codeKey, importLeftList } from "@arroxy/client/text";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, exitCodes } from "./out.ts";
import { reportWrite } from "./report.ts";
import { language, say, wordsFor } from "./say.ts";
import { usageSay } from "./values.ts";

type Obj = { readonly [k: string]: unknown };
type Line = { readonly code: string; readonly profile?: string; readonly path?: string };

const list = (items: ReadonlyArray<string>) =>
  new Intl.ListFormat(language(), { type: "conjunction" }).format(items);
const left = (lines: ReadonlyArray<Line>) => {
  const t = wordsFor();
  return importLeftList(t, language(), lines);
};
const indented = (text: string) => text.split("\n").map((l) => `  ${l}`);

/** A language's name in the spoken language, or its tag when `Intl` doesn't know it. */
export const languageName = (tag: string): string => {
  try {
    return new Intl.DisplayNames([language()], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
};

/** What `arroxy import show` and `bring`'s refusals say when no question is open. */
export const noQuestion = say("import.noQuestion");

/** The `show` text of the import's question. */
export const importText = (r: Obj) => {
  const groups = (r["groups"] ?? []) as ReadonlyArray<{
    readonly group: string;
    readonly changes: ReadonlyArray<{ readonly key: string; readonly value: unknown }>;
    readonly left: ReadonlyArray<Line>;
  }>;
  const profiles = (r["profiles"] ?? []) as ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly profile: string;
    readonly made: boolean;
    readonly changes: boolean;
    readonly hidden: boolean;
    readonly shown: boolean;
    readonly active: boolean;
    readonly left: ReadonlyArray<Line>;
  }>;
  const always = (r["left"] ?? []) as ReadonlyArray<Line>;
  const failed = r["failed"] as string | undefined;
  const t = wordsFor();
  return [
    say("import.question"),
    ...indented(say("import.howToAnswer")),
    // Wherever the question is open, `rollback` has its steps
    // (ARCHITECTURE.md, Updates, the import from old Arroxy).
    ...indented(say("import.wayBack")),
    ...(failed === undefined
      ? []
      : [
          `  ${say("import.cantRead", { reason: t(codeKey("value", `ImportFailed.${failed}`), { defaultValue: failed }) })}`,
        ]),
    ...(groups.length === 0 ? [] : [`  ${say("import.groupsHeading")}`]),
    ...groups.flatMap((g) => [
      `    ${g.group}: ${t(codeKey("value", `ImportGroup.${g.group}`), { defaultValue: g.group })}`,
      ...g.changes.flatMap((c) => {
        // The window's computer may have other languages, so the line names only what has no words.
        const lacking =
          c.key === "language" && typeof c.value === "string" && c.value !== ""
            ? languageShown(c.value, []).lacking
            : undefined;
        return [
          `      ${c.key}: ${JSON.stringify(c.value)}`,
          ...(lacking === undefined
            ? []
            : [`      ${say("import.languageUnsupported", { language: languageName(lacking) })}`]),
        ];
      }),
      ...(g.left.length === 0
        ? []
        : [`      ${say("import.staysBehind", { what: left(g.left) })}`]),
    ]),
    ...(profiles.length === 0 ? [] : [`  ${say("import.profilesHeading")}`]),
    ...profiles.flatMap((p) => [
      `    ${say("import.profile", { id: p.id, name: p.name, made: p.made, changes: p.changes, profile: p.profile, hidden: p.hidden, shown: p.shown, active: p.active })}`,
      ...(p.left.length === 0
        ? []
        : [`      ${say("import.staysBehind", { what: left(p.left) })}`]),
    ]),
    ...(always.length === 0
      ? []
      : [`  ${say("import.staysBehindAlways", { what: left(always) })}`]),
  ].join("\n");
};

export const importBring = Command.make(
  "bring",
  {
    group: Flag.String("group").pipe(
      Flag.withDescription(
        "A group of settings to bring, as arroxy import show names it, such as network; repeat it for more",
      ),
      Flag.atLeast(0),
    ),
    profile: Flag.String("profile").pipe(
      Flag.withDescription(
        "An old profile to bring, by the id arroxy import show prints; repeat it for more",
      ),
      Flag.atLeast(0),
    ),
    all: Flag.Boolean("all").pipe(
      Flag.withDescription("Bring everything the question lists"),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const core = yield* Core;
      if (!input.all && input.group.length === 0 && input.profile.length === 0)
        return yield* usageSay("import.nameWhat");
      const record = (yield* core.call("get", { ref: { _tag: "import" } })) as Obj;
      if (record["_tag"] === "absent") {
        yield* emit("error", { code: "no_question" }, () => noQuestion);
        return yield* new Exit({ code: exitCodes.failed });
      }
      const groups = ((record["groups"] ?? []) as ReadonlyArray<Obj>).map((g) =>
        String(g["group"]),
      );
      const profiles = ((record["profiles"] ?? []) as ReadonlyArray<Obj>).map((p) =>
        String(p["id"]),
      );
      const unknown = [
        ...input.group.filter((g) => !groups.includes(g)).map((g) => `--group ${g}`),
        ...input.profile.filter((p) => !profiles.includes(p)).map((p) => `--profile ${p}`),
      ];
      if (unknown.length > 0)
        return yield* usageSay("import.listsNo", () => ({ what: list(unknown) }));
      const answer = yield* core.call("edit", {
        batch: [
          {
            ref: { _tag: "import" },
            patch: input.all
              ? { groups, profiles }
              : { groups: input.group, profiles: input.profile },
          },
        ],
      });
      const { results } = read(WriteReport, answer);
      if (results.some((r) => r.outcome === "refused")) return yield* reportWrite(answer);
      yield* emit("write", answer, () => say("import.answered"));
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Answer the question about your earlier Arroxy: bring over the groups of settings and the profiles you name",
  ),
);
