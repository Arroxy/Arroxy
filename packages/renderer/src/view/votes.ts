// The window's votes: for a coming feature, and for a language Arroxy has no
// words for. The core sends each one and keeps that it went (the contract's
// vote write and `vote` record), so a vote shows as sent on every client.
// Whether a vote asks before it goes is a convenience of this device, kept
// across starts like the sidebar's fold, and shared by every place that
// votes and by Settings' Privacy, which show the same state at once, as do
// the votes on their way and the one just noted, which no remount may
// forget. Where nothing can be kept, asking holds for this window only.
import { useCallback, useSyncExternalStore } from "react";
import { type Action, useStore, type WriteReport } from "@/store";
import type { ComingFeatureId } from "@/view/coming";

const askKey = "arroxy.coming.askBefore";

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept for this window only.
  }
};

/** A vote: for a coming feature by its id, or for a language by its tag. */
export type Vote =
  | { readonly kind: "feature"; readonly id: string }
  | { readonly kind: "language"; readonly code: string };

/** The one key a vote is known by here: `feature:library`, `language:pl`. */
export const voteKey = (v: Vote) =>
  v.kind === "feature" ? `feature:${v.id}` : `language:${v.code}`;

let asks: boolean | undefined;
let version = 0;
// The votes on their way, by key: a second click joins the first's send.
const flying = new Map<string, Promise<"went" | "gone" | "failed">>();
// The votes that went from this window, until the core's record says so too.
const went = new Set<string>();
// The languages the core answered it has words for: nothing to ask for.
const gone = new Set<string>();
let noted: string | undefined;
let notedTimer: ReturnType<typeof setTimeout> | undefined;
/** How long a vote says Noted. */
const NOTED_FOR = 4000;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const listen of listeners) listen();
};

const subscribe = (listen: () => void) => {
  listeners.add(listen);
  // Another window of this device changed whether a vote asks.
  const other = () => {
    asks = undefined;
    changed();
  };
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(listen);
    window.removeEventListener("storage", other);
  };
};

/**
 * The keys of the votes sent, from any client, whether a vote asks before it
 * goes, the keys whose vote is on its way, and the one just noted, if any.
 */
export function useVotes(): {
  readonly sent: ReadonlyArray<string>;
  readonly ask: boolean;
  readonly sending: ReadonlyArray<string>;
  readonly noted: string | undefined;
  readonly gone: ReadonlyArray<string>;
} {
  const s = useStore();
  useSyncExternalStore(subscribe, () => version);
  asks ??= read(askKey) !== "0";
  const kept = [
    ...(s.votes?.features ?? []).map((id) => voteKey({ kind: "feature", id })),
    ...(s.votes?.languages ?? []).map((code) => voteKey({ kind: "language", code })),
  ];
  return {
    sent: [...new Set([...kept, ...went])],
    ask: asks,
    sending: [...flying.keys()],
    noted,
    gone: [...gone],
  };
}

const note = (key: string) => {
  noted = key;
  clearTimeout(notedTimer);
  notedTimer = setTimeout(() => {
    noted = undefined;
    changed();
  }, NOTED_FOR);
  changed();
};

/** Turns asking before a vote goes on or off; off, a click sends it at once. */
export const setAskBefore = (ask: boolean) => {
  asks = ask;
  write(askKey, ask ? "1" : "0");
  changed();
};

// How a vote ended: it went, now or before; the core has words for its
// language, so there is nothing to ask for; or it failed.
const endOf = (r: WriteReport | undefined): "went" | "gone" | "failed" => {
  const result = r?.results[0];
  if (result?.outcome === "sent" || result?.outcome === "unchanged") return "went";
  return result?.skipped.some((s) => s.code === "language_shipped") === true ? "gone" : "failed";
};

/**
 * Sends `vote` through the core, by `action`'s call where the core offers
 * one for it, else by the vote write. Answers whether it went.
 */
export function useSendVote(): (
  vote: Vote,
  action?: Action | undefined,
) => Promise<"went" | "gone" | "failed"> {
  const s = useStore();
  return useCallback(
    (vote: Vote, action?: Action) => {
      const key = voteKey(vote);
      const on = flying.get(key);
      if (on !== undefined) return on;
      const patch =
        vote.kind === "feature"
          ? ({ kind: "feature", id: vote.id as ComingFeatureId } as const)
          : ({ kind: "language", code: vote.code } as const);
      const sending = (
        action === undefined ? s.edit([{ ref: { _tag: "vote" }, patch }]) : s.send(action)
      )
        .then(endOf, () => "failed" as const)
        .then((end) => {
          if (end === "went") went.add(key);
          if (end === "gone") gone.add(key);
          flying.delete(key);
          changed();
          return end;
        });
      flying.set(key, sending);
      changed();
      return sending;
    },
    [s],
  );
}

/**
 * One click on a vote: sends it and says it was noted, or in a toast that it
 * wasn't. A click while it is on its way does nothing. `stop`: the person
 * ticked Don't ask again, which is kept only once the vote has gone.
 * Answers whether it went.
 */
export function useVote(
  vote: Vote,
  action?: Action | undefined,
): {
  readonly busy: boolean;
  readonly vote: (stop: boolean) => Promise<boolean>;
} {
  const s = useStore();
  const send = useSendVote();
  const key = voteKey(vote);
  const busy = useVotes().sending.includes(key);
  const kind = vote.kind;
  const id = vote.kind === "feature" ? vote.id : vote.code;
  const go = useCallback(
    async (stop: boolean) => {
      if (flying.has(key)) return false;
      const end = await send(
        kind === "feature" ? { kind, id } : { kind: "language", code: id },
        action,
      );
      const ok = end === "went";
      if (ok && stop) setAskBefore(false);
      if (ok) note(key);
      // Nothing failed where the core has the language's words: the Ask just goes.
      else if (end === "failed") s.toast({ key: "coming.vote.failed" });
      return ok;
    },
    [s, send, key, kind, id, action],
  );
  return { busy, vote: go };
}

/** Whether this core takes votes: where it has no feedback address, no vote is offered. */
export function useVoting(): boolean {
  const s = useStore();
  return s.connection._tag === "ready" && s.votes !== undefined;
}
