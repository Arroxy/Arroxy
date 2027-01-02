// The names of a paste: which of its rows stand for one, and how far their
// site has got with them.
import type { PastedName } from "@arroxy/client/pasted-names";
import type { Add, Task } from "../store.ts";
import { momentary } from "@arroxy/client/status";
import { questionOf, waitOf } from "./task.ts";

/** What a paste holds, which words it: links alone, or names with any links beside them. */
export type Held = { readonly names: number; readonly links: number };
export const heldBy = (paste: ReadonlyArray<Add>): Held => {
  const inputs = paste.flatMap((a) => a.spec.inputs);
  const names = inputs.filter((i) => i._tag === "search" && i.match !== undefined).length;
  return { names, links: inputs.length - names };
};

/** The name each row of the paste stands for, by its task's id; none for a link's. */
export const namesOf = (
  paste: ReadonlyArray<Add>,
  rows: ReadonlyArray<Task>,
): ReadonlyMap<string, PastedName> => {
  const inputs = new Map<string, Add["spec"]["inputs"]>(
    paste.map((a) => [a.ref.key, a.spec.inputs]),
  );
  return new Map(
    rows.flatMap((t) => {
      const i = t.add === undefined ? undefined : inputs.get(t.add)?.[t.inputIndex ?? 0];
      if (i?._tag !== "search" || i.match === undefined) return [];
      const { length } = i.match;
      return [[t.ref.id, { words: i.words, ...(length === undefined ? {} : { length }) }] as const];
    }),
  );
};

/**
 * What came of a name: a result taken; nothing; its site still to answer; or `list`, results of
 * which it takes none or several, as where another link of the paste has its one, which its row
 * then shows as any list's.
 */
export const cameOf = (t: Task): "found" | "nothing" | "asking" | "list" => {
  if (t.summary?.taking !== undefined) return "found";
  if (t.state._tag === "failed" || t.state._tag === "done") return "nothing";
  const q = questionOf(t);
  const entries = q?.prompts.find((p) => p._tag === "entries");
  if (q === undefined || q.pending || entries === undefined || entries.listing) return "asking";
  return entries.listed.count > 0 ? "list" : "nothing";
};

/** The notice that says why the result taken for a name may be the wrong one, if any. */
export const doubtOf = (t: Task) => t.notices.find((n) => n.code === "check_match");

/**
 * How far the names have got: those still to be answered for, and what they
 * all wait for, said once for all of them: their site's hour (`paced`) or its
 * turning this connection away (`turnedAway`), with the site and the time the
 * next one is asked.
 */
export type NamesProgress = {
  readonly count: number;
  readonly asking: ReadonlyArray<Task>;
  /** Those that found nothing, which another site may have. */
  readonly nothing: ReadonlyArray<Task>;
  readonly wait?: {
    readonly why: "paced" | "turnedAway";
    readonly site: string;
    readonly until?: string | undefined;
    /** A row that waits for it, whose Try now lets one go first. */
    readonly of: Task;
  };
};
export const progressOf = (named: ReadonlyArray<Task>): NamesProgress => {
  const asking = named.filter((t) => cameOf(t) === "asking");
  // One unticked is left out already.
  const nothing = named.filter((t) => !t.unticked && cameOf(t) === "nothing");
  const held = asking.flatMap((t) => {
    const w = waitOf(t);
    return w?._tag === "held" ? [{ t, hold: w.hold }] : [];
  });
  const away = held.find(({ hold }) => hold.code === "turned_away");
  const paced = held.find(({ hold }) => hold.code === "pacing" && !momentary(hold));
  const it = away ?? paced;
  // Some still go through: they are only being looked up.
  if (it === undefined || (away === undefined && held.length < asking.length))
    return { count: named.length, asking, nothing };
  const { site } = it.hold.params as { readonly site?: string };
  return {
    count: named.length,
    asking,
    nothing,
    wait: {
      why: away === undefined ? "paced" : "turnedAway",
      site: site ?? it.t.item?.site ?? "",
      until: it.hold.until,
      of: it.t,
    },
  };
};
