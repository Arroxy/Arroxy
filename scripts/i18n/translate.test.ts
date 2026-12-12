import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTranslation, entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { plainOf, type Source } from "../../packages/client/src/catalogSource.ts";
import { buildAll, checkAll, localesOf, jsonText } from "../i18n.ts";
import { cleanup, english, fakeModel, french, itemsIn, note, project } from "./fake.ts";
import type { Item } from "./prompts.ts";
import { exchangeModel, RateLimited } from "./models.ts";
import { auditOf, finish, makeGlossary, review, translate, type Run } from "./translate.ts";
import {
  countsOf,
  hashOf,
  openProject,
  saveGlossary,
  stateFile,
  termsOf,
  usageFile,
} from "./state.ts";

afterEach(cleanup);

/** A reader that finds every text it is shown to say the same, with no notes. */
const same = (items: ReadonlyArray<{ key: string }>): Record<string, unknown> =>
  Object.fromEntries(
    items.map((i) => [i.key, { back: "back", verdict: "same", why: "", notes: "" }]),
  );

const said: Array<string> = [];
const slept: Array<number> = [];
const runOf = (base: string, more: Partial<Run> = {}): Run => ({
  base,
  lang: "fr",
  chunk: 40,
  wait: false,
  sleep: async (ms) => void slept.push(ms),
  say: (l) => void said.push(l),
  retryFailed: false,
  ids: { translate: "writer-1", review: "judge-1" },
  ...more,
});
/** What a catalog file ships. */
const shipped = (base: string, pkg: "client" | "renderer" | "core") =>
  JSON.parse(fs.readFileSync(path.join(localesOf(pkg, base), "fr.json"), "utf8")) as Catalog;
/** What the script holds as a package's translations: the shipped ones and those waiting for their review. */
const words = (base: string, pkg: "client" | "renderer" | "core"): Catalog => {
  const p = openProject(base, "fr");
  const out: Record<string, unknown> = {};
  for (const l of p.source[pkg]) {
    const text = p.state[pkg][l.path]?.draft ?? p.words[pkg].get(l.path);
    if (text === undefined) continue;
    const parts = l.path.split(".");
    let at = out;
    for (const part of parts.slice(0, -1)) at = (at[part] ??= {}) as Record<string, unknown>;
    at[parts.at(-1)!] = text;
  }
  return out as Catalog;
};
const stateOf = (base: string) =>
  JSON.parse(fs.readFileSync(stateFile(base, "fr"), "utf8")) as Record<string, any>;
const keys = (c: Catalog) => entries(c).map((e) => e.path);
/** Has the reader find every waiting translation to say the same: they ship. */
const accept = (base: string, more: Partial<Run> = {}) =>
  review(
    runOf(base, more),
    fakeModel((items) => same(items)),
  );

it("translates every string on the first run, writes the files and state, and nothing on the second", async () => {
  const base = project();
  const model = fakeModel((items) => french(items));
  await translate(runOf(base), model);
  expect(model.prompts).toHaveLength(2);
  // A translation waits for its review, in the state, and ships when one passes it.
  expect(shipped(base, "client")).toEqual({});
  expect(shipped(base, "renderer")).toEqual({});
  expect(words(base, "client")).toEqual({
    a: "FR Pause",
    b: "FR Open {name}",
    c: "FR Stop",
    count: "{count, plural, one {# vidéo} many {# vidéos} other {# vidéos}}",
  });
  expect(words(base, "renderer")).toEqual({ d: "FR Resume", e: "FR Remove" });
  const state = stateOf(base);
  expect(state.client.a).toEqual({
    hash: hashOf(english.client["a"] as never),
    meaning: expect.stringMatching(/^[0-9a-f]{16}$/),
    draft: "FR Pause",
  });
  expect(state.client.a.hash).toMatch(/^[0-9a-f]{16}$/);
  expect(state.usage).toBeUndefined();
  expect(openProject(base, "fr").state.usage.translate).toEqual({
    input: 200,
    output: 20,
    calls: 2,
  });
  const plain = { client: plainOf(english.client), renderer: plainOf(english.renderer) };
  for (const pkg of ["client", "renderer"] as const)
    expect(checkTranslation("fr", plain[pkg], words(base, pkg))).toEqual([]);
  await accept(base);
  expect(shipped(base, "client")).toEqual(words(base, "client"));
  expect(stateOf(base).client.a.draft).toBeUndefined();

  const again = fakeModel(() => {
    throw new Error("no call expected");
  });
  expect(await translate(runOf(base), again)).toEqual({});
  expect(again.prompts).toEqual([]);
});

it("hashes the English text, note and limit: a changed note re-translates a string no review has passed, and only that one", async () => {
  const base = project();
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  const changed: typeof english = structuredClone(english);
  (changed.client["c"] as { note: string }).note = note("stops everything and closes the queue");
  fs.writeFileSync(
    path.join(localesOf("client", base), "en.source.json"),
    jsonText(changed.client),
  );
  const model = fakeModel((items) => french(items));
  await translate(runOf(base), model);
  expect(model.prompts).toHaveLength(1);
  const asked = model.prompts[0]!.split("\n").at(-1)!;
  expect(JSON.parse(asked).map((i: { key: string }) => i.key)).toEqual(["c"]);
});

it("leaves a string a review passed passed when only its note changes, so nothing is sent or read again and a check accepts it, and sends it again when its text changes", async () => {
  const base = project();
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  await accept(base);
  const edit = (change: (c: typeof english.client) => void) => {
    const changed: typeof english = structuredClone(english);
    change(changed.client);
    fs.writeFileSync(
      path.join(localesOf("client", base), "en.source.json"),
      jsonText(changed.client),
    );
  };
  edit((c) => ((c["c"] as { note: string }).note = note("stops everything and closes the queue")));
  const quiet = fakeModel(() => {
    throw new Error("a passed string is not sent again for a new note");
  });
  expect(await translate(runOf(base), quiet)).toEqual({});
  expect(await review(runOf(base), quiet)).toEqual({});
  expect(quiet.prompts).toEqual([]);
  expect(countsOf(openProject(base, "fr"), "client")).toMatchObject({ reviewed: 4, pending: 0 });
  expect(words(base, "client")["c"]).toBe("FR Stop");
  buildAll(base);
  expect(checkAll(base)).toEqual([]);
  edit((c) => ((c["c"] as { text: string }).text = "Stop it"));
  const again = fakeModel((items) => french(items));
  await translate(runOf(base), again);
  expect(askedKeys(again)).toEqual(["c"]);
});

it("keeps the tokens spent out of the committed state, and carries on a count recorded there before in the ledger", async () => {
  const base = project();
  fs.mkdirSync(path.dirname(stateFile(base, "fr")), { recursive: true });
  fs.writeFileSync(
    stateFile(base, "fr"),
    jsonText({
      client: {},
      renderer: {},
      usage: { translate: { input: 1000, output: 100, calls: 5 }, review: {} },
      models: { translate: "writer-1", review: "judge-1" },
    }),
  );
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  const state = stateOf(base);
  expect(Object.keys(state)).not.toContain("usage");
  expect(state.models).toEqual({ translate: "writer-1", review: "judge-1" });
  expect(openProject(base, "fr").state.usage.translate).toEqual({
    input: 1200,
    output: 120,
    calls: 7,
  });
  expect(fs.existsSync(usageFile(base, "fr"))).toBe(true);
});

it("has each finished chunk on disk before a later one is rate-limited, and a rerun continues from there", async () => {
  const base = project();
  const limited = fakeModel((items, call) => {
    if (call === 2) throw new RateLimited("usage limit reached, resets at 5pm");
    return french(items);
  });
  const outcome = await translate(runOf(base, { chunk: 2 }), limited);
  expect(outcome.stopped).toMatch(/rate limited/);
  expect(keys(words(base, "client"))).toEqual(["a", "b"]);
  expect(openProject(base, "fr").state.usage.translate.calls).toBe(1);

  const rest = fakeModel((items) => french(items));
  expect(await translate(runOf(base, { chunk: 2 }), rest)).toEqual({});
  const asked = rest.prompts.flatMap((p) =>
    JSON.parse(p.split("\n").at(-1)!).map((i: { key: string }) => i.key),
  );
  expect(asked).toEqual(["c", "count", "d", "e"]);
  expect(keys(words(base, "client"))).toEqual(["a", "b", "c", "count"]);
});

it("sleeps 5 minutes through a rate limit with wait, retries the same chunk, and gives up after 24 hours", async () => {
  slept.length = 0;
  const base = project();
  const once = fakeModel((items, call) => {
    if (call === 1) throw new RateLimited("rate limit");
    return french(items);
  });
  expect(await translate(runOf(base, { wait: true }), once)).toEqual({});
  expect(slept).toEqual([300_000]);
  expect(once.prompts[0]).toBe(once.prompts[1]);

  slept.length = 0;
  const never = fakeModel(() => {
    throw new RateLimited("rate limit");
  });
  const outcome = await translate(runOf(project(), { wait: true }), never);
  expect(outcome.stopped).toMatch(/rate limited/);
  expect(slept).toHaveLength(288);
  expect(slept.reduce((a, b) => a + b)).toBe(24 * 60 * 60_000);
});

it("asks once more for a string that fails a check, quoting its errors, then records it failed and absent, and leaves it until its English changes", async () => {
  const base = project();
  const stubborn = fakeModel((items) => ({
    ...french(items),
    ...Object.fromEntries(items.filter((i) => i.key === "b").map((i) => [i.key, "FR Ouvrir"])),
  }));
  await translate(runOf(base), stubborn);
  const second = stubborn.prompts[1]!;
  expect(JSON.parse(second.split("\n").at(-1)!)).toEqual([
    expect.objectContaining({
      key: "b",
      previous: "FR Ouvrir",
      errors: [expect.stringContaining("params {}, English {name:1}")],
    }),
  ]);
  const state = stateOf(base);
  expect(state.client.b.failed).toContain("params");
  expect(keys(words(base, "client"))).toEqual(["a", "c", "count"]);

  const rerun = fakeModel(() => {
    throw new Error("a failed string is not retried");
  });
  await translate(runOf(base), rerun);
  expect(rerun.prompts).toEqual([]);

  const changed: typeof english = structuredClone(english);
  (changed.client["b"] as { text: string }).text = "Open the file {name}";
  fs.writeFileSync(
    path.join(localesOf("client", base), "en.source.json"),
    jsonText(changed.client),
  );
  const after = fakeModel((items) => french(items));
  await translate(runOf(base), after);
  expect(after.prompts).toHaveLength(1);
  expect(words(base, "client")).toMatchObject({ b: "FR Open the file {name}" });
  expect(stateOf(base).client.b.failed).toBeUndefined();
});

it("accepts a reply in a code fence", async () => {
  const base = project();
  await translate(
    runOf(base),
    fakeModel((items) => `Here you go:\n\`\`\`json\n${JSON.stringify(french(items))}\n\`\`\``),
  );
  expect(keys(words(base, "client"))).toEqual(["a", "b", "c", "count"]);
});

it("keeps the valid keys of a reply and ignores extra ones", async () => {
  const base = project();
  await translate(
    runOf(base),
    fakeModel((items) => ({ ...french(items.slice(1)), extra: "x", d: "not asked of this chunk" })),
  );
  expect(keys(words(base, "client"))).toEqual(["b", "c", "count"]);
  expect(stateOf(base).client.a).toBeUndefined();
});

it("leaves a string pending, never failed, when its reply lacks it or is no JSON, asking once more in the run", async () => {
  const base = project();
  const missing = fakeModel((items) => french(items.slice(1)));
  const outcome = await translate(runOf(base), missing);
  expect(missing.prompts).toHaveLength(4);
  expect(outcome.unanswered).toBe(2);
  expect(openProject(base, "fr").source.client.map((l) => l.path)).toContain("a");
  expect(stateOf(base).client.a).toBeUndefined();
  expect(keys(words(base, "client"))).toEqual(["b", "c", "count"]);

  const base2 = project();
  const refused = fakeModel(() => "I can't help with that.");
  await translate(runOf(base2), refused);
  expect(refused.prompts).toHaveLength(4);
  expect(JSON.stringify(stateOf(base2).client ?? {})).not.toContain("failed");

  const next = fakeModel((items) => french(items));
  expect(await translate(runOf(base2), next)).toEqual({});
  expect(keys(words(base2, "client"))).toHaveLength(4);
});

it("fails a string only when it came back and failed the checks twice, not when its second answer never came", async () => {
  const base = project();
  const flaky = fakeModel((items, call) =>
    call === 1 ? { ...french(items), b: "FR Ouvrir" } : french(items.slice(1)),
  );
  await translate(runOf(base, { chunk: 40 }), flaky);
  expect(stateOf(base).client.b).toBeUndefined();
});

it("fails a string over its limit", async () => {
  const base = project();
  await translate(
    runOf(base),
    fakeModel((items) => ({ ...french(items), a: "FR Pause pause pause" })),
  );
  expect(stateOf(base).client.a.failed).toContain("over its limit of 10");
  expect(keys(words(base, "client"))).toEqual(["b", "c", "count"]);
});

type Say = { verdict: "same" | "differs"; why?: string; notes?: string };

/** A reader whose verdict on each key is `say(key, reading)`, `reading` 1 or 2 as its prompt says. */
const reader = (say: (key: string, reading: 1 | 2) => Say) =>
  fakeModel((items, _n, prompt) =>
    Object.fromEntries(
      items.map((i) => {
        const s = say(i.key, prompt.includes("Reading 2 of 2") ? 2 : 1);
        return [
          i.key,
          { back: `back of ${i.key}`, verdict: s.verdict, why: s.why ?? "", notes: s.notes ?? "" },
        ];
      }),
    ),
  );
const readKeys = (m: { prompts: Array<string> }, n: number) =>
  itemsIn(m.prompts[n]!).map((i) => i.key);
const translated = async (sources?: typeof english) => {
  const base = project(sources);
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  return base;
};

it("ships a text whose reading finds the same meaning whatever it notes on style, keeping what the reader understood and noted", async () => {
  const base = await translated();
  const judge = reader((key) => ({
    verdict: "same",
    notes: key === "c" ? "Stop is stiff here; Arrêter reads better." : "",
  }));
  expect(await review(runOf(base), judge)).toEqual({});
  expect(judge.prompts).toHaveLength(2);
  expect(shipped(base, "client")).toEqual(words(base, "client"));
  const state = stateOf(base);
  expect(state.client.a).toMatchObject({ review: "ok", back: "back of a" });
  expect(state.client.a.notes).toBeUndefined();
  expect(state.client.c).toMatchObject({
    review: "ok",
    notes: "Stop is stiff here; Arrêter reads better.",
  });
  expect(state.client.c.draft).toBeUndefined();
  expect(state.usage).toBeUndefined();
  expect(openProject(base, "fr").state.usage.review).toEqual({ input: 200, output: 20, calls: 2 });
  const none = fakeModel(() => {
    throw new Error("everything is reviewed");
  });
  await review(runOf(base), none);
  expect(none.prompts).toEqual([]);
});

it("reads a text a first reading finds different once more, on its own: a second reading that agrees ships it with the first's reason as an objection, and two block it", async () => {
  const base = await translated();
  const judge = reader((key, reading) =>
    key === "b"
      ? { verdict: reading === 1 ? "differs" : "same", why: "it opens a folder, not a file" }
      : key === "c"
        ? { verdict: "differs", why: reading === 1 ? "it halts, not stops" : "it pauses" }
        : { verdict: "same" },
  );
  await review(runOf(base), judge);
  expect(judge.prompts).toHaveLength(3);
  expect(readKeys(judge, 0)).toEqual(["a", "b", "c", "count"]);
  expect(readKeys(judge, 1)).toEqual(["b", "c"]);
  expect(judge.prompts[1]).toContain("Reading 2 of 2");
  expect(judge.prompts[0]).not.toContain("Reading 2 of 2");
  expect(keys(shipped(base, "client"))).toEqual(["a", "b", "count"]);
  const state = stateOf(base);
  expect(state.client.b.objection).toContain("it opens a folder, not a file");
  expect(state.client.c.failed).toBeUndefined();
  expect(state.client.c.retry).toBe(true);
  expect(state.client.c.prior).toContain("it halts, not stops");
  expect(state.client.c.prior).toContain("it pauses");
});

it("blocks on a single reading a string marked strict", async () => {
  const base = await translated();
  fs.writeFileSync(path.join(base, "i18n", "strict.json"), jsonText(["client:c"]));
  const judge = reader((key) =>
    key === "c" ? { verdict: "differs", why: "it halts" } : { verdict: "same" },
  );
  await review(runOf(base), judge);
  expect(judge.prompts.filter((p) => p.includes("Reading 2 of 2"))).toEqual([]);
  expect(shipped(base, "client")["c"]).toBeUndefined();
  expect(stateOf(base).client.c.retry).toBe(true);
});

it("sends a text two readings blocked back once with both reasons quoted, ships the retry if it reads the same, and leaves it in English with every reason if it is blocked again", async () => {
  const base = await translated();
  const judge = reader((key) =>
    key === "c" ? { verdict: "differs", why: "it halts" } : { verdict: "same" },
  );
  await review(runOf(base), judge);
  const writer = fakeModel((items) =>
    Object.fromEntries(items.map((i) => [i.key, `FR retry ${i.text}`])),
  );
  await translate(runOf(base), writer);
  expect(askedKeys(writer)).toEqual(["c"]);
  expect(itemsIn(writer.prompts[0]!)[0]!.errors![0]).toMatch(/it halts.*it halts/);

  const blocked = reader(() => ({ verdict: "differs", why: "still halts" }));
  await review(runOf(base), blocked);
  expect(keys(shipped(base, "client"))).toEqual(["a", "b", "count"]);
  const c = stateOf(base).client.c;
  expect(c.failed).toMatch(/it halts[\s\S]*retried[\s\S]*still halts/);
  const never = fakeModel(() => {
    throw new Error("a string whose retry was blocked stays English until told to retry");
  });
  await translate(runOf(base), never);
  expect(never.prompts).toEqual([]);

  const base2 = await translated();
  await review(runOf(base2), judge);
  await translate(runOf(base2), writer);
  await review(
    runOf(base2),
    reader(() => ({ verdict: "same" })),
  );
  expect(shipped(base2, "client")["c"]).toBe("FR retry Stop");
  expect(stateOf(base2).client.c).toMatchObject({ review: "ok", refused: expect.any(String) });
});

it("keeps a text that passed shipped through a re-send that no reading passes, and replaces it only when one does, reading a re-send once", async () => {
  const withTerms: typeof english = {
    ...english,
    renderer: {
      ...english.renderer,
      n: { text: "Clear finished downloads", note: note("removes the finished downloads") },
    },
  };
  const base = await translated(withTerms);
  await accept(base);
  expect(shipped(base, "renderer")["n"]).toBe("FR Clear finished downloads");
  editGlossary(base, "download", "fichier téléchargé");
  const writer = fakeModel((items) =>
    Object.fromEntries(items.map((i) => [i.key, "Vider les fichiers téléchargés"])),
  );
  await translate(runOf(base), writer);
  // Nothing takes the passed text away while its replacement waits.
  expect(shipped(base, "renderer")["n"]).toBe("FR Clear finished downloads");
  expect(countsOf(openProject(base, "fr"), "renderer")).toMatchObject({
    pending: 0,
    waiting: 1,
    translated: 3,
  });
  const refusing = reader(() => ({ verdict: "differs", why: "it clears the queue" }));
  await review(runOf(base), refusing);
  expect(refusing.prompts).toHaveLength(1);
  expect(shipped(base, "renderer")["n"]).toBe("FR Clear finished downloads");
  expect(stateOf(base).renderer.n).toMatchObject({
    review: "ok",
    objection: expect.stringContaining("it clears the queue"),
  });
  expect(stateOf(base).renderer.n.draft).toBeUndefined();
  const quiet = fakeModel(() => {
    throw new Error("nothing is pending");
  });
  await translate(runOf(base), quiet);
  expect(quiet.prompts).toEqual([]);

  editGlossary(base, "download", "téléchargement");
  editGlossary(base, "download", "fichier");
  await translate(runOf(base), writer);
  await accept(base);
  expect(shipped(base, "renderer")["n"]).toBe("Vider les fichiers téléchargés");
});

it("sends a passed text's notes to the translator once, and a rewrite replaces it only if it reads the same", async () => {
  const base = await translated();
  const noted = reader(() => ({ verdict: "same", notes: "could read better" }));
  await review(runOf(base), noted);
  const writer = fakeModel((items) =>
    Object.fromEntries(
      items.map((i) => [
        i.key,
        i.key === "a" ? "FR Pause!" : i.key === "c" ? "FR Stop!" : i.previous,
      ]),
    ),
  );
  await translate(runOf(base), writer);
  expect(writer.prompts).toHaveLength(2);
  const asked = itemsIn(writer.prompts[0]!);
  expect(asked[0]).toMatchObject({ key: "a", previous: "FR Pause", notes: "could read better" });
  expect(writer.prompts[0]).toContain("answer with previous unchanged");
  expect(shipped(base, "client")["a"]).toBe("FR Pause");
  const judge = reader((key) =>
    key === "a" ? { verdict: "differs", why: "it adds a mark" } : { verdict: "same" },
  );
  await review(runOf(base), judge);
  expect(readKeys(judge, 0)).toEqual(["a", "c"]);
  expect(shipped(base, "client")).toMatchObject({
    a: "FR Pause",
    b: "FR Open {name}",
    c: "FR Stop!",
  });
  expect(stateOf(base).client.a.objection).toContain("it adds a mark");
  const quiet = fakeModel(() => {
    throw new Error("each string's notes go to the translator once");
  });
  await translate(runOf(base), quiet);
  await review(runOf(base), quiet);
  expect(quiet.prompts).toEqual([]);
});

it("ships only the translations a review passed: unreviewed and failed text in a catalog file leaves it at the next run and reads as English, and status counts none of it", async () => {
  const base = project();
  fs.writeFileSync(
    path.join(localesOf("client", base), "fr.json"),
    jsonText({
      a: "Pause",
      b: "Ouvrir {name}",
      c: "Arrêter",
      count: "{count, plural, one {#} many {#} other {#}}",
    }),
  );
  const leaf = (k: string) => hashOf(english.client[k] as never);
  fs.mkdirSync(path.dirname(stateFile(base, "fr")), { recursive: true });
  fs.writeFileSync(
    stateFile(base, "fr"),
    jsonText({
      client: {
        a: { hash: leaf("a"), review: "ok" },
        b: { hash: leaf("b") },
        c: { hash: leaf("c"), failed: "review: it halts" },
      },
      renderer: {},
      usage: {},
    }),
  );
  const lines = finish({ base, lang: "fr" });
  expect(shipped(base, "client")).toEqual({ a: "Pause" });
  expect(openProject(base, "fr").state.client["b"]!.draft).toBe("Ouvrir {name}");
  expect(openProject(base, "fr").state.client["c"]!.draft).toBeUndefined();
  expect(lines[0]).toBe(
    "client: 1 of 4 translated, 1 reviewed, 1 failed, 1 pending, 1 awaiting review",
  );
  expect(countsOf(openProject(base, "fr"), "client")).toMatchObject({ translated: 1, waiting: 1 });
  await accept(base);
  expect(keys(shipped(base, "client"))).toEqual(["a", "b"]);
});

it("finishes by removing what the checks refuse from the files and recording why", () => {
  const base = project();
  const sources: Source = english.client;
  const state = Object.fromEntries(
    Object.entries(sources).map(([k, v]) => [k, { hash: hashOf(v as never), review: "ok" }]),
  );
  fs.writeFileSync(
    path.join(localesOf("client", base), "fr.json"),
    jsonText({
      a: "Pause",
      b: "Ouvrir",
      c: "Arrêter",
      count: "{count, plural, one {#} other {#}}",
    }),
  );
  fs.mkdirSync(path.dirname(stateFile(base, "fr")), { recursive: true });
  fs.writeFileSync(stateFile(base, "fr"), jsonText({ client: state, renderer: {}, usage: {} }));
  const lines = finish({ base, lang: "fr" });
  expect(keys(words(base, "client"))).toEqual(["a", "c"]);
  expect(stateOf(base).client.b.failed).toContain("params");
  expect(stateOf(base).client.count.failed).toContain("lacks many");
  expect(lines[0]).toBe("client: 2 of 4 translated, 2 reviewed, 2 failed, 0 pending");
  expect(lines.some((l) => l.startsWith("  failed client.b:"))).toBe(true);
});

it("never sends a string made only of names to a model, counts it nowhere and leaves it out of the file", async () => {
  const sources: typeof english = {
    client: {
      title: { text: "Arroxy", note: "The window's heading, the product's name." },
      version: {
        text: "Arroxy {version}",
        note: "Line in the About page with the version number.",
      },
      codecs: { text: "H.264 / AV1", note: "Label of the two codecs the hardware encoder offers." },
      open: { text: "Open in Firefox", note: note("opens the link in the browser") },
    },
    renderer: english.renderer,
    core: english.core,
  };
  const base = project(sources);
  const model = fakeModel((items) => french(items));
  await translate(runOf(base), model);
  const asked = model.prompts.flatMap((p) =>
    JSON.parse(p.split("\n").at(-1)!).map((i: { key: string }) => i.key),
  );
  expect(asked).toEqual(["open", "d", "e"]);
  expect(keys(words(base, "client"))).toEqual(["open"]);
  await accept(base);
  const p = openProject(base, "fr");
  expect(p.names.client).toEqual(new Set(["title", "version", "codecs"]));
  expect(countsOf(p, "client")).toMatchObject({ total: 1, translated: 1, pending: 0 });
});

it("translates the core's release notes as it does any catalog's strings, under their version's key, in the core's own folder", async () => {
  const sources: typeof english = {
    ...english,
    core: {
      notes: {
        v1_0_0: {
          stalled: {
            text: "A stalled download fails.",
            note: "A fix in Arroxy 1.0.0's release notes, shown in What's new as one bullet.",
          },
        },
      },
    },
  };
  const base = project(sources);
  const model = fakeModel((items) => french(items));
  await translate(runOf(base), model);
  expect(keys(words(base, "core"))).toEqual(["notes.v1_0_0.stalled"]);
  await accept(base);
  expect(keys(shipped(base, "core"))).toEqual(["notes.v1_0_0.stalled"]);
  expect(fs.existsSync(path.join(localesOf("core", base), "fr.json"))).toBe(true);
  expect(countsOf(openProject(base, "fr"), "core")).toMatchObject({
    total: 1,
    translated: 1,
    pending: 0,
  });
});

const withTerms: typeof english = {
  ...english,
  renderer: {
    ...english.renderer,
    q: { text: "Clear the queue", note: note("empties the queue") },
    n: { text: "Clear finished downloads", note: note("removes the finished downloads") },
  },
};
const editGlossary = (base: string, term: string, word: string) => {
  const file = path.join(base, "i18n", "glossary", "fr.json");
  const g = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>;
  fs.writeFileSync(file, jsonText({ ...g, [term]: word }));
};
const askedKeys = (model: { prompts: Array<string> }) =>
  model.prompts.flatMap((p) =>
    JSON.parse(p.split("\n").at(-1)!).map((i: { key: string }) => i.key),
  );

it("sends again, after a glossary edit, only the strings whose English uses the edited term, its plural included, recording the words each answers", async () => {
  const base = project(withTerms);
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  editGlossary(base, "download", "fichier téléchargé");
  const p = openProject(base, "fr");
  expect(countsOf(p, "renderer").pending).toBe(1);
  const model = fakeModel((items) => french(items));
  await translate(runOf(base), model);
  expect(askedKeys(model)).toEqual(["n"]);
  expect(stateOf(base).renderer.n.terms).toEqual({ download: "fichier téléchargé" });
  expect(stateOf(base).renderer.q.terms).toEqual({ queue: "file d'attente" });
});

it("takes the glossary a state without recorded terms is first opened with as what its strings answer, so a later edit still sends them again", async () => {
  const base = project(withTerms);
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  // As a state written before terms were recorded: no terms, no glossary.
  const old = stateOf(base);
  for (const pkg of ["client", "renderer"])
    for (const e of Object.values(old[pkg])) delete (e as { terms?: unknown }).terms;
  delete old.glossary;
  fs.writeFileSync(stateFile(base, "fr"), jsonText(old));
  finish(runOf(base));
  expect(stateOf(base).glossary).toEqual({ download: "téléchargement", queue: "file d'attente" });
  editGlossary(base, "queue", "liste");
  const model = fakeModel((items) => french(items));
  await translate(runOf(base), model);
  expect(askedKeys(model)).toEqual(["q"]);
});

it("sends again a shipped translation that writes a term another way though its English doesn't name the term, quoting why, and refuses an answer that writes it again", async () => {
  const base = project({
    ...english,
    renderer: {
      ...english.renderer,
      taken: { text: "{keys} isn't free", note: "Hint under the download shortcut's keys." },
    },
  });
  saveGlossary(base, "fr", {
    download: "téléchargement",
    queue: "file d'attente",
    shortcut: "raccourci",
  });
  const combo = fakeModel((items) =>
    Object.fromEntries(
      items.map((i) => [
        i.key,
        i.key === "taken" ? "La combinaison {keys} est prise" : `FR ${i.text}`,
      ]),
    ),
  );
  await translate(runOf(base), combo);
  await accept(base);
  expect(words(base, "renderer")["taken"]).toBe("La combinaison {keys} est prise");

  fs.mkdirSync(path.join(base, "i18n", "wrong"));
  fs.writeFileSync(
    path.join(base, "i18n", "wrong", "fr.json"),
    jsonText({ shortcut: ["combinaison"] }),
  );
  expect(countsOf(openProject(base, "fr"), "renderer").pending).toBe(1);
  const model = fakeModel((items, call) =>
    Object.fromEntries(
      items.map((i) => [
        i.key,
        call === 1 ? "Les Combinaisons {keys} sont prises" : "Le raccourci {keys} est pris",
      ]),
    ),
  );
  await translate(runOf(base), model);
  expect(askedKeys(model)).toEqual(["taken", "taken"]);
  expect(model.prompts[0]).toContain('"shortcut": [\n    "combinaison"\n  ]');
  expect(itemsIn(model.prompts[0]!)[0]!.errors).toEqual([
    expect.stringContaining(`writes «combinaison» for "shortcut": use the glossary's «raccourci»`),
  ]);
  expect(itemsIn(model.prompts[1]!)[0]!.errors).toEqual([
    expect.stringContaining(`writes «Combinaisons» for "shortcut"`),
  ]);
  expect(words(base, "renderer")["taken"]).toBe("Le raccourci {keys} est pris");
  expect(countsOf(openProject(base, "fr"), "renderer").pending).toBe(0);
});

it("finds a term in the text whichever of singular and plural each is written in, in any case, and not inside another word or in a placeholder, select option or other ICU syntax", () => {
  const g = { subtitles: "s", cookies: "c", download: "d", "sign-in": "i", list: "l", entry: "e" };
  expect(termsOf("Add a subtitle", g)).toEqual({ subtitles: "s" });
  expect(termsOf("Asks which entries", g)).toEqual({ entry: "e" });
  expect(termsOf("{entry} from the {list, select, entry {X} other {Y}}", g)).toEqual({});
  expect(termsOf("Read the cookie file", g)).toEqual({ cookies: "c" });
  expect(termsOf("Downloads waiting", g)).toEqual({ download: "d" });
  expect(termsOf("Needs a Sign-in", g)).toEqual({ "sign-in": "i" });
  expect(termsOf("Listening and a playlist", g)).toEqual({});
});

it("reads a term written inside a longer term as a use of the longer one only, so one word with two senses can be two terms", () => {
  const g = { track: "t", "sound track": "st", "subtitle track": "sub" };
  expect(termsOf("Every sound track is dubbed", g)).toEqual({ "sound track": "st" });
  expect(termsOf("Subtitle tracks and sound tracks", g)).toEqual({
    "sound track": "st",
    "subtitle track": "sub",
  });
  expect(termsOf("The track's tags", g)).toEqual({ track: "t" });
  expect(termsOf("A sound track for each track", g)).toEqual({ track: "t", "sound track": "st" });
});

it("sends a sentence that names a screen again once the screen's label is translated, giving the label as a term, and keeps it only with the label unchanged", async () => {
  const base = project({
    ...english,
    renderer: {
      ...english.renderer,
      doneLabel: { text: "Done", note: "Name of the screen of finished downloads." },
      gone: { text: "It leaves Done after it ends", note: "Hint under a setting." },
    },
  });
  fs.writeFileSync(
    path.join(base, "i18n", "screens.json"),
    jsonText({ Done: { label: "renderer:doneLabel", everyday: true } }),
  );
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  expect(words(base, "renderer")["gone"]).toBe("FR It leaves Done after it ends");
  await accept(base);
  // The label is known now: the sentence answers no label yet, so it is sent again.
  const model = fakeModel((items) =>
    Object.fromEntries(
      items.map((i) => [i.key, i.errors ? "FR Il quitte «FR Done» à la fin" : `FR ${i.text}`]),
    ),
  );
  await translate(runOf(base), model);
  expect(askedKeys(model)).toEqual(["gone", "gone"]);
  expect(model.prompts[0]).toContain('"Done": "FR Done"');
  expect(model.prompts[1]).toContain("names the Done screen: write its label «FR Done» unchanged");
  expect(words(base, "renderer")["gone"]).toBe("FR Il quitte «FR Done» à la fin");
});

it("sends a screen's own title or Open button again once screens.json lists it, only where its text lacks the label", async () => {
  const base = project({
    ...english,
    renderer: {
      ...english.renderer,
      doneLabel: { text: "Done", note: "Name of the screen of finished downloads." },
      doneTitle: { text: "Done", note: "Heading at the top of the Done screen." },
      openDone: { text: "Open Done", note: "Button that opens the Done screen." },
    },
  });
  const screens = (names: ReadonlyArray<string>) =>
    fs.writeFileSync(
      path.join(base, "i18n", "screens.json"),
      jsonText({ Done: { label: "renderer:doneLabel", everyday: true, names } }),
    );
  screens([]);
  const other = (i: { key: string; text: string }) =>
    i.key === "openDone" ? "FR Ouvrir Terminé" : `FR ${i.text}`;
  await translate(
    runOf(base),
    fakeModel((items) => Object.fromEntries(items.map((i) => [i.key, other(i)]))),
  );
  await accept(base);
  // Nothing names the screen yet, so nothing is sent again.
  const quiet = fakeModel(() => {
    throw new Error("no call expected");
  });
  expect(await translate(runOf(base), quiet)).toEqual({});
  screens(["renderer:doneTitle", "renderer:openDone"]);
  const model = fakeModel((items) =>
    Object.fromEntries(items.map((i) => [i.key, i.errors ? "FR Ouvrir «FR Done»" : other(i)])),
  );
  await translate(runOf(base), model);
  // The title already writes the label; the button does not, so only it goes again.
  expect(askedKeys(model)).toEqual(["openDone", "openDone"]);
  expect(model.prompts[1]).toContain("names the Done screen: write its label «FR Done» unchanged");
  expect(words(base, "renderer")["openDone"]).toBe("FR Ouvrir «FR Done»");
});

it("keeps a screen's own label once translated, though its name is no everyday word, and asks nothing more", async () => {
  const base = project({
    ...english,
    renderer: {
      ...english.renderer,
      exploreLabel: { text: "Explore", note: "Name of the screen for browsing sites." },
    },
  });
  fs.writeFileSync(
    path.join(base, "i18n", "screens.json"),
    jsonText({ Explore: { label: "renderer:exploreLabel" } }),
  );
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  await accept(base);
  const again = fakeModel(() => {
    throw new Error("no call expected");
  });
  expect(await translate(runOf(base), again)).toEqual({});
  expect(words(base, "renderer")["exploreLabel"]).toBe("FR Explore");
});

it("asks the glossary only for the terms the language's glossary lacks, keeping each word it has as it is", async () => {
  const base = project();
  editGlossary(base, "download", "fichier");
  const terms = path.join(base, "i18n", "terms.json");
  fs.writeFileSync(
    terms,
    jsonText({ ...JSON.parse(fs.readFileSync(terms, "utf8")), chapter: "A part of a video." }),
  );
  const model = fakeModel((_i, _n, prompt) =>
    prompt.includes('"chapter"') ? { chapter: "chapitre" } : {},
  );
  await makeGlossary(runOf(base), model);
  expect(model.prompts).toHaveLength(1);
  expect(model.prompts[0]).not.toContain('"download"');
  expect(
    JSON.parse(fs.readFileSync(path.join(base, "i18n", "glossary", "fr.json"), "utf8")),
  ).toEqual({ download: "fichier", queue: "file d'attente", chapter: "chapitre" });
  const again = fakeModel(() => {
    throw new Error("no call expected");
  });
  await makeGlossary(runOf(base), again);
  expect(again.prompts).toEqual([]);
});

it("through an exchange folder, asks again only the string whose answer failed, though the pending strings now make another chunk, and reuses every answer already given", async () => {
  const base = project();
  const dir = path.join(base, "exchange");
  const model = exchangeModel({ dir, role: "translate" });
  const answer = (reply: (items: ReadonlyArray<Item>) => Record<string, string>) => {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".prompt.md"))) {
      const out = path.join(dir, f.replace(/\.prompt\.md$/, ".reply.md"));
      if (!fs.existsSync(out))
        fs.writeFileSync(
          out,
          JSON.stringify(reply(itemsIn(fs.readFileSync(path.join(dir, f), "utf8")))),
        );
    }
  };
  const prompts = () => fs.readdirSync(dir).filter((f) => f.endsWith(".prompt.md")).length;
  expect(await translate(runOf(base), model)).toEqual({ awaiting: 2 });
  // One answer loses its placeholder, so the check refuses it.
  answer((items) => ({
    ...french(items),
    ...(items.some((i) => i.key === "b") ? { b: "FR Ouvrir" } : {}),
  }));
  expect(await translate(runOf(base), model)).toEqual({ awaiting: 1 });
  expect(prompts()).toBe(3);
  const again = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".prompt.md"))
    .map((f) => itemsIn(fs.readFileSync(path.join(dir, f), "utf8")))
    .find((items) => items.some((i) => i.errors !== undefined))!;
  expect(again.map((i) => i.key)).toEqual(["b"]);
  answer(() => ({ b: "FR Ouvrir {name}" }));
  expect(await translate(runOf(base), model)).toEqual({});
  expect(words(base, "client")["b"]).toBe("FR Ouvrir {name}");
  expect(prompts()).toBe(3);
});

it("through an exchange folder, asks again after an edit to the instructions, such as the glossary's, and reuses no answer given under the old ones", async () => {
  const base = project({
    ...english,
    renderer: {
      ...english.renderer,
      q: { text: "Clear the queue", note: note("empties the queue") },
    },
  });
  const dir = path.join(base, "exchange");
  const waits = new Set<string>();
  const model = exchangeModel({ dir, role: "translate", waits });
  await translate(runOf(base), model);
  for (const f of waits)
    fs.writeFileSync(
      path.join(dir, f.replace(/\.prompt\.md$/, ".reply.md")),
      JSON.stringify(french(itemsIn(fs.readFileSync(path.join(dir, f), "utf8")))),
    );
  expect(await translate(runOf(base), model)).toEqual({});
  editGlossary(base, "queue", "liste");
  waits.clear();
  expect(await translate(runOf(base), model)).toEqual({ awaiting: 1 });
  expect([...waits]).toHaveLength(1);
  expect(fs.readFileSync(path.join(dir, [...waits][0]!), "utf8")).toContain('"queue": "liste"');
});

it("keeps a passed text shipped when a re-send for new glossary words answers twice with something the checks refuse", async () => {
  const withTerms: typeof english = {
    ...english,
    renderer: {
      ...english.renderer,
      n: { text: "Clear finished downloads", note: note("removes the finished downloads") },
    },
  };
  const base = await translated(withTerms);
  await accept(base);
  editGlossary(base, "download", "fichier téléchargé");
  await translate(
    runOf(base),
    fakeModel((items) => Object.fromEntries(items.map((i) => [i.key, "{oops"]))),
  );
  expect(shipped(base, "renderer")["n"]).toBe("FR Clear finished downloads");
  expect(stateOf(base).renderer.n).toMatchObject({
    review: "ok",
    objection: expect.stringContaining("a re-send broke the checks"),
  });
  const quiet = fakeModel(() => {
    throw new Error("a refused re-send is settled until a term changes again");
  });
  await translate(runOf(base), quiet);
  expect(quiet.prompts).toEqual([]);
});

it("sends again a text a review passed under glossary words that changed while it waited, instead of recording it under the new ones", async () => {
  const base = await translated({
    ...english,
    renderer: {
      ...english.renderer,
      n: { text: "Clear finished downloads", note: note("removes the finished downloads") },
    },
  });
  editGlossary(base, "download", "fichier téléchargé");
  await accept(base);
  expect(shipped(base, "renderer")["n"]).toBe("FR Clear finished downloads");
  const again = fakeModel((items) => french(items));
  await translate(runOf(base), again);
  expect(askedKeys(again)).toEqual(["n"]);
});

it("keeps the reason of a failure recorded before refusals were kept, so a retry still has it", () => {
  const base = project();
  fs.mkdirSync(path.dirname(stateFile(base, "fr")), { recursive: true });
  fs.writeFileSync(
    stateFile(base, "fr"),
    jsonText({
      client: { c: { hash: hashOf(english.client["c"] as never), failed: "review: it halts" } },
      renderer: {},
      usage: {},
    }),
  );
  expect(openProject(base, "fr").state.client["c"]).toMatchObject({
    failed: "review: it halts",
    refused: "review: it halts",
  });
});

it("lists a string shipped with an objection without a back-translation when its state holds none", async () => {
  const base = await translated();
  await accept(base);
  const saved = stateOf(base);
  delete saved.client.a.back;
  saved.client.a.objection = "it holds, not pauses";
  fs.writeFileSync(stateFile(base, "fr"), jsonText(saved));
  expect(auditOf(openProject(base, "fr"))[1]).toBe(
    "  client.a: English «Pause», shipped «FR Pause»; objection: it holds, not pauses",
  );
});
