// Saving to the person's notes (notes.ts), on real files and a real database.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { noAsk } from "../src/ask/ask.ts";
import { makeFiles } from "../src/files.ts";
import { makeNotes } from "../src/notes.ts";
import type { By, Did, FileOwner } from "../src/owned.ts";
import type { PartDeps } from "../src/parts.ts";
import { noTextFiles } from "../src/text-files.ts";
import { openFresh } from "./fresh.ts";

interface Said {
  readonly at: number;
  readonly end: number;
  readonly text: string;
  /** Its translation, which is read only where it is asked for. */
  readonly under?: string;
}
const person: By = { session: "s", client: "renderer", agent: false, here: true };
const jpeg = Buffer.from([0xff, 0xd8, 0xff]);
const first = { at: 1000, end: 5000, text: "You need two brushes." };
const second = { at: 65_000, end: 70_000, text: "Tape the paper to a board." };

// Two videos of one name, and the folder a person picked.
const setup = (title = "Brushes and paper", lines: ReadonlyArray<Said> = [first, second]) =>
  Effect.gen(function* () {
    const dir = fs.realpathSync(tempFolder("notes"));
    const db = yield* openFresh(path.join(dir, "data"));
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const { sql } = db;
    for (const id of ["a", "b"]) {
      yield* sql`INSERT INTO library_items (site, id, link, catalog)
        VALUES ('youtube', ${id}, ${`https://example.com/${id}`}, ${JSON.stringify({ title })})`;
      yield* sql`INSERT INTO library_found (id, volume, path, opened, kind, size, mtime, since, seen_in, item_site, item_id, holds)
        VALUES (${id}, 'v', ${`${id}.mp4`}, 1, 'video', 1, 1, 1, 0, 'youtube', ${id}, '{"arrived":{"duration":754}}')`;
    }
    const folder = path.join(dir, "Vault");
    fs.mkdirSync(folder);
    const notes = yield* makeNotes({
      sql,
      host: {
        files: makeFiles(),
        folderAt: (p: string) => Effect.succeed(p.replace(/^~/, dir)),
      },
      settings: { read: () => Effect.succeed({ value: "~/Vault" }) },
      library: {
        passages: (_of: string, where: { readonly under?: string }) =>
          Effect.succeed([
            {
              at: lines[0]!.at,
              record: () => ({
                text: lines.map((l) => l.text).join(" "),
                lines: lines.map(({ under, ...l }) =>
                  where.under === undefined ? l : { ...l, under },
                ),
              }),
            },
          ]),
      },
      ask: {
        ...noAsk,
        answerText: () =>
          Effect.succeed({
            kind: "question",
            question: "Which *paper*?",
            text: "- *Any* **thick** paper [1:09], 2 * 3",
          }),
      },
      files: {
        ...noTextFiles,
        fileAt: (id: string) => Effect.succeed({ path: `${id}.mp4`, driveAway: false }),
      },
      dataFolder: dir,
      media: {
        pictureOf: ({ file, to, at }: { file: string; to: string; at?: number }) =>
          Effect.sync(() => {
            fs.writeFileSync(to, Buffer.concat([jpeg, Buffer.from(`${file} at ${at}`)]));
            return "made" as const;
          }),
      },
    } as unknown as Parameters<typeof makeNotes>[0] & PartDeps);
    const save = (id: string, what: object): Effect.Effect<Did, unknown> =>
      notes.save({ _tag: "found_file", id } satisfies FileOwner, { ...what }, person, false);
    const line = (l: Said) => ({ lines: { from: l.at, to: l.end } });
    const at = (name: string) => path.join(folder, name);
    return {
      sql,
      notes,
      save,
      line,
      at,
      folder,
      read: (name: string) => fs.readFileSync(at(name), "utf8"),
    };
  });

const top = `---
title: "Brushes and paper"
link: "https://example.com/a"
length: "12:34"
arroxy: youtube/a
---

`;

it.effect(
  "a line, all that is said between two times, or an answer with its question goes to the end of its video's note as the page shows it, and all the person wrote there stays",
  () =>
    Effect.gen(function* () {
      const { save, line, folder, read, at } = yield* setup();
      expect(yield* save("a", line(first))).toMatchObject({
        notices: [{ code: "note_saved", params: { path: at("Brushes and paper.md") } }],
      });
      expect(read("Brushes and paper.md")).toBe(`${top}> You need two brushes. *0:01*\n`);

      // As an app leaves it that wrote the properties anew, with no line end after the last word.
      const theirs = `${top.replaceAll("\n", "\r\n").replace("youtube/a", '"youtube/a"')}Mine: paper 300 g`;
      fs.writeFileSync(at("Brushes and paper.md"), theirs);
      yield* save("a", line(second));
      expect(read("Brushes and paper.md")).toBe(
        `${theirs}\n\n> Tape the paper to a board. *1:05*\n`,
      );
      // A stretch whose ends fall inside lines takes those lines whole.
      yield* save("a", { lines: { from: 2000, to: 66_000 } });
      expect(read("Brushes and paper.md")).toMatch(
        /\n> You need two brushes\. Tape the paper to a board\. \*0:01\*\n$/,
      );
      // Its time is that of the line it leads to, as on the page.
      yield* save("a", { answer: "said" });
      expect(read("Brushes and paper.md")).toMatch(
        /\n\n\*\*Which \\\*paper\\\*\?\*\*\n\n- \*Any\* \*\*thick\*\* paper 1:05, 2 \\\* 3\n$/,
      );
      expect(fs.readdirSync(folder)).toEqual(["Brushes and paper.md"]);
    }),
);

it.effect(
  "a file's note goes on once its folder was taken out of the Library and added again, and never that of a file still there or of another length",
  () =>
    Effect.gen(function* () {
      const { sql, notes, save, folder } = yield* setup();
      // As the Library names the files of a folder: anew each time it is added.
      const named = (file: string, id: string) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO library_items (site, id, link, catalog)
            VALUES ('folder', ${id}, '', '{"title":"Brushes"}')`;
          yield* sql`UPDATE library_found SET item_site = 'folder', item_id = ${id} WHERE id = ${file}`;
        });
      const textsOf = (id: string) =>
        Effect.map(notes.of({ site: "folder", id }), (n) => n?.all.map((m) => m.text));
      yield* named("a", "one");
      yield* save("a", { at: 1000, text: "Wet it first" });
      yield* named("b", "two");
      expect(yield* textsOf("two")).toBeUndefined();

      yield* named("a", "one-again");
      yield* sql`DELETE FROM library_items WHERE id = 'one'`;
      expect(yield* textsOf("one-again")).toEqual(["Wet it first"]);
      yield* save("a", { at: 2000, text: "Then dry it" });
      expect(yield* textsOf("one-again")).toEqual(["Wet it first", "Then dry it"]);
      expect(fs.readdirSync(folder)).toEqual(["Brushes.md"]);
      yield* sql`UPDATE library_found SET holds = '{"arrived":{"duration":9}}' WHERE id = 'b'`;
      expect(yield* textsOf("two")).toBeUndefined();
    }),
);

it.effect(
  "a file of the person's under a note's name, a note they renamed and another video's note stay as they are",
  () =>
    Effect.gen(function* () {
      const { save, line, folder, read, at } = yield* setup();
      fs.writeFileSync(at("brushes and paper.md"), "My own shopping list");
      yield* save("a", line(first));
      yield* save("b", line(first));
      fs.renameSync(at("Brushes and paper (2).md"), at("Painting.md"));
      const before = new Map(fs.readdirSync(folder).map((n) => [n, read(n)]));

      // The renamed one is theirs now, so another begins; then that one goes on.
      yield* save("a", line(first));
      yield* save("a", line(second));
      for (const [name, text] of before) expect(read(name)).toBe(text);
      expect(read("Brushes and paper (2).md")).toBe(
        `${top}> You need two brushes. *0:01*\n\n> Tape the paper to a board. *1:05*\n`,
      );
      expect(fs.readdirSync(folder)).toHaveLength(4);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each(["CLAUDE", "Agents", "claude.local"])(
  "a video called %s gets a note that no coding program takes for its orders, and the next save finds it again",
  (title) =>
    Effect.gen(function* () {
      const { save, line, folder, read } = yield* setup(title);
      yield* save("a", line(first));
      yield* save("a", line(second));
      expect(fs.readdirSync(folder)).toEqual([`${title} (video).md`]);
      expect(read(`${title} (video).md`)).toMatch(/two brushes[^]*Tape the paper/);
    }),
);

it.effect(
  "what a video says and is called, and its translation under each part, does nothing in the note but be read",
  () =>
    Effect.gen(function* () {
      const evil =
        "<%* run() %> ![x](https://example.com/seen) `$= run()` <img src=x> [[#^a]] due:: 1";
      const { save, folder, read } = yield* setup(evil, [
        { ...first, text: evil, under: `- ${evil}` },
      ]);
      yield* save("a", { whole: { source: "speech", language: "en" }, under: "de" });
      const [name] = fs.readdirSync(folder);
      const text = read(name!);
      // On its top it is a string in quotes, which only Templater would look into.
      expect(text).not.toMatch(/<|\[\[/);
      expect(text.split("\n---\n")[1]).not.toMatch(/(?<!\\)[`[]|::/);
      expect(text).toMatch(
        /Written from the sound, English, with a translation into German\n\n\*\*0:01\*\* &lt;\\%.* {2}\n\\- &lt;\\%.*\n$/,
      );
      expect(name).not.toMatch(/[<>#^[\]]/);
    }),
);

it.effect(
  "the person's own words at a moment go to the note with the picture shown there, and the note as it is in their folder says what the page shows: what they changed, added or took out there, and the lines they saved, but no answer and no file that isn't the note's picture",
  () =>
    Effect.gen(function* () {
      const title = "Brushes (and) paper, pen & ink + 2 = $5 @ home; 100%";
      const { notes, save, line, folder, read, at } = yield* setup(title);
      const item = { site: "youtube", id: "a" };
      const name = `${title}.md`;
      expect(yield* notes.of(item)).toBeUndefined();
      yield* save("a", {
        at: 9000,
        text: "Hold it **far** from the tip\n\nand relax",
        picture: true,
      });
      yield* save("a", { at: 4000, text: "Cold-pressed, 300 g" });
      yield* save("a", line(second));
      yield* save("a", { answer: "said" });
      expect(read(name).split("\n---\n\n")[1]).toMatch(
        /^\*0:09\* Hold it \*\*far\*\* from the tip\nand relax\n!\[\]\(Brushes%20%28and%29%20paper,%20pen%20&%20ink%20\+%202%20=%20\$5%20@%20home;%20100%25%200-09\.jpg\)\n\n\*0:04\* Cold-pressed, 300 g\n/,
      );
      expect(yield* notes.of(item)).toEqual({
        path: at(name),
        all: [
          { at: 4000, text: "Cold-pressed, 300 g" },
          {
            at: 9000,
            text: "Hold it **far** from the tip\nand relax",
            picture: `${title} 0-09.jpg`,
          },
          { at: 65_000, text: "Tape the paper to a board.", said: true },
        ],
      });
      expect((yield* notes.picture(item, 9000))?.subarray(3).toString()).toBe("a.mp4 at 9");
      expect(yield* notes.picture(item, 4000)).toBeUndefined();

      // As another app leaves it, with a word changed, a note taken out and one of theirs put in.
      fs.writeFileSync(
        at(name),
        read(name)
          .replace("300 g", "640 g")
          .replace(
            /\*0:09\*[^]*?jpg\)\n/,
            "_1:02:03_ ![[../secret.jpg]] Theirs\n![[list.jpg]]\n\n*9999999:00:00* No time\n",
          )
          .replaceAll("\n", "\r\n"),
      );
      fs.writeFileSync(at("list.jpg"), "My shopping list");
      expect((yield* notes.of(item))?.all).toEqual([
        { at: 4000, text: "Cold-pressed, 640 g" },
        { at: 65_000, text: "Tape the paper to a board.", said: true },
        { at: 3_723_000, text: "![[../secret.jpg]] Theirs", picture: "list.jpg" },
      ]);
      expect(yield* notes.picture(item, 3_723_000)).toBeUndefined();

      // An agent's words may be a stranger's, so nothing in them acts.
      yield* notes.save(
        { _tag: "found_file", id: "b" },
        { at: 0, text: "![](https://example.com/x.png) <% run %>" },
        { ...person, agent: true },
        false,
      );
      expect(read(`${title} (2).md`)).toMatch(
        /\*0:00\* !\\\[\\\]\(https:\/\/example\.com\/x\.png\) &lt;\\% run \\%>\n$/,
      );
      expect(fs.readdirSync(folder)).toHaveLength(4);
    }),
);
