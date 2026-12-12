import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { cleanup, project } from "./fake.ts";
import { Locked, withLock } from "./lock.ts";
import { writeAtomic } from "./state.ts";

afterEach(cleanup);

const lockOf = (base: string) => path.join(base, "i18n", "state", "fr.lock");

it("holds the language's lock with this pid while it works and frees it after, even when the work throws", async () => {
  const base = project();
  await withLock(base, "fr", async () => {
    expect(fs.readFileSync(lockOf(base), "utf8")).toBe(String(process.pid));
  });
  expect(fs.existsSync(lockOf(base))).toBe(false);
  await expect(
    withLock(base, "fr", async () => {
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");
  expect(fs.existsSync(lockOf(base))).toBe(false);
});

it("refuses a language a live process holds, and keeps its lock", async () => {
  const base = project();
  fs.mkdirSync(path.dirname(lockOf(base)), { recursive: true });
  fs.writeFileSync(lockOf(base), String(process.pid));
  await expect(withLock(base, "fr", async () => 1)).rejects.toBeInstanceOf(Locked);
  expect(fs.existsSync(lockOf(base))).toBe(true);
  await withLock(base, "de", async () => 1);
});

it("replaces a lock whose process is gone", async () => {
  const base = project();
  fs.mkdirSync(path.dirname(lockOf(base)), { recursive: true });
  fs.writeFileSync(lockOf(base), "2147483646");
  expect(await withLock(base, "fr", async () => "ran")).toBe("ran");
});

it("writes through a temporary name of its own, so another run's temporary file is left alone", () => {
  const base = project();
  const file = path.join(base, "i18n", "x.json");
  fs.writeFileSync(`${file}.tmp`, "another run's half file");
  writeAtomic(file, "mine");
  expect(fs.readFileSync(file, "utf8")).toBe("mine");
  expect(fs.readFileSync(`${file}.tmp`, "utf8")).toBe("another run's half file");
  expect(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp"))).toEqual([
    "x.json.tmp",
  ]);
});
