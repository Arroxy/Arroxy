// What an agent's delete takes for good while every file stays: a transcript
// Arroxy made, such as a translation that was paid for, and those made of
// files that left a folder or the person's list, with the summaries and chats about them.
// Whether they go is the person's to say, never the agent's: where the host
// shows forms, the adapter asks them, once the core has said in a dry run what
// would go.  Where nothing would, it asks no one.

import { forgetsIn, forgetsText } from "@arroxy/client/forgets";
import { english } from "./core.ts";
import { inQuotes, pageWords } from "./pageWords.ts";
import type { Ask, Response } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };
interface State {
  readonly forgetting: { readonly method: string; readonly payload: Obj }; // what a yes sends
}

/** `text`: a transcript itself; `notFound`: a folder's files that aren't there; `opened`: a file taken off their list. */
type Kind = "text" | "notFound" | "opened";
const itemsOf = (payload: Obj) =>
  (Array.isArray(payload["batch"]) ? payload["batch"] : []) as ReadonlyArray<Obj>;
const refOf = (i: Obj) => (i?.["ref"] ?? {}) as Obj;
const kindOf = (method: string, i: Obj): Kind | undefined => {
  const patch = (i?.["patch"] ?? {}) as Obj;
  if (method === "remove") return refOf(i)["_tag"] === "found_file" ? "opened" : undefined;
  if (method !== "edit") return undefined;
  return patch["removeText"] !== undefined
    ? "text"
    : patch["forgetNotFound"] === true
      ? "notFound"
      : undefined;
};

/** Which of these a call is; "mixed" where it does something else too; undefined for another call, or a dry run. */
export const forgetting = (method: string, payload: Obj): Kind | "mixed" | undefined => {
  if (payload["dryRun"] === true) return undefined;
  const kinds = new Set(itemsOf(payload).map((i) => kindOf(method, i)));
  const [first] = [...kinds].filter((k) => k !== undefined);
  return first === undefined ? undefined : kinds.size > 1 ? "mixed" : first;
};

/** How many the form names; the rest are counted. */
const SHOWN = 10;
/** What `payload`, a call of `kind`, is about, in quotation marks; none where the core won't say, since the form says all else without. */
export const namesIn = async (
  kind: Kind,
  payload: Obj,
  find: (query: Obj) => Promise<Obj>,
): Promise<ReadonlyArray<string>> => {
  const idsOf = (tag: string) => [
    ...new Set(itemsOf(payload).flatMap((i) => (refOf(i)["_tag"] === tag ? [refOf(i)["id"]] : []))),
  ];
  const named = async (of: Obj, field: string) => {
    const page = await find({ of, fields: [field], page: { limit: SHOWN } });
    return ((page["projected"] ?? []) as ReadonlyArray<Obj>).map((r) =>
      String((r["fields"] as Obj)[field] ?? ""),
    );
  };
  const folders = idsOf("own_folder");
  const results = idsOf("result");
  const files = idsOf("found_file");
  try {
    const names =
      kind === "notFound"
        ? (await named({ _tag: "own_folder", where: { ids: folders } }, "path")).map(inQuotes)
        : [
            ...(results.length === 0
              ? []
              : await named({ _tag: "result", where: { ids: results } }, "message")),
            // A file of the person's own has no record but its thing's.
            ...(files.length === 0
              ? []
              : await named({ _tag: "item", where: { found: files } }, "message")),
          ].map((t) => pageWords(t, "one without a title"));
    const more = folders.length + results.length + files.length - SHOWN;
    return [...names.slice(0, SHOWN), ...(more > 0 ? [`and ${more} more`] : [])];
  } catch {
    return [];
  }
};

/**
 * The form that asks whether what `report`, the call's dry run, says goes for
 * good may go, and what comes back with the answer; undefined where nothing does.
 */
export const forgettingForm = (
  kind: Kind,
  method: string,
  payload: Obj,
  report: Obj,
  names: ReadonlyArray<string>,
): readonly [form: Ask["form"], state: State & Obj] | undefined => {
  // A transcript removed by itself is no by-product, so `forgets` counts none.
  const texts =
    kind === "text"
      ? ((report["results"] ?? []) as ReadonlyArray<Obj>).filter((r) => r["outcome"] === "changed")
          .length
      : 0;
  const line = forgetsText(english, "en", forgetsIn(report));
  if (texts === 0 && line === undefined) return undefined;
  const question = {
    text:
      texts === 1
        ? "Delete this transcript Arroxy made for good? The file stays."
        : `Delete these ${texts} transcripts Arroxy made for good? The files stay.`,
    notFound: "Forget the files that can't be found any more?",
    opened: "Take this off your files? The file itself stays where it is.",
  }[kind];
  return [
    {
      message: [question, ...names, ...(line === undefined ? [] : [line])].join("\n"),
      requestedSchema: {
        type: "object",
        properties: {
          forget: {
            type: "string",
            title: "What goes for good",
            oneOf: [
              { const: "keep", title: "Keep it" },
              {
                const: "delete",
                title: {
                  text: "Delete for good",
                  notFound: "Forget them",
                  opened: "Take off my files",
                }[kind],
              },
            ],
          },
        },
        required: ["forget"],
      },
    },
    { forgetting: { method, payload } },
  ];
};

/** The call the person's answer to that form sends; "kept" for anything but a yes, undefined when `state` is another form's. */
export const answeredForgetting = (
  state: unknown,
  r: Response,
): State["forgetting"] | "kept" | undefined => {
  const s = (state as Partial<State> | undefined)?.forgetting;
  if (s === undefined) return undefined;
  return r.action === "accept" && r.content?.["forget"] === "delete" ? s : "kept";
};
