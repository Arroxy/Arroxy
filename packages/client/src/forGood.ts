// A removal's question: files the trash wouldn't take, which go for
// good only once the person says yes.  The core leaves their results as they
// are and its report offers the removal that deletes them (`delete_for_good`),
// one for each item of the call; a client asks once for all of them.  A
// thing's or a list's removal offers it as one item, for all of its results.

import { bothForget, type Forgets, forgetsIn } from "./forgets.ts";

type Obj = { readonly [k: string]: unknown };
const list = (v: unknown): ReadonlyArray<Obj> =>
  Array.isArray(v) ? (v as ReadonlyArray<Obj>) : [];
const offered = (result: Obj): Obj | undefined =>
  list(result["actions"]).find((a) => a["code"] === "delete_for_good");
const goes = (skip: Obj) => skip["code"] === "goes_for_good";

export interface ForGood {
  /** Each file that would go for good, once each, with why the trash won't take it, as its `goes_for_good` skip says. */
  readonly files: ReadonlyArray<{ readonly path: string; readonly why: string }>;
  /** The transcripts, summaries and chats their yes takes along. */
  readonly forgets: Forgets;
  /** What the person's yes sends: a `remove` of their results, as the core wrote it, good for these files alone. */
  readonly payload: { readonly batch: ReadonlyArray<Obj> };
  /** The report without its offer, for a client that shows it before it asks. */
  readonly soFar: Obj;
}

/** What `report`, a removal's, asks the person before it deletes for good; none when it asks nothing. */
export const forGoodOf = (report: Obj): ForGood | undefined => {
  const results = list(report["results"]);
  const batch = results.flatMap((r) => list((offered(r)?.["call"] as Obj | undefined)?.["batch"]));
  if (batch.length === 0) return undefined;
  const files = new Map<string, ForGood["files"][number]>();
  for (const s of results.flatMap((r) => list(r["skipped"]).filter(goes))) {
    const { path, why } = s["params"] as Obj;
    files.set(String(path), { path: String(path), why: String(why) });
  }
  return {
    files: [...files.values()],
    // A dry run took nothing yet, so the yes takes all else it listed too.
    forgets: bothForget(
      forgetsIn(report, "forGood"),
      report["dryRun"] === true ? forgetsIn(report) : undefined,
    ),
    payload: { batch },
    soFar: {
      ...report,
      results: results.map((r) => ({
        ...r,
        actions: list(r["actions"]).filter((a) => a["code"] !== "delete_for_good"),
      })),
    },
  };
};

/**
 * `report` once `done`, the report of its `payload`, came back: what it did
 * at first, and what became of each result it had asked about, of which
 * `done` alone speaks.
 */
export const afterForGood = (report: Obj, done: Obj): Obj => {
  const asked = forGoodOf(report);
  if (asked === undefined) return report;
  const skips = list(report["results"]).flatMap((r) => list(r["skipped"]));
  const again = new Set(skips.filter(goes).map((s) => (s["of"] as Obj | undefined)?.["id"]));
  return {
    ...report,
    results: [
      ...list(asked.soFar["results"]).flatMap((r) => {
        const skipped = list(r["skipped"]);
        const left = skipped.filter((s) => !again.has((s["of"] as Obj | undefined)?.["id"]));
        return left.length < skipped.length && left.length === 0 && r["outcome"] !== "removed"
          ? []
          : [{ ...r, skipped: left }];
      }),
      ...list(done["results"]),
    ],
  };
};
