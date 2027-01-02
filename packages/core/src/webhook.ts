// The web address the core calls, a JSON body by POST, as a download ends or
// comes to need the person: for their own programs, such as a home's.  It runs
// no program, and takes nothing back but whether the call arrived.
//
// What callers rely on:
// - A person alone sets the address, on the core's own computer: with it the
//   core can be made to send requests inside their home network.
// - No redirect is followed and no word of an answer is read or kept but its
//   status, so the address can't be used to look around there.
// - The address often holds a secret, as its last part: it lies in a file only
//   the person can read, is told to no agent over MCP, and is in no log or report.
// - Each call is kept until it arrived, for a day, over restarts.  One that
//   arrived as the connection broke comes again: twice is better than never.
// - Calls go one after another, the oldest first.  One that is refused, or gets
//   no answer in time, is tried again on its own times and holds up no other;
//   only where nobody is there at all does the rest wait with it.
// - Each call says an `id` of its own, the same each time it comes.

import * as path from "node:path";
import Undici from "@effect/platform-node/Undici";
import { Duration, Effect, Fiber, Queue, Scope, Semaphore, Stream } from "effect";
import type { SqlError as Sql } from "effect/sql";
import { waitFields, waitKey, waitsForPerson } from "@arroxy/contract/waiting";
import { makeKeys, secretOf } from "@arroxy/os/keys";
import { nearby } from "@arroxy/os/nearby";
import type { News, NewsDesk } from "./news.ts";
import { randomId } from "./ids.ts";
import { type Did, noRecords, type OwnedRecords } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import { dispatcherFor } from "./routes.ts";
import { siteName } from "./sites.ts";
import { type Micros, now, rfc3339 } from "./time.ts";

type SqlError = Sql.SqlError;
type Obj = { readonly [k: string]: unknown };

/** What the webhook asks of the front: the contract's own reads, as the core. */
export interface WebhookReads {
  readonly get: (ref: Obj) => Effect.Effect<Obj | undefined, unknown>;
  readonly watch: (payload: Obj) => Stream.Stream<Obj, unknown>;
}
export interface Webhook {
  readonly records: OwnedRecords;
  /** Starts it once the core can be read. */
  readonly begin: (reads: WebhookReads) => Effect.Effect<void>;
  /** What Reset Arroxy's sign-ins part would take: the address, if there is one. */
  readonly held: Effect.Effect<boolean>;
  /** Takes it: the address, the calls still to arrive and what it is called for. */
  readonly forget: Effect.Effect<void, SqlError>;
}

const KEY = "";
const keyOf = () => KEY;
const refOf = () => ({ _tag: "webhook" });
export const noWebhook: Webhook = {
  records: noRecords(keyOf, refOf),
  begin: () => Effect.void,
  held: Effect.succeed(false),
  forget: Effect.void,
};

const LONGEST = 2000;
const DAY = Duration.toMillis(Duration.days(1)) * 1000;
const ANSWERS = 15_000;
// As the bot's: much of what waits for a person lifts by itself.
const SETTLED = "3 seconds";
const SECOND = 1_000_000;
/** How long after a try that failed comes the next: soon at first, an hour at most. */
const pause = (tries: number) => Math.min(3600, 10 * 2 ** (tries - 1)) * SECOND;

/**
 * The address as it is called: `typed`, with `https` where no scheme was typed
 * but for one nearby; undefined for what is no web address, or has a sign-in in it.
 */
export const webhookAddress = (typed: string): string | undefined => {
  const text = typed.trim();
  const whole = /^https?:\/\//i.test(text);
  if (text.length > LONGEST || (!whole && /^[a-z][a-z\d+.-]*:\/\//i.test(text))) return undefined;
  const plain = URL.parse(whole ? text : `http://${text}`);
  const url =
    plain !== null && !whole && !nearby(plain.hostname) ? URL.parse(`https://${text}`) : plain;
  return url === null || url.username !== "" || url.password !== "" || /^https?$/.test(url.hostname)
    ? undefined
    : url.href;
};

interface Row {
  readonly done: 0 | 1;
  readonly failed: 0 | 1;
  readonly needs_you: 0 | 1;
  readonly last_at: number | null;
  readonly outcome: "taken" | "refused" | "unreachable" | null;
  readonly status: number | null;
}
interface Went {
  readonly outcome: NonNullable<Row["outcome"]>;
  readonly status?: number;
  /** Nobody was there to take it, as no other call would be taken either. */
  readonly nobody?: true;
}
// What a connection that was never made fails with.
const NOBODY: ReadonlySet<unknown> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "EHOSTDOWN",
  "ENETUNREACH",
  "ENETDOWN",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const settable = { done: "done", failed: "failed", needsYou: "needs_you" } as const;
type Settable = keyof typeof settable;

/** What of `PartDeps` it stands on. */
export type WebhookDeps = Pick<PartDeps, "sql" | "hub" | "dataFolder"> & {
  readonly news: Pick<NewsDesk, "reader">;
  readonly settings: Pick<PartDeps["settings"], "routeTo">;
};

/** Lives as long as the scope. */
export const makeWebhook = (core: WebhookDeps): Effect.Effect<Webhook, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql, settings } = core;
    const scope = yield* Effect.scope;
    const keys = makeKeys(path.join(core.dataFolder, "webhook-address"));
    const kept = yield* Effect.promise(() => keys.get("webhook", "webhook"));
    let address = kept?.open();
    const row = Effect.map(sql<Row>`SELECT * FROM webhook`, (rows) => rows[0]!);
    const tell = core.hub.publish({ type: "webhook", key: KEY });
    const turn = (yield* Semaphore.make(1)).withPermits(1);
    // There is a call to send, or a reason to try again at once.
    const fresh = yield* Queue.sliding<void>(1);
    const ring = Effect.asVoid(Queue.offer(fresh, undefined));
    let running: Fiber.Fiber<unknown, unknown> | undefined;
    let reads: WebhookReads | undefined;

    const news = core.news.reader(
      "webhook",
      Effect.map(row, (r) =>
        address !== undefined && (r.done === 1 || r.failed === 1) ? "all" : undefined,
      ),
      { each: true },
    );

    // ---- A call.

    const post = (to: string, body: string): Effect.Effect<Went> =>
      Effect.scoped(
        Effect.gen(function* () {
          const url = new URL(to);
          const route = nearby(url.hostname)
            ? ({ _tag: "direct" } as const)
            : yield* Effect.orDie(settings.routeTo(to));
          const way = yield* Effect.acquireRelease(
            Effect.sync(() => dispatcherFor(route)),
            (d) => Effect.promise(() => d.destroy().catch(() => {})),
          );
          const called = async (signal: AbortSignal): Promise<Went> => {
            const { statusCode, body: answer } = await Undici.request(url, {
              dispatcher: way,
              method: "POST",
              headers: { "content-type": "application/json", "user-agent": "Arroxy" },
              body,
              headersTimeout: ANSWERS,
              signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWERS)]),
            });
            answer.on("error", () => {}).destroy();
            return {
              outcome: statusCode >= 200 && statusCode < 300 ? "taken" : "refused",
              status: statusCode,
            };
          };
          return yield* Effect.tryPromise({ try: called, catch: (e) => e as { code?: unknown } });
        }),
        // Why it failed may quote the address, so its code alone is looked at.
      ).pipe(
        Effect.catch((e) =>
          Effect.succeed<Went>({
            outcome: "unreachable",
            ...(NOBODY.has(e?.code) ? { nobody: true } : {}),
          }),
        ),
      );
    const went = (w: Went) =>
      Effect.gen(function* () {
        yield* sql`UPDATE webhook SET last_at = ${yield* now}, outcome = ${w.outcome},
          status = ${w.status ?? null}`;
        yield* tell;
      });

    // ---- What there is to call for.

    const queue = (bodies: ReadonlyArray<Obj>) =>
      Effect.gen(function* () {
        const at = yield* now;
        for (const body of bodies)
          yield* sql`INSERT INTO webhook_calls (body, at, next)
            VALUES (${JSON.stringify({ id: randomId("call"), ...body, at: rfc3339(at) })}, ${at}, ${at})`;
        if (bodies.length > 0) yield* Effect.andThen(tell, ring);
      });
    const named = (n: {
      readonly name: string;
      readonly link?: string;
      readonly site?: string;
    }) => ({
      title: n.name,
      ...(n.link === undefined ? {} : { link: n.link }),
      ...(n.site === undefined ? {} : { site: siteName(n.site) }),
    });
    // The files of a download that is done, as far as it is still there.
    const filesOf = (from: WebhookReads, task: string) =>
      Effect.gen(function* () {
        const t = yield* from.get({ _tag: "task", id: task });
        const ref = (t?.["result"] as Obj | undefined)?.["ref"] as Obj | undefined;
        const result = ref === undefined ? undefined : yield* from.get(ref);
        return ((result?.["files"] ?? []) as ReadonlyArray<Obj>).map((f) => ({
          path: f["path"],
          bytes: f["size"],
        }));
      });
    const ends = (from: WebhookReads) =>
      Effect.gen(function* () {
        for (;;) {
          const all = yield* news.next;
          const r = yield* row;
          const wanted = all.filter((n) => (n.what === "failed" ? r.failed : r.done) === 1);
          const bodies = yield* Effect.forEach(wanted, (n: News): Effect.Effect<Obj, unknown> =>
            n.what === "failed"
              ? Effect.succeed({ event: "failed", ...named(n), why: n.code })
              : Effect.map(filesOf(from, n.task), (files) => ({
                  event: "done",
                  ...named(n),
                  files,
                })),
          );
          yield* sql.withTransaction(
            Effect.andThen(queue(bodies), news.told(all.map((n) => n.id))),
          );
        }
      });
    const needs = (from: WebhookReads) =>
      Effect.gen(function* () {
        const waiting = new Map<string, { readonly key: string; readonly fields: Obj }>();
        const changed = yield* Queue.sliding<void>(1);
        const watched = Stream.runForEach(
          from.watch({
            of: { _tag: "task", where: waitsForPerson },
            fields: [...waitFields, "name", "site", "summary.link"],
          }),
          (e) => {
            if (e["_tag"] === "reset") waiting.clear();
            else if (e["_tag"] === "left") waiting.delete(String((e["ref"] as Obj)["id"]));
            else if (e["_tag"] === "projected") {
              const { ref, fields } = e["record"] as { ref: { id: string }; fields: Obj };
              waiting.set(ref.id, { key: waitKey(ref.id, fields), fields });
            } else if (e["_tag"] !== "live") return Effect.void;
            return Queue.offer(changed, undefined);
          },
        );
        const looked = Effect.gen(function* () {
          for (;;) {
            yield* Queue.take(changed);
            yield* Effect.sleep(SETTLED);
            yield* Queue.clear(changed);
            const by = new Map<string, Array<Obj>>();
            for (const { key, fields } of waiting.values()) {
              const all = by.get(key);
              if (all === undefined) by.set(key, [fields]);
              else all.push(fields);
            }
            const was = new Set(
              (yield* sql<{ readonly key: string }>`SELECT key FROM webhook_needs`).map(
                (r) => r.key,
              ),
            );
            const wanted = (yield* row).needs_you === 1;
            const bodies = [...by].flatMap(([key, all]) => {
              const fields = all[0]!;
              const why = (fields["trouble"] as Obj | undefined)?.["code"] ?? "question";
              return was.has(key) || !wanted
                ? []
                : [
                    {
                      event: "needs_you",
                      ...named({
                        name: String(fields["name"]),
                        ...(typeof fields["summary.link"] === "string"
                          ? { link: fields["summary.link"] }
                          : {}),
                        ...(typeof fields["site"] === "string" ? { site: fields["site"] } : {}),
                      }),
                      why,
                      downloads: all.length,
                    },
                  ];
            });
            yield* sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`DELETE FROM webhook_needs`;
                yield* sql`INSERT INTO webhook_needs (key)
                  SELECT value FROM json_each(${JSON.stringify([...by.keys()])})`;
                yield* queue(bodies);
              }),
            );
          }
        });
        yield* Effect.raceFirst(watched, looked);
      });

    // ---- Sending.

    const sent = Effect.gen(function* () {
      // Nothing answers there, so the rest waits with the one that was tried.
      let down = 0;
      for (;;) {
        const to = address;
        if (to === undefined) return;
        const at = yield* now;
        yield* sql`DELETE FROM webhook_calls WHERE at < ${at - DAY}`;
        const [call] = yield* sql<{
          readonly id: number;
          readonly body: string;
          readonly tries: number;
          readonly next: number;
        }>`SELECT id, body, tries, next FROM webhook_calls ORDER BY next, id LIMIT 1`;
        if (call === undefined || call.next > at) {
          yield* Effect.timeoutOption(
            Queue.take(fresh),
            call === undefined ? Duration.hours(1) : Duration.millis((call.next - at) / 1000),
          );
          continue;
        }
        const how = yield* post(to, call.body);
        if (how.outcome === "taken") yield* sql`DELETE FROM webhook_calls WHERE id = ${call.id}`;
        else if (how.nobody !== true)
          yield* sql`UPDATE webhook_calls SET tries = tries + 1,
            next = ${(yield* now) + pause(call.tries + 1)} WHERE id = ${call.id}`;
        yield* went(how);
        if (how.nobody !== true) {
          down = 0;
          continue;
        }
        const until = (yield* now) + pause(++down);
        yield* Effect.sleep(Duration.millis((until - (yield* now)) / 1000));
      }
    });

    const stop = Effect.suspend(() => {
      const was = running;
      running = undefined;
      return was === undefined ? Effect.void : Effect.asVoid(Fiber.interrupt(was));
    });
    const go = Effect.gen(function* () {
      yield* stop;
      const from = reads;
      if (from === undefined || address === undefined) return;
      const kept = <E>(what: string, run: Effect.Effect<unknown, E>) =>
        run.pipe(
          Effect.tapCause((c) => Effect.logError("webhook_broke", what, c)),
          Effect.sandbox,
          Effect.ignore,
          Effect.andThen(Effect.sleep("1 minute")),
          Effect.forever,
        );
      running = yield* Effect.forkIn(
        Effect.all([kept("ends", ends(from)), kept("needs", needs(from)), kept("sent", sent)], {
          concurrency: "unbounded",
        }),
        scope,
      );
    });

    // ---- Its record.

    const forgetAddress = Effect.gen(function* () {
      yield* stop;
      address = undefined;
      yield* Effect.promise(() => keys.removeAll());
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE webhook SET last_at = NULL, outcome = NULL, status = NULL`;
          yield* sql`DELETE FROM webhook_calls`;
          yield* sql`DELETE FROM webhook_needs`;
          yield* news.forget;
        }),
      );
    });
    const skipped = (code: (Did & { _tag: "skipped" })["code"], params: Obj = {}): Did => ({
      _tag: "skipped",
      code,
      params,
    });
    /** What `address` would be set to, or why there is nothing to set. */
    const wanted = (typed: unknown) => {
      const to = typed === null ? undefined : webhookAddress(String(typed));
      const secret = to === undefined ? undefined : secretOf(to);
      if (typed !== null && secret === undefined) return "refused";
      return to === address ? "same" : { to, secret };
    };

    return {
      records: {
        keyOf,
        refOf,
        keys: () => Effect.succeed([KEY]),
        record: () =>
          Effect.gen(function* () {
            const r = yield* row;
            const [{ waiting } = { waiting: 0 }] = yield* sql<{
              readonly waiting: number;
            }>`SELECT COUNT(*) AS waiting FROM webhook_calls`;
            const url = address === undefined ? undefined : new URL(address);
            return {
              message: "Webhook",
              fields: {
                hasAddress: address !== undefined,
                ...(address === undefined ? {} : { address }),
                ...(url?.protocol === "http:" && !nearby(url.hostname)
                  ? { unencrypted: true }
                  : {}),
                done: r.done === 1,
                failed: r.failed === 1,
                needsYou: r.needs_you === 1,
                waiting,
                ...(r.last_at === null
                  ? {}
                  : {
                      last: {
                        at: rfc3339(r.last_at as Micros),
                        outcome: r.outcome,
                        ...(r.status === null ? {} : { status: r.status }),
                      },
                    }),
              },
              persons: ["address"],
              actions:
                address === undefined
                  ? []
                  : [
                      { code: "test_webhook" as const, patch: { test: true } },
                      { code: "remove_webhook" as const, patch: { address: null } },
                    ],
            };
          }),
        write: (_, patch, by, dryRun) =>
          turn(
            Effect.gen(function* () {
              if (by.agent) return skipped("person_only");
              if (!by.here)
                return skipped("this_device_only", { command: "arroxy webhook address" });
              if (patch["test"] === true) {
                if (address === undefined || Object.keys(patch).length > 1)
                  return skipped("not_settable");
                if (!dryRun) {
                  const at = rfc3339(yield* now);
                  const how = yield* post(
                    address,
                    JSON.stringify({ id: randomId("call"), event: "test", at }),
                  );
                  yield* went(how);
                  // What waited while it didn't work goes now, the oldest first.
                  if (how.outcome === "taken") {
                    yield* sql`UPDATE webhook_calls SET next = at`;
                    yield* go;
                  }
                }
                return { _tag: "changed", fields: ["last"] } as Did;
              }
              const were = yield* row;
              const fields: Array<string> = (Object.keys(settable) as Array<Settable>).filter(
                (k) => patch[k] !== undefined && (patch[k] === true) !== (were[settable[k]] === 1),
              );
              const at = patch["address"] === undefined ? "same" : wanted(patch["address"]);
              if (at === "refused") return skipped("not_settable");
              if (at !== "same") fields.push("address");
              if (fields.length === 0) return { _tag: "unchanged" } as Did;
              if (!dryRun) {
                const on = (k: Settable) =>
                  patch[k] === undefined ? were[settable[k]] : patch[k] === true ? 1 : 0;
                yield* sql`UPDATE webhook SET done = ${on("done")}, failed = ${on("failed")},
                  needs_you = ${on("needsYou")}`;
                if (at !== "same") {
                  // Calls for the address before are none of this one's.
                  yield* forgetAddress;
                  if (at.to !== undefined && at.secret !== undefined) {
                    const { secret } = at;
                    yield* Effect.promise(() => keys.put("webhook", "webhook", secret));
                    address = at.to;
                    yield* go;
                  }
                }
                yield* tell;
              }
              return { _tag: "changed", fields } as Did;
            }),
          ),
      },
      begin: (from) =>
        turn(Effect.suspend(() => ((reads = from), go))).pipe(Effect.asVoid, Effect.orDie),
      held: Effect.sync(() => address !== undefined),
      forget: turn(
        Effect.gen(function* () {
          yield* forgetAddress;
          yield* sql`UPDATE webhook SET done = 1, failed = 1, needs_you = 0`;
          yield* tell;
        }),
      ),
    };
  });
