// `arroxy import`: the import's question after old Arroxy, as the window's
// pane shows it, and its answer from a terminal or an agent.  `show`
// prints what each group of settings and each old profile would become,
// under the names `bring` takes; `bring` answers with what it names, or
// with everything the question lists but Explore's sign-ins, live accounts
// that come over only by name; `start-fresh`, or `leave-behind` when it asks
// again, the record's own action, answers with nothing.  Once answered,
// `show` says how old downloads and sign-ins went.  The core reads old Arroxy's file again
// when the answer comes, so `bring` names groups and profiles, never values.

import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { WriteReport } from "@arroxy/contract/calls";
import { read } from "@arroxy/contract/decode";
import { languageWords } from "@arroxy/client/names";
import { codeKey, importLeftList } from "@arroxy/client/text";
import { Core, refused } from "./fixed.ts";
import { emit, Exit, exitCodes } from "./out.ts";
import { reportWrite } from "./report.ts";
import { language, say, wordsFor } from "./say.ts";
import { askCommand } from "./vote.ts";
import { usageSay } from "./values.ts";
import { noticeLines, type Wording } from "./words.ts";

// The group `--all` leaves out unless `--group` names it.
const SIGN_INS = "explore_sign_ins";

type Obj = { readonly [k: string]: unknown };
type Line = { readonly code: string; readonly profile?: string; readonly path?: string };

const list = (items: ReadonlyArray<string>) =>
  new Intl.ListFormat(language(), { type: "conjunction" }).format(items);
const left = (lines: ReadonlyArray<Line>) => {
  const t = wordsFor();
  return importLeftList(t, language(), lines);
};
const indented = (text: string) => text.split("\n").map((l) => `  ${l}`);

/** A language in the terminal's language, as every client words one (`languageWords`). */
export const languageName = (tag: string): string => languageWords(wordsFor(), language())(tag);

/** What `arroxy import show` and `bring`'s refusals say when no question is open. */
export const noQuestion = say("import.noQuestion");

// A value the import would set, in the words Settings shows it in: a
// setting's or a switch's, else a choice's, else as the core sent it.
const valueWords = (w: Wording, key: string, value: unknown) => {
  if (key === "language" && typeof value === "string") return languageName(value);
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return w.settingValue(key, value) ?? w.option(key, value, raw);
};

// How old downloads or Explore's sign-ins stand: what the question offers
// (`open`), then how it went.
interface Downloads {
  readonly state: string;
  readonly finished: number;
  readonly unfinished: number;
  readonly unreadable: number;
  readonly came?: {
    readonly finished: number;
    readonly unfinished: number;
    readonly missing: number;
  };
  readonly failed?: string;
}
interface SignIns {
  readonly state: string;
  readonly sites: ReadonlyArray<{ readonly site: string; readonly state: string }>;
  readonly others?: true;
  readonly failed?: string;
}
const siteLines = {
  brings: "import.sites",
  ended: "import.sitesEnded",
  kept_yours: "import.sitesKept",
  came: "import.sitesCame",
  again: "import.sitesAgain",
} as const;
const partText = (
  g: { readonly downloads?: Downloads; readonly signIns?: SignIns },
  w: Wording,
  open = false,
): ReadonlyArray<string> => {
  const part = g.downloads ?? g.signIns;
  if (part === undefined) return [];
  const t = wordsFor();
  const { downloads, signIns } = g;
  const state =
    part.state === "left"
      ? [say("import.partLeft")]
      : part.state === "waiting"
        ? [say("import.partWaiting")]
        : part.state === "failed"
          ? [
              say(open ? "import.partUnread" : "import.partFailed", {
                reason: t(codeKey("value", `ImportFailed.${part.failed ?? "error"}`), {
                  defaultValue: part.failed ?? "error",
                }),
              }),
            ]
          : [];
  const found =
    downloads === undefined
      ? []
      : downloads.came !== undefined
        ? [say("import.downloadsCame", { ...downloads.came })]
        : downloads.state === "failed" ||
            downloads.finished + downloads.unfinished + downloads.unreadable === 0
          ? []
          : [
              say("import.downloadsFound", {
                finished: downloads.finished,
                unfinished: downloads.unfinished,
                unreadable: downloads.unreadable,
              }),
            ];
  const sites = Object.entries(siteLines).flatMap(([s, key]) => {
    const names = (signIns?.sites ?? []).filter((x) => x.state === s);
    return names.length === 0
      ? []
      : [say(key, { sites: list(names.map((x) => w.name.site(x.site))) })];
  });
  const others = signIns?.others === true ? [say("import.sitesOthers")] : [];
  return [...state, ...found, ...sites, ...others];
};

// A group of the question by its name, over its lines.
const groupLines = (
  g: { readonly group: string; readonly downloads?: Downloads; readonly signIns?: SignIns },
  w: Wording,
) => [
  wordsFor()(codeKey("value", `ImportGroup.${g.group}`), { defaultValue: g.group }),
  ...partText(g, w).map((l) => `  ${l}`),
];

/** How old downloads and Explore's sign-ins went, as a notice's report carries them. */
export const importedParts = (
  { downloads, signIns }: { readonly downloads?: Downloads; readonly signIns?: SignIns },
  w: Wording,
): ReadonlyArray<string> => [
  ...(downloads === undefined ? [] : groupLines({ group: "old_downloads", downloads }, w)),
  ...(signIns === undefined ? [] : groupLines({ group: SIGN_INS, signIns }, w)),
];

/** The `show` text of the import's question, its values and profiles in `w`'s words. */
export const importText = (r: Obj, w: Wording) => {
  const t = wordsFor();
  const groups = (r["groups"] ?? []) as ReadonlyArray<{
    readonly group: string;
    readonly changes: ReadonlyArray<{ readonly key: string; readonly value: unknown }>;
    readonly left: ReadonlyArray<Line>;
    readonly downloads?: Downloads;
    readonly signIns?: SignIns;
  }>;
  if (r["answered"] === true)
    return [
      say("import.done"),
      ...groups.flatMap((g) => groupLines(g, w).map((l) => `  ${l}`)),
    ].join("\n");
  const profiles = (r["profiles"] ?? []) as ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly profile: string;
    readonly made: boolean;
    readonly changes: boolean;
    readonly hidden: boolean;
    readonly shown: boolean;
    readonly active: boolean;
    readonly over?: ReadonlyArray<{ readonly key: string; readonly value: unknown }>;
    readonly left: ReadonlyArray<Line>;
  }>;
  const notices = (r["notices"] ?? []) as ReadonlyArray<Obj>;
  const always = (r["left"] ?? []) as ReadonlyArray<Line>;
  const failed = r["failed"] as string | undefined;
  const second = r["second"] === true;
  return [
    say(second ? "import.second" : "import.question"),
    ...indented(say(second ? "import.howToAnswerSecond" : "import.howToAnswer")),
    // Wherever the question is open, `rollback` has its steps
    // (ARCHITECTURE.md, Updates, the import from old Arroxy).
    ...indented(say("import.wayBack")),
    ...(failed === undefined
      ? []
      : [
          `  ${say("import.cantRead", { reason: t(codeKey("value", `ImportFailed.${failed}`), { defaultValue: failed }) })}`,
        ]),
    ...(groups.length === 0
      ? []
      : [`  ${say(second ? "import.secondHeading" : "import.groupsHeading")}`]),
    ...groups.flatMap((g) => [
      `    ${g.group}: ${t(codeKey("value", `ImportGroup.${g.group}`), { defaultValue: g.group })}`,
      ...g.changes.flatMap((c) => {
        // The core names the language that has no words.
        const { lacking, asked } = c as { readonly lacking?: string; readonly asked?: true };
        return [
          `      ${c.key}: ${valueWords(w, c.key, c.value)}`,
          // What the person's own tool costs, under its line.
          ...notices
            .filter((n) => `tools.${String((n["params"] as Obj | undefined)?.["tool"])}` === c.key)
            .flatMap((n) => noticeLines(w, n).map((l) => `        ${l}`)),
          ...(lacking === undefined
            ? []
            : [
                `      ${say("import.languageUnsupported", { language: languageName(lacking) })}`,
                `      ${
                  asked === true
                    ? say("vote.askedFor", { language: languageName(lacking) })
                    : say("vote.askFor", {
                        language: languageName(lacking),
                        command: askCommand(lacking),
                      })
                }`,
              ]),
        ];
      }),
      ...partText(g, w, true).map((l) => `      ${l}`),
      ...(g.signIns === undefined ? [] : [`      ${say("import.signInsByName")}`]),
      ...(g.left.length === 0
        ? []
        : [`      ${say("import.staysBehind", { what: left(g.left) })}`]),
    ]),
    ...(profiles.length === 0 ? [] : [`  ${say("import.profilesHeading")}`]),
    ...profiles.flatMap((p) => [
      `    ${say("import.profile", { id: p.id, name: p.name, made: p.made, changes: p.changes, profile: p.made ? p.profile : w.name.profile(p.profile), hidden: p.hidden, shown: p.shown, active: p.active })}`,
      ...(p.over ?? []).map(
        (o) => `      ${say("import.own", { key: o.key, value: valueWords(w, o.key, o.value) })}`,
      ),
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
      Flag.withDescription(
        "Bring everything the question lists, but sign-ins made in Explore only with --group explore_sign_ins too",
      ),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const record = (yield* core.call("get", { ref: { _tag: "import" } })) as Obj;
      if (record["_tag"] === "absent" || record["answered"] === true) {
        yield* emit("error", { code: "no_question" }, () => noQuestion);
        return yield* new Exit({ code: exitCodes.failed });
      }
      if (!input.all && input.group.length === 0 && input.profile.length === 0)
        return yield* usageSay(
          record["second"] === true ? "import.nameWhatSecond" : "import.nameWhat",
        );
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
              ? { everything: true, groups: input.group }
              : { groups: input.group, profiles: input.profile },
          },
        ],
      });
      const { results } = read(WriteReport, answer);
      if (results.some((r) => r.outcome === "refused")) return yield* reportWrite(answer);
      // The core left them undecided, so they can still be brought.
      const notNamed =
        input.all && groups.includes(SIGN_INS) && !input.group.includes(SIGN_INS as never);
      yield* emit("write", answer, () =>
        [
          // Nothing was answered where the sign-ins were all it asked about.
          ...(results.some((r) => r.outcome === "changed") ? [say("import.answered")] : []),
          ...(notNamed ? [say("import.signInsNotNamed")] : []),
        ].join("\n"),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Answer the question about your earlier Arroxy: bring over the groups of settings and the profiles you name",
  ),
);
