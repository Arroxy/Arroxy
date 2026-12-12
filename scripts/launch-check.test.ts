import { describe, expect, it } from "vitest";
import { directLaunches } from "./launch-check.ts";

describe("launch-check", () => {
  it("refuses a spawn-family call that names pnpm, npm or npx, however it is written, and names its file and line", () => {
    const call = (fn: string, name: string) => `${fn}(${name}, ["x"]);`;
    const files = {
      "scripts/a.ts": `\n${call("spawnSync", '"pnpm"')}`,
      "scripts/b.ts": call("execFileSync", "'npx'"),
      "packages/c/src/c.ts": call("spawn", "`npm`"),
      "scripts/d.ts": `spawnSync(["pnpm", "x"].join(" "));`,
      "scripts/e.ts": call("execFile", '"pnpm.cmd"'),
    };
    expect(directLaunches(files)).toEqual([
      "scripts/a.ts:2",
      "scripts/b.ts:1",
      "packages/c/src/c.ts:1",
      "scripts/d.ts:1",
      "scripts/e.ts:1",
    ]);
  });

  it("lets through a program held in a variable, other programs, and the helper itself", () => {
    const files = {
      "scripts/a.ts": `spawn(cmd, args); spawnSync("git", ["status"]); show(["pnpm", "dev"]);`,
      "scripts/launch.ts": `spawnSync("pnpm", args)`,
    };
    expect(directLaunches(files)).toEqual([]);
  });
});
