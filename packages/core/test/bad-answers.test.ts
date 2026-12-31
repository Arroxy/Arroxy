// Each bad answer of bad-answers.ts, the whole way: the tool's own words go
// through its real adapter, Sites, the queue and Tasks, to the record a person
// reads.  The tools are stood in for, by what they once printed, and so are the
// core's own check whether a site answers, converting, and the clock, which the
// test moves.

import * as fs from "node:fs";
import { NodeFileSystem } from "@effect/platform-node";
import { tempFolder } from "@arroxy/dev/temp";
import { givenLinks } from "@arroxy/dev/givenLinks";
import type { Downloader, Instance } from "@arroxy/engine/downloader";
import { gallerydl } from "@arroxy/engine-gallerydl/gallerydl";
import { ytdlp } from "@arroxy/engine-ytdlp/ytdlp";
import { type Run, Spawner, type ToolName, type ToolRef } from "@arroxy/engine/values";
import { Clock, Effect, FileSystem, Layer, Logger, Scheduler, Sink, Stream } from "effect";
import { expect, it, vi } from "vitest";
import { type BadAnswer, badAnswers, type Said, START } from "./bad-answers.ts";
import { makeCore } from "./simulation/core.ts";
import type { Rec } from "./simulation/rules.ts";
import { idBytes, makeStill, type Still } from "./simulation/still.ts";

vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, randomBytes: (n: number) => idBytes.next?.(n) ?? real.randomBytes(n) };
});

const MINUTE = 60_000_000;
// Each downloader at a link has had its turn by then, at the slowest site's pacing.
const SETTLES = 30_000;
// Longer than any wait of Arroxy's own.
const LONGEST = 26 * 60 * MINUTE;
// The most often one thing is asked for in an hour of a trouble that may pass:
// seven tries, their waits growing, each of a file's known address and a new one.
const SELDOM = 14;
// As Arroxy ships it: which downloaders have a turn at each site.
const orders = JSON.parse(
  fs.readFileSync(new URL("../../../scripts/tools/orders.json", import.meta.url), "utf8"),
) as { readonly [site: string]: unknown };

const ref = (tool: ToolName, file: string): ToolRef => ({
  tool,
  version: "2026.12.12",
  dir: `/tools/${tool}`,
  files: { [file]: `/tools/${tool}/${file}` },
});
const tools: Run["tools"] = {
  "yt-dlp": ref("yt-dlp", "yt-dlp"),
  "gallery-dl": ref("gallery-dl", "gallery-dl"),
  "js-runtime": ref("js-runtime", "node"),
  ffmpeg: ref("ffmpeg", "ffmpeg"),
};

interface Asked {
  /** What for, by which downloader and as whom: alike, it is the same request again. */
  readonly what: string;
  readonly link: string;
  readonly at: number;
}

// A run of a tool that says what it is given, and never answers without.
const running = (said: Said | undefined, args: ReadonlyArray<string>, link: string) => {
  const gives = args.includes("--ignore-no-formats-error") ? said?.item : undefined;
  const stderr = said?.stderr ?? [];
  return {
    stdin: Sink.drain,
    stdout: Stream.fromIterable(
      gives === undefined ? (said?.stdout ?? []) : [JSON.stringify(gives)],
    ),
    stderr: Stream.fromIterable([
      // gallery-dl's own first word on a link, without which it had none.
      ...(said?.by === "gallery-dl" ? [`[gallery-dl][debug] Starting DataJob for '${link}'`] : []),
      ...(gives === undefined ? stderr : stderr.map((l) => l.replace(/^ERROR:/, "WARNING:"))),
    ]),
    exit: said === undefined ? Effect.never : Effect.succeed(gives === undefined ? said.exit : 0),
  };
};

// The real downloaders over tools that say what the row says of its link, and
// never answer for another.
const downloaders = (row: BadAnswer, still: Still, asked: Array<Asked>) => {
  // The adapters' own file calls, which the clock waits for.
  const files = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(
      FileSystem.FileSystem,
      (fs) =>
        new Proxy(fs, {
          get: (_, name) => {
            const call: unknown = Reflect.get(fs, name);
            if (typeof call !== "function") return call;
            return (...a: ReadonlyArray<unknown>) => {
              const does: unknown = call.apply(fs, a);
              return Effect.isEffect(does) ? still.awaited(does) : does;
            };
          },
        }),
    ),
  ).pipe(Layer.provide(NodeFileSystem.layer));
  const ask = (d: Downloader, kind: string, as: string, link: string) =>
    void asked.push({ what: `${kind} by ${d.id} ${as}`, link, at: still.now() });
  return [ytdlp, gallerydl].map((d): Downloader => {
    const spawner = Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.gen(function* () {
          const links = givenLinks(c.args, d.id === "yt-dlp" ? "--batch-file" : "--input-file");
          // A download goes by what the look-up found, not by the link.
          const fetching = c.args.includes("--load-info-json");
          const ours = fetching || links.at(-1) === row.link;
          const said = fetching ? row.fetched : row.said.find((s) => s.by === d.id);
          if (ours && said === undefined)
            return yield* Effect.die(`the row says nothing of this run: ${c.args.join(" ")}`);
          return running(ours ? said! : undefined, c.args, links.at(-1)!);
        }),
    });
    return {
      ...d,
      // Set up here, not by Host, which has none in a test.
      tools: { probe: [], fetch: [] },
      open: (key) =>
        d.open(key).pipe(
          Effect.map((inst): Instance => ({
            ...inst,
            // Only the row's own link gets as far as its file.
            fetch: (a) => {
              ask(d, "file", key.identity._tag, row.link);
              return inst.fetch({ ...a, run: { ...a.run, tools } });
            },
            probe: (a) => {
              // gallery-dl's adapter reads a time of day by the computer's own clock.
              vi.setSystemTime(still.now() / 1000);
              ask(d, "look-up", key.identity._tag, a.link);
              return inst.probe({ ...a, run: { ...a.run, tools } });
            },
          })),
          Effect.provide(Layer.merge(spawner, files)),
        ),
    };
  });
};

const seen = (r: Rec) => {
  const hold = r["state"]["wait"]?.["hold"] as Rec | undefined;
  if (hold !== undefined)
    return [hold["code"], hold["params"]?.["why"]].filter((x) => x !== undefined).join("/");
  return (r["state"]["failure"]?.["code"] as string | undefined) ?? r["state"]["_tag"];
};

/** What came of the row's link and of the other at its site, in the words of its `follows`. */
const play = async (row: BadAnswer) => {
  const still = makeStill(1, START);
  const asked: Array<Asked> = [];
  try {
    return await Effect.runPromise(
      Effect.gen(function* () {
        const core = yield* makeCore(
          tempFolder("bad-answer"),
          { engines: downloaders(row, still, asked), orders, answers: row.silent !== true },
          { probe: 4, network: 3 },
        );
        const idOf = (link: string) =>
          Effect.map(
            core.now.sql<{ readonly id: string; readonly input: string }>`
              SELECT id, input FROM tasks_tasks`,
            (rows) => rows.find((x) => (JSON.parse(x.input) as { url: string }).url === link)!.id,
          );
        if (row.account !== undefined) yield* core.signIn(row.account as never);
        yield* core.add([row.link]);
        yield* still.pass(SETTLES);
        const record = yield* core.record(yield* idOf(row.link));
        yield* core.add([row.other]);
        yield* still.pass(60_000);
        const wentOn = asked.some((a) => a.link === row.other);
        // It is never answered, so it would hold its place for good.
        if (wentOn) yield* core.write(yield* idOf(row.other), { want: "cancelled" } as never);
        const its = () => asked.filter((a) => a.link === row.link);
        // A silent site is asked twice before it counts as one.
        const settled = row.silent === true ? its().length : 0;
        // The site asked again: with the same request for the link, or, where
        // others wait too, for one of them.
        const next = () => {
          const same = its().find(
            (a, i, all) => i >= settled && all.findIndex((b) => b.what === a.what) < i,
          );
          const other = wentOn ? undefined : asked.find((a) => a.link === row.other);
          return same === undefined || (other !== undefined && other.at < same.at) ? other : same;
        };
        while (still.now() < START + (next() === undefined ? LONGEST : 60 * MINUTE))
          yield* still.pass(300_000);
        const at = next();
        const before = its().findLast((a) => at !== undefined && a.at < at.at);
        const minutes = at === undefined ? undefined : (at.at - before!.at) / MINUTE;
        const hour = its().filter((a) => a.at < START + 60 * MINUTE);
        // How often what it asked for most was asked for.
        const often = Math.max(...hour.map((a) => hour.filter((b) => b.what === a.what).length));
        return {
          sees: seen(record!),
          again:
            minutes === undefined
              ? "never"
              : minutes > 1
                ? Math.round(minutes)
                : often <= SELDOM
                  ? "soon"
                  : `${often} times in an hour`,
          others: wentOn ? "go on" : "wait",
        };
      }).pipe(
        Effect.scoped,
        Effect.provide(Logger.layer([])),
        Effect.provideService(Clock.Clock, still.clock),
        Effect.provideService(Scheduler.Scheduler, still.scheduler),
      ) as Effect.Effect<Record<keyof BadAnswer["follows"], string | number>, unknown>,
    );
  } finally {
    still.restore();
    vi.useRealTimers();
  }
};

it.each(badAnswers)(
  "$name: the person is told, and it and its site wait as promised",
  async (row) => expect(await play(row)).toEqual(row.follows),
);
