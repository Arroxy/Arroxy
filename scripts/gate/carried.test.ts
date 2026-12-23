// The addresses inside a release's packages, on tar.gz files made here as
// tarGz.ts lays them out: the one package every OS's `tar` opens.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { PACKAGES } from "../../packages/shell/package/packages.ts";
import { carriedProblems } from "./carried.ts";

const WANT = { reports: "https://reports.test/c", feedback: "https://feedback.test/f" };
const FILE = "Arroxy-linux-x64.tar.gz";

/** A folder holding Linux's tar.gz, whose app's main process is `main`. */
const packed = (main: string) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gate-carried-"));
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
  const top = FILE.slice(0, -".tar.gz".length);
  const dist = path.join(folder, top, "resources", "app", "dist");
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, "main.js"), main);
  execFileSync("tar", ["-czf", FILE, top], { cwd: folder });
  return folder;
};
const linux = PACKAGES.filter((p) => p.os === "linux");

it.each([
  ["both addresses", { reportsUrl: WANT.reports, feedbackUrl: WANT.feedback }, []],
  ["no report address", { feedbackUrl: WANT.feedback }, [/sends no reports to https:\/\/reports/]],
  [
    "another feedback address",
    { reportsUrl: WANT.reports, feedbackUrl: `${WANT.feedback}x` },
    [/sends no feedback to https:\/\/feedback/],
  ],
  [
    "the two swapped",
    { reportsUrl: WANT.feedback, feedbackUrl: WANT.reports },
    [/sends no reports/, /sends no feedback/],
  ],
  ["neither", {}, [/sends no reports/, /sends no feedback/]],
])("a release's package with %s has a problem for each one missing or wrong", (_, has, said) => {
  const problems = carriedProblems(packed(`const built = ${JSON.stringify(has)};`), linux, WANT);
  expect(problems).toHaveLength(said.length);
  for (const [i, s] of said.entries()) expect(problems[i]).toMatch(s);
});

it("a package that can't be read, an OS with none the gate can open, and no package at all are problems, never passed over", () => {
  const folder = packed("");
  fs.writeFileSync(path.join(folder, FILE), "not an archive");
  const portable = PACKAGES.filter((p) => p.name === "portable");
  expect(carriedProblems(folder, [...linux, ...portable], WANT)).toEqual([
    expect.stringMatching(/no win package/),
    expect.stringMatching(/tar\.gz: its .*main\.js can't be read/),
  ]);
  expect(carriedProblems(folder, [], WANT)).toHaveLength(1);
});
