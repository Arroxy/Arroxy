// Categories of torrents as clients see and write them (contract, `torrent_category`).

import { Effect } from "effect";
import type { SqlError as Sql } from "effect/sql";
import type { TorrentSharing } from "@arroxy/contract/torrents";
import type { By, Did, OwnedRecords } from "../owned.ts";
import type { Categories, CategoryChange, Written } from "./categories.ts";
import { orRefused, ruleOf, sharingEnds, sharingOf, skipped } from "./records.ts";
import type { Torrents } from "./torrents.ts";

type Obj = { readonly [k: string]: unknown };
type Sharing = (typeof TorrentSharing)["strict"]["Type"];

export const makeCategoryRecords = (deps: {
  readonly categories: Categories;
  readonly ending: Torrents["ending"];
  /** A folder as a client names it, `~/…` too, as a path of this computer. */
  readonly folderAt: (folder: string) => Effect.Effect<string>;
}): OwnedRecords => {
  const { categories } = deps;
  const refOf = (id: string) => ({ _tag: "torrent_category", id });
  // What these fail of is the database, or a fault of Arroxy's.
  const sound = <A>(e: Effect.Effect<A, unknown>) => e as Effect.Effect<A, Sql.SqlError>;
  const didOf = (w: Written, patch: Obj, created: boolean, ends = 0): Did =>
    w._tag === "gone"
      ? skipped("not_found")
      : w._tag === "name_taken"
        ? { _tag: "skipped", code: "category_name_taken", params: { name: w.name } }
        : {
            _tag: "changed",
            fields: Object.keys(patch).filter((k) => patch[k] !== undefined && k !== "sharingOk"),
            notices: [
              ...(ends > 0 ? [sharingEnds(ends)] : []),
              ...(w.moves === undefined
                ? []
                : [{ code: "torrents_move" as const, params: w.moves }]),
            ],
            ...(created ? { created: refOf(w.category.id) } : {}),
          };
  const write = (id: string | undefined, { sharingOk, ...patch }: Obj, by: By, dryRun: boolean) =>
    Effect.gen(function* (): Effect.fn.Return<Did, unknown> {
      const { name, folder, sharing, move, restore } = patch as {
        readonly name?: string | null;
        readonly folder?: string | null;
        readonly sharing?: Sharing | null;
        readonly move?: true;
        readonly restore?: true;
      };
      const asked = Object.values(patch).filter((v) => v !== undefined).length;
      if (restore === true)
        return id === undefined || asked > 1
          ? skipped("not_settable")
          : didOf(yield* categories.restore(id, dryRun), patch, false);
      // Each has a name, and only to another folder is there anything to move.
      if (name === null || (move === true && (id === undefined || typeof folder !== "string")))
        return skipped("not_settable");
      const change: Omit<CategoryChange, "name"> = {
        ...(folder === undefined
          ? {}
          : { folder: folder === null ? null : yield* deps.folderAt(folder) }),
        ...(sharing === undefined ? {} : { rule: sharing === null ? null : ruleOf(sharing) }),
        ...(move === true ? { move } : {}),
      };
      if (id === undefined)
        return name === undefined
          ? skipped("not_settable")
          : didOf(yield* categories.make({ ...change, name }, dryRun), patch, true);
      if (asked === 0) return { _tag: "unchanged" };
      const ends =
        change.rule === undefined
          ? 0
          : yield* deps.ending(
              (t, all) => t.rule ?? (t.category?.id === id ? change.rule : t.category?.rule) ?? all,
            );
      if (by.agent && ends > Number(sharingOk ?? 0))
        return { _tag: "skipped", code: "sharing_unconfirmed", params: { count: ends } };
      return didOf(
        yield* categories.edit(id, { ...change, ...(name === undefined ? {} : { name }) }, dryRun),
        patch,
        false,
        ends,
      );
    }).pipe(orRefused);

  return {
    keyOf: (ref) => String(ref["id"]),
    refOf,
    record: (id) =>
      sound(
        Effect.map(
          categories.get(id),
          (c) =>
            c && {
              message: c.name,
              fields: {
                spec: {
                  name: c.name,
                  ...(c.folder === undefined ? {} : { folder: c.folder }),
                  ...(c.rule === undefined ? {} : { sharing: sharingOf(c.rule) }),
                },
              },
              actions: [{ code: "remove_category" }],
            },
        ),
      ),
    keys: (where) =>
      sound(
        Effect.map(categories.list, (all) => {
          const ids = where["ids"] as ReadonlyArray<string> | undefined;
          return all.map((c) => c.id).filter((id) => ids === undefined || ids.includes(id));
        }),
      ),
    write: (id, patch, by, dryRun) => sound(write(id, patch, by, dryRun)),
    remove: (id, _by, dryRun) =>
      sound(
        Effect.map(categories.remove(id, dryRun), (there): Did =>
          there ? { _tag: "removed" } : skipped("not_found"),
        ),
      ),
  };
};
