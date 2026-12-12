import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, vi } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { fileOps, type Guard, isOffline, makeFiles } from "../src/files.ts";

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

it.effect("a rename refused for over a second on Windows, or once elsewhere, fails", () =>
  Effect.gen(function* () {
    yield* refusing(
      Infinity,
      "EBUSY",
      (_tries, waits) =>
        Effect.gen(function* () {
          expect(yield* Effect.flip(makeFiles(undefined, "win32").rename("a", "b"))).toMatchObject({
            code: "EBUSY",
          });
          const waited = waits.ms.reduce((a, b) => a + b, 0);
          expect(waited).toBeGreaterThan(1000);
          expect(waited).toBeLessThan(2000);
        }),
      false,
    );
    yield* refusing(Infinity, "EBUSY", (tries) =>
      Effect.gen(function* () {
        expect(yield* Effect.flip(makeFiles(undefined, "linux").rename("a", "b"))).toMatchObject({
          code: "EBUSY",
        });
        expect(tries()).toBe(1);
      }),
    );
  }),
);

// The drive says it, whichever it is: two spellings of a folder are one
// exactly where the drive ignores case, asked at the folder they differ in,
// made or not.
it.effect("foldsCase asks the drive whether two spellings of a folder are one", () =>
  Effect.gen(function* () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-Case-"));
    const ask = (a: string, b: string) => Effect.promise(() => fileOps.foldsCase(a, b));
    // The folder they differ in is not there, nor anything in the folder
    // above it: that folder's own name in its parent tells.
    const flipped = [...path.basename(dir)]
      .map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))
      .join("");
    expect(yield* ask(path.join(dir, "gone", "A"), path.join(dir, "gone", "a"))).toBe(
      fs.existsSync(path.join(path.dirname(dir), flipped)),
    );
    // Neither made, in a folder holding a name: asked through that name.
    fs.mkdirSync(path.join(dir, "Held"));
    expect(yield* ask(path.join(dir, "Music"), path.join(dir, "MUSIC"))).toBe(
      fs.existsSync(path.join(dir, "hELD")),
    );
    // Both made: the same folder, or two.
    fs.mkdirSync(path.join(dir, "Sample"));
    const same = fs.existsSync(path.join(dir, "SAMPLE"));
    if (!same) fs.mkdirSync(path.join(dir, "SAMPLE"));
    expect(yield* ask(path.join(dir, "Sample"), path.join(dir, "SAMPLE"))).toBe(same);
    // Only one made: the same folder where the drive ignores case, else two.
    fs.mkdirSync(path.join(dir, "Only"));
    expect(yield* ask(path.join(dir, "Only"), path.join(dir, "ONLY"))).toBe(
      fs.existsSync(path.join(dir, "ONLY")),
    );
    // Spellings that differ above the last folder: the folder they differ
    // in is judged, whatever the last one is.
    expect(yield* ask(path.join(dir, "Only", "Rock"), path.join(dir, "ONLY", "Rock"))).toBe(
      fs.existsSync(path.join(dir, "ONLY")),
    );
    // Spellings that don't differ say nothing.
    expect(yield* ask(path.join(dir, "Sample"), path.join(dir, "Sample"))).toBe(false);
    fs.rmSync(dir, { recursive: true });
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

it("foldsCase judges each folder the spellings differ in on its own drive", () =>
  withDrive(
    // Home ignores case; `Code` in it is a link to a volume that doesn't.
    folder(1, 1, true, {
      Code: folder(2, 10, false, { Music: folder(2, 11, false) }),
      Mnt: folder(1, 2, true, { Data: folder(3, 20, true, { Held: folder(3, 21, true) }) }),
    }),
    async (at) => {
      // `Code` is one folder spelled two ways; `Rock` in it, on a drive that
      // tells the cases apart, is two.
      expect(await fileOps.foldsCase(at("Code", "Rock"), at("code", "rock"))).toBe(false);
      // Both folds hold: the one drive ignores case all the way down.
      expect(await fileOps.foldsCase(at("Mnt", "Data", "New"), at("mnt", "data", "new"))).toBe(
        true,
      );
    },
  ));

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

it("foldsCase says false, not an error, for a folder it can't list", () =>
  withDrive(
    folder(1, 1, true, { Shut: folder(3, 20, true, { Held: folder(3, 21, true) }) }),
    async (at) => {
      expect(await fileOps.foldsCase(at("Shut", "A"), at("Shut", "a"))).toBe(false);
    },
    "Shut",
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

it("foldsCase never judges a network path's server and share names, only the folders after them", async () => {
  const win = path.win32;
  await withDrive(
    folder(1, 1, true, {
      server: folder(2, 10, false, {
        share: folder(2, 11, false, { Data: folder(2, 12, false) }),
      }),
    }),
    async () => {
      expect(
        await fileOps.foldsCase("\\\\server\\share\\Data", "\\\\SERVER\\SHARE\\Data", win),
      ).toBe(true);
      expect(
        await fileOps.foldsCase(
          "\\\\server\\share\\Data\\Rock",
          "\\\\SERVER\\Share\\Data\\rock",
          win,
        ),
      ).toBe(false);
    },
    "",
    win,
  );
});

// A drive that left: the folder above its mount point is another drive's, and
// is never asked in its place.
it("foldsCase asks whether a drive left, so a missing mount point is offline, not another drive's answer", async () => {
  const asked: string[] = [];
  const files = makeFiles(undefined, undefined, (p) => {
    asked.push(p);
    return Effect.succeed(true);
  });
  await withDrive(folder(1, 1, true, { Volumes: folder(1, 2, true) }), async (at) => {
    const r = await Effect.runPromise(
      Effect.flip(files.foldsCase(at("Volumes", "Ext", "Show"), at("Volumes", "Ext", "SHOW"))),
    );
    expect(isOffline(r)).toBe(true);
    expect(asked.length).toBeGreaterThan(0);
  });
});

// The guard hears from a long hash as it reads, so one on a slow
// share never runs out while bytes keep coming.
it.effect("a hash tells the guard it still answers as it reads", () =>
  Effect.gen(function* () {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-files-")), "big.bin");
    fs.writeFileSync(file, Buffer.alloc(1024 * 1024, 1));
    let heard = 0;
    const counting: Guard = (_p, f) =>
      Effect.tryPromise({ try: () => f(() => void heard++), catch: (e) => e });
    yield* makeFiles(counting).hash(file);
    expect(heard).toBeGreaterThan(1);
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }),
);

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
