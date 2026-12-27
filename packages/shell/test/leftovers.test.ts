// The Windows portable's start removing what earlier starts left.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { sweepLeftovers } from "../src/leftovers.ts";

// A folder in `temp` holding `files`, as a launcher leaves it.
const left = (temp: string, name: string, files: ReadonlyArray<string>) => {
  for (const f of files) {
    const file = path.join(temp, name, f);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "");
  }
};

// What a folder holds, recursively, sorted.
const holds = (folder: string) =>
  fs.readdirSync(folder, { recursive: true }).map(String).toSorted();

it("the portable's start removes the copies of the app earlier starts' launchers left in TEMP, and a killed launcher's, and nothing else there: not its own copy, a launcher's still starting, another app's or a file outside a launcher's folder; the installed app's start removes them too, which a binary started from anywhere else never does", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-leftovers-"));
  onTestFinished(() => fs.rmSync(temp, { recursive: true, force: true }));
  // What an ended launcher leaves: the files the app still mapped.
  const leftover = ["app/Arroxy.exe", "app/d3dcompiler_47.dll", "app/vk_swiftshader.dll"];
  left(temp, "nsA1.tmp", leftover);
  left(temp, "nsB2.tmp", leftover);
  // This start's own copy.
  left(temp, "nsE5.tmp", ["app/Arroxy.exe", "app/resources/app/dist/core.js"]);
  // A launcher still starting, its archive and what it unpacks it into beside the app.
  const launcher = ["app-64.7z", "7z-out/Arroxy.exe", "app/Arroxy.exe"];
  left(temp, "nsC3.tmp", launcher);
  // A launcher killed an hour ago, which left the same.
  left(temp, "nsF6.tmp", launcher);
  const hourAgo = new Date(Date.now() - 3_600_000);
  fs.utimesSync(path.join(temp, "nsF6.tmp"), hourAgo, hourAgo);
  // Another app's portable, unpacked the same way.
  left(temp, "nsD4.tmp", ["app/Other.exe", "app/d3dcompiler_47.dll"]);
  // Arroxy's binary outside a launcher's folder.
  left(temp, "arroxy-download", leftover);
  const kept = holds(temp).filter((f) => !/^ns(A1|B2|F6)\.tmp/.test(f));

  // Started from anywhere else, nothing goes.
  const before = holds(temp);
  await sweepLeftovers(path.join(temp, "arroxy-download", "app", "Arroxy.exe"));
  expect(holds(temp)).toEqual(before);
  await sweepLeftovers(path.join(temp, "nsE5.tmp", "app", "Arroxy.exe"));
  expect(holds(temp)).toEqual(kept);
  // The installed app's, once the portable it was installed from has ended.
  left(temp, "nsA1.tmp", leftover);
  await sweepLeftovers(path.join(temp, "Programs", "Arroxy.exe"), { temp });
  expect(holds(temp)).toEqual(kept.filter((f) => !f.startsWith("nsE5.tmp")));
});
