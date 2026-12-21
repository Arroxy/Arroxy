import { expect, it } from "vitest";
import { claudeModel, codexModel, RateLimited, type Ran, type Spawn } from "./models.ts";

const spawnOf = (ran: Ran | ((args: ReadonlyArray<string>) => Ran)) => {
  const calls: Array<{ command: string; args: ReadonlyArray<string>; input: string }> = [];
  const spawn: Spawn = async (command, args, o) => {
    calls.push({ command, args, input: o.input });
    return typeof ran === "function" ? ran(args) : ran;
  };
  return Object.assign(spawn, { calls });
};
const claudeSays = (r: object, code = 0): Ran => ({ code, stdout: JSON.stringify(r), stderr: "" });

it("never reads a rate limit from stdout, an echoed prompt, a model's own words or a successful run", async () => {
  const progress = "working on it\n".repeat(200);
  const echoed = `${"rate limiting resets at noon. ".repeat(80)}\n${progress}error: connection reset by peer`;
  const codexFails = spawnOf({
    code: 1,
    stdout: "rate limit, usage limit reached, resets",
    stderr: echoed,
  });
  const error = await codexModel({ spawn: codexFails, model: "m" })("p").catch((e: unknown) => e);
  expect(error).not.toBeInstanceOf(RateLimited);
  expect((error as Error).message).toContain("codex failed");

  const stdoutOnly = spawnOf({ code: 1, stdout: "usage limit reached", stderr: "" });
  expect(
    await codexModel({ spawn: stdoutOnly, model: "m" })("p").catch((e: unknown) => e),
  ).not.toBeInstanceOf(RateLimited);

  const talks = claudeSays({
    result: "A rate limit is the most requests a site allows.",
    is_error: false,
  });
  expect((await claudeModel({ spawn: spawnOf(talks) })("p")).text).toContain("rate limit");

  const claudeStdout: Ran = { code: 1, stdout: "usage limit reached, resets 5pm", stderr: "boom" };
  expect(
    await claudeModel({ spawn: spawnOf(claudeStdout) })("p").catch((e: unknown) => e),
  ).not.toBeInstanceOf(RateLimited);
});
