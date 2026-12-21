// pnpm land's refusal, before a join, of a branch whose changes conflict with a waiting entry.

import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { git } from "./git.ts";
import { CONFLICTS_WAITING, land } from "./land.ts";
import {
  branchWithFiles,
  commit,
  Crash,
  type Fake,
  fake,
  main,
  repos,
  root,
  writeStateNow,
} from "./land.fake.ts";
import { join as joinQueue } from "./queue/decide.ts";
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
      land("first", { hold: true, keep: false }, branchWithFiles("first", files), f.deps),
    ).rejects.toThrow(Crash);
    f.kill = undefined;
    expect(readState(main).state.entries.map((e) => e.branch)).toEqual(["first"]);
    const caller = f.caller(2);
    let checked = false;
    f.staticCheck = () => {
      checked = true;
      return { ok: true, text: "" };
    };
    const code = await land(
      "second",
      { hold: true, keep: false, ...opts },
      branchWithFiles("second", more),
      caller.deps,
    );
    return { code, checked, said: [...caller.lines, ...caller.errors].join("\n") };
  };

  it("refuses, before any check, a branch that conflicts with it, naming the files and both ways on", async () => {
    const { code, checked, said } = await second(
      { "shared.txt": "first", "first.txt": "first" },
      { "shared.txt": "second", "second.txt": "second" },
    );
    expect(code).toBe(CONFLICTS_WAITING);
    expect(checked).toBe(false);
    expect(readState(main).state.entries.map((e) => e.branch)).toEqual(["first"]);
    expect(said).toContain(
      "second conflicts with first, which waits in the queue ahead of it, in shared.txt",
    );
    expect(said).toContain(
      "rebase second on first, push it and land it with pnpm land second --after first",
    );
    expect(said).toContain(
      "or wait for first to land (pnpm land --wait first), then rebase second on forgejo/next, push it and land it again",
    );
    expect(said).not.toContain("first.txt");
  });

  it("refuses at the join a branch whose conflicting entry joined while its checks ran", async () => {
    const f: Fake = fake();
    const dir = branchWithFiles("first", { "shared.txt": "first" });
    const base = git(["rev-parse", "forgejo/next"], main).trim();
    const vetted = git(["rev-parse", "HEAD"], dir).trim();
    f.staticCheck = () => {
      writeStateNow(
        (s) =>
          joinQueue(s, { branch: "first", base, vetted, caller: { pid: 9, start: null }, now: 0 })
            .state,
        "first joins",
      );
      return { ok: true, text: "" };
    };
    const caller = f.caller(2);
    const code = await land(
      "second",
      { keep: false },
      branchWithFiles("second", { "shared.txt": "second" }),
      caller.deps,
    );
    expect(code).toBe(CONFLICTS_WAITING);
    expect(caller.errors.join("\n")).toContain(
      "second conflicts with first, which waits in the queue",
    );
    expect(readState(main).state.entries.map((e) => e.branch)).toEqual(["first"]);
  });

  /** Lands `name` with `files` until it waits in the queue, its caller then gone; its folder. */
  const waiting = async (f: Fake, pid: number, name: string, dir: string): Promise<string> => {
    f.kill = (p, point) => p === pid && point === "wrote the state: joined";
    await expect(land(name, { keep: false }, dir, f.caller(pid).deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    return dir;
  };

  it("is not refused for a branch landed --after its waiting parent over an entry that joined after the parent, which it goes ahead of", async () => {
    const f: Fake = fake();
    await waiting(f, 1, "p", branchWithFiles("p", { "p.txt": "p" }));
    await waiting(f, 2, "x", branchWithFiles("x", { "shared.txt": "x" }));
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    commit(child, "shared.txt", "c");
    git(["push", "-q", "forgejo", "c"], child);
    const caller = f.caller(3);
    const code = await land("c", { keep: false, after: "p" }, child, caller.deps);
    expect(code).not.toBe(CONFLICTS_WAITING);
    expect(caller.errors.join("\n")).not.toContain("which waits in the queue");
  });

  it("is not refused for a newer commit of a waiting branch that conflicts with an entry behind it", async () => {
    const f: Fake = fake();
    const dir = await waiting(f, 1, "b", branchWithFiles("b", { "b.txt": "b" }));
    await waiting(f, 2, "x", branchWithFiles("x", { "shared.txt": "x" }));
    commit(dir, "shared.txt", "b");
    git(["push", "-q", "forgejo", "b"], dir);
    const caller = f.caller(3);
    const code = await land("b", { keep: false }, dir, caller.deps);
    expect(code).not.toBe(CONFLICTS_WAITING);
    expect(caller.errors.join("\n")).not.toContain("which waits in the queue");
  });

  it("refuses a newer commit of a waiting branch that conflicts with an entry behind it that asked to go first", async () => {
    const f: Fake = fake();
    const dir = await waiting(f, 1, "b", branchWithFiles("b", { "b.txt": "b" }));
    f.kill = (p, point) => p === 2 && point === "wrote the state: joined";
    await expect(
      land(
        "x",
        { keep: false, front: true },
        branchWithFiles("x", { "shared.txt": "x" }),
        f.caller(2).deps,
      ),
    ).rejects.toThrow(Crash);
    f.kill = undefined;
    commit(dir, "shared.txt", "b");
    git(["push", "-q", "forgejo", "b"], dir);
    const caller = f.caller(3);
    expect(await land("b", { keep: false }, dir, caller.deps)).toBe(CONFLICTS_WAITING);
    expect(caller.errors.join("\n")).toContain(
      "b conflicts with x, which waits in the queue ahead of it",
    );
  });

  it("refuses a branch landed --after a parent still on its way whose own commits conflict with a waiting entry, offering no second parent", async () => {
    const f: Fake = fake();
    await waiting(f, 1, "x", branchWithFiles("x", { "shared.txt": "x" }));
    branchWithFiles("p", { "p.txt": "p" });
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    commit(child, "shared.txt", "c");
    git(["push", "-q", "forgejo", "c"], child);
    const caller = f.caller(3);
    expect(await land("c", { keep: false, after: "p" }, child, caller.deps)).toBe(
      CONFLICTS_WAITING,
    );
    const said = caller.errors.join("\n");
    expect(said).toContain(
      "c conflicts with x, which waits in the queue ahead of it, in shared.txt",
    );
    expect(said).not.toContain("--after x");
    expect(said).toContain(
      "then rebase c on forgejo/next, push it and land it again with pnpm land c --after p",
    );
  });
});
