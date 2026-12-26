// Asks: what the core asks a person at milestones of finished
// downloads, for feedback and for a star on GitHub.  Asks owns the count,
// the milestones, which ask stands and how an answer ends it; Host composes
// it and shows its notices, Tasks tells it of each finished download, in the
// transaction that ends the task, and Feedback tells it of a sent report.
//
// When each comes, who sees it and what ends it: ARCHITECTURE.md, What
// Arroxy asks by itself, "Feedback and a star are asked one at a time".
//
// The counts live in the one-row `asks` table and are read from it each
// time, never cached, so a rolled-back transaction can't leave memory ahead
// of the row.
// Only `at`, when an ask first stood this start, is kept in memory.
//
// `itemDone` runs inside Tasks' end transaction and calls `onChange` there.
// That is safe: the sqlite client's one connection is held by a transaction
// for its whole scope (`makeSqliteAcquirers`' semaphore, effect/sql
// SqlClient), so a reader the change wakes waits for the commit and never
// reads the old count.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { type Micros, now } from "./time.ts";
import type { AskMark } from "./uses.ts";

/** Where the star on GitHub is given. */
export const STAR_PAGE = "https://github.com/Arroxy/arroxy";

/** Who reads the notices: a person's client, an agent's, or no session at all. */
export type Audience = "person" | "agent" | "none";

/** An ask as the core's record carries it; Host's notices include it. */
export interface AskNotice {
  readonly id: string;
  readonly code: "feedback_ask" | "star_ask";
  readonly params: { readonly milestone: number };
  readonly at: Micros;
  // The feedback ask's actions: Send feedback and Not now.
  readonly feedbackAsk?: true;
  // The star ask's actions: Star on GitHub, which opens `page`, and Not now.
  readonly starAsk?: { readonly page: string; readonly starred: string };
}

// The feedback ask's milestone a count of finished downloads has reached:
// the 10th, the 100th, then every 100th; none below the 10th.
const milestoneOf = (finished: number) =>
  finished < 10 ? 0 : finished < 100 ? 10 : Math.floor(finished / 100) * 100;
// The star ask's milestone: the 25th finished download, then the 250th.
const starMilestoneOf = (finished: number) => (finished >= 250 ? 250 : finished >= 25 ? 25 : 0);

/** How long feedback sent on one's own answers a feedback ask still to come. */
const LATELY: Micros = 30 * 24 * 60 * 60 * 1_000_000;

interface Row {
  readonly finished: number;
  readonly feedback_answered: number;
  readonly star_answered: number;
  readonly starred: number;
  readonly answered_finished: number;
  readonly feedback_sent: number | null;
}

// The feedback milestone asked now, and the star one: never both, and the
// star ask waits for a download finished after the last answer.
const standing = (r: Row) => {
  const fb = milestoneOf(r.finished) > r.feedback_answered ? milestoneOf(r.finished) : 0;
  const m = starMilestoneOf(r.finished);
  const star =
    fb === 0 && r.starred === 0 && m > r.star_answered && r.finished > r.answered_finished ? m : 0;
  return { fb, star };
};

/** Star on GitHub's own id: dismissing it ends star asks for good. */
export const STARRED = "star_ask:starred";

/** Whether the person's clients read the asks: an allow-list, since ClientKind is open. */
export const isPersonsClient = (client: string): boolean =>
  client === "renderer" || client === "phone";

const isFeedbackMilestone = (n: number) => n === 10 || (n > 0 && n % 100 === 0);
const isStarMilestone = (n: number) => n === 25 || n === 250;

export const makeAsks = (deps: {
  /** Without a database nothing is counted or asked. */
  readonly sql: SqlClient.SqlClient | undefined;
  /** Whether the core asks at all: it has a feedback address. */
  readonly enabled: boolean;
  /** Called when what stands changed. */
  readonly onChange: Effect.Effect<void> | undefined;
  /** Notes marks for usage reports, in the caller's transaction where it has one. */
  readonly note?: ((marks: ReadonlyArray<AskMark>) => Effect.Effect<void>) | undefined;
}) => {
  const { sql } = deps;
  // When each standing ask first stood this start; kept only in memory, so
  // after a restart the same ask reads a new time.
  const at = new Map<string, Micros>();
  const read = (sql_: SqlClient.SqlClient) =>
    Effect.map(
      sql_<Row>`SELECT finished, feedback_answered, star_answered, starred, answered_finished,
        feedback_sent FROM asks`,
      ([row]) =>
        row ?? {
          finished: 0,
          feedback_answered: 0,
          star_answered: 0,
          starred: 0,
          answered_finished: 0,
          feedback_sent: null,
        },
    );
  const idOf = (s: { fb: number; star: number }) =>
    s.fb > 0 ? `feedback_ask:${s.fb}` : s.star > 0 ? `star_ask:${s.star}` : undefined;
  // Notes when the ask standing in `s` first stood, and forgets those no
  // longer standing, so one a rollback undid stands anew later.
  const stood = (s: { fb: number; star: number }) =>
    Effect.gen(function* () {
      const id = idOf(s);
      for (const k of at.keys()) if (k !== id) at.delete(k);
      if (id !== undefined && !at.has(id)) at.set(id, yield* now);
    });
  const changed = deps.onChange ?? Effect.void;
  // An answer is a mark only from a person's own client: an agent's dismissal
  // or report answers the ask too, and says nothing of the person.
  const note = (by: Audience, marks: ReadonlyArray<AskMark>) =>
    by === "person" && marks.length > 0 ? (deps.note?.(marks) ?? Effect.void) : Effect.void;

  return {
    /** The mark of the ask up now, for a day a person did something in the window that shows it. */
    upNow:
      sql === undefined || !deps.enabled
        ? Effect.succeed<ReadonlyArray<AskMark>>([])
        : Effect.map(read(sql), (row): ReadonlyArray<AskMark> => {
            const s = standing(row);
            return s.fb > 0 ? ["feedback_ask"] : s.star > 0 ? ["star_ask"] : [];
          }).pipe(Effect.orDie),

    /**
     * One more finished download.  Tasks calls it inside the transaction that
     * ends the task, so the count and the task's end commit together.  A
     * feedback ask it would bring is answered already where feedback went in
     * the 30 days before.
     */
    itemDone: (): Effect.Effect<void> =>
      sql === undefined
        ? Effect.void
        : Effect.gen(function* () {
            const before = standing(yield* read(sql));
            yield* sql`UPDATE asks SET finished = finished + 1`;
            const row = yield* read(sql);
            let after = standing(row);
            const sent = row.feedback_sent;
            if (before.fb === 0 && after.fb > 0 && sent !== null && (yield* now) - sent < LATELY) {
              yield* sql`UPDATE asks SET feedback_answered = ${after.fb}`;
              after = standing({ ...row, feedback_answered: after.fb });
            }
            yield* stood(after);
            if (deps.enabled && (after.fb !== before.fb || after.star !== before.star))
              yield* changed;
          }).pipe(Effect.orDie),

    /** The standing ask, only for a person's client and only where the core asks. */
    notices: (audience: Audience): Effect.Effect<ReadonlyArray<AskNotice>> =>
      sql === undefined || !deps.enabled || audience !== "person"
        ? Effect.succeed([])
        : Effect.gen(function* () {
            const s = standing(yield* read(sql));
            yield* stood(s);
            const id = idOf(s);
            if (id === undefined) return [];
            const stoodAt = at.get(id)!;
            const n: AskNotice =
              s.fb > 0
                ? {
                    id,
                    code: "feedback_ask",
                    params: { milestone: s.fb },
                    at: stoodAt,
                    feedbackAsk: true,
                  }
                : {
                    id,
                    code: "star_ask",
                    params: { milestone: s.star },
                    at: stoodAt,
                    starAsk: { page: STAR_PAGE, starred: STARRED },
                  };
            return [n];
          }).pipe(Effect.orDie),

    /**
     * A client dismissed these notices; of Asks', the ids that name the ask
     * standing now answer it: `feedback_ask:<n>` and `star_ask:<n>` with `n` a
     * milestone of that ask and at most the standing one (a stale lower real
     * id answers the current milestone; any other number answers nothing), and
     * `star_ask:starred`, Star on GitHub, which ends star asks for good.
     * Answers whether one did, or in a dry run whether it would.  `by`: whose
     * client dismissed them.
     */
    dismiss: (
      ids: ReadonlyArray<string>,
      dryRun: boolean,
      by: Audience = "none",
    ): Effect.Effect<boolean> =>
      sql === undefined || !deps.enabled
        ? Effect.succeed(false)
        : Effect.gen(function* () {
            const row = yield* read(sql);
            const s = standing(row);
            const num = (prefix: string, real: (n: number) => boolean) =>
              ids.flatMap((id) => {
                const m = new RegExp(`^${prefix}:(\\d+)$`).exec(id)?.[1];
                return m !== undefined && real(Number(m)) ? [Number(m)] : [];
              });
            const feedback =
              s.fb > 0 && num("feedback_ask", isFeedbackMilestone).some((n) => n <= s.fb);
            const star = s.star > 0 && num("star_ask", isStarMilestone).some((n) => n <= s.star);
            const starred = row.starred === 0 && ids.includes(STARRED);
            if (!feedback && !star && !starred) return false;
            if (dryRun) return true;
            if (feedback)
              yield* sql`UPDATE asks SET feedback_answered = ${s.fb},
                answered_finished = finished`;
            if (starred) yield* sql`UPDATE asks SET starred = 1, answered_finished = finished`;
            else if (star)
              yield* sql`UPDATE asks SET star_answered = ${s.star},
                answered_finished = finished`;
            yield* note(by, [
              ...(feedback ? (["feedback_ask"] as const) : []),
              // Star on GitHub pressed with no ask for it up answers none.
              ...(star || (starred && s.star > 0) ? (["star_ask"] as const) : []),
              ...(starred && s.star > 0 ? (["star_ask_yes"] as const) : []),
            ]);
            yield* changed;
            return true;
          }).pipe(Effect.orDie),

    /**
     * Feedback went out, from `by`'s client, which answers the standing
     * feedback ask or, with none standing, one that comes within 30 days.
     */
    feedbackSent: (by: Audience = "none"): Effect.Effect<void> =>
      sql === undefined || !deps.enabled
        ? Effect.void
        : Effect.gen(function* () {
            yield* sql`UPDATE asks SET feedback_sent = ${yield* now}`;
            const { fb } = standing(yield* read(sql));
            if (fb === 0) return;
            yield* sql`UPDATE asks SET feedback_answered = ${fb},
              answered_finished = finished`;
            yield* note(by, ["feedback_ask", "feedback_ask_yes"]);
            yield* changed;
          }).pipe(Effect.orDie),
  };
};
export type Asks = ReturnType<typeof makeAsks>;
