// Reset Arroxy (ARCHITECTURE.md, Choices, profiles and settings, "Reset
// Arroxy puts back what a person ticks"): what each part would take now, the
// person's yes checked against it, and the parts one after another.
//
// Each part is ordinary writes of its owners', so what follows such a write
// follows here.  The one under way is kept in the database, so a crash or a
// Quit in its middle leaves no part half gone: the next start finishes it and
// says which parts went (`resume`, `notices`).

import { createHash } from "node:crypto";
import { Cause, Effect, Schedule } from "effect";
import type { SqlClient } from "effect/sql";
import { actions, notices, type ResetPart, resetPartNames } from "@arroxy/contract/codes";
import { english } from "./english.ts";
import { randomId } from "./ids.ts";
import type { ResetItem, Settings } from "./settings.ts";
import type { SignIns } from "./signins.ts";
import { type Micros, now, rfc3339 } from "./time.ts";
import { type Removable, type Session, type Tasks, toldOf } from "./tasks.ts";

type Obj = { readonly [k: string]: unknown };
type Part = typeof ResetPart.strict.Type;
interface Counted {
  readonly part: Part;
  readonly count: number;
  readonly services?: number;
}
/** What each part holds: the downloads, and a name for each thing the others put back. */
interface Holds extends Readonly<Record<Exclude<Part, "downloads">, ReadonlyArray<string>>> {
  readonly downloads: ReadonlyArray<Removable>;
}

const REF = { _tag: "reset_arroxy" };
// A name for a thing as it is now: one changed since has another.  Hashed,
// since a value may be a site's key, and the reset under way keeps the names.
const nameOf = (...of: ReadonlyArray<unknown>) =>
  createHash("sha256").update(JSON.stringify(of)).digest("hex").slice(0, 32);
// One for each thing an item puts back, as one choice of a profile.
const choicesOf = ({ ref, was }: ResetItem) =>
  Object.entries(was).flatMap(([key, value]) =>
    (key === "choices" ? Object.entries(value as Obj) : [["", value]]).map(([choice, v]) =>
      nameOf(ref, key, choice, v),
    ),
  );
// The writes that take `items`.
const written = (items: ReadonlyArray<ResetItem>) =>
  items.map(({ ref, patch }) => ({ ref, ...(patch === undefined ? {} : { patch }) }));

/** The reset under way as the next start needs it. */
interface ResetJob {
  /** The device that asked, whose look goes with the settings. */
  readonly device: string;
  /** What each part held at the person's yes, so nothing new since goes. */
  readonly agreed: Holds;
  readonly left: ReadonlyArray<Part>;
  readonly done: ReadonlyArray<Part>;
  readonly stayed: ReadonlyArray<Part>;
  /** When a start found it cut short: it is told once it ends. */
  readonly cut?: Micros;
}

const FINISHED = "reset_finished";
const STAYED = "reset_not_finished";
// How many records the core remembers what they held: one a question open now.
const REMEMBERED = 8;

export const makeReset = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly tasks: Pick<Tasks, "removable" | "removableUnfinished" | "removeAll">;
  readonly settings: Pick<Settings, "resetItems">;
  readonly signIns: Pick<SignIns, "resetSites">;
  /** What an import still had to bring of `part` stays behind. */
  readonly leave: (part: Part) => Effect.Effect<void>;
  /** What is kept of sites' accounts, a person's limits of each included, which goes with the sign-ins. */
  readonly forgetAccounts: Effect.Effect<void, unknown>;
  /** The AI services as the person set them, their keys with them (ai.ts), which go with the sign-ins. */
  readonly services?: {
    readonly held: Effect.Effect<ReadonlyArray<string>, unknown>;
    /** Gives the name of each account whose sign-in stays. */
    readonly forget: Effect.Effect<ReadonlyArray<string>, unknown>;
  };
  /** The person's Telegram bot, its key with it, which goes with the sign-ins (telegram.ts). */
  readonly bot?: {
    /** Names it, or nothing where there is none. */
    readonly held: Effect.Effect<ReadonlyArray<string>, unknown>;
    readonly forget: Effect.Effect<void, unknown>;
  };
  /** The web address the core calls, which goes with the sign-ins too, as it often holds a secret (webhook.ts). */
  readonly webhook?: {
    readonly held: Effect.Effect<boolean, unknown>;
    readonly forget: Effect.Effect<void, unknown>;
  };
  /** An edit, or a removal, as a client's. */
  readonly write: (
    payload: { readonly batch: ReadonlyArray<object> },
    session: Session,
    removing: boolean,
  ) => Effect.Effect<unknown, unknown>;
  readonly skip: (
    code: "reset_unconfirmed" | "reset_part_failed" | "reset_running",
    params: Obj,
  ) => Obj;
  /** The queue's record, which carries the notices, changed. */
  readonly changed: Effect.Effect<unknown>;
}) => {
  const { sql } = deps;
  const kept = Effect.map(
    sql<{ job: string }>`SELECT job FROM front_reset`.pipe(Effect.orDie),
    (rows) => (rows[0] === undefined ? undefined : (JSON.parse(rows[0].job) as ResetJob)),
  );
  const keep = (job: ResetJob) =>
    sql`INSERT OR REPLACE INTO front_reset (one, job) VALUES (1, ${JSON.stringify(job)})`;
  const forget = sql`DELETE FROM front_reset`;

  // What each part would take now, in the order they go, and the writes that
  // take it.
  const plan = (device: string) =>
    Effect.gen(function* () {
      const { rows, count, running } = yield* deps.tasks.removable;
      const {
        settings: shipped,
        signIns: accounts,
        profiles,
      } = yield* deps.settings.resetItems(device);
      const { signedIn, set, as } = yield* deps.signIns.resetSites;
      const sites = new Set([...signedIn, ...set]).size;
      const ofAccounts = accounts.sources.length + accounts.rest.length;
      const services = yield* deps.services?.held ?? Effect.succeed([]);
      const bot = yield* deps.bot?.held ?? Effect.succeed([]);
      const webhook = yield* deps.webhook?.held ?? Effect.succeed(false);
      const edit = (batch: ReadonlyArray<object>) => ({ removing: false, batch });
      const remove = (batch: ReadonlyArray<object>) => ({ removing: true, batch });
      const signin = (site: string) => ({ _tag: "signin", site });
      const parts = [
        { part: "downloads", count, running },
        {
          part: "sign_ins",
          count: sites + ofAccounts + services.length + bot.length + (webhook ? 1 : 0),
          settings: ofAccounts,
          ...(services.length === 0 ? {} : { services: services.length }),
          ...(bot.length === 0 ? {} : { telegram: true }),
          ...(webhook ? { webAddress: true } : {}),
        },
        { part: "profiles", count: profiles.length },
        { part: "settings", count: shipped.length },
      ] satisfies ReadonlyArray<Counted & Obj> as ReadonlyArray<Counted>;
      const holds: Holds = {
        downloads: rows,
        // A site signed in to again since is new.
        sign_ins: [
          ...signedIn.map((site) => nameOf("in", site, as(site))),
          ...set.map((site) => nameOf("set", site, as(site))),
          ...[...accounts.sources, ...accounts.rest].flatMap(choicesOf),
          ...services.map((name) => nameOf("service", name)),
          ...bot.map((name) => nameOf("bot", name)),
          ...(webhook ? [nameOf("webhook", "")] : []),
        ],
        profiles: profiles.map(({ ref, was }) => nameOf(ref, was)),
        settings: shipped.flatMap(choicesOf),
      };
      return {
        parts,
        holds,
        writes: {
          sign_ins: [
            edit(written(accounts.sources)),
            remove(signedIn.map((site) => ({ ref: signin(site) }))),
            edit(set.map((site) => ({ ref: signin(site), patch: { mode: null, use: null } }))),
            edit(written(accounts.rest)),
          ],
          profiles: [remove(written(profiles))],
          settings: [edit(written(shipped))],
        },
      };
    });

  const report = (
    done: ReadonlyArray<Part>,
    skipped: ReadonlyArray<Obj>,
    told: ReadonlyArray<Obj> = [],
  ): Obj => ({
    outcome: done.length > 0 ? "changed" : skipped.length > 0 ? "refused" : "unchanged",
    changed: done.map((p) => ["parts", p]),
    skipped,
    notices: told,
  });
  // That the account `name` is still signed in, which is no failure of its
  // part: its record is gone, so another reset would offer nothing to take.
  const stays = (name: string) =>
    Effect.map(now, (at): Obj => ({
      id: randomId("n"),
      code: "sign_in_stays",
      params: { name },
      message: english(notices.sign_in_stays, { name }),
      cause: notices.sign_in_stays.cause,
      at: rfc3339(at),
      actions: [],
    }));
  // What the records served last held, by their revision.
  const served = new Map<string, Holds>();
  // Whether the record a yes names held all that `part` holds now.
  const covers = (shown: Holds | undefined, part: Part, now: Holds) =>
    shown !== undefined &&
    (part === "downloads"
      ? toldOf(shown.downloads, now.downloads)
      : now[part].every((k) => shown[part].includes(k)));
  const unconfirmed = (parts: ReadonlyArray<Counted>) =>
    deps.skip("reset_unconfirmed", {
      parts: parts.map(({ part, count }) => ({ part, count })),
    });

  // Takes one part, and why not where it stays: it holds something new since,
  // as a part before it may take a while in which a phone signs in or makes a
  // profile; or a write of it failed.  `tell` hears a notice for the report,
  // whether the part went or not.
  const take = (
    job: ResetJob,
    part: Part,
    session: Session,
    tell: (notice: Obj) => void,
  ): Effect.Effect<Obj | undefined, unknown> =>
    Effect.gen(function* () {
      const failed = deps.skip("reset_part_failed", { part });
      if (part === "downloads") {
        yield* deps.leave(part);
        const ended = yield* deps.tasks.removeAll(job.agreed.downloads, session);
        if (ended !== "new") return ended === "whole" ? undefined : failed;
        return unconfirmed((yield* plan(job.device)).parts.filter((p) => p.part === part));
      }
      const { parts, holds, writes } = yield* plan(job.device);
      if (!holds[part].every((k) => job.agreed[part].includes(k)))
        return unconfirmed(parts.filter((p) => p.part === part));
      yield* deps.leave(part);
      let whole = true;
      for (const { batch, removing } of writes[part]) {
        if (batch.length === 0) continue;
        const r = (yield* deps.write({ batch }, session, removing)) as {
          readonly results: ReadonlyArray<Obj>;
        };
        if (r.results.some((x) => x["outcome"] === "refused")) whole = false;
      }
      if (part === "sign_ins") {
        yield* deps.forgetAccounts;
        for (const name of yield* deps.services?.forget ?? Effect.succeed([]))
          tell(yield* stays(name));
        yield* deps.bot?.forget ?? Effect.void;
        yield* deps.webhook?.forget ?? Effect.void;
      }
      return whole ? undefined : failed;
    }).pipe(
      Effect.catchCause((c) =>
        Cause.hasInterruptsOnly(c)
          ? Effect.failCause(c)
          : Effect.as(
              Effect.logWarning(`reset: ${part}`, c),
              deps.skip("reset_part_failed", { part }),
            ),
      ),
    );
  // A write of a reset under way, tried again for as long as the core runs
  // where the database takes none, as on a full disk: the parts go on
  // meanwhile, and no row that outlives its reset may start it again days later.
  let owed: object | undefined;
  const later = (write: Effect.Effect<unknown, unknown>) =>
    Effect.suspend(() => {
      const mine = {};
      owed = mine;
      // A later write of it, or another reset's first, stands in for this one.
      const once = Effect.suspend(() => (owed === mine ? write : Effect.void));
      return once.pipe(
        Effect.catch((e) =>
          Effect.andThen(
            Effect.logWarning("reset: what it did couldn't be kept yet", e),
            Effect.forkDetach(
              Effect.andThen(Effect.retry(once, Schedule.spaced("30 seconds")), deps.changed),
            ),
          ),
        ),
      );
    });
  // Takes the parts `job` has left, each kept as gone or stayed before the next.
  // What `take` tells is in this report alone: where a start finishes a reset
  // that a crash cut short, nobody hears that an account's sign-in stays.
  const go = (from: ResetJob, session: Session) =>
    Effect.gen(function* () {
      let job = from;
      const skipped: Array<Obj> = [];
      const told: Array<Obj> = [];
      const before = yield* kept;
      yield* keep(job);
      owed = undefined;
      // Any question open meanwhile is asked again.
      served.clear();
      // In place of an earlier one's notice.
      if (before?.cut !== undefined) yield* deps.changed;
      for (const part of from.left) {
        const why = yield* take(job, part, session, (n) => told.push(n));
        if (why !== undefined) skipped.push(why);
        job = {
          ...job,
          left: job.left.filter((p) => p !== part),
          ...(why === undefined
            ? { done: [...job.done, part] }
            : { stayed: [...job.stayed, part] }),
          agreed: { ...job.agreed, [part]: [] },
        };
        yield* later(keep(job));
      }
      if (job.cut !== undefined) yield* deps.changed;
      else yield* later(forget);
      return report(job.done, skipped, told);
    });
  // One reset at a time: two at once would each take what the other counted.
  let running = false;
  const alone = <A>(
    run: Effect.Effect<A, unknown>,
    other: Effect.Effect<A>,
  ): Effect.Effect<A, unknown> =>
    Effect.acquireUseRelease(
      Effect.sync(() => !running && (running = true)),
      (mine) => (mine ? run : other),
      (mine) => Effect.sync(() => void (mine && (running = false))),
    );

  return {
    /** The `reset_arroxy` record as `session`'s device reads it. */
    record: (session: Session) =>
      Effect.gen(function* () {
        const { parts: counted, holds } = yield* plan(session.device);
        const unfinished = yield* deps.tasks.removableUnfinished;
        const parts = counted.map((p) => (p.part === "downloads" ? { ...p, unfinished } : p));
        const revision = createHash("sha256")
          .update(JSON.stringify([parts, holds]))
          .digest("hex")
          .slice(0, 16);
        served.delete(revision);
        served.set(revision, holds);
        if (served.size > REMEMBERED) served.delete(served.keys().next().value!);
        return {
          _tag: "reset_arroxy",
          ref: REF,
          revision,
          message: actions.reset_arroxy.message,
          notices: [],
          actions: [
            {
              code: "reset_arroxy",
              message: actions.reset_arroxy.message,
              deletes: true,
              confirm: true,
              slots: [{ at: ["batch", 0, "patch"], need: "reset" }],
              call: { _tag: "edit", batch: [{ ref: REF, patch: { parts: [] } }] },
            },
          ],
          parts,
        };
      }),
    /**
     * The check of a yes (`ResetAnswer`), and `run`, which does what it
     * allows and gives the report that replaces the check's.
     */
    answer: (
      asked: { readonly parts: ReadonlyArray<Part>; readonly shown?: string },
      session: Session,
      dryRun: boolean,
    ): Effect.Effect<
      { readonly report: Obj; readonly run?: Effect.Effect<Obj, unknown> },
      unknown
    > =>
      Effect.gen(function* () {
        const { parts, holds } = yield* plan(session.device);
        const named = parts.filter((p) => asked.parts.includes(p.part));
        const some = named.filter((p) => p.count > 0);
        const shown = served.get(asked.shown ?? "");
        if (!some.every((p) => covers(shown, p.part, holds)))
          return { report: report([], [unconfirmed(named)]) };
        const left = some.map((p) => p.part);
        const check = report(left, []);
        if (dryRun || left.length === 0) return { report: check };
        const job = { device: session.device, agreed: holds, left, done: [], stayed: [] };
        return {
          report: check,
          run: alone(
            go(job, session),
            Effect.sync(() => report([], [deps.skip("reset_running", {})])),
          ),
        };
      }),
    /** Finishes a reset the core stopped in the middle of; at a start, once what the stop cut short is settled. */
    resume: Effect.gen(function* () {
      const job = yield* kept;
      if (job === undefined || (job.left.length === 0 && job.cut !== undefined)) return;
      yield* alone(
        go({ ...job, cut: yield* now }, { device: job.device, client: "core" }),
        Effect.succeed({}),
      );
    }),
    /** What the queue's record says of a reset a start had to finish, until dismissed. */
    notices: Effect.map(kept, (job) => {
      if (job?.cut === undefined || job.left.length > 0) return [];
      const at = rfc3339(job.cut);
      const told = (code: typeof FINISHED | typeof STAYED, parts: ReadonlyArray<Part>) =>
        parts.length === 0
          ? []
          : [
              {
                id: code,
                code,
                params: { parts },
                message: english(notices[code], {
                  parts: parts.map((p) => resetPartNames[p]).join(", "),
                }),
                cause: notices[code].cause,
                at,
              },
            ];
      return [...told(FINISHED, job.done), ...told(STAYED, job.stayed)];
    }),
    /** Dismisses those among `ids`; whether there were any. */
    dismiss: (ids: ReadonlyArray<string>, dryRun: boolean) =>
      Effect.gen(function* () {
        const job = yield* kept;
        if (job?.cut === undefined || job.left.length > 0) return false;
        const done = ids.includes(FINISHED) ? [] : job.done;
        const stayed = ids.includes(STAYED) ? [] : job.stayed;
        if (done.length === job.done.length && stayed.length === job.stayed.length) return false;
        if (dryRun) return true;
        yield* done.length + stayed.length === 0 ? forget : keep({ ...job, done, stayed });
        yield* deps.changed;
        return true;
      }).pipe(Effect.orDie),
  };
};
export type Reset = ReturnType<typeof makeReset>;
