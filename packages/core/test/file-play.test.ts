// Playing a file from the disk (file-play.ts), on real files, a real database
// and the playback server on a real loopback port.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { type FilePlay, makeFilePlay } from "../src/file-play.ts";
import { makeFiles } from "../src/files.ts";
import type { By, Did, FileOwner } from "../src/owned.ts";
import type { PartDeps } from "../src/parts.ts";
import { makePlayback } from "../src/playback.ts";
import { noTextFiles } from "../src/text-files.ts";
import { openFresh } from "./fresh.ts";

const ten = Buffer.alloc(300 * 1024, "one-file!");
const own = (id: string): FileOwner => ({ _tag: "found_file", id });
const pdf = Buffer.alloc(300 * 1024, "%PDF-1.7 ");
const window = (session: string): By => ({ session, client: "renderer", agent: false, here: true });

// Two files of the person's own, a minute long each.
const setup = Effect.gen(function* () {
  const dir = fs.realpathSync(tempFolder("file-play"));
  const db = yield* openFresh(path.join(dir, "data"));
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const { sql } = db;
  const at = (id: string) => path.join(dir, `${id}.mp4`);
  for (const id of ["a", "b"]) {
    fs.writeFileSync(at(id), ten);
    yield* sql`INSERT INTO library_found (id, volume, path, opened, kind, size, mtime, since, seen_in, holds)
      VALUES (${id}, 'v', ${at(id)}, 1, 'video', ${ten.length}, 1, 1, 0, '{"arrived":{"duration":60}}')`;
  }
  const playback = makePlayback({ allowedHost: () => true, origin: "arroxy://renderer" });
  const server = http.createServer((req, res) => void playback.handle(req, res));
  yield* Effect.promise(
    () => new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done())),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      server.closeAllConnections();
      server.close();
    }),
  );
  fs.writeFileSync(path.join(dir, "1 Slides.pdf"), pdf);
  fs.writeFileSync(path.join(dir, "1 Plan.docx"), pdf);
  const files = makeFiles();
  // Runs before a file is opened, as the test says.
  const before: { run: Effect.Effect<void> } = { run: Effect.void };
  const play: FilePlay = yield* makeFilePlay({
    sql,
    host: {
      files: {
        ...files,
        openRead: (p: string, within: number) =>
          Effect.andThen(before.run, files.openRead(p, within)),
      },
    },
    playback,
    files: {
      ...noTextFiles,
      fileAt: (id: string) =>
        Effect.succeed(["a", "b"].includes(id) ? { path: at(id), driveAway: false } : undefined),
    },
    folders: {
      // By its name, as its ID.
      besideAt: (id: string) =>
        Effect.succeed(
          id.startsWith("1 ")
            ? { path: path.join(dir, id), driveAway: id.includes("away") }
            : undefined,
        ),
    },
  } as unknown as PartDeps & { readonly files: typeof noTextFiles });
  const port = (server.address() as AddressInfo).port;
  const asks = (media: string, headers: Record<string, string> = {}) =>
    Effect.promise(async () => {
      const r = await fetch(`http://127.0.0.1:${port}${media}`, { headers });
      const body = Buffer.from(await r.arrayBuffer());
      return { status: r.status, type: r.headers.get("content-type"), body };
    });
  const got = (media: string) => Effect.map(asks(media), ({ status, body }) => ({ status, body }));
  return { play, playback, at, got, asks, before, sql, dir };
});
const told = (did: Did) =>
  (
    did as unknown as {
      readonly more: { readonly playback: { readonly media: string }; leftAt?: number };
    }
  ).more;
const mediaOf = (did: Did) => told(did).playback.media;

it.live(
  "a window reads the one file it plays and nothing put in its place, until it plays another, stops, closes or the file leaves, and an AI agent or another computer reads none",
  () =>
    Effect.gen(function* () {
      const { play, playback, at, got, before } = yield* setup;
      const w = window("w");
      const start = (id: string, by = w) => Effect.map(play.play(own(id), by, false), mediaOf);

      expect(yield* play.play(own("a"), { ...w, agent: true }, false)).toMatchObject({
        code: "person_only",
      });
      expect(yield* play.play(own("a"), { ...w, here: false }, false)).toMatchObject({
        code: "not_opened",
        params: { why: "not_here" },
      });
      expect(yield* play.play(own("none"), w, false)).toMatchObject({ code: "not_found" });

      const first = yield* start("a");
      expect(yield* got(first)).toEqual({ status: 200, body: ten });
      const beside = yield* start("a", window("other"));
      const second = yield* start("b");
      expect((yield* got(first)).status).toBe(404);
      expect((yield* got(beside)).status).toBe(200);
      yield* play.stop(own("a"), w);
      expect((yield* got(second)).status).toBe(200);
      yield* play.stop(own("b"), w);
      expect((yield* got(second)).status).toBe(404);

      const third = yield* start("b");
      playback.endSession("w");
      expect((yield* got(third)).status).toBe(404);
      yield* play.leaving(own("a"));
      expect((yield* got(beside)).status).toBe(404);
      // It leaves while a play of it is under way.
      before.run = Effect.asVoid(
        Effect.forkDetach(play.leaving(own("a")), { startImmediately: true }),
      );
      expect(yield* play.play(own("a"), w, false)).toMatchObject({ code: "not_opened" });
      // The window stops it before it is there, or asks for another.
      before.run = Effect.asVoid(Effect.orDie(play.stop(own("a"), w)));
      expect(yield* play.play(own("a"), w, false)).toEqual({ _tag: "unchanged" });
      before.run = Effect.void;

      // Another file at its place, of the same size, and one a link there leads to.
      const replaced = yield* start("a");
      const secret = path.join(path.dirname(at("a")), "secret");
      fs.writeFileSync(secret, Buffer.alloc(ten.length, "secret"));
      fs.rmSync(at("a"));
      // A link to a file needs a privilege on Windows, which few people's accounts have.
      if (process.platform !== "win32") {
        fs.symlinkSync(secret, at("a"));
        expect(yield* got(replaced)).toEqual({ status: 502, body: Buffer.alloc(0) });
        fs.rmSync(at("a"));
      }
      fs.renameSync(secret, at("a"));
      expect(yield* got(replaced)).toEqual({ status: 502, body: Buffer.alloc(0) });
    }).pipe(Effect.scoped),
);

it.live(
  "a file goes on where it was left, and from its start once it was played to its last tenth, half a minute at most, which leaves it among those read",
  () =>
    Effect.gen(function* () {
      const { play, sql } = yield* setup;
      const leftAt = Effect.map(play.play(own("a"), window("w"), false), (did) => told(did).leftAt);
      expect(yield* leftAt).toBeUndefined();
      yield* play.left(own("a"), 12_000);
      yield* play.left(own("a"), 20_500);
      yield* play.left(own("gone"), 20_500);
      expect(yield* leftAt).toBe(20_500);
      yield* play.read(own("a"), true, window("w"));
      // Of a minute the last tenth is its end, of an hour the last half minute.
      yield* play.left(own("a"), 53_000);
      expect(yield* leftAt).toBe(53_000);
      yield* play.left(own("a"), 55_000);
      expect(yield* leftAt).toBeUndefined();
      yield* sql`UPDATE library_found SET holds = '{"arrived":{"duration":3600}}'`;
      yield* play.left(own("a"), 3_569_000);
      expect(yield* leftAt).toBe(3_569_000);
      yield* play.left(own("a"), 3_571_000);
      expect(yield* leftAt).toBeUndefined();
      // Played to its end, it is still among those read, until it is taken off them.
      const read = Effect.map(
        sql`SELECT 1 FROM play_places WHERE read IS NOT NULL`,
        (rows) => rows.length,
      );
      expect(yield* read).toBe(1);
      yield* play.read(own("a"), false, window("w"));
      expect(yield* read).toBe(0);
    }).pipe(Effect.scoped),
);

it.live(
  "a window shows one PDF beside what it plays, read in parts from an address of its own, until it shows another, stops or closes; no other kind of document, and none to an AI agent, another computer or once the file changed",
  () =>
    Effect.gen(function* () {
      const { play, playback, got, asks, dir } = yield* setup;
      const w = window("w");
      const slides = "1 Slides.pdf";
      const show = Effect.map(
        play.show(slides, w, false),
        (did) =>
          (
            did as unknown as {
              readonly more: { readonly document: { path: string; size: number } };
            }
          ).more.document,
      );
      expect(yield* play.show(slides, { ...w, agent: true }, false)).toMatchObject({
        code: "person_only",
      });
      for (const [id, by, why] of [
        [slides, { ...w, here: false }, "not_here"],
        ["1 Plan.docx", w, "not_shown"],
        ["1 away.pdf", w, "offline"],
        ["1 Gone.pdf", w, "no_file"],
      ] as const)
        expect(yield* play.show(id, by, false), id).toMatchObject({
          code: "not_opened",
          params: { why },
        });
      expect(yield* play.show("none", w, false)).toMatchObject({ code: "not_found" });

      const playing = mediaOf(yield* play.play(own("a"), w, false));
      const first = yield* show;
      expect(first.size).toBe(pdf.length);
      expect(yield* asks(first.path, { range: "bytes=1-7" })).toEqual({
        status: 206,
        type: "application/pdf",
        body: pdf.subarray(1, 8),
      });
      expect((yield* got(playing)).status).toBe(200);
      const second = yield* show;
      expect((yield* got(first.path)).status).toBe(404);
      yield* play.hide(slides, window("other"));
      expect((yield* got(second.path)).body).toEqual(pdf);
      yield* play.hide(slides, w);
      expect((yield* got(second.path)).status).toBe(404);
      expect((yield* got(playing)).status).toBe(200);

      const third = yield* show;
      playback.endSession("w");
      expect((yield* got(third.path)).status).toBe(404);
      const changed = yield* show;
      fs.writeFileSync(path.join(dir, slides), "another file");
      expect((yield* got(changed.path)).status).toBe(502);
    }).pipe(Effect.scoped),
);
