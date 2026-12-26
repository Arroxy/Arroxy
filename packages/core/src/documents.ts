// The folders a Flatpak's person picked in the system's dialog.  The sandbox
// reaches each through the document portal, one mount, as
// `<document>/<name>` under it, and that mount stays whatever happens to the
// drive behind a document.  While the drive is away the document is empty.
// Whether it opens again by itself once the drive is back is the portal's to
// say: xdg-desktop-portal 1.21.1 opens it only on the device number it was
// picked on, which a stick plugged in again, or a disk after a restart, may
// not keep.  Picked again, the folder is then another document.  Read as they
// are, a file there would look deleted.  So here each picked folder is a mount
// of its own, for as long as it opens, and Host treats it as it treats a drive.
// The one module that knows the portal.

import { execFile } from "node:child_process";
import * as path from "node:path";
import { Cause, Effect, Exit } from "effect";
import { type Files, dataFolderFiles as plainFiles } from "./files.ts";
import type { Mount } from "./host.ts";

const PORTAL = "fuse.portal"; // the portal's own mount
const PICKED = "document"; // a picked folder's

// Where the sandbox has the portal's mount.
const PORTAL_PATH = /^\/run\/(?:user\/\d+|flatpak)\/doc\//;
/** Whether a path goes through the portal, so in a picked folder, by its text alone. */
export const underPortal = (at: string) => PORTAL_PATH.test(at);

/** Whether `m` is a picked folder's own mount. */
export const isDocument = (m: Mount) => m.type === PICKED;
/** Whether what is on `m` was picked in the system's dialog, though it doesn't open now. */
export const isPicked = (m: Mount) => m.type === PICKED || m.type === PORTAL;

/**
 * Whether `real`, on the mount `here`, is in a picked folder that doesn't open
 * now: `pickedLook` lists none, so it is on the portal's own mount.
 */
export const unopened = (real: string, here: Mount) =>
  here.type === PORTAL && path.relative(here.point, real).split(path.sep).length > 1;

// How many looks at documents may be waiting for an answer at once: each holds
// a file thread until its drive answers, and nothing here says which documents
// share a drive.  With so many waiting, no other document is seen to open or
// close until one answers.
const WAITING = 4;
/**
 * Adds each picked folder that opens now to a mount table.  What gives no
 * answer for `noAnswer` ms, or an error, stays as it last was; while `WAITING`
 * of them wait, so does every other, and none is looked at.  Each look tells
 * `seen` every document but those of a single file.
 */
export const pickedLook = (
  ops: {
    readonly call: <A>(f: () => Promise<A>) => Promise<A>;
    readonly timer: (ms: number, fire: () => void) => () => void;
    readonly noAnswer: number;
  },
  files: Pick<Files, "readdir" | "stat"> = plainFiles,
  seen: (documents: ReadonlyArray<string>) => Effect.Effect<void> = () => Effect.void,
) => {
  const waiting = new Set<string>();
  const ask = <A>(at: string, look: Effect.Effect<A, unknown>, before: A) =>
    Effect.promise(
      () =>
        new Promise<A>((resolve) => {
          if (waiting.has(at) || waiting.size >= WAITING) return resolve(before);
          const cancel = ops.timer(ops.noAnswer, () => {
            waiting.add(at);
            resolve(before);
          });
          void ops
            .call(() => Effect.runPromise(Effect.orElseSucceed(look, () => before)))
            .then((now) => {
              cancel();
              waiting.delete(at);
              resolve(now);
            });
        }),
    );
  // The portal's documents by its mount, and the folder in each document.
  const documents = new Map<string, ReadonlyArray<string>>();
  const folders = new Map<string, ReadonlyArray<Mount>>();
  // Documents of a single file, as one dropped on the window: never a folder.
  const single = new Set<string>();
  const awayFiles = new Set<string>();
  const folderIn = (document: string) =>
    Effect.gen(function* () {
      const found: Array<Mount> = [];
      for (const name of yield* files.readdir(document)) {
        const point = path.join(document, name);
        const s = yield* files.stat(point);
        if (s?.dir === true) found.push({ point, type: PICKED, source: PORTAL, instance: s.id });
        else if (s !== undefined) single.add(document);
      }
      // One that shows nothing is of a folder or of a file that is away: the
      // portal lets nobody write in the folder it makes for a picked folder,
      // and does in one for a single file.
      if (found.length === 0 && !single.has(document)) {
        const s = yield* files.stat(document);
        if (s !== undefined && (s.mode & 0o200) !== 0) awayFiles.add(document);
        else awayFiles.delete(document);
      }
      return found;
    });
  return (mounts: ReadonlyArray<Mount>): Effect.Effect<ReadonlyArray<Mount>> =>
    Effect.gen(function* () {
      const picked: Array<Mount> = [];
      const given: Array<string> = [];
      for (const m of mounts) {
        if (m.type !== PORTAL) continue;
        const all = yield* ask(m.point, files.readdir(m.point), documents.get(m.point) ?? []);
        documents.set(m.point, all);
        const found = yield* Effect.forEach(
          all.map((id) => path.join(m.point, id)).filter((d) => !single.has(d)),
          (d) =>
            Effect.map(ask(d, folderIn(d), folders.get(d) ?? []), (now) => {
              folders.set(d, now);
              return now;
            }),
          { concurrency: WAITING },
        );
        picked.push(...found.flat());
        given.push(
          ...all
            .map((id) => path.join(m.point, id))
            .filter((d) => !single.has(d) && !awayFiles.has(d)),
        );
      }
      yield* seen(given);
      return [...mounts, ...picked];
    });
};

/**
 * What a folder picked again is known by: its path on the computer and its
 * drive's size, both, since another stick may take the first one's name.  Two
 * sticks of one name and one size aren't told apart.  Undefined where the
 * portal doesn't tell one of them.
 */
export const pickedId = (m: Mount, files: Pick<Files, "driveSize">) =>
  Effect.gen(function* () {
    const document = path.basename(path.dirname(m.point));
    const own = (yield* Effect.orElseSucceed(ownPaths([document]), () => undefined))?.get(document);
    const size = yield* Effect.orElseSucceed(files.driveSize(m.point), () => undefined);
    return own === undefined || size === undefined ? undefined : `picked:${size}:${own}`;
  });

/** A picked folder: `at`, a path the core reaches it by, and its `own` on the computer. */
export interface OwnFolder {
  readonly at: string;
  readonly own: string;
}
// How long an own path is waited for: the portal's question gives up after 5 s.
const ASK_WAIT = "6 seconds";
// The longest wait between two askings, in seconds.  A portal that failed until
// then, for a minute or more, may never answer, so nothing is held for it.
const LONGEST_WAIT = 60;
/**
 * The own paths of the picked folders `seen` is told of (`pickedLook`), each
 * asked of the portal in the background until it answers, a while longer apart
 * each time; never again of a portal too old for the question.  `changed` runs
 * when what `folders` answers does, and when `unsure` may have ended.
 * `runtime`, the person's runtime folder, is where the system's dialog names a
 * document (`<runtime>/doc`); its files are read by the portal's mount, which
 * that links to, so a folder has a path by each.
 */
export const ownFolders = (o: {
  readonly changed: Effect.Effect<void>;
  readonly ask?: AskPortal;
  readonly runtime?: string | undefined;
}) => {
  const own = new Map<string, string>(); // by the document's path
  const asked = new Set<string>();
  const unknown = new Set<string>(); // those asked for that no answer came for yet
  let documents: ReadonlyArray<string> = [];
  let tooOld = false;
  let told = "[]";
  let asking: Promise<unknown> = Promise.resolve();
  const folders = (): ReadonlyArray<OwnFolder> =>
    documents.flatMap((d) => {
      const its = own.get(d);
      if (its === undefined) return [];
      const name = path.join(path.basename(d), path.basename(its));
      const under = [path.dirname(d), ...(o.runtime ? [path.join(o.runtime, "doc")] : [])];
      return [...new Set(under)].map((root) => ({ at: path.join(root, name), own: its }));
    });
  const tell = Effect.suspend(() => {
    const now = JSON.stringify(folders());
    if (now === told) return Effect.void;
    told = now;
    return Effect.ignoreCause(o.changed);
  });
  // `fresh` are waited for no more: whatever they held looks again.
  const settle = (fresh: ReadonlyArray<string>) =>
    Effect.suspend(() => {
      if (fresh.filter((d) => unknown.delete(d)).length > 0) told = "";
      return tell;
    });
  // `first` runs once the portal answered or failed for the first time.
  const askFor = (fresh: ReadonlyArray<string>, first: () => void) =>
    Effect.gen(function* () {
      let still = fresh;
      for (let wait = 1; !tooOld; wait = Math.min(wait * 2, LONGEST_WAIT)) {
        still = fresh.filter((d) => documents.includes(d));
        const got = yield* Effect.exit(
          ownPaths(
            still.map((d) => path.basename(d)),
            o.ask,
          ),
        );
        if (Exit.isSuccess(got)) {
          for (const d of still) {
            const its = got.value.get(path.basename(d));
            if (its !== undefined) own.set(d, its);
          }
          break;
        }
        const why = Cause.squash(got.cause);
        // No such question, or no `gdbus` to ask it with.
        tooOld = /UnknownMethod|ENOENT/.test(String(why));
        if (wait < LONGEST_WAIT)
          yield* Effect.logInfo("the desktop doesn't tell where picked folders are", why);
        first();
        if (wait === LONGEST_WAIT) yield* settle(fresh);
        if (!tooOld) yield* Effect.sleep(wait * 1000);
      }
      // One that had left, as all do while the portal starts again, wasn't
      // asked for: it is once it is back.
      for (const d of fresh) if (!still.includes(d)) asked.delete(d);
      yield* settle(fresh);
    }).pipe(Effect.ensuring(Effect.sync(first)));
  /**
   * Where the core reaches `file`, given by its own path on the computer: in
   * the picked folder the portal says is there, the innermost; undefined in
   * none.  Of two documents of that one folder, as when it was picked again,
   * the one that opens (`mounts`).  Where none does, the file is offline to every
   * read, and never looked for in a picked folder around it: another drive, or
   * none, may be at that place there.  So a path a person typed never leads to
   * another folder that took the picked one's place.
   */
  const at = (file: string, mounts: ReadonlyArray<Mount>): string | undefined => {
    const open = new Set(mounts.filter(isDocument).map((m) => path.dirname(m.point)));
    return documents
      .flatMap((d) => {
        const its = own.get(d);
        if (its === undefined) return [];
        const rest = path.relative(its, file);
        return rest === ".." || rest.startsWith(`..${path.sep}`)
          ? []
          : [{ at: path.join(d, path.basename(its), rest), own: its, open: open.has(d) }];
      })
      .toSorted((a, b) => b.own.length - a.own.length || Number(b.open) - Number(a.open))[0]?.at;
  };
  return {
    folders,
    seen: (now: ReadonlyArray<string>): Effect.Effect<void> =>
      Effect.suspend(() => {
        documents = now;
        const fresh = tooOld ? [] : now.filter((d) => !asked.has(d));
        if (fresh.length === 0) return tell;
        for (const d of fresh) {
          asked.add(d);
          unknown.add(d);
        }
        const { promise, resolve } = Promise.withResolvers<void>();
        asking = Promise.all([asking, promise]);
        return Effect.asVoid(Effect.forkDetach(askFor(fresh, resolve)));
      }),
    /** Whether the last look at the portal's mount `here` saw the picked folder that `real` is in. */
    saw: (real: string, here: Mount): boolean => {
      const [id = ""] = path.relative(here.point, real).split(path.sep);
      return documents.includes(path.join(here.point, id));
    },
    at,
    /** `at`, once the portal has answered for what was seen, or failed to. */
    reached: (file: string, mounts: ReadonlyArray<Mount>) =>
      Effect.map(
        Effect.timeoutOption(
          Effect.promise(() => asking),
          ASK_WAIT,
        ),
        () => at(file, mounts),
      ),
    /**
     * Whether a path may yet turn out to be in a picked folder: the portal
     * hasn't answered for one, and hasn't failed for long (`LONGEST_WAIT`).
     */
    unsure: () => !tooOld && unknown.size > 0,
    /** A picked folder's path, or one in it, by its own path; any other as it is. */
    ownPath: (file: string): string => {
      for (const f of folders()) {
        const rest = path.relative(f.at, file);
        if (rest !== ".." && !rest.startsWith(`..${path.sep}`)) return path.join(f.own, rest);
      }
      return file;
    },
  };
};

/** Runs the portal's own question and gives what it printed; a test's is a stand-in. */
export type AskPortal = (args: ReadonlyArray<string>) => Effect.Effect<string, unknown>;

// `gdbus` is GLib's, which the Flatpak's runtime has; the sandbox may call
// every portal with no permission of its own.
const gdbus: AskPortal = (args) =>
  Effect.callback<string, unknown>((resume) => {
    const child = execFile(
      "/usr/bin/gdbus",
      args,
      { encoding: "utf8", timeout: 5_000 },
      (error, out) => resume(error === null ? Effect.succeed(out) : Effect.fail(error)),
    );
    return Effect.sync(() => void child.kill());
  });

// A document's name: a 32-bit number in hexadecimal.
const DOCUMENT = /^[0-9a-f]{1,8}$/;

/**
 * The own path on the computer of each document of `ids`, by its name.  It is
 * where the folder was when it was picked, and the portal tells it whether or
 * not it is still there: another folder, or another drive, may stand at that
 * path now, and then the document doesn't open.  So the path is for a person
 * to read, and says that a folder is the picked one only while the document
 * opens.  A document the portal doesn't tell of is left out, and so is one
 * whose path isn't text.  Fails where the portal gives no answer, as one older
 * than xdg-desktop-portal 1.19 does.
 */
export const ownPaths = (
  ids: ReadonlyArray<string>,
  ask: AskPortal = gdbus,
): Effect.Effect<ReadonlyMap<string, string>, unknown> => {
  const known = ids.filter((id) => DOCUMENT.test(id));
  if (known.length === 0) return Effect.succeed(new Map());
  const portal = "org.freedesktop.portal.Documents";
  return Effect.map(
    ask([
      ..."call --session --timeout 5 --dest".split(" "),
      portal,
      "--object-path",
      "/org/freedesktop/portal/documents",
      "--method",
      `${portal}.GetHostPaths`,
      `[${known.map((id) => `'${id}'`).join(", ")}]`,
    ]),
    pathsIn,
  );
};

// GVariant's text for `a{say}`: each path a byte string, in double quotes
// when it holds a single one, its bytes escaped as in C (`g_strescape`).
// Whole entries are matched, so no path can pass for one.
const ENTRY = /'([0-9a-f]{1,8})': b(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;
const CONTROL: { readonly [letter: string]: number } = { b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
const pathsIn = (said: string): ReadonlyMap<string, string> => {
  const out = new Map<string, string>();
  for (const [, id, single, double] of said.matchAll(ENTRY)) {
    const bytes = [...(single ?? double)!.matchAll(/\\([0-7]{3})|\\(.)|([^\\])/g)].map(
      ([, octal, letter, plain]) =>
        octal !== undefined
          ? parseInt(octal, 8)
          : letter !== undefined
            ? (CONTROL[letter] ?? letter.charCodeAt(0))
            : plain!.charCodeAt(0),
    );
    try {
      out.set(id!, new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes)));
    } catch {
      // Not text: it can't be shown, nor told apart by its path.
    }
  }
  return out;
};
