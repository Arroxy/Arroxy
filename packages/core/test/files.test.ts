import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { fileOps, type FileStat, LostBytes, makeFiles, Offline } from "../src/files.ts";
import { mountingOf } from "../src/mounting.ts";

// What Windows answers a rename of a file another program holds open, as
// antivirus and the search indexer do for a moment.  Hand-written, modeled
// on Node's errors.
const refusal = (code: string) =>
  Object.assign(new Error(`${code}: operation not permitted, rename`), { code });

// Renames whose first `refused` tries fail with `code`, counting the tries;
// each wait between tries is recorded in `waits` and ends when the test
// calls the `go` it pushed, or at once with `held` false.
const refusing = <A, E>(
  refused: number,
  code: string,
  body: (
    tries: () => number,
    waits: { readonly ms: number[]; readonly go: Array<() => void> },
  ) => Effect.Effect<A, E>,
  held = true,
) =>
  Effect.gen(function* () {
    const real = { rename: fileOps.rename, pause: fileOps.pause };
    let tries = 0;
    const waits = { ms: [] as number[], go: [] as Array<() => void> };
    fileOps.rename = async () => {
      tries++;
      if (tries <= refused) throw refusal(code);
    };
    fileOps.pause = (ms) => {
      waits.ms.push(ms);
      return held ? new Promise((done) => void waits.go.push(done)) : Promise.resolve();
    };
    return yield* body(() => tries, waits).pipe(
      Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, real))),
    );
  });
const realOps = { ...fileOps };
// Lets every callback waiting on the event loop run.
const settled = Effect.promise(() => new Promise((r) => setImmediate(r)));

// Bug: a refused rename on Windows was tried again by blocking the thread
// for up to about 1.3 s, freezing the daemon, every client and download;
// then by waiting on the core's clock, so a test that held that clock still
// (media.test.ts, as antivirus held a file just made) never saw it end.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["EBUSY", "EPERM", "EACCES"])(
  "a rename Windows refuses (%s) is tried again after a wait on the real clock, while the core's clock stands still, blocking nothing",
  (code) =>
    Effect.gen(function* () {
      const tries = yield* refusing(2, code, (tries, waits) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(makeFiles(undefined, "win32").rename("a", "b"));
          for (const done of [1, 2]) {
            yield* settled;
            expect(tries()).toBe(done);
            expect(waits.go).toHaveLength(done);
            expect(fiber.pollUnsafe()).toBeUndefined();
            waits.go[done - 1]!();
          }
          yield* Fiber.join(fiber);
          return tries();
        }),
      );
      expect(tries).toBe(3);
    }),
);

// A drive modeled by hand: folders by name, each on a device that ignores
// case or doesn't, as the operating system's calls answer them.  Hand-written,
// modeled on `stat` and `readdir` of a Mac whose home ignores case and whose
// linked volume doesn't.
interface Folder {
  readonly dev: number;
  readonly ino: number;
  readonly ignoresCase: boolean;
  readonly kids: { [name: string]: Folder };
}
const folder = (
  dev: number,
  ino: number,
  ignoresCase: boolean,
  kids: Folder["kids"] = {},
): Folder => ({ dev, ino, ignoresCase, kids });
const missing = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
const withDrive = async (
  root: Folder,
  body: (at: (...parts: string[]) => string) => Promise<void>,
  unlistable = "",
  fl: typeof path = path,
) => {
  const find = (p: string) => {
    let at: Folder | undefined = root;
    for (const part of fl.resolve(p).split(fl.sep).slice(1).filter(Boolean)) {
      const there: Folder = at;
      const name = Object.keys(there.kids).find((k) =>
        there.ignoresCase ? k.toLowerCase() === part.toLowerCase() : k === part,
      );
      at = name === undefined ? undefined : there.kids[name];
      if (at === undefined) return undefined;
    }
    return at;
  };
  const stat = vi.spyOn(fs.promises, "stat").mockImplementation(((p: string) => {
    const f = find(p);
    return f === undefined
      ? Promise.reject(missing())
      : Promise.resolve({ ino: f.ino, dev: f.dev });
  }) as never);
  const readdir = vi.spyOn(fs.promises, "readdir").mockImplementation(((p: string) => {
    const f = find(p);
    if (f === undefined) return Promise.reject(missing());
    return unlistable !== "" && p.endsWith(unlistable)
      ? Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }))
      : Promise.resolve(Object.keys(f.kids));
  }) as never);
  try {
    await body((...parts) => path.resolve(path.sep, ...parts));
  } finally {
    stat.mockRestore();
    readdir.mockRestore();
  }
};

it("foldsCase asks the nearest folder there is above a folder not made, even an empty one", () =>
  withDrive(
    folder(1, 1, true, {
      Fold: folder(3, 20, true, { Empty: folder(3, 22, true), Held: folder(3, 21, true) }),
      Keep: folder(4, 30, false, { Empty: folder(4, 31, false) }),
      Lone: folder(5, 40, true, { Empty: folder(6, 41, true) }),
    }),
    async (at) => {
      // The parent of the spellings isn't there: the folder above it is.
      expect(await fileOps.foldsCase(at("Fold", "Gone", "A"), at("Fold", "Gone", "a"))).toBe(true);
      // The parent is there and empty: its own name in its parent tells.
      expect(await fileOps.foldsCase(at("Fold", "Empty", "A"), at("Fold", "Empty", "a"))).toBe(
        true,
      );
      expect(await fileOps.foldsCase(at("Keep", "Empty", "A"), at("Keep", "Empty", "a"))).toBe(
        false,
      );
      // An empty folder that is a drive of its own can't be asked through
      // its parent, which is another drive: nothing is said.
      expect(
        await fileOps.foldsCase(at("Lone", "Empty", "A"), at("Lone", "Empty", "a")),
      ).toBeUndefined();
    },
  ));

// Windows' paths, whatever the platform the test runs on: a drive letter's
// case, and a network path's server and share names, never matter, and the
// folders after them are judged on their own.
it("foldsCase judges the folders after a drive letter, whatever its case", async () => {
  const win = path.win32;
  await withDrive(
    folder(1, 1, true, { Data: folder(1, 2, true) }),
    async () => {
      expect(await fileOps.foldsCase("C:\\Data\\Rock", "c:\\data\\rock", win)).toBe(true);
    },
    "",
    win,
  );
  await withDrive(
    folder(1, 1, false, { Data: folder(1, 2, false) }),
    async () => {
      expect(await fileOps.foldsCase("C:\\Data\\Rock", "c:\\Data\\rock", win)).toBe(false);
    },
    "",
    win,
  );
});

// Bug: on Windows Node names the first folder a recursive mkdir made in its
// extended-length spelling, `\\?\C:\…`, which never matched the plain
// spelling of the folder Host walked up from to take it back, so a make that
// found its drive gone left the folders at the drive's old mount point.
it.effect(
  "a make on Windows names the folder it made first in the plain spelling of a drive and of a share",
  () =>
    Effect.gen(function* () {
      const make = vi.spyOn(fs.promises, "mkdir");
      try {
        const names = (given: string) => {
          make.mockResolvedValue(given);
          return makeFiles(undefined, "win32").mkdirFirst("x");
        };
        expect(yield* names("\\\\?\\C:\\Users\\a\\Media")).toEqual({
          first: "C:\\Users\\a\\Media",
        });
        expect(yield* names("\\\\?\\UNC\\host\\share\\Media")).toEqual({
          first: "\\\\host\\share\\Media",
        });
        // Elsewhere a name is its own.
        make.mockResolvedValue("/a/Media");
        expect(yield* makeFiles(undefined, "linux").mkdirFirst("/a/Media")).toEqual({
          first: "/a/Media",
        });
      } finally {
        make.mockRestore();
      }
    }),
);

// Bug: a flush given up on that failed later was forgotten, and the next one
// passed, though the drive had lost some of the file.
it.effect(
  "a file whose drive lost some of it after its flush was given up on never counts as flushed, though it is renamed, until it is cut back or goes",
  () =>
    Effect.gen(function* () {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-files-"));
      const at = (name: string) => path.join(dir, name);
      let silent = false;
      const files = makeFiles((p, f) =>
        silent
          ? Effect.andThen(
              Effect.sync(() => void f(() => {}).catch(() => {})),
              Effect.fail(new Offline({ path: p })),
            )
          : Effect.tryPromise({ try: () => f(() => {}), catch: (e) => e }),
      );
      const lose = Effect.gen(function* () {
        fs.writeFileSync(at("film.part"), "film");
        const id = (yield* files.stat(at("film.part")))!.id;
        const answer = Promise.withResolvers<never>();
        fileOps.sync = () => answer.promise;
        silent = true;
        expect(yield* Effect.flip(files.sync(at("film.part")))).toBeInstanceOf(Offline);
        silent = false;
        Object.assign(fileOps, realOps);
        fs.renameSync(at("film.part"), at("film.mp4"));
        answer.reject(new LostBytes(Object.assign(new Error("EIO"), { code: "EIO" }), id));
        yield* settled;
        for (let i = 0; i < 2; i++)
          expect(yield* Effect.flip(files.sync(at("film.mp4")))).toBeInstanceOf(LostBytes);
      });
      fs.writeFileSync(at("sound.m4a"), "sound");
      yield* lose;
      expect(yield* files.sync(at("sound.m4a"))).toBe("flushed");
      yield* files.truncate(at("film.mp4"), 2);
      expect(yield* files.sync(at("film.mp4"))).toBe("flushed");
      yield* lose;
      yield* files.remove(at("film.mp4"));
      fs.writeFileSync(at("film.mp4"), "film");
      expect(yield* files.sync(at("film.mp4"))).toBe("flushed");
    }).pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, realOps)))),
);

// Bug: a file finished on a FAT stick on Linux held 0 bytes once the stick was
// pulled out within half a minute, since what the rename wrote beside its new
// name was in memory alone (seen on Ubuntu 26.04, kernel 7.0).
it.effect("on Linux, a file is on its drive under its new name once it is given one", () =>
  Effect.gen(function* () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-files-"));
    const at = (name: string) => path.join(dir, name);
    const files = makeFiles(undefined, "linux");
    // What each flush found at its path, in order.
    const flushed: Array<string> = [];
    fileOps.syncFolder = async (p) => {
      flushed.push(`${path.relative(dir, p)}:${fs.existsSync(p)}`);
      return "flushed";
    };
    fs.writeFileSync(at("film.part"), "film");
    yield* files.finish(at("film.part"), at("film"));
    expect(flushed.splice(0)).toEqual(["film:true"]);
    yield* files.rename(at("film"), at("film.mp4"));
    yield* files.syncNames([at("film.mp4")]);
    expect(flushed).toEqual(["film.mp4:true", ":true"]);
  }).pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, realOps)))),
);

// Explorer shows a dot name, which other systems hide, so a download's work
// folder `.arroxy-<task>` would show beside the user's files.
describe.runIf(process.platform === "win32")("on Windows", () => {
  it.effect(
    "a folder made on Windows whose name starts with a dot is hidden, as other systems hide it, and any other folder isn't",
    () =>
      Effect.gen(function* () {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-hidden-"));
        try {
          const files = makeFiles(undefined, "win32");
          const work = path.join(dir, "Videos", ".arroxy-t_1");
          yield* files.mkdirFirst(work);
          // `attrib` prints a folder's attributes before its path: H for hidden.
          const hidden = (p: string) => {
            const out = execFileSync("attrib", [p], { encoding: "utf8" });
            return out.slice(0, out.search(/[A-Za-z]:\\/)).includes("H");
          };
          expect({ work: hidden(work), above: hidden(path.dirname(work)) }).toEqual({
            work: true,
            above: false,
          });
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }),
  );
});

// A read whose open of a FIFO no one writes to never ends holds a thread of
// Node's pool for good, and a device's may never stop.  `mkfifo` and
// `/dev/zero` are POSIX's.
describe.skipIf(process.platform === "win32")("on POSIX", () => {
  it.effect(
    "a read answers a FIFO or a device as nothing there, at once, and a file with its bytes",
    () =>
      Effect.gen(function* () {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-files-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => fs.rmSync(dir, { recursive: true, force: true })),
        );
        const fifo = path.join(dir, "fifo");
        execFileSync("mkfifo", [fifo]);
        const file = path.join(dir, "file");
        fs.writeFileSync(file, "bytes");
        const files = makeFiles();
        // Its first bytes first: a whole read of `/dev/zero` would fill memory.
        for (const p of [fifo, "/dev/zero"]) {
          expect(yield* files.read(p, 3)).toBeUndefined();
          expect(yield* files.read(p)).toBeUndefined();
        }
        expect((yield* files.read(file))?.toString()).toBe("bytes");
        expect((yield* files.read(file, 3))?.toString()).toBe("byt");
      }).pipe(Effect.scoped),
  );
});

// Bug: a stick pulled out and put back below a folder picked in the Flatpak's
// dialog wasn't noticed, since the document portal gives one device number to all
// that lies under it, so a cut file could be called finished.
it.effect(
  "a drive put back is told from the one pulled out by its device number, and in a picked folder by the work folder's own, which stays as long as it is held open",
  () =>
    Effect.gen(function* () {
      const asked = (folder: string, was: string, is: string) =>
        Effect.gen(function* () {
          let id = was;
          let held = 0;
          const on = yield* mountingOf(
            {
              hold: () => Effect.sync(() => (held++, Effect.sync(() => void held--))),
              stat: () => Effect.sync(() => ({ id, dev: Number(id.split(":")[0]) }) as FileStat),
            },
            folder,
          );
          const whileAsked = held;
          id = is;
          const another = yield* on.another;
          yield* on.end;
          return { another, whileAsked, after: held };
        });
      const picked = "/run/user/1000/doc/e8c28a4c/Media/STICK/.arroxy-t_1";
      expect(yield* asked(picked, "63:7", "63:9")).toEqual({
        another: true,
        whileAsked: 1,
        after: 0,
      });
      expect(yield* asked(picked, "63:7", "63:7")).toMatchObject({ another: false });
      const own = "/media/ann/STICK/.arroxy-t_1";
      expect(yield* asked(own, "40:7", "41:7")).toMatchObject({ another: true });
      // FAT may number it anew, with nothing to hold it.
      expect(yield* asked(own, "40:7", "40:9")).toEqual({
        another: false,
        whileAsked: 0,
        after: 0,
      });
    }),
);
