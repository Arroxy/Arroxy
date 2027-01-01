// An item's thumbnail as a client shows it: the picture the core serves
// from `get` on the item's thumbnail ref (see docs/adr/0011-every-request-on-the-users-route.md), never the site's, as a URL
// an image element takes.  Browser-safe.
//
// A picture rarely changes, so each item's is read once and kept, as a blob
// URL, for the client's life, up to `keep` items; the oldest is let go
// first.  Its revision isn't asked again: a picture a later probe changes
// shows in the next window.  An absent thumbnail is never kept: the
// core may have none yet (the item not probed) or none now (a hold), and a
// later ask may find one.

import { refKey } from "./live.ts";

/** An item by its site and the site's own id, as the contract keys it. */
export type ItemKey = { readonly site: string; readonly id: string };

export type Thumbnails = {
  /**
   * The item's picture, or undefined while the core has none to give.  Asked for by the
   * site and the id alone, so a record's ref, which has a tag of its own, does too.
   * `stop`, aborted, says that this ask no longer waits, as where a list
   * scrolled on: once none does, the core's work on the picture ends.
   */
  readonly url: (
    /** `note`: the picture saved with the person's note at that moment of it instead. */
    item: ItemKey & { readonly note?: number },
    stop?: AbortSignal,
  ) => Promise<string | undefined>;
};

/**
 * Thumbnails read through `get`, a contract `get` that answers the record as
 * served (`thumbnail` or `absent`) and rejects when it can't, or once `stop`
 * is aborted.
 */
export const thumbnails = (
  get: (ref: object, stop: AbortSignal) => Promise<unknown>,
  keep = 500,
): Thumbnails => {
  const kept = new Map<string, string>();
  const asking = new Map<
    string,
    { readonly url: Promise<string | undefined>; readonly stop: AbortController; waiting: number }
  >();
  const letGo = (k: string) => {
    const was = kept.get(k);
    if (was) URL.revokeObjectURL(was);
    kept.delete(k);
  };
  const read = async (k: string, of: object, stop: AbortSignal): Promise<string | undefined> => {
    const r = (await get({ _tag: "thumbnail", ...of }, stop).catch(() => undefined)) as
      | { _tag?: string; type?: string; bytes?: string }
      | undefined;
    if (r?._tag !== "thumbnail" || r.bytes === undefined || stop.aborted) return undefined;
    const bytes = Uint8Array.from(atob(r.bytes), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: r.type ?? "" }));
    kept.set(k, url);
    while (kept.size > keep) letGo(kept.keys().next().value!);
    return url;
  };
  return {
    url: ({ site, id, note }, stop) => {
      const of = { item: { site, id }, ...(note === undefined ? {} : { note }) };
      const k = refKey(of);
      const has = kept.get(k);
      if (has) return Promise.resolve(has);
      if (stop?.aborted) return Promise.resolve(undefined);
      let ask = asking.get(k);
      if (ask === undefined) {
        const ends = new AbortController();
        const over = () => {
          if (asking.get(k)?.stop === ends) asking.delete(k);
        };
        ask = { url: read(k, of, ends.signal).finally(over), stop: ends, waiting: 0 };
        asking.set(k, ask);
      }
      const mine = ask;
      mine.waiting++;
      stop?.addEventListener(
        "abort",
        () => {
          if (--mine.waiting > 0 || asking.get(k) !== mine) return;
          asking.delete(k);
          mine.stop.abort();
        },
        { once: true },
      );
      return mine.url;
    },
  };
};
