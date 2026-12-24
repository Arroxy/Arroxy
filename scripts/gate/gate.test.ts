import { describe, expect, it } from "vitest";
import { isReleaseVersion } from "../release-build.ts";
import type { ForgejoCall } from "../ci-wait.ts";
import { gateForgejo } from "./forgejo.ts";
import { offersMac, parentVersion } from "./gate.ts";

describe("the gate runner", () => {
  it.each(["0.8.0", "0.8.3", "1.0.0", "2.10.0"])(
    "builds the parent of %s as a plain release version below it, so no update channel arises",
    (version) => {
      const parent = parentVersion(version);
      expect(isReleaseVersion(parent)).toBe(true);
      const [a, b] = [parent, version].map((v) => v.split(".").map(Number));
      const below = a?.findIndex((n, i) => n !== b?.[i]) ?? -1;
      expect(below).toBeGreaterThanOrEqual(0);
      expect(a?.[below]).toBeLessThan(b?.[below] ?? 0);
    },
  );

  // The answers are hand-written, modeled on Forgejo's `actions/runs` and
  // `commits/{ref}/status`: at most 50 at once, whatever limit is asked.
  it("reads a commit's statuses and runs past Forgejo's first 50, where a failure may stand", async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({ id: i, context: `job ${i}` }));
    const call = (async (path: string) => {
      const asked = new URL(path, "https://forgejo.example").searchParams;
      const size = Math.min(50, Number(asked.get("limit")));
      const from = (Number(asked.get("page") ?? 1) - 1) * size;
      const page = items.slice(from, from + size);
      return { statuses: page, workflow_runs: page };
    }) as ForgejoCall;
    const forgejo = gateForgejo(".", call);
    expect((await forgejo.statuses("abc")).at(-1)).toMatchObject({ context: "job 50" });
    expect((await forgejo.runs("abc")).at(-1)).toMatchObject({ id: 50 });
  });
});

describe("offersMac", () => {
  // The shape of release.yml's inputs, hand-written after the file of 2026-12-24.
  const workflow = (options: string) =>
    [
      "on:",
      "  workflow_dispatch:",
      "    inputs:",
      "      mac:",
      '        description: "The Mac"',
      "        type: choice",
      `        options: [${options}]`,
      "        default: macos-15",
      "permissions: {}",
      "",
    ].join("\n");
  it("is whether the workflow's mac input lists that very Mac, not one whose name begins the same", () => {
    expect(offersMac(workflow("macos-15, macos-26, macos-15-intel"), "macos-15-intel")).toBe(true);
    expect(offersMac(workflow("macos-15, macos-26"), "macos-26")).toBe(true);
    expect(offersMac(workflow("macos-15, macos-26"), "macos-15-intel")).toBe(false);
    expect(offersMac(workflow("macos-15-intel"), "macos-15")).toBe(false);
    expect(offersMac("on:\n  push:\n", "macos-26")).toBe(false);
  });
});
