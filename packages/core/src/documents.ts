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
import { Effect } from "effect";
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
 * of them wait, so does every other, and none is looked at.
 */
export const pickedLook = (
  ops: {
    readonly call: <A>(f: () => Promise<A>) => Promise<A>;
    readonly timer: (ms: number, fire: () => void) => () => void;
    readonly noAnswer: number;
  },
  files: Pick<Files, "readdir" | "stat"> = plainFiles,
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
  const folderIn = (document: string) =>
    Effect.gen(function* () {
      const found: Array<Mount> = [];
      for (const name of yield* files.readdir(document)) {
        const point = path.join(document, name);
        const s = yield* files.stat(point);
        if (s?.dir === true) found.push({ point, type: PICKED, source: PORTAL, instance: s.id });
        else if (s !== undefined) single.add(document);
      }
      return found;
    });
  return (mounts: ReadonlyArray<Mount>): Effect.Effect<ReadonlyArray<Mount>> =>
    Effect.gen(function* () {
      const picked: Array<Mount> = [];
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
      }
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
