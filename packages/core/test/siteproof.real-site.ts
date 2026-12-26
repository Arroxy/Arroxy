// YouTube's site proof judged by YouTube itself: Arroxy's
// provider inside the real yt-dlp asks, and Sites' real minter answers.
//
// Anonymous: Sites' real minter makes the proof on jsdom without `canvas`,
// its requests made on the route's client, and YouTube serves what the
// proof guards.  yt-dlp alone picks its clients, and for a public
// video its default needs no proof (2026.11.23 picks `visionos`), so this
// forces the `tv_simply` client, whose DASH streams YouTube serves only
// with a proof, on one short, stable public video.  Measured 2026-12-04
// with yt-dlp 2026.11.23 from a residential exit (the old mweb case failed
// the same from there, so the exit was no cause): without a proof
// `tv_simply` offers only the muxed 240p stream (18), and yt-dlp warns that
// its https formats "require a GVS PO Token which was not provided"; with
// one, six DASH pictures and DASH sounds too.  What the other clients
// did then: `mweb`, `web_embedded`, `android` and `ios` get SABR-only
// streaming (yt-dlp issue 12482), so they offer no DASH picture with a
// proof or without, and measure nothing; `web` and `web_safari` offer no
// formats; `android_vr` skips its https formats and never asks the
// provider for the proof; `visionos` needs none.
//
// Signed in, YouTube refuses the anonymous minter's proof (403, measured
// three times on 2026-11-14 and 15), so Sites answers a signed-in ask none;
// the black-box suite's signed-in download fails, naming why, once
// yt-dlp asks for one signed in.  Runs with the real-site suite only
// (vitest.real-site.config.ts).

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { NodeHttpClient } from "@effect/platform-node";
import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import { unpackDevTool } from "@arroxy/dev/tools";
import { Spawner, type ToolRef } from "@arroxy/engine/values";
import { ISOLATION, SITE_PROOF, siteProofPlugins } from "@arroxy/engine-ytdlp/ytdlp";
import { makeMinters, type Minters } from "../src/minter.ts";
import { SITE_PROOF_AGENT } from "../src/sites.ts";
import { makeSpawner } from "../src/spawner.ts";
import { openFresh } from "./fresh.ts";

type Obj = { readonly [k: string]: any };

const VIDEO_ID = "jNQXAC9IVRw";
const VIDEO = `https://www.youtube.com/watch?v=${VIDEO_ID}`;

const made: Array<string> = [];
const tempFolder = (name: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `arroxy-rs-${name}-`));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

let ytdlp: ToolRef;
let bgutils: ToolRef;
// The test's own Node, as the daemon's binary in Node mode runs the minter.
const js: ToolRef = {
  tool: "js-runtime",
  version: process.version,
  dir: path.dirname(process.execPath),
  files: { node: process.execPath },
};
beforeAll(async () => {
  ytdlp = await unpackDevTool("yt-dlp", tempFolder("yt-dlp"));
  bgutils = await unpackDevTool("bgutils", tempFolder("bgutils"));
});

interface Ran {
  readonly exit: number | null;
  readonly info: Obj | undefined; // the -J or -j dump
  readonly proofs: number; // how many of the provider's asks got a proof
  readonly stderr: string;
}
// The real yt-dlp on the tv_simply client, as the engine runs it (its isolation
// flags, Node as its JS runtime), with each ask of its provider answered by
// `minters` when given, a failed mint answered with none; without them the
// provider isn't loaded at all.  The process ends with the effect.
const ytdlpGuarded = (minters: Minters | undefined, more: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const plugins = siteProofPlugins(ytdlp);
    if (plugins === undefined) throw new Error("this yt-dlp carries no site-proof provider");
    const args = [
      ...ISOLATION,
      ...(minters === undefined ? [] : ["--plugin-dirs", plugins]),
      "--no-playlist",
      "--cache-dir",
      tempFolder("cache"),
      "--no-js-runtimes",
      "--js-runtimes",
      `node:${process.execPath}`,
      "--extractor-args",
      "youtube:player_client=tv_simply",
      ...more,
      "--",
      VIDEO,
    ];
    const answer = (binding: string) =>
      minters === undefined
        ? Promise.resolve(Option.none<string>())
        : Effect.runPromise(
            minters.proof({
              site: "youtube",
              route: "direct",
              home: "https://www.youtube.com/",
              client,
              tools: { bgutils, js },
              binding,
            }),
          ).then(
            ({ proof }) => proof,
            () => Option.none<string>(),
          );
    return yield* Effect.callback<Ran>((resume) => {
      const p = spawn(ytdlp.files["yt-dlp"]!, args, {
        env: { ...process.env, ...ytdlp.env },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let proofs = 0;
      p.stdout.on("data", (b: Buffer) => (stdout += b.toString("utf8")));
      readline.createInterface({ input: p.stderr }).on("line", (line) => {
        if (!line.startsWith(SITE_PROOF)) return void (stderr += `${line}\n`);
        const ask = JSON.parse(line.slice(SITE_PROOF.length)) as { id: unknown; binding: string };
        void answer(ask.binding).then((proof) => {
          if (Option.isSome(proof)) proofs++;
          const reply = Option.isSome(proof) ? { id: ask.id, proof: proof.value } : { id: ask.id };
          p.stdin.write(`${JSON.stringify(reply)}\n`);
        });
      });
      p.on("close", (exit) => {
        const dump = stdout.split("\n").find((l) => l.startsWith("{"));
        resume(
          Effect.succeed({
            exit,
            info: dump === undefined ? undefined : (JSON.parse(dump) as Obj),
            proofs,
            stderr,
          }),
        );
      });
      return Effect.sync(() => {
        if (p.exitCode === null) p.kill();
      });
    });
  });

// Sites' minters on the core's own spawner, their requests made directly.
const withMinters = <A>(f: (m: Minters) => Effect.Effect<A, unknown, HttpClient.HttpClient>) =>
  Effect.gen(function* () {
    const db = yield* openFresh(tempFolder("db"));
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const minters = yield* makeMinters({
      spawner: Layer.succeed(Spawner, makeSpawner(db.sql)),
      inUse: () => Effect.void,
      refused: () => false,
      userAgent: SITE_PROOF_AGENT,
    });
    return yield* f(minters);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpClient.layerUndici));

// The DASH picture streams, which YouTube guards with the proof.
const dashPictures = (info: Obj | undefined) =>
  ((info?.["formats"] ?? []) as ReadonlyArray<Obj>).filter(
    (f) => f["protocol"] === "https" && f["vcodec"] !== "none" && f["acodec"] === "none",
  );
// Fetches the smallest DASH picture, which YouTube serves only to a request
// carrying a proof it accepts and answers 403 otherwise, printing its dump.
const fetchInto = (out: string) => [
  "-f",
  "wv[protocol=https][acodec=none]",
  "-j",
  "--no-simulate",
  "-o",
  path.join(out, "%(id)s.%(ext)s"),
];
const fetched = (out: string) =>
  fs.readdirSync(out).map((f) => fs.statSync(path.join(out, f)).size);

describe("anonymous", { tags: ["anonymous"] }, () => {
  it.live(
    "YouTube serves tv_simply's DASH pictures only with a proof, and serves one fetched with a proof minted on jsdom without canvas",
    () =>
      withMinters((minters) =>
        Effect.gen(function* () {
          // The control: if this fails, YouTube no longer guards tv_simply's
          // DASH streams, and this case needs a client that it does guard.
          const without = yield* ytdlpGuarded(undefined, ["-J"]);
          expect(without.exit, without.stderr).toBe(0);
          expect(
            dashPictures(without.info).map((f) => f["format_id"]),
            "tv_simply's DASH pictures came without a proof: pick a client YouTube guards",
          ).toEqual([]);

          const out = tempFolder("out");
          const ran = yield* ytdlpGuarded(minters, fetchInto(out));
          expect(ran.exit, ran.stderr).toBe(0);
          expect(ran.proofs).toBeGreaterThan(0);
          expect(dashPictures(ran.info).length).toBeGreaterThan(0);
          expect(fetched(out)).toEqual([expect.any(Number)]);
          expect(fetched(out)[0]).toBeGreaterThan(10_000);
        }),
      ),
  );
});
