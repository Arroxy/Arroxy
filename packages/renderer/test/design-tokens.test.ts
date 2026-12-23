// DESIGN.md gives each token its reason; the themes' rule (themes.ts) makes
// the colours the renderer draws, and index.css holds the corner radius.
import { readFileSync } from "node:fs";
import { lint } from "@google/design.md/linter";
import { expect, it } from "vitest";
import type { ThemeId } from "@arroxy/contract/values";
import { accents, contrasts, themeColours, themeIds, type Tuning } from "@arroxy/client/themes";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../src/index.css");
const design = read("../../../DESIGN.md");
const front = design.split(/^---$/m)[1] ?? "";

/** One top-level map of DESIGN.md's frontmatter, such as `colors`, as name to value. */
function designMap(key: string): Record<string, string> {
  const block = new RegExp(`^${key}:\\n((?: {2}.*\\n)+)`, "m").exec(front)?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/^ {2}([\w-]+): "?(.*?)"?$/gm)].map(([, name = "", value = ""]) => [
      name,
      value,
    ]),
  );
}

/** A theme's colours, light and dark, named as DESIGN.md names them. */
const coloursOf = (id: ThemeId, tuning: Tuning = {}): Record<string, string> => ({
  ...themeColours(id, "light", tuning),
  ...Object.fromEntries(
    Object.entries(themeColours(id, "dark", tuning)).map(([name, c]) => [`${name}-dark`, c]),
  ),
});

it("Arroxy's own theme and corner radius are the ones DESIGN.md gives, in light and dark", () => {
  expect(designMap("colors")).toEqual(coloursOf("arroxy"));
  const radius = /^  --radius: ([\d.]+)rem;$/m.exec(css)?.[1];
  expect(`${Number(radius) * 16}px`).toBe(designMap("rounded")["lg"]);
});

// The lint reports a pair's contrast below WCAG AA, and a broken token
// reference, as warnings; this holds both to zero. Its components name each
// text-on-background pair, so the contrast check covers every one: a token
// drawn only as a line or a fill, such as `border` or `ring`, has no pair and
// its "never referenced" warning is expected, but a text colour (a
// `-foreground`) with no pair would skip the check.
it.each(themeIds)(
  "DESIGN.md in the colours of %s, at each contrast and with each accent, passes the design.md lint: every text pair meets WCAG AA, every reference resolves",
  (id) => {
    const tunings: ReadonlyArray<Tuning> = [
      ...contrasts.map((contrast) => ({ contrast })),
      // The softest leaves the least room.
      ...Object.values(accents).map((accent) => ({ contrast: "softest" as const, accent })),
    ];
    for (const tuning of tunings) {
      const colours = coloursOf(id, tuning);
      const { findings, summary } = lint(
        design.replace(
          /^  ([\w-]+): "oklch\(.*\)"$/gm,
          (_, name: string) => `  ${name}: "${colours[name]}"`,
        ),
      );
      expect(summary.errors).toBe(0);
      expect(
        findings.filter(
          (f) =>
            f.severity === "warning" &&
            (f.rule !== "orphaned-tokens" || /-foreground(-dark)?$/.test(f.path ?? "")),
        ),
        JSON.stringify(tuning),
      ).toEqual([]);
    }
  },
);
