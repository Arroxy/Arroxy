// The user's own tools found on the core's computer, offered only to it
// (ARCHITECTURE.md, Subprocesses and files, "The offers of a found tool"):
// each yt-dlp, gallery-dl and FFmpeg (with `ffprobe` beside it) that a
// package manager or the PATH put there and `lookOwn` finds runnable,
// `.exe` only on Windows, offered once to be made the user's own, and the
// real version of each file a `tools.<tool>` setting names, from one run of
// it through the spawner per file as it is now.
//
// This search runs no file it finds, only the one a setting names: a
// program runs with the user's rights, so which one does is theirs to say.
// So an offer has a version only where the file was the user's own while
// this core ran, and a file the system refused to run then is offered no
// more while it stays as it is.
//
// Host looks at start and every 5 s, and tells again whenever what is
// found changes, so a tool the user just installed in a terminal shows up
// as they come back; it polls since a folder that doesn't exist yet can't
// be watched.
//
// A file is offered at the path it was found at, never where that path
// leads: a Homebrew link outlives the upgrade that deletes its Cellar
// target.  Where it leads tells two finds, or a find and the setting,
// apart, and keeps Arroxy's own tools folder out.

import * as path from "node:path";
import { Effect } from "effect";
import type { noInstallReasons } from "@arroxy/contract/outcomes";
import type { ToolRef } from "@arroxy/engine/values";
import type { Files } from "./files.ts";
import { type InstallCommand, installCommand, type ManagerPlace } from "./install-commands.ts";
import { lookOwn, type OwnToolName, ownToolNames, type OwnTools } from "./tools.ts";

/** Why the core names no command that installs a tool. */
export type NoInstall = keyof typeof noInstallReasons;

/** One file found for a tool, not the one its setting names. */
export interface FoundTool {
  readonly tool: OwnToolName;
  readonly path: string;
  readonly version?: string;
}

type Env = { readonly [k: string]: string | undefined };

// Where a package manager or the PATH puts a tool on `platform`, the PATH
// first, as a terminal would pick.  A daemon the macOS app starts has
// launchd's short PATH, so the package managers' folders are named too;
// on Windows the app's PATH is the one it started with, so a package
// manager's install after that shows only when it lands in WinGet's
// Links, which LOCALAPPDATA and ProgramFiles name.  None in a sandbox, a
// Flatpak or a Snap, which sees no tool of the host's.  `root`: where the
// fixed folders sit, `/` but in a test.
export const toolFolders = (
  env: Env,
  platform: NodeJS.Platform,
  home: string,
  o: { readonly sandboxed?: boolean; readonly root?: string } = {},
): ReadonlyArray<string> => {
  if (o.sandboxed === true || env["FLATPAK_ID"] !== undefined || env["SNAP"] !== undefined)
    return [];
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  // One spelling per folder: no trailing separator, any case on Windows.
  const key = (d: string) => {
    const k = d.length > 1 ? d.replace(/[\\/]+$/, "") : d;
    return win ? k.toLowerCase() : k;
  };
  const fixed = (d: string) => (o.root === undefined ? d : p.join(o.root, d));
  const managed = win
    ? [
        ...(env["LOCALAPPDATA"] === undefined
          ? []
          : [p.join(env["LOCALAPPDATA"], "Microsoft", "WinGet", "Links")]),
        ...(env["ProgramFiles"] === undefined
          ? []
          : [p.join(env["ProgramFiles"], "WinGet", "Links")]),
      ]
    : [
        fixed("/opt/homebrew/bin"),
        fixed("/usr/local/bin"),
        fixed("/home/linuxbrew/.linuxbrew/bin"),
        p.join(home, ".linuxbrew", "bin"),
        fixed("/opt/local/bin"), // MacPorts
        p.join(home, ".nix-profile", "bin"),
      ];
  const onPath = (env["PATH"] ?? env["Path"] ?? "")
    .split(win ? ";" : ":")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter((d) => d !== "" && p.isAbsolute(d));
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (const dir of [...onPath, ...managed, p.join(home, ".local", "bin")]) {
    const k = key(dir);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(dir);
  }
  return out;
};

// What a tool's version run printed, as the tool names its version: yt-dlp
// and gallery-dl print it alone, FFmpeg as `ffmpeg version <v> …`.
export const versionIn = (tool: OwnToolName, out: string): string | undefined => {
  const first = out
    .split(/\r?\n/)
    .find((l) => l.trim() !== "")
    ?.trim();
  if (first === undefined) return undefined;
  if (tool === "ffmpeg") return /^ffmpeg version (\S+)/.exec(first)?.[1];
  return /^\S{1,40}$/.test(first) ? first : undefined;
};

export interface FoundToolsDeps {
  readonly files: Pick<Files, "stat" | "lstat" | "realpath">;
  readonly platform: NodeJS.Platform;
  readonly folders: Effect.Effect<ReadonlyArray<string>>; // `toolFolders`', at each look
  readonly toolsFolder?: string; // Arroxy's own, never offered
  // Whether a file, its links resolved, was downloaded, by Arroxy or a
  // browser: never offered either, as nobody installed it.
  readonly downloaded: (file: string) => Effect.Effect<boolean, unknown>;
  // Where package managers may be (`managerPlaces`'), at each look, or
  // `sandboxed` when Arroxy sees none of the computer's.
  readonly managers?: Effect.Effect<ReadonlyArray<ManagerPlace> | "sandboxed">;
  // Whether Arroxy's own build of a tool can't be set up or run (Tools'
  // `stuck`), which alone lets the core offer to install the user's own.
  readonly stuck: (tool: OwnToolName) => boolean;
  readonly own: () => OwnTools;
  // Where the core reaches a file `own` names (Host's `toolAt`).
  readonly reach?: (file: string) => string;
  // What one run of the user's own file for its version printed, `""` for nothing,
  // false when the system refuses to run it, or none when it didn't run or
  // answer otherwise, which a later look tries again.
  readonly run: (ref: ToolRef) => Effect.Effect<string | false | undefined>;
  // The offers or a version changed.
  readonly onChange: Effect.Effect<void>;
  // The file `tools.<tool>` names was replaced in place, as by an upgrade,
  // and has stayed the same for two looks, so none is told half written.
  readonly onReplaced: (tool: OwnToolName) => Effect.Effect<void>;
}

const LOOK_EVERY = "5 seconds";

export const makeFoundTools = (deps: FoundToolsDeps) => {
  const { files, platform } = deps;
  const exe = (tool: OwnToolName) => (platform === "win32" ? `${tool}.exe` : tool);
  // Each file's version by the key `lookOwn` gives it, which a replaced
  // file changes; `null` when its run answered without one, false when the
  // system refuses to run it.  Neither runs again until the file changes or
  // the core starts anew: Windows shows a message at each refusal.
  let versions = new Map<string, string | null | false>();
  // Whether each file was downloaded, or how many looks found it wasn't, by the
  // same key.
  let origin = new Map<string, number | "downloaded">();
  let offers: ReadonlyArray<FoundTool> = [];
  let installs: ReadonlyArray<InstallCommand> = [];
  let cantInstall: { readonly [T in OwnToolName]?: NoInstall } = {};
  // Each own file's version, with the file, so a setting changed since the
  // look shows none rather than the last file's.
  let ownVersions: { readonly [T in OwnToolName]?: { path: string; version: string } } = {};
  // Each own file as last told, by the key `lookOwn` gives it, kept while the
  // file is gone, as in the middle of an upgrade; `next`: another key the
  // last look found.
  const ownKeys = new Map<OwnToolName, { path: string; key: string; next?: string }>();
  const realOf = (file: string) => Effect.orElseSucceed(files.realpath(file), () => file);
  const under = (file: string, folder: string) => {
    const rel = path.relative(folder, file);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  };

  // What a run of the file as it is now told, kept for the next look;
  // undefined when it never ran.
  const known = (ref: ToolRef, seen: Map<string, string | null | false>) => {
    const v = seen.has(ref.version) ? seen.get(ref.version) : versions.get(ref.version);
    if (v !== undefined) seen.set(ref.version, v);
    return v;
  };
  const versionOf = (ref: ToolRef, seen: Map<string, string | null | false>) =>
    Effect.gen(function* () {
      const before = known(ref, seen);
      if (before !== undefined) return before ?? undefined;
      const out = yield* deps.run(ref);
      if (out === undefined) return undefined;
      if (out === false) {
        seen.set(ref.version, false);
        return false;
      }
      const v = versionIn(ref.tool as OwnToolName, out);
      seen.set(ref.version, v ?? null);
      return v;
    });

  // Whether any file of a find was downloaded; none where that can't be told.
  const fetched = (ref: ToolRef) =>
    Effect.gen(function* () {
      for (const f of Object.values(ref.files)) {
        const is = yield* Effect.orElseSucceed(deps.downloaded(yield* realOf(f)), () => undefined);
        if (is !== false) return is;
      }
      return false;
    });

  // One look at every folder; the offers and versions it finds replace the
  // last look's, and a change is told.
  const look = Effect.gen(function* () {
    const seen = new Map<string, string | null | false>();
    const folders = yield* deps.folders;
    const ownReal = yield* realOf(deps.toolsFolder ?? "");
    const set = deps.own();
    const nextOwn: { [T in OwnToolName]?: { path: string; version: string } } = {};
    const nextOffers: Array<FoundTool> = [];
    const replaced: Array<OwnToolName> = [];
    const nextOrigin: typeof origin = new Map();
    for (const tool of ownToolNames) {
      const setFile = set[tool];
      const setAt = setFile === undefined ? undefined : (deps.reach?.(setFile) ?? setFile);
      const setReal = setAt === undefined ? undefined : yield* realOf(setAt);
      if (setFile !== undefined && setAt !== undefined) {
        const r = yield* Effect.orElseSucceed(
          lookOwn(files, tool, setAt, platform),
          () => undefined,
        );
        if (r?._tag === "ready") {
          const key = r.ref.version;
          const was = ownKeys.get(tool);
          if (was?.path !== setFile) ownKeys.set(tool, { path: setFile, key });
          else if (was.key !== key && was.next === key) replaced.push(tool);
          else was.next = key;
          const v = yield* versionOf(r.ref, seen);
          if (typeof v === "string") nextOwn[tool] = { path: setFile, version: v };
        }
      }
      const reals = new Set<string>();
      for (const folder of folders) {
        const file = path.join(folder, exe(tool));
        const r = yield* Effect.orElseSucceed(
          lookOwn(files, tool, file, platform),
          () => undefined,
        );
        if (r?._tag !== "ready") continue;
        const real = yield* realOf(file);
        if (reals.has(real) || real === setReal) continue;
        if (deps.toolsFolder !== undefined && under(real, ownReal)) continue;
        reals.add(real);
        // Asked in two looks, as Arroxy records a file just after it is there;
        // one downloaded stays so, and one that can't be asked about waits.
        const before = origin.get(r.ref.version) ?? 0;
        let next: number | "downloaded" | undefined = before;
        if (before !== "downloaded" && before < 2) {
          const is = yield* fetched(r.ref);
          next = is === false ? before + 1 : is === true ? "downloaded" : undefined;
        }
        if (next !== undefined) nextOrigin.set(r.ref.version, next);
        if (next === undefined || next === "downloaded") continue;
        const v = known(r.ref, seen);
        if (v === false) continue; // no better than Arroxy's own refused
        nextOffers.push({ tool, path: file, ...(typeof v === "string" ? { version: v } : {}) });
      }
    }
    // Each tool not found gets the command that installs it, which
    // `installs` offers only while Arroxy's own is stuck and none is set
    // (install-commands.ts).
    // A package manager counts by its own file, a link included: WinGet's
    // is an app alias, which no stat follows.
    const places = deps.managers === undefined ? [] : yield* deps.managers;
    const present: Array<ManagerPlace> = [];
    for (const place of places === "sandboxed" ? [] : places) {
      if (present.some((m) => m.manager === place.manager)) continue;
      const s = yield* Effect.orElseSucceed(files.lstat(place.file), () => undefined);
      if (s !== undefined) present.push(place);
    }
    const nextInstalls: Array<InstallCommand> = [];
    const nextCant: { [T in OwnToolName]?: NoInstall } = {};
    for (const t of ownToolNames) {
      if (nextOffers.some((f) => f.tool === t)) continue;
      const i = installCommand(t, present, platform);
      if (i !== undefined) nextInstalls.push(i);
      else
        nextCant[t] =
          places === "sandboxed"
            ? "sandboxed"
            : present.length === 0
              ? "no_manager"
              : "not_shipped";
    }
    const changed =
      JSON.stringify([nextOffers, nextOwn, nextInstalls, nextCant]) !==
      JSON.stringify([offers, ownVersions, installs, cantInstall]);
    versions = seen;
    origin = nextOrigin;
    offers = nextOffers;
    ownVersions = nextOwn;
    installs = nextInstalls;
    cantInstall = nextCant;
    if (changed) yield* deps.onChange;
    for (const tool of replaced) {
      const was = ownKeys.get(tool)!;
      was.key = was.next!;
      yield* deps.onReplaced(tool);
    }
  });

  // A look asked for now, as when a `tools.<tool>` setting changed, ends
  // the wait between looks.
  let wake: (() => void) | undefined;
  let woken = false;
  const pause = Effect.raceFirst(
    Effect.sleep(LOOK_EVERY),
    Effect.callback<void>((resume) => {
      if (woken) return resume(Effect.void);
      wake = () => resume(Effect.void);
    }),
  ).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        wake = undefined;
        woken = false;
      }),
    ),
  );

  const found = (): ReadonlyArray<FoundTool> => {
    const set = deps.own();
    return offers.filter((f) => f.path !== set[f.tool]);
  };

  return {
    look,
    /** Looks now, then every 5 s, for as long as it runs; a look that
     * fails is logged, and the next one tries again. */
    watch: Effect.forever(
      Effect.andThen(
        Effect.catchCause(look, (cause) => Effect.logWarning("tool_search_failed", cause)),
        pause,
      ),
    ) as Effect.Effect<never>,
    /** Ends the wait for the next look. */
    lookSoon: Effect.sync(() => {
      woken = true;
      wake?.();
    }),
    /** Each tool's found files, the one its setting names left out. */
    found,
    /**
     * Where the files of the find at `file` really are, while it is one of
     * `found` that still runs and, asked anew, wasn't downloaded; none for any
     * other path, which isn't looked at.
     */
    standing: (tool: OwnToolName, file: string): Effect.Effect<ReadonlyArray<string> | undefined> =>
      Effect.gen(function* () {
        if (!found().some((f) => f.tool === tool && f.path === file)) return undefined;
        const r = yield* Effect.orElseSucceed(
          lookOwn(files, tool, file, platform),
          () => undefined,
        );
        if (r?._tag !== "ready" || (yield* fetched(r.ref)) !== false) return undefined;
        return yield* Effect.forEach(Object.values(r.ref.files), realOf);
      }),
    /**
     * The command that installs each tool neither found nor set while
     * Arroxy's own can't be set up or run: a fix, never an offer on a
     * computer where Arroxy's own works.
     */
    installs: (): ReadonlyArray<InstallCommand> => {
      const set = deps.own();
      return installs.filter((i) => set[i.tool] === undefined && deps.stuck(i.tool));
    },
    /** Why no command installs `tool`, while `installs` would offer one. */
    noInstall: (tool: OwnToolName): NoInstall | undefined =>
      deps.own()[tool] === undefined && deps.stuck(tool) ? cantInstall[tool] : undefined,
    /** The real version of the file `tools.<tool>` names, when it told one. */
    ownVersion: (tool: OwnToolName): string | undefined => {
      const v = ownVersions[tool];
      return v !== undefined && v.path === deps.own()[tool] ? v.version : undefined;
    },
  };
};
export type FoundTools = ReturnType<typeof makeFoundTools>;
