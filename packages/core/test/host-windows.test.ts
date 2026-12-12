// Host's known folders as Windows names them, read from the registry
// through Windows' own tools, and what those tools print.  It starts real
// processes (reg.exe, cmd.exe, PowerShell), on Windows only, under a key of
// its own that it removes.

import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { homesOf, readRegistryText, toolOutput } from "../src/host.ts";

const reg = path.win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe");

// Bug: reg.exe prints in the console's OEM code page, which turns a letter
// that page lacks into `?`: at code page 437 every Cyrillic and Chinese
// letter (checked on Windows 11 x64, 2026-12-09), so a Pictures folder that
// OneDrive's backup moved to `…\OneDrive\Зображення` read as a path of `?`s.
describe.runIf(process.platform === "win32")("Windows known folders", () => {
  it.effect(
    "reads a known folder at a path in any script from the registry, every letter kept",
    () =>
      Effect.gen(function* () {
        const key = `HKCU\\Software\\Arroxy test ${process.pid}`;
        const set = (name: string, type: string, value: string) =>
          execFileSync(reg, ["add", key, "/v", name, "/t", type, "/d", value, "/f"]);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            try {
              execFileSync(reg, ["delete", key, "/f"], { stdio: "ignore" });
            } catch {
              // Never made: a write before it failed.
            }
          }),
        );
        set("My Pictures", "REG_EXPAND_SZ", "%USERPROFILE%\\OneDrive\\Зображення");
        set("My Video", "REG_SZ", "D:\\Відео  і кіно");
        set("Personal", "REG_EXPAND_SZ", "%USERPROFILE%\\OneDrive\\图片");
        set("Desktop", "REG_EXPAND_SZ", "%USERPROFILE%\\OneDrive\\Desktop");
        const text = yield* readRegistryText(key);
        expect(homesOf("win32", "C:\\Users\\ann", text, {})).toMatchObject({
          pictures: "C:\\Users\\ann\\OneDrive\\Зображення",
          videos: "D:\\Відео  і кіно",
          documents: "C:\\Users\\ann\\OneDrive\\图片",
          desktop: "C:\\Users\\ann\\OneDrive\\Desktop",
        });
      }).pipe(Effect.scoped),
  );
});

// Bug: Windows' tools print in the console's OEM code page, which Host
// read as UTF-8, so a share or folder named with a letter past ASCII,
// such as `\\nas\Müsik`, read garbled and could take a second key.
// `cmd`'s echo prints in the same code page `net use` and `mountvol` do,
// checked on Windows 11 at code page 437 (a test machine, 2026-11-11).
describe.runIf(process.platform === "win32")("Windows drives", () => {
  it.effect("reads what Windows' own tools print in the console's code page", () =>
    Effect.gen(function* () {
      const cmd = path.win32.join(
        process.env["SystemRoot"] ?? "C:\\Windows",
        "System32",
        "cmd.exe",
      );
      expect((yield* toolOutput(cmd, ["/d", "/c", "echo M\u00fcsik"])).trim()).toBe("M\u00fcsik");
    }),
  );
});
