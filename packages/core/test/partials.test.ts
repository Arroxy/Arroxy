import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { Deferred, Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { ytdlp } from "@arroxy/engine-ytdlp/ytdlp";
import {
  dataFolderFiles,
  fileOps,
  type Files,
  type Flushed,
  LostBytes,
  makeFiles,
  Offline,
} from "../src/files.ts";
import { fetchInto, settlesIn, type Wrote } from "../src/partials.ts";

// A work folder as yt-dlp fills it, fetching one whole file (137), one
// stream in pieces (hls) and a sound (140).
const setup = (connections = 1, cut: Array<number> = [], data: { direct?: true } = {}) => {
  let folder = fs.mkdtempSync(path.join(os.tmpdir(), "partials-"));
  const marks = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "data-")), "failed-writes");
  let core = { fetchInto, settlesIn };
  const at = (f: string) => path.join(folder, f);
  const put = (files: { readonly [f: string]: string }) => {
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(at(f), text);
  };
  // What is there but the module's own note.
  const there = () =>
    Object.fromEntries(
      fs
        .readdirSync(folder)
        .filter((f) => !f.startsWith("."))
        .map((f) => [f, fs.readFileSync(at(f), "utf8")]),
    );
  const fetch = <A>(
    body: Effect.Effect<A, "refused" | "disk" | "unsafe">,
    files: Files = dataFolderFiles,
    picks: ReadonlyArray<string> = ["137", "hls", "140"],
    wrote: () => ReadonlyArray<Wrote> = () => [],
  ) =>
    core.fetchInto(
      {
        wrote,
        files,
        folder,
        marks,
        name: "fetch",
        leaves: ytdlp.leaves({
          data,
          picks: picks.map((format) => ({ format, parts: [] })),
          connections,
        }),
        unsafe: () => "unsafe" as const,
        atSite: (e) => e === "refused",
        cutBack: (bytes) => Effect.sync(() => cut.push(bytes)),
        fetched: Effect.void,
        waiting: (wait) => wait,
        settled: Effect.void,
      },
      body,
    );
  // What the next fetch finds.
  const nextOn = (files?: Files) => Effect.suspend(() => fetch(Effect.sync(there), files));
  const next = nextOn();
  // Its drive comes back at another path, first for a fetch of other files.
  const backElsewhere = Effect.suspend(() => {
    const to = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "back-")), path.basename(folder));
    fs.renameSync(folder, to);
    folder = to;
    return fetch(Effect.void, dataFolderFiles, ["140"]);
  });
  // Its folder reached by another path from now on, through a link.
  const throughLink = Effect.sync(() => {
    const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "link-")), path.basename(folder));
    fs.symlinkSync(folder, link, "junction");
    folder = link;
  });
  // A fetch that writes what `files` says, then runs until it is stopped or
  // `until` ends it.
  const running = (
    files: { readonly [f: string]: string },
    on?: Files,
    until: Effect.Effect<void, "refused" | "disk"> = Effect.never,
  ) =>
    Effect.gen(function* () {
      const written = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        fetch(
          Effect.gen(function* () {
            put(files);
            yield* Deferred.succeed(written, undefined);
            return yield* until;
          }),
          on,
        ),
      );
      yield* Deferred.await(written);
      return fiber;
    });
  // The stream's pieces `from` to `to` joined, as yt-dlp leaves it then.
  const joined = (text: string, to: number, from: number) => {
    put({ "hls.mp4.part": text, "hls.mp4.ytdl": ytdl(to) });
    for (let i = from; i <= to; i++)
      for (const end of ["", ".part"])
        fs.rmSync(at(`hls.mp4.part-Frag${i}${end}`), { force: true });
  };
  // Whether the drive still takes what a fetch left here, as Tasks asks it.
  const saves = () => core.settlesIn(path.basename(folder));
  // A core started anew, which remembers nothing.
  const restart = Effect.promise(async () => {
    vi.resetModules();
    core = await import("../src/partials.ts");
  });
  // As a full data folder or a power cut leaves a mark's file.
  const cutMarks = Effect.sync(() => {
    for (const f of fs.readdirSync(marks)) fs.truncateSync(path.join(marks, f));
  });
  // As a fetch leaves whose drive never answered a flush.
  const unanswered = Effect.sync(() => {
    fs.mkdirSync(marks, { recursive: true });
    fs.writeFileSync(path.join(marks, `${path.basename(folder)}.fetch`), "unknown");
  });
  // One started after a crash, which left no mark of the fetch it cut off.
  const afterCrash = Effect.andThen(
    Effect.sync(() => fs.rmSync(marks, { recursive: true, force: true })),
    restart,
  );
  // A file its downloader gives another name, in place of one there.
  const named = (from: string, to: string) => fs.renameSync(at(from), at(to));
  return {
    at,
    fetch,
    put,
    named,
    joined,
    running,
    next,
    nextOn,
    backElsewhere,
    throughLink,
    saves,
    restart,
    cutMarks,
    unanswered,
    afterCrash,
  };
};
// The file service, saying each time a running fetch's note was made.
const notedOn = (noted: Queue.Queue<void>, listed?: Queue.Queue<void>): Files => ({
  ...dataFolderFiles,
  readdir: (dir) =>
    Effect.tap(dataFolderFiles.readdir(dir), () =>
      listed === undefined ? Effect.void : Queue.offer(listed, undefined),
    ),
  rename: (from, to) =>
    Effect.andThen(
      dataFolderFiles.rename(from, to),
      from.endsWith(".running") ? Queue.offer(noted, undefined) : Effect.void,
    ),
});
const zeros = (n: number) => "\0".repeat(n);
const ytdl = (index: number) =>
  JSON.stringify({ downloader: { current_fragment: { index }, extra_state: {} } });

describe("what a stopped fetch left", () => {
  it.effect("after a power cut, the next fetch goes on from what the disk was known to hold", () =>
    Effect.gen(function* () {
      const t = setup();
      // The third piece of an earlier run, which this one starts over.
      yield* Fiber.interrupt(
        yield* t.running({
          "hls.mp4.part-Frag3.part": "t",
          "hls.mp4.part": "",
          "hls.mp4.ytdl": ytdl(0),
        }),
      );
      const noted = yield* Queue.unbounded<void>();
      let power = true;
      let held = false; // as by a virus scanner
      const files: Files = {
        ...notedOn(noted),
        readdir: (dir) => (power ? dataFolderFiles.readdir(dir) : Effect.fail("off")),
        write: (file, text) => (power ? dataFolderFiles.write(file, text) : Effect.fail("off")),
        sync: (file) =>
          held && file.endsWith("137.mp4.part")
            ? Effect.succeed("refused")
            : dataFolderFiles.sync(file),
      };
      const fetching = yield* t.running(
        {
          "sizes.json": `{"137":9000}`,
          "137.mp4.part": "film",
          "hls.mp4.part": "onetwo",
          "hls.mp4.ytdl": ytdl(2),
          "hls.mp4.part-Frag3.part": "th",
        },
        files,
      );
      for (const film of ["film g", "film go"]) {
        yield* TestClock.adjust("4 seconds");
        yield* Queue.take(noted);
        t.put({ "137.mp4.part": film, "sizes.json": film });
      }
      yield* TestClock.adjust("4 seconds");
      yield* Queue.take(noted);
      held = true;
      t.put({ "137.mp4.part": "film goes on", "sizes.json": `{"137":9000,"140":50}` });
      t.joined("onetwothree", 3, 3);
      yield* TestClock.adjust("4 seconds");
      yield* Queue.take(noted);
      power = false;
      yield* Fiber.interrupt(fetching);
      // As Windows showed them after a cut: longer than noted, the rest
      // zeros, yt-dlp's own notes zeros whole, a finished file never flushed.
      t.put({
        "sizes.json": zeros(21),
        "137.mp4.part": `film${zeros(5000)}`,
        "hls.mp4.part": `onetwo${zeros(9)}`,
        "hls.mp4.ytdl": zeros(70),
        "hls.mp4.part-Frag3.part": zeros(4),
        "140.m4a": zeros(300),
      });
      expect(yield* t.next).toEqual({
        "sizes.json": `{"137":9000,"140":50}`,
        "137.mp4.part": "film",
        "hls.mp4.part": "onetwo",
        "hls.mp4.ytdl": ytdl(2),
      });
    }),
  );

  it.effect("after a pause, the next fetch goes on from every byte of a file and a stream", () =>
    Effect.gen(function* () {
      const t = setup();
      const left = {
        "sizes.json": `{"137":9000}`,
        "137.mp4.part": "film",
        "140.m4a": "sound",
        "hls.mp4.part": "onetwo",
        "hls.mp4.ytdl": ytdl(2),
        "hls.mp4.part-Frag3.part": "th",
      };
      yield* Fiber.interrupt(yield* t.running(left));
      expect(yield* t.next).toEqual(left);
    }),
  );

  // Over several connections some piece nearly always waits for an earlier
  // one, and a piece given up closes the file under the others, so yt-dlp
  // numbers the next join though its bytes never arrived (yt-dlp 2026.12.12,
  // downloader/fragment.py).
  it.effect(
    "a stream over several connections goes on from the last join a later one proved, with the pieces that wait",
    () =>
      Effect.gen(function* () {
        const t = setup(3);
        const noted = yield* Queue.unbounded<void>();
        const listed = yield* Queue.unbounded<void>();
        const saved = Effect.andThen(TestClock.adjust("4 seconds"), Queue.take(noted));
        const fetching = yield* t.running(
          {
            "sizes.json": `{"137":9000}`,
            "hls.mp4.part": "",
            "hls.mp4.ytdl": ytdl(0),
            "hls.mp4.part-Frag1.part": "on",
            "hls.mp4.part-Frag2.part": "t",
            "hls.mp4.part-Frag3": "three",
          },
          notedOn(noted, listed),
        );
        yield* saved;
        t.joined("onetwothree", 3, 1);
        // The fifth is there only between two saves.
        t.put({ "hls.mp4.part-Frag4.part": "fo" });
        yield* saved;
        t.put({ "hls.mp4.part-Frag5": "five" });
        yield* Queue.clear(listed);
        for (let i = 0; i < 2; i++) {
          yield* TestClock.adjust("1 second");
          yield* Queue.take(listed);
        }
        t.joined("onetwothreefourfive", 5, 4);
        t.put({ "hls.mp4.part-Frag6.part": "s", "hls.mp4.part-Frag7": "seven" });
        yield* saved;
        // The sixth joined, the seventh only numbered.
        t.joined("onetwothreefourfivesix", 7, 6);
        t.put({ "hls.mp4.part-Frag8": "eight" });
        yield* Fiber.interrupt(fetching);
        expect(yield* t.next).toEqual({
          "sizes.json": `{"137":9000}`,
          "hls.mp4.part": "onetwothreefourfive",
          "hls.mp4.ytdl": ytdl(5),
          "hls.mp4.part-Frag8": "eight",
        });
      }),
  );

  // On a full disk yt-dlp numbers the join it couldn't write, deletes its
  // piece and ends; after a refusal every join it numbered is there.
  it.effect(
    "a stream over one connection goes on from its last piece after a refusal, and from before a join a full disk may have cut short",
    () =>
      Effect.gen(function* () {
        const failing = (how: "refused" | "disk", inPiece5 = false) =>
          Effect.gen(function* () {
            const t = setup();
            // An earlier run's, over several connections: no sign that this
            // one went on past piece 3.
            t.put({ "hls.mp4.part-Frag4.part": "fo" });
            const noted = yield* Queue.unbounded<void>();
            const end = yield* Deferred.make<never, "refused" | "disk">();
            const fetching = yield* t.running(
              { "sizes.json": "{}", "hls.mp4.part": "onetwo", "hls.mp4.ytdl": ytdl(2) },
              notedOn(noted),
              Deferred.await(end),
            );
            yield* TestClock.adjust("4 seconds");
            yield* Queue.take(noted);
            t.joined("onetwoth", 3, 3);
            // Even when a save sees that join before the run ends.
            yield* TestClock.adjust("4 seconds");
            yield* Queue.take(noted);
            if (inPiece5) {
              t.joined("onetwothfour", 4, 4);
              t.put({ "hls.mp4.part-Frag5.part": "fi" });
            }
            yield* Deferred.fail(end, how);
            yield* Fiber.await(fetching);
            return yield* t.next;
          });
        expect(yield* failing("refused")).toMatchObject({
          "hls.mp4.part": "onetwoth",
          "hls.mp4.ytdl": ytdl(3),
        });
        expect(yield* failing("disk")).toMatchObject({
          "hls.mp4.part": "onetwo",
          "hls.mp4.ytdl": ytdl(2),
        });
        // The write that failed was the fifth piece's own, begun once the fourth was joined.
        expect(yield* failing("disk", true)).toEqual({
          "sizes.json": "{}",
          "hls.mp4.part": "onetwothfour",
          "hls.mp4.ytdl": ytdl(4),
        });
      }),
  );

  // On a slow site a piece takes longer than the seconds between two saves.
  it.effect("a stream stopped by a power cut in each of its pieces still gets further", () =>
    Effect.gen(function* () {
      const t = setup();
      const pieces = ["", "one", "two", "three"];
      for (let n = 1; n <= 3; n++) {
        const text = pieces.slice(0, n).join("");
        const noted = yield* Queue.unbounded<void>();
        let power = true;
        const files: Files = {
          ...notedOn(noted),
          readdir: (dir) => (power ? dataFolderFiles.readdir(dir) : Effect.fail("off")),
        };
        const fetching = yield* t.running(
          {
            "hls.mp4.part": text,
            "hls.mp4.ytdl": ytdl(n - 1),
            [`hls.mp4.part-Frag${n}.part`]: "",
            // Another each time, so every save makes a note.
            "sizes.json": String(n),
          },
          files,
        );
        t.joined(`${text}${pieces[n]}`, n, n);
        t.put({ [`hls.mp4.part-Frag${n + 1}.part`]: "" });
        yield* TestClock.adjust("4 seconds");
        yield* Queue.take(noted);
        power = false;
        yield* Fiber.interrupt(fetching);
        expect(yield* t.next).toEqual({
          "hls.mp4.part": `${text}${pieces[n]}`,
          "hls.mp4.ytdl": ytdl(n),
          "sizes.json": String(n),
        });
      }
    }),
  );

  // A run whose saves see its file as each of `film`, and which leaves it as
  // `last`, ending as `how` says (`gone`: a write fails as the drive goes away,
  // and it comes back elsewhere, for a new core or not; or a pause comes before
  // the tool tells of it); then what the next one finds.  An earlier run was paused at
  // the first letter of `film`.
  const after = (
    how:
      | "refused"
      | "disk"
      | "success"
      | "paused"
      | "crashed"
      | "gone"
      | "gone, core too"
      | "gone, then paused",
    film: ReadonlyArray<string>,
    on: Files = dataFolderFiles,
    last = film.at(-1)!,
  ) =>
    Effect.gen(function* () {
      const cut: Array<number> = [];
      const t = setup(1, cut);
      const noted = yield* Queue.unbounded<void>();
      const end = yield* Deferred.make<void, "refused" | "disk">();
      let alive = true;
      const files: Files = {
        ...on,
        readdir: (dir) => (alive ? on.readdir(dir) : Effect.fail("crashed")),
        write: (file, text) => (alive ? on.write(file, text) : Effect.fail("crashed")),
        rename: notedOn(noted).rename,
        sync: (file) => Effect.tapError(on.sync(file), () => Queue.offer(noted, undefined)),
      };
      yield* Fiber.interrupt(yield* t.running({ "137.mp4.part": film[0]![0]! }));
      const fetching = yield* t.running(
        { "sizes.json": "0", "137.mp4.part": film[0]!, "hls.mp4.part-Frag1.part": "on" },
        files,
        Deferred.await(end),
      );
      for (const [i, text] of film.entries()) {
        t.put({ "137.mp4.part": text, "sizes.json": String(i) });
        yield* TestClock.adjust("4 seconds");
        yield* Queue.take(noted);
      }
      t.put({ "137.mp4.part": last });
      alive = how !== "crashed" && !how.startsWith("gone");
      if (how === "paused" || how === "crashed" || how === "gone, then paused")
        yield* Fiber.interrupt(fetching);
      else if (how === "success") yield* Deferred.succeed(end, undefined);
      else yield* Deferred.fail(end, how === "refused" ? how : "disk");
      const { _tag } = yield* Fiber.await(fetching);
      if (how === "crashed") yield* t.afterCrash;
      if (how === "gone, core too") yield* t.restart;
      if (how.startsWith("gone")) yield* t.backElsewhere;
      return { _tag, cut, left: yield* t.next };
    });
  // The third holds the failed write's stretch, the fourth has it twice, and
  // the tool goes on to another file.
  const failed = ["one", "onetwo", "onetwoth", "onetwothree", "onetwothree"];
  const all = { "137.mp4.part": "onetwothree", "hls.mp4.part-Frag1.part": "on" };
  const kept = { "sizes.json": "4", "137.mp4.part": "onetwo" };

  // Bug: a drive that had been full refused yt-dlp's next write but kept its
  // bytes, so yt-dlp wrote them again as it ended (FAT and exFAT on macOS
  // 27.0).  The next fetch went on from that length, and the download
  // finished with a stretch twice inside.
  it.effect(
    "a file goes on from every byte after a refusal, and after a failed write only from what was right before it",
    () =>
      Effect.gen(function* () {
        expect((yield* after("refused", failed)).left).toMatchObject(all);
        // The cut's bytes are told, since a full drive needs them again.
        expect(yield* after("disk", failed)).toMatchObject({ cut: [7], left: kept });
        // A full drive takes no new file until something on it is cut.
        let room = false;
        const full: Files = {
          ...dataFolderFiles,
          write: (file, data) =>
            room || !file.endsWith(".failed")
              ? dataFolderFiles.write(file, data)
              : Effect.fail("full"),
          truncate: (...of) => {
            room = true;
            return dataFolderFiles.truncate(...of);
          },
        };
        expect((yield* after("disk", failed, full)).left).toEqual(kept);
        // A share that can't flush: nothing it took is sure once a write failed,
        // though it was away when that was to be noted.
        const unable: Files = {
          ...dataFolderFiles,
          sync: (file) => Effect.as(dataFolderFiles.sync(file), "unable" as const),
        };
        expect((yield* after("crashed", failed, unable)).left).toEqual(kept);
        expect((yield* after("gone, then paused", failed)).left).toEqual(kept);
        for (const how of ["disk", "gone", "gone, core too", "gone, then paused"] as const)
          expect((yield* after(how, failed, unable)).left).toEqual({ "sizes.json": "4" });
        // Its tool started it over since the last save, past what was right.
        const over = yield* after("disk", ["one", "onetwo", "onetwoth"], dataFolderFiles, "wxyz");
        expect(over.left).toEqual({ "sizes.json": "2" });
      }),
  );

  it.effect(
    "a drive gone before it answered a flush is asked once it is back, by a new core too, whether what an earlier run left still counts",
    () =>
      Effect.gen(function* () {
        // `held`: the drive stays, but another program holds the note as the
        // drive is asked, then and once at the next fetch.
        const goneAtOnce = (
          flushed: Flushed,
          how: "gone" | "gone, core too" | "gone, mark cut" | "held",
        ) =>
          Effect.gen(function* () {
            const t = setup();
            let holds = 0;
            const heldTwice = yield* Deferred.make<void>();
            const back: Files = {
              ...dataFolderFiles,
              sync: (file) =>
                file.includes(".kept.") && holds-- > 0
                  ? Effect.as(
                      holds === 0 ? Deferred.succeed(heldTwice, undefined) : Effect.void,
                      "refused" as const,
                    )
                  : Effect.as(dataFolderFiles.sync(file), flushed),
            };
            yield* Fiber.interrupt(yield* t.running({ "137.mp4.part": "one" }, back));
            let there = true;
            const end = yield* Deferred.make<never, "disk">();
            const fetching = yield* t.running(
              { "137.mp4.part": "onetwo" },
              { ...back, readdir: (dir) => (there ? back.readdir(dir) : Effect.fail("gone")) },
              Deferred.await(end),
            );
            there = how === "held";
            if (how === "held") holds = 2;
            yield* Deferred.fail(end, "disk");
            yield* Fiber.await(fetching);
            if (how === "gone, mark cut") yield* t.cutMarks;
            if (how === "gone, core too" || how === "gone, mark cut") yield* t.restart;
            const next = yield* Effect.forkChild(t.nextOn(back));
            if (how === "held") {
              yield* Deferred.await(heldTwice);
              yield* TestClock.adjust("500 millis");
            }
            const left = yield* Fiber.join(next);
            // And what a fetch gets from then on counts again.
            yield* Fiber.interrupt(yield* t.running({ "137.mp4.part": "onetwothree" }, back));
            expect(yield* t.nextOn(back)).toEqual({ "137.mp4.part": "onetwothree" });
            return left;
          });
        for (const how of ["gone", "gone, core too", "gone, mark cut", "held"] as const) {
          expect(yield* goneAtOnce("unable", how)).toEqual({});
          expect(yield* goneAtOnce("flushed", how)).toEqual({ "137.mp4.part": "one" });
        }
      }),
  );

  it.effect(
    "a drive that can't flush, gone for a moment while a download runs, isn't trusted after a pause, and one only slow at the pause is",
    () =>
      Effect.gen(function* () {
        const pausedOn = (
          how: "gone" | "slow",
          flushed: Flushed = "unable",
          film = ["on", "one", "onet", "onetw"],
        ) =>
          Effect.gen(function* () {
            const t = setup();
            const noted = yield* Queue.unbounded<void>();
            const asked = yield* Queue.unbounded<void>();
            let there = true;
            let slow = false;
            const on = notedOn(noted);
            const files: Files = {
              ...on,
              readdir: (dir) =>
                there
                  ? on.readdir(dir)
                  : Effect.andThen(
                      Queue.offer(asked, undefined),
                      Effect.fail(Object.assign(new Error("gone"), { code: "EIO" })),
                    ),
              sync: (file) =>
                slow
                  ? Effect.andThen(Queue.offer(asked, undefined), Effect.never)
                  : Effect.as(on.sync(file), flushed),
            };
            const fetching = yield* t.running({ "137.mp4.part": "o" }, files);
            if (how === "gone") {
              there = false;
              yield* TestClock.adjust("4 seconds");
              yield* Queue.take(asked);
              there = true;
            }
            for (const [i, text] of film.entries()) {
              t.put({ "137.mp4.part": text, "sizes.json": String(i) });
              // The save that met the missing drive may still be making its mark.
              yield* Effect.raceFirst(
                Queue.take(noted),
                Effect.forever(TestClock.adjust("4 seconds")),
              );
            }
            slow = how === "slow";
            const pausing = yield* Effect.forkChild(Fiber.interrupt(fetching));
            if (slow) {
              yield* Queue.take(asked);
              yield* TestClock.adjust("5 seconds");
            }
            yield* Fiber.join(pausing);
            // Else the next fetch would wait for that flush.
            if (slow) yield* t.restart;
            return yield* t.next;
          });
        expect(yield* pausedOn("gone")).toEqual({ "sizes.json": "3" });
        expect(yield* pausedOn("gone", "unable", [])).toEqual({});
        expect(yield* pausedOn("gone", "flushed")).toMatchObject({ "137.mp4.part": "onetw" });
        expect(yield* pausedOn("slow")).toMatchObject({ "137.mp4.part": "one" });
      }),
  );

  // Bug: the pause gave up the flush of a finished file, which nothing vouched
  // for then, so the next fetch deleted it and fetched it all again.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["it is all there is", { "137.mp4": "whole" }, false],
    ["the sound is still fetched", { "137.mp4": "whole", "140.m4a.part": "so" }, false],
    ["its folder is reached through a link then", { "137.mp4": "whole" }, true],
  ] as const)(
    "a finished file paused while its slow drive still takes it is not fetched again: Resume waits for it, when %s",
    ([, files, linked]) =>
      Effect.gen(function* () {
        const t = setup();
        const taken = yield* Deferred.make<void>();
        const flushing = yield* Deferred.make<void>();
        const slow: Files = {
          ...dataFolderFiles,
          sync: (file) =>
            file.endsWith("137.mp4")
              ? Deferred.succeed(flushing, undefined).pipe(
                  Effect.andThen(Deferred.await(taken)),
                  Effect.andThen(dataFolderFiles.sync(file)),
                )
              : dataFolderFiles.sync(file),
        };
        const rest = "140.m4a.part" in files ? Effect.never : Effect.void;
        const fetching = yield* t.running(files, slow, rest);
        yield* TestClock.adjust("4 seconds");
        yield* Deferred.await(flushing);
        // The pause asks the folder for its room before it begins its wait.
        yield* Effect.raceFirst(
          Fiber.interrupt(fetching),
          Effect.forever(TestClock.adjust("5 seconds")),
        );
        if (linked) yield* t.throughLink;
        let begun = false;
        const placed = yield* Deferred.make<void>();
        const looks: Files = {
          ...slow,
          realpath: (at) => Effect.tap(slow.realpath(at), Deferred.succeed(placed, undefined)),
          read: (file) => {
            begun = true;
            return Effect.andThen(Deferred.succeed(placed, undefined), slow.read(file));
          },
        };
        const next = yield* Effect.forkChild(t.nextOn(looks));
        yield* Deferred.await(placed);
        for (let i = 0; i < 20; i++) yield* Effect.yieldNow;
        expect([begun, t.saves()]).toEqual([false, true]);
        yield* Deferred.succeed(taken, undefined);
        expect(yield* Fiber.join(next)).toEqual(files);
      }),
  );

  // Bug: once cut back, a file was as short as one its tool had started over.
  it.effect("after a crash, a file cut back stays while another program holds the next one", () =>
    Effect.gen(function* () {
      const t = setup();
      const noted = yield* Queue.unbounded<void>();
      let alive = true;
      const films = (text: string) => ({
        "137.mp4.part": text,
        "140.m4a.part": text,
        "sizes.json": text,
      });
      const on = notedOn(noted);
      const fetching = yield* t.running(films("a"), {
        ...on,
        readdir: (dir) => (alive ? on.readdir(dir) : Effect.fail("crashed")),
        write: (file, text) => (alive ? on.write(file, text) : Effect.fail("crashed")),
      });
      for (const text of ["a", "ab", "abc", "abcd"]) {
        t.put(films(text));
        yield* TestClock.adjust("4 seconds");
        yield* Queue.take(noted);
      }
      alive = false;
      yield* Fiber.interrupt(fetching);
      const refused = yield* Deferred.make<void>();
      let held = true;
      const again = yield* Effect.forkChild(
        t.running(
          {},
          {
            ...dataFolderFiles,
            truncate: (file, size) =>
              file.endsWith("140.m4a.part") && held
                ? Effect.andThen(
                    Effect.andThen(
                      Effect.sync(() => (held = false)),
                      Deferred.succeed(refused, undefined),
                    ),
                    Effect.fail(Object.assign(new Error("held"), { code: "EBUSY" })),
                  )
                : dataFolderFiles.truncate(file, size),
          },
        ),
      );
      yield* Deferred.await(refused);
      yield* TestClock.adjust("500 millis");
      yield* Fiber.interrupt(yield* Fiber.join(again));
      expect(yield* t.next).toMatchObject({ "137.mp4.part": "ab", "140.m4a.part": "ab" });
    }),
  );

  it.effect(
    "a pause with no room left goes on only from what was right before a failed write",
    () =>
      Effect.gen(function* () {
        expect((yield* after("paused", failed)).left).toMatchObject(all);
        const noRoom: Files = { ...dataFolderFiles, room: () => Effect.succeed(5) };
        expect((yield* after("paused", failed, noRoom)).left).toEqual(kept);
      }),
  );

  // Linux tells of the bytes a drive lost once: the next flush passes.
  it.effect("a download whose drive lost bytes fails, and goes on from before them", () =>
    Effect.gen(function* () {
      const losing = (error: unknown): Files => {
        let flushes = 0;
        return {
          ...dataFolderFiles,
          sync: (file) =>
            file.endsWith("137.mp4.part") && ++flushes === 4
              ? Effect.fail(error)
              : dataFolderFiles.sync(file),
        };
      };
      const film = ["ab", "abc", "abcd", "abcde"];
      expect(yield* after("success", film, losing("lost"))).toMatchObject({
        _tag: "Failure",
        left: { "sizes.json": "3", "137.mp4.part": "ab" },
      });
      // Not when the file only got its finished name meanwhile.
      const named = Object.assign(new Error("gone"), { code: "ENOENT" });
      expect(yield* after("success", film, losing(named))).toMatchObject({
        _tag: "Success",
        left: { "137.mp4.part": "abcde" },
      });
    }),
  );

  // Bug: on Linux a tool writes on, told of no error, into the file it has open
  // on a drive that was pulled out, and gives its finished name to the shorter
  // file on the drive as it came back: it counted as whole.
  it.effect(
    "a download whose drive was pulled out and put back while it ran is never finished: the next keeps what was finished before, goes on from what the drive is known to have of a file a link leads straight to, and begins again one its downloader may have rewritten",
    () =>
      Effect.gen(function* () {
        const pulled = (
          how: "ends well" | "fails" | "is paused" | "ends well before it is back",
          data: { direct?: true },
        ) =>
          Effect.gen(function* () {
            const t = setup(1, [], data);
            const noted = yield* Queue.unbounded<void>();
            let mount = 1;
            let there = true;
            const seen = notedOn(noted);
            const gone = (p: string) => Effect.fail(new Offline({ path: p }));
            const files: Files = {
              ...seen,
              readdir: (dir) => (there ? seen.readdir(dir) : gone(dir)),
              stat: (p) =>
                !there
                  ? gone(p)
                  : Effect.map(dataFolderFiles.stat(p), (st) =>
                      st === undefined ? st : { ...st, dev: mount, id: `${mount}:${st.ino}` },
                    ),
            };
            const end = yield* Deferred.make<void, "disk">();
            const fetching = yield* t.running(
              {
                "sizes.json": "f",
                "140.m4a": "sound",
                "137.mp4.part": "f",
                "hls.mp4.part": "onetwo",
                "hls.mp4.ytdl": ytdl(2),
                "hls.mp4.part-Frag3.part": "th",
              },
              files,
              Deferred.await(end),
            );
            for (const film of ["fi", "fil", "film"]) {
              yield* TestClock.adjust("4 seconds");
              yield* Queue.take(noted);
              t.put({ "137.mp4.part": film, "sizes.json": film });
            }
            yield* TestClock.adjust("4 seconds");
            yield* Queue.take(noted);
            mount = 2;
            there = how !== "ends well before it is back";
            t.put({ "sizes.json": "{}" });
            t.named("137.mp4.part", "137.mp4");
            t.named("hls.mp4.part", "hls.mp4");
            fs.rmSync(t.at("hls.mp4.ytdl"));
            if (how === "is paused") {
              // Longer than a save takes to come, and to note a file as whole.
              yield* TestClock.adjust("8 seconds");
              yield* Fiber.interrupt(fetching);
            } else {
              yield* how === "fails"
                ? Deferred.fail(end, "disk")
                : Deferred.succeed(end, undefined);
              expect((yield* Fiber.await(fetching))._tag).toBe("Failure");
            }
            there = true;
            return yield* t.nextOn(files);
          });
        for (const how of [
          "ends well",
          "fails",
          "is paused",
          "ends well before it is back",
        ] as const) {
          const left = { "sizes.json": "film", "140.m4a": "sound" };
          expect(yield* pulled(how, {})).toEqual(left);
          expect(yield* pulled(how, { direct: true })).toMatchObject({
            ...left,
            "137.mp4.part": "fi",
          });
        }
      }),
  );

  it.effect(
    "a finished file shorter than its tool wrote it fails its download and is fetched again, one of any other length is taken as it is, and a drive silent at the last flush is waited for",
    () =>
      Effect.gen(function* () {
        const ending = (bytes: number | undefined, files: Files = dataFolderFiles) =>
          Effect.gen(function* () {
            const t = setup();
            const wrote = [{ path: t.at("137.mp4"), ...(bytes === undefined ? {} : { bytes }) }];
            const body = Effect.sync(() => t.put({ "137.mp4": "film" }));
            const exit = yield* Effect.exit(t.fetch(body, files, ["137"], () => wrote));
            return [exit._tag, yield* t.next];
          });
        expect(yield* ending(5)).toEqual(["Failure", {}]);
        // Nor when a save met it under its finished name before.
        const t = setup();
        const noted = yield* Queue.unbounded<void>();
        const end = yield* Deferred.make<void>();
        const wrote = [{ path: t.at("137.mp4"), bytes: 5 }];
        const body = Effect.andThen(
          Effect.sync(() => t.put({ "137.mp4": "film" })),
          Deferred.await(end),
        );
        const fetching = yield* Effect.forkChild(
          t.fetch(body, notedOn(noted), ["137"], () => wrote),
        );
        yield* Queue.take(noted).pipe(
          Effect.raceFirst(Effect.forever(TestClock.adjust("4 seconds"))),
        );
        yield* Deferred.succeed(end, undefined);
        expect((yield* Fiber.await(fetching))._tag).toBe("Failure");
        expect(yield* t.next).toEqual({});
        const whole = ["Success", { "137.mp4": "film" }];
        for (const bytes of [4, 3, undefined]) expect(yield* ending(bytes)).toEqual(whole);
        let silent = 2;
        const files: Files = {
          ...dataFolderFiles,
          askAgain: () => (e) => Effect.succeed(e instanceof Offline),
          stat: (p) =>
            p.endsWith("137.mp4") && silent-- > 0
              ? Effect.fail(new Offline({ path: p }))
              : dataFolderFiles.stat(p),
        };
        expect(yield* ending(4, files)).toEqual(whole);
      }),
  );

  // Bug: the last flush was given up on, and the file counted as whole.
  it.effect("a download whose drive says after minutes that it couldn't write a file fails", () =>
    Effect.gen(function* () {
      const t = setup();
      let flushes = 0;
      const files: Files = {
        ...dataFolderFiles,
        askAgain: () => (e) => Effect.succeed(e instanceof Offline),
        sync: (file) =>
          !file.endsWith("137.mp4")
            ? dataFolderFiles.sync(file)
            : Effect.fail(
                ++flushes === 1
                  ? new Offline({ path: file })
                  : Object.assign(new Error("EIO: i/o error, fsync"), { code: "EIO" }),
              ),
      };
      const fetching = yield* t.running({ "137.mp4": "film" }, files, Effect.void);
      expect((yield* Fiber.await(fetching))._tag).toBe("Failure");
      expect(yield* t.next).toEqual({});
    }),
  );

  // A lost file fails each flush of it, so what no fetch cuts or removes
  // would fail them all.
  it.effect(
    "bytes a drive lost before a fetch began fail that one at most: the next goes on without the file, and with all the others",
    () =>
      Effect.gen(function* () {
        const { sync } = fileOps;
        const losingOnce = (name: string) => {
          let lost = false;
          fileOps.sync = async (file) => {
            if (lost || !file.endsWith(name)) return sync(file);
            lost = true;
            const { dev, ino } = fs.statSync(file, { bigint: true });
            throw new LostBytes(new Error("EIO"), `${dev}:${ino}`);
          };
        };
        yield* Effect.gen(function* () {
          const older = setup();
          older.put({ "137.mp4": "film", "140.m4a.part": "sound" });
          losingOnce("137.mp4");
          const files = makeFiles();
          expect((yield* Effect.exit(older.nextOn(files)))._tag).toBe("Failure");
          expect(yield* older.nextOn(files)).toEqual({ "140.m4a.part": "sound" });

          const unanswered = setup();
          yield* Fiber.interrupt(yield* unanswered.running({ "137.mp4": "film" }, files));
          yield* unanswered.unanswered;
          losingOnce(".kept.fetch.json");
          expect(yield* unanswered.nextOn(files)).toEqual({ "137.mp4": "film" });
          expect(yield* unanswered.nextOn(files)).toEqual({ "137.mp4": "film" });
        }).pipe(Effect.ensuring(Effect.sync(() => void (fileOps.sync = sync))));
      }),
  );

  // Bug: a finished file was flushed only when its size wasn't as noted, so a
  // power cut could leave zeros in one its note called whole.
  it.effect(
    "a finished file fetched again at the same size reaches the drive too, and one left alone is flushed once, and not by a later fetch",
    () =>
      Effect.gen(function* () {
        const t = setup();
        const noted = yield* Queue.unbounded<void>();
        const flushed: Array<string> = [];
        const on = notedOn(noted);
        const files: Files = {
          ...on,
          sync: (file) => {
            if (!path.basename(file).startsWith(".")) flushed.push(path.basename(file));
            return on.sync(file);
          },
        };
        // A save makes no note unless something new is there: the sound grows.
        const saved = (sound: string) =>
          Effect.gen(function* () {
            t.put({ "140.m4a": sound });
            yield* TestClock.adjust("4 seconds");
            yield* Queue.take(noted);
            return flushed.splice(0).filter((f) => f === "137.mp4").length;
          });
        const again = Effect.sync(() => {
          t.put({ "137.mp4.part": "FILM" });
          t.named("137.mp4.part", "137.mp4");
        });
        const first = yield* t.running({ "137.mp4": "film" }, files);
        expect([yield* saved("a"), yield* saved("ab")]).toEqual([1, 0]);
        yield* again;
        expect([yield* saved("abc"), yield* saved("abcd")]).toEqual([1, 0]);
        yield* Fiber.interrupt(first);
        flushed.length = 0;
        yield* t.running({}, files);
        expect(yield* saved("abcde")).toBe(0);
        yield* again;
        expect(yield* saved("abcdef")).toBe(1);
      }),
  );

  it.effect(
    "a finished file fetched again that its drive couldn't write goes, though it is as long as the one before",
    () =>
      Effect.gen(function* () {
        const t = setup();
        const noted = yield* Queue.unbounded<void>();
        const on = notedOn(noted);
        let broken = false;
        const files: Files = {
          ...on,
          sync: (file) =>
            broken && file.endsWith("137.mp4") ? Effect.fail(new Error("EIO")) : on.sync(file),
        };
        const end = yield* Deferred.make<void>();
        const fetching = yield* t.running(
          { "137.mp4": "film", "140.m4a": "sound" },
          files,
          Deferred.await(end),
        );
        yield* TestClock.adjust("4 seconds");
        yield* Queue.take(noted);
        t.put({ "137.mp4.part": "FILM" });
        t.named("137.mp4.part", "137.mp4");
        broken = true;
        yield* Deferred.succeed(end, undefined);
        expect((yield* Fiber.await(fetching))._tag).toBe("Failure");
        expect(yield* t.next).toEqual({ "140.m4a": "sound" });
      }),
  );

  it.effect("a folder an older Arroxy left keeps what isn't zeros", () =>
    Effect.gen(function* () {
      const whole = setup();
      whole.put({ "137.mp4.part": `film${zeros(5000)}`, "140.m4a": "sound" });
      expect(yield* whole.next).toEqual({ "137.mp4.part": "film", "140.m4a": "sound" });

      // Nothing says which piece this one had reached: it starts over.
      const wiped = setup();
      wiped.put({ "hls.mp4.part": "onetwo", "hls.mp4.ytdl": zeros(70) });
      expect(yield* wiped.next).toEqual({});

      // Still there after an attempt that got nothing.
      const paused = setup(2);
      const left = {
        "hls.mp4.part": "onetwo",
        "hls.mp4.ytdl": ytdl(2),
        "hls.mp4.part-Frag4": "four",
      };
      paused.put(left);
      yield* Fiber.interrupt(yield* paused.running({}));
      expect(yield* paused.next).toEqual(left);
    }),
  );
});
