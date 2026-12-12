// A core on a computer of the scenario's own: a gallery-dl on its PATH,
// which the core offers to make the user's own, and, but in
// `no-package-manager`, a package manager, whose command the core offers to
// install yt-dlp with, since the tools list the build ships has no yt-dlp
// for this computer.  The list is signed with a key made for the
// scenario, which the daemon trusts as its build's own.

import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Option, Stream } from "effect";
import { encodeList } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import type { Obj, Scenario } from "../build.ts";

const win = process.platform === "win32";
// A file the core takes for a tool.  It runs one it finds for its version
// but on macOS: here the script answers with none, and Windows refuses to
// start the empty .exe; either way the core offers it with no version.
const runnable = (file: string) => {
  fs.writeFileSync(file, win ? "" : "#!/bin/sh\nexit 0\n");
  fs.chmodSync(file, 0o755);
};

const onComputer = (manager: boolean): Scenario => ({
  about: manager
    ? "a core with nothing added that finds gallery-dl on the computer, and can name the command that installs yt-dlp, which has no build for this computer"
    : "a core with nothing added that finds gallery-dl on the computer, and no package manager to install yt-dlp, which has no build for this computer",
  shows: { settings: "Updates and tools" },
  daemon: (folder) => {
    const tools = path.join(folder, "tools-source");
    fs.mkdirSync(tools, { recursive: true });
    const keys = generateKeys();
    const list = encodeList({
      format: 1,
      sequence: 1,
      expires: "2999-01-01T00:00:00Z",
      hosts: [],
      consentRegions: [],
      tools: {
        "yt-dlp": { versions: [{ version: "2026.01.01", platforms: {} }] },
      },
      refused: [],
      orders: {},
    });
    fs.writeFileSync(path.join(tools, "manifest.json"), list);
    fs.writeFileSync(path.join(tools, "manifest.json.sig"), sign(list, keys.privateKey));
    fs.writeFileSync(path.join(tools, "manifest.pub"), keys.publicKey);
    const computer = path.join(folder, "computer");
    const bin = path.join(computer, "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.join(computer, "home"), { recursive: true });
    runnable(path.join(bin, win ? "gallery-dl.exe" : "gallery-dl"));
    // On Windows the core finds WinGet only as its app alias in the user's
    // WindowsApps (`managerPlaces`), under the home `--tool-search` names.
    const apps = path.join(computer, "home", "AppData", "Local", "Microsoft", "WindowsApps");
    if (manager && win) fs.mkdirSync(apps, { recursive: true });
    if (manager) runnable(win ? path.join(apps, "winget.exe") : path.join(bin, "brew"));
    return ["--tools", tools, "--tool-search", computer];
  },
  build: (ctx) =>
    Effect.gen(function* () {
      type Coded = { readonly code: string };
      type Notice = { tool?: string; noInstall?: string; actions: ReadonlyArray<Coded> };
      // Install, or why there is none, is on the notice about yt-dlp,
      // which the core gives from its first look for tools on: it looks
      // beside serving its first client.  A look that never shows fails the
      // build with the queue as last seen, well inside a test's limit,
      // rather than leaving it to that limit.
      const told = (q: Obj) =>
        (q["notices"] as ReadonlyArray<Notice>).find((n) => n.tool === "yt-dlp");
      let last: Obj | undefined;
      const looked = (q: Obj) =>
        told(q)?.noInstall !== undefined ||
        (told(q)?.actions ?? []).some((a) => a.code === "install_tool");
      const queue = yield* ctx.watch({ of: { _tag: "queue" } }).pipe(
        Stream.filter((e) => e["_tag"] === "record"),
        Stream.map((e) => e["record"] as Obj),
        Stream.tap((q) => Effect.sync(() => void (last = q))),
        Stream.filter(looked),
        Stream.runHead,
        Effect.timeoutOption("20 seconds"),
        Effect.flatMap((q) =>
          Option.isSome(q) && Option.isSome(q.value)
            ? Effect.succeed(q.value.value)
            : Effect.fail(
                new Error(
                  `the core's look for tools never showed; the queue last read ${JSON.stringify(
                    last === undefined
                      ? null
                      : { notices: last["notices"], actions: last["actions"] },
                  )}`,
                ),
              ),
        ),
      );
      const codes = [
        ...(queue["actions"] as ReadonlyArray<Coded>),
        ...(told(queue)?.actions ?? []),
      ].map((a) => a.code);
      if (!manager && told(queue)?.noInstall !== "no_manager")
        return yield* Effect.fail(
          new Error(`expected yt-dlp's no_manager, got ${told(queue)?.noInstall}`),
        );
      for (const code of manager ? ["use_found_tool", "install_tool"] : ["use_found_tool"])
        if (!codes.includes(code))
          return yield* Effect.fail(
            new Error(`expected a ${code} action, got ${codes.join(", ")}`),
          );
      return { refs: [] };
    }),
});

export const ownTools = onComputer(true);
export const noPackageManager = onComputer(false);
