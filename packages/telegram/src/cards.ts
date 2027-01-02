// The cards: each download's message, kept as the download is while there is
// anything to come, over restarts too.
//
// What callers rely on:
// - A card changes at once as it stands otherwise or as the person opens
//   something in it, and now and then where only its figures moved.
// - What is open in a card (`View`) lives in this run alone.
// - A download has one card: as another message becomes it, the one before goes,
//   after a restart or once the person lets the bot write again where it couldn't before.

import {
  Clock,
  Effect,
  FiberMap,
  Queue,
  type Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { questionOf, type Task } from "@arroxy/client/status";
import type { Said } from "./api.ts";
import type { Home } from "./bot.ts";
import { type Card, cardOf, nameOf, type View } from "./card.ts";
import type { Out } from "./out.ts";
import { everyProjected } from "./pages.ts";
import { lines } from "./words.ts";
import type { Session, Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };

/** What a card said of its download once it had looked at it; `none`: nothing yet. */
export type First = "none" | "failed" | "needs" | "other";
export interface About {
  /** None while it is still to be sent. */
  readonly message?: number;
  readonly first: First;
  readonly epoch?: number;
  readonly asked?: boolean;
  /** The person's own message that sent its link. */
  readonly link?: number | undefined;
}
// How a message that shows a download no more ends: it goes from the chat, or
// where Telegram keeps it reads `name` alone; with `said` it stays and reads that.
interface End {
  readonly name?: string;
  readonly said?: Said;
}
export interface Cards {
  /**
   * Message `message` shows `task` from now on.  `asked`: the person sent its link here.  `link`: their
   * message that did.  Without them both are as the card before had them, and with none before it wasn't
   * sent here.  `again`: it was in Downloads already as they sent it.
   */
  readonly follow: (
    message: number,
    task: string,
    how?: { readonly asked?: boolean; readonly again?: boolean; readonly link?: number },
  ) => Effect.Effect<void>;
  /** Takes the card of a download out of the chat, as where a message of its own says all there is to say. */
  readonly drop: (task: string) => Effect.Effect<void>;
  /** Ends the card of a download, whose message stays in the chat and reads `said`. */
  readonly rest: (task: string, said: Said) => Effect.Effect<void>;
  /** What is open in a message; nothing in one that shows no card of this run. */
  readonly viewOf: (message: number) => View;
  /** Opens or closes something in a message, which then shows `task`; in the one that shows it by now, where there is another. */
  readonly turn: (message: number, task: string, view: View) => Effect.Effect<void>;
  /**
   * Runs `add`, which gives the downloads that are about to get a card each, by `follow`, or none after all, by `skip`.
   * Meanwhile any download may be one of them, since one can end before its add
   * has answered, so `spoken` waits.
   */
  readonly coming: <A extends { readonly tasks: ReadonlyArray<string> }, E, R>(
    add: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  /**
   * The newest card of a download in this run, and what it said first, of which
   * attempt (`epoch`): that isn't told again.  One from before this run said
   * what it did to nobody who was told.
   */
  readonly about: (task: string) => About | undefined;
  /** The downloads with a card still followed whose link the person sent here, as they are now and as they change. */
  readonly asked: Stream.Stream<ReadonlyArray<string>>;
  readonly isAsked: (task: string) => boolean;
  /** Waits until the card of a download said its first words, or there will be none. */
  readonly spoken: (task: string) => Effect.Effect<void>;
  /** No card comes of a download that `coming` named; one it has already stays. */
  readonly skip: (task: string) => void;
  /** The end of a download was told, and its card, if it still stands, stays as it reads. */
  readonly told: (task: string) => Effect.Effect<void>;
  /** Lets go of each card the bot opened by itself of a download it wasn't sent: its message stays as it reads. */
  readonly onlySent: Effect.Effect<void>;
  /** Ends only as the session breaks. */
  readonly kept: Effect.Effect<void>;
}

// Figures alone move a card this often; what it says of how it stands, at once.
const MOVES = 10_000;
// A time a card names comes closer with no change of the record.
const MINUTE = 60_000;

export const makeCards = ({
  session,
  store,
  out,
  wording,
}: {
  readonly session: Session;
  readonly store: Home["store"];
  readonly out: Out;
  /** The words as they are now. */
  readonly wording: () => Wording;
}): Effect.Effect<Cards, never, Scope.Scope> =>
  Effect.gen(function* () {
    const fibers = yield* FiberMap.make<number, void, never>();
    const shows = new Map<string, { -readonly [K in keyof About]: About[K] }>();
    const views = new Map<number, View>();
    const again = new Set<number>();
    // The downloads that ask, whose item the person has; those looked at.
    const had = new Set<string>();
    const looked = new Set<string>();
    const look = (t: Task) =>
      Effect.gen(function* () {
        if (looked.has(t.ref.id) || t.item === undefined || questionOf(t) === undefined) return;
        looked.add(t.ref.id);
        const found = (yield* session.call("find", {
          of: { _tag: "task", where: { item: [t.item], state: ["done"] } },
          page: { limit: 1 },
        })) as unknown as { readonly records: ReadonlyArray<unknown> };
        if (found.records.length > 0) had.add(t.ref.id);
      });
    const viewed = (message: number): View => ({
      ...views.get(message),
      again: again.has(message),
      had: had.has(shown.get(message)?.task ?? ""),
    });
    // What each message's download is called, for one that can't go from the chat.
    const names = new Map<number, string>();
    // The downloads that are about to get a card, which may have one already.
    const soon = new Set<string>();
    // What becomes of a message is settled for one at a time.
    const alone = (yield* Semaphore.make(1)).withPermits(1);
    const redraw = new Map<number, Queue.Queue<void>>();
    const shown = new Map<
      number,
      { readonly task: string; readonly asked: boolean; readonly link?: number | undefined }
    >();
    const asked = yield* SubscriptionRef.make<ReadonlyArray<string>>([]);
    const askedNow = Effect.suspend(() => {
      const now = [...shown.values()].filter((c) => c.asked).map((c) => c.task);
      return SubscriptionRef.set(asked, [...new Set(now)].sort());
    });
    // Who waits for a card's first words looks again as any card says something or goes.
    let waiting: Array<() => void> = [];
    let adding = 0;
    const spoke = () => {
      const all = waiting;
      waiting = [];
      for (const look of all) look();
    };
    const forget = (task: string) => {
      soon.delete(task);
      shows.delete(task);
      spoke();
    };

    const removed = (name: string, refused: boolean): Card => {
      const { say } = wording();
      return {
        said: lines(say("title", { title: name }), say(refused ? "not_downloaded" : "removed")),
        stands: "removed",
        over: true,
      };
    };
    const shownNoMore = (message: number) =>
      Effect.suspend(() => {
        views.delete(message);
        again.delete(message);
        redraw.delete(message);
        shown.delete(message);
        return askedNow;
      });
    const left = (message: number) => Effect.andThen(shownNoMore(message), store.leave(message));
    const following = (
      message: number,
      task: string,
      first: First,
      sentHere: boolean,
      link: number | undefined,
    ) => {
      const mine: { -readonly [K in keyof About]: About[K] } = {
        message,
        first,
        asked: sentHere,
        link,
      };
      return Effect.gen(function* () {
        shows.set(task, mine);
        soon.delete(task);
        const changed = yield* Queue.sliding<void>(1);
        redraw.set(message, changed);
        shown.set(message, { task, asked: sentHere, link });
        yield* askedNow;
        let now: Task | undefined;
        let gone = false;
        yield* Effect.forkScoped(
          session.watch({ of: { _tag: "task", id: task } }).pipe(
            Stream.runForEach((event) => {
              const e = event as Obj;
              if (e["_tag"] === "record") {
                const record = e["record"] as Task;
                return Effect.andThen(
                  look(record),
                  Effect.suspend(() => {
                    now = record;
                    return Queue.offer(changed, undefined);
                  }),
                );
              }
              if (e["_tag"] === "left") gone = true;
              else if (e["_tag"] !== "live" || now !== undefined) return Effect.void;
              // Live with nothing sent: there is no such download.
              else gone = true;
              return Queue.offer(changed, undefined);
            }),
            Effect.orDie,
          ),
        );
        let last: Card | undefined;
        // The record `last` was made of.
        let drawn: Task | undefined;
        let at = 0;
        let wait = MINUTE;
        // One that reads done is remembered until its end was told, which takes it out of the chat.
        const over = Effect.suspend(() =>
          last?.stands === "done" ? shownNoMore(message) : left(message),
        );
        for (;;) {
          yield* Effect.timeoutOption(Queue.take(changed), wait);
          wait = MINUTE;
          if (now === undefined && !gone) continue;
          // It went on, so what it needs next is new to the person.
          if (mine.first === "needs" && now?.needsPerson === false) mine.first = "other";
          const card = () =>
            gone
              ? last?.over === true
                ? last
                : now?.state._tag === "done"
                  ? cardOf(now, wording())
                  : removed(
                      now === undefined ? "" : nameOf(now),
                      views.get(message)?.refused === true,
                    )
              : cardOf(now!, wording(), viewed(message));
          const next = card();
          const same = last !== undefined && last.said.text === next.said.text;
          if (!same || last?.stands !== next.stands) {
            const soonest =
              last?.stands === next.stands ? at + MOVES - (yield* Clock.currentTimeMillis) : 0;
            if (soonest > 0) {
              wait = soonest;
              continue;
            }
            // As it is once its turn has come.
            const did = yield* out.edit(message, () => {
              drawn = now;
              if (now !== undefined) names.set(message, nameOf(now));
              return (last = card()).said;
            });
            if (did === "not" && (yield* out.stopped)) {
              yield* out.open;
              last = undefined;
              yield* Queue.offer(changed, undefined);
              continue;
            }
            if (mine.first === "none" && (did !== "done" || last?.stands !== "looking")) {
              if (drawn !== undefined) mine.epoch = drawn.epoch;
              mine.first =
                did !== "done"
                  ? "other"
                  : drawn?.state._tag === "failed"
                    ? "failed"
                    : drawn?.needsPerson === true
                      ? "needs"
                      : "other";
              spoke();
            }
            if (did === "gone") return yield* left(message);
            at = yield* Clock.currentTimeMillis;
          }
          if (last?.over === true) return yield* over;
        }
      }).pipe(
        Effect.scoped,
        // Another download may take the message before this one said a word in it.
        Effect.ensuring(
          Effect.sync(() => {
            // Not where the same message follows the same download anew.
            const now = shows.get(task);
            if (now?.first === "none" && (now === mine || now.message === undefined)) forget(task);
          }),
        ),
      );
    };
    // Carried out in its own time, as what there is to say now doesn't wait for it.
    const endings = yield* FiberMap.make<number, void, never>();
    const ending = (message: number, { name = "", said }: End) =>
      Effect.gen(function* () {
        for (;;) {
          yield* out.open;
          const did =
            said === undefined ? yield* out.remove(message) : yield* out.edit(message, () => said);
          if (did === "not" && !(yield* out.stopped) && said === undefined && name !== "")
            yield* out.edit(message, () => wording().say("title", { title: name }));
          if (!(yield* out.stopped)) return yield* store.leave(message);
        }
      }).pipe(FiberMap.run(endings, message));
    /** What a download is called; undefined for one that is gone. */
    const nameIn = (task: string) =>
      session.call("get", { ref: { _tag: "task", id: task } }).pipe(
        Effect.map((t) => nameOf(t as unknown as Task)),
        Effect.orElseSucceed(() => undefined),
      );
    // The messages that show `task`, but for `but`, end.
    const goes = (task: string, { but, said }: { but?: number; said?: Said } = {}) =>
      Effect.gen(function* () {
        const about = shows.get(task)?.message;
        const old = new Set([
          ...[...shown].flatMap(([message, c]) => (c.task === task ? [message] : [])),
          ...(about === undefined ? [] : [about]),
        ]);
        if (but !== undefined) old.delete(but);
        for (const message of old) {
          // One of before this run may not have been drawn yet.
          const name = names.get(message) ?? (said === undefined ? yield* nameIn(task) : undefined);
          const end: End = {
            ...(name === undefined ? {} : { name }),
            ...(said === undefined ? {} : { said }),
          };
          yield* FiberMap.remove(fibers, message);
          yield* shownNoMore(message);
          names.delete(message);
          yield* store.ends(message, task, JSON.stringify(end));
          yield* ending(message, end);
        }
      });
    const followed = (
      message: number,
      task: string,
      how: NonNullable<Parameters<Cards["follow"]>[2]> = {},
    ) =>
      Effect.gen(function* () {
        const before = [...shown.values()].find((c) => c.task === task) ?? shows.get(task);
        const asked = how.asked ?? before?.asked ?? false;
        const link = how.link ?? before?.link;
        if (how.again === true) again.add(message);
        // Pressed back to life before it was gone.
        yield* FiberMap.remove(endings, message);
        // First, as the older ones count as sent here no more.
        yield* store.follow(message, { task, asked, ...(link === undefined ? {} : { link }) });
        // What the person opened in the one before goes on in this one.
        const was = [...shown].find(([at, c]) => at !== message && c.task === task)?.[0];
        const open = was === undefined ? undefined : views.get(was);
        yield* goes(task, { but: message });
        if (open !== undefined && !views.has(message)) views.set(message, open);
        yield* FiberMap.run(fibers, message, following(message, task, "none", asked, link));
      });
    for (const card of yield* store.cards)
      if (card.ends !== undefined) yield* ending(card.message, JSON.parse(card.ends) as End);
      else
        yield* FiberMap.run(
          fibers,
          card.message,
          following(card.message, card.task, "other", card.asked, card.link),
        );
    // Of these downloads, those still there that `where` names.
    const among = (ids: ReadonlyArray<string>, where: Obj) =>
      Effect.map(
        everyProjected(session, { _tag: "task", where: { ids, ...where } }, ["site"]),
        (found) => new Set(found.map((t) => (t["ref"] as { readonly id: string }).id)),
      );

    return {
      follow: (message, task, how) => alone(followed(message, task, how)),
      viewOf: (message) => views.get(message) ?? {},
      turn: (message, task, view) =>
        alone(
          Effect.suspend(() => {
            // Pressed as it gave its place to another.
            const now = shown.has(message)
              ? message
              : ([...shown].find(([, c]) => c.task === task)?.[0] ?? message);
            views.set(now, view);
            // Who presses there has seen what it asks, so it isn't told again in another message.
            const about = shows.get(task);
            if (about?.first === "other") about.first = "needs";
            const changed = redraw.get(now);
            return changed === undefined
              ? followed(now, task)
              : Effect.asVoid(Queue.offer(changed, undefined));
          }),
        ),
      coming: (add) =>
        Effect.suspend(() => {
          adding++;
          return Effect.ensuring(
            Effect.tap(add, ({ tasks }) =>
              Effect.sync(() => {
                for (const task of tasks) soon.add(task);
              }),
            ),
            Effect.sync(() => {
              adding--;
              spoke();
            }),
          );
        }),
      about: (task) => shows.get(task),
      asked: Stream.changesWith(
        SubscriptionRef.changes(asked),
        (a, b) => a.length === b.length && a.every((task, i) => task === b[i]),
      ),
      isAsked: (task) => [...shown.values()].some((c) => c.asked && c.task === task),
      spoken: (task) =>
        Effect.callback<void>((done) => {
          const look = () => {
            const card = shows.get(task);
            if (soon.has(task) || (card === undefined ? adding > 0 : card.first === "none"))
              waiting.push(look);
            else done(Effect.void);
          };
          look();
        }),
      skip: (task) => {
        soon.delete(task);
        spoke();
      },
      told: (task) =>
        alone(
          Effect.suspend(() => {
            const message = shows.get(task)?.message;
            // It was sent again since, and has a card that follows it.
            if (message !== undefined && shown.has(message)) return Effect.void;
            forget(task);
            return message === undefined ? Effect.void : store.leave(message);
          }),
        ),
      drop: (task) =>
        alone(
          Effect.ensuring(
            goes(task),
            Effect.sync(() => forget(task)),
          ),
        ),
      rest: (task, said) =>
        alone(
          Effect.ensuring(
            goes(task, { said }),
            Effect.sync(() => forget(task)),
          ),
        ),
      onlySent: Effect.gen(function* () {
        const told = [...shown].filter(([, card]) => !card.asked);
        if (told.length === 0) return;
        const ids = [...new Set(told.map(([, { task }]) => task))];
        // One that is gone says so in its card.
        const there = yield* among(ids, {});
        const sent = yield* among(ids, { client: ["telegram"] });
        for (const [message, { task }] of told) {
          if (!there.has(task) || sent.has(task)) continue;
          yield* FiberMap.remove(fibers, message);
          if (shows.get(task)?.message === message) forget(task);
          yield* left(message);
        }
      }).pipe(Effect.orDie),
      kept: FiberMap.join(fibers),
    };
  });
