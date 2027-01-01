// The yes to a write that makes many transcripts, or has an AI that can cost
// money translate them.  The core skips one with its size until a yes covers
// it (`texts_unconfirmed`), and that yes is the person's, never the agent's:
// where the host shows forms, the adapter asks them itself and drops a yes the
// agent wrote; elsewhere the agent is told to ask, and its word has to be
// taken, but only for a size the core told it, never for any size.

import { skipText } from "@arroxy/client/text";
import { english } from "./core.ts";
import type { Ask, Response } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };
interface State {
  /** `payload`: what a yes sends; `at`: where its items stand in `report`, what the call did so far. */
  readonly manyTexts: {
    readonly payload: Obj;
    readonly at: ReadonlyArray<number>;
    readonly report: Obj;
  };
}

const list = (o: Obj, key: string) =>
  (Array.isArray(o[key]) ? o[key] : []) as ReadonlyArray<Obj | undefined>;
// An item with each of its intents that make texts as `change` makes it.
const making = ["makeText", "translate", "makingText"];
const inMaking = (item: Obj | undefined, change: (intent: Obj) => Obj) => {
  const patch = item?.["patch"];
  if (typeof patch !== "object" || patch === null) return item;
  return {
    ...item,
    patch: Object.fromEntries(
      Object.entries(patch).map(([k, v]) => [
        k,
        making.includes(k) && typeof v === "object" && v !== null ? change(v as Obj) : v,
      ]),
    ),
  };
};

/** `payload` without a yes the agent can't give: any, where the person is asked in a form, else one to any size. */
export const noOwnTextsYes = (payload: Obj, forms: boolean): Obj =>
  !Array.isArray(payload["batch"])
    ? payload
    : {
        ...payload,
        batch: list(payload, "batch").map((item) =>
          inMaking(item, ({ textsOk, ...rest }) =>
            textsOk === undefined || forms || textsOk === true ? rest : { ...rest, textsOk },
          ),
        ),
      };

// Each item of a report the core skipped for its size: where it stands, and the skip.
const skipped = (report: Obj) =>
  list(report, "results").flatMap((r, at) => {
    const skip = list(r ?? {}, "skipped").find((s) => s?.["code"] === "texts_unconfirmed");
    const size = (skip?.["params"] as Obj | undefined)?.["size"] as Obj | undefined;
    return skip === undefined || size === undefined ? [] : [{ at, size, skip }];
  });
const worded = (skip: Obj) => skipText(english, skip as { readonly code: string });

/**
 * `report`, of a write with `payload`, with the yes it still wants: the form
 * that asks the person and what comes back with their answer, or the report
 * that tells the agent to, which says each size in words; undefined where the
 * core skipped none for its size.
 */
export const textsAsked = (
  report: Obj,
  payload: Obj,
  forms: boolean,
): { readonly form: readonly [Ask["form"], State & Obj] } | { readonly told: Obj } | undefined => {
  const asks = skipped(report);
  if (asks.length === 0) return undefined;
  if (!forms)
    return {
      told: {
        ...report,
        results: list(report, "results").map((r) => ({
          ...r,
          ...(r?.["skipped"] === undefined
            ? {}
            : {
                skipped: list(r, "skipped").map((s) =>
                  s?.["code"] === "texts_unconfirmed" ? { ...s, message: worded(s) } : s,
                ),
              }),
        })),
        askPerson: { textsOk: asks[0]!.size },
      },
    };
  const batch = list(payload, "batch");
  const agreed = asks.map(({ at, size }) => inMaking(batch[at], (v) => ({ ...v, textsOk: size })));
  return {
    form: [
      {
        message: [
          "An AI agent asks for this. Go ahead?",
          ...asks.map(({ skip }) => worded(skip)),
        ].join("\n"),
        requestedSchema: {
          type: "object",
          properties: {
            texts: {
              type: "string",
              title: "Transcripts",
              oneOf: [
                { const: "make", title: "Go ahead" },
                { const: "leave", title: "Don't" },
              ],
            },
          },
          required: ["texts"],
        },
      },
      {
        manyTexts: { payload: { ...payload, batch: agreed }, at: asks.map((a) => a.at), report },
      },
    ],
  };
};

/**
 * Carries out the person's answer to that form with `send`, and gives the
 * report of the whole write; undefined when `state` is another form's.
 * Anything but their yes sends nothing.  One that has grown since is asked
 * about again, as `textsAsked` says of what comes back.
 */
export const answeredTexts = async (
  state: unknown,
  r: Response,
  send: (payload: Obj) => Promise<Obj>,
): Promise<Obj | undefined> => {
  const s = (state as Partial<State> | undefined)?.manyTexts;
  if (s === undefined) return undefined;
  if (r.action !== "accept" || r.content?.["texts"] !== "make")
    return { ...s.report, asked: { outcome: "kept" } };
  const did = list(await send(s.payload), "results");
  return {
    ...s.report,
    results: list(s.report, "results").map((x, at) =>
      s.at.includes(at) ? did[s.at.indexOf(at)] : x,
    ),
  };
};
