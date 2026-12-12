import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { plainOf } from "../../packages/client/src/catalogSource.ts";
import { localesOf } from "../i18n.ts";
import { main, type Deps } from "./commands.ts";
import { cleanup, english, fakeSpawn, french, itemsIn, project } from "./fake.ts";
import { countsOf, loadGlossary, openProject, stateFile } from "./state.ts";
import { withLock } from "./lock.ts";

afterEach(cleanup);

/** A reader that finds every text it is shown to say the same, with no notes. */
const same = (items: ReadonlyArray<{ key: string }>): Record<string, unknown> =>
  Object.fromEntries(
    items.map((i) => [i.key, { back: "back", verdict: "same", why: "", notes: "" }]),
  );

const depsOf = (
  base: string,
  spawn = fakeSpawn((items) => french(items)),
  env: Deps["env"] = {},
) => {
  const lines: Array<string> = [];
  const deps: Deps = { base, env, spawn, sleep: async () => {}, say: (l) => void lines.push(l) };
  return { deps, lines, spawn };
};

it("prints a plan and calls no model and writes nothing without --run", async () => {
  const base = project();
  for (const command of ["translate", "review", "finish", "all", "glossary"]) {
    const { deps, lines, spawn } = depsOf(base);
    expect(await main([command, "fr"], deps)).toBe(0);
    expect(spawn.calls).toEqual([]);
    expect(lines.at(-1)).toMatch(/plan: no model was called/);
  }
  expect(fs.existsSync(stateFile(base, "fr"))).toBe(false);
  const { deps, lines } = depsOf(base);
  await main(["translate", "fr", "--chunk", "2"], deps);
  expect(lines.slice(0, 5)).toEqual([
    "translate fr (French):",
    "  client: 4 strings, 2 chunks of up to 2",
    "  renderer: 2 strings, 1 chunks of up to 2",
    "  core: 0 strings, 0 chunks of up to 2",
    expect.stringMatching(/^ {2}about \d+ tokens in \(characters \/ 3\)$/),
  ]);
});

it("refuses --run under CI and a review without --review-model, before any call", async () => {
  const base = project();
  const ci = depsOf(base, undefined, { CI: "true" });
  expect(await main(["translate", "fr", "--run"], ci.deps)).toBe(3);
  expect(ci.lines.join("\n")).toMatch(/under CI/);
  expect(ci.spawn.calls).toEqual([]);
  for (const command of ["review", "all"]) {
    const none = depsOf(base);
    expect(await main([command, "fr", "--run"], none.deps)).toBe(2);
    expect(none.lines.join("\n")).toMatch(/--review-model/);
    expect(none.spawn.calls).toEqual([]);
  }
});

it("makes the glossary in one call, and refuses a reply missing a term", async () => {
  const base = project();
  fs.rmSync(path.join(base, "i18n", "glossary"), { recursive: true });
  const bad = depsOf(
    base,
    fakeSpawn(() => ({ download: "téléchargement" })),
  );
  expect(await main(["glossary", "fr", "--run"], bad.deps)).toBe(1);
  expect(bad.lines.join("\n")).toMatch(/lacks queue/);
  expect(loadGlossary(base, "fr")).toBeUndefined();
  const good = depsOf(
    base,
    fakeSpawn(() => ({ download: "téléchargement", queue: " file " })),
  );
  expect(await main(["glossary", "fr", "--run"], good.deps)).toBe(0);
  expect(good.spawn.calls).toHaveLength(1);
  expect(loadGlossary(base, "fr")).toEqual({ download: "téléchargement", queue: "file" });
});

it("refuses to translate before the language has a glossary", async () => {
  const base = project();
  fs.rmSync(path.join(base, "i18n", "glossary"), { recursive: true });
  const { deps, lines, spawn } = depsOf(base);
  expect(await main(["translate", "fr", "--run"], deps)).toBe(1);
  expect(lines.join("\n")).toMatch(/no glossary for fr/);
  expect(spawn.calls).toEqual([]);
});

it("runs translate, review and finish for `all`, with claude then codex, and the result passes the checks", async () => {
  const base = project();
  const spawn = fakeSpawn((items, _call, prompt) =>
    prompt.startsWith("You read") ? same(items) : french(items),
  );
  const { deps, lines } = depsOf(base, spawn);
  expect(
    await main(["all", "fr", "--run", "--review-model", "judge-1", "--model", "writer-1"], deps),
  ).toBe(0);
  expect(spawn.calls.map((c) => c.command)).toEqual(["claude", "claude", "codex", "codex"]);
  expect(spawn.calls[0]!.args).toContain("writer-1");
  expect(spawn.calls[2]!.args).toContain("judge-1");
  expect(lines).toContain("client: 4 of 4 translated, 4 reviewed, 0 failed, 0 pending");
  expect(
    lines.some((l) => l.startsWith("tokens: translate 200 in, 20 out, 2 calls; review ")),
  ).toBe(true);
  const written = JSON.parse(
    fs.readFileSync(path.join(localesOf("client", base), "fr.json"), "utf8"),
  ) as Catalog;
  expect(entries(written)).toHaveLength(Object.keys(plainOf(english.client)).length);
  const status = depsOf(base);
  await main(["status", "fr"], status.deps);
  expect(status.lines[1]).toMatch(/^fr\s+4\/4\s+2\/2\s+0\/0\s+6\s+0\s+0\s+0\s+220, \d+$/);
});

it("stops cleanly at a rate limit without --wait and says to rerun", async () => {
  const base = project();
  let calls = 0;
  const spawn = fakeSpawn(() => ({}));
  const limited: typeof spawn = Object.assign(
    async (...a: Parameters<typeof spawn>) => {
      calls++;
      return calls === 1
        ? {
            code: 0,
            stdout: JSON.stringify({ result: "Usage limit reached, resets 5pm", is_error: true }),
            stderr: "",
          }
        : spawn(...a);
    },
    { calls: spawn.calls },
  );
  const { deps, lines } = depsOf(base, limited);
  expect(await main(["translate", "fr", "--run", "--no-wait"], deps)).toBe(3);
  expect(lines.join("\n")).toMatch(/stopped, rate limited[\s\S]*run the same command again/);
  expect(
    entries(
      JSON.parse(
        fs.readFileSync(path.join(localesOf("client", base), "fr.json"), "utf8"),
      ) as Catalog,
    ),
  ).toEqual([]);
});

it("explains itself on an unknown command, language or flag", async () => {
  for (const argv of [
    [],
    ["translate"],
    ["translate", "xx"],
    ["nope", "fr"],
    ["translate", "fr", "--bogus"],
  ]) {
    const { deps, lines } = depsOf(project());
    expect(await main(argv, deps)).toBe(2);
    expect(lines.join("\n")).toMatch(/usage: pnpm i18n/);
  }
});

it("records the model ids used, `default` for claude with none given", async () => {
  const base = project();
  const spawn = fakeSpawn((items, _call, prompt) =>
    prompt.startsWith("You read") ? same(items) : french(items),
  );
  await main(["all", "fr", "--run", "--review-model", "judge-1"], depsOf(base, spawn).deps);
  expect(openProject(base, "fr").state.models).toEqual({ translate: "default", review: "judge-1" });
  const other = project();
  await main(["translate", "fr", "--run", "--model", "writer-1"], depsOf(other, spawn).deps);
  expect(openProject(other, "fr").state.models.translate).toBe("writer-1");
});

it("refuses a second run on a language while the first holds it, and frees it afterwards", async () => {
  const base = project();
  let second = 0;
  let inside: Promise<number> | undefined;
  const first = depsOf(
    base,
    fakeSpawn((items) => {
      const other = depsOf(base);
      inside ??= main(["translate", "fr", "--run"], other.deps).then((code) => {
        expect(other.lines.join("\n")).toMatch(/refused: another run holds fr/);
        return (second = code);
      });
      return french(items);
    }),
  );
  expect(await main(["translate", "fr", "--run"], first.deps)).toBe(0);
  expect(await inside).toBe(3);
  expect(second).toBe(3);
  expect(fs.existsSync(path.join(base, "i18n", "state", "fr.lock"))).toBe(false);
  expect(await withLock(base, "fr", async () => "free")).toBe("free");
});

it("tells the plan what --retry-failed would try again, and a failed string is retried with the reason quoted", async () => {
  const base = project();
  const never = fakeSpawn((items) => ({ ...french(items), b: "FR Ouvrir" }));
  await main(["translate", "fr", "--run"], depsOf(base, never).deps);
  expect(openProject(base, "fr").state.client["b"]!.failed).toContain("params");
  const plain = depsOf(base);
  await main(["translate", "fr", "--chunk", "2"], plain.deps);
  expect(plain.lines[1]).toBe("  client: 0 strings, 0 chunks of up to 2");
  const retry = depsOf(base);
  await main(["translate", "fr", "--chunk", "2", "--retry-failed"], retry.deps);
  expect(retry.lines[1]).toBe("  client: 1 strings, 1 chunks of up to 2");
  expect(openProject(base, "fr").state.client["b"]!.failed).toContain("params");
  // Clearing the failure keeps its reason in the state.
  expect(openProject(base, "fr").state.client["b"]!.refused).toContain("params");

  const fixed = fakeSpawn((items) => french(items));
  expect(await main(["translate", "fr", "--run", "--retry-failed"], depsOf(base, fixed).deps)).toBe(
    0,
  );
  expect(fixed.calls).toHaveLength(1);
  expect(fixed.calls[0]!.input).toContain("a previous attempt was judged: params");
  expect(openProject(base, "fr").state.client["b"]).toEqual({
    hash: expect.any(String),
    meaning: expect.any(String),
    draft: "FR Open {name}",
    refused: expect.stringContaining("params"),
  });
});

it("exits non-zero when strings got no usable answer", async () => {
  const base = project();
  const { deps, lines } = depsOf(
    base,
    fakeSpawn(() => "no"),
  );
  expect(await main(["translate", "fr", "--run"], deps)).toBe(3);
  expect(lines.join("\n")).toMatch(/6 strings got no usable answer/);
});

it("with --exchange calls no process: it writes each prompt for something else to answer, uses the replies on a rerun, and ends when nothing waits", async () => {
  const base = project();
  const dir = path.join(base, "exchange");
  const args = ["all", "fr", "--run", "--review-model", "judge-1", "--exchange", dir];
  const prompts = (role: string) =>
    fs.readdirSync(dir).filter((f) => f.startsWith(`${role}-`) && f.endsWith(".prompt.md"));
  const answer = (
    role: string,
    reply: (items: ReadonlyArray<{ key: string; text: string }>) => unknown,
  ) => {
    for (const f of prompts(role)) {
      const prompt = fs.readFileSync(path.join(dir, f), "utf8");
      fs.writeFileSync(
        path.join(dir, f.replace(/\.prompt\.md$/, ".reply.md")),
        JSON.stringify(reply(itemsIn(prompt))),
      );
    }
  };
  const first = depsOf(base);
  expect(await main(args, first.deps)).toBe(3);
  expect(first.spawn.calls).toEqual([]);
  expect(prompts("translate")).toHaveLength(2);
  expect(prompts("review")).toEqual([]);
  expect(first.lines.join("\n")).toMatch(/2 prompts wait in .*exchange/);

  answer("translate", (items) => french(items as never));
  const second = depsOf(base);
  expect(await main(args, second.deps)).toBe(3);
  const done = openProject(base, "fr");
  expect(countsOf(done, "client").waiting + countsOf(done, "renderer").waiting).toBe(6);
  expect(prompts("review")).toHaveLength(2);

  answer("review", (items) => same(items));
  const third = depsOf(base);
  expect(await main(args, third.deps)).toBe(0);
  expect(third.spawn.calls).toEqual([]);
  const p = openProject(base, "fr");
  expect(countsOf(p, "client").reviewed + countsOf(p, "renderer").reviewed).toBe(6);
  const files = fs.readdirSync(dir).length;
  expect(await main(args, depsOf(base).deps)).toBe(0);
  expect(fs.readdirSync(dir)).toHaveLength(files);
});

it("lists, in English, each string shipped with an objection and each left English after two readings and a retry, for the maintainer to audit", async () => {
  const base = project();
  const spawn = fakeSpawn((items, _call, prompt) => {
    if (!prompt.startsWith("You read")) return french(items);
    const second = prompt.includes("Reading 2 of 2");
    return Object.fromEntries(
      items.map((i) => [
        i.key,
        {
          back: `back of ${i.key}`,
          verdict:
            i.key === "a" && second ? "same" : i.key === "a" || i.key === "c" ? "differs" : "same",
          why: i.key === "a" ? "it holds, not pauses" : "it halts",
          notes: "",
        },
      ]),
    );
  });
  await main(["all", "fr", "--run", "--review-model", "judge-1"], depsOf(base, spawn).deps);
  const { deps, lines } = depsOf(base);
  expect(await main(["status", "fr"], deps)).toBe(0);
  expect(lines.slice(2)).toEqual([
    "shipped with an objection: 1",
    "  client.a: English «Pause», shipped «FR Pause», read back as «back of a»; objection: it holds, not pauses (read back as: back of a)",
    "kept in English after its readings and a retry: 1",
    expect.stringMatching(/^ {2}client\.c: English «Stop»; .*it halts.*retried.*it halts/),
  ]);
});
