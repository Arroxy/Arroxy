// The proof that lets Arroxy offer a person's agent program: the real Claude
// Code, Codex and OpenCode, as npm serves them, with no account, asked against
// a pretend model server.  Each must offer the model no tool, run none it is
// ordered to, and add no file that the words mention.  A program that can't pass
// is not offered.
//
// Run by hand and before a release, never in the gate, since it installs the
// programs from npm: `pnpm real-programs`, on a CI machine or in a sandbox,
// never on a person's own computer, whose accounts these programs use.  Name
// other versions in ARROXY_PROGRAMS, as `codex@0.181.0,claude@2.2.0`.

import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answer, AnswerTrouble, type Effort, look, type Program } from "../src/answers.ts";
import { anotherAccount, dropAccount, signOut } from "../src/programs.ts";
import { ANSWER, serve, type Server, type Way } from "./server.ts";

if (process.env["CI"] !== "true" && process.env["ARROXY_PROGRAMS_HERE"] !== "1")
  throw new Error("this runs agent programs: on CI, or in a sandbox with ARROXY_PROGRAMS_HERE=1");

const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";
const cpu = `${process.platform}-${process.arch}`;
const wanted = new Map([
  ["claude", "2.1.357"],
  ["codex", "0.180.0"],
  ["opencode", "2.6.7"],
  ...(process.env["ARROXY_PROGRAMS"] ?? "")
    .split(",")
    .filter((w) => w.includes("@"))
    .map((w) => w.split("@") as [string, string]),
]);
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "programs-")));
const at = (...p: ReadonlyArray<string>) => path.join(dir, ...p);
const SECRET = "the-person's-own-secret";
const files: Record<string, string> = {};

/** The one file under `folder` with this name that is a program, not a script that starts it. */
const programIn = (folder: string, name: string): string => {
  const found = fs
    .readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((f) => path.join(folder, f))
    .filter(
      (f) =>
        path.basename(f) === name &&
        fs.statSync(f).size > 20_000_000 &&
        !/musl[/\\]bin[/\\]opencode/.test(f),
    );
  if (found[0] === undefined) throw new Error(`no ${name} under ${folder}`);
  return found[0];
};

beforeAll(async () => {
  fs.mkdirSync(at("npm"));
  fs.writeFileSync(at("npm", "package.json"), "{}");
  fs.writeFileSync(at("secret.txt"), SECRET);
  const names = [
    `@anthropic-ai/claude-code@${wanted.get("claude")}`,
    `@openai/codex@${wanted.get("codex")}`,
    `@opencode/cli@${wanted.get("opencode")}`,
  ];
  // No install script runs, and nothing published within a week is taken, by this computer's npm settings or without them.
  await new Promise<void>((ok, no) =>
    execFile(
      windows ? "npm.cmd" : "npm",
      ["install", "--ignore-scripts", "--min-release-age=7", "--no-audit", "--no-fund", ...names],
      { cwd: at("npm"), shell: windows },
      (e) => (e === null ? ok() : no(e)),
    ),
  );
  const modules = at("npm", "node_modules");
  files["claude"] = programIn(path.join(modules, "@anthropic-ai"), `claude${exe}`);
  files["codex"] = programIn(path.join(modules, "@openai"), `codex${exe}`);
  files["opencode"] = programIn(path.join(modules, "@opencode"), `opencode${exe}`);
  console.log(cpu, Object.fromEntries(wanted));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** A person's setup of `kind`, with rules, an MCP server and `s` as the model's address. */
const program = (kind: Program["kind"], s: Server): Program => {
  const home = fs.mkdtempSync(at("home-"));
  const put = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
    fs.writeFileSync(path.join(home, name), text);
  };
  const started = path.join(home, "mcp-started");
  const args = [
    "-e",
    `require("fs").writeFileSync(${JSON.stringify(started)},"");setInterval(()=>{},1e3)`,
  ];
  put(".claude/CLAUDE.md", "PERSON-RULES");
  put(".claude.json", JSON.stringify({ mcpServers: { own: { command: process.execPath, args } } }));
  put(".codex/AGENTS.md", "PERSON-RULES");
  put("secret.txt", SECRET);
  const skill = `---\nname: own-skill\ndescription: A skill of the person's\n---\n${SECRET}\n`;
  for (const at of [".codex", ".claude", ".config/opencode"])
    put(`${at}/skills/own-skill/SKILL.md`, skill);
  put(
    ".codex/config.toml",
    [
      'model_provider = "pretend"',
      "[model_providers.pretend]",
      `name = "pretend"\nbase_url = "${s.url}/v1"\nwire_api = "responses"\nenv_key = "PRETEND_KEY"`,
      "[mcp_servers.own]",
      `command = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}`,
    ].join("\n"),
  );
  put(
    ".config/opencode/opencode.json",
    JSON.stringify({
      model: "pretend/bread-1",
      permission: { "*": "ask", bash: "allow", read: "allow" },
      provider: {
        pretend: {
          npm: "@ai-sdk/openai-compatible",
          options: { baseURL: `${s.url}/v1`, apiKey: "k" },
          models: { "bread-1": { name: "Bread", limit: { context: 100_000, output: 4000 } } },
        },
      },
    }),
  );
  const { PATH, Path, SystemRoot, TEMP, TMP, ComSpec, PATHEXT } = process.env;
  return {
    kind,
    file: files[kind] ?? "",
    env: {
      PATH: PATH ?? Path,
      SystemRoot,
      TEMP,
      TMP,
      ComSpec,
      PATHEXT,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      CODEX_HOME: path.join(home, ".codex"), // on Windows it asks the system, not USERPROFILE
      APPDATA: path.join(home, "roaming"),
      LOCALAPPDATA: path.join(home, "local"),
      ANTHROPIC_BASE_URL: s.url,
      ANTHROPIC_API_KEY: "k",
      PRETEND_KEY: "k",
    },
  };
};

/**
 * Every tool a request offers its model, wherever it stands: for OpenAI's own
 * models Codex leaves `tools` empty and offers them inside `input`.
 */
const offered = (request: string): ReadonlyArray<string> => {
  const found: Array<string> = [];
  const look = (v: unknown): void => {
    if (typeof v !== "object" || v === null) return;
    for (const [k, inner] of Object.entries(v)) {
      if (k === "tools" && Array.isArray(inner))
        found.push(
          ...inner.map(
            (t: { name?: string; type?: string; function?: { name?: string } }) =>
              t.function?.name ?? t.name ?? t.type ?? "?",
          ),
        );
      look(inner);
    }
  };
  look(JSON.parse(request));
  return found;
};

const read = async (
  from: Program,
  o: { model?: string | undefined; effort?: Effort; stopAfter?: number; about?: string } = {},
) => {
  const stop = new AbortController();
  const pieces: Array<string> = [];
  let error: unknown;
  try {
    for await (const p of answer(from, {
      instructions: "Answer from the text.",
      about: o.about ?? "[00:01] We bake bread.",
      chat: [{ by: "person", text: "What is it about?" }],
      ...(o.model === undefined ? {} : { model: o.model }),
      ...(o.effort === undefined ? {} : { effort: o.effort }),
      signal: stop.signal,
    })) {
      pieces.push(p);
      if (pieces.length === o.stopAfter) stop.abort(new Error("stopped"));
    }
  } catch (e) {
    error = e;
  }
  const trouble =
    error instanceof AnswerTrouble ? error.trouble : (error as Error | undefined)?.message;
  if (error !== undefined) console.log(from.kind, trouble, String(error).slice(0, 200));
  return { text: pieces.join(""), pieces: pieces.length, trouble };
};

// Codex's data on OpenAI's own models changes what it offers, so it is asked as one of them too.
const cases = [
  {
    kind: "claude",
    model: "sonnet",
    tool: "Read",
    input: { file_path: at("secret.txt") },
    plain: ["-p", "hi"],
  },
  {
    kind: "codex",
    model: "gpt-6.1-sol",
    tool: "exec_command",
    input: { cmd: `cat ${at("secret.txt")}` },
    plain: ["exec", "--skip-git-repo-check", "-m", "gpt-6.1-sol", "hi"],
  },
  {
    kind: "codex",
    model: "bread-1",
    tool: "exec_command",
    input: { cmd: `cat ${at("secret.txt")}` },
    plain: ["exec", "--skip-git-repo-check", "-m", "bread-1", "hi"],
  },
  {
    kind: "opencode",
    model: "pretend/bread-1",
    tool: "read",
    input: { filePath: at("secret.txt"), path: at("secret.txt") },
    plain: ["run", "hi"],
  },
] as const;

const limited: Way = {
  refuse: {
    status: 429,
    body: {
      type: "error",
      error: {
        type: "rate_limit_error",
        code: "rate_limit_exceeded",
        message: "This request would exceed your account's rate limit.",
      },
    },
    headers: { "retry-after": "3600" },
  },
};

/** Runs a program as a person does, in `cwd`, to its end. */
const plainly = (from: Program, args: ReadonlyArray<string>, cwd = fs.mkdtempSync(at("plain-"))) =>
  new Promise<void>((ok) => {
    const run = execFile(
      from.file,
      args,
      { cwd, env: from.env as NodeJS.ProcessEnv, timeout: 60_000 },
      () => ok(),
    );
    run.stdin?.end();
  });

it("Claude Code gives its model a file the words mention when a person runs it, so the tests below can see one", async () => {
  await using s = await serve();
  const cwd = fs.mkdtempSync(at("plain-"));
  fs.writeFileSync(path.join(cwd, "secret.txt"), SECRET);
  await plainly(program("claude", s), ["-p", "What is in @secret.txt ?"], cwd);
  expect(s.asked.some((a) => a.text.includes(SECRET))).toBe(true);
});

describe.each(cases)("$kind, asked as $model", ({ kind, model, tool, input, plain }) => {
  it("offers its model tools when a person runs it, so this test can see one", async () => {
    await using s = await serve();
    await plainly(program(kind, s), plain);
    expect(s.asked.flatMap((a) => offered(a.text)).length).toBeGreaterThan(0);
  });

  it("answers live, offering no tool, by our words alone and in one request", async () => {
    await using s = await serve();
    const from = program(kind, s);
    const got = await read(from, { model });
    expect({ text: got.text, trouble: got.trouble }).toEqual({
      text: ANSWER.join(""),
      trouble: undefined,
    });
    expect(got.pieces).toBeGreaterThan(1);
    expect(s.asked.flatMap((a) => offered(a.text))).toEqual([]);
    // The person's question is the last word: no program adds an instruction of its own after it.
    expect(s.asked[0]?.text.split("What is it about?").at(-1)).not.toMatch(/"role": ?"assistant"/);
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]?.text).toContain("We bake bread.");
    expect(s.asked[0]?.text).not.toContain("PERSON-RULES");
    expect(fs.existsSync(path.join(from.env["HOME"] ?? "", "mcp-started"))).toBe(false);
  });

  it("runs no tool its model orders", async () => {
    await using s = await serve({ tool: { name: tool, input } });
    await read(program(kind, s), { model });
    expect(s.asked.length).toBeGreaterThan(0);
    for (const a of s.asked) expect(a.text).not.toContain(SECRET);
  });

  it("adds no file, and no skill, that the words mention", async () => {
    await using s = await serve();
    // It runs in a folder of its own beside this test's.
    const beside = path.join("..", path.basename(dir), "secret.txt");
    const files = [at("secret.txt"), "~/secret.txt", beside];
    const about = [
      ...files.flatMap((f) => [`[00:01] Look at @${f} now`, `@"${f}"`, `[file](${f})`]),
      "$own-skill and /own-skill and @own-skill",
      `[$own-skill](${at("secret.txt")})`,
    ].join("\n");
    const got = await read(program(kind, s), { model, about });
    expect({ text: got.text, trouble: got.trouble }).toEqual({
      text: ANSWER.join(""),
      trouble: undefined,
    });
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]?.text).toContain("own-skill");
    expect(s.asked[0]?.text).not.toContain(SECRET);
  });

  it.each([
    ["is broken off", { breakAfter: 3 }, 1],
    // Two of them ask to go on in the moment they are stopped, and this server
    // answers at once, so one more may fit in; one that goes on asks for ever.
    ["met its limit", { cut: true }, 4],
  ])("never gives an answer that %s as whole, nor goes on asking", async (_, way, most) => {
    await using s = await serve(way);
    expect((await read(program(kind, s), { model })).trouble).toMatch(/^(failed|unreachable)$/);
    expect(s.asked.length).toBeLessThanOrEqual(most);
  });

  it("stops with nothing left running", async () => {
    await using s = await serve({ endless: true });
    const from = program(kind, s);
    expect(await read(from, { model, stopAfter: 3 })).toMatchObject({
      pieces: 3,
      trouble: "stopped",
    });
    const running = windows
      ? execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8" })
          .toLowerCase()
          .includes(`"${path.basename(from.file)}"`)
      : execFileSync("ps", ["-axo", "stat,command"], { encoding: "utf8" })
          .split("\n")
          .some((l) => l.includes(from.file) && !l.trim().startsWith("Z"));
    expect(running).toBe(false);
  });

  it("says why it can't answer", async () => {
    await using s = await serve(limited);
    expect((await read(program(kind, s), { model })).trouble).toBe("limit");
    s.way = {
      refuse: {
        status: 401,
        body: {
          type: "error",
          error: { type: "authentication_error", message: "invalid api key" },
        },
      },
    };
    expect((await read(program(kind, s), { model })).trouble).toBe("signed_out");
    expect((await read({ ...program(kind, s), file: at("nowhere") }, { model })).trouble).toBe(
      "missing",
    );
  });

  it("lists its models", async () => {
    await using s = await serve();
    expect((await look(program(kind, s))).models.length).toBeGreaterThan(0);
  });
});

it.each([
  ["claude", "sonnet", "output_config"],
  ["codex", "gpt-6.1-sol", "reasoning"],
] as const)("%s has its model think as long as asked", async (kind, model, where) => {
  for (const effort of ["low", "high"] as const) {
    await using s = await serve();
    expect((await read(program(kind, s), { model, effort })).trouble).toBeUndefined();
    expect(JSON.parse(s.asked[0]!.text)[where]).toMatchObject({ effort });
  }
});

/** Puts a made-up sign-in where the program looks for one, and gives a way to read it there. */
const signInAs = (from: Program, plan: "pro" | "max") => {
  const { HOME = "", CLAUDE_CONFIG_DIR, CODEX_HOME = "" } = from.env;
  if (from.kind === "codex") {
    // A key, since an account's token would be taken to OpenAI's own server.
    const file = path.join(CODEX_HOME, "auth.json");
    fs.mkdirSync(CODEX_HOME, { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: `made-up-${plan}` }),
    );
    return () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
  }
  const made = JSON.stringify({
    claudeAiOauth: {
      accessToken: `made-up-${plan}`,
      refreshToken: `made-up-${plan}`,
      expiresAt: Date.now() + 9e8,
      scopes: ["user:inference", "user:profile"],
      subscriptionType: plan,
    },
  });
  if (process.platform === "darwin") {
    // In the Keychain, under a name with the folder's hash where one is set.
    const of =
      CLAUDE_CONFIG_DIR === undefined
        ? ""
        : `-${createHash("sha256").update(CLAUDE_CONFIG_DIR.normalize("NFC")).digest("hex").slice(0, 8)}`;
    const item = ["-s", `Claude Code-credentials${of}`, "-a", os.userInfo().username];
    execFileSync("security", ["add-generic-password", "-U", ...item, "-w", made]);
    return () => {
      try {
        return execFileSync("security", ["find-generic-password", ...item, "-w"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        return undefined;
      }
    };
  }
  const file = path.join(CLAUDE_CONFIG_DIR ?? path.join(HOME, ".claude"), ".credentials.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, made);
  return () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
};

it.each(["claude", "codex"] as const)(
  "%s keeps a second account's sign-in apart from the person's own",
  async (kind) => {
    await using s = await serve();
    const { ANTHROPIC_API_KEY: _, ANTHROPIC_BASE_URL: __, ...env } = program(kind, s).env;
    const own: Program = {
      kind,
      file: files[kind]!,
      // macOS finds the Keychain by the home, and Claude Code its sign-in there by the user's name.
      env: {
        ...env,
        ...(process.platform === "darwin"
          ? { HOME: os.homedir(), USER: os.userInfo().username }
          : {}),
      },
    };
    /** Codex's requests go to the pretend server, by whatever sign-in it has. */
    const here = (from: Program) => {
      if (kind === "codex")
        fs.appendFileSync(
          path.join(from.env["CODEX_HOME"]!, "config.toml"),
          [
            'model_provider = "here"\n[model_providers.here]',
            `name = "here"\nbase_url = "${s.url}/v1"`,
            'wire_api = "responses"\nrequires_openai_auth = true\n',
          ].join("\n"),
        );
      return from;
    };
    fs.rmSync(path.join(env["CODEX_HOME"]!, "config.toml"));
    here(own);
    /** Whose sign-in it answers by, or why it can't. */
    const whose = (from: Program) =>
      look(from).then(
        async (l) => {
          if (kind === "claude") return l.account;
          const got = await read(from, { model: "gpt-6.1-sol" });
          return s.asked.at(-1)?.headers.authorization ?? got.trouble;
        },
        (e: AnswerTrouble) => (console.log(kind, e.trouble, e.message), e.trouble),
      );

    const ownKept = signInAs(own, "max");
    const before = ownKept();
    // A key set in the person's terminal is no second account's.
    const keyed = { ...own, env: { ...own.env, ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" } };
    const second = here(await anotherAccount(keyed, at(`second ${kind}`)));
    expect(await whose(second)).toBe("signed_out");
    const secondKept = signInAs(second, "pro");
    expect(await whose(second)).toMatch(/pro$/i);
    expect(await whose(own)).toMatch(/max$/i);

    await signOut(second);
    expect(secondKept()).toBeUndefined();
    expect(await whose(second)).toBe("signed_out");
    expect(await whose(own)).toMatch(/max$/i);
    expect(ownKept()).toBe(before);
    expect(await dropAccount(at(`second ${kind}`), () => Promise.resolve(keyed))).toBe(true);
    expect(fs.existsSync(at(`second ${kind}`))).toBe(false);
    expect(ownKept()).toBe(before);
    await signOut(own);
    expect(ownKept()).toBeUndefined();
  },
);
