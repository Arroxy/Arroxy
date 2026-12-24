import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { localesOf, jsonText } from "../i18n.ts";
import { buildAll, checkAll } from "./check.ts";
import { cleanup, english, fakeModel, french, itemsIn, note, project } from "./fake.ts";
import type { Item } from "./prompts.ts";
import { exchangeModel, RateLimited } from "./models.ts";
import { finish, makeGlossary, review, translate, type Run } from "./translate.ts";
import { countsOf, hashOf, openProject, saveGlossary, stateFile } from "./state.ts";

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
  expect(checkAll(base).refused).toEqual([]);
  edit((c) => ((c["c"] as { text: string }).text = "Stop it"));
  const again = fakeModel((items) => french(items));
  await translate(runOf(base), again);
  expect(askedKeys(again)).toEqual(["c"]);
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

const editGlossary = (base: string, term: string, word: string) => {
  const file = path.join(base, "i18n", "glossary", "fr.json");
  const g = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>;
  fs.writeFileSync(file, jsonText({ ...g, [term]: word }));
};
const askedKeys = (model: { prompts: Array<string> }) =>
  model.prompts.flatMap((p) =>
    JSON.parse(p.split("\n").at(-1)!).map((i: { key: string }) => i.key),
  );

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

it("reads a screen's name inside a setting's name as the setting, not the screen, so a translation that writes the setting's own label passes", async () => {
  const withScreen = {
    ...english,
    renderer: {
      ...english.renderer,
      queueLabel: { text: "Downloads", note: "Name of the screen of downloads." },
    },
  };
  const base = project(withScreen);
  fs.writeFileSync(
    path.join(base, "i18n", "screens.json"),
    jsonText({ Downloads: { label: "renderer:queueLabel", everyday: true } }),
  );
  await translate(
    runOf(base),
    fakeModel((items) => french(items)),
  );
  await accept(base);
  const sources = {
    client: {
      ...english.client,
      setting: {
        slots: {
          network: { text: "Downloads at once", note: "Setting: how many download at once." },
        },
        speed_limit: { text: "Speed limit", note: "Setting: the most all downloads may use." },
        speed_limitHint: {
          text: "Each download gets an equal part: the limit divided by Downloads at once.",
          note: "Explanation under the speed limit.",
        },
      },
    },
    renderer: {
      ...withScreen.renderer,
      gone: { text: "It left the list in Downloads.", note: "Says where a download went." },
      after: {
        text: "After you change Speed limit, Downloads restarts.",
        note: "Says what a change of the setting does.",
      },
    },
  };
  for (const pkg of ["client", "renderer"] as const)
    fs.writeFileSync(path.join(localesOf(pkg, base), "en.source.json"), jsonText(sources[pkg]));
  const model = fakeModel((items) =>
    Object.fromEntries(
      items.map((i) => [
        i.key,
        i.key === "setting.slots.network"
          ? "Simultanés"
          : i.key === "setting.speed_limitHint"
            ? "FR Chacun a une part égale : la limite divisée par « Simultanés »."
            : i.key === "gone" || i.key === "after"
              ? i.errors
                ? `FR ${i.key} « FR Downloads ».`
                : `FR ${i.key}.`
              : `FR ${i.text}`,
      ]),
    ),
  );
  await translate(runOf(base), model);
  // The hint names the setting and passes at once; a sentence that names the screen, though next to a setting's name, still must write its label.
  expect(askedKeys(model).filter((k) => k === "setting.speed_limitHint")).toHaveLength(1);
  expect(askedKeys(model).filter((k) => k === "gone")).toHaveLength(2);
  expect(askedKeys(model).filter((k) => k === "after")).toHaveLength(2);
  expect(words(base, "client")["setting"]).toMatchObject({
    speed_limitHint: "FR Chacun a une part égale : la limite divisée par « Simultanés ».",
  });
  expect(words(base, "renderer")["gone"]).toBe("FR gone « FR Downloads ».");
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
