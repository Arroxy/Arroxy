import * as fs from "node:fs";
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

it("runs claude -p with the prompt on stdin and reads the text and tokens from its JSON result", async () => {
  const spawn = spawnOf(
    claudeSays({
      result: '{"a":"b"}',
      is_error: false,
      usage: { input_tokens: 12, output_tokens: 3 },
    }),
  );
  const reply = await claudeModel({ spawn, model: "sonnet" })("the prompt");
  expect(reply).toEqual({ text: '{"a":"b"}', usage: { input: 12, output: 3 } });
  expect(spawn.calls[0]!.command).toBe("claude");
  expect(spawn.calls[0]!.args.slice(0, 3)).toEqual(["-p", "--output-format", "json"]);
  expect(spawn.calls[0]!.args.slice(-2)).toEqual(["--model", "sonnet"]);
  expect(spawn.calls[0]!.input).toBe("the prompt");
  await claudeModel({ spawn })("p");
  expect(spawn.calls[1]!.args).not.toContain("--model");
});

it("reads claude's usage-limit result, however it exits, as a rate limit, and any other error as an error", async () => {
  const limit = claudeSays({
    result: "Claude usage limit reached. Your limit resets at 5pm.",
    is_error: true,
  });
  await expect(claudeModel({ spawn: spawnOf(limit) })("p")).rejects.toBeInstanceOf(RateLimited);
  const exited: Ran = { code: 1, stdout: "", stderr: "5-hour limit reached, resets 5pm" };
  await expect(claudeModel({ spawn: spawnOf(exited) })("p")).rejects.toBeInstanceOf(RateLimited);
  const other = claudeSays({ result: "Invalid API key", is_error: true });
  const error = await claudeModel({ spawn: spawnOf(other) })("p").catch((e: unknown) => e);
  expect(error).not.toBeInstanceOf(RateLimited);
  expect((error as Error).message).toContain("Invalid API key");
});

it("runs codex exec on the given model at high effort outside a repository and reads its last message from the file", async () => {
  const spawn = spawnOf((args) => {
    fs.writeFileSync(args[args.indexOf("--output-last-message") + 1]!, '{"k":1}');
    return { code: 0, stdout: "progress", stderr: "" };
  });
  const reply = await codexModel({ spawn, model: "judge-1" })("review this");
  expect(reply.text).toBe('{"k":1}');
  expect(spawn.calls[0]!.args.slice(0, 5)).toEqual([
    "exec",
    "-m",
    "judge-1",
    "-c",
    'model_reasoning_effort="high"',
  ]);
  expect(spawn.calls[0]!.args).toContain("--skip-git-repo-check");
  expect(spawn.calls[0]!.input).toBe("review this");
});

it("reads a codex exit on a usage limit as a rate limit", async () => {
  const spawn = spawnOf({
    code: 1,
    stdout: "",
    stderr: "You've hit your usage limit; it resets in 3 hours",
  });
  await expect(codexModel({ spawn, model: "m" })("p")).rejects.toBeInstanceOf(RateLimited);
});

it("starts claude without the maintainer's tools, MCP servers, skills, hooks or session, and codex without their config, rules, MCP servers or instructions", async () => {
  const claude = spawnOf(claudeSays({ result: "{}", is_error: false }));
  await claudeModel({ spawn: claude })("p");
  const args = claude.calls[0]!.args;
  expect(args).toEqual(
    expect.arrayContaining([
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
    ]),
  );
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args).toContain("--safe-mode");
  expect(args).not.toContain("--setting-sources");
  expect(args).not.toContain("--bare");

  const codex = spawnOf((a) => {
    fs.writeFileSync(a[a.indexOf("--output-last-message") + 1]!, "{}");
    return { code: 0, stdout: "", stderr: "" };
  });
  await codexModel({ spawn: codex, model: "m" })("p");
  const c = codex.calls[0]!.args;
  expect(c).toEqual(
    expect.arrayContaining(["--ignore-user-config", "--ignore-rules", "--ephemeral"]),
  );
  expect(c).toContain("mcp_servers={}");
  expect(c).toContain("project_doc_max_bytes=0");
});

it("counts claude's cache tokens in its input", async () => {
  const spawn = spawnOf(
    claudeSays({
      result: "{}",
      is_error: false,
      usage: {
        input_tokens: 5,
        output_tokens: 7,
        cache_creation_input_tokens: 100,
        cache_read_input_tokens: 1000,
      },
    }),
  );
  expect((await claudeModel({ spawn })("p")).usage).toEqual({ input: 1105, output: 7 });
});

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

it("reads a rate limit from the tail of a failed process's stderr, and not the bare word resets", async () => {
  const tail = `${"x".repeat(5000)}\nHTTP 429 Too Many Requests; try again in 3 hours`;
  const limited = spawnOf({ code: 1, stdout: "", stderr: tail });
  await expect(codexModel({ spawn: limited, model: "m" })("p")).rejects.toBeInstanceOf(RateLimited);
  await expect(claudeModel({ spawn: limited })("p")).rejects.toBeInstanceOf(RateLimited);
  const resets = spawnOf({ code: 1, stdout: "", stderr: "the connection resets" });
  expect(
    await codexModel({ spawn: resets, model: "m" })("p").catch((e: unknown) => e),
  ).not.toBeInstanceOf(RateLimited);
});
