// Host's known folders and mount table as Windows names them, read
// through Windows' own tools.  It starts real processes (reg.exe,
// PowerShell), on Windows only, under a registry key of its own that it
// removes.

import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { homesOf, readRegistryText, wholeMounts } from "../src/host.ts";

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

// The mount table's whole read, which `mountvol` and `net use` fall back on
// where their code page lost a letter: on this machine it names at least
// the system drive's root and the volume mounted there.
describe.runIf(process.platform === "win32")("Windows mount table", () => {
  it.effect("is read whole through PowerShell, the system drive's root with its volume", () =>
    Effect.gen(function* () {
      const root = `${(process.env["SystemDrive"] ?? "C:").toUpperCase()}\\`;
      expect(yield* wholeMounts).toContainEqual({
        point: root,
        type: "local",
        source: expect.stringMatching(/^\\\\\?\\Volume\{[0-9a-f-]+\}\\$/i),
      });
    }),
  );
});
