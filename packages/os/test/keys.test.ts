import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, expect, it } from "vitest";
import { makeKeys, Secret, secretOf } from "../src/keys.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const HOME = "https://api.example.com/v1";

it("a key is given back for the address it was kept for, and no other", async () => {
  const keys = makeKeys(path.join(dir, "a"));
  await keys.put("openai", HOME, new Secret("sk-one"));
  expect((await keys.get("openai", HOME))?.open()).toBe("sk-one");
  expect(await keys.get("openai", "https://elsewhere.example/v1")).toBeUndefined();
  expect(await keys.get("anthropic", HOME)).toBeUndefined();
  await keys.remove("openai");
  expect(await keys.get("openai", HOME)).toBeUndefined();
});

it.skipIf(process.platform === "win32")("only its user may read a key's file", async () => {
  const folder = path.join(dir, "b");
  fs.mkdirSync(folder, { mode: 0o755 });
  await makeKeys(folder).put("openai", HOME, new Secret("sk-one"));
  await makeKeys(folder).put("openai", HOME, new Secret("sk-two"));
  const modes = [folder, ...fs.readdirSync(folder).map((f) => path.join(folder, f))].map((f) =>
    (fs.statSync(f).mode & 0o777).toString(8),
  );
  expect(modes).toEqual(["700", "600"]);
});

it("a key removed while it is being kept is gone", async () => {
  const keys = makeKeys(path.join(dir, "d"));
  const kept = keys.put("openai", HOME, new Secret("sk-one"));
  await Promise.all([kept, keys.remove("openai")]);
  expect(await keys.get("openai", HOME)).toBeUndefined();
});

it("what a save cut short left goes as the key does, and at the next start", async () => {
  const folder = path.join(dir, "e");
  const left = () => fs.writeFileSync(path.join(folder, "openai.json.1.tmp"), "sk-half");
  const keys = makeKeys(folder);
  await keys.put("openai", HOME, new Secret("sk-one"));
  left();
  await keys.remove("openai");
  expect(fs.readdirSync(folder)).toEqual([]);
  left();
  await makeKeys(folder).get("openai", HOME);
  expect(fs.readdirSync(folder)).toEqual([]);
});

it("a file that isn't whole gives no key, and no error that quotes it", async () => {
  const folder = path.join(dir, "c");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "openai.json"), `{"address":"${HOME}","key":"sk-half`);
  expect(await makeKeys(folder).get("openai", HOME)).toBeUndefined();
});

it("a pasted key loses the blanks around it, and one with a blank inside is no key", () => {
  expect(secretOf("  sk-one\n")?.open()).toBe("sk-one");
  for (const typed of ["", "  ", "sk one", "sk-one\r\nX-Evil: 1"])
    expect(secretOf(typed)).toBeUndefined();
});
