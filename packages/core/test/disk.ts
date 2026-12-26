// A full disk, for a test of what the core does on one.

import { StatementSync } from "node:sqlite";
import { Effect } from "effect";

// The disk that holds the database.  It fills up at the `n`th write from
// `fullAt(n)` on, and refuses each write, as SQLite does then, until `room`.
export const theDisk = Effect.map(
  Effect.acquireRelease(
    Effect.sync(() => {
      const disk = { left: Number.POSITIVE_INFINITY };
      const { all, run } = StatementSync.prototype;
      const taken = (sql: string) => {
        if (!/^\s*(WITH\b.*)?\b(INSERT|UPDATE|DELETE)\b/is.test(sql)) return;
        if (disk.left <= 1) disk.left = 0;
        else return void disk.left--;
        throw Object.assign(new Error("database or disk is full"), { errcode: 13 });
      };
      StatementSync.prototype.all = function (this: StatementSync, ...args) {
        taken(this.sourceSQL);
        return all.apply(this, args as Parameters<typeof all>);
      };
      StatementSync.prototype.run = function (this: StatementSync, ...args) {
        taken(this.sourceSQL);
        return run.apply(this, args as Parameters<typeof run>);
      };
      return { disk, all, run };
    }),
    ({ all, run }) => Effect.sync(() => void Object.assign(StatementSync.prototype, { all, run })),
  ),
  ({ disk }) => ({
    fullAt: (n: number) => void (disk.left = n),
    room: () => void (disk.left = Number.POSITIVE_INFINITY),
    isFull: () => disk.left === 0,
  }),
);
