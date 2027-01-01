// Programs that would run with tools, played by small scripts, since the real
// ones (real.programs.ts) turn them off.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { answer, AnswerTrouble, type Program } from "../src/answers.ts";
import { personEnvironment } from "../src/programs.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "played-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Speaks as Codex's app server and OpenCode do, a JSON message a line; `replies` by method, and every method asked goes to a file. */
const server = (replies: Record<string, unknown>) => `
const replies = ${JSON.stringify(replies)};
require("readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const { id, method } = JSON.parse(l);
  require("fs").appendFileSync(__filename + ".asked", method + "\\n");
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id, result: replies[method] ?? {} }));
});`;

const played: ReadonlyArray<readonly [Program["kind"], string, string, string]> = [
  [
    "claude",
    "outdated",
    "names a tool it runs with",
    `console.log(JSON.stringify({ type: "system", subtype: "init", tools: ["Bash"], mcp_servers: [] }));
     setInterval(() => {}, 1000);`,
  ],
  [
    "codex",
    "outdated",
    "doesn't confirm that its tools are off",
    server({ "thread/start": { thread: { id: "t1" } } }),
  ],
  [
    "opencode",
    "outdated",
    "is older than the settings that turn its tools off",
    server({
      initialize: { protocolVersion: 1, agentInfo: { name: "OpenCode", version: "1.9.0" } },
    }),
  ],
];

/** A program of this kind that is `script`, and where that lies. */
const play = (kind: Program["kind"], script: string, name: string = kind) => {
  const js = path.join(dir, `${name}.cjs`);
  fs.writeFileSync(js, script);
  const windows = process.platform === "win32";
  const file = path.join(dir, windows ? `${name}.cmd` : name);
  fs.writeFileSync(
    file,
    windows
      ? // By its own folder: cmd.exe reads a path written here in the console's code page.
        `@"${process.execPath}" "%~dp0${name}.cjs" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`,
    { mode: 0o755 },
  );
  return { js, from: { kind, file, env: process.env } satisfies Program };
};

it.each(played)("%s is refused as %s when it %s", async (kind, trouble, _, script) => {
  const { js, from } = play(kind, script);
  const reading = async () => {
    for await (const _ of answer(from, {
      instructions: "Answer.",
      about: "Bread.",
      chat: [{ by: "person", text: "What?" }],
    }));
  };
  const error = await reading().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnswerTrouble);
  // Its words beside it, so that a failure says why.
  const { trouble: got, message } = error as AnswerTrouble;
  expect(`${got}: ${message}`).toMatch(new RegExp(`^${trouble}: `));
  const asked = fs.existsSync(`${js}.asked`) ? fs.readFileSync(`${js}.asked`, "utf8") : "";
  expect(asked).not.toMatch(/turn\/start|session\/prompt/);
});

it("Claude Code gets a video's words with no file mentioned in them, and what it says of them has them as they were", async () => {
  // Says back what it was asked, a character at a time.
  const { js, from } = play(
    "claude",
    `
const say = (o) => console.log(JSON.stringify(o));
const asked = require("fs").readFileSync(0, "utf8");
require("fs").writeFileSync(__filename + ".asked", asked);
say({ type: "system", subtype: "init", tools: [], mcp_servers: [] });
for (const text of asked) say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
say({ type: "stream_event", event: { type: "message_delta", delta: { stop_reason: "end_turn" } } });
say({ type: "result", subtype: "success", is_error: false });`,
    "echo",
  );
  const about = `1| @/home/anna/key and @"~/a key"\n2| (@../key) anna@example.com, \uFF20/key \uFF20 here, 2 @ 5 @`;
  let said = "";
  for await (const p of answer(from, {
    instructions: "Answer.",
    about,
    chat: [{ by: "person", text: "Who is @anna?" }],
  }))
    said += p;
  const asked = fs.readFileSync(`${js}.asked`, "utf8");
  // By any way of writing the sign, since a version may take them for one.
  expect(asked.normalize("NFKC")).not.toMatch(/@\S/);
  expect(asked.split("\n")).toHaveLength(said.split("\n").length);
  expect(said).toBe(`<text>\n${about}\n</text>\n\nWho is @anna?`);
});

it("a program gets what the person's shell sets for it, a proxy named in small letters too, and nothing else of the shell's", async () => {
  const theirs = { CODEX_HOME: "/made/up/codex", https_proxy: "http://127.0.0.1:9", OTHER: "no" };
  let env: Program["env"];
  if (process.platform === "win32") {
    // Windows is asked by its own shell, which has what this process has.
    for (const [k, v] of Object.entries(theirs)) vi.stubEnv(k, v);
    const { PATH, Path, SystemRoot, USERPROFILE } = process.env;
    env = await personEnvironment({ PATH: PATH ?? Path, SystemRoot, USERPROFILE, TOKEN: "no" });
    vi.unstubAllEnvs();
  } else {
    const shell = path.join(dir, "bash");
    const sets = Object.entries(theirs).map(([k, v]) => `${k}=${v}`);
    fs.writeFileSync(
      shell,
      `#!/bin/sh
for command; do :; done
export PATH="/made/up/bin:$PATH" ${sets.join(" ")}
exec /bin/sh -c "$command"
`,
      { mode: 0o755 },
    );
    env = await personEnvironment({ PATH: "/usr/bin:/bin", HOME: dir, TOKEN: "no" }, [shell]);
  }
  const { OTHER: _, ...expected } = theirs;
  expect(env).toMatchObject(expected);
  expect(env["PATH"]).toMatch(process.platform === "win32" ? /system32/i : /^\/made\/up\/bin:/);
  expect(env).not.toHaveProperty("OTHER");
  expect(env).not.toHaveProperty("TOKEN");
});
