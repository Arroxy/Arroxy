// Every README gives the line for a coding agent that the Agents screen shows,
// in the README's language, so a person copies the same words from either and
// a change to one must change the other.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { i18n } from "../src/lib/i18n.ts";
import { agentLine } from "../src/view/agentLine.ts";
import { catalogFile } from "./catalogFiles.ts";

vi.stubGlobal("fetch", catalogFile);

const root = new URL("../../../", import.meta.url);
// A README's file name keeps the shorter code it was first published under.
const codes: Readonly<Record<string, string>> = { pt: "pt-BR", zh: "zh-Hans" };
const readmes = [
  ["README.md", "en"],
  ...readdirSync(new URL("docs/readme/", root))
    .map((f) => /^README\.(.+)\.md$/.exec(f)?.[1])
    .filter((c) => c !== undefined)
    .map((c) => [`docs/readme/README.${c}.md`, codes[c] ?? c]),
] as const;

/** The first `text` code block of the page's "Ask your AI agent" section, the one with the agent anchor. */
const lineOf = (page: string) =>
  /<a id="agent"><\/a>[\s\S]*?^ *```text\n([\s\S]*?)\n *```/m.exec(page)?.[1]?.trim();

it("each README's line for a coding agent is the Agents screen's, in the README's language", async () => {
  const given = readmes.map(([file]) => lineOf(readFileSync(new URL(file, root), "utf8")));
  const shown: Array<string> = [];
  for (const [, lang] of readmes) {
    await i18n.changeLanguage(lang);
    shown.push(agentLine((key, values) => i18n.t(key, values)));
  }
  await i18n.changeLanguage("en");
  expect(readmes.length).toBe(16);
  expect(given).toEqual(shown);
});
