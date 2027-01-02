// Notes (ARCHITECTURE.md, Texts and answers): one Markdown note for each video
// in the folder the person picked, such as an Obsidian vault.
//
// What callers rely on:
// - Arroxy only ever adds, at a note's end, so what the person wrote in it
//   stays as it is, whatever fails and whichever program has it open.
// - It knows a note of its own by the property `arroxy` on its top, never by
//   its name alone.  It looks only among the names the video's note would have,
//   so one the person moved, renamed or took the property out of is theirs, and
//   a new one begins.  A file of theirs under such a name is left alone, and
//   the note gets a number.
// - A new note comes whole or not at all.
// - It makes no folder, and writes nowhere but in the one picked.
// - The file is the only home a note has.  What the page shows of it is read from
//   it each time, with whatever the person changed there (`momentsIn`).
// - No note has a name by which a program that writes code takes a file for its
//   orders, such as `CLAUDE.md`: a stranger names the video and says what is in it.

import { createHash } from "node:crypto";
import * as path from "node:path";
import { withoutTurns } from "@arroxy/engine/files";
import { Cause, Effect, type Scope, Semaphore } from "effect";
import { SqlError as Sql } from "effect/sql";
import type { Ask } from "./ask/ask.ts";
import { APPEND_MS, HEAD } from "./files.ts";
import { clock, sourceLine, linesNamed } from "./media-transcript.ts";
import { randomId } from "./ids.ts";
import { clashKey, fit } from "./names.ts";
import { notOpened } from "./file-serving.ts";
import { type ItemKey, OWN_SITE } from "./library.ts";
import type { By, Did, FileOwner, FileSeen, Offered } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import type { TextFiles } from "./text-files.ts";
import type { Which } from "./transcripts.ts";

type SqlError = Sql.SqlError;

export interface Notes {
  /** `what`: the write's `saveNote`, as the contract has it. */
  readonly save: (
    of: FileOwner,
    what: { readonly [k: string]: unknown },
    by: By,
    dryRun: boolean,
  ) => Effect.Effect<Did, SqlError>;
  /** What an item's note says by its moments, and where it is; undefined where there is none now. */
  readonly of: (item: ItemKey) => Effect.Effect<Kept | undefined>;
  /** The picture saved with the item's note at that moment. */
  readonly picture: (item: ItemKey, at: number) => Effect.Effect<Buffer | undefined>;
  /** Opens the item's note (host.ts, `openNote`). */
  readonly open: (item: ItemKey, by: By, dryRun: boolean) => Effect.Effect<Did>;
  /** Whether there is such a folder now, as the person gives it, to keep notes in. */
  readonly folderThere: (folder: string) => Effect.Effect<boolean>;
  /** What it offers on a file, among its record's actions; called for every row of a list, so from memory. */
  readonly offers: (seen: FileSeen) => ReadonlyArray<Offered>;
}

/** For a core that leaves notes out. */
export const noNotes: Notes = {
  save: () => Effect.succeed({ _tag: "skipped", code: "not_built", params: {} }),
  of: () => Effect.succeed(undefined),
  picture: () => Effect.succeed(undefined),
  open: () => Effect.succeed({ _tag: "skipped", code: "not_built", params: {} }),
  folderThere: () => Effect.succeed(true),
  offers: () => [],
};

/** What a note holds at one moment of its video. */
export interface Moment {
  /** In milliseconds. */
  readonly at: number;
  readonly text: string;
  /** What the video says there, which the person saved; else their own words. */
  readonly said?: true;
  /** The name of the picture beside the note. */
  readonly picture?: string;
}
export interface Kept {
  readonly path: string;
  readonly all: ReadonlyArray<Moment>;
}

/** What a note says of its video on its top. */
export interface About {
  /** The video, as the property `arroxy` names it: of letters, digits, `/`, `%` and marks YAML reads plainly. */
  readonly key: string;
  readonly title: string;
  readonly link: string | undefined;
  /** In milliseconds. */
  readonly length: number | undefined;
}

// ---- What a note holds.  Titles and captions are a stranger's words, and a
// note app acts on what it reads: it loads a picture's address, and add-ons of
// Obsidian run code between certain marks.  So every mark of theirs is written
// as the character it is.

const oneLine = (s: string) =>
  withoutTurns(s.replace(/[\s\p{Cc}\u2028\u2029]+/gu, " "))
    .toWellFormed()
    .trim();
// An answer names a moment in brackets, which a note, where it leads nowhere, has no use for.
const time = String.raw`(?:\d{1,3}:)?\d{1,2}:\d{2}`;
const TIMES = new RegExp(String.raw`\[(${time}(?:\s*[-\u2013,;]\s*${time})*)\]`, "gu");
const ONE_TIME = new RegExp(time, "gu");
// The bold and italics an answer may have (contract, records.ts, AiAnswerRecord), once `plain` made their marks characters.
const BOLD = /\\\*\\\*(.+?)\\\*\\\*/g;
const ITALIC = /\\\*(?!\s)((?:\\[^*]|[^\\*])+?)(?<!\s)\\\*/g;
/** `s` as Markdown that shows its characters and does nothing more. */
export const plain = (s: string): string =>
  oneLine(s)
    .replace(/[\\`*_[\]{}<#~=$%^&|]/g, (c) => (c === "<" ? "&lt;" : `\\${c}`))
    .replace(/^[-+>]/, "\\$&")
    // Two of them name a field to Dataview.
    .replace(/:(?=:)/g, ":\\")
    .replace(/^(\d+)([.)])/, "$1\\$2");
// A string as YAML takes it, which is as JSON writes it.  `<%` begins code of
// Templater's, which runs in a note as it comes.
const quoted = (s: string) => JSON.stringify(oneLine(s)).replaceAll("<", "\\u003c");

export const topOf = (a: About): string =>
  [
    "---",
    // A property that is a link by itself would be one in the person's vault.
    `title: ${quoted(a.title.replace(/\[(?=\[)/g, "[ "))}`,
    ...(a.link === undefined ? [] : [`link: ${quoted(a.link)}`]),
    ...(a.length === undefined ? [] : [`length: ${quoted(clock(a.length))}`]),
    `arroxy: ${a.key}`,
    "---",
    "",
    "",
  ].join("\n");
/** The video a file is the note of, by what it begins with; undefined for a file that is no note of Arroxy's. */
export const keyIn = (head: string): string | undefined => {
  const top = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(head)?.[1];
  // An app that wrote the properties anew may have put it in quotes.
  return top === undefined ? undefined : /^arroxy:[ \t]*(["']?)(\S+?)\1[ \t]*\r?$/m.exec(top)?.[2];
};
/** How long a note says its video is, as `topOf` writes it. */
const lengthIn = (head: string) => /^length:[ \t]*["']?([\d:]+)["']?[ \t]*\r?$/m.exec(head)?.[1];
/** What goes between a file that ends so and what is added to it: an empty line. */
const between = (tail: string) =>
  "\n".repeat(2 - Math.min(2, /\n*$/.exec(tail.replaceAll("\r", ""))![0].length));

// The names, less `.md`, of the files that programs such as Claude Code, Codex,
// Gemini CLI and Copilot read as orders in the folder they run in.
const orders: ReadonlySet<string> = new Set([
  "agent",
  "agents",
  "agents.override",
  "claude",
  "claude.local",
  "copilot-instructions",
  "crush",
  "crush.local",
  "gemini",
  "qwen",
  "replit",
  "skill",
  "warp",
]);
/** Whether a file system could open `stem` by one of those names: some take `ſ` for `s`, and read over what doesn't show. */
const isOrders = (stem: string) =>
  orders.has(clashKey(stem.replace(/\p{Default_Ignorable_Code_Point}/gu, "").toUpperCase()));

/** The name a video's note has, less its ending: one that a link in a note app can name, and no program's orders. */
export const stemOf = (title: string, folder: string, platform: NodeJS.Platform) => {
  const fitted = fit(
    [
      {
        field: "title",
        state: "present",
        text: oneLine(title).replace(/[#^]/g, " ").replaceAll("[", "(").replaceAll("]", ")"),
      },
    ],
    { folder, platform },
  );
  return fitted._tag === "fits" && isOrders(fitted.stem)
    ? { ...fitted, stem: `${fitted.stem} (video)` }
    : fitted;
};

/** The person's own words at a moment, as `momentsIn` reads them: `text` has no empty line, and `picture` is a file beside the note. */
const ownWords = (at: number, text: string, picture: string | undefined) =>
  `*${clock(at)}* ${text}\n${picture === undefined ? "" : `![](${addressOf(picture)})\n`}`;
// Obsidian reads back only what `encodeURI` writes: `%26` or `%2C` stays as it is,
// and it finds no such file.  `#` and `?`, which would end the name, are in none
// (`stemOf`).  A bracket in it could end the address early.
const addressOf = (name: string) => encodeURI(name).replaceAll("(", "%28").replaceAll(")", "%29");
const AT = String.raw`[*_](${time})[*_]`;
const OWN = new RegExp(String.raw`^${AT}[ \t]*([\s\S]*)$`, "u");
const SAID = new RegExp(String.raw`^([\s\S]*)${AT}$`, "u");
const PICTURE = /^!\[[^\]]*\]\(<?([^>]+?)>?\)$|^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/;
const msOf = (t: string) => t.split(":").reduce((n, part) => n * 60 + Number(part), 0) * 1000;
/** The characters Markdown shows for those `plain` wrote. */
const shown = (s: string) =>
  s.replace(/\\([\\`*_[\]{}<>#~=$%^&|:.)+-])/g, "$1").replaceAll("&lt;", "<");
/** At most this many moments of a note are read. */
const MOST = 500;
/**
 * The moments in a note, by their time: each paragraph that begins with one, as
 * the person's own words do, or is a quote that ends with one, as a saved line
 * does.  Any other is no moment, such as an answer or a whole transcript's, whose
 * times are bold.
 */
export const momentsIn = (note: string): ReadonlyArray<Moment> =>
  note
    .replace(/\r\n?/g, "\n")
    .replace(/^\uFEFF?---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, "")
    .split(/\n[ \t]*\n/)
    .flatMap((p): ReadonlyArray<Moment> => {
      const lines = p.split("\n").map((l) => l.trim());
      const words = lines.filter((l) => l !== "" && !PICTURE.test(l));
      if (words.length === 0) return [];
      if (words.every((l) => l.startsWith(">"))) {
        const its = SAID.exec(words.map((l) => l.slice(1).trim()).join("\n"));
        return its === null
          ? []
          : [{ at: msOf(its[2]!), text: shown(its[1]!.trimEnd()), said: true }];
      }
      const its = OWN.exec(words.join("\n"));
      if (its === null) return [];
      const [, one, other] = lines.map((l) => PICTURE.exec(l)).find((m) => m !== null) ?? [];
      const name = one === undefined ? other : decoded(one);
      // Only one that lies beside the note is the note's.
      const picture = name !== undefined && path.basename(name) === name ? name : undefined;
      return [
        {
          at: msOf(its[1]!),
          text: shown(its[2]!),
          ...(picture === undefined ? {} : { picture }),
        },
      ];
    })
    .toSorted((a, b) => a.at - b.at)
    .slice(0, MOST);
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** How wide a picture saved with a note is at most, in px. */
const WIDE = 1280;
/** What is read of a note, and of a picture beside it, at most, and how long their folder may take to answer. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const READ = 4 << 20;
const READ_MS = 5000;

const notSaved = (why: string): Did => ({
  _tag: "skipped",
  code: "note_not_saved",
  params: { why },
});
const gone: Did = { _tag: "skipped", code: "not_found", params: {} };
/** Room a drive keeps beside what is written, for what it writes of its own. */
const SPARE = 64 << 10;

/** Made once, for as long as the core runs (parts.ts). */
export const makeNotes = ({
  sql,
  host,
  settings,
  library,
  media,
  files,
  dataFolder,
  ask,
}: PartDeps & { readonly ask: Ask; readonly files: TextFiles }): Effect.Effect<
  Notes,
  never,
  Scope.Scope
> =>
  Effect.sync(() => {
    const disk = host.files;
    // Two at once could each begin a video's note.
    const oneAtATime = Semaphore.makeUnsafe(1);

    const keyOf = (site: string, id: string) =>
      [site, id].map((x) => encodeURIComponent(x.toWellFormed())).join("/");
    const aboutOf = (of: FileOwner) =>
      Effect.map(
        sql<{
          readonly site: string | null;
          readonly id: string | null;
          readonly link: string | null;
          readonly title: string | null;
          readonly length: number | null;
        }>`SELECT f.site, f.id, i.link, f.length,
            CASE json_type(i.catalog, '$.title') WHEN 'text' THEN i.catalog ->> '$.title' END AS title
          FROM ${
            of._tag === "result"
              ? sql`(SELECT r.item_site AS site, r.item_id AS id,
                  (SELECT max(arrived ->> '$.duration') * 1000 FROM library_files
                    WHERE result = r.id AND output = 'media') AS length
                FROM library_results r WHERE r.id = ${of.id} AND r.deleted IS NULL)`
              : sql`(SELECT item_site AS site, item_id AS id, lasts AS length
                FROM library_readable_files WHERE id = ${of.id})`
          } f LEFT JOIN library_items i ON i.site = f.site AND i.id = f.id`,
        ([r]): About | undefined =>
          r && {
            key: keyOf(r.site ?? of._tag, r.id ?? of.id),
            title: r.title ?? r.id ?? of.id,
            link: r.link === null || !/^https?:/i.test(r.link) ? undefined : r.link,
            length: r.length ?? undefined,
          },
      );

    // What is added, which ends its line; undefined where there is nothing of it any more.
    const saidOf = (
      of: FileOwner,
      what: { readonly [k: string]: unknown },
      by: By,
      picture: string | undefined,
    ) =>
      Effect.gen(function* () {
        if (typeof what["text"] === "string") {
          // A note is one paragraph, or what stands after an empty line in it would be none of it.
          const lines = what["text"].split(/\r\n?|\n/).filter((l) => l.trim() !== "");
          // The person's Markdown is theirs to write; an agent's may be a stranger's words.
          const text = lines.map((l) => (by.agent ? plain(l) : l.trimEnd())).join("\n");
          return text === "" ? undefined : ownWords(Number(what["at"]), text, picture);
        }
        if (typeof what["answer"] === "string") {
          const answer = yield* ask.answerText(what["answer"]);
          if (answer === undefined) return undefined;
          const { kind, question = "", text } = answer;
          const lines = (yield* library.passages(of.id, { lines: true })).flatMap(
            (p) => p.record().lines ?? [],
          );
          // A moment is that of the line it leads to on the page.
          const momentOf = (time: string) => {
            const ms = time.split(":").reduce((n, part) => n * 60 + Number(part), 0) * 1000;
            const line = linesNamed(lines, { from: ms, to: ms });
            return line === undefined || ms > lines.at(-1)!.end
              ? time
              : clock(lines[line.first]!.at);
          };
          // Its lists, headings, bold and italics stay; what it was made from is a stranger's, so the rest is as plain as that.
          const words = text
            .split(/\r?\n/)
            .map((l) => {
              const [mark = ""] = /^\s*(?:[-*+]|\d+[.)]|#{1,6})[ \t]+/.exec(l) ?? [];
              const rest = plain(
                l
                  .slice(mark.length)
                  .replace(TIMES, (_, its: string) => its.replace(ONE_TIME, momentOf)),
              );
              return `${mark}${rest.replace(BOLD, "**$1**").replace(ITALIC, "*$1*")}\n`;
            })
            .join("");
          // The person's question, or what was explained, which the video says.
          const asked =
            kind === "summary"
              ? ""
              : kind === "question"
                ? `**${plain(question)}**`
                : `> ${plain(question)}`;
          return asked === "" ? words : `${asked}\n\n${words}`;
        }
        if (what["whole"] !== undefined) {
          const which = what["whole"] as Which & Pick<Parameters<typeof sourceLine>[0], "source">;
          const under = what["under"] as string | undefined;
          const all = yield* library.passages(of.id, { transcript: which, lines: true, under });
          const its = all.flatMap((p) => {
            const { text, lines = [] } = p.record();
            const below = lines.flatMap((l) => ("under" in l ? l.under : [])).join(" ");
            // A translation alone has nothing for a line that couldn't be translated.
            return text.trim() === "" ? [] : [{ at: p.at, text, below }];
          });
          if (its.length === 0 || (under !== undefined && its.every((p) => p.below === "")))
            return undefined;
          return [
            plain(sourceLine({ ...which, inSpokenLanguage: true }, under)),
            ...its.map(
              ({ at, text, below }) =>
                `**${clock(at)}** ${plain(text)}${below === "" ? "" : `  \n${plain(below)}`}`,
            ),
          ]
            .map((l) => `${l}\n`)
            .join("\n");
        }
        const { from, to, transcript } = what["lines"] as {
          readonly from: number;
          readonly to: number;
          readonly transcript?: Which;
        };
        const lines = (yield* library.passages(of.id, {
          from,
          to: Math.max(to, from + 1000),
          transcript,
          lines: true,
        })).flatMap((p) => p.record().lines ?? []);
        const named = linesNamed(lines, { from, to });
        if (named === undefined) return undefined;
        const own = lines.slice(named.first, named.last + 1);
        return `> ${plain(own.map((l) => l.text).join(" "))} *${clock(own[0]!.at)}*\n`;
      });

    // Whether the note names a file of a folder the Library has no more: that folder
    // taken out and added again gives its files new names of Arroxy's own.
    const ofOneGone = (key: string) => {
      const [site, id] = key.split("/").map(decoded);
      return site !== OWN_SITE || id === undefined
        ? Effect.succeed(false)
        : Effect.map(
            sql`SELECT 1 FROM library_items WHERE site = ${site} AND id = ${id}`,
            (r) => r.length === 0,
          );
    };
    // The video's notes in the folder, as a rule one, each by the video it names, and the name
    // a new one gets.  With none, one of the same name and length that names a file that is gone
    // is this one's.
    const lookFor = (folder: string, a: Pick<About, "key" | "title" | "length">, within: number) =>
      Effect.gen(function* () {
        const fitted = stemOf(a.title, folder, process.platform);
        if (fitted._tag === "too_long") return yield* Effect.fail("too_long");
        const nameOf = (n: number) => `${fitted.stem}${n === 1 ? "" : ` (${n})`}.md`;
        const there = new Map(
          (yield* disk.entries(folder)).map((e) => [clashKey(e.name), e] as const),
        );
        // A number may be free below the note's own, as where a file of the person's went.
        let free: number | undefined;
        const its: Array<{ readonly at: string; readonly key: string }> = [];
        const others: Array<{ readonly at: string; readonly key: string }> = [];
        for (let n = 1, left = there.size; left >= 0; n++, left--) {
          const e = there.get(clashKey(nameOf(n)));
          if (e === undefined) free ??= n;
          if (e === undefined || e.dir) continue;
          const at = path.join(folder, e.name);
          const head = yield* disk.read(at, HEAD, within);
          const key = head && keyIn(head.toString());
          if (key === undefined) continue;
          if (key === a.key) its.push({ at, key });
          else if (
            a.length !== undefined &&
            lengthIn(head!.toString()) === clock(a.length) &&
            a.key.startsWith(`${OWN_SITE}/`)
          )
            others.push({ at, key });
        }
        for (const o of its.length === 0 ? others : [])
          if (yield* ofOneGone(o.key)) {
            its.push(o);
            break;
          }
        return { its, stem: fitted.stem, fresh: path.join(folder, nameOf(free!)) };
      });
    // Adds `said` to the video's note, or begins it, and answers where that is.
    const write = (folder: string, a: About, said: string): Effect.Effect<string, unknown> =>
      Effect.gen(function* () {
        const { its, fresh } = yield* lookFor(folder, a, APPEND_MS);
        for (const { at, key } of its) {
          const added = yield* disk.append(at, (now, tail) =>
            keyIn(now.toString()) === key ? between(tail.toString("latin1")) + said : undefined,
          );
          if (added) return at;
        }
        return yield* begin(folder, fresh, a, said);
      });
    // Saves what the video shows at `at` beside its note: its name there; undefined where
    // it shows nothing or can't be read now, and the note goes without.
    const keepPicture = (of: FileOwner, at: number, folder: string, a: About) =>
      Effect.gen(function* () {
        const file =
          of._tag === "found_file"
            ? yield* Effect.map(files.fileAt(of.id), (f) => (f?.driveAway ? undefined : f?.path))
            : yield* Effect.map(library.mainFile(of.id), (m) =>
                m?.state === "present" ? m.path : undefined,
              );
        if (file === undefined) return undefined;
        const to = path.join(dataFolder, `${randomId("frame")}.jpg`);
        const bytes = yield* Effect.ensuring(
          Effect.flatMap(
            media.pictureOf({
              file,
              kind: "video",
              length: undefined,
              to,
              width: WIDE,
              at: at / 1000,
            }),
            (did) => (did === "made" ? disk.read(to) : Effect.succeed(undefined)),
          ),
          Effect.ignore(disk.remove(to)),
        );
        if (bytes === undefined) return undefined;
        const { stem } = yield* lookFor(folder, a, APPEND_MS);
        const name = `${stem} ${clock(at).replaceAll(":", "-")}`;
        for (let n = 1; n < MOST; n++) {
          const its = `${name}${n === 1 ? "" : ` (${n})`}.jpg`;
          const did = yield* disk.createNew(path.join(folder, its), bytes);
          if (did === "made") return its;
          if (did === "too_long") return undefined;
        }
        return undefined;
      }).pipe(Effect.orElseSucceed(() => undefined));

    // The item's note and all its moments, as the folder has it now.
    const noteOf = (item: ItemKey): Effect.Effect<Kept | undefined> =>
      Effect.gen(function* () {
        const { value } = yield* settings.read("notes_folder");
        if (typeof value !== "string") return undefined;
        const [about] = yield* sql<{
          readonly title: string | null;
          readonly length: number | null;
        }>`
          SELECT CASE json_type(catalog, '$.title') WHEN 'text' THEN catalog ->> '$.title' END AS title,
            (SELECT max(lasts) FROM library_readable_files
              WHERE item_site = ${item.site} AND item_id = ${item.id}) AS length
          FROM library_items WHERE site = ${item.site} AND id = ${item.id}`;
        if (about === undefined) return undefined;
        const a = {
          key: keyOf(item.site, item.id),
          title: about.title ?? item.id,
          length: about.length ?? undefined,
        };
        const { its } = yield* lookFor(yield* host.folderAt(value), a, READ_MS);
        const at = its[0]?.at;
        const note = at === undefined ? undefined : yield* disk.read(at, READ, READ_MS);
        return note === undefined ? undefined : { path: at!, all: momentsIn(note.toString()) };
      }).pipe(Effect.orElseSucceed(() => undefined));

    // A new note, under another name until it is whole: one that note apps leave out.
    const begin = (folder: string, at: string, a: About, said: string) => {
      const key = createHash("sha256").update(a.key).digest("hex").slice(0, 16);
      const made = path.join(folder, `.arroxy-note_${key}`);
      const text = topOf(a) + said;
      const clear = Effect.ignore(disk.remove(made));
      return Effect.gen(function* () {
        // One a stop left there.
        yield* clear;
        if ((yield* disk.createNew(made, text)) !== "made") return yield* Effect.fail("taken");
        yield* disk.syncOnceLetGo(made);
        const named = yield* disk.link(made, at);
        // A drive without hard links takes the name alone first, and the note replaces that.
        if (named === "no_links") {
          if ((yield* disk.createNew(at)) !== "made") return yield* Effect.fail("taken");
          yield* Effect.onError(disk.rename(made, at), () => Effect.ignore(disk.removeIfEmpty(at)));
        } else if (named !== "linked") return yield* Effect.fail(named);
        yield* disk.syncNames([at]);
        return at;
      }).pipe(Effect.ensuring(clear));
    };

    const save = (
      of: FileOwner,
      what: { readonly [k: string]: unknown },
      by: By,
      dryRun: boolean,
    ) =>
      Effect.gen(function* () {
        const { value } = yield* settings.read("notes_folder");
        if (typeof value !== "string") return notSaved("no_folder");
        const folder = yield* host.folderAt(value);
        const about = yield* aboutOf(of);
        if (about === undefined) return gone;
        const said = yield* saidOf(of, what, by, undefined);
        if (said === undefined) return notSaved("nothing");
        const wrote = yield* Effect.gen(function* () {
          const there = yield* Effect.orElseSucceed(disk.stat(folder), () => undefined);
          if (there?.dir !== true) return notSaved("folder_gone");
          const room = yield* disk.room(folder);
          if (room === undefined) return notSaved("failed");
          if (room !== "untold" && room < Buffer.byteLength(said) + SPARE)
            return notSaved("failed");
          if (dryRun) return undefined;
          const picture =
            what["picture"] === true
              ? yield* keepPicture(of, Number(what["at"]), folder, about)
              : undefined;
          if (picture === undefined) return yield* write(folder, about, said);
          // A picture no note names would only be in the person's way.
          return yield* Effect.onError(
            write(folder, about, (yield* saidOf(of, what, by, picture))!),
            () => Effect.ignore(disk.remove(path.join(folder, picture))),
          );
        }).pipe(
          Effect.catchCause((c) =>
            Cause.hasInterrupts(c)
              ? Effect.failCause(c)
              : Effect.as(Effect.logWarning("note not saved", c), notSaved("failed")),
          ),
          oneAtATime.withPermits(1),
        );
        if (typeof wrote === "object") return wrote;
        const did: Did = {
          _tag: "changed",
          fields: ["saveNote"],
          ...(wrote === undefined
            ? {}
            : { notices: [{ code: "note_saved" as const, params: { path: wrote } }] }),
        };
        return did;
      });

    return {
      save: (of, what, by, dryRun) =>
        Effect.catch(save(of, what, by, dryRun), (e) =>
          Sql.isSqlError(e) ? Effect.fail(e) : Effect.die(e),
        ),
      of: noteOf,
      picture: (item, at) =>
        Effect.gen(function* () {
          const note = yield* noteOf(item);
          const its = note?.all.find((m) => m.at === at && m.picture !== undefined);
          if (its === undefined) return undefined;
          const bytes = yield* disk.read(
            path.join(path.dirname(note!.path), its.picture!),
            READ,
            READ_MS,
          );
          // The note may name any file there; only a JPEG, as Arroxy saves them, is served.
          return bytes?.subarray(0, 3).equals(JPEG) === true ? bytes : undefined;
        }).pipe(Effect.orElseSucceed(() => undefined)),
      open: (item, by, dryRun) =>
        Effect.gen(function* () {
          if (!by.here) return notOpened("not_here");
          const note = yield* noteOf(item);
          if (note === undefined) return notOpened("no_file");
          const did = yield* host.openNote(note.path, dryRun);
          return did === "opened" || did === "shown" || did === "no_app"
            ? ({ _tag: "changed", fields: ["openNote"] } as const)
            : notOpened(did === "missing" ? "no_file" : did);
        }),
      folderThere: (folder) =>
        Effect.flatMap(host.folderAt(folder), (at) => disk.stat(at)).pipe(
          Effect.map((s) => s?.dir === true),
          Effect.orElseSucceed(() => false),
        ),
      offers: ({ record }) => {
        const t = (
          (record["transcripts"] ?? []) as ReadonlyArray<Which & { readonly current?: boolean }>
        ).find((x) => x.current === true);
        if (t === undefined) return [];
        const whole = {
          source: t.source,
          ...(t.language === undefined ? {} : { language: t.language }),
        };
        return [{ code: "save_note", patch: { saveNote: { whole } } }];
      },
    };
  });
