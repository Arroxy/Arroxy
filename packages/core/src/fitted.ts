// What still leaves the core of a record the contract refuses.  A site's odd
// number, or one another version stored, would otherwise fail the whole
// answer, and with it the list, the window's start and every command that
// reads it.
//
// Only what describes a record goes alone, in the smallest part refused,
// such as one format's size: absent, it reads as not known.  A record refused
// anywhere else goes whole.  Its actions, refs, choices and questions say
// what a client may do, and cut short they could say something else: a set
// without its filter is every record there is.

import { AnyRecord } from "@arroxy/contract/records";
import { refusedAt } from "@arroxy/contract/decode";

type Path = ReadonlyArray<string | number>;
type Node = { [k: string | number]: unknown };
type Obj = { readonly [k: string]: unknown };

/**
 * What an answer left out: a part of a record, or the record whole with the
 * parts that made it so, each by its path with `*` for a list's entry.
 */
export interface LeftOut {
  readonly type: string;
  /** For a record named by an id the core made; any other ref may say what a person looked at. */
  readonly id?: string;
  readonly part?: string;
  readonly whole?: ReadonlyArray<string>;
}

/** Told what an answer left out. */
export type Unfit = (left: LeftOut) => void;

// The places in a record that only describe it; `*` is a list's entry.
const DESCRIBES = [
  "offer",
  "catalog",
  "summary",
  "duration",
  "formats",
  "chapters",
  "progress",
  "numbers.date",
  "origin.*.numbers.date",
  "files.*.arrived",
  "steps.*.progress",
  "steps.*.converted",
  "state.question.offer",
  "state.question.plan.planned.*.size",
  "state.question.plan.planned.*.converted",
  // A row of a site's page, or a comment under a video.
  "length",
  "views",
  "count",
  "likes",
  "replies",
].map((p) => p.split("."));
const describes = (p: Path) =>
  DESCRIBES.some((d) => d.length <= p.length && d.every((k, i) => k === "*" || k === p[i]));

const nameOf = (p: Path) => p.map((k) => (typeof k === "number" ? "*" : k)).join(".");

// Orders paths so that an entry comes after its later neighbours and after
// the parts inside it, and cutting one leaves the others' indexes true.
const lastFirst = (a: Path, b: Path): number => {
  const i = a.findIndex((k, i) => k !== b[i]);
  const [x, y] = [a[i], b[i]];
  if (x === undefined || y === undefined) return b.length - a.length;
  if (typeof x === "number" && typeof y === "number") return y - x;
  return String(x) < String(y) ? 1 : -1;
};

/** What names `record` as left out: its type, and its id where the core made it. */
export const leftOutOf = (record: Obj): LeftOut => {
  const type = String(record["_tag"]);
  const id = (record["ref"] as Obj | undefined)?.["id"];
  return typeof id === "string" && ["task", "result"].includes(type) ? { type, id } : { type };
};

// `record` as the contract takes it; undefined when only leaving it out will do.
const fittedRecord = (record: Obj, unfit: Unfit): Obj | undefined => {
  const named = leftOutOf(record);
  const parts: Array<string> = [];
  let fit: Obj | undefined;
  // Each round cuts what is refused, then what requires what went, so it ends.
  for (;;) {
    const refused = refusedAt(AnyRecord, fit ?? record);
    if (refused.length === 0) break;
    const beyond = refused.filter((p) => !describes(p)).map(nameOf);
    if (beyond.length > 0) {
      unfit({ ...named, whole: [...new Set(beyond)] });
      return undefined;
    }
    // JSON, as it goes out: no part of it is shared with another.
    fit ??= JSON.parse(JSON.stringify(record)) as Obj;
    const once = new Map(refused.map((p) => [JSON.stringify(p), p]));
    for (const p of [...once.values()].sort(lastFirst)) {
      const holder = p.slice(0, -1).reduce<unknown>((n, k) => (n as Node)[k], fit) as Node;
      if (Array.isArray(holder)) holder.splice(p.at(-1) as number, 1);
      else delete holder[p.at(-1)!];
      parts.push(nameOf(p));
    }
  }
  for (const part of new Set(parts)) unfit({ ...named, part });
  return fit ?? record;
};

/**
 * The answer of a read (`get`, a page of `find`, an event of `watch`) with
 * each record it holds as the contract takes it: a page without those left
 * out whole, `left` in place of such a record's event; undefined for a `get`
 * of one, and for an answer that holds no record.
 */
export const fitted = (answer: Obj, unfit: Unfit): Obj | undefined => {
  if (answer["_tag"] === "records")
    return {
      ...answer,
      records: (answer["records"] as ReadonlyArray<Obj>).flatMap((r) => {
        const fit = fittedRecord(r, unfit);
        return fit === undefined ? [] : [fit];
      }),
    };
  if (answer["_tag"] === "record") {
    const record = answer["record"] as Obj;
    const fit = fittedRecord(record, unfit);
    return fit === undefined
      ? { _tag: "left", cursor: answer["cursor"], ref: record["ref"] }
      : { ...answer, record: fit };
  }
  return "ref" in answer && "revision" in answer ? fittedRecord(answer, unfit) : undefined;
};
