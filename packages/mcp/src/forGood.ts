// Files a removal would delete for good, since the trash won't
// take them.  The core leaves their results as they are and offers the
// removal that deletes them, and that yes is the person's, never the
// agent's: where the host shows forms, the adapter asks them itself and
// drops a yes the agent wrote; elsewhere the agent is told to ask, with each
// file, and its word has to be taken.

import { afterForGood, type ForGood } from "@arroxy/client/forGood";
import { forgetsText } from "@arroxy/client/forgets";
import { namer, type Names } from "@arroxy/client/names";
import { skipText } from "@arroxy/client/text";
import { CallFailed, english } from "./core.ts";
import { inQuotes } from "./pageWords.ts";
import type { Ask, Response } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };
interface State {
  readonly forGood: { readonly payload: Obj; readonly report: Obj };
}

/** How many files the form names; the rest are counted. */
const SHOWN = 10;

/** `payload` without a yes to deleting for good the agent wrote itself. */
export const noOwnForGood = (payload: Obj): Obj =>
  !Array.isArray(payload["batch"])
    ? payload
    : {
        ...payload,
        batch: (payload["batch"] as ReadonlyArray<Obj>).map((item) => {
          const { forGood: _, ...rest } = item ?? {};
          return rest;
        }),
      };

/** The form that puts `asked`'s files to the person, their paths as `names` has their home, and what comes back with their answer; `report` is what the removal did so far. */
export const forGoodForm = (
  asked: ForGood,
  report: Obj,
  names: Names,
): readonly [form: Ask["form"], state: State & Obj] => {
  const n = asked.files.length;
  const goes = forgetsText(english, "en", asked.forgets);
  const own = namer(english, names);
  const name = { ...own, homeShort: (path: string) => inQuotes(own.homeShort(path)) };
  return [
    {
      message: [
        n === 1
          ? "Delete this file for good? It can't go to the trash, so it can't be brought back."
          : `Delete these ${n} files for good? They can't go to the trash, so they can't be brought back.`,
        ...asked.files
          .slice(0, SHOWN)
          .map((params) => skipText(english, { code: "goes_for_good", params }, name)),
        ...(n > SHOWN ? [`and ${n - SHOWN} more`] : []),
        ...(goes === undefined ? [] : [goes]),
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties: {
          files: {
            type: "string",
            title: n === 1 ? "The file" : "The files",
            oneOf: [
              { const: "keep", title: n === 1 ? "Keep it" : "Keep them" },
              { const: "delete", title: "Delete for good" },
            ],
          },
        },
        required: ["files"],
      },
    },
    { forGood: { payload: asked.payload, report } },
  ];
};

/**
 * Carries out the person's answer to that form with `remove`, which sends one
 * removal, and gives the whole removal's report; undefined when `state` is
 * another form's.  Anything but their yes sends nothing, and a removal that
 * fails is said beside what went before it.
 */
export const answeredForGood = async (
  state: unknown,
  r: Response,
  remove: (payload: Obj) => Promise<Obj>,
): Promise<Obj | undefined> => {
  const s = (state as Partial<State> | undefined)?.forGood;
  if (s === undefined) return undefined;
  if (r.action !== "accept" || r.content?.["files"] !== "delete")
    return { ...s.report, asked: { outcome: "kept" } };
  try {
    return afterForGood(s.report, await remove(s.payload));
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e;
    return { ...s.report, asked: { outcome: "failed", error: e.body } };
  }
};
