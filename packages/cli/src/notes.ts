// `arroxy notes show`: what changed since the version last seen, as the
// core's record lists it: plain text, each release under its version, each
// kind under the catalog's heading, a highlight's lead-in before its
// sentences; then what a newer Arroxy on offer brings, in the words of its
// release's page.

import { codeKey } from "@arroxy/client/text";
import { matchLanguage } from "@arroxy/contract/language";
import { languageName } from "./import.ts";
import { say, wordsFor } from "./say.ts";

type Obj = { readonly [k: string]: unknown };

/** The `show` text of the notes record. */
export const notesText = (r: Obj) => {
  const version = String(r["version"] ?? "");
  const page = String(r["page"] ?? "");
  const releases = (r["releases"] ?? []) as ReadonlyArray<{
    readonly version: string;
    readonly intro: ReadonlyArray<string>;
    readonly sections: ReadonlyArray<{
      readonly kind: string;
      readonly entries: ReadonlyArray<{ readonly lead?: string; readonly text: string }>;
    }>;
  }>;
  const offered = r["offered"] as
    | {
        readonly version: string;
        readonly page: string;
        readonly lines: ReadonlyArray<{
          readonly kind: string;
          readonly lead?: string;
          readonly text: string;
        }>;
      }
    | undefined;
  const t = wordsFor();
  // The language asked for, typed or this terminal's, that the notes aren't in: said, with the one they are in.
  const asked = (r["ref"] as Obj | undefined)?.["language"];
  const shown = r["language"];
  const elsewhere =
    typeof asked === "string" &&
    typeof shown === "string" &&
    matchLanguage([asked], [shown]) === undefined;
  return [
    say("notes.title", { version }),
    ...(elsewhere
      ? ["", say("notes.otherLanguage", { asked: languageName(asked), shown: languageName(shown) })]
      : []),
    ...(releases.some((r) => r.version === version) ? [] : ["", say("notes.none", { version })]),
    ...releases.flatMap((release) => [
      "",
      release.version,
      ...release.intro.map((paragraph) => `  ${paragraph}`),
      ...release.sections.flatMap((section) => [
        `  ${t(codeKey("value", `NoteKind.${section.kind}`), { defaultValue: section.kind })}`,
        ...section.entries.map((e) => `    - ${e.lead === undefined ? "" : `${e.lead} `}${e.text}`),
      ]),
    ]),
    "",
    say("notes.page", { page }),
    ...(offered === undefined
      ? []
      : [
          "",
          say("notes.offered", { version: offered.version }),
          ...offered.lines.map(
            (l) =>
              `  ${l.kind === "point" ? "  - " : ""}${l.lead === undefined ? "" : `${l.lead} `}${l.text}`,
          ),
          "",
          say("notes.page", { page: offered.page }),
        ]),
  ].join("\n");
};
