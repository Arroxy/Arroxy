// A download's record, as the extension shows it: one mark for the button,
// and one row for a list.  The core decides what a record means, and the
// clients' one reading of it says its state (client, statusOf.ts); this only
// names that state as a mark.

import { soonOver, type Status, statusOf } from "@arroxy/client/statusOf";
import type { Mark, Row, SignInAsked } from "../kinds.ts";

/** What of a task's record the core sends the extension (core, extensionMay.ts). */
export interface Task {
  readonly ref: { readonly id: string };
  readonly revision: string;
  readonly input?: { readonly url?: string };
  /** The add it came by, and whether that was made in a private window. */
  readonly add?: string;
  readonly privately?: true;
  readonly name?: string;
  readonly size?: number;
  readonly summary?: { readonly title?: string };
  /** Of a download the browser had begun: what the core says of giving the browser's up. */
  readonly tookOver?: "same_file" | "has_part" | "whole";
  readonly state: {
    readonly _tag: string;
    readonly failure?: { readonly code?: string };
    readonly question?: Asking;
  };
  readonly steps?: ReadonlyArray<{ readonly kind: string; readonly state: string }>;
  readonly actions?: ReadonlyArray<Action>;
}
export interface Action {
  readonly code: string;
  readonly params?: { readonly [name: string]: unknown };
  readonly size?: Size;
  readonly slots?: ReadonlyArray<{ readonly need?: string }>;
}
export interface Size {
  readonly count?: number;
  readonly known: boolean;
  readonly ask?: true;
}
export interface Asking {
  readonly pending?: true;
  readonly prompts?: ReadonlyArray<EntriesPrompt | LacksPrompt | { readonly _tag: string }>;
  readonly answer?: Action;
  readonly actions?: ReadonlyArray<Action>;
}
/** The link has nothing of the kind it was to be downloaded as. */
interface LacksPrompt {
  readonly _tag: "missing";
  readonly why: { readonly params?: { readonly kind?: string } };
}
export interface EntriesPrompt {
  readonly _tag: "entries";
  readonly list: {
    readonly title?: string;
    readonly entryWord?: string;
    readonly newestFirst?: true;
  };
  readonly listed: { readonly count: number; readonly of: unknown };
  readonly had: number;
  readonly total?: number;
  readonly more: boolean;
  readonly listing?: true;
  readonly looked?: number;
  readonly preselectsRest?: true;
  readonly preselectsRestUpTo?: number;
  readonly failed?: { readonly code?: string };
}

/** The task's state as every client of Arroxy's reads it. */
const stateOf = (t: Task): Status => statusOf(t as unknown as Parameters<typeof statusOf>[0]);

/** The sign-in a download waits for. */
const signInOf = (c: Status["coded"]): SignInAsked | undefined => {
  const p = c?.params as
    | (Omit<SignInAsked, "ask" | "site"> & { readonly site?: string; readonly why?: string })
    | undefined;
  if (c?.code !== "sign_in" || p?.site === undefined) return undefined;
  const { site, because, source, page, account } = p;
  if (p.why !== "ask_first") return { site, ask: "cookies" };
  return {
    site,
    ask: "yes",
    ...(because === undefined ? {} : { because }),
    ...(source === undefined ? {} : { source }),
    ...(page === undefined ? {} : { page }),
    ...(account === undefined ? {} : { account }),
  };
};

/** Whether all of it is here, so that what still runs only makes its file ready. */
const isFetched = ({ steps = [] }: Task): boolean => {
  const fetches = steps.filter((s) => s.kind === "fetch");
  return (
    fetches.length > 0 && !fetches.some((s) => ["planned", "waiting", "running"].includes(s.state))
  );
};

export const markOf = (t: Task): Mark => {
  const s = stateOf(t);
  const code = s.coded?.code;
  const share = s.ratio === undefined ? {} : { share: Math.min(1, s.ratio) };
  switch (s.tone) {
    case "done":
      return { is: "done" };
    case "cancelled":
      return { is: "new" };
    case "failed":
      return code === "not_one_video" ? { is: "several" } : { is: "failed", code: code ?? "" };
    case "paused":
      return { is: "paused", ...share };
    case "person": {
      const signIn = signInOf(s.coded);
      if (signIn) return { is: "person", code: signIn.ask === "yes" ? "ask_first" : code!, signIn };
      const lacks = t.state.question?.prompts?.find((p): p is LacksPrompt => p._tag === "missing");
      const why = lacks ? `lacks_${lacks.why?.params?.kind ?? ""}` : code;
      return { is: "person", ...(why === undefined ? {} : { code: why }) };
    }
    case "running":
      return isFetched(t) ? { is: "running", finishing: true } : { is: "running", ...share };
    case "lookingUp":
    case "lookedUp":
      return { is: "looking" };
    case "waiting": {
      const until = s.coded && "until" in s.coded ? String(s.coded.until) : undefined;
      // Waiting for a free place, or for a moment, is being in line.
      return code === undefined || soonOver({ code, until }, Date.now())
        ? { is: "line" }
        : { is: "waits", code };
    }
  }
};

/** How much of it is here, as the state's own line says it. */
const bytesOf = (t: Task, s: Status): Pick<Row, "done" | "total" | "rate"> => {
  if (!/^status\.(fetching|pausedAt)/.test(s.key))
    return t.size === undefined ? {} : { total: t.size };
  const { done, total, rate } = s.values ?? {};
  return {
    ...(typeof done === "number" ? { done } : {}),
    ...(typeof total === "number" ? { total } : {}),
    ...(typeof rate === "number" ? { rate } : {}),
  };
};
/** `mark`: how it stands, as `markOf` says it or as more is known of it. */
export const rowOf = (t: Task, mark = markOf(t)): Row => {
  const link = t.input?.url ?? "";
  return {
    id: t.ref.id,
    link,
    title: t.summary?.title ?? t.name ?? link,
    site: (URL.parse(link)?.hostname ?? "").replace(/^www\./, ""),
    mark,
    ...bytesOf(t, stateOf(t)),
    presses: (t.actions ?? []).map((a) => a.code),
  };
};
/** What needs someone first, then what goes on, then what waits, then what ended. */
const RANK: { readonly [is in Mark["is"]]: number } = {
  person: 0,
  several: 0,
  failed: 1,
  waits: 2,
  running: 3,
  looking: 3,
  opening: 3,
  closed: 3,
  paused: 4,
  line: 5,
  done: 6,
  had: 6,
  there: 6,
  new: 7,
};
export const inOrder = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> =>
  rows.toSorted((a, b) => RANK[a.mark.is] - RANK[b.mark.is]);
/** Whether it still goes on by itself. */
export const goesOn = (m: Mark): boolean =>
  m.is === "running" || m.is === "looking" || m.is === "line" || m.is === "waits";
