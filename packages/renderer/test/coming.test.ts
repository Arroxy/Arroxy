// README's "What's coming" section is the app's Coming list (src/view/coming.ts)
// in the app's own words, so the two never disagree: an entry added, moved to
// another stage, renamed or reworded in the app must change README too.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { i18n } from "../src/lib/i18n.ts";
import { COMING, STAGES } from "../src/view/coming.ts";

const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
const t = i18n.getFixedT("en");

/** The section's text: from its heading, which may carry an anchor and a mark
 * before its words, to the next heading of its level. */
const section = (
  /^## (?:<a id="[^"]*"><\/a>)?(?:\S+ )?What's coming\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(
    readme,
  )?.[1] ?? ""
).trim();

/** Each stage heading of the section and the entries listed under it, as `**Name**: what it does`. */
const listed = [...section.matchAll(/^### (.+)\n([\s\S]*?)(?=^### |(?![\s\S]))/gm)].map(
  ([, stage = "", body = ""]) => ({
    stage,
    entries: [...body.matchAll(/^- (.+)$/gm)].map(([, line = ""]) => line),
  }),
);

it("README's What's coming lists each stage's entries as the app's Coming group does", () => {
  expect(section).not.toBe("");
  const app = STAGES.map((stage) => ({
    stage: t(`coming.stage.${stage}`),
    entries: COMING.filter((c) => c.stage === stage).map(
      (c) => `**${t(`coming.${c.id}.name`)}**: ${t(`coming.${c.id}.heading`)}`,
    ),
  }));
  expect(listed).toEqual(app);
});

it("every entry of the Coming group has its words, and each stage its line", () => {
  for (const { id } of COMING)
    for (const part of ["name", "heading", "body", "point1", "point2"])
      expect(i18n.exists(`coming.${id}.${part}`, { lng: "en" }), `${id}.${part}`).toBe(true);
  for (const stage of STAGES) {
    expect(i18n.exists(`coming.line.${stage}`, { lng: "en" })).toBe(true);
    expect(i18n.exists(`coming.also.${stage}`, { lng: "en" })).toBe(true);
  }
});
