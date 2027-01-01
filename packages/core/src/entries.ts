// Entries and items, part of Tasks: the records `get` and `find` serve for
// lists' entries and for items, each entry decision as records show it,
// and the completeness of an add or a list (ARCHITECTURE.md, Contract and
// handshake, "What a person pieces together from a screen comes back from
// one core query"; ARCHITECTURE.md, Library types, "The core serves
// completeness").  All of it is worked out when asked, from Library's
// entries, items and results and lists.ts's decisions; nothing here is
// stored, so it never goes stale.  This module is the one owner of those
// views and of completeness; Tasks hands in only what its own records know
// (`EntriesDeps`).
//
// An entry is in an add's scope when the add decided it, or when it is an
// entry of a list the add walked, which it then hasn't decided yet.  `add`
// on a ref or a `where` scopes every decision a record shows and every
// decision filter to those adds; without it every add's count.  A filter
// on decisions matches an entry when one of its decisions in scope does.
//
// A kept decision has two kinds (lists.ts, "An add decides an entry
// once"): the one it was kept under (`kind`), which a list's
// completeness groups by and `where.kind` filters by, and the concrete
// kind its task made (`made`) with its parts, which having compares
// (Library's `had`, the rule `begin` skips by).
//
// Completeness: of the item entries an add kept, each is `have` when
// Library's `judge` finds a result of its decision's kind and parts that
// the add's duplicates choice counts as had, else `gone` when its item is
// gone at its site, else `removedWithoutResult` when its task was removed
// without one, else `missing`.  Before its task passed `begin` a decision
// has no concrete kind, and a result is never of the kind "as served":
// such an entry is had only once its task's `begin` records what it made.
// The four partition `kept`; it is complete when nothing is missing or
// removed without a result and its walk owes nothing.  A walk running or
// failed owes each entry it listed that its add hasn't decided (it has no
// kind to be counted under, so `undecided` counts it apart from `kept`) and
// each list with more to list (`listing`); one that ended done or cancelled
// owes neither.  A walk that failed to list a nested list owes it until it
// is walked again, done or not, unless it was cancelled or the site says the
// list is gone (`notWalked`, the entries that lead to those lists).  An
// entry that leads to a list, as a list entry or as an item entry whose task
// found a list and walked it, is never counted: that list's entries are.  Each count carries the ref of
// its entries.

import * as path from "node:path";
import { Effect } from "effect";
import { actions } from "@arroxy/contract/codes";
import type { EntryWhere as EntryWhereSchema } from "@arroxy/contract/refs";
import { opensInApp } from "@arroxy/os/opening";
import {
  type Duplicates,
  type EntryRow,
  inRange,
  type ItemKey,
  type Library,
  openActions,
  type ResultState,
  titleOfEntry,
  OWN_SITE,
} from "./library.ts";
import { english } from "./english.ts";
import { type Change, itemKeyOf, itemOfKey } from "./hub.ts";
import { meant } from "./ids.ts";
import { isShowable } from "./beside-files.ts";
import { type DecisionRow, leftOutAs, type Lists, type NotThere, sized } from "./lists.ts";
import { joinLayers, type Layers } from "./planner.ts";
import { type Micros, rfc3339 } from "./time.ts";
import { type ItemWhere, listGroupOf } from "./library-page.ts";

type Obj = { readonly [k: string]: unknown };

// Follow channel and Unfollow channel, as an item's record and a channel
// page's offer them, and Take out and Put back, as its record does: one edit
// of the item, at the revision it was read at.
const itemEdit = (item: ItemKey, patch: Obj, revision: string) => ({
  _tag: "edit",
  batch: [{ ref: { _tag: "item", site: item.site, id: item.id }, patch, revision }],
});
const itemAction = (
  code: "follow_channel" | "unfollow_channel" | "take_out" | "put_back" | "get_missing",
  item: ItemKey,
  patch: Obj,
  revision: string,
) => ({ code, message: actions[code].message, call: itemEdit(item, patch, revision) });
export const followAction = (
  item: ItemKey,
  link: string,
  title: string | undefined,
  revision: string,
) =>
  itemAction(
    "follow_channel",
    item,
    { follow: { link, ...(title === undefined ? {} : { title }) } },
    revision,
  );
export const unfollowAction = (item: ItemKey, revision: string) =>
  itemAction("unfollow_channel", item, { unfollow: true }, revision);

export type EntryWhere = typeof EntryWhereSchema.strict.Type;

// How `get` names one entry (refs.ts, `EntryAt`).
export type EntryAt =
  | { readonly id: string }
  | { readonly number: string }
  | { readonly item: ItemKey };

// A decision as the contract's `Decision` shows it (records.ts).
interface DecidedView {
  readonly walk: { readonly task: string; readonly epoch: number };
  readonly check: boolean; // placeholder: no check made it until subscriptions
  readonly at: string;
}
// A task's state as an entry's record shows it: no wait or question;
// on a done task, its duplicate notice when it ended as one.
export type EntryTaskState =
  | { readonly _tag: "queued" | "active" }
  | { readonly _tag: "done"; readonly ended: string; readonly duplicate?: unknown }
  | { readonly _tag: "cancelled"; readonly ended: string }
  | { readonly _tag: "failed"; readonly ended: string; readonly failure: unknown };
export type DecisionView =
  | (DecidedView & {
      readonly _tag: "kept";
      readonly task:
        | { readonly _tag: "task"; readonly id: string }
        | { readonly _tag: "removed"; readonly withResult: boolean };
      readonly taskState?: EntryTaskState;
      readonly kind: string;
      readonly made?: string;
      readonly parts?: ReadonlyArray<string>;
      readonly unsaid?: ReadonlyArray<string>;
      readonly result: ResultState;
      readonly counts: boolean;
    })
  | (DecidedView & {
      readonly _tag: "turned_away";
      readonly reason: { readonly code: string; readonly params?: Obj; readonly message: string };
    });

// One decision with its view and what records and completeness need of it.
export interface Shown {
  readonly row: DecisionRow;
  readonly view: DecisionView;
  readonly had: boolean; // Library's `had` under the add's duplicates choice
  readonly gone: boolean; // its item is gone at its site
  readonly notices: ReadonlyArray<Obj>;
  readonly actions: ReadonlyArray<Obj>;
}

export interface EntriesDeps {
  readonly library: Library;
  readonly lists: Lists;
  // The layers the entry's task reads, or would: its add's and each list
  // task's above it, outermost first, as `forEntry` gives them, and the
  // pin it reads them at (its task's, else its list task's).  Add it again
  // carries the add's and the lists' layers and that pin, so the new add
  // reads the profile and defaults versions the entry's task read.
  // `line`: nobody picked that profile and the entry's own link gets it by
  // its line, so an add of it names none.
  readonly entryLayers: (d: DecisionRow) => Effect.Effect<
    {
      readonly layers: Layers;
      readonly pin: number;
      readonly profile: string | null;
      readonly line?: true;
    },
    unknown
  >;
  // The add's own facts, for Add it again.
  readonly addOf: (
    add: string,
  ) => Effect.Effect<{ readonly profile: string; readonly choices?: Obj } | undefined, unknown>;
  // What an add's entries from one walk are judged by, as that walk's list
  // task resolves it, its layers kept after it is removed: the duplicates
  // choice (undefined: Arroxy's shipped value), and the codec Convert makes
  // a picture in, when it does.
  readonly duplicatesOf: (
    walkTask: string,
    add: string,
    // The profile the entries read once the list's task is removed.
    profile?: string,
  ) => Effect.Effect<{ readonly duplicates?: Duplicates; readonly codec?: string }, unknown>;
  // A turn-away's reason as the contract shows it, with its message.
  readonly reason: (
    code: string,
    params: Obj,
  ) => { readonly code: string; readonly params?: Obj; readonly message: string };
  // A task as its own record shows it, for an entry's record.
  readonly taskView: (task: string) => Effect.Effect<EntryTaskState | undefined, unknown>;
  // Which of these tasks ended as a duplicate in their current epoch.
  readonly duplicates: (
    tasks: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlySet<string>, unknown>;
  // The item's unended tasks, oldest first.
  readonly itemTasks: (item: ItemKey) => Effect.Effect<ReadonlyArray<string>, unknown>;
  // The item a task is for, as `itemTasks` counts it: the one it knows by
  // its key, else what its link names; undefined for neither.
  readonly taskItem: (task: string) => Effect.Effect<ItemKey | undefined, unknown>;
  // Those of the items, by `itemKeyOf`, a download of hasn't ended.
  readonly downloading: (
    items: ReadonlyArray<ItemKey>,
  ) => Effect.Effect<ReadonlySet<string>, unknown>;
  // A notice as Tasks' records show one.
  readonly notice: (code: string, params: Obj, at: Micros, actions: ReadonlyArray<Obj>) => Obj;
}

// An item's key as the hub's changes name it (`itemKeyOf`).
const keyStr = (k: { readonly site: string; readonly id: string }) => `${k.site}\u0000${k.id}`;
// Show in folder, as a record offers it for a file of the person's own.
const showFolder = (at: string) => ({
  code: "show_folder",
  params: { path: at },
  message: english(actions.show_folder, { path: at }),
});
const sameKey = (a: ItemKey, b: ItemKey) => a.site === b.site && a.id === b.id;
const catalogOf = (e: EntryRow): Obj => {
  const title = titleOfEntry(e);
  return title === undefined ? (e.catalog as Obj) : { ...e.catalog, title };
};
// Each field the filter names equals the record's.
const catalogMatches = (catalog: Obj, filter: Obj) =>
  Object.entries(filter).every(([k, v]) => catalog[k] === v);
// Its title has the text, or the item's id it is shown by without one; or
// that id or its own is meant by it.
const textMatches = (text: string, title: string | undefined, item: string, own: string) => {
  const t = text.toLowerCase();
  return (title ?? item).toLowerCase().includes(t) || meant(t, [item], own);
};
const removedWithout = (d: DecisionRow) => d.removed !== undefined && !d.removed.withResult;
const has = (xs: ReadonlyArray<string> | undefined, x: string) => xs?.includes(x) === true;

type Counted = "have" | "gone" | "removedWithoutResult" | "missing";
// Where one kept item entry counts, per the module's comment.
const countOf = (had: boolean, gone: boolean, removedWithoutResult: boolean): Counted =>
  had ? "have" : gone ? "gone" : removedWithoutResult ? "removedWithoutResult" : "missing";

// What a watch of entries or items follows: one entry as `get` names it,
// one item, or a set as `find` names it.
export type WatchScope =
  | {
      readonly _tag: "entry";
      readonly list: ItemKey;
      readonly at: EntryAt;
      readonly add?: string;
      readonly where?: undefined;
    }
  | { readonly _tag: "entry"; readonly where: EntryWhere }
  | {
      readonly _tag: "item";
      readonly site: string;
      readonly id: string;
      readonly where?: undefined;
    }
  | { readonly _tag: "item"; readonly where: ItemWhere };

// The ref a watch of entries or items sends a record or `left` under.
export type WatchedRef =
  | {
      readonly _tag: "entry";
      readonly list: ItemKey;
      readonly at: { readonly id: string };
      readonly add?: string;
    }
  | { readonly _tag: "item"; readonly site: string; readonly id: string };

// A watch's records as the front's `derived` reads them, by key: an
// entry's id, an item's `keyStr`.
export interface Watcher {
  // Its client pages the set with `find`, so a start sends none of it, and
  // `touched` names what a change moves of records never read here.
  readonly paged?: true;
  // The set's keys, or those of `keys` in it.
  readonly select: (keys?: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, unknown>;
  readonly record: (key: string) => Effect.Effect<Obj | undefined, unknown>;
  // Undefined for a record outside what is watched, which was never sent.
  readonly refOf: (key: string) => WatchedRef | undefined;
  // Before a batch of changes: stamps an earlier batch found moved and
  // never kept are found moved again.
  readonly start: Effect.Effect<void>;
  // The keys whose record a change may have moved; undefined for none.
  readonly touched: (c: Change) => Effect.Effect<ReadonlyArray<string> | undefined, unknown>;
  // Once the read of what a batch's `touched` named succeeded: the stamps
  // they found moved become the ones later changes compare with.
  readonly settle: Effect.Effect<void>;
}

// What a watch's records read beyond their own rows, so a change reaches
// the records that read what it moved and no others.  A note names one
// thing read, such as a walk's duplicates choice, an add, a list or a task,
// and holds the keys of the records that read it at their last read; a
// stamped one, for what can move without a change of its own, also holds a
// stamp of it then and the tasks whose change may move it.
const makeNotes = () => {
  interface Note {
    stamp?: string;
    readonly read?: Effect.Effect<string, unknown>;
    readonly keys: Set<string>;
  }
  const notes = new Map<string, Note>();
  const readBy = new Map<string, Set<string>>(); // a record's key: its notes
  const by = new Map<string, Set<string>>(); // a task: the stamped notes it may move
  // Stamps a change found moved, kept once the read it set off succeeds.
  let pending = new Map<string, string>();
  const forget = (key: string) => {
    for (const id of readBy.get(key) ?? []) {
      const n = notes.get(id);
      n?.keys.delete(key);
      if (n?.keys.size === 0) notes.delete(id);
    }
    readBy.delete(key);
  };
  const add = (id: string, key: string, n: Note) => {
    if (!notes.has(id)) notes.set(id, n);
    notes.get(id)!.keys.add(key);
    readBy.set(key, (readBy.get(key) ?? new Set()).add(id));
  };
  return {
    // Before a record is read again, or once it left the set: it reads
    // none of what it read.
    forget,
    // The keys of the records read since they were last forgotten.
    known: (): ReadonlyArray<string> => [...readBy.keys()],
    // The record of `key` read `id`.
    note: (id: string, key: string) => add(id, key, { keys: new Set() }),
    // The record of `key` read `id`, stamped by `read` when first noted;
    // a change of one of `tasks` may move it.
    stamped: (
      id: string,
      key: string,
      read: Effect.Effect<string, unknown>,
      tasks: () => Effect.Effect<ReadonlyArray<string>, unknown>,
    ) =>
      Effect.gen(function* () {
        if (!notes.has(id)) {
          const stamp = yield* read;
          for (const t of yield* tasks()) by.set(t, (by.get(t) ?? new Set()).add(id));
          notes.set(id, { stamp, read, keys: new Set() });
        }
        add(id, key, notes.get(id)!);
      }),
    // The records that read `id`.
    readers: (id: string): ReadonlyArray<string> => [...(notes.get(id)?.keys ?? [])],
    // The stamped notes a change of `task` may move.
    by: (task: string): ReadonlyArray<string> => [...(by.get(task) ?? [])],
    // The records that read a stamped note `pick` takes whose stamp moved.
    moved: (pick: (id: string) => boolean) =>
      Effect.gen(function* () {
        const out: Array<string> = [];
        for (const [id, n] of notes) {
          if (n.read === undefined || !pick(id)) continue;
          const s = yield* n.read;
          if (s === n.stamp) continue;
          pending.set(id, s);
          out.push(...n.keys);
        }
        return out as ReadonlyArray<string>;
      }),
    // A batch of changes starts: stamps an earlier one found moved and
    // never kept are found moved again.
    start: Effect.sync(() => void (pending = new Map())),
    settle: Effect.sync(() => {
      for (const [id, s] of pending) {
        const n = notes.get(id);
        if (n !== undefined) n.stamp = s;
      }
      pending = new Map();
    }),
  };
};

// A walk's stamped note for one add, `layers` when it stamps Add it
// again's layers too; the walk task and add a note id names.
const walkNote = (walk: string, add: string, layers: boolean) =>
  `walk:${walk}\u0000${add}\u0000${layers ? 1 : 0}`;
const walkOf = (id: string) => {
  const [walk, add] = id.slice("walk:".length).split("\u0000");
  return id.startsWith("walk:") ? { walk: walk!, add: add! } : undefined;
};

export const makeEntries = (deps: EntriesDeps) => {
  const { library, lists } = deps;

  // ---- One decision.

  // Its view, `had` and `gone`; `withTask`: the kept task's state, failure
  // and duplicate notice too, as an entry's record shows them.
  const viewOf = (
    d: DecisionRow,
    withTask: boolean,
  ): Effect.Effect<
    { readonly view: DecisionView; readonly had: boolean; readonly gone: boolean },
    unknown
  > =>
    Effect.gen(function* () {
      const base = { walk: d.walk, check: false, at: rfc3339(d.at) };
      if (d.decision === "turned_away") {
        const view: DecisionView = {
          _tag: "turned_away",
          ...base,
          reason: deps.reason(d.reason!.code, d.reason!.params ?? {}),
        };
        return { view, had: false, gone: false };
      }
      if (d.kind === undefined)
        return yield* Effect.die(new Error(`kept decision ${d.add}/${d.entry} has no kind`));
      const kind = d.made ?? d.kind;
      const by = yield* deps.duplicatesOf(d.walk.task, d.add, d.profile);
      const st = yield* library.judge(
        d.leadsTo,
        kind,
        d.parts,
        by.duplicates,
        kind === "video" || kind === "picture" ? by.codec : undefined,
      );
      const had = st.had !== undefined;
      const task =
        withTask && d.removed === undefined && d.task !== undefined
          ? yield* deps.taskView(d.task)
          : undefined;
      const view: DecisionView = {
        _tag: "kept",
        ...base,
        task:
          d.removed === undefined
            ? { _tag: "task", id: d.task ?? "" }
            : { _tag: "removed", withResult: d.removed.withResult },
        ...(task === undefined ? {} : { taskState: task }),
        kind: d.kind,
        ...(d.made === undefined ? {} : { made: d.made }),
        ...(d.parts === undefined ? {} : { parts: d.parts }),
        ...(d.unsaid === undefined ? {} : { unsaid: d.unsaid }),
        result: st.state,
        counts: had || st.gone,
      };
      return { view, had, gone: st.gone };
    });

  // A decision as records show it: its view, the notice of a kept entry
  // whose task was removed without a result, and Add it again on that one
  // or a turned-away one: a one-off add of what it leads to with the add's
  // and every list task's layers its entry's task reads (each ask unset),
  // recording the entry it came from.
  const againCall = (d: DecisionRow) =>
    Effect.map(deps.entryLayers(d), ({ layers, pin, profile, line }) => {
      // One the list left out by its size would be left out by itself too, so
      // the person's word takes that filter off.
      const by = d.reason?.params?.["filter"];
      const choices = {
        ...joinLayers(layers),
        ...(by === "filter.size" ? { [by]: "none" } : {}),
      };
      return {
        _tag: "add",
        inputs: [{ _tag: "link", url: d.link }],
        ...(profile === null || line === true ? {} : { profile }),
        pin,
        ...(Object.keys(choices).length === 0 ? {} : { choices }),
        facts: { entry: d.entry },
        again: true,
      } as const;
    });
  const shown = (d: DecisionRow, withTask: boolean): Effect.Effect<Shown, unknown> =>
    Effect.gen(function* () {
      const v = yield* viewOf(d, withTask);
      const removed = d.decision === "kept" && removedWithout(d);
      if (!removed && d.decision !== "turned_away")
        return { row: d, ...v, notices: [], actions: [] };
      const again = [
        {
          code: "add_item_again",
          message: actions.add_item_again.message,
          call: yield* againCall(d),
        },
      ];
      return {
        row: d,
        ...v,
        notices: removed ? [deps.notice("entry_removed", {}, d.removed!.at, again)] : [],
        actions: again,
      };
    });

  // ---- Lists and their entries.

  // These lists and every list they hold, at any depth, each once, with
  // their entries in entry-number order list by list.  A list is held
  // through a list entry, through an item entry whose item Library keeps
  // as a list, or through an item entry some add kept whose task found a
  // list and walked it.  A few queries per list.
  const expand = (roots: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const known = new Set((yield* library.lists()).map(keyStr));
      const out: Array<ItemKey> = [];
      const entries: Array<EntryRow> = [];
      const seen = new Set<string>();
      const todo = [...roots];
      while (todo.length > 0) {
        const l = todo.shift()!;
        if (seen.has(keyStr(l))) continue;
        seen.add(keyStr(l));
        out.push(l);
        for (const e of yield* library.entriesOf(l)) {
          entries.push(e);
          if (!e.self && known.has(keyStr(e.leadsTo))) todo.push(e.leadsTo);
        }
        todo.push(...(yield* lists.walkedIn(l)));
      }
      return { lists: out, entries, known };
    });
  // `expand`'s lists alone, without reading an entry.
  const listsUnder = (roots: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const out = new Set<string>();
      for (const todo = [...roots]; todo.length > 0;) {
        const l = todo.shift()!;
        if (out.has(keyStr(l))) continue;
        out.add(keyStr(l));
        todo.push(...(yield* library.listsIn(l)), ...(yield* lists.walkedIn(l)));
      }
      return out as ReadonlySet<string>;
    });
  // Whether a kept decision's entry leads to a list, never counted itself:
  // a list entry, an item Library keeps as a list, or one whose own task
  // walks a list.
  const leadsToList = (d: DecisionRow, known: ReadonlySet<string>) =>
    d.isList ||
    d.walks !== undefined ||
    (!sameKey(d.leadsTo, d.list) && known.has(keyStr(d.leadsTo)));

  // ---- Completeness.

  interface Kept {
    readonly entry: string;
    readonly had: boolean;
    readonly gone: boolean;
    readonly removedWithoutResult: boolean;
  }
  const entrySet = (ids: ReadonlyArray<string>, add?: string) => ({
    _tag: "entry",
    where: { ids, ...(add === undefined ? {} : { add: [add] }) },
  });
  // What a walk still owes: entries it listed and no decision covers, a list
  // with more to list, entries that lead to a nested list it failed to walk.
  interface Owed {
    readonly undecided: ReadonlyArray<string>;
    readonly listing: boolean;
    readonly notWalked: ReadonlyArray<string>;
  }
  const owes = (o: Owed) => o.undecided.length > 0 || o.listing || o.notWalked.length > 0;
  const tally = (kept: ReadonlyArray<Kept>, owed: Owed, add?: string) => {
    const by: Record<Counted, Array<string>> = {
      have: [],
      gone: [],
      removedWithoutResult: [],
      missing: [],
    };
    for (const k of kept) by[countOf(k.had, k.gone, k.removedWithoutResult)].push(k.entry);
    const t = (ids: ReadonlyArray<string>) => ({ count: ids.length, of: entrySet(ids, add) });
    return {
      complete: by.missing.length === 0 && by.removedWithoutResult.length === 0 && !owes(owed),
      listing: owed.listing,
      kept: t(kept.map((k) => k.entry)),
      have: t(by.have),
      gone: t(by.gone),
      removedWithoutResult: t(by.removedWithoutResult),
      missing: t(by.missing),
      undecided: t(owed.undecided),
      notWalked: t(owed.notWalked),
    };
  };
  const keptOf = (d: DecisionRow) =>
    Effect.map(viewOf(d, false), (v) => ({
      entry: d.entry,
      kind: d.kind ?? "",
      had: v.had,
      gone: v.gone,
      removedWithoutResult: removedWithout(d),
    }));

  // The add's completeness: undefined for an add that decided and listed no entry.
  const ofAdd = (add: string) =>
    Effect.gen(function* () {
      const ds = yield* lists.decisionsOf({ adds: [add] });
      const owed: Owed = {
        undecided: yield* lists.undecidedOfAdd(add),
        listing: yield* lists.listingOfAdd(add),
        notWalked: yield* lists.notWalkedOfAdd(add),
      };
      if (ds.length === 0 && !owes(owed)) return undefined;
      const known = new Set((yield* library.lists()).map(keyStr));
      const kept = yield* Effect.forEach(
        ds.filter((d) => d.decision === "kept" && !leadsToList(d, known)),
        keptOf,
      );
      return tally(kept, owed, add);
    });

  // What a list and the lists it holds kept that never had a file as they
  // keep it, each thing once: `missing`, by its newest decision, what Get all
  // that is missing downloads; how many are `coming`, which a download is for
  // now; and how many were `gone` at their site first.  `otherwise`: how many
  // things the list has another file of alone, such as a song's video, those
  // among them; `removed`, the rest of these, whose file as kept was removed.
  // It reads those alone, so a list that lacks little costs little, however
  // long it is.
  const lacking = (list: ItemKey) =>
    Effect.gen(function* () {
      const never = new Map<string, NotThere>();
      const otherwise = new Set<string>();
      for (const n of yield* lists.notThere(yield* library.heldLists(list))) {
        const key = itemKeyOf(n.decision.leadsTo);
        if (!n.came) never.set(key, n);
        if (n.otherwise) otherwise.add(key);
      }
      const there = [...never.values()].filter((n) => !n.gone).map((n) => n.decision);
      const now =
        there.length === 0
          ? new Set<string>()
          : yield* deps.downloading(there.map((d) => d.leadsTo));
      const missing = there.filter((d) => !now.has(itemKeyOf(d.leadsTo)));
      return {
        missing,
        coming: there.length - missing.length,
        gone: never.size - there.length,
        otherwise: otherwise.size,
        removed: [...otherwise].filter((k) => !never.has(k)).length,
      };
    });

  // A list's completeness per kind its adds kept entries under, the lists
  // it holds included (`x`, its `expand`), with the decisions it read.  An
  // entry kept by several adds under one kind counts once: had when any add
  // has it, removed without a result only when every add's task was.
  const ofList = (x: Effect.Success<ReturnType<typeof expand>>) =>
    Effect.gen(function* () {
      const byKind = new Map<string, Map<string, Kept>>();
      const decisions = yield* lists.decisionsOf({ lists: x.lists });
      for (const d of decisions) {
        if (d.decision !== "kept" || leadsToList(d, x.known)) continue;
        const f = yield* keptOf(d);
        const m = byKind.get(f.kind) ?? new Map<string, Kept>();
        const was = m.get(f.entry);
        m.set(f.entry, {
          entry: f.entry,
          had: f.had || was?.had === true,
          gone: f.gone,
          removedWithoutResult: f.removedWithoutResult && (was?.removedWithoutResult ?? true),
        });
        byKind.set(f.kind, m);
      }
      // An entry its add hasn't decided has no kind yet, so each kind lists
      // it, unless another add kept it: it counts once, as that add's.
      const kept = new Set([...byKind.values()].flatMap((m) => [...m.keys()]));
      const undecided: Array<string> = [];
      const notWalked: Array<string> = [];
      let listing = false;
      for (const l of x.lists) {
        for (const e of yield* lists.undecidedInList(l)) if (!kept.has(e)) undecided.push(e);
        notWalked.push(...(yield* lists.notWalkedInList(l)));
        listing = listing || (yield* lists.listingInList(l));
      }
      const owed: Owed = { undecided, listing, notWalked };
      // A list that kept nothing yet has no kind to carry them: they stand
      // under one without a kind.
      if (byKind.size === 0 && owes(owed)) byKind.set("", new Map());
      const completeness = [...byKind].map(([kind, m]) => ({
        ...(kind === "" ? {} : { kind }),
        of: entrySet([...m.keys()]),
        completeness: tally([...m.values()], owed),
      }));
      return { completeness, decisions };
    });

  // ---- Entries.

  const entryRef = (e: EntryRow, add?: string) => ({
    _tag: "entry",
    list: e.list,
    at: { id: e.id },
    ...(add === undefined ? {} : { add }),
  });

  // One entry's record, its decisions those of `adds` when given; its ref
  // names the add when there is one.  With its row and the decisions it
  // read.
  const entryRead = (id: string, adds?: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const e = yield* library.entry(id);
      if (e === undefined) return undefined;
      const ds = yield* lists.decisionsOf({
        entries: [id],
        ...(adds === undefined ? {} : { adds }),
      });
      const all = yield* Effect.forEach(ds, (d) => shown(d, true));
      const catalog = catalogOf(e);
      const record = {
        _tag: "entry",
        ref: entryRef(e, adds?.length === 1 ? adds[0] : undefined),
        revision: "0", // placeholder: nothing of an entry is writable
        message: typeof catalog["title"] === "string" ? catalog["title"] : e.leadsTo.id,
        notices: all.flatMap((s) => s.notices),
        actions: all.flatMap((s) => s.actions),
        list: e.list,
        numbers: e.numbers,
        leadsTo: e.leadsTo,
        isList: e.isList,
        catalog,
        reached: true,
        decisions: all.map((s) => ({ add: s.row.add, decision: s.view })),
        gone: e.gone,
      };
      return { record, entry: e, decisions: ds };
    });
  const entryRecord = (id: string, adds?: ReadonlyArray<string>) =>
    Effect.map(entryRead(id, adds), (r) => r?.record);

  // The entry a `get` names: by id in its own list, by the site's number,
  // or by the item it leads to in the list or a list it holds.  Absent
  // when none is, or when several lead to that item, each then nearest,
  // with a message saying so.
  const resolve = (list: ItemKey, at: EntryAt, add?: string) =>
    Effect.gen(function* () {
      const found = (e: EntryRow) => ({ _tag: "found" as const, id: e.id });
      const absent = (near: ReadonlyArray<EntryRow>) => ({
        _tag: "absent" as const,
        nearest: near.map((e) => entryRef(e, add)),
      });
      if ("id" in at) {
        const e = yield* library.entry(at.id);
        return e !== undefined && sameKey(e.list, list) ? found(e) : absent([]);
      }
      if ("number" in at) {
        const e = (yield* library.entriesOf(list)).find((x) => x.numbers.site === at.number);
        return e === undefined ? absent([]) : found(e);
      }
      const leading = (yield* expand([list])).entries.filter(
        (x) => sameKey(x.leadsTo, at.item) && !x.self,
      );
      if (leading.length === 1) return found(leading[0]!);
      // Named right, yet not one entry: each that leads there is nearest.
      return leading.length === 0
        ? absent([])
        : { ...absent(leading), message: "Several entries lead to that item" };
    });

  // The entries a `where` names, in entry-number order list by list.  The
  // scope comes first, at one query per list and one for the decisions in
  // it: its ids, lists, items, walks or adds; with none, the lists some add
  // decided entries of when it asks only about decided entries, else every
  // list Library keeps.  `scope` is every entry the scope holds, in that
  // order, the filters not applied.
  const selectIn = (w: EntryWhere) =>
    Effect.gen(function* () {
      const adds = w.add as ReadonlyArray<string> | undefined;
      const walked = new Set<string>();
      for (const k of w.walk ?? []) for (const id of yield* lists.undecided(k)) walked.add(id);
      const addLists: Array<ItemKey> = [];
      for (const a of adds ?? []) addLists.push(...(yield* lists.listsOf(a)));
      const decidedOnly =
        (w.decision !== undefined && !w.decision.includes("undecided")) ||
        w.reason !== undefined ||
        w.leftOut !== undefined ||
        w.duplicate !== undefined ||
        w.result !== undefined ||
        w.taskRemoved !== undefined ||
        w.counts !== undefined ||
        w.kind !== undefined;
      const byIds = (ids: Iterable<string>) =>
        Effect.map(
          Effect.forEach([...ids], (id) => library.entry(id)),
          (es) => es.filter((e): e is EntryRow => e !== undefined),
        );
      const listed =
        w.ids === undefined && w.list !== undefined ? yield* expand(w.list) : undefined;
      const candidates: ReadonlyArray<EntryRow> =
        w.ids !== undefined
          ? yield* byIds(w.ids)
          : listed !== undefined
            ? listed.entries
            : w.item !== undefined
              ? (yield* Effect.forEach(w.item, (i) => library.entriesLeadingTo(i))).flat()
              : w.walk !== undefined
                ? yield* byIds(walked)
                : adds !== undefined
                  ? (yield* expand(addLists)).entries
                  : (yield* expand(
                      decidedOnly ? yield* lists.decidedLists() : yield* library.lists(),
                    )).entries;
      const inLists =
        w.list === undefined || listed !== undefined ? undefined : yield* listsUnder(w.list);
      const inAdd = new Set(addLists.map(keyStr));

      // Every decision in scope, in one query, by entry.
      const decisions = new Map<string, Array<DecisionRow>>();
      for (const d of yield* lists.decisionsOf({
        entries: [...new Set(candidates.map((e) => e.id))],
        ...(adds === undefined ? {} : { adds }),
      }))
        decisions.set(d.entry, [...(decisions.get(d.entry) ?? []), d]);
      const dupes =
        w.duplicate === undefined
          ? new Set<string>()
          : yield* deps.duplicates(
              [...decisions.values()]
                .flat()
                .filter((d) => d.decision === "kept" && d.removed === undefined)
                .flatMap((d) => (d.task === undefined ? [] : [d.task])),
            );

      const left =
        w.leftOut === undefined
          ? new Map<string, NonNullable<DecisionRow["reason"]>>()
          : yield* lists.leftUndecided(adds);

      const out: Array<string> = [];
      const seen = new Set<string>();
      for (const e of candidates) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        if (inLists !== undefined && !inLists.has(keyStr(e.list))) continue;
        if (w.item !== undefined && !w.item.some((i) => sameKey(i, e.leadsTo))) continue;
        if (w.walk !== undefined && !walked.has(e.id)) continue;
        if (w.gone !== undefined && e.gone !== w.gone) continue;
        if (w.number !== undefined && !inRange(e, w.number)) continue;
        const catalog = catalogOf(e);
        if (w.catalog !== undefined && !catalogMatches(catalog, w.catalog as Obj)) continue;
        const title = typeof catalog["title"] === "string" ? catalog["title"] : undefined;
        if (w.text !== undefined && !textMatches(w.text, title, e.leadsTo.id, e.id)) continue;
        const ds = decisions.get(e.id) ?? [];
        // In an add's scope: decided by it, or of a list it walked.
        if (adds !== undefined && ds.length === 0 && !inAdd.has(keyStr(e.list))) continue;
        if (w.decision !== undefined) {
          const made = ds.length === 0 ? ["undecided"] : ds.map((d) => d.decision);
          if (!w.decision.some((x) => made.includes(x))) continue;
        }
        if (w.reason !== undefined && !ds.some((d) => has(w.reason, d.reason?.code ?? "")))
          continue;
        if (w.leftOut !== undefined) {
          const undecided = left.get(e.id);
          const whys = [
            ...(e.isList ? [] : ds.flatMap((d) => (d.reason === undefined ? [] : [d.reason]))),
            ...(undecided === undefined ? [] : [undecided]),
          ];
          if (!whys.some((r) => has(w.leftOut, leftOutAs(r) ?? ""))) continue;
        }
        const kept = ds.filter((d) => d.decision === "kept");
        if (w.taskRemoved !== undefined && kept.some(removedWithout) !== w.taskRemoved) continue;
        if (w.kind !== undefined && !kept.some((d) => has(w.kind, d.kind ?? ""))) continue;
        if (w.duplicate !== undefined) {
          const dup = kept.some((d) => d.task !== undefined && dupes.has(d.task));
          if (kept.length === 0 || dup !== w.duplicate) continue;
        }
        if (w.result !== undefined || w.counts !== undefined) {
          const views: Array<DecisionView> = [];
          for (const d of kept) views.push((yield* viewOf(d, false)).view);
          const judged = views.flatMap((v) => (v._tag === "kept" ? [v] : []));
          if (w.result !== undefined && !judged.some((v) => has(w.result, v.result))) continue;
          if (w.counts !== undefined && !judged.some((v) => v.counts === w.counts)) continue;
        }
        out.push(e.id);
      }
      return { ids: out, scope: candidates.map((e) => e.id) };
    });
  const select = (w: EntryWhere) => Effect.map(selectIn(w), (r) => r.ids);
  // The entries a `where` names, each with its place, `[n, id]`: its `n`th
  // place in the scope's order.  `placeOf` places again an entry an earlier
  // read placed, by its id while the scope still holds it, so a page goes
  // on after its last entry once that entry left the set or entries were
  // listed before it; an entry is never deleted, so only a scope that
  // itself moved, a walk's undecided entries, keeps the earlier `n`.
  const selectPlaced = (w: EntryWhere) =>
    Effect.map(selectIn(w), ({ ids, scope }) => {
      const at = new Map<string, number>();
      scope.forEach((id, n) => at.has(id) || at.set(id, n));
      return {
        rows: ids.map((id) => ({ key: id, at: [at.get(id)!, id] as const })),
        placeOf: (p: readonly [number, string]) => {
          const n = at.get(p[1]);
          return n === undefined ? p : ([n, p[1]] as const);
        },
      };
    });

  // ---- Items.  The record stays here rather than in the front: its list
  // part (the entries tally and completeness per kind) is this module's
  // rule, and the rest is one Library read and Tasks' unended tasks.

  // One item's record, with the decisions its completeness read and the
  // tasks it shows.
  // `fields`: the ones asked for, when not all, each a field or a dotted
  // path into one.  What a list's entries, its files' states and its tasks
  // cost is spared a reader who asks for none of them, as a page of the
  // Library's cards.  `alone`: it is read by itself, so with what a list's
  // record has only where it is asked for by name (contract, `beside`).
  const itemRead = (key: ItemKey, fields?: ReadonlyArray<string>, alone = false) =>
    Effect.gen(function* () {
      const asked = (field: string) =>
        fields === undefined ||
        fields.some((f) => f === field || f.startsWith(`${field}.`) || field.startsWith(`${f}.`));
      const i = yield* library.item(key, asked("results"));
      if (i === undefined) return undefined;
      const l = yield* library.listOf(key);
      const title = typeof i.catalog["title"] === "string" ? i.catalog["title"] : key.id;
      const x =
        l === undefined || !(asked("list.entries") || asked("list.completeness"))
          ? undefined
          : yield* expand([key]);
      const c = x === undefined ? undefined : yield* ofList(x);
      const listView =
        l === undefined || !asked("list")
          ? undefined
          : {
              ...(x === undefined || c === undefined
                ? {}
                : {
                    entries: {
                      count: x.entries.length,
                      of: { _tag: "entry", where: { list: [key] } },
                    },
                    completeness: c.completeness,
                  }),
              nested: l.nested,
              newestFirst: l.newestFirst,
              group: listGroupOf(l.kind),
              ...(l.libraryType === undefined ? {} : { libraryType: l.libraryType }),
              folders: asked("list.folders") ? yield* library.listFolders(key) : [],
            };
      const tasks = asked("tasks") ? yield* deps.itemTasks(key) : [];
      const ref = { _tag: "item", site: key.site, id: key.id };
      const { revision } = i;
      const following =
        i.followingSince !== undefined
          ? [unfollowAction(key, revision)]
          : l?.kind === "channel"
            ? [followAction(key, i.link, title === key.id ? undefined : title, revision)]
            : [];
      const lacks =
        l === undefined || !(asked("actions") || asked("library"))
          ? undefined
          : yield* lacking(key);
      // A list made of a folder of the person's own has all there is to get.
      const missing = key.site === OWN_SITE ? 0 : (lacks?.missing.length ?? 0);
      const getting =
        missing === 0
          ? []
          : [
              {
                ...itemAction("get_missing", key, { getMissing: {} }, revision),
                size: sized(missing, true),
                slots: [{ at: ["batch", 0, "patch", "getMissing", "sizeOk"], need: "sizeOk" }],
              },
            ];
      const view =
        asked("actions") || asked("library") || asked("hasTranscript") || asked("parts")
          ? yield* library.shownView(key)
          : undefined;
      const removed = (view?.removed ?? 0) + (lacks?.removed ?? 0);
      const { hasTranscript, ...files } =
        view === undefined || !(asked("library") || asked("hasTranscript"))
          ? { hasTranscript: false }
          : yield* library.filesHeld(key);
      // A file opened by itself doesn't have its thing show in the Library.
      // What can be done with the first of them is among the thing's own actions.
      const found = asked("found") || asked("actions") ? yield* library.foundFiles(key) : [];
      const texts = yield* Effect.forEach(found, (f) => library.foundTexts(f.id));
      const beside = (fields === undefined ? alone : asked("beside"))
        ? yield* library.besideOf(key)
        : undefined;
      const played =
        l === undefined && asked("played") ? yield* library.playedLast(key) : undefined;
      const progress =
        l !== undefined && asked("progress") ? yield* library.playedOf(key) : undefined;
      const parts = view === undefined || !asked("parts") ? [] : yield* library.partsOf(key);
      // Only what Arroxy downloaded goes to the trash, never a file of the person's own folder.
      const trashes =
        view !== undefined &&
        asked("actions") &&
        (l !== undefined ? key.site !== OWN_SITE : yield* library.hasResults(key));
      const taking =
        view === undefined
          ? []
          : [
              view.takenOutSince === undefined
                ? itemAction("take_out", key, { takeOut: true }, revision)
                : itemAction("put_back", key, { putBack: true }, revision),
              // Its call only asks: the answer offers the yes.
              ...(trashes
                ? [
                    {
                      code: "move_to_trash",
                      message: actions.move_to_trash.message,
                      call: { _tag: "remove", batch: [{ ref, revision }], dryRun: true },
                    },
                  ]
                : []),
            ];
      // A course made of a folder of the person's own can be no course again, and
      // a file of theirs in none can have its folder made one.
      const course = asked("actions") ? yield* library.folderCourse(key) : undefined;
      const courseCode = course?.is ? "not_a_course" : "make_course";
      const courses =
        course === undefined
          ? []
          : [
              {
                code: courseCode,
                message: actions[courseCode].message,
                call: {
                  _tag: "edit",
                  batch: [
                    {
                      ref: { _tag: "own_folder", id: course.folder },
                      patch: { course: { path: course.path, is: !course.is } },
                    },
                  ],
                },
              },
            ];
      const record = {
        _tag: "item",
        ref,
        revision,
        message: title,
        notices: [],
        actions: [...following, ...getting, ...courses, ...taking],
        link: i.link,
        catalog: i.catalog,
        gone: i.gone,
        ...(i.followingSince === undefined ? {} : { followingSince: rfc3339(i.followingSince) }),
        results: i.results.map((r) => ({
          kind: r.kind,
          state: r.state,
          results: r.ids.map((id) => ({ _tag: "result", id })),
        })),
        ...(parts.length === 0
          ? {}
          : {
              parts: parts.map(({ id, kind, state }) => ({
                kind,
                state,
                result: { _tag: "result", id },
              })),
            }),
        ...(hasTranscript ? { hasTranscript: true } : {}),
        ...(played === undefined ? {} : { played: { ...played, at: rfc3339(played.at) } }),
        ...(progress === undefined ? {} : { progress }),
        ...(view === undefined || !asked("library")
          ? {}
          : {
              library: {
                ...view,
                // Library counts a thing with any file; the list has it as it
                // keeps it, or counts it below.
                things: view.things - (lacks?.otherwise ?? 0),
                ...(removed === 0 ? {} : { removed }),
                newest: rfc3339(view.newest),
                ...(view.takenOutSince === undefined
                  ? {}
                  : { takenOutSince: rfc3339(view.takenOutSince) }),
                ...files,
                ...(missing === 0 ? {} : { missing }),
                ...(lacks === undefined || lacks.coming === 0 ? {} : { coming: lacks.coming }),
                ...(lacks === undefined || lacks.gone === 0 ? {} : { gone: lacks.gone }),
              },
            }),
        ...(found.length === 0
          ? {}
          : {
              found: found.map((f, n) => {
                return {
                  ref: { _tag: "found_file", id: f.id },
                  ...(f.folder === undefined ? {} : { folder: f.folder }),
                  ...(f.opened === undefined ? {} : { opened: rfc3339(f.opened as Micros) }),
                  path: f.path,
                  kind: f.kind,
                  size: f.size,
                  state: f.state,
                  readable: f.readable,
                  arrived: f.holds.arrived,
                  subtitles: [
                    ...f.beside.map((b) => ({
                      beside: true,
                      ...(b.language === undefined ? {} : { language: b.language }),
                      ...(b.forced === undefined ? {} : { forced: true }),
                    })),
                    ...(f.holds.subtitles ?? []).map((s) =>
                      s.language === undefined ? {} : { language: s.language },
                    ),
                  ],
                  ...(texts[n]!.length === 0 ? {} : { transcripts: texts[n]! }),
                  actions:
                    f.state !== "present"
                      ? []
                      : [...openActions({ _tag: "found_file", id: f.id }), showFolder(f.path)],
                };
              }),
            }),
        ...(beside === undefined || beside.count === 0
          ? {}
          : {
              beside: {
                count: beside.count,
                files: beside.files.map((f) => ({
                  ref: { _tag: "beside_file", id: f.id },
                  name: path.basename(f.path),
                  path: f.path,
                  size: f.size,
                  ...(isShowable(f.path) ? { shows: true } : {}),
                  actions: f.there
                    ? [
                        ...(opensInApp(f.path)
                          ? openActions({ _tag: "beside_file", id: f.id })
                          : []),
                        showFolder(f.path),
                      ]
                    : [],
                })),
              },
            }),
        tasks: tasks.map((id) => ({ _tag: "task", id })),
        ...(listView === undefined ? {} : { list: listView }),
      };
      return { record, decisions: c?.decisions ?? [], tasks };
    });
  const itemRecord = (key: ItemKey, fields?: ReadonlyArray<string>, alone = false) =>
    Effect.map(itemRead(key, fields, alone), (r) => r?.record);

  // ---- Watches: records worked out when asked, so the front's `derived`
  // reads again those a change may have moved and sends the ones that did.
  // Each record notes what it read, and a change maps through those notes
  // to the records it may have moved.  What a decision's view reads of its
  // walk (the duplicates choice, Add it again's layers) is stamped per walk
  // and add and read again on a change of a list task above it, rather than
  // mapped to every entry the walk decided: a list task changes per batch
  // and per entry probe.

  // The duplicates choice a walk's entries of an add are judged by, and,
  // with `layers`, the layers and pin Add it again carries, read as an
  // entry whose task is gone reads them.
  const walkStamp = (d: DecisionRow, layers: boolean) =>
    Effect.gen(function* () {
      const dup = yield* deps.duplicatesOf(d.walk.task, d.add, d.profile);
      if (!layers) return JSON.stringify(dup);
      const { task: _, ...gone } = d;
      return JSON.stringify([dup, yield* deps.entryLayers(gone)]);
    });
  // The list tasks whose layers a walk's entries read: the walk's own and
  // each one above it.
  const listTasks = (walk: string) =>
    Effect.gen(function* () {
      const out: Array<string> = [];
      for (let t: string | undefined = walk; t !== undefined; t = yield* lists.parentOf(t))
        out.push(t);
      return out as ReadonlyArray<string>;
    });
  const noteWalk = (
    notes: ReturnType<typeof makeNotes>,
    key: string,
    d: DecisionRow,
    layers: boolean,
  ) =>
    notes.stamped(walkNote(d.walk.task, d.add, layers), key, walkStamp(d, layers), () =>
      listTasks(d.walk.task),
    );
  // The stamped notes a change moved: a task's, those of the list tasks it
  // is or is above; an add's, its walks'; a version's, every one.
  const movedBy = (notes: ReturnType<typeof makeNotes>, c: Change) =>
    c.type === "task"
      ? notes.moved((id) => notes.by(c.key).includes(id))
      : c.type === "add"
        ? notes.moved((id) => walkOf(id)?.add === c.key)
        : notes.moved(() => true);

  // Entries change with their row and decisions (`entry`), the item they
  // lead to, its results and making (`item`, `result`), their kept tasks, and
  // what their decisions read of their walks and adds.  A set naming walks
  // also follows what those walks leave undecided.  `paged`: its client pages
  // the set; of a change of a profile or a setting such a watch tells of those
  // it has sent alone.
  const entryWatcher = (scope: Extract<WatchScope, { _tag: "entry" }>, paged: boolean): Watcher => {
    const notes = makeNotes();
    const adds =
      scope.where === undefined
        ? scope.add === undefined
          ? undefined
          : [scope.add]
        : (scope.where.add as ReadonlyArray<string> | undefined);
    // Each entry's list, once read; of a paged watch also that of one a
    // change took out of its set, which its client may have paged.
    const listOf = new Map<string, ItemKey>();
    const noteLeft = (keys: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const roots = scope.where?.list;
        const left = keys.filter((k) => !inside.has(k) && !listOf.has(k));
        if (!paged || roots === undefined || left.length === 0) return;
        const under = yield* listsUnder(roots);
        for (const k of left) {
          const e = yield* library.entry(k);
          if (e !== undefined && under.has(keyStr(e.list))) listOf.set(k, e.list);
        }
      });
    // The set's members as last selected.
    const inside = new Set<string>();
    const selected = (keys: ReadonlyArray<string> | undefined, got: ReadonlyArray<string>) => {
      const there = new Set(got);
      for (const k of keys ?? [...inside, ...notes.known()])
        if (!there.has(k)) {
          inside.delete(k);
          notes.forget(k);
        }
      for (const k of got) inside.add(k);
      return got;
    };
    const ids = (item: ItemKey | undefined) =>
      item === undefined
        ? Effect.succeed([])
        : Effect.map(library.entriesLeadingTo(item, true), (es) => es.map((e) => e.id));
    const walks = (scope.where?.walk ?? []) as ReadonlyArray<{
      readonly task: string;
      readonly epoch: number;
    }>;
    return {
      ...(paged ? { paged } : {}),
      select: (keys) =>
        Effect.tap(
          Effect.map(
            scope.where === undefined
              ? Effect.map(resolve(scope.list, scope.at, scope.add), (r) =>
                  r._tag === "found" && (keys === undefined || keys.includes(r.id)) ? [r.id] : [],
                )
              : select({
                  ...scope.where,
                  ...(keys === undefined
                    ? {}
                    : {
                        ids: keys.filter(
                          (k) => scope.where.ids?.some((i) => i === k) ?? true,
                        ) as EntryWhere["ids"] & object,
                      }),
                }),
            (got) => selected(keys, got),
          ),
          () => noteLeft(keys ?? []),
        ),
      record: (id) =>
        Effect.gen(function* () {
          notes.forget(id);
          const r = yield* entryRead(id, adds);
          if (r === undefined) return undefined;
          listOf.set(id, r.entry.list);
          for (const d of r.decisions) {
            // Only a turned-away entry, or one whose task went without a
            // result, shows Add it again.
            yield* noteWalk(notes, id, d, d.decision === "turned_away" || removedWithout(d));
            yield* notes.stamped(
              `add:${d.add}`,
              id,
              Effect.map(deps.addOf(d.add), (a) => JSON.stringify(a ?? null)),
              () => Effect.succeed([]),
            );
          }
          return r.record;
        }),
      refOf: (id) => {
        const list = listOf.get(id);
        return list === undefined
          ? undefined
          : {
              _tag: "entry",
              list,
              at: { id },
              ...(adds?.length === 1 ? { add: adds[0]! } : {}),
            };
      },
      start: notes.start,
      touched: (c) =>
        Effect.gen(function* () {
          switch (c.type) {
            case "entry":
              return [c.key];
            case "item":
              return yield* ids(itemOfKey(c.key));
            case "result":
              return yield* ids(yield* library.itemOfResult(c.key));
            case "task": {
              const d = yield* lists.decisionOf(c.key);
              const out: Array<string> = d === undefined ? [] : [d.entry];
              out.push(...(yield* movedBy(notes, c)));
              // What the named walks of this task leave undecided now,
              // against the set's members.
              const named = walks.filter((w) => w.task === c.key);
              if (named.length > 0) {
                const now = new Set<string>();
                for (const w of named) for (const e of yield* lists.undecided(w)) now.add(e);
                for (const e of now) if (!inside.has(e)) out.push(e);
                for (const e of inside) if (!now.has(e)) out.push(e);
              }
              return out;
            }
            case "add":
              return [
                ...(yield* notes.moved((id) => id === `add:${c.key}`)),
                ...(yield* movedBy(notes, c)),
              ];
            case "profile":
            case "defaults":
            case "setting":
              return yield* movedBy(notes, c);
            default:
              return undefined;
          }
        }),
      settle: notes.settle,
    };
  };

  // Items change with their own row and results (`item`, `result`), and a
  // list with its entries and their decisions (`entry`), what its
  // completeness reads of its entries' items, results and walks, and its
  // tasks: those it showed, and the item each task is for now.  A change of
  // one thing may move every list above it.  A list's library type moves with
  // a delivery under it, which its result's change brings.
  //
  // `paged` as for `entryWatcher`.
  const itemWatcher = (
    scope: Extract<WatchScope, { _tag: "item" }>,
    paged: boolean,
    fields: ReadonlyArray<string> | undefined,
  ): Watcher => {
    const notes = makeNotes();
    const one = scope.where === undefined ? keyStr(scope) : undefined;
    // The item and every list above it.
    const holding = (item: ItemKey | undefined) =>
      item === undefined
        ? Effect.succeed([])
        : Effect.map(library.listsAbove(item), (lists) => lists.map(keyStr));
    return {
      ...(paged ? { paged } : {}),
      select: (keys) =>
        Effect.gen(function* () {
          const got =
            one !== undefined
              ? (keys ?? [one]).filter((k) => k === one)
              : (yield* library.items.keys({
                  ...scope.where!,
                  ...(keys === undefined
                    ? {}
                    : {
                        ids: keys
                          .map(itemOfKey)
                          .filter(
                            (k) => scope.where!.ids?.some((i) => sameKey(i, k)) ?? true,
                          ) as ItemWhere["ids"] & object,
                      }),
                })).map(keyStr);
          const there = new Set(got);
          for (const k of keys ?? notes.known()) if (!there.has(k)) notes.forget(k);
          return got;
        }),
      record: (key) =>
        Effect.gen(function* () {
          notes.forget(key);
          const r = yield* itemRead(itemOfKey(key), fields, one !== undefined);
          if (r === undefined) return undefined;
          for (const t of r.tasks) notes.note(`task:${t}`, key);
          for (const d of r.decisions) yield* noteWalk(notes, key, d, false);
          return r.record;
        }),
      refOf: (key) => ({ _tag: "item", ...itemOfKey(key) }),
      start: notes.start,
      touched: (c) =>
        Effect.gen(function* () {
          switch (c.type) {
            case "item":
              return yield* holding(itemOfKey(c.key));
            case "result":
              return yield* holding(yield* library.itemOfResult(c.key));
            case "entry": {
              const e = yield* library.entry(c.key);
              return yield* holding(e?.list);
            }
            case "task": {
              // Those that showed it, and the item it is for now, which
              // its decision's entry names before its probe finds it.
              const out = [...notes.readers(`task:${c.key}`)];
              const d = yield* lists.decisionOf(c.key);
              out.push(...(yield* holding(d?.leadsTo)));
              const now = yield* deps.taskItem(c.key);
              if (now !== undefined && (d === undefined || !sameKey(now, d.leadsTo)))
                out.push(...(yield* holding(now)));
              out.push(...(yield* movedBy(notes, c)));
              return out;
            }
            case "add":
            case "profile":
            case "defaults":
            case "setting":
              return yield* movedBy(notes, c);
            default:
              return undefined;
          }
        }),
      settle: notes.settle,
    };
  };

  return {
    // A watch of entries or items, for the front's `derived`: `paged` where its
    // client pages the set; of items, of these `fields` alone, when not all are
    // asked for.
    watcher: (scope: WatchScope, paged: boolean, fields?: ReadonlyArray<string>): Watcher =>
      scope._tag === "entry" ? entryWatcher(scope, paged) : itemWatcher(scope, paged, fields),
    // A task's own decision, as its record shows it.
    decisionView: (d: DecisionRow) => Effect.map(viewOf(d, false), (v) => v.view),
    shown,
    entryRecord,
    resolve,
    // The items these lists hold, nested lists included (Library's
    // `where.list`).
    heldBy: (roots: ReadonlyArray<ItemKey>): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      Effect.map(expand(roots), (x) => [
        ...new Map(x.entries.map((e) => [keyStr(e.leadsTo), e.leadsTo])).values(),
      ]),
    select,
    selectPlaced,
    itemRecord,
    // What a list kept that never arrived and that nothing downloads now:
    // each one's ended task, or, once that was removed, the add that makes
    // it again.
    missing: (list: ItemKey) =>
      Effect.gen(function* () {
        const { missing } = yield* lacking(list);
        const retry: Array<string> = [];
        const again: Array<Effect.Success<ReturnType<typeof againCall>>> = [];
        for (const d of missing)
          if (d.removed === undefined && d.task !== undefined) retry.push(d.task);
          else again.push(yield* againCall(d));
        return { retry, again };
      }),
    // Pages, sets and counts of items, and what a person writes of one.
    items: library.items,
    countDue: library.countDue,
    takeOut: library.takeOut,
    putBack: library.putBack,
    marking: library.marking,
    ofAdd,
    // Following, as Library keeps it (the front's Follow channel, and the
    // feed Following shows).
    follow: library.follow,
    unfollow: library.unfollow,
    following: library.following,
    markGone: library.markGone,
    // What a write of the item reads: its revision, "0" for one the
    // library doesn't have, and what the person wrote of it so far.
    itemWritten: (key: ItemKey) =>
      Effect.gen(function* () {
        const i = yield* library.item(key, false);
        const view = i === undefined ? undefined : yield* library.shownView(key);
        return {
          revision: i?.revision ?? "0",
          ...(i?.followingSince === undefined ? {} : { followingSince: i.followingSince }),
          shown: view !== undefined,
          takenOut: view?.takenOutSince !== undefined,
        };
      }),
  };
};
export type Entries = ReturnType<typeof makeEntries>;
