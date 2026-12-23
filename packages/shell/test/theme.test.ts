// The theme of what the system draws of the app (theme.ts), over a real file.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { systemTheme } from "../src/theme.ts";

const kept = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-theme-"));
  onTestFinished(() => fs.rmSync(folder, { recursive: true }));
  return path.join(folder, "theme");
};
// One run of the app: the theme the system draws it in, as Electron holds it.
const run = (file: string) => {
  const native = { themeSource: "system" as "system" | "light" | "dark" };
  return { native, follow: systemTheme(file, native) };
};

it("what the system draws of the app follows Arroxy's theme as it changes, and starts in the last one before the core answers", () => {
  const file = kept();
  const first = run(file);
  expect(first.native.themeSource).toBe("system");
  first.follow("dark");
  expect(first.native.themeSource).toBe("dark");

  const second = run(file);
  expect(second.native.themeSource).toBe("dark");
  second.follow("system");
  expect(second.native.themeSource).toBe("system");
  expect(run(file).native.themeSource).toBe("system");
});

it("a kept theme that can't be read, or that this version doesn't know, starts as the system's", () => {
  const file = kept();
  fs.writeFileSync(file, "sepia");
  expect(run(file).native.themeSource).toBe("system");
  fs.rmSync(file);
  fs.mkdirSync(file);
  const { native, follow } = run(file);
  follow("light");
  expect(native.themeSource).toBe("light");
});
