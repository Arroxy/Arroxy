// Taking a folder of the person's own out of the Library, which leaves its
// files where they are: whether it goes is the person's to say, never the
// agent's.  Where the host shows forms, the adapter names the folders to them
// and drops a yes the agent wrote; elsewhere the agent is told to ask, with
// each folder, and its word has to be taken.

import { inQuotes } from "./pageWords.ts";
import { goesForGood } from "./trash.ts";
import { Ask, type Host, type Response } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };
interface State {
  readonly folders: Obj; // the removal a yes sends
}

const itemsOf = (payload: Obj) =>
  (Array.isArray(payload["batch"]) ? payload["batch"] : []) as ReadonlyArray<Obj>;
const refOf = (i: Obj) => (i?.["ref"] ?? {}) as Obj;
const isFolder = (i: Obj) => refOf(i)["_tag"] === "own_folder";

/** Whether a removal takes folders out of the Library; "mixed" for one of other records too. */
export const takesOut = (payload: Obj): boolean | "mixed" => {
  const items = itemsOf(payload);
  const folders = items.filter(isFolder).length;
  return folders === 0 ? false : folders === items.length ? true : "mixed";
};

/**
 * Carries out `payload`, a removal of folders alone, with the person's yes:
 * `find` reads the folders and `remove` sends the removal, a dry run first,
 * which says what goes for good with each (`forgets`).  A form for them,
 * or the removal's report, or, where the host has no forms and `ok`, the
 * folders the agent says they agreed to, doesn't name each, `askPerson.folders`.
 */
export const takeOutWith = async (
  payload: Obj,
  ok: unknown,
  { forms }: Host,
  find: (query: Obj) => Promise<Obj>,
  remove: (payload: Obj) => Promise<Obj>,
): Promise<Obj | Ask> => {
  const ids = itemsOf(payload).map((i) => refOf(i)["id"]);
  const all: Array<Obj> = [];
  let after: unknown;
  do {
    const page = await find({
      of: { _tag: "own_folder", where: {} },
      ...(after === undefined ? {} : { page: { after } }),
    });
    all.push(...((page["records"] ?? []) as ReadonlyArray<Obj>));
    after = page["next"];
  } while (after !== undefined);
  // One no longer there is nothing to ask about: the core says so of it.
  const named = all
    .filter((f) => ids.includes(refOf(f)["id"]))
    .map((f) => ({ id: refOf(f)["id"], path: String(f["path"]), files: f["files"] }));
  const agreed = forms !== true && Array.isArray(ok) ? ok : [];
  if (named.every((f) => agreed.includes(f.id))) return remove(payload);
  const report = await remove({ ...payload, dryRun: true });
  const reports = (report["results"] ?? []) as ReadonlyArray<Obj>;
  const folders = named.map((f) => {
    const forgets = reports.find((r) => refOf(r)["id"] === f.id)?.["forgets"];
    return { ...f, ...(forgets === undefined ? {} : { forgets }) };
  });
  if (forms !== true)
    return {
      asked: { outcome: "not_sent" },
      // A folder's name may be anyone's words (`untrusted.ts`).
      askPerson: { folders: folders.map((f) => ({ ...f, path: { untrusted: f.path } })) },
    };
  const one = folders.length === 1;
  return new Ask(
    {
      message: [
        `Take ${one ? "this folder" : `these ${folders.length} folders`} out of the Library? Your files stay where they are, untouched, and so do your notes. Arroxy forgets what was played there and which folders are courses.`,
        ...folders.map((f) => inQuotes(f.path)),
        ...goesForGood(report),
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties: {
          folders: {
            type: "string",
            title: one ? "The folder" : "The folders",
            oneOf: [
              { const: "keep", title: one ? "Keep it in the Library" : "Keep them in the Library" },
              { const: "take_out", title: "Take out of the Library" },
            ],
          },
        },
        required: ["folders"],
      },
    },
    { folders: payload } satisfies State,
  );
};

/** The removal the person's answer to that form sends; "kept" for anything but a yes, undefined when `state` is another form's. */
export const answeredTakeOut = (state: unknown, r: Response): Obj | "kept" | undefined => {
  const s = (state as Partial<State> | undefined)?.folders;
  if (s === undefined) return undefined;
  return r.action === "accept" && r.content?.["folders"] === "take_out" ? s : "kept";
};
