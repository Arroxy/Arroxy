// `arroxy torrent`'s own commands and words, beside what every record type has
// (tree.ts): adding a torrent file, picking files, what becomes of the files of one
// that is removed, its trackers, and whom it is connected to.

import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import * as fs from "node:fs";
import { formatBytes, formatSpeed } from "@arroxy/client/bytes";
import { movedInLine } from "@arroxy/client/torrentLine";
import { wordKey } from "@arroxy/contract/torrents";
import { commandLine } from "@arroxy/os/commandLine";
import { Core, refused } from "./fixed.ts";
import { settleTorrents, timeoutFlag } from "./follow.ts";
import { emit, Exit, exitCodes } from "./out.ts";
import { reportWrite } from "./report.ts";
import { language, say } from "./say.ts";
import { onCore, usageSay } from "./values.ts";
import type { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };
// More than any torrent file has; the core says the rest of what is wrong with one.
const LARGEST = 16 * 1024 * 1024;

const size = (n: unknown) => formatBytes(language(), Number(n));
const idOf = (r: Obj) => String((r["ref"] as Obj)["id"]);
const torrentCommand = (...words: ReadonlyArray<string>) =>
  commandLine(["arroxy", "torrent", ...words]);

// ---- What a record says.

const stateWords = (r: Obj, w: Wording) => {
  const needs = r["needs"] as Obj | undefined;
  const state = w.value("TorrentState", String(r["state"]));
  if (needs === undefined) return state;
  const why = w.value("TorrentNeed", String(needs["code"]));
  if (needs["of"] === "rename") return `${state}; ${say("torrent.notRenamed", { why })}`;
  return needs["of"] === "move"
    ? `${state}; ${say("torrent.notMoved", { waits: r["movingTo"] !== undefined, why })}`
    : `${state}: ${why}`;
};
const progress = (r: Obj) => {
  const whole = r["wanted"] ?? r["size"];
  if (whole === undefined) return undefined;
  const part = Number(whole) === 0 ? 1 : Number(r["done"]) / Number(whole);
  return say("torrent.progress", {
    done: size(r["done"]),
    size: size(whole),
    percent: Math.floor(part * 100),
  });
};
const speeds = (r: Obj) => {
  const now = r["now"] as Obj | undefined;
  return now === undefined
    ? undefined
    : say("torrent.now", {
        down: formatSpeed(language(), Number(now["down"])),
        up: formatSpeed(language(), Number(now["up"])),
        seeds: Number(now["seeds"]),
        peers: Number(now["peers"]),
      });
};

/** A torrent's row in a list. */
export const torrentRow = (r: Obj, w: Wording): string =>
  [
    String(r["message"]),
    [stateWords(r, w), progress(r)].filter((x) => x !== undefined).join("; "),
  ].join("  ");

/** What `show` says under its name. */
export const torrentLines = (r: Obj, w: Wording): ReadonlyArray<string> => {
  const files = (r["files"] ?? []) as ReadonlyArray<Obj>;
  const path = (r["needs"] as Obj | undefined)?.["path"];
  const category = r["category"] as Obj | undefined;
  const tags = (r["tags"] ?? []) as ReadonlyArray<string>;
  const sent = Number(r["sent"]);
  const received = Math.max(Number(r["received"]), Number(r["done"]));
  return [
    stateWords(r, w),
    ...(path === undefined ? [] : [String(path)]),
    progress(r),
    speeds(r),
    say("torrent.sent", {
      sent: size(sent),
      ratio: received === 0 ? "0" : (sent / received).toFixed(2),
    }),
    ...(category === undefined
      ? []
      : [say("torrent.category", { category: String(category["name"]) })]),
    ...(tags.length === 0 ? [] : [say("torrent.tags", { tags: tags.join(", ") })]),
    say("torrent.folder", { folder: String(r["folder"]) }),
    ...(r["movingTo"] === undefined
      ? []
      : [say("torrent.movingTo", { folder: String(r["movingTo"]) })]),
    ...(files.length === 0
      ? []
      : [say("torrent.files", { count: files.length, command: torrentCommand("files", idOf(r)) })]),
  ].flatMap((l) => (l === undefined ? [] : [`  ${l}`]));
};

// ---- The commands.

const torrent = Argument.String("torrent").pipe(
  Argument.withDescription("Which torrent, as arroxy torrent list shows it"),
);
const torrents = Argument.String("torrent").pipe(
  Argument.withDescription("Which torrent, or several, as arroxy torrent list shows them"),
  Argument.atLeast(1),
);
const refTo = (id: string) => ({ _tag: "torrent", id });
const editAll = (refs: ReadonlyArray<Obj>, patch: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    yield* reportWrite(yield* core.call("edit", { batch: refs.map((ref) => ({ ref, patch })) }));
  });
const edit = (ref: Obj, patch: Obj) => editAll([ref], patch);
const read = (id: string) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const r = (yield* core.call("get", { ref: refTo(id) })) as Obj;
    if (r["_tag"] !== "absent") return r;
    return yield* usageSay("torrent.none", { id, command: torrentCommand("list") });
  });

/** File numbers as typed, `1,3-5`; none for anything else. */
export const numbersOf = (typed: string): ReadonlyArray<number> | undefined => {
  const all = typed.split(",").map((part) => {
    const m = /^\s*(\d{1,6})(?:-(\d{1,6}))?\s*$/.exec(part);
    if (m === null) return undefined;
    const from = Number(m[1]);
    const to = Number(m[2] ?? from);
    return to < from ? undefined : Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
  return all.some((x) => x === undefined) ? undefined : all.flatMap((x) => x ?? []);
};
const numbersFlag = (name: string, what: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(what),
    Flag.filterMap(
      (typed) => Option.fromUndefinedOr(numbersOf(typed)),
      () => say("torrent.numbersExpected"),
    ),
    Flag.optional,
  );

const address = (name: string, what: string) =>
  Flag.String(name).pipe(Flag.withDescription(what), Flag.atLeast(0));

const add = Command.make(
  "add",
  {
    given: Argument.String("torrent").pipe(
      Argument.withDescription("A torrent file, or its web address, or a magnet link"),
    ),
    folder: Flag.String("folder").pipe(
      Flag.withDescription("Where its files go; without it, where Settings says"),
      Flag.optional,
    ),
    leaveOut: numbersFlag("leave-out", "Files of a torrent file to leave out, such as 1,3-5"),
    paused: Flag.Boolean("paused").pipe(
      Flag.withDescription("Add it paused"),
      Flag.withDefault(false),
    ),
    ask: Flag.Boolean("ask").pipe(
      Flag.withDescription("Wait, once its files are known, until arroxy torrent files picks some"),
      Flag.withDefault(false),
    ),
    category: Flag.String("category").pipe(
      Flag.withDescription(
        "Put it in this category, by its name; its folder is used without --folder",
      ),
      Flag.optional,
    ),
    tag: address("tag", "Put this tag on it; repeat for more"),
    there: Flag.Boolean("there").pipe(
      Flag.withDescription("Its files are in that folder already: check them, then share them"),
      Flag.withDefault(false),
    ),
  },
  (i) =>
    Effect.gen(function* () {
      const isLink = /^(?:magnet:|https?:\/\/)/i.test(i.given);
      const given = isLink ? { link: i.given } : { file: yield* bytesOf(i.given) };
      yield* edit(
        { _tag: "torrent" },
        {
          ...given,
          ...Option.match(i.folder, { onNone: () => ({}), onSome: (f) => ({ folder: onCore(f) }) }),
          ...Option.match(i.leaveOut, { onNone: () => ({}), onSome: (leaveOut) => ({ leaveOut }) }),
          ...(i.paused ? { paused: true } : {}),
          ...(i.ask ? { asks: true } : {}),
          ...(i.there ? { there: true } : {}),
          ...Option.match(i.category, { onNone: () => ({}), onSome: (category) => ({ category }) }),
          ...(i.tag.length === 0 ? {} : { tags: i.tag }),
        },
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("Add a torrent, by its file or a link"),
  Command.withExamples([
    { command: "arroxy torrent add ubuntu.torrent", description: "Download what a file names" },
    {
      command: "arroxy torrent add ubuntu.torrent --folder ~/Images --there",
      description: "Share files that are there already",
    },
  ]),
);
const bytesOf = (file: string) =>
  Effect.try(() => {
    const { size: bytes } = fs.statSync(file);
    if (bytes > LARGEST) throw new Error("too large");
    return fs.readFileSync(file).toString("base64");
  }).pipe(
    Effect.catch((e) =>
      usageSay("torrent.fileUnread", {
        file,
        why: String((e.cause as Error | undefined)?.message ?? e),
      }),
    ),
  );

const priorities = ["off", "normal", "high", "top"] as const;
const files = Command.make(
  "files",
  {
    torrent,
    only: numbersFlag("only", "Download these alone, such as 1,3-5"),
    off: numbersFlag("off", "Don't download these"),
    normal: numbersFlag("normal", "Download these"),
    high: numbersFlag("high", "Download these before others"),
    top: numbersFlag("top", "Download these first of all"),
  },
  (i) =>
    Effect.gen(function* () {
      const r = yield* read(i.torrent);
      const all = (r["files"] ?? []) as ReadonlyArray<Obj>;
      const picked = new Map<number, string>();
      if (Option.isSome(i.only)) {
        for (const f of all) picked.set(Number(f["n"]), "off");
        for (const n of i.only.value) picked.set(n, "normal");
      }
      for (const p of priorities)
        for (const n of Option.getOrElse(i[p], () => [])) picked.set(n, p);
      if (picked.size > 0)
        return yield* edit(refTo(i.torrent), {
          files: [...picked].map(([n, priority]) => ({ n, priority })),
          // One that waited for the pick goes on with it.
          ...(r["state"] === "choosing" ? { take: true } : {}),
        });
      yield* emit("record", r, () =>
        all.length === 0
          ? say("torrent.filesUnknown")
          : all
              .map((f) => {
                const done = f["whole"] === true ? f["size"] : f["done"];
                return say("torrent.file", {
                  n: String(f["n"]),
                  name: String(f["name"]),
                  size: size(f["size"]),
                  priority: String(f["priority"]),
                  known: done !== undefined,
                  percent:
                    Number(f["size"]) === 0
                      ? 100
                      : Math.floor((Number(done ?? 0) / Number(f["size"])) * 100),
                });
              })
              .join("\n"),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription("List its files by their numbers, or pick which are downloaded"),
  Command.withExamples([
    { command: "arroxy torrent files <id> --only 0,2-4", description: "Download just these" },
  ]),
);

const open = Command.make(
  "open",
  {
    torrent,
    file: Argument.Int("file").pipe(
      Argument.withDescription("Which file, by its number in arroxy torrent files"),
      Argument.optional,
    ),
  },
  (i) =>
    Effect.gen(function* () {
      const files = Option.isSome(i.file)
        ? []
        : (((yield* read(i.torrent))["files"] ?? []) as ReadonlyArray<Obj>);
      const first = Number(files.find((f) => f["whole"] === true)?.["n"] ?? 0);
      yield* edit(refTo(i.torrent), { openFile: Option.getOrElse(i.file, () => first) });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Open one of its files that is downloaded, the first of them without a number",
  ),
);

const move = Command.make(
  "move",
  {
    torrent,
    folder: Argument.String("folder").pipe(
      Argument.withDescription("Where its files go; it goes on from there"),
    ),
  },
  (i) =>
    edit(refTo(i.torrent), { folder: onCore(i.folder) }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Move its files to another folder"));

const save = Command.make(
  "save",
  {
    torrent,
    folder: Argument.String("folder").pipe(
      Argument.withDescription("Where its torrent file goes; this folder without one"),
      Argument.withDefault("."),
    ),
  },
  (i) =>
    edit(refTo(i.torrent), { saveTo: onCore(i.folder) }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Save its torrent file, to open elsewhere or give to somebody"));

const rename = Command.make(
  "rename",
  {
    torrent,
    name: Argument.String("name").pipe(
      Argument.withDescription("What it is called here; its own name again without one"),
      Argument.optional,
    ),
    files: Flag.Boolean("files").pipe(
      Flag.withDescription("Its folder on the drive, or its only file, gets the name too"),
      Flag.withDefault(false),
    ),
  },
  (i) =>
    edit(refTo(i.torrent), {
      name: Option.getOrNull(i.name),
      ...(i.files ? { renameFiles: true } : {}),
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Call it something else in Arroxy, and with --files on the drive"));

const remove = Command.make(
  "remove",
  {
    torrents,
    files: Flag.ChoiceWithValue("files", [
      ["keep", "keep"],
      ["trash", "trash"],
      ["delete", "for_good"],
    ] as const).pipe(
      Flag.withDescription(
        "What becomes of the files Arroxy made: keep (without this flag), trash, or delete, for good",
      ),
      Flag.optional,
    ),
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const batch = i.torrents.map((id) => ({
        ref: refTo(id),
        ...Option.match(i.files, { onNone: () => ({}), onSome: (f) => ({ files: f }) }),
      }));
      yield* reportWrite(yield* core.call("remove", { batch }));
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Remove it; its files stay unless --files says otherwise"));

const wait = Command.make("wait", { torrents, timeout: timeoutFlag }, (i) =>
  Effect.gen(function* () {
    const code = yield* settleTorrents(i.torrents, Option.getOrUndefined(i.timeout));
    if (code !== exitCodes.done) return yield* new Exit({ code });
  }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Wait until it is downloaded or needs you (exit codes: 0 downloaded, 1 not there, 3 needs you, 5 timed out)",
  ),
);

const trackers = Command.make(
  "trackers",
  {
    torrent,
    add: address("add", "Ask this tracker too; repeat for more"),
    remove: address("remove", "Ask this one no more; repeat for more"),
  },
  (i) =>
    Effect.gen(function* () {
      const r = yield* read(i.torrent);
      const all = (r["trackers"] ?? []) as ReadonlyArray<Obj>;
      if (i.add.length + i.remove.length > 0) {
        const missing = i.remove.find((url) => !all.some((t) => t["url"] === url));
        if (missing !== undefined) return yield* usageSay("torrent.noTracker", { url: missing });
        const kept = all.filter((t) => !i.remove.includes(String(t["url"])));
        const tier = Math.max(-1, ...kept.map((t) => Number(t["tier"]))) + 1;
        return yield* edit(refTo(i.torrent), {
          trackers: [
            ...kept.map((t) => ({ url: t["url"], tier: t["tier"] })),
            ...i.add
              .filter((url) => !kept.some((t) => t["url"] === url))
              .map((url, n) => ({ url, tier: tier + n })),
          ],
        });
      }
      yield* emit("record", r, () =>
        all.length === 0
          ? say("torrent.trackersNone")
          : all
              .map((t) =>
                [
                  String(t["url"]),
                  ...(t["is"] === undefined
                    ? []
                    : [
                        say("torrent.tracker", {
                          is: String(t["is"]),
                          said: t["says"] !== undefined,
                          says: String(t["says"] ?? ""),
                        }),
                      ]),
                ].join("  "),
              )
              .join("\n"),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("List the trackers it asks, or add and remove some"));

const peers = Command.make(
  "peers",
  { torrent, add: address("add", "Connect to this address:port; repeat for more") },
  (i) =>
    Effect.gen(function* () {
      if (i.add.length > 0) return yield* edit(refTo(i.torrent), { addPeers: i.add });
      const r = yield* read(i.torrent);
      const all = (r["connected"] ?? []) as ReadonlyArray<Obj>;
      yield* emit("record", r, () =>
        all.length === 0
          ? say("torrent.peersNone")
          : all
              .map((p) =>
                say("torrent.peer", {
                  address: String(p["address"]).includes(":")
                    ? `[${String(p["address"])}]:${String(p["port"])}`
                    : `${String(p["address"])}:${String(p["port"])}`,
                  app: String(p["app"]),
                  percent: Math.floor(Number(p["has"]) * 100),
                  down: formatSpeed(language(), Number(p["down"])),
                  up: formatSpeed(language(), Number(p["up"])),
                }),
              )
              .join("\n"),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("List whom it is connected to now, or connect to more"));

const line = Command.make(
  "line",
  {
    to: Argument.Literals("place", ["front", "up", "down", "end"]).pipe(
      Argument.withDescription(
        "To the front of those that wait or to their end, or past the one before or after it",
      ),
    ),
    torrents,
  },
  (i) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const all: Array<Parameters<typeof movedInLine>[0][number]> = [];
      for (
        let after: string | undefined, first = true;
        first || after !== undefined;
        first = false
      ) {
        const page = (yield* core.call("find", {
          of: { _tag: "torrent", where: {} },
          ...(after === undefined ? {} : { page: { after } }),
        })) as { readonly records?: typeof all; readonly next?: string };
        all.push(...(page.records ?? []));
        after = page.next;
      }
      const named = all.filter((t) => i.torrents.includes(t.ref.id));
      const moved = movedInLine(named, i.to, all).map((t) => t.ref.id);
      // One that isn't there, or has no place, is said by the core.
      const rest = i.torrents.filter((id) => !named.some((t) => t.ref.id === id));
      if (moved.length + rest.length === 0)
        return yield* emit("record", { moved: [] }, () => say("torrent.staysInLine"));
      yield* editAll([...moved, ...rest].map(refTo), { line: i.to });
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Move torrents in the line of those that wait"));

const category = Command.make(
  "category",
  {
    torrent,
    category: Argument.String("category").pipe(
      Argument.withDescription("Which category, by its name; none without it"),
      Argument.optional,
    ),
  },
  (i) =>
    edit(refTo(i.torrent), { category: Option.getOrNull(i.category) }).pipe(
      Effect.catchTag("Refused", refused),
    ),
).pipe(Command.withDescription("Put it in a category, or without one, take it out of its own"));

const tag = Command.make(
  "tag",
  {
    torrents,
    add: address("add", "Put this tag on them; repeat for more"),
    remove: address("remove", "Take this one off; repeat for more"),
  },
  (i) =>
    i.add.length + i.remove.length === 0
      ? usageSay("torrent.noTags")
      : editAll(i.torrents.map(refTo), {
          ...(i.add.length === 0 ? {} : { addTags: i.add }),
          ...(i.remove.length === 0 ? {} : { removeTags: i.remove }),
        }).pipe(Effect.catchTag("Refused", refused)),
).pipe(Command.withDescription("Put tags on torrents, or take some off"));

/** The actions of a torrent these commands take the place of. */
export const torrentActionsOwn: ReadonlySet<string> = new Set([
  "remove",
  "remove_torrent",
  "trash_torrent",
  "delete_torrent",
  "move_files",
  "save_torrent_file",
]);
export const torrentCommands = [
  add,
  files,
  open,
  move,
  save,
  rename,
  line,
  category,
  tag,
  remove,
  wait,
  trackers,
  peers,
] as const;

// ---- Categories.

const which = Argument.String("torrent-category").pipe(
  Argument.withDescription("Which category, by its name or its id"),
);
/** The category `word` names: by its id, or else by its name. */
export const categoryRef = (word: string) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const of = { _tag: "torrent_category", where: {} };
    const page = (yield* core.call("find", { of })) as Obj;
    const all = (page["records"] as ReadonlyArray<Obj> | undefined) ?? [];
    const ids = all.map((c) => (c["ref"] as Obj)["id"]);
    const named = all.find((c) => wordKey(String(c["message"])) === wordKey(word));
    return (
      ids.includes(word) || named === undefined
        ? { _tag: "torrent_category", id: word }
        : named["ref"]
    ) as Obj;
  });
export const categoryCommands = [
  Command.make(
    "add",
    {
      name: Argument.String("name").pipe(Argument.withDescription("Its name")),
      folder: Flag.String("folder").pipe(
        Flag.withDescription("Where torrents added to it are saved"),
        Flag.optional,
      ),
    },
    (i) =>
      edit(
        { _tag: "torrent_category" },
        {
          name: i.name,
          ...Option.match(i.folder, { onNone: () => ({}), onSome: (f) => ({ folder: onCore(f) }) }),
        },
      ).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(Command.withDescription("Make one; arroxy torrent-category set says how it shares")),
  Command.make(
    "move",
    {
      which,
      folder: Argument.String("folder").pipe(
        Argument.withDescription("Its new folder; torrents that lie elsewhere stay there"),
      ),
    },
    (i) =>
      Effect.flatMap(categoryRef(i.which), (ref) =>
        edit(ref, { folder: onCore(i.folder), move: true }),
      ).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(Command.withDescription("Give it another folder, and move its torrents there")),
  Command.make("restore", { which }, (i) =>
    // No list has it, and another may have its name since: the core knows which one is meant.
    edit({ _tag: "torrent_category", id: i.which }, { restore: true }).pipe(
      Effect.catchTag("Refused", refused),
    ),
  ).pipe(Command.withDescription("Bring back one that was removed, until Arroxy's next start")),
] as const;
