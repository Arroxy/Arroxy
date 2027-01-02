// Where torrents' files lie (torrents/places.ts), on real files in a temporary
// folder.  `crashing` ends a call before any one of its writes, to a file or to
// the database, as a crash would; the same call made again must then end as if
// nothing had happened.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import type { SqlClient } from "effect/sql";
import { tempFolder } from "@arroxy/dev/temp";
import { CopyFailed, dataFolderFiles, type Files, Offline } from "../src/files.ts";
import { makePlaces } from "../src/torrents/places.ts";
import { openFresh } from "./fresh.ts";

const ID = "00112233aabbccdd";
const LEAF = ".cafe.parts";
const CRASH = "the power went";

interface Entry {
  readonly path: ReadonlyArray<string>;
  readonly size: number;
}
// As a torrent says it: each path begins with its name, and an only file's is that.
const content = (name: string, ...entries: ReadonlyArray<readonly [string, number]>) => {
  let at = 0;
  const alone = entries.length === 1 && entries[0]![0] === name;
  return {
    name,
    entries: entries.map(([p, size]) => {
      const e = { path: alone ? [name] : [name, ...p.split("/")], size, link: false, at };
      at += size;
      return e satisfies Entry;
    }),
  };
};
const some = content("Talks", ["one.mkv", 5], ["more/two.mkv", 7], ["more/notes.txt", 3]);

/** All there is below a folder, each file with what it holds. */
const tree = (dir: string): Record<string, string> => {
  const all: Record<string, string> = {};
  const walk = (at: string) => {
    for (const e of fs.readdirSync(path.join(dir, at), { withFileTypes: true })) {
      const p = path.posix.join(at, e.name);
      if (!e.isDirectory()) all[p] = fs.readFileSync(path.join(dir, p), "utf8");
      else if (fs.readdirSync(path.join(dir, p)).length === 0) all[`${p}/`] = "";
      else walk(p);
    }
  };
  walk("");
  return all;
};

const setup = (
  o: {
    readonly otherDrive?: true;
    readonly nameLimit?: number;
    readonly links?: false;
    // Every file says it was made at one time, as those do that were made in one step
    // of the system's clock.
    readonly oneBirth?: true;
  } = {},
) =>
  Effect.gen(function* () {
    const root = fs.realpathSync(tempFolder("torrent-places"));
    const at = (...p: ReadonlyArray<string>) => path.join(root, ...p);
    for (const d of ["in", "to", "trash", "data"]) fs.mkdirSync(at(d));
    const db = yield* openFresh(at("data"));
    if (db._tag !== "open") return yield* Effect.die(db.failure);

    let left = Infinity; // writes until the crash
    let full = false; // it fails there instead, and the core lives on
    let heldOpen: string | undefined; // what lies below is open in another program
    let away: string | undefined; // what lies below is on a drive that left
    const act = Effect.suspend(() => {
      if (left-- !== 0) return Effect.void;
      return full
        ? Effect.fail(Object.assign(new Error("no room"), { code: "ENOSPC" }))
        : Effect.die(CRASH);
    });
    const reach = (...ps: ReadonlyArray<string>) =>
      Effect.suspend(() => {
        const gone = ps.find((p) => away !== undefined && p.startsWith(away));
        return gone === undefined ? Effect.void : Effect.fail(new Offline({ path: gone }));
      });
    const real = dataFolderFiles;
    // What somebody else does just before a file gets its name.
    let meanwhile: ((file: string) => void) | undefined;
    const crosses = (a: string, b: string) => a.startsWith(at("in")) !== b.startsWith(at("in"));
    const files: Files = {
      ...real,
      lstat: (p) =>
        Effect.andThen(
          reach(p),
          Buffer.byteLength(path.basename(p)) > (o.nameLimit ?? 255)
            ? Effect.fail(Object.assign(new Error("long"), { code: "ENAMETOOLONG" }))
            : Effect.map(real.lstat(p), (s) =>
                o.oneBirth === true && s !== undefined ? { ...s, birth: 1 } : s,
              ),
        ),
      mkdir: (p, mode) => Effect.andThen(Effect.andThen(reach(p), act), real.mkdir(p, mode)),
      createNew: (p, text) =>
        Effect.andThen(
          Effect.andThen(reach(p), act),
          Buffer.byteLength(path.basename(p)) > (o.nameLimit ?? 255)
            ? Effect.succeed("too_long" as const)
            : real.createNew(p, text),
        ),
      link: (a, b) =>
        Effect.andThen(
          Effect.andThen(reach(a, b), act),
          Effect.suspend(() => {
            meanwhile?.(b);
            return o.links === false || (o.otherDrive === true && crosses(a, b))
              ? Effect.succeed("no_links" as const)
              : real.link(a, b);
          }),
        ),
      rename: (a, b) =>
        Effect.andThen(
          Effect.andThen(reach(a, b), act),
          o.otherDrive === true && crosses(a, b)
            ? Effect.fail(Object.assign(new Error("another drive"), { code: "EXDEV" }))
            : real.rename(a, b),
        ),
      remove: (p, once) =>
        Effect.andThen(
          Effect.andThen(reach(p), act),
          heldOpen !== undefined && p.startsWith(heldOpen) && !p.endsWith(".moving")
            ? Effect.fail(Object.assign(new Error("held"), { code: "EBUSY" }))
            : real.remove(p, once),
        ),
      removeIfEmpty: (p) => Effect.andThen(Effect.ignore(act), real.removeIfEmpty(p)),
      removeFolderIfEmpty: (p) => Effect.andThen(Effect.ignore(act), real.removeFolderIfEmpty(p)),
      // A crash in its middle leaves half of it.
      copyWhole: (a, b, wrote) =>
        Effect.andThen(
          Effect.onExit(
            Effect.mapError(act, (cause) => new CopyFailed({ path: b, cause })),
            (x) => (Exit.isSuccess(x) ? Effect.void : Effect.sync(() => fs.writeFileSync(b, "ha"))),
          ),
          real.copyWhole(a, b, wrote),
        ),
    };
    const sql = new Proxy(db.sql, {
      apply: (target, self, args: ReadonlyArray<unknown>) => {
        const made = Reflect.apply(target, self, args) as Effect.Effect<unknown>;
        const text = String((args[0] as ReadonlyArray<string>)[0]).trim();
        return /^(INSERT|UPDATE|DELETE)/.test(text) ? Effect.andThen(act, made) : made;
      },
    }) as SqlClient.SqlClient;
    const binned: Array<string> = [];
    let bin = true;
    const barred = new Set<string>();
    const places = makePlaces({
      sql,
      files,
      trash: (file) =>
        Effect.andThen(
          act,
          Effect.sync(() => {
            if (!bin) return "no_trash" as const;
            binned.push(path.relative(root, file));
            fs.renameSync(file, at("trash", String(binned.length)));
            return "trashed" as const;
          }),
        ),
      follow: (folder) => Effect.succeed(folder),
      leaves: () => Effect.succeed([LEAF]),
      markDownloaded: () => Effect.void,
      barred: (folder) => Effect.sync(() => barred.has(folder)),
      platform: process.platform,
    });
    return {
      places,
      at,
      binned,
      barred,
      noBin: () => void (bin = false),
      meanwhile: (does: ((file: string) => void) | undefined) => void (meanwhile = does),
      leaves: (dir: string | undefined) => void (away = dir),
      held: (dir: string | undefined) => void (heldOpen = dir),
      put: (p: string, text: string) => {
        fs.mkdirSync(path.dirname(at(p)), { recursive: true });
        fs.writeFileSync(at(p), text);
      },
      // The program's part: it writes into the files it was given.
      fill: (folder: string, paths: ReadonlyArray<string>, sizes: ReadonlyArray<number>) =>
        paths.forEach((p, i) => {
          const file = path.join(folder, p);
          if (fs.existsSync(file))
            fs.writeFileSync(file, String(i).repeat(sizes[i]!), { flag: "r+" });
        }),
      /** Runs `call`, ended before its `n`th write; whether it came that far. */
      crashing: <A>(n: number, call: Effect.Effect<A, unknown>) =>
        Effect.gen(function* () {
          left = n;
          const exit = yield* Effect.exit(call);
          left = Infinity;
          if (Exit.isSuccess(exit)) return false;
          if (Cause.squash(exit.cause) !== CRASH) return yield* Effect.failCause(exit.cause);
          return true;
        }),
      /** Runs `call`, whose `n`th write fails: whether it came that far, and failed too. */
      failing: <A>(n: number, call: Effect.Effect<A, unknown>) =>
        Effect.gen(function* () {
          [left, full] = [n, true];
          const exit = yield* Effect.exit(call);
          const reached = left < 0;
          [left, full] = [Infinity, false];
          return { reached, failed: Exit.isFailure(exit) };
        }),
    };
  });
type Lab = Effect.Success<ReturnType<typeof setup>>;

const made = (lab: Lab, c = some, priorities: ReadonlyArray<"off" | "normal"> = []) =>
  Effect.gen(function* () {
    expect(yield* lab.places.name(ID, c, lab.at("in"), priorities)).toBe(undefined);
    const laid = yield* lab.places.make(ID);
    if (laid._tag !== "laid") return yield* Effect.die(laid);
    return laid;
  });
const filled = (lab: Lab, c = some, priorities: ReadonlyArray<"off" | "normal"> = []) =>
  Effect.gen(function* () {
    const laid = yield* made(lab, c, priorities);
    lab.fill(
      laid.folder,
      laid.paths,
      c.entries.map((e) => e.size),
    );
    yield* lab.places.note(ID);
    return laid;
  });
const whole = { "one.mkv": "00000", "more/two.mkv": "1111111", "more/notes.txt": "222" };
const below = (dir: string, all: Record<string, string>) =>
  Object.fromEntries(Object.entries(all).map(([p, text]) => [`${dir}/${p}`, text]));

it.effect("each file is made in a folder of the torrent's own, beside what was there", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    lab.put("in/Talks/mine.txt", "mine");
    const laid = yield* made(lab);
    expect(laid).toEqual({
      _tag: "laid",
      folder: lab.at("in", "Talks (2)"),
      paths: ["one.mkv", "more/two.mkv", "more/notes.txt"],
      anew: false,
    });
    expect(tree(lab.at("in"))).toEqual({
      "Talks/mine.txt": "mine",
      "Talks (2)/one.mkv": "",
      "Talks (2)/more/two.mkv": "",
      "Talks (2)/more/notes.txt": "",
    });
  }),
);

it.effect("an only file lies in the person's folder, under a name nothing has", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    lab.put("in/disk.iso", "mine");
    lab.put("in/disk (2).iso", "");
    const laid = yield* filled(lab, content("disk.iso", ["disk.iso", 4]));
    expect(laid.paths).toEqual(["disk (3).iso"]);
    expect(laid.folder).toBe(lab.at("in"));
    expect(tree(lab.at("in"))).toEqual({
      "disk.iso": "mine",
      "disk (2).iso": "",
      "disk (3).iso": "0000",
    });
    expect(yield* lab.places.at(ID)).toBe(lab.at("in", "disk (3).iso"));
  }),
);

it.effect("a file left out is made only once it is wanted", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const laid = yield* made(lab, some, ["normal", "off", "normal"]);
    expect(Object.keys(tree(laid.folder)).toSorted()).toEqual(["more/notes.txt", "one.mkv"]);
    expect(laid.paths[1]).toBe("more/two.mkv");
    // Something of the person's got its name meanwhile.
    fs.writeFileSync(path.join(laid.folder, "more/two.mkv"), "mine");
    yield* lab.places.prefer(ID, [[1, "high"]]);
    const again = yield* lab.places.make(ID);
    expect(again).toMatchObject({ _tag: "laid", paths: ["one.mkv", "more/two (2).mkv", "more/notes.txt"] }); // prettier-ignore
    expect(tree(laid.folder)).toMatchObject({ "more/two.mkv": "mine", "more/two (2).mkv": "" });
  }),
);

it.effect("a stranger's names lead nowhere else and clash with none", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const c = {
      name: "../.ssh",
      entries: [
        ["..", "..", "up.txt"],
        ["a\nout=b.txt"],
        ["CON.txt"],
        ["Same.txt"],
        ["same.TXT"],
        ["dir"],
        ["dir", "in.txt"],
        ["visit us.url"],
        ["ends. . ."],
        ["", "x"],
        ["evil\u202Egpj.exe"],
      ].map((p, n) => ({ path: ["../.ssh", ...p], size: 1, link: false, at: n })),
    };
    expect(yield* lab.places.name(ID, c, lab.at("in"), [])).toBe(undefined);
    const laid = yield* lab.places.make(ID);
    if (laid._tag !== "laid") return yield* Effect.die(laid);
    expect(laid.folder).toBe(lab.at("in", "_.ssh"));
    expect(laid.paths).toEqual([
      "_/_/up.txt",
      "aout=b.txt",
      "_CON.txt",
      "Same.txt",
      "same (2).TXT",
      "dir",
      "dir (2)/in.txt",
      "visit us.url.download",
      "ends",
      "_ (2)/x",
      "evilgpj.exe",
    ]);
    expect(Object.keys(tree(lab.at("in"))).length).toBe(c.entries.length);
  }),
);

it.effect("names get shorter where the computer or the drive takes no longer ones", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ nameLimit: 143 });
    const long = "é".repeat(200);
    const laid = yield* made(
      lab,
      content("Long", [`${long}/${long}1.mkv`, 1], [`${long}/${long}2.mkv`, 1], ["short.txt", 1]),
    );
    const names = laid.paths.flatMap((p) => p.split("/"));
    expect(Math.max(...names.map((n) => Buffer.byteLength(n)))).toBeLessThanOrEqual(143);
    expect(laid.paths.map((p) => path.extname(p))).toEqual([".mkv", ".mkv", ".txt"]);
    expect(new Set(laid.paths).size).toBe(3);
    expect(Object.keys(tree(laid.folder)).toSorted()).toEqual([...laid.paths].toSorted());
    // So deep that no name helps.
    const deep = lab.at("in", ...Array.from({ length: 40 }, () => "d".repeat(100)));
    const none = yield* lab.places.name("ff", some, deep, []);
    expect(none?._tag).toBe("too_long");
  }),
);

it.effect("another's file in the place of its own is left alone, and its own is known", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: false });
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: false });
    // Written to since, by whatever: read through first.
    fs.appendFileSync(path.join(folder, "one.mkv"), "x");
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: true });
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [0], dropped: false });
    // Gone: made again, empty.
    fs.rmSync(path.join(folder, "more"), { recursive: true });
    expect(yield* lab.places.standing(ID)).toEqual({
      missing: [1, 2],
      changed: [0],
      dropped: false,
    });
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: true });
    expect(tree(folder)).toMatchObject({ "more/two.mkv": "", "more/notes.txt": "" });
    // Another one of the same name.
    fs.writeFileSync(path.join(folder, "new"), "mine");
    fs.renameSync(path.join(folder, "new"), path.join(folder, "one.mkv"));
    expect(yield* lab.places.make(ID)).toEqual({
      _tag: "another",
      file: path.join(folder, "one.mkv"),
    });
    expect(fs.readFileSync(path.join(folder, "one.mkv"), "utf8")).toBe("mine");
  }),
);

it.effect("files that are there already are taken for its own, and never trashed unasked", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    for (const [p, text] of Object.entries(below("in/Talks", whole))) lab.put(p, text);
    lab.put("in/Talks/more/notes.txt", "longer than it says");
    expect(yield* lab.places.name(ID, some, lab.at("in"), [])).toBe(undefined);
    expect(yield* lab.places.adopt(ID)).toBe(2);
    // One of them turned out to hold something else.
    yield* lab.places.disown(ID, [1]);
    // Nor is the program given a path at which something else lies.
    expect((yield* lab.places.laid(ID)).paths).toEqual([
      "one.mkv",
      "more/two (2).mkv",
      "more/notes (2).txt",
    ]);
    const laid = yield* lab.places.make(ID);
    expect(laid).toMatchObject({
      folder: lab.at("in", "Talks"),
      paths: ["one.mkv", "more/two (2).mkv", "more/notes (2).txt"],
    });
    expect(yield* lab.places.trash(ID)).toEqual({ kept: 0 });
    expect(tree(lab.at("in"))).toEqual({
      ...below("Talks", whole),
      "Talks/more/notes.txt": "longer than it says",
    });
    expect(yield* lab.places.trash(ID, { theirs: true })).toEqual({ kept: 0 });
    expect(Object.keys(tree(lab.at("in"))).toSorted()).toEqual([
      "Talks/more/notes.txt",
      "Talks/more/two.mkv",
    ]);
  }),
);

it.effect("a torrent's folder goes to the trash as one, but not with what isn't its own", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    fs.writeFileSync(path.join(folder, LEAF), "left");
    fs.writeFileSync(path.join(folder, ".DS_Store"), "");
    expect(yield* lab.places.trash(ID)).toEqual({ kept: 0 });
    expect(lab.binned).toEqual([path.join("in", "Talks")]);
    expect(tree(lab.at("in"))).toEqual({});

    const other = yield* setup();
    const at = yield* filled(other);
    fs.writeFileSync(path.join(at.folder, LEAF), "left");
    fs.writeFileSync(path.join(at.folder, "more/mine.srt"), "mine");
    expect(yield* other.places.trash(ID)).toEqual({ kept: 0 });
    expect(other.binned.length).toBe(3);
    expect(tree(other.at("in"))).toEqual({ "Talks/more/mine.srt": "mine" });

    const none = yield* setup();
    yield* filled(none);
    none.noBin();
    expect(yield* none.places.trash(ID)).toEqual({ kept: 3 });
    expect(tree(none.at("in"))).toEqual(below("Talks", whole));
    expect(yield* none.places.trash(ID, { forGood: true })).toEqual({ kept: 0 });
    expect(tree(none.at("in"))).toEqual({});
  }),
);

it.effect(
  "moving takes the person's own files along on one drive, and leaves them on another",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup();
      const { folder } = yield* filled(lab);
      fs.writeFileSync(path.join(folder, "mine.srt"), "mine");
      lab.put("to/Talks/other.txt", "other");
      expect(yield* lab.places.move(ID, path.join(folder, "more"))).toEqual({ _tag: "inside" });
      expect(yield* lab.places.move(ID, folder)).toEqual({ _tag: "inside" });
      expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "moved" });
      expect(tree(lab.at("in"))).toEqual({});
      expect(tree(lab.at("to"))).toEqual({
        "Talks/other.txt": "other",
        ...below("Talks (2)", { ...whole, "mine.srt": "mine" }),
      });
      expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: false });

      const far = yield* setup({ otherDrive: true });
      const at = yield* filled(far);
      fs.writeFileSync(path.join(at.folder, "mine.srt"), "mine");
      fs.writeFileSync(path.join(at.folder, LEAF), "left");
      let most = 0;
      const counted = (bytes: number) => Effect.sync(() => void (most = bytes));
      expect(yield* far.places.move(ID, far.at("to"), counted)).toEqual({
        _tag: "moved",
        copied: true,
      });
      expect(yield* far.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: false });
      // It is done once all is there; what is left behind goes when it can.
      far.held(far.at("in"));
      expect(yield* far.places.clean).toBe(false);
      yield* far.places.forget(ID);
      expect(Object.keys(tree(far.at("in"))).length).toBe(5);
      far.held(undefined);
      expect(yield* far.places.clean).toBe(true);
      expect(most).toBe(15 + 4);
      expect(tree(far.at("in"))).toEqual({ "Talks/mine.srt": "mine" });
      expect(tree(far.at("to"))).toEqual(below("Talks", { ...whole, [LEAF]: "left" }));
    }),
);

it.effect("a move whose drive leaves goes on once it is back; one that fails takes it back", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ otherDrive: true });
    yield* filled(lab);
    lab.leaves(lab.at("to"));
    expect((yield* Effect.exit(lab.places.move(ID, lab.at("to"))))._tag).toBe("Failure");
    lab.leaves(undefined);
    // It left before the move was even written down.
    expect([...(yield* lab.places.moving).keys()]).toEqual([]);
    for (let n = 1; ; n++) {
      if (!(yield* lab.crashing(n, lab.places.move(ID, lab.at("to"))))) break;
      if ((yield* lab.places.moving).size === 0) continue;
      lab.leaves(lab.at("to"));
      expect((yield* Effect.exit(lab.places.goOn(ID)))._tag).toBe("Failure");
      lab.leaves(undefined);
      if (n > 6) break;
    }
    expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "moved" });
    expect(yield* lab.places.clean).toBe(true);
    expect(tree(lab.at("to"))).toEqual(below("Talks", whole));
    expect(tree(lab.at("in"))).toEqual({});
  }),
);

it.effect("its folder gets another name where it lies, with all that is in it", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    fs.writeFileSync(path.join(folder, "mine.srt"), "mine");
    lab.put("in/Films/other.txt", "other");
    const named = (name: string) =>
      Effect.andThen(lab.places.rename(ID, name), lab.places.move(ID, lab.at("in")));
    expect(yield* lab.places.rename(ID, "Talks")).toEqual({ _tag: "as_it_was" });
    expect(yield* lab.places.rename(ID, "TALKS")).toEqual({ _tag: "as_it_was" });
    expect(yield* lab.places.rename(ID, "Films")).toEqual({ _tag: "asked" });
    expect(yield* lab.places.rename(ID, "More")).toEqual({ _tag: "moving" });
    expect(yield* lab.places.move(ID, lab.at("in"))).toEqual({ _tag: "moved", copied: false });
    const all = { ...whole, "mine.srt": "mine" };
    expect(tree(lab.at("in"))).toEqual({
      "Films/other.txt": "other",
      ...below("Films (2)", all),
    });
    // The same name again isn't to give it the next number.
    expect(yield* lab.places.rename(ID, "Films")).toEqual({ _tag: "as_it_was" });
    // A name leads nowhere else, and hides nothing.
    yield* named("../.up");
    const at = (yield* lab.places.at(ID))!;
    expect(path.dirname(at)).toBe(lab.at("in"));
    expect(path.basename(at)).not.toMatch(/^\./);
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: false });
    // Where it goes later it is called so too.
    yield* named("Lectures");
    yield* lab.places.move(ID, lab.at("to"));
    expect(tree(lab.at("to"))).toEqual(below("Lectures", all));
    // One that went from the drive has nothing to be called anything.
    fs.rmSync(lab.at("to", "Lectures"), { recursive: true });
    yield* lab.places.rename(ID, "Gone");
    yield* lab.places.move(ID, lab.at("to"));
    expect([...(yield* lab.places.moving).keys()]).toEqual([]);
    expect(yield* lab.places.at(ID)).toBe(lab.at("to", "Lectures"));
  }),
);

it.effect(
  "an only file that gets another name keeps its ending; one of which nothing is, too",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup();
      yield* filled(lab, content("disk.iso", ["disk.iso", 4]));
      for (const [name, is] of [
        ["boot", "boot.iso"],
        ["Start.ISO", "Start.iso"],
        ["run.exe", "run.exe.iso"],
      ] as const) {
        yield* lab.places.rename(ID, name);
        yield* lab.places.move(ID, lab.at("in"));
        expect(tree(lab.at("in"))).toEqual({ [is]: "0000" });
      }
      // However long a name is and whatever it ends in, the file is of the kind it was.
      for (const name of [`${"a".repeat(246)}.cmd........`, `${"b".repeat(300)}.cmd`, ".cmd ."]) {
        yield* lab.places.rename(ID, name);
        yield* lab.places.move(ID, lab.at("in"));
        expect(path.extname((yield* lab.places.at(ID))!)).toBe(".iso");
        lab.put(`to/${path.basename((yield* lab.places.at(ID))!)}`, "taken");
        yield* lab.places.move(ID, lab.at("to"));
        expect(yield* lab.places.at(ID)).toMatch(/ \(2\)\.iso$/);
        yield* lab.places.move(ID, lab.at("in"));
      }
      for (const id of ["cc", "dd"]) {
        yield* lab.places.name(id, content("data.tar.gz", ["data.tar.gz", 4]), lab.at("new"), []);
        // None of it is made yet, nor the folder it goes to.
        if (id === "cc") yield* lab.places.rename(id, "backup");
        yield* lab.places.move(id, lab.at("new"));
        yield* lab.places.make(id);
      }
      expect(Object.keys(tree(lab.at("new"))).toSorted()).toEqual(["backup.tar.gz", "data.tar.gz"]);
      // Also where it got a number.
      for (const [to, is] of [
        ["backup", "backup.tar (2).gz"],
        ["third", "third.tar.gz"],
      ] as const) {
        yield* lab.places.rename("dd", to);
        yield* lab.places.move("dd", lab.at("new"));
        expect(yield* lab.places.at("dd")).toBe(lab.at("new", is));
      }
      yield* lab.places.name("bb", some, lab.at("in"), []);
      yield* lab.places.rename("bb", "Later");
      yield* lab.places.move("bb", lab.at("in"));
      expect([...(yield* lab.places.moving).keys()]).toEqual([]);
      yield* lab.places.make("bb");
      expect(fs.existsSync(lab.at("in", "Later", "one.mkv"))).toBe(true);
    }),
);

it.effect("only the person says what kind of file one without an ending is", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const cut = `${"a".repeat(242)}.cmd/bbbb`;
    for (const [id, name] of [
      ["aa", "readme"],
      ["bb", "film.part one"],
      ["cc", "film.averyveryverylongending"],
    ] as const) {
      yield* lab.places.name(id, content(name, [name, 4]), lab.at("in"), []);
      yield* lab.places.make(id);
      for (const to of ["x.cmd", "x.command", cut, "x.cmd.", "x.cmd y"])
        expect([to, yield* lab.places.rename(id, to, { agent: true })]).toEqual([
          to,
          { _tag: "kind" },
        ]);
      expect(yield* lab.places.at(id)).toBe(lab.at("in", name));
      yield* lab.places.rename(id, `plain ${id}`, { agent: true });
      yield* lab.places.move(id, lab.at("in"));
      expect(yield* lab.places.at(id)).toBe(lab.at("in", `plain ${id}`));
    }
    expect(yield* lab.places.rename("aa", "x.txt", { dry: true })).toEqual({ _tag: "asked" });
    expect([...(yield* lab.places.moving).keys()]).toEqual([]);
    yield* lab.places.rename("aa", "x.txt");
    yield* lab.places.move("aa", lab.at("in"));
    expect(yield* lab.places.at("aa")).toBe(lab.at("in", "x.txt"));
  }),
);

it.effect("only the person gives a folder a name that makes it a program to look at", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    yield* filled(lab);
    const other = "x.{21ec2020-3aea-1069-a2dd-08002b30309d}";
    for (const to of ["Notes.app", "Notes.APP", "Notes.app.", "Notes.app ", "x.workflow", other])
      expect([to, yield* lab.places.rename(ID, to, { agent: true })]).toEqual([
        to,
        { _tag: "kind" },
      ]);
    for (const to of ["Notes.app 2", "v1.2", "app"])
      expect([to, yield* lab.places.rename(ID, to, { agent: true, dry: true })]).toEqual([
        to,
        { _tag: "asked" },
      ]);
    expect(yield* lab.places.rename(ID, "Notes.app")).toEqual({ _tag: "asked" });
  }),
);

it.effect(
  "two that are to have one name both get one, and none is renamed over another's files",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup();
      yield* filled(lab);
      yield* lab.places.name("bb", some, lab.at("in"), []);
      yield* lab.places.make("bb");
      for (const id of [ID, "bb"])
        expect(yield* lab.places.rename(id, "One")).toEqual({ _tag: "asked" });
      yield* Effect.all(
        [ID, "bb"].map((id) => lab.places.move(id, lab.at("in"))),
        { concurrency: 2 },
      );
      expect(fs.readdirSync(lab.at("in")).toSorted()).toEqual(["One", "One (2)"]);
      yield* lab.places.name("cc", some, (yield* lab.places.at(ID))!, []);
      yield* lab.places.make("cc");
      expect(yield* lab.places.rename(ID, "Other")).toEqual({ _tag: "shared" });
      expect(yield* lab.places.rename("cc", "Other")).toEqual({ _tag: "asked" });
      yield* lab.places.forget("cc");
      // One that has made nothing there yet would make the old folder anew.
      yield* lab.places.name("dd", some, (yield* lab.places.at(ID))!, []);
      expect(yield* lab.places.rename(ID, "Other")).toEqual({ _tag: "shared" });
      yield* lab.places.forget("dd");
      // One that has made nothing takes nobody's folder for its own, whatever its name.
      yield* lab.places.name("ee", some, lab.at("in"), []);
      yield* lab.places.make("ee");
      yield* lab.places.name("ff", some, lab.at("in"), []);
      expect(yield* lab.places.rename("ff", "Free")).toEqual({ _tag: "asked" });
      expect(yield* lab.places.rename("ff", "Free", { unread: true })).toEqual({ _tag: "moving" });
      yield* lab.places.callOff("ff");
      expect(yield* lab.places.rename("ff", "Else", { unread: true })).toEqual({ _tag: "shared" });
      for (const id of ["ee", "ff"]) yield* lab.places.forget(id);
      // Back to the name it has after another was called off, it goes by that one later.
      yield* lab.places.rename(ID, "Solo");
      yield* lab.places.move(ID, lab.at("in"));
      yield* lab.places.rename(ID, "Other");
      yield* lab.places.callOff(ID);
      expect(yield* lab.places.rename(ID, "Solo")).toEqual({ _tag: "as_it_was" });
      yield* lab.places.move(ID, lab.at("to"));
      expect(yield* lab.places.at(ID)).toBe(lab.at("to", "Solo"));
    }),
);

// Every point at which each call could be cut short.
const everywhere = (
  o: Parameters<typeof setup>[0],
  before: (lab: Lab) => Effect.Effect<unknown, unknown>,
  call: (lab: Lab) => Effect.Effect<unknown, unknown>,
  after: (lab: Lab, n: number) => void,
) =>
  Effect.gen(function* () {
    for (let n = 0; ; n++) {
      const lab = yield* setup(o);
      yield* before(lab);
      const cut = yield* lab.crashing(n, call(lab));
      // What the core does at its next start, then the call again.
      for (const id of (yield* lab.places.moving).keys()) yield* lab.places.goOn(id);
      yield* call(lab);
      yield* lab.places.clean;
      after(lab, n);
      if (!cut) return n;
    }
  });

it.live("a crash at any point of a new name on the drive leaves it under one of the two", () =>
  Effect.gen(function* () {
    for (const [c, from, to] of [
      [some, below("Talks", whole), below("Films", whole)],
      [content("disk.iso", ["disk.iso", 4]), { "disk.iso": "0000" }, { "Films.iso": "0000" }],
    ] as const) {
      const steps = yield* everywhere(
        {},
        (lab) => filled(lab, c),
        (lab) => Effect.andThen(lab.places.rename(ID, "Films"), lab.places.move(ID, lab.at("in"))),
        (lab) => expect(tree(lab.at("in"))).toEqual(to),
      );
      expect(steps).toBeGreaterThan(1);
      const lab = yield* setup();
      yield* filled(lab, c);
      yield* lab.places.rename(ID, "Films");
      yield* lab.places.callOff(ID);
      expect(tree(lab.at("in"))).toEqual(from);
    }
  }),
);

it.live(
  "a crash at any point of making the files leaves none behind and takes none of anyone's",
  () =>
    Effect.gen(function* () {
      for (const c of [some, content("disk.iso", ["disk.iso", 4])]) {
        const steps = yield* everywhere(
          {},
          (lab) => {
            lab.put("in/Talks/mine.txt", "mine");
            lab.put("in/disk.iso", "mine");
            return lab.places.name(ID, c, lab.at("in"), []);
          },
          (lab) => lab.places.make(ID),
          (lab, n) =>
            expect({ n, ...tree(lab.at("in")) }).toEqual({
              n,
              "Talks/mine.txt": "mine",
              "disk.iso": "mine",
              ...(c === some
                ? below("Talks (2)", { "one.mkv": "", "more/two.mkv": "", "more/notes.txt": "" })
                : { "disk (2).iso": "" }),
            }),
        );
        expect(steps).toBeGreaterThan(c === some ? 8 : 2);
      }
    }),
);

it.live(
  "a crash at any point of a move ends with the torrent in one place, whole",
  () =>
    Effect.gen(function* () {
      for (const o of [{}, { otherDrive: true as const }, { links: false as const }] as const)
        for (const c of [some, content("disk.iso", ["disk.iso", 4])]) {
          const steps = yield* everywhere(
            o,
            (lab) =>
              Effect.map(filled(lab, c), ({ folder }) => {
                lab.put("to/Talks/mine.txt", "mine");
                lab.put("to/disk.iso", "mine");
                if (c === some) fs.writeFileSync(path.join(folder, LEAF), "left");
              }),
            (lab) =>
              Effect.gen(function* () {
                const did = yield* lab.places.move(ID, lab.at("to"));
                expect(did).toMatchObject({ _tag: "moved" });
                const standing = yield* lab.places.standing(ID);
                expect(standing).toEqual({ missing: [], changed: [], dropped: false });
              }),
            (lab, n) => {
              expect({ n, ...tree(lab.at("in")) }).toEqual({ n });
              expect({ n, ...tree(lab.at("to")) }).toEqual({
                n,
                "Talks/mine.txt": "mine",
                "disk.iso": "mine",
                ...(c === some
                  ? below("Talks (2)", { ...whole, [LEAF]: "left" })
                  : { "disk (2).iso": "0000" }),
              });
            },
          );
          expect(steps).toBeGreaterThan("otherDrive" in o ? 6 : 2);
        }
    }),
  30_000,
);

it.live("a move that fails at any point leaves the torrent whole where it was, or ends later", () =>
  Effect.gen(function* () {
    for (const o of [{}, { otherDrive: true as const }])
      for (let n = 0; ; n++) {
        const lab = yield* setup(o);
        yield* filled(lab);
        const { reached, failed } = yield* lab.failing(n, lab.places.move(ID, lab.at("to")));
        if (failed && (yield* lab.places.moving).size === 0) {
          expect({ n, ...tree(lab.at("in")) }).toEqual({ n, ...below("Talks", whole) });
          expect({ n, ...tree(lab.at("to")) }).toEqual({ n });
          expect(yield* lab.places.at(ID)).toBe(lab.at("in", "Talks"));
        }
        for (const id of (yield* lab.places.moving).keys()) yield* lab.places.goOn(id);
        expect(yield* lab.places.standing(ID)).toEqual({
          missing: [],
          changed: [],
          dropped: false,
        });
        if (!reached) break;
      }
  }),
);

it.live("a crash at any point of a removal trashes all of the torrent, and nothing else", () =>
  Effect.gen(function* () {
    for (const mine of [false, true])
      yield* everywhere(
        {},
        (lab) =>
          Effect.map(filled(lab), ({ folder }) => {
            fs.writeFileSync(path.join(folder, LEAF), "left");
            if (mine) fs.writeFileSync(path.join(folder, "more/mine.srt"), "mine");
          }),
        (lab) => lab.places.trash(ID),
        (lab, n) => {
          expect({ n, ...tree(lab.at("in")) }).toEqual({
            n,
            ...(mine ? { "Talks/more/mine.srt": "mine" } : {}),
          });
          expect(lab.binned.length).toBe(mine ? 3 : 1);
        },
      );
  }),
);

it.live("fifty thousand files of one name are named in a few seconds", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const many = content(
      "Many",
      ...Array.from({ length: 50_000 }, (_, i) => [`part ${i % 50}/same name.bin`, 1] as const),
    );
    const from = performance.now();
    expect(yield* lab.places.name(ID, many, lab.at("in"), [])).toBe(undefined);
    expect(performance.now() - from).toBeLessThan(5000);
    const names = yield* lab.places.list(ID);
    expect(new Set(names.map((f) => f.name.toLowerCase())).size).toBe(50_000);
  }),
);

const read = (...p: ReadonlyArray<string>) => fs.readFileSync(path.join(...p), "utf8");
// A file of somebody else's at `file`, made another moment than the torrent's.
const replaced = (file: string, text: string) =>
  Effect.promise(async () => {
    await new Promise((done) => setTimeout(done, 5));
    fs.writeFileSync(`${file}.new`, text);
    fs.renameSync(`${file}.new`, file);
  });

it.effect("what the program noted holds no more until it has forgotten it, after a crash too", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    fs.rmSync(path.join(folder, "one.mkv"));
    // Each cut comes before the program was told.
    for (let n = 0; yield* lab.crashing(n, lab.places.make(ID)); n++);
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: true });
    yield* lab.places.believed(ID);
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: false });
    // One that somebody else's took the place of is made under another name.
    yield* replaced(path.join(folder, "more/two.mkv"), "mine");
    expect(yield* lab.places.watch(ID)).toMatchObject({ another: [1] });
    yield* lab.places.letGo(ID);
    expect(yield* lab.places.make(ID)).toMatchObject({
      anew: true,
      paths: ["one.mkv", "more/two (2).mkv", "more/notes.txt"],
    });
    expect(read(folder, "more/two.mkv")).toBe("mine");
  }),
);

it.effect("a file that is off is looked after too, and let go of where it went", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    yield* lab.places.prefer(ID, [[0, "off"]]);
    // What somebody did something with is theirs, and the program is given it no more.
    fs.appendFileSync(path.join(folder, "one.mkv"), "mine");
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: true });
    expect((yield* lab.places.laid(ID)).paths[0]).toBe("one (2).mkv");
    yield* lab.places.prefer(ID, [[2, "off"]]);
    fs.rmSync(path.join(folder, "more/notes.txt"));
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: true });
    expect(yield* lab.places.laid(ID)).toMatchObject({ anew: true });
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: false });
  }),
);

it.effect("a move to another drive takes no file that isn't its own, and hides no change", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ otherDrive: true });
    const { folder } = yield* filled(lab);
    yield* replaced(path.join(folder, "one.mkv"), "private");
    fs.appendFileSync(path.join(folder, "more/two.mkv"), "edited");
    expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "moved" });
    yield* lab.places.clean;
    expect(tree(lab.at("in"))).toEqual({ "Talks/one.mkv": "private" });
    expect(tree(lab.at("to"))).toEqual({
      "Talks/more/two.mkv": "1111111edited",
      "Talks/more/notes.txt": "222",
    });
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [0], changed: [1], dropped: false });
  }),
);

it.effect("two torrents never write into one file, and no two files of one get one name", () =>
  Effect.gen(function* () {
    const disk = content("disk.iso", ["disk.iso", 4]);
    const same = content("Same", ["a (2).bin", 1], ["a.bin", 1], ["A.BIN", 1]);
    for (let n = 0; ; n++) {
      const lab = yield* setup();
      yield* lab.places.name("aa", disk, lab.at("in"), []);
      yield* lab.places.make("aa");
      yield* lab.places.name("bb", disk, lab.at("in"), []);
      yield* lab.places.name("cc", same, lab.at("in"), []);
      const both = Effect.andThen(lab.places.make("bb"), lab.places.make("cc"));
      const cut = yield* lab.crashing(n, both);
      yield* both;
      expect((yield* lab.places.laid("bb")).paths).toEqual(["disk (2).iso"]);
      const { paths } = yield* lab.places.laid("cc");
      expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(3);
      if (!cut) break;
    }
  }),
);

it.effect("a long folder and a long only file find names on a drive that takes short ones", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ nameLimit: 143 });
    const long = "n".repeat(230);
    yield* lab.places.name("aa", content(long, ["a.bin", 1], ["b.bin", 1]), lab.at("in"), []);
    expect(yield* lab.places.make("aa")).toMatchObject({ _tag: "laid" });
    const only = content(`${long}.iso`, [`${long}.iso`, 1]);
    for (const id of ["bb", "cc"]) {
      yield* lab.places.name(id, only, lab.at("in"), []);
      expect(yield* lab.places.make(id)).toMatchObject({ _tag: "laid" });
    }
    expect(fs.readdirSync(lab.at("in")).length).toBe(3);
  }),
);

it.live(
  "ten thousand files are made, noted and looked at in a few seconds",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup();
      const many = content(
        "Many",
        ...Array.from({ length: 10_000 }, (_, i) => [`part ${i % 50}/${i}.bin`, 1] as const),
      );
      yield* lab.places.name(ID, many, lab.at("in"), []);
      const from = performance.now();
      expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid" });
      yield* lab.places.note(ID);
      yield* lab.places.standing(ID);
      yield* lab.places.prefer(
        ID,
        many.entries.map((_, n) => [n, "high"] as const),
      );
      expect(performance.now() - from).toBeLessThan(15_000);
    }),
  30_000,
);

it.effect("a move never takes the name of what was saved there meanwhile", () =>
  Effect.gen(function* () {
    for (const o of [{}, { otherDrive: true as const }])
      for (const c of [some, content("disk.iso", ["disk.iso", 5])]) {
        const lab = yield* setup(o);
        const { folder, paths } = yield* filled(lab, c);
        const mine: Array<string> = [];
        lab.meanwhile((file) => {
          if (mine.length > 0) return;
          mine.push(file);
          fs.writeFileSync(file, "mine");
        });
        yield* Effect.exit(lab.places.move(ID, lab.at("to")));
        // A folder goes whole, by a step that replaces nothing.
        expect(mine.length).toBe(c === some && !("otherDrive" in o) ? 0 : 1);
        for (const f of mine) expect(read(f)).toBe("mine");
        void [folder, paths];
        lab.meanwhile(undefined);
        expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "moved" });
        expect(yield* lab.places.standing(ID)).toMatchObject({ missing: [], changed: [] });
        for (const f of mine) expect(read(f)).toBe("mine");
      }
  }),
);

it.effect("a move that can't take its copies back leaves them to be cleaned, and ends", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ otherDrive: true });
    yield* filled(lab);
    lab.held(lab.at("to", "Talks"));
    // One is copied before the next has no name to go to.
    let names = 0;
    lab.meanwhile((file) => {
      if (++names === 2) fs.writeFileSync(file, "mine");
    });
    expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "another" });
    expect([...(yield* lab.places.moving).keys()]).toEqual([]);
    expect(yield* lab.places.at(ID)).toBe(lab.at("in", "Talks"));
    expect(yield* lab.places.standing(ID)).toEqual({ missing: [], changed: [], dropped: false });
    expect(yield* lab.places.clean).toBe(false);
    lab.held(undefined);
    expect(yield* lab.places.clean).toBe(true);
    expect(Object.values(tree(lab.at("to")))).toEqual(["mine"]);
    expect(tree(lab.at("in"))).toEqual(below("Talks", whole));
  }),
);

it.effect("what was made at the same moment as a file of the torrent's is not taken for it", () =>
  Effect.gen(function* () {
    for (const text of ["mine", "mine, and longer than the torrent's"]) {
      const lab = yield* setup({ otherDrive: true, oneBirth: true });
      yield* filled(lab);
      let names = 0;
      lab.meanwhile((file) => {
        if (++names === 2) fs.writeFileSync(file, text);
      });
      expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "another" });
      expect(Object.values(tree(lab.at("to")))).toEqual([text]);
      expect(tree(lab.at("in"))).toEqual(below("Talks", whole));
    }
    // Nor one as long as the copy, and written in the same moment.
    const same = yield* setup({ otherDrive: true, oneBirth: true });
    yield* filled(same);
    let tries = 0;
    same.meanwhile((file) => {
      if (++tries !== 2) return;
      fs.writeFileSync(file, "mine!!!");
      const copy = fs
        .readdirSync(same.at("to"), { recursive: true, encoding: "utf8" })
        .find((p) => p.endsWith(".moving"))!;
      const { atime, mtime } = fs.statSync(same.at("to", copy));
      fs.utimesSync(file, atime, mtime);
    });
    expect(yield* same.places.move(ID, same.at("to"))).toMatchObject({ _tag: "another" });
    expect(Object.values(tree(same.at("to")))).toEqual(["mine!!!"]);

    const lab = yield* setup({ oneBirth: true });
    const { folder } = yield* filled(lab);
    fs.renameSync(path.join(folder, "one.mkv"), lab.at("one.mkv"));
    fs.writeFileSync(path.join(folder, "one.mkv"), "mine");
    expect(yield* lab.places.standing(ID)).toMatchObject({ changed: [0] });
    yield* lab.places.trash(ID, { forGood: true });
    expect(read(path.join(folder, "one.mkv"))).toBe("mine");
  }),
);

it.effect("what was written to since it was copied stays where it is", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ otherDrive: true });
    const { folder } = yield* filled(lab);
    lab.held(lab.at("in", "Talks"));
    expect(yield* lab.places.move(ID, lab.at("to"))).toMatchObject({ _tag: "moved" });
    fs.appendFileSync(path.join(folder, "one.mkv"), "edited");
    lab.held(undefined);
    expect(yield* lab.places.clean).toBe(true);
    expect(tree(lab.at("in"))).toEqual({ "Talks/one.mkv": "00000edited" });
    expect(tree(lab.at("to"))).toEqual(below("Talks", whole));
  }),
);

it.effect("the program gets no path at which something lies, also of a file never made", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab, some, ["normal", "off", "normal"]);
    expect(yield* lab.places.watch(ID)).toEqual({
      another: [],
      changed: [],
      touched: false,
      dropped: false,
    });
    fs.writeFileSync(path.join(folder, "more/two.mkv"), "mine");
    expect(yield* lab.places.watch(ID)).toMatchObject({ dropped: true });
    expect(yield* lab.places.standing(ID)).toMatchObject({ dropped: true });
    expect(yield* lab.places.make(ID)).toMatchObject({
      paths: ["one.mkv", "more/two (2).mkv", "more/notes.txt"],
    });
    expect(yield* lab.places.watch(ID)).toEqual({
      another: [],
      changed: [],
      touched: false,
      dropped: false,
    });
  }),
);

it.effect("what was whole is written to again only once the person lets it go", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    yield* lab.places.finish(ID);
    fs.appendFileSync(path.join(folder, "one.mkv"), "edited");
    yield* lab.places.note(ID);
    expect(yield* lab.places.make(ID)).toEqual({ _tag: "changed", files: [0] });
    expect(yield* lab.places.watch(ID)).toMatchObject({ changed: [0] });
    fs.rmSync(path.join(folder, "more/two.mkv"));
    expect(yield* lab.places.make(ID)).toEqual({ _tag: "gone", files: [1] });
    yield* lab.places.letGo(ID);
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: true });
    // Nor is one vouched for that changed while it was read.
    const one = path.join(folder, "one.mkv");
    fs.utimesSync(one, 1e9, 1e9);
    const before = yield* lab.places.snapshot(ID);
    const was = fs.statSync(one);
    yield* replaced(one, "p".repeat(was.size));
    fs.utimesSync(one, 1e9, 1e9); // of one size and time, and another file
    fs.writeFileSync(path.join(folder, "more/notes.txt"), "333"); // of one size
    const right = yield* lab.places.vouch(ID, [0, 1, 2], before);
    expect([...right]).toEqual([1]);
  }),
);

it.effect("a file in the place of its folder has the torrent take another", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(folder, "mine");
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "another" });
    yield* lab.places.letGo(ID);
    expect(yield* lab.places.make(ID)).toMatchObject({ folder: `${folder} (2)`, anew: true });
    expect(read(folder)).toBe("mine");
  }),
);

it.effect("what a move left behind and is taken over again isn't deleted", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ otherDrive: true });
    yield* filled(lab);
    lab.held(lab.at("in"));
    yield* lab.places.move(ID, lab.at("to"));
    expect(yield* lab.places.clean).toBe(false);
    yield* lab.places.forget(ID);
    lab.held(undefined);
    yield* lab.places.name("bb", some, lab.at("in"), []);
    expect(yield* lab.places.adopt("bb")).toBe(3);
    expect(yield* lab.places.clean).toBe(true);
    expect(tree(lab.at("in"))).toEqual(below("Talks", whole));
  }),
);

it.effect("a whole file with another time alone is to be read through, and is right then", () =>
  Effect.gen(function* () {
    const lab = yield* setup();
    const { folder } = yield* filled(lab);
    yield* lab.places.finish(ID);
    fs.utimesSync(path.join(folder, "one.mkv"), 1e9, 1e9);
    expect(yield* lab.places.watch(ID)).toMatchObject({ changed: [], touched: true });
    expect(yield* lab.places.standing(ID)).toMatchObject({ changed: [0] });
    expect(yield* lab.places.make(ID)).toEqual({ _tag: "touched" });
    yield* lab.places.vouch(ID, [0], yield* lab.places.snapshot(ID));
    expect(yield* lab.places.make(ID)).toMatchObject({ _tag: "laid", anew: false });
  }),
);

it.effect("a move cut short goes no further into a folder where nothing is saved any more", () =>
  Effect.gen(function* () {
    for (const otherDrive of [undefined, true] as const)
      for (let n = 0; ; n++) {
        const lab = yield* setup(otherDrive === undefined ? {} : { otherDrive });
        yield* filled(lab);
        const before = tree(lab.at("in"));
        const cut = yield* lab.crashing(n, lab.places.move(ID, lab.at("to")));
        // Renamed whole, it is there already, and leaves from there.
        const isThere = !fs.existsSync(lab.at("in", "Talks"));
        lab.barred.add(lab.at("to"));
        lab.meanwhile((file) => {
          if (!isThere) expect(file.startsWith(lab.at("to"))).toBe(false);
        });
        fs.mkdirSync(lab.at("in", "else"));
        expect(yield* lab.places.move(ID, lab.at("in", "else"))).toMatchObject({ _tag: "moved" });
        yield* lab.places.clean;
        expect({ n, ...tree(lab.at("to")) }).toEqual({ n });
        expect(tree(lab.at("in", "else"))).toEqual(before);
        if (!cut) break;
      }
  }),
);

it.effect("one file with two names, where its move was cut, keeps the right one alone", () =>
  Effect.gen(function* () {
    const disk = content("disk.iso", ["disk.iso", 4]);
    for (let n = 0; ; n++) {
      const lab = yield* setup();
      yield* filled(lab, disk);
      const cut = yield* lab.crashing(n, lab.places.move(ID, lab.at("to")));
      yield* lab.places.trash(ID);
      yield* lab.places.clean;
      expect({ n, ...tree(lab.at("in")), ...tree(lab.at("to")) }).toEqual({ n });
      expect(lab.binned.length).toBe(1);
      if (!cut) break;
    }
  }),
);

it.effect("it says of every place that holds a torrent's files, also where one came from", () =>
  Effect.gen(function* () {
    const lab = yield* setup({ otherDrive: true });
    yield* filled(lab);
    expect(yield* lab.places.tops).toEqual([lab.at("in", "Talks")]);
    lab.held(lab.at("in"));
    yield* lab.places.move(ID, lab.at("to"));
    yield* lab.places.clean;
    const tops = yield* lab.places.tops;
    expect(tops).toContain(lab.at("to", "Talks"));
    expect(tops).toContain(lab.at("in", "Talks", "one.mkv"));
  }),
);
