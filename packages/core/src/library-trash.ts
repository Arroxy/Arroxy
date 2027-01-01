// Move to trash, for a thing of the Library or a whole list: the question a
// person answers first, then the trashing (standing.ts has the rules).
//
// A result goes only if its question listed it, its files recorded as they were
// then, and the rules still take it, judged again under its lock just before its files
// go: what a list gained meanwhile, what the person added meanwhile and what
// is downloading stays.  A trash cut short, by a client that goes or by a
// crash, leaves the list with what wasn't reached, so trashing it again
// finishes; what it leaves without a reason ends all the same, at once or at
// the next start (`library_trashing`).  Which file may go, and how, is the
// result's removal's to say (library.ts, "Removes a result").

import { createHash } from "node:crypto";
import { Cause, Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { trashWont } from "./host.ts";
import { itemKeyOf, itemOfKey } from "./hub.ts";
import { randomId } from "./ids.ts";
import { saidIn } from "./migrations/damaged-words.ts";
import type {
  ItemKey,
  LeftFile,
  LibraryHost,
  RemovedResult,
  RemoveResult,
  ResultFileView,
} from "./library.ts";
import type { makeShown } from "./shown.ts";
import { afterListTrash, listTrash, type Stays, type Thing, trashed } from "./standing.ts";
import type { Micros } from "./time.ts";

/** The files of the results that would go. */
export interface Going {
  readonly things: number;
  readonly files: number;
  readonly notFound: number; // of those, no longer where they were
}
/** What goes for good with files' records (library.ts, `forgets`), as the contract's report says it. */
export interface Forgets {
  readonly texts: number;
  readonly chats: number;
  readonly apart?: { readonly summaries: number; readonly chats: number };
}
export const nothingForgotten: Forgets = { texts: 0, chats: 0 };
export const forgetsAny = (f: Forgets): boolean => f.texts + f.chats > 0;
export const bothForget = (a: Forgets, b: Forgets): Forgets => {
  const sum = (of: "summaries" | "chats") => (a.apart?.[of] ?? 0) + (b.apart?.[of] ?? 0);
  return {
    texts: a.texts + b.texts,
    chats: a.chats + b.chats,
    ...(a.apart === undefined && b.apart === undefined
      ? {}
      : { apart: { summaries: sum("summaries"), chats: sum("chats") } }),
  };
};
/** What goes so beside it only on another yes: to the files that go for good, and to the things of unknown origin. */
export interface ForgetsToo {
  readonly forGood: Forgets;
  readonly unknownToo?: Forgets;
}
/** What a person is asked before a trash. */
export interface TrashQuestion extends Going {
  /** Names what this question listed, for the yes. */
  readonly listed: string;
  /** Things nobody knows the origin of, which go only if the person says so. */
  readonly unknown?: Going;
  readonly stays: ReadonlyArray<{
    readonly item: ItemKey;
    readonly title: string;
    readonly why: Stays | HeldWhy;
  }>;
  readonly staying: number; // how many stay, `stays` naming the first
  // The files that keep a result here, of things whose origin is known, and
  // a list's own that the trash wouldn't take once the list ends.
  readonly held: ReadonlyArray<Held>;
  /** Of what goes on the yes, the texts made here, the summaries and the chats, which can't come back. */
  readonly forgets: Forgets;
  readonly forgetsToo: ForgetsToo;
}
/** Why a look at a result's files says it stays. */
type HeldWhy = Exclude<LeftFile["why"], "refused" | "not_deleted">;
/** Files that stay, of a result, by its ID, or of a list's own, by its key. */
export interface Held {
  readonly of: string | ItemKey;
  readonly files: ReadonlyArray<LeftFile>;
}
/** Whether a file stays only until the person says yes to deleting it for good. */
export const goesForGood = (f: Pick<LeftFile, "why">) => trashWont.some((w) => w === f.why);
/**
 * What a trash did, and what it left, also of what its question said stays
 * for its files.  `own`: the own files of lists that ended, or that the next
 * yes ends, which stay.  `listed`: names what it left that goes for good on a
 * yes to each such file, and `forgetsToo` what goes along then.
 */
export interface Trashed {
  readonly removed: number;
  readonly forgets: Forgets;
  readonly forgetsToo: ForgetsToo;
  readonly left: ReadonlyArray<{ readonly result: string; readonly met: RemovedResult }>;
  readonly own: ReadonlyArray<Held>;
  readonly listed?: string;
}
/** A file a list wrote for itself, as it was recorded. */
export interface OwnRow {
  readonly volume: string;
  readonly path: string;
  readonly hash: string;
  readonly playlist: 0 | 1; // its `.m3u`, not a cover or `tvshow.nfo`
}
/** One that stays: whose it is or was, where it is, and why. */
export interface OwnLeft extends OwnRow {
  readonly list: ItemKey;
  readonly at: string;
  readonly why: LeftFile["why"];
}
/** What lists wrote for themselves: covers, `tvshow.nfo`, `.m3u`.  Each goes only as Library wrote it. */
export interface OwnFiles {
  /** Those of `lists` that the trash wouldn't take, once these results and lists are gone, and of those the ones changed since, which never go. */
  readonly look: (
    lists: ReadonlyArray<ItemKey>,
    results: ReadonlySet<string>,
    trashTakes: ReturnType<LibraryHost["trashLook"]>,
  ) => Effect.Effect<ReadonlyArray<OwnLeft>, unknown>;
  /**
   * Those of `list`, which ended as all of `lists` did, go, for good only if
   * `agreed` names them, unless an add keeps something of it again.  `stays`:
   * what stayed.  One that stays for want of a trash, or changed since, is
   * recorded no more, so no later delivery writes it again.  `done`: none
   * waits for its drive or a trash that failed.
   */
  readonly drop: (
    list: ItemKey,
    lists: ReadonlyArray<ItemKey>,
    agreed: ReadonlySet<string>,
  ) => Effect.Effect<{ readonly done: boolean; readonly stays: ReadonlyArray<OwnLeft> }>;
  /** Of these, which a trash left, those `agreed` names go for good; answers what stays. */
  readonly dropLeft: (
    files: ReadonlyArray<OwnLeft>,
    agreed: ReadonlySet<string>,
  ) => Effect.Effect<ReadonlyArray<OwnLeft>, unknown>;
}
/** What goes on in Downloads, as Tasks tells it. */
export interface Downloads {
  /** Those of the items, by `itemKeyOf`, a download of hasn't ended.  Its cost is a look at every download that hasn't, whatever the items' number. */
  readonly downloading: (
    items: ReadonlyArray<ItemKey>,
  ) => Effect.Effect<ReadonlySet<string>, unknown>;
  /** Another answer once a download was added, changed or ended, so what `downloading` said may no longer hold.  Costs next to nothing. */
  readonly downloadsMoved: Effect.Effect<string, unknown>;
}
/** What a trash is run with: `removed` is told each result it removed, as it goes. */
export interface Running extends Downloads {
  readonly removed: (result: string) => Effect.Effect<unknown, unknown>;
}

/** Runs one step of a trash, which nothing but the daemon's stop cuts in half. */
export type Each = <A>(step: Effect.Effect<A, unknown>) => Effect.Effect<A, unknown>;

export interface TrashDeps {
  readonly sql: SqlClient.SqlClient;
  readonly shown: ReturnType<typeof makeShown>;
  // Looks at the files of these results and records what it found.
  readonly check: (results: ReadonlyArray<string>) => Effect.Effect<unknown, unknown>;
  readonly viewOf: (result: string) => Effect.Effect<
    | {
        readonly revision: string;
        readonly state: string;
        readonly files: ReadonlyArray<ResultFileView>;
      }
    | undefined,
    unknown
  >;
  readonly remove: RemoveResult;
  readonly forgets: (results: ReadonlyArray<string>) => Effect.Effect<Forgets, unknown>;
  readonly trashLook: LibraryHost["trashLook"];
  // The files of these results that a result not among them records too,
  // which stay with it, by where they are now.
  readonly sharedBy: (
    results: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlySet<string>, unknown>;
  readonly listFiles: OwnFiles;
}

interface Listed {
  readonly item: string;
  readonly results: ReadonlyArray<{
    readonly id: string;
    readonly revision: string;
    readonly thing: string;
    readonly unknown: boolean;
    // Its files as the question found them (`asListed`).
    readonly files: FilesThen;
    // Its files that go only for good, each on the person's yes to it.
    readonly forGood: ReadonlyArray<LeftFile>;
  }>;
  // Those no yes takes: a file changed, or its drive is away.
  readonly held: ReadonlyArray<{
    readonly id: string;
    readonly revision: string;
    readonly thing: string;
    readonly unknown: boolean;
    readonly files: ReadonlyArray<LeftFile>;
  }>;
  // The own files a trash left of lists that ended, recorded nowhere else.
  readonly own: ReadonlyArray<OwnLeft>;
}
/** A result's files as a question listed them: a digest of where and what each is, and each one's state. */
interface FilesThen {
  readonly digest: string;
  readonly states: ReadonlyArray<ResultFileView["state"]>;
}
const filesThen = (files: ReadonlyArray<ResultFileView>): FilesThen => ({
  digest: createHash("sha256")
    .update(JSON.stringify(files.map((f) => [f.path, f.volume, f.hash, f.size, f.mtime])))
    .digest("base64"),
  states: files.map((f) => f.state),
});
/**
 * Whether a result's files are those listed, but for one gone missing since.
 * Its revision moves for less, as when a transcript of it is made, which is no
 * reason to leave it.
 */
const asListed = (then: FilesThen, now: ReadonlyArray<ResultFileView>) =>
  filesThen(now).digest === then.digest &&
  now.every((f, i) => f.state === then.states[i] || f.state === "not_found");
// How many results the questions a yes may still answer list between them, a
// large library's worth: one call may ask about thousands of things, each its
// own question, and one yes answers them all.
const KEPT = 100_000;
const NAMED = 100; // how many things one names

export const makeTrash = ({
  sql,
  shown,
  check,
  viewOf,
  remove,
  forgets,
  trashLook,
  sharedBy,
  listFiles,
}: TrashDeps) => {
  const asked = new Map<string, Listed>();
  const sizeOf = (l: Listed) => 1 + l.results.length + l.held.length + l.own.length;
  let listing = 0; // all of `asked` together
  const forget = (listed: string) => {
    const l = asked.get(listed);
    if (l !== undefined && asked.delete(listed)) listing -= sizeOf(l);
  };
  const running = new Set<string>(); // the items a trash is under way of
  // Keeps what a question lists; answers its name, for the yes.
  const kept = (l: Listed) => {
    const listed = randomId("q");
    asked.set(listed, l);
    listing += sizeOf(l);
    for (const old of asked.keys()) {
      if (listing <= KEPT || old === listed) break;
      forget(old);
    }
    return listed;
  };

  // Each list of `after`, as a trash leaves them, that holds nothing.
  const ended = (after: ReadonlyMap<string, Thing>) =>
    [...after].flatMap(([k, now]) => (now.holds.size === 0 && !now.hasResult ? [k] : []));
  // The own files the trash wouldn't take of the lists that end once the
  // trash of the list `key` takes `going`, but for those it leaves of a thing
  // `staying` names.
  const ownOnceGone = (
    things: ReadonlyMap<string, Thing>,
    key: string,
    unknownToo: boolean,
    going: ReadonlyArray<Listed["results"][number]>,
    staying: ReadonlySet<string>,
    trashTakes: ReturnType<LibraryHost["trashLook"]>,
  ) => {
    const gone = new Set(going.map((r) => r.thing).filter((t) => !staying.has(t)));
    const then = new Map(
      [...things].map(([k, t]) => [k, gone.has(k) ? { ...t, hasResult: false } : t] as const),
    );
    return listFiles.look(
      ended(afterListTrash(then, listTrash(then, key, unknownToo).loose)).map(itemOfKey),
      new Set(going.map((r) => r.id)),
      trashTakes,
    );
  };
  const heldOf = (own: ReadonlyArray<OwnLeft>): ReadonlyArray<Held> =>
    own.map(({ list, at, why }) => ({ of: list, files: [{ path: at, why }] }));

  const among = (keys: Iterable<string>) =>
    sql`(SELECT k.value ->> 'site', k.value ->> 'id'
      FROM json_each(${JSON.stringify([...keys].map(itemOfKey))}) k)`;

  // `item` with all it holds at any depth, and every list that holds one of
  // them, as the rules read them; without `downloads`, as if none went on.
  const thingsOf = (item: ItemKey, downloads?: Downloads) =>
    Effect.gen(function* () {
      const rows = yield* sql<
        ItemKey & {
          readonly rowid: number | null;
          readonly came: string | null;
          readonly taken_out: number | null;
          readonly own: number;
        }
      >`
        WITH RECURSIVE reached (site, id) AS (
          SELECT ${item.site}, ${item.id}
          UNION
          SELECT h.site, h.id FROM reached
            JOIN library_holds h ON h.list_site = reached.site AND h.list_id = reached.id)
        SELECT reached.site, reached.id, i.rowid, i.came, i.taken_out,
          EXISTS (SELECT 1 FROM library_results r WHERE r.item_site = reached.site
            AND r.item_id = reached.id AND r.deleted IS NULL) AS own
        FROM reached LEFT JOIN library_items i ON i.site = reached.site AND i.id = reached.id`;
      const keys = new Set(rows.map(itemKeyOf));
      const downloading = yield* downloads?.downloading(rows) ?? Effect.succeed(new Set<string>());
      const holds = new Map<string, Set<string>>();
      for (const h of yield* sql<{ list_site: string; list_id: string; site: string; id: string }>`
        SELECT list_site, list_id, site, id FROM library_holds
        WHERE (site, id) IN ${among(keys)}`) {
        const list = itemKeyOf({ site: h.list_site, id: h.list_id });
        holds.set(list, (holds.get(list) ?? new Set()).add(itemKeyOf(h)));
      }
      const things = new Map<string, Thing>(
        rows.map((r) => {
          const key = itemKeyOf(r);
          return [
            key,
            {
              came: r.came === null ? "held" : r.came === "unknown" ? "unknown" : "direct",
              takenOut: r.taken_out !== null,
              hasResult: r.own === 1,
              busy: downloading.has(key),
              recorded: r.rowid ?? Infinity,
              holds: holds.get(key) ?? new Set(),
            },
          ];
        }),
      );
      // A list outside, of which only its holds are asked about.
      for (const [list, held] of holds)
        if (!keys.has(list))
          things.set(list, {
            came: "held",
            takenOut: false,
            hasResult: false,
            busy: false,
            recorded: Infinity,
            holds: held,
          });
      return things as ReadonlyMap<string, Thing>;
    });
  const isList = (item: ItemKey) =>
    Effect.map(
      sql`SELECT 1 FROM library_lists WHERE site = ${item.site} AND id = ${item.id}`,
      (r) => r.length > 0,
    );
  const resultsOf = (things: Iterable<string>) =>
    sql<{ id: string; site: string; item: string }>`
      SELECT id, item_site AS site, item_id AS item FROM library_results
      WHERE deleted IS NULL AND (item_site, item_id) IN ${among(things)} ORDER BY made, rowid`;

  /**
   * What the questions of one call share: the files counted by one, by where
   * they are, which the next count no more, and what each drive's trash takes,
   * asked once for all of them, as Windows takes most of a second to say.
   */
  const askedTogether = () => ({ counted: new Set<string>(), trashTakes: trashLook() });

  /**
   * What a trash of `item` would take, listed for the yes; undefined for an
   * item the library doesn't have.  `together`: what the questions asked with
   * this one share.
   */
  const ask = (
    item: ItemKey,
    at: Micros,
    downloads: Downloads,
    together = askedTogether(),
  ): Effect.Effect<TrashQuestion | undefined, unknown> =>
    Effect.gen(function* () {
      const key = itemKeyOf(item);
      const known = yield* sql`
        SELECT 1 FROM library_items WHERE site = ${item.site} AND id = ${item.id}`;
      if (known.length === 0) return undefined;
      const things = yield* thingsOf(item, downloads);
      const list = yield* isList(item);
      const sure = list ? listTrash(things, key, false) : undefined;
      const all = list ? listTrash(things, key, true) : undefined;
      const takes = all?.takes ?? new Set([key]);
      const rows = yield* resultsOf(takes);
      yield* check(rows.map((r) => r.id));
      const stays = new Map<string, Stays | HeldWhy>(all?.stays);
      const results: Array<Listed["results"][number]> = [];
      const held: Array<Listed["held"][number]> = [];
      const ids = new Set(rows.map((r) => r.id));
      const look = {
        goesToo: (id: string) => Effect.succeed(ids.has(id)),
        trashTakes: together.trashTakes,
        checked: true,
      };
      // Each file by where it is, once however many results record it; one
      // that a thing of unknown origin records goes only with that.
      const files = new Map<string, { unknown: boolean; gone: boolean }>();
      for (const r of rows) {
        const thing = itemKeyOf({ site: r.site, id: r.item });
        const v = yield* viewOf(r.id);
        if (v === undefined || v.state === "deleted") continue;
        const met = yield* remove(r.id, v.revision, "look", at, look);
        if (met._tag !== "removed" && met._tag !== "refused") continue;
        const unknown = sure !== undefined && !sure.takes.has(thing);
        const { revision } = met;
        const stay = met._tag === "refused" ? met.files : [];
        const yesTakes = stay.every(goesForGood);
        // Of a thing's results, one no yes takes says why it stays.
        if (stay.length > 0 && (!yesTakes || !stays.has(thing)))
          stays.set(thing, stay[0]!.why as HeldWhy);
        if (!yesTakes) {
          held.push({ id: r.id, revision, thing, unknown, files: stay });
          continue;
        }
        results.push({
          id: r.id,
          revision,
          thing,
          unknown,
          files: filesThen(v.files),
          forGood: stay,
        });
        if (stay.length > 0) continue;
        for (const f of v.files)
          files.set(f.path, {
            unknown: unknown || files.get(f.path)?.unknown === true,
            gone: f.state !== "present" && files.get(f.path)?.gone !== false,
          });
      }
      const going = { sure: count(), unknown: count() };
      const goes = results.filter((r) => r.forGood.length === 0);
      for (const r of goes) (r.unknown ? going.unknown : going.sure).things.add(r.thing);
      const shared = yield* sharedBy(goes.map((r) => r.id));
      for (const [at, f] of files) {
        if (shared.has(at) || together.counted.has(at)) continue;
        // One left to its box here may be sure to go with another.
        if (!f.unknown) together.counted.add(at);
        const n = f.unknown ? going.unknown : going.sure;
        n.files++;
        if (f.gone) n.notFound++;
      }
      const own = list
        ? yield* ownOnceGone(
            things,
            key,
            false,
            results.filter((r) => !r.unknown),
            new Set([...held, ...results.filter((r) => r.unknown)].map((r) => r.thing)),
            look.trashTakes,
          )
        : [];
      const forgetsOf = (of: ReadonlyArray<Listed["results"][number]>) =>
        forgets(of.map((r) => r.id));
      const named = [...stays].slice(0, NAMED);
      const titles = new Map(
        (yield* sql<ItemKey & { readonly title: string | null }>`
          SELECT site, id, ${sql.literal(saidIn("catalog", "$.title"))} AS title FROM library_items
          WHERE (site, id) IN ${among(named.map(([k]) => k))}`).map((r) => [itemKeyOf(r), r.title]),
      );
      return {
        listed: kept({ item: key, results, held, own: [] }),
        ...tallied(going.sure),
        // Also with only such as go for good, which its yes then asks about.
        ...(results.some((r) => r.unknown) ? { unknown: tallied(going.unknown) } : {}),
        stays: named.map(([k, why]) => ({
          item: itemOfKey(k),
          title: titles.get(k) ?? itemOfKey(k).id,
          why,
        })),
        staying: stays.size,
        forgets: yield* forgetsOf(goes.filter((r) => !r.unknown)),
        forgetsToo: {
          forGood: yield* forgetsOf(results.filter((r) => !r.unknown && r.forGood.length > 0)),
          unknownToo: yield* forgetsOf(goes.filter((r) => r.unknown)),
        },
        held: [
          ...[...held, ...results.map((r) => ({ ...r, files: r.forGood }))]
            .filter((h) => !h.unknown && h.files.length > 0)
            .map(({ id, files }) => ({ of: id, files })),
          ...heldOf(own),
        ],
      };
    });

  // Ends what the trash of `item` leaves without a reason: the holds of the
  // lists it let go, and how each thing with nothing left came.  Answers the
  // lists that hold nothing now and still have files of their own.
  const letGo = (item: ItemKey, unknownToo: boolean, downloads: Downloads) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const key = itemKeyOf(item);
        const list = yield* isList(item);
        yield* done(item);
        const things = yield* thingsOf(item, downloads);
        const own = things.get(key)!;
        const after = list
          ? afterListTrash(things, listTrash(things, key, unknownToo).loose)
          : new Map(own.hasResult ? [] : [[key, trashed(own)]]);
        const holds: Array<{ list: ItemKey; thing: ItemKey }> = [];
        const forgotten: Array<string> = [];
        for (const [k, now] of after) {
          const was = things.get(k)!;
          for (const held of was.holds)
            if (!now.holds.has(held)) holds.push({ list: itemOfKey(k), thing: itemOfKey(held) });
          if (now.came !== was.came || now.takenOut !== was.takenOut) forgotten.push(k);
        }
        yield* shown.letGo(
          holds,
          // One whose download goes on is still the person's own.
          forgotten.map((k) => ({ item: itemOfKey(k), theirs: after.get(k)!.came !== "held" })),
        );
        // Those with files of their own still recorded, also from a trash
        // cut short before it came to them.  A trash of one of them under
        // way keeps its row.
        const empty = among(ended(after));
        return yield* sql<ItemKey>`
          INSERT INTO library_trashing (site, id, unknown_too)
          SELECT list_site, list_id, NULL FROM (
            SELECT list_site, list_id FROM library_list_files
            UNION SELECT list_site, list_id FROM library_playlists
            UNION SELECT list_site, list_id FROM library_playlists_due)
          WHERE (list_site, list_id) IN ${empty}
          ON CONFLICT (site, id) DO UPDATE SET unknown_too = unknown_too
          RETURNING site, id`;
      }),
    );
  const done = (item: ItemKey) =>
    sql`DELETE FROM library_trashing WHERE site = ${item.site} AND id = ${item.id}`;
  // The own files of a list let go, with `lists`; where one must wait, the
  // next start tries again.  Answers what stays of them.
  const dropFiles = (list: ItemKey, lists: ReadonlyArray<ItemKey>, agreed: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const dropped = yield* listFiles.drop(list, lists, agreed);
      if (dropped.done) yield* sql`${done(list)} AND unknown_too IS NULL`;
      return dropped.stays;
    });

  // `letGo`, tried once, since later the list may have been added again: one
  // that fails leaves the holds.  Only the daemon's stop leaves it to the
  // next start, which runs it before any client.
  const letGoOnce = (item: ItemKey, unknownToo: boolean, downloads: Downloads, each: Each) =>
    each(letGo(item, unknownToo, downloads)).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.failCause(cause)
          : Effect.gen(function* () {
              yield* Effect.logWarning(`the trash of an item of ${item.site} not finished`, cause);
              yield* done(item);
              return [];
            }),
      ),
    );

  /**
   * Finishes each trash a crash cut short, before any task or client goes
   * on.  Answers what may take its time beside them: the files of lists let
   * go, which may lie on a slow drive.  One the trash won't take stays, and
   * nobody is asked about it here.
   */
  const finishCutShort = (downloads: Downloads) =>
    Effect.gen(function* () {
      for (const t of yield* sql<ItemKey & { readonly unknown_too: number }>`
        SELECT site, id, unknown_too FROM library_trashing WHERE unknown_too IS NOT NULL`)
        yield* letGoOnce(t, t.unknown_too === 1, downloads, (step) => step);
      const lists = yield* sql<ItemKey>`SELECT site, id FROM library_trashing`;
      return Effect.forEach(lists, (l) => dropFiles(l, lists, new Set()), { discard: true });
    });

  /**
   * The yes to the question `listed` about `item`.  `unknownToo`: the person
   * said the things of unknown origin go too.  `agreed`: the paths of the
   * files they said may go for good.  Answers how many results went
   * and what each other one met, or `asks_again` when the question is gone,
   * as after a restart, was about another item, or is out of date because a
   * trash of the item is under way.
   */
  const trash = (
    item: ItemKey,
    listed: string,
    unknownToo: boolean,
    agreed: ReadonlySet<string>,
    at: Micros,
    downloads: Running,
    each: Each,
  ) =>
    Effect.gen(function* () {
      const key = itemKeyOf(item);
      const q = asked.get(listed);
      if (q === undefined || q.item !== key || running.has(key)) return "asks_again" as const;
      forget(listed);
      running.add(key);
      return yield* Effect.ensuring(
        trashListed(item, q, unknownToo, agreed, at, downloads, each),
        Effect.sync(() => void running.delete(key)),
      );
    });

  const trashListed = (
    item: ItemKey,
    q: Listed,
    unknownToo: boolean,
    agreed: ReadonlySet<string>,
    at: Micros,
    downloads: Running,
    each: Each,
  ): Effect.Effect<Trashed, unknown> =>
    Effect.gen(function* () {
      const key = itemKeyOf(item);
      const whole = yield* isList(item);
      // What the rules take now, read again only once a hold, a mark or how
      // a thing came changed.
      let judged: { readonly version: number; readonly takes: ReadonlySet<string> } | undefined;
      // What downloads now of the next hundred to go, asked again once a
      // download moved: each ask looks at every one, so asking for each
      // thing alone costs most of a trash beside thousands waiting.
      let going:
        | {
            readonly moved: string;
            readonly of: ReadonlySet<string>;
            readonly now: ReadonlySet<string>;
          }
        | undefined;
      const stillTakes = (thing: string) =>
        Effect.gen(function* () {
          if (!whole) return true;
          const moved = yield* downloads.downloadsMoved;
          if (going?.moved !== moved || !going.of.has(thing)) {
            const of = new Set([thing]);
            for (const r of toGo.values()) if (of.size < 100) of.add(r.thing);
            going = { moved, of, now: yield* downloads.downloading([...of].map(itemOfKey)) };
          }
          if (going.now.has(thing)) return false;
          const version = shown.version();
          if (judged?.version !== version)
            judged = {
              version,
              takes: listTrash(yield* thingsOf(item), key, unknownToo).takes,
            };
          return judged.takes.has(thing);
        });
      const left: Array<Trashed["left"][number]> = [];
      const asks: Array<Listed["results"][number]> = [];
      const own: Array<OwnLeft> = []; // of lists that ended
      const trashTakes = trashLook();
      let removed = 0;
      let forgot = nothingForgotten;
      const toGo = new Map(
        q.results.filter((r) => unknownToo || !r.unknown).map((r) => [r.id, r] as const),
      );
      // Asked only about a result whose file lies where another's should,
      // and judged then: what stays keeps its file, as one does with a file
      // that goes only for good without the yes to it.  One whose
      // file so went is the next to go, in the same step.
      const next = new Set<string>();
      // The revision `r` goes at: as listed, or, in a list's trash, where what
      // downloads is asked too (`stillTakes`), the one it moved to while its
      // files stayed; none once they changed, or while a replace its drive cut
      // short is still to record the file it put there.
      const goesAt = (r: Listed["results"][number]) =>
        Effect.gen(function* () {
          const now = yield* viewOf(r.id);
          if (now === undefined || now.revision === r.revision) return now?.revision;
          if (!whole || !asListed(r.files, now.files)) return undefined;
          const replacing = yield* sql`SELECT 1 FROM library_replacing WHERE result = ${r.id}`;
          return replacing.length === 0 ? now.revision : undefined;
        });
      const goesToo = (id: string) =>
        Effect.gen(function* () {
          const r = toGo.get(id);
          const goes =
            r !== undefined &&
            r.forGood.every((f) => agreed.has(f.path)) &&
            (yield* goesAt(r)) !== undefined &&
            (yield* stillTakes(r.thing));
          if (goes) next.add(id);
          return goes;
        });
      const removals = Effect.gen(function* () {
        for (const first of toGo.keys())
          yield* each(
            Effect.gen(function* () {
              next.clear();
              next.add(first);
              for (const id of next) {
                const r = toGo.get(id);
                if (r === undefined) continue;
                const removes = (revision: string) =>
                  remove(id, revision, "remove", at, {
                    agreed: r.forGood.map((f) => f.path).filter((f) => agreed.has(f)),
                    goesToo,
                    trashTakes,
                    still: stillTakes(r.thing),
                  });
                // Asked before it goes, after which nobody can tell.
                const its = yield* forgets([id]);
                let met = yield* removes(r.revision);
                if (met._tag === "changed_since") {
                  const now = yield* goesAt(r);
                  if (now !== undefined) met = yield* removes(now);
                }
                toGo.delete(id);
                if (met._tag === "removed") {
                  removed++;
                  forgot = bothForget(forgot, its);
                  yield* downloads.removed(id);
                  continue;
                }
                left.push({ result: id, met });
                const forGood = met._tag === "refused" ? met.files.filter(goesForGood) : [];
                if (forGood.length > 0 && met._tag === "refused") {
                  // Its files as this yes left them: one put back since isn't
                  // among those the next yes takes.
                  const now = yield* viewOf(id);
                  const files = filesThen(now?.revision === met.revision ? now.files : []);
                  asks.push({ ...r, revision: met.revision, files, forGood });
                }
              }
            }),
          );
      });
      yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* each(
            sql`INSERT OR REPLACE INTO library_trashing (site, id, unknown_too)
              VALUES (${item.site}, ${item.id}, ${unknownToo ? 1 : 0})`,
          );
          const ran = yield* Effect.exit(restore(removals));
          const lists = yield* letGoOnce(item, unknownToo, downloads, each);
          for (const l of lists) own.push(...(yield* each(dropFiles(l, lists, agreed))));
          own.push(...(yield* each(listFiles.dropLeft(q.own, agreed))));
          yield* ran;
        }),
      );
      for (const { id, revision, unknown, files } of q.held)
        if (unknownToo || !unknown)
          left.push({ result: id, met: { _tag: "refused", revision, files } });
      // What a next yes takes: with the results left for it, also the own
      // files of the lists that then end.
      const ownLeft = own.filter(goesForGood);
      // A result left that no yes takes keeps its thing, and its lists.
      const asksFor = new Set(asks.map((r) => r.id));
      const staysFor = new Set(left.flatMap((l) => (asksFor.has(l.result) ? [] : [l.result])));
      const staying = new Set(
        [...q.held, ...q.results].filter((r) => staysFor.has(r.id)).map((r) => r.thing),
      );
      const ownNext =
        whole && asks.length > 0
          ? yield* ownOnceGone(
              yield* thingsOf(item, downloads),
              key,
              unknownToo,
              asks,
              staying,
              trashTakes,
            )
          : [];
      return {
        removed,
        forgets: forgot,
        forgetsToo: { forGood: yield* forgets(asks.map((r) => r.id)) },
        left,
        own: heldOf([...own, ...ownNext]),
        ...(asks.length === 0 && ownLeft.length === 0
          ? {}
          : { listed: kept({ item: key, results: asks, held: [], own: ownLeft }) }),
      };
    });

  return { askedTogether, ask, trash, finishCutShort };
};
/** What the trash questions of one call share. */
export type AskedTogether = ReturnType<ReturnType<typeof makeTrash>["askedTogether"]>;

const count = () => ({ things: new Set<string>(), files: 0, notFound: 0 });
const tallied = ({ things, ...n }: ReturnType<typeof count>): Going => ({
  things: things.size,
  ...n,
});
