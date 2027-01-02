// A wait on torrents (contract, `WaitPayload`): over once each of them is downloaded,
// is gone, or goes on only with a person, such as one whose files are to be picked.

import { Effect, Stream } from "effect";
import type { SqlError } from "effect/sql";
import { type Hub, isBehind } from "../hub.ts";
import type { OwnedRecords } from "../owned.ts";

type Obj = { readonly [k: string]: unknown };
const ON_PERSON: ReadonlySet<unknown> = new Set(["choosing", "paused", "needs_you"]);

/** `ref`: one torrent, or a set, which is those it names now.  None where the one isn't there. */
export const waitOnTorrents = (o: {
  readonly records: OwnedRecords;
  readonly hub: Hub;
  readonly ref: Obj;
  readonly timeout: number | undefined;
}) =>
  Effect.gen(function* () {
    const { records, ref } = o;
    const where = ref["where"] as Obj | undefined;
    const ids =
      where === undefined
        ? [records.keyOf(ref)]
        : yield* records.keys?.(where) ?? Effect.succeed([]);
    const state = (id: string) =>
      Effect.map(records.record(id, false), (r) => {
        if (r === undefined) return [];
        const {
          finished,
          state: is,
          needs,
        } = r.fields as {
          readonly finished?: unknown;
          readonly state: string;
          readonly needs?: { readonly until?: unknown };
        };
        // Whose removal nothing tries again by itself.
        const isStuck = is === "removing" && needs !== undefined && needs.until === undefined;
        const isDone = finished !== undefined && is !== "removing";
        return [{ id, is, isDone, onPerson: isStuck || (!isDone && ON_PERSON.has(is)) }];
      });
    const look: Effect.Effect<Obj & { readonly settled: boolean }, SqlError.SqlError> = Effect.gen(
      function* () {
        const all = (yield* Effect.forEach(ids, state)).flat();
        const named = (of: ReadonlyArray<{ readonly id: string }>) => ({
          _tag: "torrent",
          where: { ids: of.map((t) => t.id) },
        });
        const held = all.filter((t) => t.onPerson);
        return {
          settled: all.every((t) => t.isDone || t.onPerson),
          groups: [...Map.groupBy(all, (t) => t.is)].map(([is, of]) => ({
            key: { state: is },
            count: of.length,
            of: named(of),
          })),
          onPerson: { count: held.length, of: named(held), tasks: [] },
        };
      },
    );
    if (where === undefined && (yield* state(ids[0]!)).length === 0) return undefined;
    const among = new Set(ids);
    // From now on, and now: its first batch says to look.
    const { events } = yield* o.hub.resume(undefined, Effect.succeed(new Set<string>()));
    const settled = events.pipe(
      Stream.filter((batch) =>
        batch.some(
          (e) =>
            isBehind(e) ||
            (e.change.type === "torrent" && e.change.progress !== true && among.has(e.change.key)),
        ),
      ),
      Stream.mapEffect(() => look),
      Stream.filter((answer) => answer.settled),
      Stream.runHead,
    );
    yield* o.timeout === undefined ? settled : Effect.timeoutOption(settled, o.timeout);
    return yield* look;
  }).pipe(Effect.scoped);
