// The votes for coming features this device has sent, and whether a vote asks
// first: both conveniences of this device, kept across starts like the
// sidebar's fold, and shared by the sidebar's thumbs, the collapsed menu, each
// entry's page and Settings' Privacy, which show the same state at once, as do
// the votes on their way and the one just noted, which no remount of an entry
// may forget. Where nothing can be kept, they hold for this window only.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useStore } from "@/store";

const sentKey = "arroxy.coming.voted";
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

let sent: ReadonlyArray<string> | undefined;
let asks: boolean | undefined;
let version = 0;
// The votes on their way, by feature: a second click joins the first's send.
const flying = new Map<string, Promise<boolean>>();
let noted: string | undefined;
let notedTimer: ReturnType<typeof setTimeout> | undefined;
/** How long the chip beside an entry says Noted. */
const NOTED_FOR = 4000;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const listen of listeners) listen();
};

const parse = (raw: string | null): ReadonlyArray<string> => {
  try {
    const kept: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
};
const load = () => {
  sent ??= parse(read(sentKey));
  asks ??= read(askKey) !== "0";
};

const subscribe = (listen: () => void) => {
  listeners.add(listen);
  // Another window of this device changed them.
  const other = () => {
    sent = undefined;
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
 * The ids of the features this device has voted for, whether a vote asks before
 * it goes, the ids whose vote is on its way, and the one whose vote was just
 * noted, if any.
 */
export function useVotes(): {
  readonly sent: ReadonlyArray<string>;
  readonly ask: boolean;
  readonly sending: ReadonlyArray<string>;
  readonly noted: string | undefined;
} {
  useSyncExternalStore(subscribe, () => version);
  load();
  return { sent: sent!, ask: asks!, sending: [...flying.keys()], noted };
}

const note = (id: string) => {
  noted = id;
  clearTimeout(notedTimer);
  notedTimer = setTimeout(() => {
    noted = undefined;
    changed();
  }, NOTED_FOR);
  changed();
};

/** Whether the vote for `id` has gone, from this device. */
export const voted = (id: string): boolean => {
  load();
  return sent!.includes(id);
};

/** Keeps that the vote for `id` went, so it is never sent twice. */
export const keepVote = (id: string) => {
  load();
  sent = [...sent!.filter((k) => k !== id), id];
  write(sentKey, JSON.stringify(sent));
  changed();
};

/** Turns asking before a vote goes on or off; off, a click on a thumb sends it at once. */
export const setAskBefore = (ask: boolean) => {
  asks = ask;
  write(askKey, ask ? "1" : "0");
  changed();
};

/**
 * Sends the vote for the coming feature `id` to Arroxy's makers, as the
 * feedback report it is: its name beside the app and machine line every report
 * has, no diagnostics and no contact, and it leaves the contact the form
 * remembers as it is. Answers whether it went; a vote that went is kept.
 */
export function useSendVote(): (id: string) => Promise<boolean> {
  const s = useStore();
  return useCallback(
    (id: string) => {
      const on = flying.get(id);
      if (on !== undefined) return on;
      const sending = s
        .edit([
          {
            ref: { _tag: "feedback" },
            patch: { message: `I want this: ${id}`, diagnostics: false, keepContact: true },
          },
        ])
        .then(
          (r) => {
            const result = r.results[0];
            return (
              result?.outcome === "sent" && result.notices.some((n) => n.code === "feedback_sent")
            );
          },
          () => false,
        )
        .then((went) => {
          if (went) keepVote(id);
          flying.delete(id);
          changed();
          return went;
        });
      flying.set(id, sending);
      changed();
      return sending;
    },
    [s],
  );
}

/**
 * One click on a thumb: sends the vote for `id` and says it was noted, by the
 * entry, or in a toast that it wasn't. A click while the vote is on its way
 * does nothing. `stop`: the person ticked Don't ask again, which is kept only
 * once the vote has gone. Answers whether it went.
 */
export function useVote(id: string): {
  readonly busy: boolean;
  readonly vote: (stop: boolean) => Promise<boolean>;
} {
  const s = useStore();
  const send = useSendVote();
  const busy = useVotes().sending.includes(id);
  const vote = useCallback(
    async (stop: boolean) => {
      if (flying.has(id)) return false;
      const went = await send(id);
      if (went && stop) setAskBefore(false);
      if (went) note(id);
      else s.toast({ key: "coming.vote.failed" });
      // The thumb that had focus is gone with the vote: it goes to the entry.
      const now = document.activeElement;
      if (went && (now === document.body || now?.closest("[data-sidebar=menu-action]") != null))
        document.querySelector<HTMLElement>(`[data-coming="${id}"]`)?.focus();
      return went;
    },
    [s, send, id],
  );
  return { busy, vote };
}

// Whether this window's core takes feedback, asked once per connection.
let asking: Promise<boolean> | undefined;
let offered: boolean | undefined;

/** Whether this core can send feedback at all: where it can't, no vote is offered. */
export function useVoting(): boolean {
  const s = useStore();
  const ready = s.connection._tag === "ready";
  useSyncExternalStore(subscribe, () => version);
  useEffect(() => {
    // A new connection asks again.
    if (!ready) {
      asking = undefined;
      offered = undefined;
      return;
    }
    if (asking !== undefined) return;
    const answer = s.feedback().then((record) => record !== undefined);
    asking = answer;
    void answer.then(
      (takes) => {
        if (asking !== answer) return;
        offered = takes;
        changed();
      },
      () => {
        // A refused ask is not an answer: the next entry to mount asks again.
        if (asking === answer) asking = undefined;
      },
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per connection
  }, [ready]);
  return ready && offered === true;
}
