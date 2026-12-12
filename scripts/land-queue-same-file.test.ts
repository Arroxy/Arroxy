// pnpm land's warning, at a join, of a waiting entry its changes conflict with.

import { describe, expect, it } from "vitest";
import { land } from "./land.ts";
import { branchWithFiles, Crash, type Fake, fake, main, repos } from "./land.fake.ts";
import { readState } from "./queue/store.ts";

repos();
describe("pnpm land: a waiting entry its changes conflict with", () => {
  /** `first` waits in the queue with `files`; the `second` branch lands with `more`, and what its caller printed. */
  const second = async (
    files: Record<string, string>,
    more: Record<string, string>,
    opts: { readonly front?: boolean; readonly after?: string } = {},
  ) => {
    const f: Fake = fake();
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
    await expect(
      land("first", { keep: false }, branchWithFiles("first", files), f.deps),
    ).rejects.toThrow(Crash);
    f.kill = undefined;
    expect(readState(main).state.entries.map((e) => e.branch)).toEqual(["first"]);
    const caller = f.caller(2);
    await land("second", { keep: false, ...opts }, branchWithFiles("second", more), caller.deps);
    return caller.lines.join("\n");
  };

  it("is named at the join of a branch that conflicts with it, with the files and the way to land behind it", async () => {
    const said = await second(
      { "shared.txt": "first", "first.txt": "first" },
      { "shared.txt": "second", "second.txt": "second" },
    );
    expect(said).toContain(
      "second conflicts with first, which waits in the queue, in shared.txt: the one that goes second is ejected with 4",
    );
    expect(said).toContain("base second on first and land it with --after first");
    expect(said).not.toContain("first.txt");
  });

  it.each([
    ["a file both change the same way", { "shared.txt": "same" }, { "shared.txt": "same" }, {}],
    ["a branch with no file in common", { "first.txt": "first" }, { "second.txt": "second" }, {}],
    [
      "a branch asked to go first",
      { "shared.txt": "first" },
      { "shared.txt": "second" },
      { front: true },
    ],
    [
      "the parent a branch follows with --after",
      { "shared.txt": "first" },
      { "shared.txt": "second" },
      { after: "first" },
    ],
  ] as const)("is not named for %s", async (_name, files, more, opts) => {
    expect(await second(files, more, opts)).not.toContain("which waits in the queue");
  });
});
