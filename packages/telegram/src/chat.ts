// The chat itself: what the person sends and presses, and what is done for it.
//
// What callers rely on:
// - A message's links are added under a key made of the message, and a second
//   copy under one made of the press, so what is dealt with twice downloads
//   nothing twice.
// - A button names what it does and to what, and is looked up in the records as
//   it is pressed: what isn't offered by then isn't done.

import { Effect, type Scope } from "effect";
import { callFailureText } from "@arroxy/client/live";
import { linksFoundIn } from "@arroxy/client/links";
import { Refused } from "@arroxy/client/session";
import type { Fill } from "@arroxy/client/slots";
import { questionOf, type Task } from "@arroxy/client/status";
import type { Coded } from "@arroxy/client/text";
import { forward } from "@arroxy/contract/decode";
import { nearby } from "@arroxy/os/nearby";
import type { Api, Message, Press, Said } from "./api.ts";
import type { Home } from "./bot.ts";
import { dataOf, partsOf, shortOf } from "./buttons.ts";
import { aboutOf, actionOf, cardOf, nameOf, pickable, pickedApart } from "./card.ts";
import { makeCards } from "./cards.ts";
import { type Choosing, entriesOf, firstNew, isOpen, keptOf, withEntry } from "./choosing.ts";
import { type Command, commandOf, menuOf, nearly } from "./menu.ts";
import { makeOut } from "./out.ts";
import { everyProjected, everyRecord } from "./pages.ts";
import { pickerRows, profileOf, readPickGroups } from "./profiles.ts";
import {
  aloneOf,
  type Size,
  type Draft,
  fillsOf,
  roundOf,
  stepOf,
  withBack,
  withDone,
  withOnly,
  withPick,
  withSure,
} from "./question.ts";
import { type Root, roots, settingsMessage } from "./settings.ts";
import { pauseMessage, pausedNow, statusMessage } from "./status.ts";
import { telling } from "./tell.ts";
import { lines, strong } from "./words.ts";
import { readWording, type Session, type Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };
interface Skipped extends Coded {
  readonly path?: ReadonlyArray<string | number>;
  readonly copy?: { readonly id?: string };
  readonly holder?: { readonly key?: string };
}
interface Added {
  readonly tasks: ReadonlyArray<{ readonly ref: { readonly id: string } }>;
  readonly skipped: ReadonlyArray<Skipped>;
  readonly notices: ReadonlyArray<Coded>;
}
interface Call {
  readonly method: string;
  readonly payload: Obj;
}

export interface Chat {
  /** The first words to a person who has just connected. */
  readonly welcome: Effect.Effect<void>;
  /** Tells whoever sent a code that has run out, in the chat `to`, that it did. */
  readonly passed: (to: number) => Effect.Effect<void>;
  readonly message: (m: Message) => Effect.Effect<void>;
  readonly press: (p: Press) => Effect.Effect<void>;
  /** Keeps the cards as their downloads are, and tells what there is to tell; ends only as the session breaks. */
  readonly keep: Effect.Effect<void>;
}

/** The most downloads of one message that have a card each. */
const CARDS = 10;
// The links in what was written, and those a word of it leads to.  Such a word
// shows nobody where it leads, and whoever wrote a forwarded post chose that, so
// one that leads to a device beside the person is left out.
const linksOf = (m: Message): ReadonlyArray<string> => [
  ...new Set([
    ...linksFoundIn(m.text ?? m.caption ?? ""),
    ...[...(m.entities ?? []), ...(m.caption_entities ?? [])].flatMap((e) =>
      e.type === "text_link" && e.url !== undefined
        ? linksFoundIn(e.url).filter((url) => {
            const host = URL.parse(url)?.hostname;
            return !host || !nearby(host);
          })
        : [],
    ),
  ]),
];
export const makeChat = ({
  api,
  session,
  home,
  bot,
}: {
  readonly api: Api;
  readonly session: Session;
  readonly home: Home;
  /** The bot's number, which tells its messages from another bot's. */
  readonly bot: string;
}): Effect.Effect<Chat, never, Scope.Scope> =>
  Effect.gen(function* () {
    const out = yield* makeOut({
      api,
      chat: Effect.map(home.person, (p) => p?.id),
      stopped: home.stands("stopped"),
    });
    const wording = Effect.orDie(readWording(session, home.device));
    let w: Wording = yield* wording;
    const cards = yield* makeCards({ session, store: home.store, out, wording: () => w });
    const recordOf = (task: string) =>
      Effect.map(Effect.orDie(session.call("get", { ref: { _tag: "task", id: task } })), (r) =>
        (r as Obj)["_tag"] === "task" ? (r as Task) : undefined,
      );
    const pickGroups = Effect.suspend(() => Effect.orDie(readPickGroups(session, w.t)));
    /** Makes a call; gives the line that says why not, where the core refused it or left a part of it out. */
    const asks = ({ method, payload }: Call) =>
      Effect.gen(function* () {
        const did = yield* Effect.result(session.call(method, payload));
        if (did._tag === "Failure") {
          if (!(did.failure instanceof Refused)) return yield* Effect.die(did.failure);
          return { line: callFailureText(w.t, did.failure) };
        }
        const { results = [] } = did.success as {
          readonly results?: ReadonlyArray<{ readonly skipped: ReadonlyArray<Skipped> }>;
        };
        const at = results.findIndex((r) => r.skipped.length > 0);
        const skipped = results[at]?.skipped[0];
        return skipped === undefined
          ? { answer: did.success as Obj }
          : {
              line: w.skip(skipped),
              // Which part of the call it is of.
              at,
              code: skipped.code,
              params: skipped.params,
            };
      });
    const edit = (...batch: ReadonlyArray<Obj>): Call => ({ method: "edit", payload: { batch } });

    // ---- What the person sends.

    /** The downloads an add made for its own links, none of their lists', and those that were there already. */
    const tasksOf = (key: string) =>
      Effect.gen(function* () {
        const add = (yield* session.call("get", {
          ref: { _tag: "add", key },
          fields: ["repeats"],
        })) as unknown as {
          readonly fields?: { readonly repeats?: ReadonlyArray<{ readonly task: string }> };
        };
        const all = (yield* everyProjected(session, { _tag: "task", where: { add: [key] } }, [
          "origin",
        ])) as unknown as ReadonlyArray<{
          readonly ref: { readonly id: string };
          readonly fields: { readonly origin: ReadonlyArray<unknown> };
        }>;
        return [
          ...all.filter((t) => t.fields.origin.length === 0),
          ...(add.fields?.repeats ?? []).map(({ task }) => ({ ref: { id: task } })),
        ];
      }).pipe(Effect.orDie);
    /** Adds them in one; gives how many downloads that made, of which `room` have a card each. */
    const added = (
      m: Message,
      key: string,
      links: ReadonlyArray<string>,
      choices: Obj | undefined,
      room: number,
    ) =>
      Effect.gen(function* () {
        const begun = yield* cards.coming(
          Effect.gen(function* () {
            const answer = yield* Effect.result(
              session.call("add", {
                key,
                inputs: links.map((url) => ({ _tag: "link", url })),
                ...(choices === undefined ? {} : { choices }),
              }),
            );
            if (answer._tag === "Failure")
              return answer.failure instanceof Refused
                ? { tasks: [], refused: answer.failure }
                : yield* Effect.die(answer.failure);
            const report = answer.success as unknown as Added;
            const before = report.skipped.find((s) => s.code === "key_taken");
            const made = before === undefined ? report.tasks : yield* tasksOf(key);
            // A link of a download that isn't over yet shows that download.
            const there = new Set(
              report.skipped.flatMap((s) => (s.copy?.id === undefined ? [] : [s.copy.id])),
            );
            const ids = [...new Set([...made.map((t) => t.ref.id), ...there])];
            // Shown already, where the same message is dealt with again.
            const shown = new Set(
              before === undefined
                ? []
                : (yield* home.store.cards).flatMap((c) => (c.ends === undefined ? [c.task] : [])),
            );
            const tasks = ids.slice(0, room).filter((id) => !shown.has(id));
            return { tasks, ids, there, report, before };
          }),
        );
        if ("refused" in begun) {
          yield* out.send({ text: callFailureText(w.t, begun.refused) }, { to: m.message_id });
          return 0;
        }
        const { tasks, ids, there, report, before } = begun;
        for (const id of tasks) {
          const message = yield* out.send(w.say("looking"));
          if (message === undefined) cards.skip(id);
          else
            yield* cards.follow(message, id, {
              asked: true,
              again: there.has(id),
              link: m.message_id,
            });
        }
        for (const s of report.skipped) {
          if (s === before || s.copy !== undefined) continue;
          const at = s.path?.[0] === "inputs" ? links[Number(s.path[1])] : undefined;
          yield* out.send(w.say("not_added", { title: at ?? links[0]!, reason: w.skip(s) }), {
            to: m.message_id,
          });
        }
        // What using Arroxy means, which the core gives one answer alone.
        for (const n of report.notices)
          if (n.code === "terms_note") yield* out.send({ text: w.note(n) });
        return ids.length;
      });
    /** Those of `links` that name both a video and the list it was opened from. */
    const inLists = (links: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const plan = yield* Effect.result(
          session.call("plan", {
            of: { _tag: "links", inputs: links.map((url) => ({ _tag: "link", url })) },
            light: true,
          }),
        );
        if (plan._tag === "Failure") return [];
        const { inputs } = plan.success as unknown as {
          readonly inputs: ReadonlyArray<{ readonly names?: string }>;
        };
        return links.filter((_, i) => inputs[i]?.names === "both");
      });
    const links = (m: Message, all: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const key = `telegram-${bot}-${m.chat.id}-${m.message_id}`;
        const { fields } = (yield* Effect.orDie(
          session.call("get", { ref: { _tag: "telegram_bot" }, fields: ["asksFirst"] }),
        )) as unknown as { readonly fields: { readonly asksFirst: "lists" | "always" | "never" } };
        // A link to a video opened from a list names both: it is taken as its list,
        // whose question offers the video alone beside all there is of the list.
        const asks = {
          lists: { entries: "ask", itemOrList: "list" },
          always: { "*": "ask", itemOrList: "list" },
        } as const;
        const choices = fields.asksFirst === "never" ? undefined : asks[fields.asksFirst];
        // Two videos of one list would be that list once in one add, and the
        // second video lost, so each such link has an add of its own.
        const apart = choices === undefined || all.length === 1 ? [] : yield* inLists(all);
        const rest = all.filter((url) => !apart.includes(url));
        const adds = [
          ...(rest.length === 0 ? [] : [{ key, links: rest }]),
          ...apart.map((url) => ({ key: `${key}-${all.indexOf(url)}`, links: [url] })),
        ];
        let made = 0;
        for (const a of adds)
          made += yield* added(m, a.key, a.links, choices, Math.max(0, CARDS - made));
        if (made > CARDS) yield* out.send(w.say("and_more", { count: made - CARDS }));
      });
    const withMenu = (said: Said) =>
      Effect.map(pausedNow(session), (paused): Said => ({ ...said, menu: menuOf(w, paused) }));
    const help = () => out.send(withMenu(w.say("help")));
    const commanded = (c: Command): Effect.Effect<unknown, unknown> => {
      const opened = (root: Root) =>
        Effect.flatMap(settingsMessage(session, home.device, w, root, []), (said) =>
          said === undefined ? Effect.void : out.send(said),
        );
      switch (c) {
        case "status":
          return Effect.flatMap(statusMessage(session, w), (said) => out.send(said));
        case "settings":
          return opened("set");
        case "profile":
          return opened("prof");
        case "pause":
        case "resume":
          return Effect.flatMap(pauseMessage(session, w, c), (said) => out.send(said));
      }
    };

    // ---- What the person presses.

    /** What a press came to: a line over the chat, or nothing to say. */
    type Line = string | undefined;
    const put = (message: number, said: Said): Effect.Effect<Line> =>
      Effect.as(
        out.edit(message, () => said),
        undefined,
      );

    /** Sends the answer to a download's question, or asks for the yes its size needs. */
    const answered = (
      message: number,
      t: Task,
      draft: Draft | undefined,
      sure?: Size,
    ): Effect.Effect<Line> =>
      Effect.gen(function* () {
        const action = (questionOf(t) as Obj | undefined)?.["answer"] as
          | { readonly call: Obj }
          | undefined;
        if (action === undefined) return w.say("gone").text;
        const fills = fillsOf(t, draft, w, sure) as ReadonlyArray<Fill>;
        const did = yield* asks(forward(action.call as never, fills as never));
        // What the picks come to, which the question alone doesn't say; another
        // size than the one agreed to is asked about again.
        if (did.code === "size_unconfirmed") {
          const size = did.params as Size;
          if (sure?.count === size.count && sure?.known === size.known) return did.line;
          yield* cards.turn(message, t.ref.id, { draft: withSure(t, draft, size) });
          return undefined;
        }
        if (did.line !== undefined) return did.line;
        return yield* Effect.as(cards.turn(message, t.ref.id, {}), undefined);
      });
    /** Takes the one video the link of a list was opened at, in the list's place: the same download, begun anew. */
    const alone = (message: number, t: Task): Effect.Effect<Line> =>
      Effect.gen(function* () {
        if (!aloneOf(t)) return w.say("gone").text;
        const ref = { _tag: "task", id: t.ref.id };
        const view = cards.viewOf(message);
        yield* cards.turn(message, t.ref.id, { leaves: t.epoch });
        const { line } = yield* asks(
          // Item or list is settled for the attempt that goes on, so that one ends first.
          edit(
            ...(t.state._tag === "active" || t.state._tag === "queued"
              ? [{ ref, patch: { want: "cancelled" } }]
              : []),
            { ref, patch: { choices: { itemOrList: "item" }, retry: true } },
          ),
        );
        if (line !== undefined) yield* cards.turn(message, t.ref.id, view);
        return line;
      });

    const picked = (message: number, t: Task, short: string): Effect.Effect<Line> =>
      Effect.gen(function* () {
        const profile = profileOf(yield* pickGroups, short);
        const asking = roundOf(t) !== undefined;
        if (profile === undefined || !(asking || pickable(t))) return w.say("gone").text;
        if (profile !== t.readsProfile) {
          const add = (yield* Effect.orDie(
            session.call("get", { ref: { _tag: "add", key: t.add } }),
          )) as unknown as { readonly spec?: { readonly inputs?: ReadonlyArray<unknown> } };
          const task = { _tag: "task", id: t.ref.id };
          // An add's only download reads the add's.
          const only = t.origin.length === 0 && add.spec?.inputs?.length === 1;
          const { line, code, at } = yield* asks(
            edit(
              { ref: only ? { _tag: "add", key: t.add } : task, patch: { profile } },
              // What it has is of the other profile; with nothing yet there is nothing to start over.
              ...(asking ? [] : [{ ref: task, patch: { startOver: true } }]),
            ),
          );
          // One that has nothing yet has nothing to start over, and its new profile all the same.
          if (line !== undefined && !(at === 1 && code === "not_settable")) return line;
        }
        const { draft } = cards.viewOf(message);
        return yield* Effect.as(cards.turn(message, t.ref.id, { draft }), undefined);
      });

    const sites = Effect.map(
      Effect.orDie(everyRecord(session, { _tag: "site", where: {} })),
      (all) =>
        all as unknown as ReadonlyArray<{
          readonly ref: { readonly site: string };
          readonly spec: { readonly profile?: string; readonly off?: boolean };
        }>,
    );
    const always = (t: Task): Effect.Effect<Line> =>
      Effect.gen(function* () {
        if (!pickedApart(t, w)) return w.say("gone").text;
        const site = t.site!;
        const was = (yield* sites).find((s) => s.ref.site === site)?.spec;
        const { line } = yield* asks(
          edit({
            ref: { _tag: "site", site },
            patch: { profile: t.readsProfile, off: null },
          }),
        );
        if (line !== undefined) return line;
        yield* out.send({
          ...w.say("from_now", {
            site: w.name.site(site),
            title: w.name.profile(t.readsProfile),
          }),
          buttons: [
            [
              {
                label: w.say("undo").text,
                data: dataOf(
                  "undo",
                  shortOf(site),
                  shortOf(t.readsProfile),
                  was?.profile === undefined ? "-" : shortOf(was.profile),
                  was?.off === true ? "off" : "on",
                ),
              },
            ],
          ],
        });
        return undefined;
      });
    // Undoes `always` while nothing else changed it: the message stays for years.
    const undone = (
      message: number,
      [site = "", set = "", was = "-", on]: ReadonlyArray<string>,
    ): Effect.Effect<Line> =>
      Effect.gen(function* () {
        const now = (yield* sites).find((s) => shortOf(s.ref.site) === site);
        if (now === undefined || shortOf(now.spec.profile ?? "") !== set) return w.say("gone").text;
        const before = was === "-" ? undefined : profileOf(yield* pickGroups, was);
        // The one before is gone or hidden since, so there is nothing to go back to.
        if (was !== "-" && before === undefined) return w.say("gone").text;
        const { line } = yield* asks(
          edit({
            ref: now.ref as unknown as Obj,
            patch: {
              profile: before ?? null,
              ...(before !== undefined && on === "off" ? { off: true } : {}),
            },
          }),
        );
        return line ?? (yield* put(message, w.say("undone", { site: w.name.site(now.ref.site) })));
      });

    const copyPicker = (t: Task, tab: string | undefined): Effect.Effect<Said> =>
      Effect.map(pickGroups, (groups) => ({
        ...lines(w.say("title", { title: nameOf(t) }), w.say("which_copy")),
        buttons: pickerRows(
          groups,
          { shown: tab, now: t.readsProfile },
          {
            tab: (short) => dataOf("ctab", t.ref.id, short),
            use: (short) => dataOf("cuse", t.ref.id, short),
          },
          { label: w.say("not_now").text, data: dataOf("cno", t.ref.id) },
          w.say("all_profiles").text,
        ),
      }));
    const copied = (message: number, t: Task, short: string): Effect.Effect<Line> =>
      Effect.gen(function* () {
        const profile = profileOf(yield* pickGroups, short);
        if (profile === undefined || t.input._tag !== "link") return w.say("gone").text;
        // One copy for each time it was offered, however often it is tapped.
        const key = `telegram-${bot}-copy-${message}`;
        const inputs = [{ _tag: "link", url: t.input.url }];
        const { made, why, line, code } = yield* cards.coming(
          Effect.gen(function* () {
            const { answer, ...said } = yield* asks({
              method: "add",
              payload: { key, inputs, profile, again: true },
            });
            const report = answer as unknown as Added | undefined;
            const why = report?.skipped[0];
            const made = why?.code === "key_taken" ? (yield* tasksOf(key))[0] : report?.tasks[0];
            return { ...said, why, made, tasks: made === undefined ? [] : [made.ref.id] };
          }),
        );
        if (made === undefined)
          return line ?? code ?? (why === undefined ? w.say("gone").text : w.skip(why));
        return yield* Effect.as(cards.follow(message, made.ref.id, { asked: true }), undefined);
      });
    const those = (t: Task): Effect.Effect<Line> =>
      Effect.gen(function* () {
        const set = (yield* Effect.orDie(
          session.call("find", {
            of: { _tag: "task", where: { origin: [t.ref.id], state: ["failed"] } },
            page: { limit: 1 },
          }),
        )) as unknown as {
          readonly total?: number;
          readonly actions?: ReadonlyArray<{ readonly code: string; readonly call: Obj }>;
        };
        const retry = set.actions?.find((a) => a.code === "retry");
        if (retry === undefined) return w.say("gone").text;
        const { line } = yield* asks(forward(retry.call as never));
        if (line !== undefined) return line;
        yield* out.send(w.say("trying", { count: set.total ?? 1 }));
        return undefined;
      });

    const act = (p: Press): Effect.Effect<Line, unknown> =>
      Effect.gen(function* () {
        const message = p.message?.message_id;
        const no = w.say("gone").text;
        const [first = "", ...rest] = partsOf(p.data ?? "");
        if (message === undefined) return no;
        const root = roots.find((r) => r === first);
        if (root !== undefined) {
          const said = yield* settingsMessage(session, home.device, w, root, rest);
          return said === undefined ? no : yield* put(message, said);
        }
        if (first === "undo") return yield* undone(message, rest);
        if (first === "list") {
          yield* out.send(yield* statusMessage(session, w));
          return undefined;
        }

        const asked = aboutOf(p.data ?? "");
        const t = asked === undefined ? undefined : yield* recordOf(asked.task);
        if (asked === undefined || t === undefined) return no;
        const id = t.ref.id;
        const [, short = "", ...places] = rest;
        if (asked.verb === "do") {
          const action = actionOf(t, short);
          if (action === undefined) return no;
          const { line } = yield* asks(forward(action.call as never));
          return yield* Effect.as(cards.turn(message, id, {}), line);
        }
        const view = cards.viewOf(message);
        switch (asked.verb) {
          case "pick":
          case "tab":
            if (roundOf(t) === undefined && !pickable(t)) return no;
            yield* cards.turn(message, id, {
              ...view,
              picking: {
                groups: view.picking?.groups ?? (yield* pickGroups),
                ...(asked.verb === "tab" ? { tab: short } : {}),
              },
            });
            return undefined;
          case "close":
            yield* cards.turn(message, id, { draft: view.draft });
            return undefined;
          case "use":
            return yield* picked(message, t, short);
          case "always":
            return yield* always(t);
          // From the list of what isn't finished: its message, anew.
          case "show": {
            const sent = yield* out.send(cardOf(t, w).said);
            if (sent !== undefined) yield* cards.follow(sent, id);
            return undefined;
          }
          case "those":
            return yield* those(t);
          // In place of its list, where that gives nothing.
          case "that":
            return yield* alone(message, t);
          case "copy":
            yield* out.send(yield* copyPicker(t, undefined));
            return undefined;
          case "ctab":
            return yield* put(message, yield* copyPicker(t, short));
          case "cuse":
            return yield* copied(message, t, short);
          case "cno":
            return yield* put(
              message,
              lines(w.say("title", { title: nameOf(t) }), w.say("nothing_more")),
            );
        }

        // The rest answer its question, as long as it is the one asked there.
        if (roundOf(t) === undefined || roundOf(t) !== short) return no;
        const { draft, choosing } = view;
        const chosen = (next: Choosing | undefined): Effect.Effect<Line> =>
          Effect.as(cards.turn(message, id, { draft, choosing: next }), undefined);
        const [prompt = -1, option = -1] = places.map(Number);
        const turned = (next: Draft | undefined): Effect.Effect<Line> =>
          next === undefined
            ? Effect.succeed(no)
            : stepOf(t, next, w)?._tag === "send"
              ? answered(message, t, next)
              : Effect.as(cards.turn(message, id, { draft: next }), undefined);
        const step = stepOf(t, draft, w);
        switch (asked.verb) {
          case "opt":
            return yield* turned(withPick(t, draft, prompt, option, w));
          case "ok":
            return yield* turned(withDone(t, draft, prompt, w));
          case "back":
            return yield* turned(withBack(t, draft, w));
          case "go":
            if (step?._tag !== "look") return no;
            return step.size?.ask === true
              ? yield* turned(withSure(t, draft, step.size))
              : yield* answered(message, t, draft);
          case "few": {
            const first =
              step?._tag === "look" && prompt > 0 ? yield* firstNew(session, t, prompt) : [];
            return first.length === 0
              ? no
              : yield* answered(
                  message,
                  t,
                  withOnly(t, draft, { keep: first.map((e) => e.id), again: [] }),
                );
          }
          case "alone":
            return yield* alone(message, t);
          case "which": {
            if (step?._tag !== "look") return no;
            const open = isOpen(t, choosing) ? choosing : undefined;
            const entries = open?.entries ?? (yield* entriesOf(session, t));
            if (entries.length === 0) return no;
            return yield* chosen({ round: short, on: new Set(), ...open, entries, page: prompt });
          }
          case "entry": {
            const next = isOpen(t, choosing) ? withEntry(choosing, places[0] ?? "") : undefined;
            // What was on is forgotten with a restart: the question stands as at first.
            return next === undefined
              ? yield* Effect.as(cards.turn(message, id, { draft }), no)
              : yield* chosen(next);
          }
          case "took":
            return step?._tag !== "look" || !isOpen(t, choosing) || choosing.on.size === 0
              ? no
              : yield* answered(message, t, withOnly(t, draft, keptOf(choosing)));
          case "unchosen":
            return yield* chosen(undefined);
          case "yes":
            return step?._tag === "sure" ? yield* answered(message, t, draft, step.size) : no;
          case "no": {
            const discard = (
              questionOf(t) as unknown as {
                readonly actions: ReadonlyArray<{ readonly code: string; readonly call: Obj }>;
              }
            ).actions.find((a) => a.code === "discard");
            if (discard === undefined) return no;
            // Said before it is done, as the download is gone the moment it is.
            yield* cards.turn(message, id, { refused: true });
            const { line } = yield* asks(forward(discard.call as never));
            if (line !== undefined) yield* cards.turn(message, id, view);
            return line;
          }
          default:
            return no;
        }
      });

    return {
      welcome: Effect.suspend(() => {
        out.heard();
        return Effect.andThen(
          out.send(withMenu(lines(strong(w.say("connected").text), w.say("connected_how")))),
          Effect.ignore(api.pictured(Number(bot))),
        );
      }),
      passed: (to) => Effect.ignore(api.send(to, w.say("code_passed"))),
      message: (m) =>
        Effect.gen(function* () {
          out.heard();
          w = yield* wording;
          const all = linksOf(m);
          const command = all.length > 0 ? undefined : commandOf(m.text ?? "", w);
          if (command !== undefined) return void (yield* commanded(command));
          if (all.length === 0) {
            // The rest of several pictures sent together, which say nothing of their own.
            if (m.media_group_id !== undefined && m.caption === undefined) return;
            const meant = nearly(m.text ?? "");
            return void (yield* meant === undefined
              ? help()
              : out.send(w.say("did_you_mean", { command: `/${meant}` })));
          }
          yield* links(m, all);
        }).pipe(Effect.orDie),
      press: (p) =>
        Effect.gen(function* () {
          w = yield* wording;
          const line = yield* act(p);
          yield* Effect.ignore(api.heard(p.id, line));
        }).pipe(Effect.orDie),
      keep: Effect.raceFirst(cards.kept, telling({ session, home, out, cards, wording: () => w })),
    };
  });
