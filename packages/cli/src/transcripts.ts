// What a result says, as lines: the paragraphs of its transcript, each led
// by when it starts; a search's hits under the result that has them; and
// which transcripts a result has, or why it has none.  Which paragraphs,
// which hits and which words match are the core's.

import { formatDay } from "@arroxy/client/format";
import { lengthText } from "@arroxy/client/length";
import { matchPieces } from "@arroxy/client/matches";
import { language, say } from "./say.ts";
import { reasonWords, type Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };

/** Text with each matched stretch between asterisks, so a match shows in plain text. */
const marked = (text: string, matches: unknown) =>
  matchPieces(text, matches as Parameters<typeof matchPieces>[1])
    .map((p) => (p.hit ? `*${p.text}*` : p.text))
    .join("");

// A moment in whole seconds, the one it falls in.
const timeOf = (r: Obj, key: string) =>
  typeof r[key] === "number" ? lengthText(Math.floor(r[key] / 1000) * 1000) : "?";

/** One paragraph: its start, then its words. */
export const passageLine = (r: Obj) =>
  `${timeOf(r, "at")}  ${marked(String(r["text"]), r["matches"])}`;

/** A paragraph in full, for `show`: from when to when, then its words. */
export const passageLines = (r: Obj) => [
  `  ${timeOf(r, "at")} to ${timeOf(r, "end")}`,
  `  ${marked(String(r["text"]), r["matches"])}`,
];

/**
 * The moments a search found in a result's transcript, each as a
 * paragraph's line, and how many more there are with the command that
 * lists every one, which `all` gives for the result's id and the transcript
 * that says them, where not its current one; then where its description
 * says the words.
 */
export const hitLines = (
  r: Obj,
  all: (result: unknown, transcript: unknown) => string,
): ReadonlyArray<string> => {
  const said = r["described"] as Obj | undefined;
  const described =
    said === undefined
      ? []
      : [`  ${say("tree.described", { text: marked(String(said["text"]), said["matches"]) })}`];
  const hits = r["hits"] as
    | { count?: number; top?: ReadonlyArray<Obj>; transcript?: Obj }
    | undefined;
  if (hits === undefined) return described;
  const top = hits.top ?? [];
  const more = (hits.count ?? top.length) - top.length;
  return [
    ...top.map((h) => `  ${passageLine(h)}`),
    ...(more > 0
      ? [
          `  ${say("tree.hitsMore", { count: more, command: all((r["ref"] as Obj)["id"], hits.transcript) })}`,
        ]
      : []),
    ...described,
  ];
};

/**
 * A page of paragraphs, each its line; when the list asked for several
 * results' (`several`), each result's ref heads its paragraphs, on every
 * page, so no line is read as another result's.
 */
export const passagePageLines = (
  records: ReadonlyArray<Obj>,
  several: boolean,
  refText: (ref: Obj) => string,
): ReadonlyArray<string> => {
  if (!several) return records.map(passageLine);
  const out: Array<string> = [];
  let under: unknown;
  for (const r of records) {
    const result = (r["ref"] as Obj)["result"];
    if (result !== under) out.push(refText({ _tag: "result", id: result }));
    under = result;
    out.push(`  ${passageLine(r)}`);
  }
  return out;
};

const dayOf = (instant: unknown) =>
  typeof instant === "string" ? formatDay(language(), instant, Date.now()) : "?";

/** Why the last asking brought no subtitles or transcript, or not in each language asked. */
export const missingText = (checked: Obj, w: Wording): string => {
  const named = (key: "languages" | "notSent") =>
    (checked[key] as ReadonlyArray<string> | undefined)?.map((l) => w.name.language(l)).join(", ");
  const languages = named("languages");
  const none = languages === undefined ? undefined : say("subtitles.noLanguage", { languages });
  const unsent = named("notSent");
  const notSent =
    unsent === undefined ? undefined : say("subtitles.notSent", { languages: unsent });
  const reason = String(checked["reason"]);
  if (none !== undefined && reason === "no_language") return none;
  const failure = checked["failure"] as Obj | undefined;
  const why = reasonWords(w, { params: { reason: failure } });
  // Then the failure is why they didn't come, not that another was left out.
  const ofThem = reason === "failed" && failure?.["code"] !== "subtitles_left_out";
  return [
    `${
      notSent !== undefined && ofThem ? notSent : w.value("TranscriptMissing", reason, reason)
    }${why === undefined ? "" : `: ${why}`}`,
    ...(none === undefined ? [] : [none]),
    ...(notSent === undefined || ofThem ? [] : [notSent]),
  ].join("; ");
};

/** The transcripts a result has, and what the last asking didn't bring, for `show`. */
export const transcriptLines = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const has = (r["transcripts"] as ReadonlyArray<Obj> | undefined) ?? [];
  const checked = r["transcriptChecked"] as Obj | undefined;
  return [
    ...has.map((t) => {
      const source = w.value("TranscriptSource", String(t["source"]), String(t["source"]));
      const spoken = typeof t["language"] === "string" ? w.name.language(t["language"]) : undefined;
      return `  ${say("tree.transcript", {
        from: spoken === undefined ? source : `${source}, ${spoken}`,
        made: dayOf(t["made"]),
        current: t["current"] === true ? "yes" : "no",
      })}`;
    }),
    ...(checked === undefined || (checked["reason"] === "had" && has.length > 0)
      ? []
      : [
          `  ${say(has.length > 0 ? "tree.notAllSubtitles" : "tree.noTranscript", {
            why: missingText(checked, w),
            at: dayOf(checked["at"]),
          })}`,
        ]),
  ];
};
