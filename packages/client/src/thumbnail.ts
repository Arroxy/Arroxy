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
   */
  readonly url: (item: ItemKey) => Promise<string | undefined>;
};

/**
 * Thumbnails read through `get`, a contract `get` that answers the record as
 * served (`thumbnail` or `absent`) and rejects when it can't.
 */
export const thumbnails = (get: (ref: object) => Promise<unknown>, keep = 500): Thumbnails => {
  const kept = new Map<string, string>();
  const asking = new Map<string, Promise<string | undefined>>();
  const letGo = (k: string) => {
    const was = kept.get(k);
    if (was) URL.revokeObjectURL(was);
    kept.delete(k);
  };
  const read = async (k: string, item: ItemKey): Promise<string | undefined> => {
    const r = (await get({ _tag: "thumbnail", item }).catch(() => undefined)) as
      | { _tag?: string; type?: string; bytes?: string }
      | undefined;
    if (r?._tag !== "thumbnail" || r.bytes === undefined) return undefined;
    const bytes = Uint8Array.from(atob(r.bytes), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: r.type ?? "" }));
    kept.set(k, url);
    while (kept.size > keep) letGo(kept.keys().next().value!);
    return url;
  };
  return {
    url: ({ site, id }) => {
      const item = { site, id };
      const k = refKey(item);
      const has = kept.get(k);
      if (has) return Promise.resolve(has);
      const was = asking.get(k);
      if (was) return was;
      const p = read(k, item).finally(() => asking.delete(k));
      asking.set(k, p);
      return p;
    },
  };
};
