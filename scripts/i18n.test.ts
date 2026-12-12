import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { plainOf, problemsOf, type Source } from "../packages/client/src/catalogSource.ts";
import { buildAll, checkAll, jsonText, localesOf, PACKAGES } from "./i18n.ts";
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

it("builds the plain catalog: each text under its own keys, a key named text included", () => {
  expect(plainOf(source)).toEqual({
    queue: { pause: "Pause", text: "Text" },
    title: "Arroxy",
  });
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
  expect(checkAll(base)).toHaveLength(PACKAGES.length);
  buildAll(base);
  expect(checkAll(base)).toEqual([]);
  const file = path.join(localesOf("client", base), "en.json");
  fs.writeFileSync(file, jsonText({ ...plainOf(source), title: "Changed by hand" }));
  expect(checkAll(base)).toEqual([
    "client/en.json is not the build of en.source.json: run pnpm i18n build",
  ]);
});

it("holds the repo's own sources and builds to the same", () => {
  expect(checkAll()).toEqual([]);
});

it("fails when a translation file holds a string whose English has changed since it was made, or that has no record", () => {
  const base = project(source);
  buildAll(base);
  expect(checkAll(base)).toEqual([]);
  const file = path.join(localesOf("client", base), "fr.json");
  fs.writeFileSync(file, jsonText({ queue: { pause: "Pause" }, title: "Arroxy" }));
  expect(checkAll(base)).toEqual([
    expect.stringContaining("client/fr.json: 2 strings have no record for their current English"),
  ]);
  const recorded = (note: string, review?: "ok") => {
    const leaf = { ...(source["queue"] as Source)["pause"]!, note } as never;
    fs.mkdirSync(path.join(base, "i18n", "state"), { recursive: true });
    fs.writeFileSync(
      path.join(base, "i18n", "state", "fr.json"),
      jsonText({
        client: {
          "queue.pause": { hash: hashOf(leaf), review },
          title: { hash: hashOf(source["title"] as never), review: "ok" },
        },
      }),
    );
  };
  const current = "Button in a download's row that holds it.";
  recorded(current, "ok");
  expect(checkAll(base)).toEqual([]);
  // The note changes after a run recorded the passed translation: it still answers the English text.
  finish({ base, lang: "fr" });
  const reworded = structuredClone(source) as Record<string, any>;
  reworded["queue"].pause.note = "A note that says it better.";
  fs.writeFileSync(path.join(localesOf("client", base), "en.source.json"), jsonText(reworded));
  buildAll(base);
  expect(checkAll(base)).toEqual([]);
  fs.writeFileSync(path.join(localesOf("client", base), "en.source.json"), jsonText(source));
  buildAll(base);
  // No review passed it: the text may not sit in a catalog.
  recorded(current);
  expect(checkAll(base)).toEqual([
    expect.stringContaining(
      "1 strings hold a translation no review passed, in i18n/state/fr.json (queue.pause): run pnpm i18n finish fr --run",
    ),
  ]);
  // Another English text: no record answers it.
  const changed = structuredClone(source) as Record<string, any>;
  changed["queue"].pause.text = "Pause it";
  fs.writeFileSync(path.join(localesOf("client", base), "en.source.json"), jsonText(changed));
  buildAll(base);
  recorded(current, "ok");
  expect(checkAll(base)).toEqual([
    expect.stringContaining(
      "1 strings have no record for their current English in i18n/state/fr.json (queue.pause)",
    ),
  ]);
});

it("refuses a strict string that English no longer has, and holds the repo's own strict list to its sources", () => {
  const base = project(source);
  buildAll(base);
  fs.mkdirSync(path.join(base, "i18n"), { recursive: true });
  fs.writeFileSync(
    path.join(base, "i18n", "strict.json"),
    jsonText(["client:queue.pause", "client:queue.gone"]),
  );
  expect(checkAll(base)).toEqual([
    "i18n/strict.json: client:queue.gone is no string of client/en.source.json",
  ]);
  const own = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "..", "i18n", "strict.json"), "utf8"),
  ) as Array<string>;
  expect(own).toContain("client:shell.question.forceStop");
});
