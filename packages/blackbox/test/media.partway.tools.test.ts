// The real-tool journeys of media where a fetch or a merge is stopped partway: paused,
// killed with its daemon, cancelled, its link stopped or its file changed at its site.  `media.tools.shared.ts` holds what the media files
// share.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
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

// How long a killed tool may take to go: a guard against a hang, no more.
const HANG = { timeout: 40_000, interval: 100 };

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
const signal = (ps: ReadonlyArray<Proc>, name: NodeJS.Signals) => {
  for (const p of ps)
    try {
      process.kill(p.pid, name);
    } catch {
      // It ended first.
    }
};
// A tool by how its executable's name starts on each platform, such as
// `yt-dlp_linux` or `ffmpeg.exe`.
const isTool = (p: Proc, name: string) => path.parse(p.exe).name.startsWith(name);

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

  // The tool outlives its daemon until it next says how far it is, to nobody:
  // so each row makes sure of what the next start finds.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each([
    ["still running, which it ends, naming their step", "killed"],
    ["gone by then", "ended"],
  ] as const)(
    "the start after a daemon was killed in a download finishes it from the bytes noted as sure, with its tools %s",
    ([, item]) =>
      Effect.gen(function* () {
        const { manifest, picture } = split(item);
        site.misbehave(picture, { _tag: "stall", at: PART });
        const { task } = yield* addLink(manifest, { kind: "video" });
        yield* Effect.promise(() => site.reached(picture));
        yield* begun(task);
        // What a pause left is on the disk for certain; what comes after counts
        // only some seconds later (the core's partials.ts).
        yield* act(task, "pause");
        yield* call("wait", { ref: task });
        site.misbehave(picture, { _tag: "stall", at: 2 * PART });
        yield* act(task, "resume");
        yield* until(task, () => requestsFor(picture).length === 2);
        const [first, resumed] = requestsFor(picture);
        expect(first).toBe(`GET ${picture}`);
        expect(resumed).toMatch(/ bytes=[1-9]\d*-$/);
        const noted = Number(/(\d+)-$/.exec(resumed!)![1]);
        // Then the file holds bytes nobody noted, which the next start can't trust:
        // far enough past them that some have left the tool's own buffer.
        yield* until(
          task,
          (r) => (stepOf(r, "fetch")?.["progress"]?.["done"] ?? 0) > noted + PART / 4,
        );

        const tools = descendants(daemon.process.pid!).filter((p) => isTool(p, "yt-dlp"));
        expect(tools).not.toEqual([]);
        // Held still, so none ends by itself.  Windows can't: there a tool may
        // end in the first row too.
        const surely = process.platform !== "win32" || item === "ended";
        if (process.platform !== "win32") signal(tools, "SIGSTOP");
        yield* Effect.gen(function* () {
          daemon.process.kill("SIGKILL");
          yield* Effect.promise(() => daemon.exited);
          if (item === "ended") {
            signal(stillRunning(tools), "SIGKILL");
            yield* Effect.promise(() =>
              vi.waitFor(() => expect(stillRunning(tools)).toEqual([]), HANG),
            );
          } else if (surely) expect(stillRunning(tools)).toEqual(tools);

          setDaemon(startDaemon(data, ["--tools", cache!]));
          yield* Effect.promise(() => daemon.next("ready"));
          if (surely) {
            const reaped = yield* Effect.promise(() => daemon.next("reaped"));
            const scopes = (rows: unknown) => (rows as ReadonlyArray<Obj>).map((l) => l["scope"]);
            expect(
              scopes(reaped[item === "ended" ? "forgotten" : "leftovers"]),
              JSON.stringify(reaped),
            ).toContain(`sites:${task["id"]}.1.fetch`);
          }
          const { record, files } = yield* settled(task);
          expect(record["state"]["_tag"]).toBe("done");
          playable(files[0]!);
          expect(requestsFor(picture)).toEqual([first, resumed, resumed]);
          expect(stillRunning(tools)).toEqual([]);
        }).pipe(
          // One held still would stay for good.
          Effect.onError(() => Effect.sync(() => signal(stillRunning(tools), "SIGKILL"))),
        );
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

describe("a file whose link breaks off partway", () => {
  // Files of the test's own, whose every byte tells which one it came from.
  const SIZE = 3 * PART;
  const bytesOf = (seed: string) => fixture.contentOf(seed, SIZE);
  // The file at the site, and its link downloading until its connection breaks past `PART`.
  const broken = (name: string, seed: string) =>
    Effect.gen(function* () {
      fs.writeFileSync(path.join(media, name), bytesOf(seed));
      const at = `/media/${name}`;
      const link = `${fixture.openMediaLink(name)}?key=1`;
      // Its look-up asks for it once, reading only the start, and its download after that.
      site.misbehave(at, { _tag: "stall", at: 2 * PART });
      const { task, out } = yield* addLink(link, {});
      yield* Effect.promise(() => site.reached(at));
      const looked = site.requests.filter((r) => r.startsWith(`GET ${at}`)).length;
      site.misbehave(at, { _tag: "stall", at: 2 * PART });
      yield* begun(task);
      expect(site.requests.slice(looked).some((r) => r.startsWith(`GET ${at}`))).toBe(true);
      return { task, out, at, link };
    });
  const held = (code: string) => (r: Obj) => r["state"]["wait"]?.["hold"]?.["code"] === code;
  const give = (task: Obj, link: string) =>
    call("edit", { batch: [{ ref: task, patch: { newLink: link } }] });

  // Bug: yt-dlp, asking by itself for the rest, wrote the page over the bytes.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each([
    ["is refused", "harbor-os.iso", {}],
    ["leads to a web page", "harbor-os-page.iso", { page: true }],
  ] as const)(
    "a download whose expired link %s keeps its bytes, refuses a link to another file, and with a new link asks only for the rest and is the site's file byte for byte",
    ([, name, how]) =>
      Effect.gen(function* () {
        const { task, out, at } = yield* broken(name, "harbor");
        site.misbehave(at, { _tag: "expire", query: "?key=1", ...how });
        site.cut(at);
        const stopped = yield* until(task, held("link_stopped"));
        // What came before the cut, and Arroxy's own notes beside it.
        const kept = (r: Obj) => r["state"]["wait"]["hold"]["params"]["kept"] as number;
        expect(kept(stopped)).toBeGreaterThanOrEqual(2 * PART);

        fs.writeFileSync(
          path.join(media, "harbor-os-next.iso"),
          fixture.contentOf("next", SIZE + 9),
        );
        yield* give(task, fixture.openMediaLink("harbor-os-next.iso"));
        const refused = yield* until(
          task,
          (r) => r["state"]["wait"]?.["hold"]?.["params"]?.["refused"] !== undefined,
        );
        expect(kept(refused)).toBeGreaterThanOrEqual(2 * PART);
        expect(refused["state"]["wait"]["hold"]["params"]).toMatchObject({
          refused: { why: "another_file", size: SIZE + 9 },
        });

        yield* give(task, `${fixture.openMediaLink(name)}?key=2`);
        const { record } = yield* settled(task);
        expect(record["state"]["_tag"]).toBe("done");
        expect(fs.readdirSync(out)).toEqual([name]);
        const got = fs.readFileSync(path.join(out, name));
        expect(got.equals(bytesOf("harbor"))).toBe(true);
        const from = site.requests
          .filter((r) => r.startsWith(`GET ${at}?key=2`))
          .flatMap((r) => / bytes=(\d+)-$/.exec(r)?.[1] ?? []);
        // Arroxy's own look at the new link, hung up on, then yt-dlp's download.
        expect(from).toHaveLength(2);
        expect(Math.min(...from.map(Number))).toBeGreaterThan(PART);
      }),
  );
});
