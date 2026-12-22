// A hold as the contract's records carry it (ARCHITECTURE.md, Waits, "The
// Dispatcher offers a step"): the catalog's words for its code, who moves
// it, and when it began and ends.
// Alone it is a hold on nothing a user can start now or try now, with no
// fix of its own, as an update's download held by its route; a task's
// view sets what passes it, its progress and its fixes over it.

import { holds } from "@arroxy/contract/codes";
import { english } from "./english.ts";
import type { Hold } from "./model.ts";
import { rfc3339 } from "./time.ts";

/** Who moves a hold: Arroxy on its own, or a person. */
export type Mover = "arroxy" | "person";

export const holdView = (h: Hold) => {
  const entry = holds[h.code];
  return {
    code: h.code,
    ...(Object.keys(h.params).length === 0 ? {} : { params: h.params }),
    message: english(entry.message, h.params),
    cause: entry.cause,
    movedBy: (entry.fixed?.["movedBy"] as Mover | undefined) ?? "arroxy",
    since: rfc3339(h.since),
    ...(h.until === undefined ? {} : { until: rfc3339(h.until) }),
    ...(h.check === undefined
      ? {}
      : {
          check: {
            last: rfc3339(h.check.last),
            ...(h.check.next === undefined ? {} : { next: rfc3339(h.check.next) }),
            ...(h.check.now === undefined ? {} : { now: h.check.now }),
          },
        }),
    passes: { startNow: false, tryNow: false },
    actions: [] as ReadonlyArray<never>,
  };
};
