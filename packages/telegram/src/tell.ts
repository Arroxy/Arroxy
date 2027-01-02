// What the bot writes by itself: that a download ended, and that one waits for
// the person.  Each is a message of its own, as a phone rings for a new message
// and not for a changed one, and each is told once.
//
// What callers rely on:
// - What a card said of its link as its first words isn't told again.
// - Several at once are one message, and so are all the downloads that wait for
//   one thing, such as one sign-in: however many they are or become.
// - Nothing counts as told while the person has stopped the bot.
// - What is told is asked again as its turn comes, which may be long after
//   where Telegram was out of reach: nothing goes out that the person no longer
//   wants to hear of, or that waits no more.

import { Effect, Queue, Stream } from "effect";

import { type Task, waitOf } from "@arroxy/client/status";
import { waitFields, waitKey, waitsForPerson } from "@arroxy/contract/waiting";
import type { Said } from "./api.ts";
import type { Home, News } from "./bot.ts";
import { calledHere, cardOf, doneOf, heldAs, keptOf, nameOf } from "./card.ts";
import { dataOf } from "./buttons.ts";
import type { Cards } from "./cards.ts";
import type { Out } from "./out.ts";
import { lines, strong, type Text } from "./words.ts";
import type { Session, Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };

/** This many at once are told in one message, which names the first `NAMED`. */
const MANY = 4;
const NAMED = 10;
// What needs the person is looked at this long after it changed, as much of it
// passes by itself: a hold that lifts, a card that is about to say it.
const SETTLED = "3 seconds";

// Whether an hour is in the person's quiet hours, which may go over midnight;
// from an hour to itself is the whole day.
const within = (hour: number, { from, to }: { readonly from: number; readonly to: number }) =>
  from < to ? hour >= from && hour < to : hour >= from || hour < to;

/** One thing that waits for the person: a question of one download, or a hold that one or more wait on. */
interface Need {
  /** The same as long as it is the same wait, over restarts too. */
  readonly key: string;
  readonly tasks: ReadonlyArray<string>;
}
/** Tells what there is to tell for as long as it runs; ends only as the session breaks. */
export const telling = ({
  session,
  home,
  out,
  cards,
  wording,
}: {
  readonly session: Session;
  readonly home: Home;
  readonly out: Out;
  readonly cards: Cards;
  readonly wording: () => Wording;
}): Effect.Effect<void> => {
  const { store } = home;
  const bot = { _tag: "telegram_bot" };
  const quiet = Effect.map(
    Effect.orDie(session.call("get", { ref: bot, fields: ["night"] })),
    (r) => {
      const { night } = (r as { readonly fields: Obj }).fields as {
        readonly night: { readonly on: boolean; readonly from: number; readonly to: number };
      };
      return night.on && within(new Date().getHours(), night);
    },
  );
  const recordOf = (task: string) =>
    Effect.map(Effect.orDie(session.call("get", { ref: { _tag: "task", id: task } })), (r) =>
      (r as Obj)["_tag"] === "task" ? (r as Task) : undefined,
    );
  // A file of one of a list's downloads, which tells the folder they are in.
  const insideOf = (list: string) =>
    Effect.map(
      Effect.orDie(
        session.call("find", {
          of: { _tag: "task", where: { origin: [list], state: ["done"] } },
          page: { limit: 1 },
        }),
      ),
      (p) =>
        (p as unknown as { readonly records: ReadonlyArray<Task> }).records[0]?.outputs.flatMap(
          (o) => o.files,
        )[0],
    );
  const dotted = (name: string): Text => ({ text: `• ${strong(name).text}` });
  const named = (line: Text, names: ReadonlyArray<Text>) =>
    names.length === 0
      ? []
      : [
          line,
          ...names.slice(0, NAMED),
          ...(names.length > NAMED ? [wording().say("more", { count: names.length - NAMED })] : []),
        ];

  // Whether the person wants to hear of an end, as they have it now.
  const wanted = Effect.map(
    Effect.orDie(session.call("get", { ref: bot, fields: ["about"] })),
    (r) => {
      const { about } = (r as { readonly fields: Obj }).fields;
      return (n: News) => about === "all" || n.asked;
    },
  );
  // What becomes of the card of a download that is done, as another message named it.
  const settled = (n: News) =>
    Effect.gen(function* () {
      const { fields } = (yield* Effect.orDie(
        session.call("get", { ref: bot, fields: ["progress"] }),
      )) as unknown as { readonly fields: Obj };
      yield* fields["progress"] === "keep"
        ? cards.rest(n.task, keptOf(called(n), yield* recordOf(n.task), wording()))
        : cards.drop(n.task);
    });
  const called = (n: News) => calledHere(n.name, n.link !== undefined);
  const ends = Effect.gen(function* () {
    for (;;) {
      yield* out.open;
      const all = yield* home.news;
      // What a card says already isn't told, and the rest answers its card, so one
      // still to be sent is waited for; it may never be.
      for (const n of all) yield* cards.spoken(n.task);
      const said = (n: News) => {
        const card = cards.about(n.task);
        return n.what === "failed" && card?.first === "failed" && card.epoch === n.epoch;
      };
      const news = all.filter((n) => !said(n));
      const how = { quiet: yield* quiet };
      const w = wording();
      let stopped = false;
      if (news.length >= MANY) {
        // The rest keep their cards, which alone say what they are.
        let names: ReadonlyArray<News> = [];
        const sent = yield* out.send(
          Effect.gen(function* () {
            const now = news.filter(yield* wanted);
            const failed = now.filter((n) => n.what === "failed").map((n) => dotted(called(n)));
            const ended = now.filter((n) => n.what !== "failed");
            const done = ended.map((n) => dotted(called(n)));
            // What came lower is said here, as it is where one is told alone.
            names = ended.slice(0, NAMED);
            for (const [i, n] of names.entries()) {
              const how = w.lacks((yield* recordOf(n.task))?.notices ?? [])[0];
              if (how !== undefined) done[i] = w.say("entry", { name: called(n), how });
            }
            return now.length === 0
              ? undefined
              : {
                  ...lines(
                    ...named(w.say("many_done", { count: done.length }), done),
                    ...named(w.say("many_failed", { count: failed.length }), failed),
                  ),
                  ...(failed.length === 0
                    ? {}
                    : { buttons: [[{ label: w.say("show_them").text, data: dataOf("list") }]] }),
                };
          }),
          how,
        );
        stopped = sent === undefined;
        if (sent !== undefined) for (const n of names) yield* settled(n);
      } else
        for (const n of news) {
          const to = cards.about(n.task)?.link;
          const said = Effect.gen(function* () {
            if (!(yield* wanted)(n)) return undefined;
            const t = yield* recordOf(n.task);
            if (n.what !== "failed")
              return doneOf(
                called(n),
                t,
                w,
                t?.downloads === undefined ? undefined : yield* insideOf(n.task),
              );
            // Removed since, it failed all the same; begun again, it hasn't.
            if (t === undefined) return w.say("failed", { title: called(n) });
            return t.state._tag === "failed" ? cardOf(t, w).said : undefined;
          });
          const sent = yield* out.send(said, { ...how, ...(to === undefined ? {} : { to }) });
          stopped ||= sent === undefined;
          // It says all its card did, and a failed one goes on as the download does.
          if (sent === undefined) continue;
          if (n.what !== "failed") yield* settled(n);
          else if ((yield* recordOf(n.task)) === undefined) yield* cards.drop(n.task);
          else yield* cards.follow(sent, n.task, { asked: n.asked });
          // At once, as the person may stop the bot before the next.
          yield* home.told([n.id]);
        }
      // Told once the person lets the bot write again.
      if (stopped && (yield* out.stopped)) continue;
      for (const n of all) if (n.what !== "failed") yield* cards.told(n.task);
      yield* home.told(all.map((n) => n.id));
    }
  });

  // ---- What waits for the person.

  // Every download that waits for the person and that they want to hear of, with
  // its wait.  Failures are told as ends.
  // From two watches, as what the person sent here may have been added elsewhere
  // before: `live`, each is through with what there was.
  const watches = {
    heard: { waiting: new Map<string, string>(), live: false },
    asked: { waiting: new Map<string, string>(), live: false },
  };
  const needsNow = (): ReadonlyArray<Need> => {
    const by = new Map<string, Array<string>>();
    for (const [task, key] of new Map([...watches.heard.waiting, ...watches.asked.waiting])) {
      const tasks = by.get(key);
      if (tasks === undefined) by.set(key, [task]);
      else tasks.push(task);
    }
    return [...by].map(([key, tasks]) => ({ key, tasks }));
  };

  // Of these downloads, one that still waits and that the person wants to hear of.
  const stillWaits = (tasks: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const { fields } = (yield* session.call("get", {
        ref: bot,
        fields: ["about"],
      })) as unknown as { readonly fields: Obj };
      const waits = (where: Obj) =>
        Effect.map(
          session.call("find", {
            of: { _tag: "task", where: { ...waitsForPerson, ...where } },
            fields: ["site"],
            page: { limit: 1 },
          }),
          (page) =>
            (page as unknown as { readonly projected: ReadonlyArray<unknown> }).projected.length >
            0,
        );
      if (fields["about"] !== "sent") return yield* waits({ ids: tasks });
      const asked = tasks.filter(cards.isAsked);
      return (
        (asked.length > 0 && (yield* waits({ ids: asked }))) ||
        (yield* waits({ ids: tasks, client: ["telegram"] }))
      );
    }).pipe(Effect.orDie);
  const messageOf = (n: Need, first: Task, w: Wording): Said => {
    const count = n.tasks.length;
    const wait = waitOf(first);
    return count === 1 || wait?._tag !== "held"
      ? cardOf(first, w).said
      : lines(strong(w.say("many_wait", { count }).text), ...heldAs(first, wait.hold, w, count));
  };
  const needs = Effect.gen(function* () {
    const changed = yield* Queue.sliding<void>(1);
    const into = (to: { readonly waiting: Map<string, string>; live: boolean }) =>
      Stream.runForEach((event: unknown) => {
        const e = event as Obj;
        if (e["_tag"] === "reset") {
          to.waiting.clear();
          to.live = false;
        } else if (e["_tag"] === "left") to.waiting.delete(String((e["ref"] as Obj)["id"]));
        else if (e["_tag"] === "projected") {
          const { ref, fields } = e["record"] as { ref: { id: string }; fields: Obj };
          to.waiting.set(ref.id, waitKey(ref.id, fields));
        } else if (e["_tag"] === "live") to.live = true;
        else return Effect.void;
        return Queue.offer(changed, undefined);
      });
    const asked = cards.asked.pipe(
      Stream.switchMap((ids) =>
        ids.length === 0
          ? Stream.make({ _tag: "reset" }, { _tag: "live" })
          : session.watch({
              of: { _tag: "task", where: { ...waitsForPerson, ids } },
              fields: waitFields,
            }),
      ),
      into(watches.asked),
      Effect.orDie,
    );
    const heard = session.watch({ of: bot, fields: ["about"] }).pipe(
      Stream.filter((e) => (e as Obj)["_tag"] === "projected"),
      Stream.map((e) => String(((e as Obj)["record"] as { fields: Obj }).fields["about"])),
      Stream.changes,
      // What the person no longer wants told here isn't told by an older card either.
      Stream.tap((about) => (about === "sent" ? cards.onlySent : Effect.void)),
      Stream.switchMap((about) =>
        session.watch({
          of: {
            _tag: "task",
            where: {
              ...waitsForPerson,
              ...(about === "sent" ? { client: ["telegram"] } : {}),
            },
          },
          fields: waitFields,
        }),
      ),
      into(watches.heard),
      Effect.orDie,
    );
    const looked = Effect.gen(function* () {
      for (;;) {
        yield* Queue.take(changed);
        yield* Effect.sleep(SETTLED);
        yield* Queue.clear(changed);
        yield* out.open;
        // Once it is, that rings again.
        if (!watches.heard.live || !watches.asked.live) continue;
        for (const { tasks } of needsNow()) for (const task of tasks) yield* cards.spoken(task);
        const now = needsNow();
        const told = new Set(yield* store.needs);
        const fresh: Array<{ readonly need: Need; readonly first: Task }> = [];
        for (const need of now) {
          if (told.has(need.key)) continue;
          const unsaid = need.tasks.find((task) => {
            const said = cards.about(task)?.first;
            return said !== "needs";
          });
          const first = unsaid === undefined ? undefined : yield* recordOf(unsaid);
          if (first !== undefined) fresh.push({ need, first });
        }
        const w = wording();
        const how = { quiet: fresh.length > 0 && (yield* quiet) };
        let stopped = false;
        if (fresh.length >= MANY)
          stopped =
            (yield* out.send(
              Effect.map(
                Effect.filter(fresh, (f) => stillWaits(f.need.tasks)),
                (now) =>
                  now.length === 0
                    ? undefined
                    : lines(
                        ...named(
                          w.say("many_need", { count: now.length }),
                          now.map((f) => dotted(nameOf(f.first))),
                        ),
                      ),
              ),
              how,
            )) === undefined;
        else
          for (const { need, first } of fresh) {
            const alone = need.tasks.length === 1;
            const to = alone ? cards.about(first.ref.id)?.link : undefined;
            const said = Effect.map(stillWaits(need.tasks), (waits) =>
              waits ? messageOf(need, first, w) : undefined,
            );
            const sent = yield* out.send(said, {
              ...how,
              ...(to === undefined ? {} : { to }),
            });
            stopped ||= sent === undefined;
            // It can be answered there, so it goes on as the download does.
            if (sent !== undefined && alone)
              yield* cards.follow(sent, first.ref.id, {
                asked: cards.isAsked(first.ref.id),
              });
          }
        if (stopped && (yield* out.stopped)) yield* Queue.offer(changed, undefined);
        else yield* store.needed(now.map((n) => n.key));
      }
    });
    // Neither ends but as the session breaks.
    yield* Effect.raceFirst(Effect.raceFirst(heard, asked), looked);
  });

  return Effect.raceFirst(ends, needs);
};
