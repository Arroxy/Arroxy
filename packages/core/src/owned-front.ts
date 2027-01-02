// The front's join with the modules of texts and answers (parts.ts): it finds
// the module a ref or an intent belongs to, says a record and a report the
// contract's way, and holds the rules that are the same for all of them
// (owned.ts, `OwnedRecords`).  The front knows none of the modules' names.

import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { SqlError as Sql } from "effect/sql";
import { actions, notices } from "@arroxy/contract/codes";
import { deletesMark } from "./deletes.ts";
import { english } from "./english.ts";
import { itemKeyOf } from "./hub.ts";
import { randomId } from "./ids.ts";
import { isLanguage } from "./languageTag.ts";
import type { ItemKey } from "./library.ts";
import {
  type By,
  type Did,
  type FileOwner,
  type FileSeen,
  type Left,
  type Offered,
  type OwnedRecords,
  textGoing,
} from "./owned.ts";
import type { Parts } from "./parts.ts";
import type { Picked } from "./text-files.ts";
import type { Some } from "./texts/texts.ts";
import type { Heard, Named } from "./texts/work.ts";
import { now, rfc3339 } from "./time.ts";

type SqlError = Sql.SqlError;
type Obj = { readonly [k: string]: unknown };
type Path = ReadonlyArray<string | number>;
interface Item {
  readonly ref: Obj;
  readonly patch?: Obj;
  readonly revision?: string;
}

export const ownedTypes = [
  "text_model",
  "ai_service",
  "ai_chat",
  "ai_answer",
  "torrent",
  "torrent_category",
] as const;
// Those an AI agent may write too.
const agentsToo: ReadonlySet<OwnedType> = new Set(["text_model", "torrent", "torrent_category"]);
// Those an edit that names none makes.
const isMade: ReadonlySet<string> = new Set(["ai_service", "torrent", "torrent_category"]);
export type OwnedType = (typeof ownedTypes)[number];
export const isOwned = (tag: unknown): tag is OwnedType =>
  (ownedTypes as ReadonlyArray<unknown>).includes(tag);

// What a file's edit asks of these modules; a set's edit takes the first two alone.
const making = ["makeText", "translate"] as const;
const fileActs = [...making, "removeText", "saveNote", "play", "leftAt", "goOn", "read"] as const;
const actsOn: { readonly [tag: string]: ReadonlyArray<string> } = {
  result: fileActs,
  found_file: fileActs,
  beside_file: ["show"],
  item: [...making, "makingText", "played", "openNote"],
  task: making,
  queue: ["makingText"],
};

/** Whether an item's edit or removal is these modules' to do, which no atomic call holds. */
export const isTheirs = (item: Item, removing: boolean): boolean => {
  const tag = String(item.ref["_tag"]);
  if (isOwned(tag)) return true;
  if (tag === "found_file" && (removing || item.ref["id"] === undefined)) return true;
  return !removing && (actsOn[tag] ?? []).some((k) => item.patch?.[k] !== undefined);
};

// A skip names a record there is, or a set of none for one still to be made.
const skippedOf = (ref: Obj): Obj =>
  ref["_tag"] === "found_file" && ref["id"] === undefined
    ? { _tag: "item", where: { ids: [] } }
    : ref["_tag"] === "ai_service" && ref["id"] === undefined
      ? { _tag: "ai_service", where: { state: [] } }
      : (ref["_tag"] === "torrent" || ref["_tag"] === "torrent_category") && ref["id"] === undefined
        ? { _tag: ref["_tag"], where: { ids: [] } }
        : ref;

const isPlain = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export const makeOwnedFront = (deps: {
  readonly parts: Parts;
  readonly skip: (left: Left, path: Path | undefined, of: Obj) => Obj;
  readonly noReach: Obj;
  /** The downloads whose texts a task ref names, by id; its `where` holds only filters the core acts on. */
  readonly taskIds: (ref: Obj) => Effect.Effect<ReadonlyArray<string>, unknown>;
  /** The things an item set names (refs.ts, `ItemWhere`). */
  readonly things: (where: Obj) => Effect.Effect<ReadonlyArray<ItemKey>, unknown>;
  readonly firstLanguage: Effect.Effect<string | undefined, unknown>;
}) => {
  const { parts } = deps;
  const { texts, files } = parts;
  const records: { readonly [T in OwnedType]: OwnedRecords } = {
    text_model: parts.models.records,
    ai_service: parts.ai.records,
    ai_chat: parts.ask.chats,
    ai_answer: parts.ask.answers,
    torrent: parts.torrents,
    torrent_category: parts.torrentCategories,
  };

  // An offer as the record's action.
  const asAction = (of: Obj, o: Offered): Obj => {
    const ref = o.ref ?? of;
    const call =
      o.patch === undefined
        ? { _tag: "remove", batch: [{ ref, ...o.remove }] }
        : { _tag: "edit", batch: [{ ref, patch: o.patch }] };
    return {
      code: o.code,
      ...(o.params === undefined ? {} : { params: o.params }),
      message: english(actions[o.code], o.params ?? {}),
      call,
      ...deletesMark(call),
      ...(o.confirm === undefined ? {} : { confirm: true }),
      ...(o.slots === undefined
        ? {}
        : { slots: o.slots.map((s) => ({ at: ["batch", 0, "patch", ...s.at], need: s.need })) }),
    };
  };
  const read = (type: OwnedType, key: string, whole: boolean, agent = false) =>
    Effect.map(records[type].record(key, whole), (r) => {
      if (r === undefined) return undefined;
      const ref = records[type].refOf(key);
      const said: Obj = {
        _tag: type,
        ref,
        message: r.message,
        notices: [],
        actions: r.actions.filter((o) => !(agent && o.persons)).map((o) => asAction(ref, o)),
        ...Object.fromEntries(
          Object.entries(r.fields).filter(([k]) => !(agent && r.persons?.includes(k))),
        ),
      };
      return { said, passing: new Set(r.passing) };
    });
  // `of` less the fields `passing` names, one of a field's own by `field.own`.
  const without = (of: Obj, passing: ReadonlySet<string>, at = ""): Obj =>
    Object.fromEntries(
      Object.entries(of).flatMap(([k, v]) =>
        passing.has(at + k)
          ? []
          : [[k, at === "" && isPlain(v) ? without(v, passing, `${k}.`) : v]],
      ),
    );
  // Its revision is of what a list says of it and stays so by itself, so `get`, `find` and a watch give
  // the same one, and a write that names it is checked against that.  An agent's
  // lacks what is the person's, and has the same revision.
  const record = (type: OwnedType, key: string, whole: boolean, agent: boolean) =>
    Effect.gen(function* (): Effect.fn.Return<Obj | undefined, SqlError> {
      const listed = yield* read(type, key, false);
      if (listed === undefined) return undefined;
      const shown = whole || agent ? yield* read(type, key, whole, agent) : listed;
      const digest = createHash("sha256")
        .update(JSON.stringify(without(listed.said, listed.passing)))
        .digest("hex");
      return shown && { ...shown.said, revision: digest.slice(0, 16) };
    });

  // What the modules offer on a file, in the order they show.
  const offersOn = (seen: FileSeen) =>
    [...parts.play.offers(seen), ...texts.offers(seen), ...parts.notes.offers(seen)]
      .concat(files.offers(seen))
      .map((o) => asAction({ ...seen.of }, o));

  const reportOf = (item: Item, path: Path | undefined, did: Did) =>
    Effect.map(now, (at): Obj => {
      const left =
        did._tag === "skipped"
          ? [did, ...(did.others ?? [])]
          : "left" in did
            ? (did.left ?? [])
            : [];
      const changed = did._tag === "changed";
      return {
        ref: item.ref,
        outcome:
          did._tag === "skipped"
            ? "refused"
            : changed && did.created !== undefined && skippedOf(item.ref) !== item.ref
              ? "created"
              : did._tag,
        ...("created" in did && did.created !== undefined ? { created: did.created } : {}),
        changed: changed ? did.fields.map((f) => [f]) : [],
        // What isn't there is what the write is on, never a thing its patch names.
        skipped: left.map((l) =>
          deps.skip(l, path && l.code === "not_found" ? ["ref"] : path, skippedOf(item.ref)),
        ),
        reach:
          changed && did.count !== undefined && item.ref["_tag"] === "task"
            ? { ...deps.noReach, tasks: { count: did.count, of: item.ref } }
            : deps.noReach,
        notices: ("notices" in did ? (did.notices ?? []) : []).map((n) => ({
          id: randomId("n"),
          code: n.code,
          params: n.params,
          message: english(notices[n.code], n.params),
          cause: notices[n.code].cause,
          at: rfc3339(at),
          actions: [],
        })),
        ...("more" in did ? did.more : {}),
      };
    });

  const notALanguage = (given: string): Did => ({
    _tag: "skipped",
    code: "not_a_language",
    params: { given },
  });
  // A write's language, and why it can't go on without one.
  const inLanguage = (named: unknown, go: (language: string) => Effect.Effect<Did, unknown>) =>
    Effect.flatMap(
      typeof named === "string" ? Effect.succeed(named) : deps.firstLanguage,
      (language): Effect.Effect<Did, unknown> =>
        language === undefined
          ? Effect.succeed({ _tag: "skipped", code: "language_unset", params: {} })
          : isLanguage(language)
            ? go(language)
            : Effect.succeed(notALanguage(language)),
    );

  const changedOr = (yes: boolean, field: string): Did =>
    yes ? { _tag: "changed", fields: [field] } : { _tag: "unchanged" };

  // A set by its things, or by its downloads.
  const setOf = (ref: Obj) => {
    const { _tag: tag, where, ...one } = ref;
    return tag === "item"
      ? Effect.succeed({ items: (where as Obj | undefined) ?? { ids: [one] } })
      : Effect.map(deps.taskIds(ref), (tasks) => ({ tasks }));
  };
  const ownerOf = (ref: Obj): FileOwner | undefined =>
    ref["_tag"] === "result" || ref["_tag"] === "found_file"
      ? { _tag: ref["_tag"], id: String(ref["id"]) }
      : undefined;
  // `did`, with those that never came to it.
  const besides = (did: Did, left: ReadonlyArray<Left>): Did =>
    left.length === 0 || did._tag === "removed"
      ? did
      : did._tag === "skipped"
        ? { ...did, others: [...(did.others ?? []), ...left] }
        : { ...did, left: [...(did.left ?? []), ...left] };

  // One intent on the files `ref` names.
  const act = (ref: Obj, intent: string, asked: unknown, by: By, dryRun: boolean) =>
    Effect.gen(function* () {
      if (intent === "played") {
        const { items } = (yield* setOf(ref)) as { readonly items: Obj };
        return yield* parts.play.mark(yield* deps.things(items), asked === true, dryRun);
      }
      if (intent === "openNote")
        return yield* parts.notes.open(ref as unknown as ItemKey, by, dryRun);
      if (intent === "show") {
        const id = String(ref["id"]);
        return asked === "stop"
          ? dryRun
            ? changedOr(true, intent)
            : yield* parts.play.hide(id, by)
          : yield* parts.play.show(id, by, dryRun);
      }
      const one = ownerOf(ref);
      // Work may go on for a file that isn't the one a new press would mean.
      if (intent === "makeText" && asked === "stop") {
        const of = one === undefined ? yield* files.all(yield* setOf(ref)) : [one];
        if (!dryRun) return yield* texts.stop(of);
        const count = of.filter(texts.going).length;
        const did: Did =
          count === 0 ? { _tag: "unchanged" } : { _tag: "changed", fields: [intent], count };
        return did;
      }
      const { files: of, left }: Picked =
        one === undefined
          ? yield* files.pick(yield* setOf(ref), intent === "translate")
          : { files: [one], left: [] };
      const did: Did =
        of.length === 0
          ? left[0] === undefined
            ? { _tag: "unchanged" }
            : { _tag: "skipped", ...left[0], others: left.slice(1) }
          : besides(yield* actOn(of, intent, asked, by, dryRun, ref["_tag"] === "item"), left);
      return did;
    });
  const actOn = (
    of: ReadonlyArray<FileOwner>,
    intent: string,
    asked: unknown,
    by: By,
    dryRun: boolean,
    ofThings: boolean,
  ): Effect.Effect<Did, unknown> =>
    Effect.gen(function* () {
      const first = of[0]!;
      const want = asked as Obj;
      switch (intent) {
        case "makeText":
          if (want["language"] !== undefined && !isLanguage(String(want["language"])))
            return notALanguage(String(want["language"]));
          return yield* texts.make(
            of,
            {
              _tag: "speech",
              ofThings,
              fromSound: want["fromSound"] === true,
              ...(want["language"] === undefined ? {} : { language: String(want["language"]) }),
              ...(want["textsOk"] === undefined ? {} : { ok: want["textsOk"] }),
            },
            by,
            dryRun,
          );
        case "translate":
          return yield* inLanguage(want["to"], (to) =>
            texts.make(
              of,
              {
                _tag: "translation",
                ofThings,
                to,
                again: want["again"] === true,
                ...(want["by"] === undefined ? {} : { by: want["by"] as Named }),
                ...(want["told"] === undefined ? {} : { told: want["told"] as Heard }),
                ...(want["textsOk"] === undefined ? {} : { ok: want["textsOk"] }),
              },
              by,
              dryRun,
            ),
          );
        case "removeText":
          return yield* files.removeText(first, want, by, dryRun);
        case "saveNote":
          return yield* parts.notes.save(first, want, by, dryRun);
        case "play":
          if (asked === "stop")
            return dryRun ? changedOr(true, intent) : yield* parts.play.stop(first, by);
          return yield* parts.play.play(first, by, dryRun);
        case "goOn":
          return yield* parts.play.takeOff(first, by, dryRun);
        case "read":
          return dryRun && !by.agent
            ? ({ _tag: "unchanged" } as Did)
            : yield* parts.play.read(first, asked === true, by);
        default:
          return dryRun
            ? ({ _tag: "unchanged" } as Did)
            : yield* parts.play.left(first, Number(asked));
      }
    });

  // Of the things Texts tells of, those a set names; undefined where it tells of none.
  const toldIn = (where: Obj) =>
    Effect.gen(function* () {
      const told = texts.told();
      if (told.length === 0) return undefined;
      const only = where["ids"] as ReadonlyArray<ItemKey> | undefined;
      const named = only && new Set(only.map(itemKeyOf));
      const ids = named === undefined ? told : told.filter((i) => named.has(itemKeyOf(i)));
      const held = new Set((yield* deps.things({ ...where, ids })).map(itemKeyOf));
      return held.size === 0
        ? undefined
        : ({ where, holds: (i) => held.has(itemKeyOf(i)) } satisfies Some);
    });
  // `makingText`, of the queue's whole line or of what a set of things has in it.
  const actOnLine = (ref: Obj, asked: unknown, by: By, dryRun: boolean) =>
    Effect.gen(function* () {
      const field = "makingText";
      const some = ref["_tag"] === "item" ? yield* toldIn((ref["where"] ?? {}) as Obj) : undefined;
      if (ref["_tag"] === "item" && some === undefined) return changedOr(false, field);
      if (typeof asked === "object")
        return yield* texts.again((asked as Obj)["textsOk"], by, dryRun, some);
      if (dryRun) {
        const f = yield* some === undefined ? texts.figure : texts.figureOf(some);
        const round = f?.["together"] as { asked: number; done: number } | undefined;
        return changedOr(
          asked === "stop"
            ? round !== undefined &&
                (round.done < round.asked || f?.["languageNeeded"] !== undefined)
            : f?.["unwritten"] !== undefined,
          field,
        );
      }
      return yield* asked === "stop" ? texts.stop(some ?? "all") : texts.dismiss(some);
    });
  // `w` narrowed to things with one of `values` at `key`.
  const within = (key: string, values: ReadonlyArray<string>, w: Obj = {}): Obj => {
    const asked = w[key] as ReadonlyArray<string> | undefined;
    return { ...w, [key]: asked?.filter((x) => values.includes(x)) ?? values };
  };
  // A figure with what can be done about what it counts, by `makingText` of `ref`.
  const offered = (making: Obj, ref: Obj, some?: Some) => {
    const { asked, done } = making["together"] as { asked: number; done: number };
    const going = texts.things(textGoing).filter((i) => some === undefined || some.holds(i));
    const act = (o: Offered) => asAction(ref, o);
    return {
      makingText: making,
      actions: [
        // One left to wait for its language from an older round is in no count.
        ...(done < asked || making["languageNeeded"] !== undefined
          ? [
              {
                ...act({ code: "stop_making_text", patch: { makingText: "stop" } }),
                reach: {
                  count: going.length,
                  of: { _tag: "item", where: within("makingText", textGoing, some?.where) },
                },
              },
            ]
          : []),
        ...(making["unwritten"] === undefined
          ? []
          : [
              act({
                code: "make_texts_again",
                patch: { makingText: { again: true } },
                slots: [{ at: ["makingText", "textsOk"], need: "textsOk" }],
              }),
              act({ code: "dismiss_unwritten", patch: { makingText: "dismiss" } }),
            ]),
      ],
    };
  };

  const ownedWrite = (type: OwnedType, item: Item, removing: boolean, by: By, dryRun: boolean) =>
    Effect.gen(function* () {
      const it = records[type];
      if (by.agent && !agentsToo.has(type))
        return { _tag: "skipped", code: "person_only", params: {} } as Did;
      const patch = item.patch ?? {};
      if (isMade.has(type) && item.ref["id"] === undefined)
        return yield* it.write(undefined, patch, by, dryRun);
      const key = it.keyOf(item.ref);
      const before = yield* record(type, key, false, false);
      if (before === undefined)
        // Its module knows whether one that is removed may come back.
        return patch["restore"] === true && !removing
          ? yield* it.write(key, patch, by, dryRun)
          : ({ _tag: "skipped", code: "not_found", params: {} } as Did);
      if (item.revision !== undefined && item.revision !== before["revision"])
        return { _tag: "skipped", code: "changed_since", params: {} } as Did;
      if (removing)
        return yield* (
          it.remove?.(key, by, dryRun, item as unknown as Obj) ??
            Effect.succeed({ _tag: "skipped", code: "not_built", params: {} } as Did)
        );
      const ask = patch["ask"] as Obj | undefined;
      if (ask === undefined || "question" in ask) return yield* it.write(key, patch, by, dryRun);
      return yield* inLanguage(ask["language"], (language) =>
        it.write(key, { ...patch, ask: { ...ask, language } }, by, dryRun),
      );
    });

  return {
    /** A record of theirs; `whole`: with what a list leaves out. */
    record,
    keyOf: (type: OwnedType, ref: Obj) => records[type].keyOf(ref),
    refOf: (type: OwnedType, key: string) => records[type].refOf(key),
    keys: (type: OwnedType, where: Obj) => records[type].keys(where),

    /**
     * Does what an item `isTheirs` asks, and reports it.  `stale`: it names a
     * revision its download, result or thing has left behind.
     */
    write: (item: Item, removing: boolean, by: By, dryRun: boolean, stale: boolean) =>
      Effect.gen(function* () {
        const tag = String(item.ref["_tag"]);
        const patch = item.patch ?? {};
        if (isOwned(tag))
          return yield* reportOf(
            item,
            undefined,
            yield* ownedWrite(tag, item, removing, by, dryRun),
          );
        if (removing)
          return yield* reportOf(
            item,
            undefined,
            yield* files.takeOut(String(item.ref["id"]), by, dryRun),
          );
        if (tag === "found_file" && item.ref["id"] === undefined)
          return yield* reportOf(
            item,
            ["patch", "path"],
            by.here
              ? yield* files.open(String(patch["path"]), by, dryRun)
              : {
                  _tag: "skipped",
                  code: "this_device_only",
                  params: { command: `arroxy open ${String(patch["path"])}` },
                },
          );
        if (stale)
          return yield* reportOf(item, undefined, {
            _tag: "skipped",
            code: "changed_since",
            params: {},
          });
        // One intent at a time, each a write of its own.
        const asked = Object.keys(patch);
        const intent = asked[0]!;
        if (asked.length > 1)
          return yield* reportOf(item, undefined, {
            _tag: "skipped",
            code: "not_settable",
            params: {},
          });
        return yield* reportOf(
          item,
          ["patch", intent],
          intent === "makingText"
            ? yield* actOnLine(item.ref, patch[intent], by, dryRun)
            : yield* act(item.ref, intent, patch[intent], by, dryRun),
        );
      }),

    /** The language a write names, which the first one of a person's sets as the first language. */
    languageNamed: (item: Item): string | undefined => {
      const patch = item.patch ?? {};
      const named =
        (patch["translate"] as Obj | undefined)?.["to"] ??
        (patch["ask"] as Obj | undefined)?.["language"];
      return typeof named === "string" ? named : undefined;
    },

    /** The queue's `makingText` with what it offers; absent when there is nothing to tell. */
    onQueue: Effect.map(texts.figure, (making) =>
      making === undefined ? undefined : offered(making, { _tag: "queue" }),
    ),
    /** A result's record with the work on its text, and what can be done with that. */
    onResult: <R extends Obj>(rec: R): R => {
      const of: FileOwner = { _tag: "result", id: String((rec["ref"] as Obj)["id"]) };
      const work = texts.work(of);
      const more = offersOn({ of, record: rec, work });
      return {
        ...rec,
        ...(work.length === 0 ? {} : { makingText: work }),
        ...(more.length === 0
          ? {}
          : { actions: [...(rec["actions"] as ReadonlyArray<Obj>), ...more] }),
      };
    },
    /**
     * An item's, likewise.  A file of the person's own has no record, so what
     * can be done with the first of its `found` stands among the item's actions.
     */
    onItem: <R extends Obj>(rec: R): R => {
      const ref = rec["ref"] as { readonly site: string; readonly id: string } & Obj;
      const work = texts.workOn({ site: ref.site, id: ref.id });
      const found = (rec["found"] as ReadonlyArray<Obj> | undefined)?.[0];
      const id = (found?.["ref"] as Obj | undefined)?.["id"];
      const of: FileOwner = { _tag: "found_file", id: String(id) };
      const more = found === undefined ? [] : offersOn({ of, record: found, work: texts.work(of) });
      return {
        ...rec,
        ...(work.length === 0 ? {} : { makingText: work }),
        ...(more.length === 0
          ? {}
          : { actions: [...(rec["actions"] as ReadonlyArray<Obj>), ...more] }),
      };
    },
    /** An item's with the person's notes on it, which a read of their folder gives. */
    withNotes: <R extends Obj>(rec: R): Effect.Effect<R> => {
      const { site, id } = rec["ref"] as unknown as ItemKey;
      return Effect.map(parts.notes.of({ site, id }), (its) =>
        its === undefined
          ? rec
          : {
              ...rec,
              notes: {
                path: its.path,
                all: its.all.map(({ picture, ...m }) => ({
                  ...m,
                  ...(picture === undefined ? {} : { picture: true }),
                })),
                actions: [
                  asAction(
                    { _tag: "item", site, id },
                    { code: "open_note", patch: { openNote: true } },
                  ),
                ],
              },
            },
      );
    },
    notePicture: parts.notes.picture,
    /**
     * What a set of things offers together, each with how many it reaches:
     * its call names the set narrowed to those.  `count`: of a set.
     * `transcribed`: how many of one have a transcript, and how many none.
     * Where the set names lists, the queue's `makingText` of this set alone
     * too, with what it offers on that.
     */
    onItems: <E>(
      where: Obj,
      count: (where: Obj) => Effect.Effect<number, E>,
      transcribed: (where: Obj) => Effect.Effect<{ kept: number; none: number }, E>,
    ) =>
      Effect.gen(function* () {
        const { kept, none } = yield* transcribed(where);
        const textless = within("transcript", ["none"], where);
        const going = texts.things(textGoing).length > 0;
        const without =
          none - (going ? yield* count(within("makingText", textGoing, textless)) : 0);
        const asking = within("makingText", ["language_needed"], where);
        const unsaid = going ? yield* count(asking) : 0;
        const texted = within("transcript", ["kept"], where);
        const slot = (need: "language" | "textsOk") => ({ at: ["makeText", need], need });
        const offer = (n: number, w: Obj, o: Offered) => {
          const of = { _tag: "item", where: w };
          return n === 0 ? [] : [{ ...asAction(of, o), reach: { count: n, of } }];
        };
        const some = where["list"] === undefined ? undefined : yield* toldIn(where);
        const making = some && (yield* texts.figureOf(some));
        const line = making && offered(making, { _tag: "item", where }, some);
        const actions: ReadonlyArray<Obj> = [
          ...offer(without, textless, {
            code: "make_text",
            patch: { makeText: {} },
            slots: [slot("language"), slot("textsOk")],
          }),
          ...offer(unsaid, asking, {
            code: "say_language",
            patch: { makeText: {} },
            slots: [slot("language")],
          }),
          // Of those that have it in that language already it changes nothing.
          ...offer(kept, texted, {
            code: "translate_text",
            patch: { translate: {} },
            slots: [
              { at: ["translate", "to"], need: "language" },
              { at: ["translate", "textsOk"], need: "textsOk" },
            ],
          }),
          ...(line?.actions ?? []),
        ];
        return { ...(line === undefined ? {} : { makingText: line.makingText }), actions };
      }),
    /** What Reset Arroxy's sign-ins part takes of theirs (ai.ts). */
    accounts: { held: parts.ai.held, forget: parts.ai.forget },
    settled: texts.settled,
    fileAt: files.fileAt,
    busy: () => texts.busy(),
  };
};
export type OwnedFront = ReturnType<typeof makeOwnedFront>;
