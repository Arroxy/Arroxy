// What the core answers a page at a time, whole.

import { Effect } from "effect";
import type { Session } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };

const every = (session: Session, ask: Obj, of: "records" | "projected") =>
  Effect.gen(function* () {
    const all: Array<Obj> = [];
    for (let after: unknown; ;) {
      const page = (yield* session.call("find", {
        ...ask,
        ...(after === undefined ? {} : { page: { after } }),
      })) as unknown as Obj;
      all.push(...((page[of] ?? []) as ReadonlyArray<Obj>));
      after = page["next"];
      if (after === undefined) return all;
    }
  });
/** Every record of a set. */
export const everyRecord = (session: Session, of: Obj) => every(session, { of }, "records");
/** Each of a set by these fields alone. */
export const everyProjected = (session: Session, of: Obj, fields: ReadonlyArray<string>) =>
  every(session, { of, fields }, "projected");
