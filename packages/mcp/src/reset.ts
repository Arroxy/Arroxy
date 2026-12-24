// Reset Arroxy over MCP.  What goes is the person's to say, never the
// agent's, and nothing they once allowed covers it: where the host shows
// forms, the adapter puts the parts to them as the window's question does,
// ticked as the agent named them, and a yes the agent wrote is dropped;
// elsewhere the agent is told to ask, with each part and its count, and its
// word has to be taken.

import { inOrder, type ResetPart, resetPartText, resetText, resetYes } from "@arroxy/client/reset";
import { english } from "./core.ts";
import { Ask, type Host } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };
/** The record a question shows: the parts that hold something, and what names it in the yes. */
interface Shown {
  readonly revision: string;
  readonly parts: ReadonlyArray<ResetPart>;
}

const REF = { _tag: "reset_arroxy" };
const isReset = (item: unknown): boolean =>
  ((item as Obj | null | undefined)?.["ref"] as Obj | undefined)?.["_tag"] === REF._tag;

/** Whether `payload` resets Arroxy, alone or beside other writes. */
export const resets = (payload: Obj): boolean =>
  Array.isArray(payload["batch"]) && payload["batch"].some(isReset);

// `report`: what went before this question, where some did.
const form = (shown: Shown, ticked: ReadonlyArray<string>, report: Obj): Ask => {
  const { parts } = shown;
  return new Ask(
    {
      message: [
        resetText(english, "title"),
        resetText(english, "about"),
        ...parts.map((p) => {
          const { label, hint } = resetPartText(english, p);
          return `${label}: ${hint}`;
        }),
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties: Object.fromEntries(
          parts.map((p) => [
            p.part,
            {
              type: "boolean",
              title: resetPartText(english, p).label,
              default: ticked.includes(p.part),
            },
          ]),
        ),
      },
    },
    { reset: shown, report },
  );
};

/**
 * Carries out `payload`, a call that holds one reset and nothing else, with
 * the person's yes: `read` gives a record and `edit` sends one edit.  A form
 * for them, or the edit's report, or, where the host has no forms and the
 * agent brings no yes, `askPerson.reset`: the parts to put to them.  Where
 * one holds something new since, they are asked again.
 */
export const resetWith = async (
  payload: Obj,
  { forms, round }: Host,
  read: (ref: Obj) => Promise<Obj>,
  edit: (payload: Obj) => Promise<Obj>,
): Promise<Obj | Ask> => {
  const item = (payload["batch"] as ReadonlyArray<Obj>)[0]!;
  const patch = (item["patch"] ?? {}) as Obj;
  const named = Array.isArray(patch["parts"]) ? (patch["parts"] as ReadonlyArray<string>) : [];
  const ask = async (ticked: ReadonlyArray<string>, report: Obj = {}): Promise<Obj | Ask> => {
    const record = (await read(REF)) as unknown as Shown;
    const parts = inOrder(record.parts).filter((p) => p.count > 0);
    const shown = { revision: record.revision, parts };
    if (parts.length === 0) return { ...report, asked: { outcome: "nothing_to_reset" } };
    return forms === true
      ? form(shown, ticked, report)
      : { ...report, askPerson: { reset: shown } };
  };
  // `before`: what went before the question this yes answers, if some did.
  const send = async (yes: Obj, before: Obj = {}): Promise<Obj | Ask> => {
    const answered = await edit({ ...payload, batch: [{ ...item, patch: yes }] });
    const resultsOf = (r: Obj) => (r["results"] as ReadonlyArray<Obj> | undefined) ?? [];
    const report = { ...answered, results: [...resultsOf(before), ...resultsOf(answered)] };
    const skipped = resultsOf(answered).flatMap(
      (r) => (r["skipped"] as ReadonlyArray<Obj> | undefined) ?? [],
    );
    return skipped.some((s) => s["code"] === "reset_unconfirmed")
      ? ask(yes["parts"] as ReadonlyArray<string>, report)
      : report;
  };
  if (round !== undefined) {
    const r = round.response;
    const content = r.action === "accept" ? r.content : undefined;
    const { reset: shown, report = {} } = round.state as {
      readonly reset: Shown;
      readonly report?: Obj;
    };
    const picked = shown.parts.map((p) => p.part).filter((part) => content?.[part] === true);
    return picked.length > 0
      ? send(resetYes(shown, picked), report)
      : { ...report, asked: { outcome: "kept" } };
  }
  return forms === true || patch["shown"] === undefined
    ? ask(named.length > 0 ? named : ["settings"])
    : send(patch);
};
