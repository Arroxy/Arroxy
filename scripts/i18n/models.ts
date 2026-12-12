// The two models the script talks to, each a function from a prompt to its
// text and the tokens it cost: `claude -p`, which translates, and `codex
// exec`, a model of another vendor, which reads the translations back.  The
// process is injected as `spawn`, so a test passes a fake and nothing here
// starts one; the CLI entry supplies the real one.  A call that hit the
// subscription's limit throws `RateLimited`, which a caller waits out or
// stops on.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** What a finished process left. */
export type Ran = { readonly code: number; readonly stdout: string; readonly stderr: string };

/** Runs `command` with `args`, `input` on its stdin, in `cwd`. */
export type Spawn = (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly input: string; readonly cwd: string },
) => Promise<Ran>;

/** A model: a prompt in, the reply's text and its tokens out. */
export type Model = (prompt: string) => Promise<{
  text: string;
  usage: { input: number; output: number };
}>;

/** A call refused because the plan's usage limit is reached. */
export class RateLimited extends Error {}

/** A call whose reply the exchange folder doesn't hold yet: its prompt now waits there (`exchangeModel`). */
export class Awaiting extends Error {}

/** What a prompt asks for, which an exchange folder's file names start with: who should answer it. */
export type Role = "glossary" | "translate" | "review";

/**
 * A model answered through a folder instead of a process, for a run whose
 * calls something else makes, such as an agent's session that can run many
 * at once on any provider: each prompt is the file
 * `<role>-<hash of the prompt>.prompt.md` in `dir`, and its reply the file
 * `<same>.reply.md` beside it.  A call returns at once when every string it
 * asks for is answered there: by a reply to a prompt with the same
 * instructions (everything above its strings, so a glossary or keep-list
 * edit asks again) and the very same string (its text, note, earlier attempt
 * and errors), whatever else that prompt held, since a rerun groups the
 * strings still pending into other chunks.  Otherwise it writes its prompt
 * and throws `Awaiting`.  A prompt with no list of strings, the glossary's,
 * is answered by its own reply alone.  Tokens are an estimate: characters / 3.
 */
export const exchangeModel =
  (o: {
    dir: string;
    role: Role;
    /** Gets the name of each prompt this run writes, for the run to name what waits. */
    waits?: Set<string>;
  }): Model =>
  async (prompt) => {
    const usage = (text: string) => ({
      input: Math.ceil(prompt.length / 3),
      output: Math.ceil(text.length / 3),
    });
    const name = `${o.role}-${createHash("sha256").update(prompt).digest("hex").slice(0, 16)}`;
    const own = path.join(o.dir, `${name}.reply.md`);
    if (fs.existsSync(own)) {
      const text = fs.readFileSync(own, "utf8");
      return { text, usage: usage(text) };
    }
    const asked = listed(prompt);
    if (asked !== undefined) {
      const answers = answered(o.dir, o.role, asked.head);
      const got = asked.items.map((i) => answers.get(JSON.stringify(i)));
      if (got.every((a) => a !== undefined)) {
        const text = JSON.stringify(
          Object.fromEntries(asked.items.map((i, n) => [(i as { key: string }).key, got[n]])),
        );
        return { text, usage: usage(text) };
      }
    }
    fs.mkdirSync(o.dir, { recursive: true });
    fs.writeFileSync(path.join(o.dir, `${name}.prompt.md`), prompt);
    o.waits?.add(`${name}.prompt.md`);
    throw new Awaiting(name);
  };

/** A prompt's instructions and the strings it lists on its last line, or none when it lists none. */
const listed = (prompt: string) => {
  const at = prompt.lastIndexOf("\n");
  try {
    const items: unknown = JSON.parse(prompt.slice(at + 1));
    return Array.isArray(items) && items.every((i) => typeof i?.key === "string")
      ? { head: prompt.slice(0, at), items: items as ReadonlyArray<{ key: string }> }
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Every answer in `dir` to a `role` prompt with the instructions `head`, by
 * the string asked, as JSON: only an answer of the role's shape (a string to
 * translate, an object with a verdict to read back), the newest reply's where
 * two answer the same string.
 */
const answered = (dir: string, role: Role, head: string): Map<string, unknown> => {
  const out = new Map<string, unknown>();
  if (!fs.existsSync(dir)) return out;
  const replies = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(`${role}-`) && f.endsWith(".reply.md"))
    .map((f) => ({ f, at: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => a.at - b.at)
    .map(({ f }) => f);
  const fits = (v: unknown) =>
    role === "review"
      ? typeof v === "object" && v !== null && "verdict" in v
      : typeof v === "string";
  for (const f of replies) {
    const promptFile = path.join(dir, f.replace(/\.reply\.md$/, ".prompt.md"));
    if (!fs.existsSync(promptFile)) continue;
    const asked = listed(fs.readFileSync(promptFile, "utf8"));
    if (asked === undefined || asked.head !== head) continue;
    let reply: Record<string, unknown>;
    try {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text;
      reply = JSON.parse(fenced.slice(fenced.indexOf("{"), fenced.lastIndexOf("}") + 1));
    } catch {
      continue;
    }
    for (const i of asked.items)
      if (Object.hasOwn(reply, i.key) && fits(reply[i.key]))
        out.set(JSON.stringify(i), reply[i.key]);
  }
  return out;
};

// A usage limit is read only from where a CLI reports its own errors: claude's
// JSON result when it says is_error, and the tail of a failed process's stderr.
// Never from stdout, which a model's own words (or an echoed prompt) fill.
const LIMIT =
  /rate.?limit|usage limit|limit reached|too many requests|try again (in|at|after)|\b429\b/i;
const TAIL = 1500;
const limited = (text: string) => LIMIT.test(text.slice(-TAIL));

const SYSTEM =
  "You translate software interface text. Reply with the JSON asked for and nothing else.";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-i18n-run-"));

/**
 * `claude -p` in safe mode (no CLAUDE.md, skills, plugins, hooks or MCP
 * servers), with no tools, no saved session, no slash commands and a short
 * system prompt: the maintainer's own instructions and tools stay out of a
 * translation, while the user settings that sign the CLI in still apply
 * (dropping them with `--setting-sources local` leaves it unable to sign in
 * when its login lives there).  Its tokens count the cache's too.
 */
export const claudeModel =
  (o: { model?: string; spawn: Spawn }): Model =>
  async (prompt) => {
    const args = [
      "-p",
      "--output-format",
      "json",
      "--tools",
      "",
      "--no-session-persistence",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--safe-mode",
      "--system-prompt",
      SYSTEM,
      ...(o.model === undefined ? [] : ["--model", o.model]),
    ];
    const cwd = scratch();
    try {
      const ran = await o.spawn("claude", args, { input: prompt, cwd });
      let reply:
        | {
            result?: unknown;
            is_error?: boolean;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              cache_creation_input_tokens?: number;
              cache_read_input_tokens?: number;
            };
          }
        | undefined;
      try {
        reply = JSON.parse(ran.stdout);
      } catch {
        reply = undefined;
      }
      const said = typeof reply?.result === "string" ? reply.result : "";
      if (reply?.is_error === true && limited(said))
        throw new RateLimited(said.trim().slice(0, 300));
      if (ran.code !== 0 && limited(ran.stderr))
        throw new RateLimited(ran.stderr.trim().slice(-300));
      if (reply === undefined || reply.is_error === true || ran.code !== 0)
        throw new Error(
          `claude failed (exit ${ran.code}): ${(said || ran.stderr).trim().slice(0, 300)}`,
        );
      const u = reply.usage;
      return {
        text: said,
        usage: {
          input:
            (u?.input_tokens ?? 0) +
            (u?.cache_creation_input_tokens ?? 0) +
            (u?.cache_read_input_tokens ?? 0),
          output: u?.output_tokens ?? 0,
        },
      };
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  };

/**
 * `codex exec` on `model` at high effort, the prompt on stdin and the last
 * message read from a file, outside any repository and without the
 * maintainer's config, rules, MCP servers or project instructions (it has
 * no switch for the instructions file in its own home, `$CODEX_HOME/AGENTS.md`,
 * which it still reads).  It reports no tokens, so its usage is an estimate: characters / 3.
 */
export const codexModel =
  (o: { model: string; spawn: Spawn }): Model =>
  async (prompt) => {
    const cwd = scratch();
    const out = path.join(cwd, "last-message.txt");
    try {
      const ran = await o.spawn(
        "codex",
        [
          "exec",
          "-m",
          o.model,
          "-c",
          'model_reasoning_effort="high"',
          "--ignore-user-config",
          "--ignore-rules",
          "-c",
          "mcp_servers={}",
          "-c",
          "project_doc_max_bytes=0",
          "--skip-git-repo-check",
          "--ephemeral",
          "--sandbox",
          "read-only",
          "--output-last-message",
          out,
          "-",
        ],
        { input: prompt, cwd },
      );
      const said = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
      if (ran.code !== 0 || said.trim() === "") {
        if (ran.code !== 0 && limited(ran.stderr))
          throw new RateLimited(ran.stderr.trim().slice(-300));
        throw new Error(
          `codex failed (exit ${ran.code}): ${(ran.stderr || ran.stdout).trim().slice(-300)}`,
        );
      }
      return {
        text: said,
        usage: { input: Math.ceil(prompt.length / 3), output: Math.ceil(said.length / 3) },
      };
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  };
