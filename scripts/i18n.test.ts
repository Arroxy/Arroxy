import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { plainOf, problemsOf, type Source } from "../packages/client/src/catalogSource.ts";
import { jsonText, localesOf, PACKAGES } from "./i18n.ts";
import { buildAll, checkAll, releaseProblems } from "./i18n/check.ts";
import { hashOf } from "./i18n/hash.ts";
import { finish } from "./i18n/translate.ts";

const source: Source = {
  queue: {
    pause: { text: "Pause", note: "Button in a download's row that holds it.", limit: 10 },
    text: { text: "Text", note: "Name of the Text option in the output choices." },
  },
  title: { text: "Arroxy", note: "The window's heading, the product's name." },
};

const folders: Array<string> = [];
const project = (src: Source) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-i18n-"));
  folders.push(base);
  for (const pkg of PACKAGES) {
    fs.mkdirSync(localesOf(pkg, base), { recursive: true });
    fs.writeFileSync(path.join(localesOf(pkg, base), "en.source.json"), jsonText(src));
    fs.writeFileSync(path.join(localesOf(pkg, base), "en.json"), jsonText({}));
  }
  return base;
};
afterEach(() => {
  for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true });
});

it("names, for its own reason, each string that can't go to a translator", () => {
  const bad = {
    noText: { text: "", note: "Button in a download's row that holds it." },
    noNote: { text: "Pause", note: "" },
    repeats: { text: "Pause all the downloads", note: "Pause all the downloads" },
    short: { text: "Stop", note: "Short" },
    over: {
      text: "Long button text",
      note: "Button in the toolbar that stops a download.",
      limit: 5,
    },
    fraction: { text: "Ok", note: "Button that confirms the open question.", limit: 1.5 },
    placeholders: {
      text: "Pause {count}",
      note: "Button that holds a number of downloads.",
      limit: 20,
    },
    extra: { text: "Ok", note: "Button that confirms the open question.", more: "x" },
    plain: "Pause",
    nothing: null,
  } as unknown as Source;
  const reason = (path: string) => problemsOf(bad).find((p) => p.startsWith(`${path}:`)) ?? "";
  expect(reason("noText")).toContain("no text");
  expect(reason("noNote")).toContain("no note");
  expect(reason("repeats")).toContain("only repeats");
  expect(reason("short")).toContain("too short");
  expect(reason("over")).toContain("over its limit");
  expect(reason("fraction")).toContain("not a count");
  expect(reason("placeholders")).toContain("placeholders");
  expect(reason("extra")).toContain("unknown field more");
  expect(reason("plain")).toContain("not a text with a note");
  expect(reason("nothing")).toContain("not a text with a note");
  expect(problemsOf(source)).toEqual([]);
});

it("checks that each en.json is the build of its source, and builds it", () => {
  const base = project(source);
  expect(checkAll(base).refused).toHaveLength(PACKAGES.length);
  buildAll(base);
  expect(checkAll(base).refused).toEqual([]);
  const file = path.join(localesOf("client", base), "en.json");
  fs.writeFileSync(file, jsonText({ ...plainOf(source), title: "Changed by hand" }));
  expect(checkAll(base).refused).toEqual([
    "client/en.json is not the build of en.source.json: run pnpm i18n build",
  ]);
});

/** Gives `base` a French client catalog of `words`, each recorded as answering `source`'s English, passed by a review unless `passed` is false. */
const french = (base: string, words: Record<string, string>, passed = true) => {
  const nested: Record<string, any> = {};
  const client: Record<string, object> = {};
  for (const [key, text] of Object.entries(words)) {
    const [a, b] = key.split(".") as [string, string?];
    if (b === undefined) nested[a] = text;
    else (nested[a] ??= {})[b] = text;
    const leaf = b === undefined ? source[a] : (source[a] as Source)[b];
    client[key] = { hash: hashOf(leaf as never), ...(passed ? { review: "ok" } : {}) };
  }
  const file = path.join(localesOf("client", base), "fr.json");
  fs.writeFileSync(file, jsonText(nested));
  fs.mkdirSync(path.join(base, "i18n", "state"), { recursive: true });
  fs.writeFileSync(path.join(base, "i18n", "state", "fr.json"), jsonText({ client }));
  return () => JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
};

/** Changes the client's English in `base`, unbuilt. */
const reword = (base: string, change: (s: Record<string, any>) => void) => {
  const changed = structuredClone(source) as Record<string, any>;
  change(changed);
  fs.writeFileSync(path.join(localesOf("client", base), "en.source.json"), jsonText(changed));
};

it("refuses a translation no review passed, and keeps a passed one whose English only had its note reworded", () => {
  const base = project(source);
  buildAll(base);
  french(base, { "queue.pause": "Suspendre" }, false);
  expect(checkAll(base).refused).toEqual([
    expect.stringContaining(
      "1 strings hold a translation no review passed, in i18n/state/fr.json (queue.pause): run pnpm i18n finish fr --run",
    ),
  ]);
  french(base, { "queue.pause": "Suspendre" });
  finish({ base, lang: "fr" });
  reword(base, (s) => (s["queue"].pause.note = "A note that says it better."));
  buildAll(base);
  const found = checkAll(base);
  expect(found.refused).toEqual([]);
  expect(found.waiting.get("fr")).not.toContain("client:queue.pause");
});

it("lets a commit through while texts wait for their translation, and refuses a release until none does", () => {
  const base = project(source);
  buildAll(base);
  const all = { "queue.pause": "Suspendre", "queue.text": "Texte", title: "Titre" };
  // The other packages hold the same three strings, which French lacks there: only the client's count here.
  const waits = () =>
    (checkAll(base).waiting.get("fr") ?? []).filter((k) => k.startsWith("client:"));
  french(base, all);
  expect(waits()).toEqual([]);
  // A new text.
  const { "queue.text": _, ...lacking } = all;
  french(base, lacking);
  expect(checkAll(base).refused).toEqual([]);
  expect(waits()).toEqual(["client:queue.text"]);
  expect(releaseProblems(checkAll(base))).toEqual([expect.stringMatching(/^fr: .*queue\.text/)]);
  // One translated, whose review hasn't passed it yet.
  const state = path.join(base, "i18n", "state", "fr.json");
  const recorded = JSON.parse(fs.readFileSync(state, "utf8"));
  recorded.client["queue.text"] = {
    hash: hashOf((source["queue"] as Source)["text"] as never),
    draft: "Texte",
  };
  fs.writeFileSync(state, jsonText(recorded));
  expect(waits()).toEqual(["client:queue.text"]);
  // One whose translations were refused, so it reads as English.
  recorded.client["queue.text"] = {
    hash: hashOf((source["queue"] as Source)["text"] as never),
    failed: "two readings found another meaning",
  };
  fs.writeFileSync(state, jsonText(recorded));
  expect(waits()).toEqual(["client:queue.text"]);
  expect(releaseProblems(checkAll(base))).toEqual([expect.stringMatching(/^fr: .*queue\.text/)]);
  // A changed one.
  french(base, all);
  reword(base, (s) => (s["queue"].pause.text = "Pause it"));
  buildAll(base);
  expect(checkAll(base).refused).toEqual([]);
  expect(waits()).toEqual(["client:queue.pause"]);
});

it("keeps the old translation of a changed English text, but shows English where the old one lacks a slot, or where the text is of an irreversible action", () => {
  const base = project(source);
  fs.mkdirSync(path.join(base, "i18n"), { recursive: true });
  fs.writeFileSync(path.join(base, "i18n", "strict.json"), jsonText(["client:title"]));
  buildAll(base);
  const words = french(base, {
    "queue.pause": "Suspendre",
    "queue.text": "Texte",
    title: "Titre",
  });
  reword(base, (s) => {
    s["queue"].pause.text = "Pause it";
    s["queue"].text.text = "Text of {name}";
    s["title"].text = "Arroxy, for good";
  });
  expect(checkAll(base).refused).toContainEqual(
    expect.stringMatching(
      /^client\/fr\.json: 2 strings .*\(queue\.text, title\): run pnpm i18n build/,
    ),
  );
  buildAll(base);
  expect(words()).toEqual({ queue: { pause: "Suspendre" } });
  expect(checkAll(base).refused).toEqual([]);
});

it("refuses a strict string that English no longer has, and holds the repo's own strict list to its sources", () => {
  const base = project(source);
  buildAll(base);
  fs.mkdirSync(path.join(base, "i18n"), { recursive: true });
  fs.writeFileSync(
    path.join(base, "i18n", "strict.json"),
    jsonText(["client:queue.pause", "client:queue.gone"]),
  );
  expect(checkAll(base).refused).toEqual([
    "i18n/strict.json: client:queue.gone is no string of client/en.source.json",
  ]);
  const own = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "..", "i18n", "strict.json"), "utf8"),
  ) as Array<string>;
  expect(own).toContain("client:shell.question.forceStop");
});
