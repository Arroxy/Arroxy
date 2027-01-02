// Runs aria2-next (3.1.5) for one file: a process of its own, which opens up to
// so many connections to one address and writes wherever each is.
//
// It is told all it needs over its control channel, on this computer alone and
// under a secret of the run's own, so the link and its headers reach no command
// line.  What must be there as it starts, the secret and the proxy, is in a
// settings file only its user may read.  That file and the program's notes, which
// hold the link, are in the run's own folder, deleted after it.
//
// Its notes say what it has of the file: one row of a database, in a folder of
// the run's own.  They begin with what the core says is safely there, never with
// what an earlier run left (`@arroxy/engine/hold`).  It goes on from them by
// itself only where the site still gives the same version's word.
//
// What could take it past the proxy is closed: its `no-proxy` names a host that
// can't exist, since an empty one leaves the environment's in force, and an
// address it would take for none is refused before it starts.

import { randomBytes } from "node:crypto";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Data, Deferred, Effect, type FileSystem, Option, type Scope, Stream } from "effect";
import type { Has, Held, Stretch } from "@arroxy/engine/hold";
import { writePrivate } from "@arroxy/engine/privateFile";
import type { Used } from "@arroxy/engine/share";
import type { Live, Route, Run, Spawner, ToolRef } from "@arroxy/engine/values";

/** A version of a file by its site's words, as the program compares them. */
export interface Version {
  readonly at: string; // the address that gave them (`Seen.at`)
  readonly tag: string; // empty where the site gives none
  readonly date: string;
}
export const ofVersion = (v: Version): string => JSON.stringify([v.at, v.tag, v.date]);
export const versionOf = (has: Has): Version => {
  const [at, tag, date] = JSON.parse(has.of) as [string, string, string];
  return { at, tag, date };
};

/**
 * Why a run ended without the file.  `refused`: the site's answer, or anything
 * else it may have said; `no_answer`: none came, or it broke off; `changed`:
 * what is kept is another version's; `no_room` and `drive`: a write failed;
 * `broken`: the program didn't start, crashed or ended in no way known.
 * `came`: it got bytes.
 */
export class Stopped extends Data.TaggedError("Stopped")<{
  readonly why: "refused" | "no_answer" | "changed" | "no_room" | "drive" | "broken";
  readonly raw: string;
  readonly came: boolean;
}> {}

// By its error codes (base/Error.h).
const WHY: { readonly [code: string]: Stopped["why"] } = {
  2: "no_answer",
  5: "no_answer",
  6: "no_answer",
  19: "no_answer",
  3: "refused",
  22: "refused",
  23: "refused",
  24: "refused",
  29: "refused",
  8: "changed",
  13: "changed",
  9: "no_room",
  14: "drive",
  15: "drive",
  16: "drive",
  17: "drive",
  18: "drive",
};

/** Whether the program can take this route, and nothing would go around it. */
export const takesRoute = (route: Route): boolean =>
  route._tag === "direct" || /^(?:https?|socks5h?):\/\/[^/]/i.test(route.url);
// Names are looked up by the proxy, never by this computer.
const proxyOf = (url: string) => url.replace(/^socks5:/i, "socks5h:");

interface Status {
  readonly status: string;
  readonly completedLength: string;
  readonly totalLength: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

// A port free a moment ago: the program takes none of the system's choice.
const freePort = Effect.callback<number, Error>((resume) => {
  const s = net.createServer();
  s.once("error", (e) => resume(Effect.fail(e)));
  s.listen(0, "127.0.0.1", () => {
    const at = s.address();
    s.close(() =>
      resume(
        typeof at === "object" && at !== null ? Effect.succeed(at.port) : Effect.fail(new Error()),
      ),
    );
  });
});
// One call of its control channel: never through a proxy, as `Run.http` may go.
const asking =
  (port: number, secret: string) =>
  <A>(method: string, ...params: ReadonlyArray<unknown>) =>
    Effect.callback<A, Error>((resume) => {
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: "1",
        method: `aria2.${method}`,
        params: [`token:${secret}`, ...params],
      });
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          path: "/jsonrpc",
          method: "POST",
          agent: false,
          timeout: 10_000,
        },
        (res) => {
          const chunks: Array<Buffer> = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("error", (e) => resume(Effect.fail(e)));
          res.on("end", () => {
            try {
              const answer = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                readonly result?: A;
                readonly error?: { readonly message?: string };
              };
              resume(
                answer.result === undefined
                  ? Effect.fail(new Error(answer.error?.message ?? "no result"))
                  : Effect.succeed(answer.result),
              );
            } catch (e) {
              resume(Effect.fail(e as Error));
            }
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("its control channel gave no answer")));
      req.on("error", (e) => resume(Effect.fail(e)));
      req.end(body);
      return Effect.sync(() => req.destroy());
    });

const TABLE =
  "CREATE TABLE IF NOT EXISTS downloads(gid TEXT PRIMARY KEY, uri TEXT NOT NULL, path TEXT NOT NULL, " +
  "etag TEXT NOT NULL, last_modified TEXT NOT NULL, total_length INTEGER NOT NULL, " +
  "completed_length INTEGER NOT NULL, completed_ranges TEXT NOT NULL, " +
  "updated_at INTEGER NOT NULL DEFAULT (unixepoch()))";
const notesFile = (folder: string) => path.join(folder, "stream", "state.db");
const counted = (stretches: ReadonlyArray<Stretch>) =>
  stretches.reduce((n, [from, to]) => n + to - from, 0);
const writeNotes = (folder: string, file: string, has: Has) => {
  const { tag, date } = versionOf(has);
  const db = new DatabaseSync(notesFile(folder));
  try {
    db.exec(TABLE);
    db.prepare(
      "INSERT INTO downloads(gid,uri,path,etag,last_modified,total_length,completed_length,completed_ranges) VALUES(?,?,?,?,?,?,?,?)",
    ).run(
      randomBytes(8).toString("hex"),
      "",
      file,
      tag,
      date,
      has.size,
      counted(has.stretches),
      has.stretches.map(([from, to]) => `${from}-${to}`).join(","),
    );
  } finally {
    db.close();
  }
};
// Undefined where there are none, as before its first byte and once it is done,
// or where they can't be read now.
const readNotes = (folder: string, at: string): Has | undefined => {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(notesFile(folder), { readOnly: true });
    const row = db
      .prepare("SELECT etag, last_modified, total_length, completed_ranges FROM downloads LIMIT 1")
      .get();
    if (row === undefined || row["completed_ranges"] === "") return undefined;
    return {
      of: ofVersion({ at, tag: String(row["etag"]), date: String(row["last_modified"]) }),
      size: Number(row["total_length"]),
      stretches: String(row["completed_ranges"])
        .split(",")
        .map((r) => r.split("-").map(Number) as unknown as Stretch),
    };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
};

/** One file to fetch, and who hears of it. */
export interface Wanted {
  readonly authorities: string | undefined; // a PEM file of those to trust too
  readonly tool: ToolRef;
  readonly spawner: Spawner["Service"];
  readonly fs: FileSystem.FileSystem;
  readonly run: Run;
  readonly route: Route;
  readonly url: string;
  readonly at: string; // as `Version`'s
  readonly headers: Readonly<Record<string, string>>;
  readonly size: number;
  readonly connections: Live<number>;
  // A second's progress: the bytes there, kept ones among them, the rate, and
  // whether its site named `size` itself in this run, in an answer some came of.
  readonly progress: (done: number, rate: number, served: boolean) => Effect.Effect<void>;
  readonly used: ((u: Used) => Effect.Effect<void>) | undefined;
  // It began the file anew, its site having another version.
  readonly beganAgain: Effect.Effect<void>;
}
/** A program ready to run once, and what it has of the file by its own word. */
export interface Program {
  readonly run: (held: Held) => Effect.Effect<void, Stopped>;
  readonly look: Effect.Effect<Has | undefined>;
  // The version it came to fetch, where it began the file anew and said which.
  readonly version: () => Version | undefined;
}

// How often it is asked how far it is.
const ASKED = "500 millis";
// How many of its last lines go with an error that says too little.
const LINES = 20;
// How long it may take to open its control channel, which it does at once: it may
// not get the port it was given, and says so in no way known.
const OPENS = "30 seconds";
// How long it may take to end once asked, which it does at once.
const ENDS = "2 seconds";

let started = 0;
export const programFor = (w: Wanted): Program => {
  // The run's own, so no notes but the core's are ever gone on from.
  const notes = path.join(w.run.scratch, `aria2-next-${++started}`);
  let ask: ReturnType<typeof asking> | undefined;
  let gid: string | undefined;
  let restarts = 0;
  let came = false;
  const lines: Array<string> = [];
  const stopped = (why: Stopped["why"], raw: string) =>
    new Stopped({ why, came, raw: [raw, ...lines].join("\n") });
  const broken = (e: unknown) => stopped("broken", String(e));
  const status = Effect.suspend(() =>
    ask === undefined || gid === undefined
      ? Effect.fail(new Error("not started"))
      : ask<Status>("tellStatus", gid, [
          "status",
          "completedLength",
          "totalLength",
          "errorCode",
          "errorMessage",
        ]),
  );

  let version: Version | undefined;
  const look = Effect.gen(function* () {
    const has = readNotes(notes, w.at);
    if (has === undefined || restarts === 0) return has;
    // It began the file anew and may not have been able to delete its notes of
    // the one before: more than it says it has is that one's.
    const now = yield* Effect.option(status);
    return Option.exists(now, (s) => counted(has.stretches) <= Number(s.completedLength))
      ? has
      : undefined;
  });

  const running = (held: Held): Effect.Effect<void, Stopped, Scope.Scope> =>
    Effect.gen(function* () {
      const secret = randomBytes(24).toString("hex");
      const settings = path.join(notes, "aria2-next.conf");
      const port = yield* Effect.mapError(freePort, broken);
      yield* Effect.gen(function* () {
        yield* w.fs.makeDirectory(path.dirname(notesFile(notes)), { recursive: true });
        const { has } = held;
        if (has !== undefined) yield* Effect.try(() => writeNotes(notes, held.path, has));
        yield* writePrivate(
          settings,
          [
            `rpc-secret=${secret}`,
            ...(w.route._tag === "direct" ? [] : [`all-proxy=${proxyOf(w.route.url)}`]),
            "",
          ].join("\n"),
        );
      }).pipe(Effect.mapError(broken));
      const running = yield* w.spawner
        .spawn({
          tool: w.tool,
          cwd: notes,
          // Beside the system's folder of them, which not every Linux fills.
          ...(w.authorities === undefined ? {} : { env: { SSL_CERT_FILE: w.authorities } }),
          needsNoPrograms: true,
          args: [
            `--conf-path=${settings}`,
            "--enable-rpc",
            `--rpc-listen-port=${port}`,
            `--state-dir=${notes}`,
            "--state-save-interval=1",
            `--stop-with-process=${process.pid}`,
            "--no-proxy=none.invalid",
            "--no-netrc",
            "--enable-dht=false",
            "--follow-torrent=false",
            "--follow-metalink=false",
            "--media=file",
            "--console-log-level=info",
            "--show-console-readout=false",
            "--enable-color=false",
            "--summary-interval=0",
          ],
        })
        .pipe(Effect.mapError((e) => stopped("broken", e.reason)));
      // Asked to stop before it is made to: on Windows that is in the middle of
      // whatever it does, and the last seconds it got would be in no notes.
      yield* Effect.addFinalizer(() =>
        ask === undefined
          ? Effect.void
          : ask("forceShutdown").pipe(
              Effect.andThen(running.exit),
              Effect.interruptible,
              Effect.timeout(ENDS),
              Effect.ignore,
            ),
      );

      const listening = yield* Deferred.make<void>();
      const heard = (line: string) =>
        Effect.suspend(() => {
          lines.push(line);
          if (lines.length > LINES) lines.shift();
          if (/RPC: listening on 127\.0\.0\.1 /.test(line))
            return Effect.asVoid(Deferred.succeed(listening, undefined));
          if (!/restarting from the beginning/.test(line)) return Effect.void;
          restarts++;
          return w.beganAgain;
        });
      for (const s of [running.stdout, running.stderr])
        yield* Effect.forkScoped(Stream.runForEach(s, heard));
      const ended = running.exit.pipe(
        Effect.mapError((e) => stopped("broken", e.reason)),
        Effect.flatMap((code) => Effect.fail(stopped("broken", `it ended with ${code}`))),
      );

      const fetching = Effect.gen(function* () {
        yield* Effect.timeout(Deferred.await(listening), OPENS);
        ask = asking(port, secret);
        const limit = (rate: number | undefined) =>
          String(rate === undefined ? 0 : Math.max(1, Math.floor(rate)));
        let share = yield* w.run.rate.get;
        const over = (connections: number) => ({
          split: String(connections),
          "max-connection-per-server": String(connections),
        });
        gid = yield* ask<string>("addUri", [w.url], {
          dir: path.dirname(held.path),
          out: path.basename(held.path),
          ...over(yield* w.connections.get),
          "expected-length": String(w.size),
          "auto-file-renaming": "false",
          "max-download-limit": limit(share),
          header: Object.entries(w.headers).map(([k, v]) => `${k}: ${v}`),
        });
        const own = gid;
        yield* Effect.forkScoped(
          Stream.runForEach(w.run.rate.changes, (rate) => {
            share = rate;
            return Effect.ignore(ask!("changeOption", own, { "max-download-limit": limit(rate) }));
          }),
        );
        // It closes those too many at once, and opens more, without starting again.
        yield* Effect.forkScoped(
          Stream.runForEach(w.connections.changes, (n) =>
            Effect.ignore(ask!("changeOption", own, over(n))),
          ),
        );
        let before: number | undefined;
        let since = 0;
        // It takes no answer that names another length than it was given, and knows
        // none after one that names none.  What it goes on from has one before any came.
        const had = held.has === undefined ? 0 : counted(held.has.stretches);
        const served = (s: Status) =>
          Number(s.totalLength) === w.size && Number(s.completedLength) > had;
        for (let n = 0; ; n++) {
          const s = yield* status;
          const done = Number(s.completedLength);
          const got = Math.max(0, done - (before ?? done));
          if (got > 0) came = true;
          since += got;
          before = done;
          if (s.status === "complete") {
            // What was sent in its place with no length of its own, as a page.
            if (done !== w.size) return yield* stopped("refused", `it ended with ${done} bytes`);
            yield* w.progress(done, 0, served(s));
            return;
          }
          if (s.status !== "active" && s.status !== "waiting")
            return yield* stopped(
              WHY[s.errorCode ?? ""] ?? "broken",
              `${s.errorCode}: ${s.errorMessage ?? s.status}`,
            );
          if (n % 2 === 1) {
            if (restarts > 0) {
              const has = yield* look;
              if (has !== undefined) version = versionOf(has);
            }
            yield* w.progress(done, since, served(s));
            if (since > 0 && w.used !== undefined)
              yield* w.used({ bytes: since, waited: since >= (share ?? Infinity) * 0.85 });
            since = 0;
          }
          yield* Effect.sleep(ASKED);
        }
      }).pipe(Effect.mapError((e) => (e instanceof Stopped ? e : broken(e))));
      // Its end comes first where both do: its channel is gone by then.
      yield* Effect.raceFirst(ended, fetching);
    });
  return { look, version: () => version, run: (held) => Effect.scoped(running(held)) };
};
