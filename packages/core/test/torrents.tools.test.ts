// Torrents by the real aria2-next, each side started as the daemon starts it: files of
// the test's own go from one to the other, which is told where the first one is.

import { createHash, randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schedule } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { goesWithout, unpackDevTool } from "@arroxy/dev/tools";
import { aria2Swarm } from "@arroxy/engine-aria2/swarm";
import type { FilePriority } from "@arroxy/engine/swarm";
import type { ToolRef } from "@arroxy/engine/values";
import { spawnerWith } from "../../engine-ytdlp/test/tools.ts";
import { ben } from "./torrents.fake.ts";
import { setupWith } from "./torrents.lab.ts";

const without = goesWithout("aria2-next");
let tool: ToolRef;

beforeAll(async () => {
  tool = await unpackDevTool("aria2-next", tempFolder("aria2-next"));
});

const freePort = Effect.promise(
  () =>
    new Promise<number>((done) => {
      const s = net.createServer();
      s.listen(0, "127.0.0.1", () => {
        const { port } = s.address() as net.AddressInfo;
        s.close(() => done(port));
      });
    }),
);

// The same each time for a seed.
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const PIECE = 64 * 1024;
// Small ones lie in one piece with their neighbours, which a program writes apart from
// them while those are off.
const SIZES = [1, 700, 300_000, 16_385, 20, 3_000_000, 65_536, 1_400, 900_000, 5];
/**
 * A torrent of files that hold what no other does, and those files.  Its name is no other's
 * either: each side says on the home network what it has, where another machine may run this too.
 */
const made = (of: string, seed: number) => {
  const name = `${of} ${randomUUID()}`;
  const r = random(seed);
  const files = new Map(
    SIZES.map((size, i) => [
      `part ${i % 3}/${i}.bin`,
      Buffer.from(Array.from({ length: size }, () => Math.floor(r() * 256))),
    ]),
  );
  const all = Buffer.concat([...files.values()]);
  const pieces = Buffer.concat(
    Array.from({ length: Math.ceil(all.length / PIECE) }, (_, i) =>
      createHash("sha1")
        .update(all.subarray(i * PIECE, (i + 1) * PIECE))
        .digest(),
    ),
  );
  const info = {
    name,
    "piece length": PIECE,
    pieces,
    files: [...files].map(([p, b]) => ({ length: b.length, path: p.split("/") })),
  };
  const v1 = createHash("sha1").update(ben(info)).digest("hex");
  return {
    name,
    files,
    bytes: new Uint8Array(ben({ info })),
    link: `magnet:?xt=urn:btih:${v1}`,
  };
};
type Made = ReturnType<typeof made>;

/** One Arroxy's torrents, which get them from the one that listens on `from`. */
const arroxy = (from?: number) =>
  Effect.gen(function* () {
    const began: Array<ChildProcess> = [];
    const port = yield* freePort;
    const lab = yield* setupWith({
      tool,
      program: aria2Swarm,
      spawner: spawnerWith((p) => void began.push(p)),
    });
    for (const [key, value] of [
      ["incoming_port", port],
      ["torrents.home_network", true],
      ["torrents.dht", false],
      ["torrents.peer_exchange", false],
      ["torrents.ask_router", false],
    ] as const)
      yield* lab.set(key, value);
    const { torrents } = lab.started;
    const folder = path.join(lab.root, "in");
    // Again and again, as the program forgets it where it begins a torrent anew.  No tracker
    // does: those on this computer are never asked.
    if (from !== undefined)
      yield* torrents.list.pipe(
        Effect.flatMap((all) =>
          Effect.forEach(all, ({ id }) =>
            Effect.ignore(
              torrents.ofRunning(id, undefined, (s) => s.addPeers(id, [`127.0.0.1:${from}`])),
            ),
          ),
        ),
        Effect.ignore,
        Effect.repeat(Schedule.spaced("1 second")),
        Effect.forkScoped,
      );
    /** Which of the torrent's wanted files aren't what they are to be. */
    const wrong = (t: Made, wanted: ReadonlyArray<FilePriority> = []) =>
      [...t.files].flatMap(([p, b], i) => {
        const file = path.join(folder, t.name, p);
        return wanted[i] === "off" || (fs.existsSync(file) && fs.readFileSync(file).equals(b))
          ? []
          : [`${p}: ${fs.existsSync(file) ? fs.statSync(file).size : "not there"} of ${b.length}`];
      });
    const finished = (id: string) =>
      Effect.gen(function* () {
        for (let i = 0; i < 900; i++) {
          const t = yield* torrents.get(id);
          if (t?.stage === "finished") return;
          yield* Effect.sleep("100 millis");
        }
        const t = yield* torrents.get(id);
        return yield* Effect.die(
          new Error(`never finished: ${JSON.stringify([t, torrents.now(id)])}`),
        );
      });
    /** Shares what it has already. */
    const shares = (t: Made) =>
      Effect.gen(function* () {
        for (const [p, b] of t.files) {
          const file = path.join(folder, t.name, p);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, b);
        }
        const { id } = yield* torrents.add({
          given: { _tag: "file", bytes: t.bytes },
          folder,
          there: true,
          // What is fetched twice, as after a program is killed, would end its sharing.
          rule: { _tag: "ever" },
        });
        yield* finished(id);
        return id;
      });
    return { ...lab, port, torrents, folder, began, wrong, finished, shares };
  });

describe.skipIf(without)("torrents by the real aria2-next", { timeout: 300_000 }, () => {
  it.live("one comes whole from another Arroxy, and nothing of the program's stays", () =>
    Effect.gen(function* () {
      const t = made("Ours", 1);
      const a = yield* arroxy();
      yield* a.shares(t);
      const b = yield* arroxy(a.port);
      const { id } = yield* b.torrents.add({
        given: { _tag: "file", bytes: t.bytes },
        folder: b.folder,
      });
      yield* b.finished(id);
      expect(b.wrong(t)).toEqual([]);
      expect(a.wrong(t)).toEqual([]);
      expect(fs.readdirSync(path.join(b.folder, t.name)).filter((n) => n.startsWith("."))).toEqual(
        [],
      );
    }),
  );

  // What a link holds is asked of whoever the home network knows, which the build
  // machines' Windows never hears of.
  describe.skipIf(process.platform === "win32")("by a link", () => {
    it.live("one comes by its link alone", () =>
      Effect.gen(function* () {
        const t = made("Linked", 4);
        const a = yield* arroxy();
        yield* a.shares(t);
        const b = yield* arroxy(a.port);
        const { id } = yield* b.torrents.add({
          given: { _tag: "link", link: t.link },
          folder: b.folder,
        });
        yield* b.finished(id);
        expect(b.wrong(t)).toEqual([]);
      }),
    );
  });

  it.live("files switched and the torrent paused as it comes: what is called finished is", () =>
    Effect.gen(function* () {
      const t = made("Switched", 2);
      const a = yield* arroxy();
      yield* a.shares(t);
      const b = yield* arroxy(a.port);
      const r = random(7);
      const { id } = yield* b.torrents.add({
        given: { _tag: "file", bytes: t.bytes },
        folder: b.folder,
      });
      yield* b.torrents.tune(id, { down: 600_000 });
      const wait = (most: number) => Effect.sleep(Math.floor(r() * most));
      for (let n = 0; n < 25; n++) {
        const wanted = SIZES.map((): FilePriority => (r() < 0.5 ? "off" : "normal"));
        if (!wanted.includes("normal")) wanted[1] = "normal";
        yield* b.torrents.prefer(
          id,
          wanted.map((p, i) => [i, p] as const),
        );
        yield* wait(900);
        if (r() < 0.5) {
          yield* b.torrents.pause([id]);
          yield* wait(600);
          yield* b.torrents.resume([id]);
        }
        yield* wait(900);
        if (n % 5 === 4) yield* b.finished(id);
        // By what is wanted now: a file may have been switched on since it was finished.
        const now = yield* b.torrents.get(id);
        if (now?.stage === "finished") expect(b.wrong(t, wanted), `round ${n}`).toEqual([]);
      }
      yield* b.torrents.tune(id, {});
      yield* b.torrents.prefer(
        id,
        SIZES.map((_, i) => [i, "normal"] as const),
      );
      yield* b.finished(id);
      expect(b.wrong(t)).toEqual([]);
    }),
  );

  it.live("a program that is ended from outside is begun anew, and the torrent goes on", () =>
    Effect.gen(function* () {
      const t = made("Ended", 3);
      const a = yield* arroxy();
      yield* a.shares(t);
      const b = yield* arroxy(a.port);
      const { id } = yield* b.torrents.add({
        given: { _tag: "file", bytes: t.bytes },
        folder: b.folder,
      });
      yield* b.torrents.tune(id, { down: 500_000 });
      for (let n = 1; n <= 2; n++) {
        while ((yield* b.torrents.get(id))!.done < n * 400_000) yield* Effect.sleep("100 millis");
        const last = b.began.at(-1)!;
        last.kill("SIGKILL");
        while (b.began.at(-1) === last) yield* Effect.sleep("100 millis");
      }
      yield* b.torrents.tune(id, {});
      yield* b.finished(id);
      expect(b.wrong(t)).toEqual([]);
      expect(b.began.length).toBeGreaterThanOrEqual(3);
    }),
  );
});
