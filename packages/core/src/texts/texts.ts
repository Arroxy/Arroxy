// Texts (ARCHITECTURE.md, Texts and answers): makes transcripts and
// translations, one at a time, in a line of its own beside downloads.  It
// hides which engine works, how a recording or a text is cut, and the order.
//
// What callers rely on:
// - A text is there when it is whole, as one more transcript in the Library.
//   What is still to be made, and what ended without its text, is kept
//   (migrations/texts.ts, `text_work`) and goes on after a restart; what can
//   cost money is `restarted` instead, and waits for the person.
// - One asked for alone goes before those of many, at the next piece.  A piece
//   that is paid for ends first, or its lines would be paid for twice.
// - It takes no download's slot, and Pause downloads stops only what still has
//   to ask a site, one asked for alone aside.
// - It publishes the result, the item and the queue whenever their
//   `makingText` changes: as `progress` where only the share done moved, at
//   most once a second, so no list counts its records again for it.
// - Before a file goes to the trash or is remade, Library calls `leaving`, which
//   ends once nothing of Texts holds the file open.
// - A step that fails, such as a write on a full drive, is done again until it
//   goes through, so nothing waits for good.

import * as path from "node:path";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Latch,
  Option,
  type Scope,
  Semaphore,
  Stream,
} from "effect";
import type { SqlClient } from "effect/sql";
import { SqlError as Sql } from "effect/sql";
import { dataFolderFiles } from "../files.ts";
import { type Hub, isBehind, itemKeyOf } from "../hub.ts";
import type { ItemKey, Library, TextFacts } from "../library.ts";
import type { By, Did, FileOwner, FileSeen, Left, Offered } from "../owned.ts";
import type { PartDeps } from "../parts.ts";
import type { Ai, Pick as AiPick, Terms } from "../ai.ts";
import type { Models } from "../models.ts";
import type { Tasks } from "../tasks.ts";
import type { TextFiles } from "../text-files.ts";
import { type Micros, now, rfc3339 } from "../time.ts";
import type { TextsSize } from "@arroxy/contract/texts";
import { heardInstead, speechDeps, speechMaker } from "./speech.ts";
import { translationDeps, translationMaker } from "./translate.ts";
import {
  type Does,
  type End,
  type Hands,
  hasText,
  type Heard,
  isTold,
  type Maker,
  type Needing,
  type Now,
  type Obj,
  type Told,
  type Wanted,
  type Why,
  type Work,
} from "./work.ts";

type SqlError = Sql.SqlError;
export type { Wanted } from "./work.ts";

/** Some of the things, such as what a list holds: `where` names them (contract, `ItemWhere`), `holds` tells whether one is among them. */
export interface Some {
  readonly where: Obj;
  readonly holds: (item: ItemKey) => boolean;
}

export interface Texts {
  /**
   * Starts what is asked for each, joins the same work under way, or says why it
   * doesn't.  An AI agent starts no translation that an AI of the person's would
   * make: it may cost them, and the video's words go there.
   */
  readonly make: (
    of: ReadonlyArray<FileOwner>,
    what: Wanted,
    by: By,
    dryRun: boolean,
  ) => Effect.Effect<Did, SqlError>;
  readonly stop: (of: ReadonlyArray<FileOwner> | Some | "all") => Effect.Effect<Did, SqlError>;
  /**
   * Begins anew what the queue's figure counts as unwritten, or what the figure
   * of `some` does; an AI agent's leaves out the translations it may not start.
   * What is left out stays counted.
   */
  readonly again: (
    ok: unknown,
    by: By,
    dryRun: boolean,
    some?: Some,
  ) => Effect.Effect<Did, SqlError>;
  readonly dismiss: (some?: Some) => Effect.Effect<Did, SqlError>;
  /**
   * `gone`: the file goes, and its texts with it.  Else another takes its place,
   * and a translation, which needs no file, goes on.
   */
  readonly leaving: (of: FileOwner, gone: boolean) => Effect.Effect<void, SqlError>;
  /** A file's work, each as the contract's `TextWork`; from memory. */
  readonly work: (of: FileOwner) => ReadonlyArray<Obj>;
  /** The same of all files of one thing, each with whose it is; from memory. */
  readonly workOn: (item: ItemKey) => ReadonlyArray<{ readonly of: FileOwner; readonly work: Obj }>;
  /** Whether a text of this file is still to come, which its Stop ends; from memory. */
  readonly going: (of: FileOwner) => boolean;
  /** The things with a file whose text stands so (refs.ts, `ItemWhere.makingText`); from memory. */
  readonly things: (states: ReadonlyArray<string>) => ReadonlyArray<ItemKey>;
  /** Those the queue's figure counts as `unwritten` (`ItemWhere.textUnwritten`); from memory. */
  readonly unwritten: () => ReadonlyArray<ItemKey>;
  /**
   * Waits until nothing goes on for a file by itself, `timeout` ms at most.
   * `held`: what is left waits for a person, for a language or for Resume.
   */
  readonly settled: (
    of: FileOwner,
    timeout: number | undefined,
  ) => Effect.Effect<{ readonly settled: boolean; readonly held: boolean }>;
  /** The queue's `makingText`; absent when there is nothing to tell. */
  readonly figure: Effect.Effect<Obj | undefined>;
  /** The same of some things alone: `now` only where it is one of theirs that is being made. */
  readonly figureOf: (some: Some) => Effect.Effect<Obj | undefined>;
  /** The things any figure may tell of now; from memory. */
  readonly told: () => ReadonlyArray<ItemKey>;
  /**
   * Whether any text is being made or in line for it, which Sleep when done waits
   * for.  One that waits for its site's answer is left out: when that goes on, in
   * a moment or after a limit of hours, Tasks tells of its asking (`dues`).
   */
  readonly busy: () => boolean;
  /** What it offers on a file, among its record's actions; called for every row of a list, so from memory. */
  readonly offers: (seen: FileSeen) => ReadonlyArray<Offered>;
}

/** Where the area is off: nothing to do and nothing under way. */
export const noTexts: Texts = {
  make: () => Effect.succeed({ _tag: "skipped", code: "not_built", params: {} }),
  stop: () => Effect.succeed({ _tag: "unchanged" }),
  again: () => Effect.succeed({ _tag: "unchanged" }),
  dismiss: () => Effect.succeed({ _tag: "unchanged" }),
  leaving: () => Effect.void,
  work: () => [],
  workOn: () => [],
  going: () => false,
  things: () => [],
  unwritten: () => [],
  settled: () => Effect.succeed({ settled: true, held: false }),
  figure: Effect.succeed(undefined),
  figureOf: () => Effect.succeed(undefined),
  told: () => [],
  busy: () => false,
  offers: () => [],
};

// How many hours of sound one press may have heard before it asks.
const HOURS = 10;
// How many videos of one site are asked for at a time: its captions are asked
// for one after another anyway, and a Stop has fewer to end.
const PER_SITE = 4;
// How often at most a share done is told, in µs.
const TOLD_EVERY: Micros = 1_000_000;
// How long one whose file was about to be moved waits, where nothing says that
// it was.
const AWAY = "1 minute";

// How long a step that failed waits before it is done again.
const AGAIN = "5 seconds";

// One in the line: `Work`, with what the line alone knows of it.
interface Mine extends Work {
  item: ItemKey;
  title: string;
  round: number;
  readonly asked: Micros;
  state: "due" | "language" | "ended";
  guess: string | undefined;
  why: Why | undefined;
  dismissed: boolean;
  /** When the site was asked for captions; only an answer since then counts. */
  askedSite: Micros | undefined;
  /** `others`: something else gets this file's text or subtitles, and the site is asked once that ends. */
  captions: "to_ask" | "asked" | "others" | "none";
  // From memory alone: what it does now, what the asking waits for, and since
  // which event its file may be on the move.
  now?: Now | undefined;
  wait?: unknown;
  away?: number | undefined;
  /** A person stopped a model it would need: it ends where its site has no captions and it needs one still. */
  stopped?: Needing | undefined;
}
interface Row {
  readonly id: number;
  readonly result: string | null;
  readonly found: string | null;
  readonly does: Does;
  readonly language: string | null;
  readonly from_sound: 0 | 1;
  readonly again: 0 | 1;
  readonly spoken: string | null;
  readonly agreed: string | null;
  readonly alone: 0 | 1;
  readonly round: number;
  readonly asked: Micros;
  readonly asked_site: Micros | null;
  readonly state: Mine["state"];
  readonly guess: string | null;
  readonly why: string | null;
  readonly dismissed: 0 | 1;
}

export interface LineDeps {
  readonly sql: SqlClient.SqlClient;
  readonly hub: Pick<Hub, "publishAll" | "since" | "current">;
  readonly facts: Library["textFacts"];
  readonly told: Library["transcriptTold"];
  readonly captions: Tasks["transcript"]["forTexts"] & {
    /** What the asking for one waits for, if anything. */
    readonly waitOf: (result: string) => Effect.Effect<unknown, unknown>;
  };
  readonly makers: { readonly speech: Maker; readonly translation: Maker };
  /** One was made, from the sound or as a translation. */
  readonly used: (does: Does) => Effect.Effect<void>;
}

// How `text_work.agreed` keeps who makes a translation, with its name and terms.
type Agreed = Pick<Work, "agreed" | "called" | "terms">;
const nobody: Agreed = {
  agreed: undefined,
  called: undefined,
  terms: { goesTo: undefined, costs: false },
};
const agreedRow = ({ agreed, called, terms }: Agreed) =>
  agreed === undefined
    ? null
    : JSON.stringify(typeof agreed === "object" ? { ...agreed, name: called, ...terms } : agreed);
const agreedOf = (row: string | null): Agreed => {
  const kept =
    row === null
      ? undefined
      : (JSON.parse(row) as "computer" | (AiPick & Terms & { readonly name?: string }));
  if (typeof kept !== "object") return { ...nobody, agreed: kept };
  const { name, goesTo, costs, ...agreed } = kept;
  return { agreed, called: name, terms: { goesTo, costs } };
};
type Size = typeof TextsSize.strict.Type;
const fieldOf: { readonly [D in Does]: string } = { speech: "makeText", translation: "translate" };
const isMedia = (f: TextFacts) => f.kind === "video" || f.kind === "audio";
// Whether the person's yes covers `size` (contract, `TextsOk`).
const covers = (ok: unknown, size: Size) => {
  if (ok === true) return true;
  if (typeof ok !== "object" || ok === null) return false;
  const yes = ok as Size;
  const ai = size.ai;
  return (
    size.videos <= yes.videos &&
    size.length <= yes.length &&
    (ai === undefined || (yes.ai !== undefined && ai.videos <= yes.ai.videos))
  );
};
// Who the person was told of: in what they said yes to, else as they pressed.
const heardIn = (ok: unknown, told?: Heard): Heard | undefined =>
  (ok as Partial<Size> | undefined)?.ai ?? told;
/** Why there is nothing to begin for one whose work goes on and isn't changed by what is asked. */
const underWay = { code: "no_text_from", params: { why: "under_way" } } as const;
// Whether one left out is as it was asked for already, rather than refused.
const nothingToDo = (l: Omit<Left, "count">) => l.params["why"] === "same_language";
// Those left out, each reason once with how many it is so for.
const counted = (left: ReadonlyArray<Omit<Left, "count">>): ReadonlyArray<Left> =>
  [...Map.groupBy(left, (l) => JSON.stringify([l.code, l.params])).values()].map((of) => ({
    ...of[0]!,
    count: of.length,
  }));
const onlySql = <A>(e: Effect.Effect<A, unknown>): Effect.Effect<A, SqlError> =>
  Effect.catch(e, (x) => (Sql.isSqlError(x) ? Effect.fail(x) : Effect.die(x)));

/** The line over `d`, for as long as the scope lasts. */
export const lineOf = (d: LineDeps): Effect.Effect<Texts, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql, hub, captions, makers } = d;
    const scope = yield* Effect.scope;
    const works = new Map<number, Mine>();
    const byOwner = new Map<string, Set<Mine>>();
    const byItem = new Map<string, Set<Mine>>();
    let lastId = 0;
    // The queue's figure tells of one round (`isOfRound`); `made`: its texts that
    // came, whose rows are gone.
    let round = 0;
    const made: Array<Pick<Mine, "item" | "does">> = [];
    let paused = false;
    // The one being made.  `cut` ends that: `stop` for good, `later` to go on
    // once its turn comes again.  `open`: ends once it lets go of the person's file.
    // `inPiece`: what it does now is paid for; `passed`: another goes first after that.
    let current:
      | {
          readonly w: Mine;
          readonly cut: Deferred.Deferred<"stop" | "later">;
          open?: Deferred.Deferred<void>;
          inPiece?: boolean;
          passed?: boolean;
        }
      | undefined;
    // One change of the line at a time.
    const turn = Semaphore.makeUnsafe(1).withPermits(1);
    const toAsk = Latch.makeUnsafe(false);
    const toMake = Latch.makeUnsafe(false);

    const under = <K>(map: Map<K, Set<Mine>>, key: K, w: Mine) => {
      const its = map.get(key);
      if (its === undefined) map.set(key, new Set([w]));
      else its.add(w);
    };
    const notUnder = <K>(map: Map<K, Set<Mine>>, key: K, w: Mine) => {
      const its = map.get(key);
      if (its?.delete(w) === true && its.size === 0) map.delete(key);
    };
    const enter = (w: Mine) => {
      works.set(w.id, w);
      under(byOwner, w.of.id, w);
      under(byItem, itemKeyOf(w.item), w);
    };
    const leave = (w: Mine) => {
      works.delete(w.id);
      notUnder(byOwner, w.of.id, w);
      notUnder(byItem, itemKeyOf(w.item), w);
    };
    const its = (of: FileOwner): ReadonlyArray<Mine> => [...(byOwner.get(of.id) ?? [])];
    const oneOf = (of: FileOwner, does: Does, to?: string) =>
      its(of).find((w) => w.does === does && (does === "speech" || w.language === to));
    const goesOn = (w: Mine) => w.state !== "ended";

    const stateOf = (w: Mine) => {
      if (w.state === "ended") return "unwritten";
      if (w.state === "language") return "language_needed";
      if (w.now !== undefined) return w.now.state;
      if (w.captions === "none") return "waiting";
      if (paused && !w.alone) return "paused";
      return w.captions === "to_ask" ? "waiting" : "asking_site";
    };
    // Which work decides when this one goes on: a translation waits for the text it
    // is made from, and so for whatever that waits for.
    const leadOf = (w: Mine): Mine =>
      (w.does === "translation" && w !== current?.w
        ? its(w.of).find((s) => s.does === "speech" && goesOn(s))
        : undefined) ?? w;
    // Whether only a person moves it on, of one that isn't over.
    const isHeld = (w: Mine) => ["language_needed", "paused"].includes(stateOf(leadOf(w)));
    // Whether it goes on with no language to be said first, if only after Resume.
    const isDue = (w: Mine) => w.state === "due" && leadOf(w).state === "due";
    // Whether the queue's figure counts it: one of an older round, left to wait for
    // its language, only once that was said.
    const isOfRound = (w: Mine) => w.round === round || isDue(w);
    const workOf = (w: Mine): Obj => {
      const state = stateOf(w);
      const { code: why, language: unknownTo, ...failed } = w.why ?? {};
      // What a person says is spoken holds for the sound, whatever the site says.
      const language = w.now?.language ?? unknownTo ?? (w.fromSound ? w.language : undefined);
      return {
        does: w.does,
        ...(w.does === "translation" ? { to: w.language } : {}),
        ...(w.agreed === undefined ? {} : { by: w.agreed }),
        ...(w.called === undefined ? {} : { byName: w.called }),
        ...(w.terms.costs ? { byCosts: true } : {}),
        state,
        since: rfc3339(w.asked),
        ...(w.now?.done === undefined ? {} : { done: w.now.done }),
        ...(state === "asking_site" && w.wait !== undefined ? { wait: w.wait } : {}),
        ...(state === "language_needed" && w.guess !== undefined ? { guess: w.guess } : {}),
        ...(why === undefined ? {} : { why, ...failed }),
        ...(language === undefined ? {} : { language }),
      };
    };
    const among = (some: Some | undefined) => (w: { readonly item: ItemKey }) =>
      some === undefined || some.holds(w.item);
    const unwritten = (some?: Some) =>
      [...works.values()].filter(
        (w) =>
          w.state === "ended" &&
          w.round === round &&
          !w.dismissed &&
          w.why?.code !== "stopped" &&
          among(some)(w),
      );
    const thingsOf = (of: ReadonlyArray<{ readonly item: ItemKey }>): ReadonlyArray<ItemKey> => [
      ...new Map(of.map((w) => [itemKeyOf(w.item), w.item])).values(),
    ];

    const tell = (of: Iterable<Mine>, progress = false) => {
      const more = progress ? { progress: true as const } : {};
      const results = new Set<string>();
      const items = new Set<string>();
      for (const w of of) {
        if (w.of._tag === "result") results.add(w.of.id);
        items.add(itemKeyOf(w.item));
      }
      if (items.size === 0) return Effect.void;
      return hub.publishAll([
        ...[...results].map((key) => ({ type: "result" as const, key, ...more })),
        ...[...items].map((key) => ({ type: "item" as const, key, ...more })),
        { type: "queue" as const, key: "", ...more },
      ]);
    };

    // ---- What is kept.  Memory changes first and says what clients read, and the
    // rows follow for the next start; but what is begun is kept first (`begin`).

    const save = (of: ReadonlyArray<Mine>) =>
      Effect.flatMap(now, (at) =>
        sql.withTransaction(
          Effect.forEach(
            of,
            (w) => sql`UPDATE text_work SET language = ${w.language ?? null},
              from_sound = ${w.fromSound ? 1 : 0}, agreed = ${agreedRow(w)}, spoken = ${w.spoken ?? null}, alone = ${w.alone ? 1 : 0}, round = ${w.round},
              asked_site = ${w.askedSite ?? null}, state = ${w.state}, guess = ${w.guess ?? null},
              why = ${w.why === undefined ? null : JSON.stringify(w.why)},
              ended = CASE WHEN ${w.state} = 'ended' THEN coalesce(ended, ${at}) END,
              dismissed = ${w.dismissed ? 1 : 0}
              WHERE id = ${w.id}`,
            { discard: true },
          ),
        ),
      );
    const idsOf = (of: ReadonlyArray<Mine>) => JSON.stringify(of.map((w) => w.id));
    const forgetRows = (of: ReadonlyArray<Mine>) => sql`DELETE FROM text_work
      WHERE id IN (SELECT value FROM json_each(${idsOf(of)}))`;
    const forget = (of: ReadonlyArray<Mine>) =>
      Effect.gen(function* () {
        for (const w of of) {
          leave(w);
          yield* makers[w.does].drop(w);
        }
        yield* forgetRows(of);
      });
    // Has the rows say all that memory says, after a step that couldn't write its own.
    const saveAll = Effect.suspend(() =>
      sql.withTransaction(
        Effect.andThen(
          sql`DELETE FROM text_work
            WHERE id NOT IN (SELECT value FROM json_each(${JSON.stringify([...works.keys()])}))`,
          save([...works.values()]),
        ),
      ),
    );
    const came = (of: ReadonlyArray<Mine>) =>
      Effect.suspend(() => {
        made.push(...of.filter(isOfRound).map(({ item, does }) => ({ item, does })));
        return forget(of);
      });
    const endAs = (w: Mine, why: Why) => {
      if (isDue(w)) w.round = round;
      w.state = "ended";
      w.why = why;
      w.now = undefined;
      w.wait = undefined;
      w.captions = "none";
    };
    // Its site has no captions, so only its sound is left.
    const toSound = (w: Mine) =>
      Effect.gen(function* () {
        const needs = w.stopped === undefined ? [] : yield* w.stopped([w]);
        w.stopped = undefined;
        if (needs.length > 0) endAs(w, { code: "stopped" });
        else w.captions = "none";
        yield* save([w]);
      });
    // Ends what is being made, if it is one of these.
    const cutOff = (of: ReadonlyArray<Mine>, how: "stop" | "later") =>
      current !== undefined && of.includes(current.w)
        ? Effect.asVoid(Deferred.succeed(current.cut, how))
        : Effect.void;

    // ---- The one being made.

    const isReady = (w: Mine) =>
      w.state === "due" &&
      w.away === undefined &&
      (w.does === "speech" ? w.captions === "none" : leadOf(w) === w);
    // One asked for alone first, then one that was cut off for such, so no more
    // than one of many is ever kept half heard.
    const before = (a: Mine, b: Mine) =>
      Number(b.alone) - Number(a.alone) ||
      Number(b.kept !== undefined) - Number(a.kept !== undefined) ||
      a.id - b.id;
    const next = () => {
      let first: Mine | undefined;
      for (const w of works.values())
        if (isReady(w) && (first === undefined || before(w, first) < 0)) first = w;
      return first;
    };
    // After any change that may give the line something to do.
    const goOn = Effect.suspend(() => {
      const first = next();
      const passed =
        current !== undefined && !current.w.alone && first?.alone === true ? current : undefined;
      if (passed?.inPiece === true) passed.passed = true;
      return Effect.andThen(
        passed === undefined || passed.inPiece === true ? Effect.void : cutOff([passed.w], "later"),
        Effect.andThen(toAsk.open, toMake.open),
      );
    });

    const makeOne = (w: Mine) =>
      Effect.gen(function* () {
        const mine = { w, cut: yield* Deferred.make<"stop" | "later">() } as NonNullable<
          typeof current
        >;
        current = mine;
        let toldAt = 0;
        const say = (n: Now) =>
          Effect.gen(function* () {
            const was = w.now;
            w.now = n;
            const moved = was?.state !== n.state || was.language !== n.language;
            const at = yield* now;
            if (!moved && at - toldAt < TOLD_EVERY) return;
            toldAt = at;
            yield* tell([w], !moved);
          });
        const exit = yield* makers[w.does]
          .make(w, {
            now: say,
            holding: (use) =>
              Effect.suspend(() => {
                // About to be moved, and about to be cut off.
                if (w.away !== undefined) return Effect.never;
                const open = Deferred.makeUnsafe<void>();
                mine.open = open;
                return Effect.ensuring(use, Deferred.succeed(open, undefined));
              }),
            piece: (use) =>
              Effect.suspend(() => {
                if (mine.passed === true)
                  return Effect.andThen(Deferred.succeed(mine.cut, "later"), Effect.never);
                mine.inPiece = true;
                return Effect.ensuring(
                  use,
                  Effect.sync(() => void (mine.inPiece = false)),
                );
              }),
          })
          .pipe(Effect.raceFirst(Deferred.await(mine.cut)), Effect.exit);
        yield* turn(
          Effect.gen(function* () {
            current = undefined;
            w.now = undefined;
            // Forgotten meanwhile, or another in its place.
            if (works.get(w.id) !== w) return yield* makers[w.does].drop(w);
            if (Exit.isFailure(exit)) {
              yield* Effect.logWarning(`a text wasn't made: ${Cause.pretty(exit.cause)}`);
              endAs(w, { code: "failed" });
            } else if (exit.value === "later") {
              // One whose file is about to be moved is told of once that is over.
              if (w.away === undefined) yield* tell([w]);
              // Stopped before it had let go.
              if (w.state !== "due") yield* makers[w.does].drop(w);
              return;
            } else if (exit.value !== "stop") yield* ends(w, exit.value);
            if (works.get(w.id) !== w) return;
            if (w.state !== "due") yield* makers[w.does].drop(w);
            yield* save([w]);
            yield* tell([w]);
            // What is read has changed, also where its row couldn't be written.
          }).pipe(Effect.onError(() => tell([w]))),
        ).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.andThen(
                  Effect.logWarning("how a text ended wasn't kept", cause),
                  surely(turn(saveAll), true),
                ),
          ),
        );
      });
    const ends = (w: Mine, end: End) =>
      Effect.gen(function* () {
        if (end._tag === "made" || end._tag === "gone") {
          if (end._tag === "made") yield* d.used(w.does);
          yield* end._tag === "made" ? came([w]) : forget([w]);
          return yield* tell([w]);
        }
        // Its Stop came as it ended.
        if (w.state === "ended") return;
        if (end._tag === "language") {
          // The person said it while it was being guessed.
          if ((w.does === "speech" ? w.language : w.spoken) !== undefined) return;
          w.state = "language";
          w.guess = end.guess;
          return;
        }
        endAs(w, end.why);
        if (end.others === undefined) return;
        const due = [...works.values()].filter((o) => o.does === w.does && o.state === "due");
        const same = new Set<Work>(yield* end.others(due));
        // Those whose site may still give captions need none of what failed yet.
        const ended: Array<Mine> = [];
        for (const o of due.filter((x) => same.has(x)))
          if (o.captions === "none") {
            endAs(o, end.why);
            yield* makers[o.does].drop(o);
            ended.push(o);
          } else if (end.why.code === "stopped") o.stopped = end.others;
        yield* save(ended);
        yield* tell(ended);
      });

    // ---- Asking sites for captions, a few videos of each at a time.

    // How many of each site's are asked for now.
    const askedNow = () => {
      const asked = new Map<string, number>();
      for (const w of works.values())
        if (w.state === "due" && (w.captions === "asked" || w.captions === "others"))
          asked.set(w.item.site, (asked.get(w.item.site) ?? 0) + 1);
      return asked;
    };
    const isFull = (asked: ReadonlyMap<string, number>, w: Mine) =>
      (asked.get(w.item.site) ?? 0) >= PER_SITE;
    const ask = turn(
      Effect.gen(function* () {
        const was = paused;
        paused = yield* captions.paused;
        const line = [...works.values()].filter(
          (w) => w.state === "due" && w.does === "speech" && w.captions !== "none",
        );
        if (was !== paused) yield* tell(line.filter((w) => !w.alone));
        const asked = askedNow();
        const moved: Array<Mine> = [];
        yield* Effect.gen(function* () {
          for (const w of line.filter((x) => x.captions === "to_ask").sort(before)) {
            if (!w.alone && (paused || isFull(asked, w))) continue;
            moved.push(w);
            w.askedSite = yield* now;
            yield* save([w]);
            const did = yield* captions.ask(w.of.id, !w.alone);
            if (did === "none") yield* toSound(w);
            else {
              w.captions = did === "started" ? "asked" : "others";
              asked.set(w.item.site, (asked.get(w.item.site) ?? 0) + 1);
            }
          }
        }).pipe(Effect.ensuring(Effect.suspend(() => tell(moved))));
        // Also for one whose row couldn't be written the time before.
        yield* toMake.open;
      }),
    );

    // Looks at files again after a change of their records: whether they are still
    // there, a text came some other way, or their site answered.  `upTo`: the
    // newest event it follows.
    const look = (ids: ReadonlySet<string>, upTo: number) =>
      turn(
        Effect.gen(function* () {
          const of = [...ids].flatMap((id) => [...(byOwner.get(id) ?? [])]);
          if (of.length === 0) return;
          const facts = yield* d.facts([...new Map(of.map((w) => [w.of.id, w.of])).values()]);
          const moved: Array<Mine> = [];
          yield* Effect.gen(function* () {
            for (const w of of) {
              const f = facts.get(w.of.id);
              if (f === undefined) {
                moved.push(w);
                yield* cutOff([w], "stop");
                yield* forget([w]);
                continue;
              }
              if (itemKeyOf(f.item) !== itemKeyOf(w.item)) {
                notUnder(byItem, itemKeyOf(w.item), w);
                w.item = f.item;
                under(byItem, itemKeyOf(w.item), w);
              }
              w.title = f.title;
              if (w.away !== undefined && upTo > w.away) w.away = undefined;
              if (w.does !== "speech") continue;
              if (!w.fromSound && hasText(f)) {
                moved.push(w);
                yield* cutOff([w], "stop");
                // Its own, told of before the work on it has ended.
                if (f.texts.some((t) => t.source === "speech")) yield* d.used("speech");
                yield* came([w]);
                continue;
              }
              if (w.state !== "due" || w.captions === "none" || w.captions === "to_ask") continue;
              if (captions.going(w.of.id)) {
                const wait = yield* captions.waitOf(w.of.id);
                if (JSON.stringify(wait) === JSON.stringify(w.wait)) continue;
                w.wait = wait;
                moved.push(w);
              } else {
                moved.push(w);
                yield* answered(w, true);
              }
            }
          }).pipe(Effect.ensuring(Effect.suspend(() => tell(moved))));
          yield* goOn;
        }),
      );
    // What the site's answer comes to for one it is no longer asked for.  `live`:
    // told nothing, a person stopped it; else a stop of Arroxy did.
    const answered = (w: Mine, live: boolean) =>
      Effect.gen(function* () {
        w.wait = undefined;
        const { missing } =
          w.captions === "others" || w.askedSite === undefined
            ? { missing: undefined }
            : yield* d.told(w.of.id, w.askedSite);
        if (w.captions === "others" || (missing === undefined && !live)) w.captions = "to_ask";
        else if (missing === undefined) endAs(w, { code: "stopped" });
        else if (heardInstead(missing)) yield* toSound(w);
        else
          endAs(w, {
            code: "site",
            ...(missing.failure === undefined
              ? {}
              : {
                  failure: {
                    code: String(missing.failure["code"]),
                    params: (missing.failure["params"] ?? {}) as object,
                  },
                }),
          });
        yield* save([w]);
      });

    // ---- A start: what the last one left.

    for (const r of yield* sql<Row>`SELECT * FROM text_work ORDER BY id`) {
      const w: Mine = {
        id: r.id,
        of:
          r.result === null
            ? { _tag: "found_file", id: r.found! }
            : { _tag: "result", id: r.result },
        does: r.does,
        language: r.language ?? undefined,
        fromSound: r.from_sound === 1,
        again: r.again === 1,
        spoken: r.spoken ?? undefined,
        ...agreedOf(r.agreed),
        item: { site: "", id: "" },
        title: "",
        alone: r.alone === 1,
        round: r.round,
        asked: r.asked,
        state: r.state,
        guess: r.guess ?? undefined,
        why: r.why === null ? undefined : (JSON.parse(r.why) as Why),
        dismissed: r.dismissed === 1,
        askedSite: r.asked_site ?? undefined,
        captions:
          r.does === "speech" && r.result !== null && r.from_sound === 0 && r.state === "due"
            ? "to_ask"
            : "none",
      };
      enter(w);
      lastId = Math.max(lastId, r.id);
      round = Math.max(round, r.round);
    }
    const left = [...works.values()];
    if (left.length > 0) {
      const facts = yield* d.facts([...new Map(left.map((w) => [w.of.id, w.of])).values()]);
      // Any other goes on, as it is sent only while it costs nothing (`Ai.answer`).
      const restarted = left.filter((w) => w.state === "due" && w.terms.costs);
      for (const w of restarted) endAs(w, { code: "restarted" });
      yield* save(restarted);
      const over: Array<Mine> = [];
      for (const w of left) {
        const f = facts.get(w.of.id);
        if (f === undefined || (w.does === "speech" && !w.fromSound && hasText(f))) {
          over.push(w);
          continue;
        }
        leave(w);
        w.item = f.item;
        w.title = f.title;
        enter(w);
      }
      yield* forget(over);
    }

    const logged = <A>(e: Effect.Effect<A, unknown>) => Effect.ignoreCause(e, { log: true });
    // Done again until it goes through: nothing else would wake what it left waiting.
    const surely = (step: Effect.Effect<unknown, unknown>, tried = false): Effect.Effect<void> =>
      Effect.catchCause(Effect.asVoid(step), (cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.gen(function* () {
              if (!tried) yield* Effect.logWarning("a step of the texts' line failed", cause);
              yield* Effect.sleep(AGAIN);
              yield* surely(step, true);
            }),
      );
    // The files whose records changed, looked at together.
    const seen = new Set<string>();
    let seenTo = hub.current();
    const toLook = Latch.makeUnsafe(false);
    const changes = (yield* hub.since(seenTo)) ?? Stream.empty;
    const watch = Stream.runForEach(changes, (e) => {
      seenTo = e.seq;
      if (isBehind(e)) for (const id of byOwner.keys()) seen.add(id);
      else if (e.change.progress === true) return Effect.void;
      else if (e.change.type === "queue") return captionsLeft() ? toAsk.open : Effect.void;
      else if (e.change.type === "result") {
        if (!byOwner.has(e.change.key)) return Effect.void;
        seen.add(e.change.key);
      } else if (e.change.type === "item") {
        for (const w of byItem.get(e.change.key) ?? [])
          if (w.of._tag === "found_file") seen.add(w.of.id);
      } else return Effect.void;
      return toLook.open;
    });
    const captionsLeft = () =>
      [...works.values()].some((w) => w.state === "due" && w.captions !== "none");
    const loop = (latch: Latch.Latch, step: Effect.Effect<unknown, unknown>) =>
      Effect.forkIn(
        Effect.forever(Effect.andThen(latch.await, Effect.andThen(latch.close, surely(step)))),
        scope,
      );
    yield* Effect.forkIn(
      Effect.gen(function* () {
        // Until then nobody can say which captions are being asked for already.
        yield* captions.known;
        yield* surely(
          turn(
            Effect.suspend(() =>
              Effect.forEach(
                [...works.values()].filter((w) => w.state === "due" && w.captions === "to_ask"),
                (w) =>
                  Effect.gen(function* () {
                    if (captions.going(w.of.id))
                      w.captions = captions.asking(w.of.id) ? "asked" : "others";
                    else if (w.askedSite !== undefined) yield* answered(w, false);
                  }),
                { discard: true },
              ),
            ),
          ),
        );
        yield* Effect.forkIn(logged(watch), scope);
        yield* loop(
          toLook,
          Effect.suspend(() => {
            const ids = new Set(seen);
            seen.clear();
            return Effect.onError(look(ids, seenTo), () =>
              Effect.sync(() => ids.forEach((id) => seen.add(id))),
            );
          }),
        );
        yield* loop(toAsk, ask);
        yield* loop(
          toMake,
          Effect.whileLoop({
            while: () => next() !== undefined,
            body: () => logged(makeOne(next()!)),
            step: () => {},
          }),
        );
        yield* goOn;
      }).pipe(logged),
      scope,
    );

    // ---- What a person asks.

    // The round of a text asked for now: with none left but what waits for a language,
    // the count starts over, or days later it would still tell of the texts asked for then.
    const roundNow = () => ([...works.values()].some(isDue) ? round : round + 1);
    type Begun = Pick<Mine, "does" | "language" | "fromSound" | "again" | "alone">;
    // Begins these in the round `next`, each anew where it had ended, the translations
    // among them `by` that one; `along` go into that round as they are.  All of it or,
    // where it can't be written, nothing.
    const begin = (
      groups: ReadonlyArray<{
        readonly of: ReadonlyArray<{ readonly of: FileOwner; readonly facts: TextFacts }>;
        readonly as: Begun;
      }>,
      next: number,
      by: Agreed,
      along: ReadonlyArray<Mine> = [],
    ) =>
      Effect.gen(function* () {
        const at = yield* now;
        const fresh: Array<Mine> = [];
        for (const { of, as } of groups)
          for (const { of: owner, facts } of of)
            fresh.push({
              ...as,
              // One that was to be made anew still is, where that ended before its end.
              again: as.again || oneOf(owner, as.does, as.language)?.again === true,
              ...(as.does === "translation" ? by : nobody),
              id: ++lastId,
              of: owner,
              item: facts.item,
              title: facts.title,
              round: next,
              asked: at,
              state: "due",
              spoken: undefined,
              guess: undefined,
              why: undefined,
              dismissed: false,
              askedSite: undefined,
              captions:
                as.does === "speech" && owner._tag === "result" && !as.fromSound
                  ? "to_ask"
                  : "none",
            });
        const old = fresh.flatMap((w) => oneOf(w.of, w.does, w.language) ?? []);
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* forgetRows(old);
            yield* sql`UPDATE text_work SET round = ${next}
              WHERE id IN (SELECT value FROM json_each(${idsOf(along)}))`;
            yield* sql`INSERT INTO text_work
                (id, result, found, does, language, from_sound, again, agreed, alone, round, asked,
                  state)
              SELECT value ->> 'id', value ->> 'result', value ->> 'found', value ->> 'does',
                value ->> 'language', value ->> 'fromSound', value ->> 'again', value ->> 'agreed',
                value ->> 'alone', ${next}, ${at}, 'due'
              FROM json_each(${JSON.stringify(
                fresh.map((w) => ({
                  id: w.id,
                  [w.of._tag === "result" ? "result" : "found"]: w.of.id,
                  does: w.does,
                  language: w.language,
                  fromSound: w.fromSound ? 1 : 0,
                  again: w.again ? 1 : 0,
                  agreed: agreedRow(w) ?? undefined,
                  alone: w.alone ? 1 : 0,
                })),
              )})`;
          }),
        );
        if (next !== round) made.length = 0;
        round = next;
        for (const w of along) w.round = next;
        for (const w of old) leave(w);
        for (const w of fresh) enter(w);
        for (const w of old) yield* makers[w.does].drop(w);
        return fresh;
      });
    // Joins the work under way with what is asked now, or says that this changes nothing.
    const join = (w: Mine, what: Wanted, alone: boolean) => {
      if (what._tag !== "speech") {
        const first = alone && !w.alone;
        w.alone ||= alone;
        return first;
      }
      // Asked for anew, it may get its model again.
      w.stopped = undefined;
      const other = what.language !== undefined && what.language !== w.language;
      const sound = what.fromSound && !w.fromSound;
      const answers = w.state === "language" && what.language !== undefined;
      const first = alone && !w.alone;
      if (!other && !sound && !answers && !first) return false;
      if (other) w.language = what.language;
      w.alone ||= alone;
      if (answers) {
        w.state = "due";
        w.guess = undefined;
      }
      if (sound) {
        w.fromSound = true;
        w.captions = "none";
        w.wait = undefined;
      }
      return true;
    };
    // The work going on for another file of a thing.
    const goingOf = (item: ItemKey, does: Does, to: string | undefined) =>
      [...(byItem.get(itemKeyOf(item)) ?? [])]
        .filter((w) => goesOn(w) && w.does === does && (does === "speech" || w.language === to))
        // One that asks for its language before one that needs no answer.
        .sort((a, b) => Number(b.state === "language") - Number(a.state === "language"))[0];
    // The size a write asks about first (contract, texts.ts, `TextsSize`), if it does: what may be
    // `heard` past so many hours, and all of it where `ai` is to be asked about.
    const sizeOf = (
      heard: ReadonlyArray<TextFacts>,
      translated: ReadonlyArray<TextFacts>,
      ai: Told | undefined,
    ): Size | undefined => {
      const of = ai === undefined ? heard : [...heard, ...translated];
      const length = of.reduce((n, f) => n + (f.length ?? 0), 0);
      const unknownLength = of.filter((f) => f.length === undefined).length;
      // One whose length nobody knows counts as an hour, or thousands would begin unasked.
      if (ai === undefined && length / 3_600_000 + unknownLength <= HOURS) return undefined;
      return {
        videos: of.length,
        length,
        ...(unknownLength === 0 ? {} : { unknownLength }),
        ...(ai === undefined
          ? {}
          : {
              ai: {
                pick: ai.pick,
                name: ai.name,
                videos: translated.length,
                ...(ai.costs ? { costs: true } : {}),
              },
            }),
      } as Size;
    };
    // What a write asks before it begins these, where the person's yes, `ok`, doesn't cover it: whether
    // so much may be heard, and whether `ai` may have the words.  That is asked where they `heard` of
    // another or of no cost, and for several that cost; with `names`, whatever it costs.
    const questionOf = (
      ok: unknown,
      hearing: ReadonlyArray<TextFacts>,
      translated: ReadonlyArray<TextFacts>,
      ai: Told | undefined,
      heard: Heard | undefined,
      names: boolean,
    ): Did | undefined => {
      const untold = ai !== undefined && (heard === undefined || !isTold(heard, ai));
      const asks = names || untold || (ai?.costs === true && translated.length > 1);
      const size = sizeOf(hearing, translated, asks ? ai : undefined);
      return size === undefined || (!untold && covers(ok, size))
        ? undefined
        : { _tag: "skipped", code: "texts_unconfirmed", params: { size } };
    };
    /** Who makes what is begun now, under what the person `heard`. */
    const agreedOn = (
      who: Hands | undefined,
      ai: Told | undefined,
      heard: Heard | undefined,
    ): Agreed => ({
      agreed: who,
      called: ai?.name,
      terms: { goesTo: ai?.goesTo, costs: heard?.costs === true },
    });

    /** Whether `by` may not have these made, as no one but Arroxy itself may make them for an AI agent. */
    const barred = (by: By, who: Hands | undefined) => by.agent && who !== "computer";
    const make: Texts["make"] = (of, what, by, dryRun) =>
      onlySql(
        turn(
          Effect.gen(function* (): Effect.gen.Return<Did, unknown> {
            const facts = yield* d.facts(of);
            const alone = of.length === 1;
            const who = yield* makers[what._tag].named(
              what._tag === "translation" ? what.by : undefined,
            );
            const to = what._tag === "translation" ? what.to : what.language;
            // A translation is made of a text that is there, or on its way.
            const without = (owner: FileOwner, f: TextFacts) =>
              what._tag === "translation" &&
              !hasText(f) &&
              !f.reading &&
              !its(owner).some((w) => w.does === "speech" && goesOn(w));
            const left: Array<Omit<Left, "count">> = [];
            const fresh: Array<{ of: FileOwner; facts: TextFacts }> = [];
            const going: Array<Mine> = [];
            const saidNow: Array<Mine> = [];
            for (const owner of of) {
              const f = facts.get(owner.id);
              if (f === undefined) left.push({ code: "not_found", params: {} });
              // Words that are there can be translated without a video or sound.
              else if (!isMedia(f) && !(what._tag === "translation" && hasText(f)))
                left.push({ code: "no_text_from", params: { why: "no_media" } });
              else if (without(owner, f))
                left.push({ code: "no_text_from", params: { why: "no_text" } });
              else {
                // The language said answers its translations that wait for it.
                if (what._tag === "speech" && what.language !== undefined)
                  saidNow.push(
                    ...its(owner).filter((x) => x.does === "translation" && x.state === "language"),
                  );
                const own = oneOf(owner, what._tag, to);
                const w =
                  what.ofThings === true && (own === undefined || !goesOn(own))
                    ? (goingOf(f.item, what._tag, to) ?? own)
                    : own;
                const another = w !== undefined && w.of.id !== owner.id;
                const theirs = another ? (yield* d.facts([w.of])).get(w.of.id) : undefined;
                // What was to be made anew, and ended before it was, isn't there yet.
                const judged = yield* makers[what._tag].judge(
                  another ? w.of : owner,
                  theirs ?? f,
                  what._tag === "translation" && w?.again === true
                    ? { ...what, again: true }
                    : what,
                  who,
                );
                if (typeof judged === "object") left.push(judged);
                else if (w !== undefined && goesOn(w)) going.push(w);
                else if (judged === "begin") fresh.push({ of: owner, facts: f });
              }
            }
            if (fresh.length > 0 && barred(by, who))
              return { _tag: "skipped", code: "person_only", params: {}, others: counted(left) };
            const those = fresh.map((x) => x.facts);
            const ai = those.length > 0 ? yield* makers[what._tag].told(who) : undefined;
            // A press that says nothing of it told of no cost.
            const heard =
              heardIn(what.ok, what._tag === "translation" ? what.told : undefined) ??
              (ai && { pick: ai.pick });
            const [hearing, translated] = what._tag === "speech" ? [those, []] : [[], those];
            const question = questionOf(what.ok, hearing, translated, ai, heard, false);
            if (question !== undefined) return question;
            const others = counted([
              ...left.filter((l) => !nothingToDo(l)),
              ...left.filter(nothingToDo),
            ]);
            // `joined`: how many that go on are changed by what is asked now.
            const did = (begun: number, joined: number): Did => {
              const count = begun + saidNow.length + joined;
              // A translation that goes on is only moved ahead: nothing is begun, by whoever was named.
              const moved = what._tag === "translation" ? joined : 0;
              const still = counted(
                Array.from({ length: going.length - joined + moved }, () => underWay),
              );
              return count > 0
                ? {
                    _tag: "changed",
                    fields: count > moved ? [fieldOf[what._tag]] : [],
                    count,
                    left: [...others, ...still],
                  }
                : left.length === of.length && !left.every(nothingToDo)
                  ? { _tag: "skipped", ...others[0]!, others: others.slice(1) }
                  : { _tag: "unchanged", left: [...others, ...still] };
            };
            if (dryRun)
              return did(fresh.length, going.filter((w) => join({ ...w }, what, alone)).length);
            const next = roundNow();
            for (const w of saidNow) {
              w.state = "due";
              w.guess = undefined;
              w.spoken = to;
            }
            const site = going.filter((w) => w.captions === "asked").map((w) => w.of.id);
            const ofMany = new Set(going.filter((w) => !w.alone));
            const joined = going.filter((w) => join(w, what, alone));
            // Heard so far in another language, or as captions may still come.
            yield* cutOff(
              joined.filter((w) => w.now?.language !== undefined && w.now.language !== w.language),
              "later",
            );
            yield* captions.stop(
              joined.filter((w) => w.fromSound && site.includes(w.of.id)).map((w) => w.of.id),
            );
            yield* captions.alone(
              joined
                .filter((w) => w.captions === "asked" && w.alone && ofMany.has(w))
                .map((w) => w.of.id),
            );
            yield* save([...joined, ...saidNow]);
            const begun =
              fresh.length === 0
                ? []
                : yield* begin(
                    [
                      {
                        of: fresh,
                        as: {
                          does: what._tag,
                          language: to,
                          fromSound: what._tag === "speech" && what.fromSound,
                          again: what._tag === "translation" && what.again,
                          alone,
                        },
                      },
                    ],
                    next,
                    agreedOn(who, ai, heard),
                  );
            yield* tell([...joined, ...saidNow, ...begun]);
            yield* goOn;
            return did(begun.length, joined.length);
            // What it changed before it failed goes on all the same.
          }).pipe(Effect.onError(() => goOn)),
        ),
      );

    const stop: Texts["stop"] = (of) =>
      onlySql(
        turn(
          Effect.gen(function* () {
            const those = (
              of === "all"
                ? [...works.values()]
                : "holds" in of
                  ? [...works.values()].filter(among(of))
                  : of.flatMap(its)
            ).filter(goesOn);
            if (those.length === 0) return { _tag: "unchanged" } as const;
            const asked = those.filter((w) => w.captions === "asked").map((w) => w.of.id);
            const running = current?.w;
            for (const w of those) {
              endAs(w, { code: "stopped" });
              if (w !== running) yield* makers[w.does].drop(w);
            }
            yield* cutOff(those, "stop");
            yield* save(those);
            yield* tell(those);
            yield* captions.stop(asked);
            yield* goOn;
            return {
              _tag: "changed",
              fields: [of === "all" || "holds" in of ? "makingText" : "makeText"],
              count: those.length,
            } as const;
          }).pipe(Effect.onError(() => goOn)),
        ),
      );

    const again: Texts["again"] = (ok, by, dryRun, some) =>
      onlySql(
        turn(
          Effect.gen(function* () {
            const those = unwritten(some);
            if (those.length === 0) return { _tag: "unchanged" } as const;
            const facts = yield* d.facts(those.map((w) => w.of));
            const all = those.filter((w) => facts.has(w.of.id));
            const who = yield* makers.translation.named();
            const not = barred(by, who) ? all.filter((w) => w.does === "translation") : [];
            const there = all.filter((w) => !not.includes(w));
            const left = counted(not.map(() => ({ code: "person_only", params: {} })));
            if (there.length === 0 && left[0] !== undefined)
              return { _tag: "skipped", ...left[0] } as const;
            const ofKind = (does: Does) =>
              there.filter((w) => w.does === does).map((w) => facts.get(w.of.id)!);
            const translated = ofKind("translation");
            // Another AI may be picked since they were asked for, and the press names none: so
            // one of the person's is asked about for one alone too, and where it costs nothing.
            const ai = translated.length > 0 ? yield* makers.translation.told(who) : undefined;
            const heard = heardIn(ok);
            const question = questionOf(ok, ofKind("speech"), translated, ai, heard, true);
            if (question !== undefined) return question;
            if (!dryRun) {
              // Those asked for alike together, in the order they were.
              const alike = Map.groupBy(there, (w) =>
                JSON.stringify([w.does, w.language ?? null, w.fromSound, w.again]),
              );
              // What is left out, or isn't among `some`, is still unwritten, so it goes along.
              const asked = new Set(those);
              const others = unwritten().filter((w) => !asked.has(w));
              const begun = yield* begin(
                [...alike.values()].map((some) => ({
                  of: some.map((w) => ({ of: w.of, facts: facts.get(w.of.id)! })),
                  as: {
                    does: some[0]!.does,
                    language: some[0]!.language,
                    fromSound: some[0]!.fromSound,
                    again: some[0]!.again,
                    alone: there.length === 1,
                  },
                })),
                roundNow(),
                agreedOn(who, ai, heard),
                [...not, ...others],
              );
              yield* tell(begun);
              yield* goOn;
            }
            return { _tag: "changed", fields: ["makingText"], left } as const;
          }).pipe(Effect.onError(() => goOn)),
        ),
      );

    const dismiss: Texts["dismiss"] = (some) =>
      onlySql(
        turn(
          Effect.gen(function* () {
            const those = unwritten(some);
            if (those.length === 0) return { _tag: "unchanged" } as const;
            for (const w of those) w.dismissed = true;
            yield* save(those);
            yield* tell(those);
            return { _tag: "changed", fields: ["makingText"] } as const;
          }),
        ),
      );

    // Not in `turn`, nor waiting for one that is: who calls may hold what that
    // one waits for.
    const leaving: Texts["leaving"] = (of, gone) =>
      Effect.suspend(() => {
        const those = its(of).filter((w) => goesOn(w) && (gone || w.does === "speech"));
        if (those.length === 0) return Effect.void;
        const since = hub.current();
        for (const w of those) w.away = since;
        const open = current !== undefined && those.includes(current.w) ? current.open : undefined;
        return Effect.gen(function* () {
          yield* cutOff(those, "later");
          yield* Effect.forkIn(
            Effect.andThen(
              Effect.sleep(AWAY),
              Effect.suspend(() => {
                for (const w of those) if (w.away === since) w.away = undefined;
                return goOn;
              }),
            ),
            scope,
          );
          if (open !== undefined) yield* Deferred.await(open);
        });
      });

    const settledNow = (of: FileOwner) => {
      const going = its(of).filter(goesOn);
      const held = going.every(isHeld);
      return { settled: held, held: held && going.length > 0 };
    };
    const settled: Texts["settled"] = (of, timeout) =>
      Effect.gen(function* () {
        const more = (yield* hub.since(hub.current())) ?? Stream.empty;
        const ended = Stream.concat(Stream.make(undefined), more).pipe(
          Stream.map(() => settledNow(of)),
          Stream.filter((x) => x.settled),
          Stream.runHead,
        );
        const got =
          timeout === undefined
            ? yield* ended
            : Option.flatten(yield* Effect.timeoutOption(ended, `${timeout} millis`));
        return Option.getOrElse(got, () => ({ settled: false, held: false }));
      }).pipe(Effect.scoped);

    // One a person dismissed is told of nowhere any more.
    const isShown = (w: Mine) => !(w.state === "ended" && w.dismissed);
    const things: Texts["things"] = (states) =>
      thingsOf([...works.values()].filter((w) => isShown(w) && states.includes(stateOf(w))));
    const figureOf = (some?: Some) =>
      Effect.sync((): Obj | undefined => {
        const without = thingsOf(unwritten(some));
        const all = [...works.values()].filter(among(some));
        const going = all.filter(goesOn);
        if (without.length === 0 && going.length === 0) return undefined;
        // One a person stopped is none of them any more: it would read as made.
        const mine = all.filter((x) => isOfRound(x) && x.why?.code !== "stopped");
        const tally = (name: string, of: ReadonlyArray<ItemKey>, where: Obj) =>
          of.length === 0
            ? {}
            : {
                [name]: {
                  count: of.length,
                  of: { _tag: "item", where: { ...some?.where, ...where } },
                },
              };
        const standing = (state: string) => things([state]).filter((item) => among(some)({ item }));
        const came = made.filter(among(some));
        const count = (isOne: (x: { readonly does: Does }) => boolean) => {
          const [there, left] = [came.filter(isOne).length, mine.filter(isOne)];
          return {
            asked: there + left.length,
            done: there + left.filter((x) => !goesOn(x)).length,
          };
        };
        const translations = count((x) => x.does === "translation");
        const w = current !== undefined && among(some)(current.w) ? current.w : undefined;
        return {
          together: {
            ...count(() => true),
            ...(translations.asked === 0 ? {} : { translations }),
          },
          // One forgotten meanwhile is about to end.
          ...(w === undefined || !goesOn(w) || works.get(w.id) !== w
            ? {}
            : { now: { of: w.of, title: w.title, work: workOf(w) } }),
          ...(going.length > 0 && going.every(isHeld) ? { held: true } : {}),
          ...tally("paused", standing("paused"), { makingText: ["paused"] }),
          ...tally("languageNeeded", standing("language_needed"), {
            makingText: ["language_needed"],
          }),
          ...tally("unwritten", without, { textUnwritten: true }),
        };
      });

    const busy: Texts["busy"] = () => {
      const asked = askedNow();
      // For its site's answer, or its turn to be asked about there.  One answered
      // and not looked at yet is about to go on.
      const waitsForSite = (w: Mine) =>
        w.captions === "to_ask"
          ? !w.alone && isFull(asked, w)
          : w.captions !== "none" && captions.going(w.of.id);
      return [...works.values()].some((w) => goesOn(w) && !isHeld(w) && !waitsForSite(leadOf(w)));
    };

    return {
      make,
      stop,
      again,
      dismiss,
      leaving,
      work: (of) => its(of).filter(isShown).map(workOf),
      workOn: (item) =>
        [...(byItem.get(itemKeyOf(item)) ?? [])]
          .filter(isShown)
          .map((w) => ({ of: w.of, work: workOf(w) })),
      going: (of) => its(of).some(goesOn),
      things,
      unwritten: () => thingsOf(unwritten()),
      settled,
      figure: figureOf(),
      figureOf,
      told: () => thingsOf([...works.values(), ...made]),
      busy,
      offers: (seen) =>
        [makers.speech, makers.translation].flatMap((m) => m.offers(seen, seen.work)),
    };
  });

/** Made once, for as long as the core runs (parts.ts). */
export const makeTexts = (
  core: PartDeps & { readonly ai: Ai; readonly models: Models; readonly files: TextFiles },
): Effect.Effect<Texts, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { library, tasks } = core;
    // What was taken out of files before the last stop is of no use any more.
    const folder = path.join(core.dataFolder, "texts");
    yield* Effect.ignore(dataFolderFiles.remove(folder));
    yield* dataFolderFiles.mkdir(folder);
    return yield* lineOf({
      sql: core.sql,
      hub: core.hub,
      facts: library.textFacts,
      told: library.transcriptTold,
      captions: {
        ...tasks.transcript.forTexts,
        waitOf: (result) => Effect.map(tasks.transcript.going(result), (g) => g?.wait),
      },
      makers: {
        speech: speechMaker(speechDeps(core, folder)),
        translation: translationMaker(translationDeps(core)),
      },
      used: (does) => core.host.used(does === "speech" ? "text_from_sound" : "translation"),
    });
  }).pipe(Effect.orDie);
