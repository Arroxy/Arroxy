// The pictures of a person's own files: a frame of a video, or the cover inside
// a song.  One is made when a client asks for it, never as a folder is synced,
// and kept (picture-cache.ts) until its file changes, as a look at the file
// finds, or is forgotten.  The file itself is only read.
//
// No drive holds up another's pictures.  One that sleeps, hangs or left keeps
// its own waiting alone: a file takes a turn of its drive's first, and one of
// all drives', in which FFmpeg runs, only once its drive has answered.  An ask
// that is interrupted gives up its place, or ends the FFmpeg it runs.

import { Effect, Semaphore } from "effect";
import type { SqlClient } from "effect/sql";
import type { Host } from "./host.ts";
import type { ItemKey } from "./library.ts";
import type { Media } from "./media.ts";
import type { OwnFolders, ShownBy } from "./own-folders.ts";
import { onceEach, type Picture, type PictureCache } from "./picture-cache.ts";
import { type Micros, now } from "./time.ts";

// How many are made at once, of one drive's files and of all.
const OF_A_DRIVE = 2;
const AT_ONCE = 4;
// As wide as a site's (`thumbnailLink`).
const WIDTH = 480;
// What the cache keeps them under in a site's place, by the found file's id.
const KEPT_AS = "own_file";
// How long one whose picture took too long isn't tried again.
const SLOW_AGAIN = 10 * 60 * 1_000_000;
// How many files with no picture are remembered.
const WITHOUT = 20_000;

type Answer = ({ readonly _tag: "thumbnail" } & Picture) | { readonly _tag: "absent" };

export const makeOwnPictures = (o: {
  readonly sql: SqlClient.SqlClient;
  readonly cache: PictureCache;
  readonly files: Pick<Host["files"], "stat" | "read">;
  readonly folders: () => Pick<OwnFolders, "shownBy" | "fileAt"> | undefined;
  readonly make: Media["pictureOf"];
}) => {
  const { sql, cache } = o;
  const atOnce = Semaphore.makeUnsafe(AT_ONCE);
  const drives = new Map<string, Semaphore.Semaphore>();
  const turnOf = (volume: string) => {
    let turn = drives.get(volume);
    if (turn === undefined) drives.set(volume, (turn = Semaphore.makeUnsafe(OF_A_DRIVE)));
    return turn.withPermits(1);
  };
  // The files that gave none, and until when that holds, so that a song with no
  // cover is read once, however often a list shows it.
  const without = new Map<string, { readonly version: string; readonly until: Micros }>();
  const hasNone = (f: ShownBy, until: Micros) => {
    if (without.size >= WITHOUT) without.clear();
    without.set(f.id, { version: f.version, until });
  };
  const key = (f: ShownBy) => ({ site: KEPT_AS, id: f.id });

  const made = (f: ShownBy, folders: Pick<OwnFolders, "fileAt">) =>
    Effect.gen(function* () {
      const none = without.get(f.id);
      if (none?.version === f.version && (yield* now) < none.until) return undefined;
      const at = yield* folders.fileAt(f.id);
      if (at === undefined || at.driveAway) return undefined;
      if ((yield* o.files.stat(at.path))?.file !== true) return undefined;
      return yield* atOnce.withPermits(1)(
        Effect.gen(function* () {
          const to = yield* cache.scratch;
          const did = yield* o.make({
            file: at.path,
            kind: f.kind,
            length: f.length ?? undefined,
            to,
            width: WIDTH,
          });
          if (did === "slow") hasNone(f, (yield* now) + SLOW_AGAIN);
          // A drive that left as it was read says nothing of the file.
          if (did === "none" && (yield* o.files.stat(at.path)) !== undefined)
            hasNone(f, Number.POSITIVE_INFINITY);
          if (did !== "made") return undefined;
          const bytes = yield* o.files.read(to);
          if (bytes === undefined) return undefined;
          return yield* cache.keep(
            key(f),
            f.version,
            "image/jpeg",
            bytes,
            sql`EXISTS (SELECT 1 FROM library_found WHERE id = ${f.id})`,
          );
        }).pipe(Effect.scoped),
      );
    }).pipe(
      turnOf(f.volume),
      // A file or drive that can't be read now has none now.
      Effect.orElseSucceed(() => undefined),
    );
  const once = onceEach<Picture | undefined>();
  const pictureOf = (
    f: ShownBy,
    folders: Pick<OwnFolders, "fileAt">,
  ): Effect.Effect<Picture | undefined> =>
    once(
      JSON.stringify([f.id, f.version]),
      made(f, folders),
      Effect.suspend(() => pictureOf(f, folders)),
    );

  return {
    /** The picture of a thing by the person's own files of it, `absent` where none gives one now. */
    of: (item: ItemKey): Effect.Effect<Answer> =>
      Effect.gen(function* () {
        const folders = o.folders();
        const shown = yield* folders?.shownBy(item) ?? Effect.succeed([]);
        // One kept is served without its drive.
        for (const f of shown) {
          const kept = yield* cache.get(key(f), f.version);
          if (kept !== undefined) return { _tag: "thumbnail", ...kept } as const;
        }
        for (const f of shown) {
          const picture = f.found ? yield* pictureOf(f, folders!) : undefined;
          if (picture !== undefined) return { _tag: "thumbnail", ...picture } as const;
        }
        return { _tag: "absent" } as const;
      }).pipe(Effect.orDie),
    /** Lets go of the pictures of files that are forgotten. */
    forget: cache.keepOnly(KEPT_AS, sql`SELECT id FROM library_found`),
  };
};
