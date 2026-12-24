// The real-tool journeys of media where a fetch or a merge is stopped partway: paused,
// killed with its daemon, cancelled.  `media.tools.shared.ts` holds what the media files
// share.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { startDaemon } from "./daemon.ts";
import {
  PART,
  act,
  addLink,
  begun,
  cache,
  call,
  data,
  daemon,
  ffprobe,
  media,
  playable,
  requestsFor,
  resumedOnce,
  setDaemon,
  settled,
  site,
  split,
  stepOf,
  until,
  useRealTools,
  type Obj,
} from "./media.tools.shared.ts";

useRealTools();

// The processes this machine runs, but zombies no one reaped: each with
// its parent, its start time, which tells it from a stranger that later got
// its PID, and its executable.  From /proc on Linux, `ps` on macOS and CIM
// on Windows.
interface Proc {
  readonly pid: number;
  readonly parent: number;
  readonly start: string; // as the OS gives it, which tells one process from a later one with its PID
  readonly startOrder: number; // the same as a number, later for a later start
  readonly exe: string;
}
const processes = (): ReadonlyArray<Proc> => {
  if (process.platform === "linux")
    return fs
      .readdirSync("/proc")
      .filter((d) => /^\d+$/.test(d))
      .flatMap((d) => {
        // The fields after the command, which may hold spaces: [0] the
        // state, [1] the parent, [19] the start time.
        let f: Array<string>;
        let exe = "";
        try {
          const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
          f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
          exe = fs.readlinkSync(`/proc/${d}/exe`);
        } catch {
          return [];
        }
        return f[0] === "Z"
          ? []
          : [
              {
                pid: Number(d),
                parent: Number(f[1]),
                start: f[19]!,
                startOrder: Number(f[19]),
                exe,
              },
            ];
      });
  const rows =
    process.platform === "win32"
      ? execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            "Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { '{0}|{1}|R|{2}|{3}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc(), $_.ExecutablePath }",
          ],
          { encoding: "utf8", windowsHide: true },
        )
          .split(/\r?\n/)
          .filter((l) => l !== "")
          .map((l) => l.split("|"))
      : execFileSync("ps", ["-axo", "pid=,ppid=,stat=,lstart=,comm="], {
          encoding: "utf8",
          env: { LC_ALL: "C", PATH: "/bin:/usr/bin" },
        })
          .split("\n")
          .map(
            (l) =>
              /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/
                .exec(l)
                ?.slice(1) ?? [],
          );
  return rows.flatMap(([pid, parent, state, start, exe]) =>
    pid === undefined || state?.startsWith("Z") === true
      ? []
      : [
          {
            pid: Number(pid),
            parent: Number(parent),
            start: start ?? "",
            // Windows gives a FILETIME (100 ns since 1601), ps a date.
            startOrder:
              process.platform === "win32"
                ? Number(BigInt(start ?? "0") / 10_000n) - 11_644_473_600_000
                : Date.parse(start ?? ""),
            exe: exe ?? "",
          },
        ],
  );
};
// The processes under `root`: a daemon's tools.  A process names its
// parent by PID alone, which Windows gives again once that parent is gone,
// so a child counts only if it started no earlier than its parent: a
// system process whose long-gone parent had the daemon's PID isn't one.
const descendants = (root: number): ReadonlyArray<Proc> => {
  const all = processes();
  const found: Array<Proc> = [];
  for (let level = all.filter((p) => p.pid === root); level.length > 0;) {
    const next = all.filter((p) =>
      level.some((q) => q.pid === p.parent && q.startOrder <= p.startOrder),
    );
    found.push(...next);
    level = next;
  }
  return found;
};
// Still running: neither gone, nor a zombie no one reaped, nor a stranger.
const stillRunning = (ps: ReadonlyArray<Proc>) => {
  const now = processes();
  return ps.filter((p) => now.some((q) => q.pid === p.pid && q.start === p.start));
};
// A tool by how its executable's name starts on each platform, such as
// `yt-dlp_linux` or `ffmpeg.exe`.
const isTool = (p: Proc, name: string) => path.parse(p.exe).name.startsWith(name);

// Once the core has noted some of a partial file in the work folder `dir` as
// on the disk, which is what a start after a crash goes on from (the core's
// partials.ts).
const noted = (dir: string) =>
  Effect.promise(async () => {
    const some = Promise.withResolvers<void>();
    const look = () => {
      try {
        const note = JSON.parse(fs.readFileSync(path.join(dir, ".kept.fetch.json"), "utf8")) as Obj;
        if (Object.entries(note).some(([f, n]) => f.endsWith(".part") && n.size > 0))
          some.resolve();
      } catch {
        // not there yet
      }
    };
    const watcher = fs.watch(dir, look);
    look();
    await some.promise;
    watcher.close();
  });

describe("real tools, stopped partway", () => {
  it.live("pauses a DASH download and resumes it from the bytes it had", () =>
    Effect.gen(function* () {
      const { manifest, picture } = split("paused");
      expect(fs.statSync(path.join(media, "split/paused/picture.mp4")).size).toBeGreaterThan(
        2 * PART,
      );
      site.misbehave(picture, { _tag: "stall", at: PART });
      const { task } = yield* addLink(manifest, { kind: "video" });
      yield* Effect.promise(() => site.reached(picture));
      yield* begun(task);
      yield* act(task, "pause");
      const paused = yield* call("wait", { ref: task });
      expect(paused["onPerson"]["tasks"][0]["state"]["wait"]).toMatchObject({ _tag: "paused" });
      yield* act(task, "resume");
      const { record, files } = yield* settled(task);
      expect(record["state"]["_tag"]).toBe("done");
      playable(files[0]!);
      resumedOnce(picture);
    }),
  );

  it.live(
    "finishes a download the daemon was killed in from the bytes it had, the next start ending its tools and naming their step",
    () =>
      Effect.gen(function* () {
        const { manifest, picture } = split("killed");
        site.misbehave(picture, { _tag: "stall", at: PART });
        const { task, out } = yield* addLink(manifest, { kind: "video" });
        yield* Effect.promise(() => site.reached(picture));
        yield* begun(task);
        yield* noted(path.join(out, `.arroxy-${task["id"]}`));
        const tools = descendants(daemon.process.pid!);
        expect(tools.some((p) => isTool(p, "yt-dlp"))).toBe(true);
        daemon.process.kill("SIGKILL");
        yield* Effect.promise(() => daemon.exited);
        // They outlive their daemon, so it is the next start that ends them.
        // On Windows a stalled tool may die with it, of the pipe it writes
        // its progress to.
        if (process.platform !== "win32") expect(stillRunning(tools)).not.toEqual([]);
        setDaemon(startDaemon(data, ["--tools", cache!]));
        yield* Effect.promise(() => daemon.next("ready"));
        // The next start ends them, naming the step they ran for.
        if (process.platform !== "win32") {
          const reaped = yield* Effect.promise(() => daemon.next("reaped"));
          // What it forgot is told with it, so a miss says whether the tool had ended.
          expect(
            (reaped["leftovers"] as ReadonlyArray<Obj>).map((l) => l["scope"]),
            `tools running after the reap: ${stillRunning(tools).length}; forgot ${JSON.stringify(reaped["forgotten"])}`,
          ).toContain(`sites:${task["id"]}.1.fetch`);
        }
        const { record, files } = yield* settled(task);
        expect(record["state"]["_tag"]).toBe("done");
        playable(files[0]!);
        resumedOnce(picture);
        expect(stillRunning(tools)).toEqual([]);
      }),
  );

  it.live("cancels during the merge, leaving no work folder, partial file or FFmpeg", () =>
    Effect.gen(function* () {
      // Again: after the pause's test, which delivers this video, the task
      // would end as a duplicate before any merge.
      const { task, out } = yield* addLink(fixture.mediaLink("split/long/manifest.mpd"), {
        kind: "video",
        duplicates: "again",
      });
      const merging = yield* until(task, (r) => stepOf(r, "pass")?.["op"] === "merge");
      expect(stepOf(merging, "pass")?.["state"]).toBe("running");
      const tools = descendants(daemon.process.pid!).filter((p) => isTool(p, "ffmpeg"));
      expect(tools).toHaveLength(1);
      yield* act(task, "cancel");
      const record = yield* call("get", { ref: task });
      expect(record["state"]["_tag"]).toBe("cancelled");
      expect(fs.readdirSync(out)).toEqual([]);
      expect(stillRunning(tools)).toEqual([]);
    }),
  );

  it.live("pauses during the merge, stopping FFmpeg, and merges again on resume", () =>
    Effect.gen(function* () {
      const { task, out } = yield* addLink(fixture.mediaLink("split/long/manifest.mpd"), {
        kind: "video",
        duplicates: "again",
      });
      yield* until(task, (r) => stepOf(r, "pass")?.["op"] === "merge");
      const tools = descendants(daemon.process.pid!).filter((p) => isTool(p, "ffmpeg"));
      expect(tools).toHaveLength(1);
      const fetched = requestsFor("/media/split/long/picture.mp4").length;
      yield* act(task, "pause");
      const paused = yield* call("wait", { ref: task });
      expect(paused["onPerson"]["tasks"][0]["state"]["wait"]).toMatchObject({ _tag: "paused" });
      expect(stillRunning(tools)).toEqual([]);
      // Nothing delivered; the fetched files wait in the task's work folder.
      expect(fs.readdirSync(out)).toEqual([`.arroxy-${task["id"]}`]);
      yield* act(task, "resume");
      const { record, files } = yield* settled(task);
      expect(record["state"]["_tag"]).toBe("done");
      // Resume merged what the pause kept, fetching nothing again.
      expect(requestsFor("/media/split/long/picture.mp4")).toHaveLength(fetched);
      expect(ffprobe(files[0]!)["streams"].map((x: Obj) => x["codec_type"])).toEqual([
        "video",
        "audio",
      ]);
    }),
  );
});
