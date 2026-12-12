// DESIGN.md gives each token its reason; index.css is what the renderer draws.
// They hold the same colours and corner radius, so neither can change, appear
// or go in one file without the other.
import { readFileSync } from "node:fs";
import { lint } from "@google/design.md/linter";
import { expect, it } from "vitest";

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

/** The variables a selector's block in index.css sets, named as DESIGN.md names them. */
function cssVars(selector: string, suffix: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+): (.*?);/g)].map(([, name = "", value = ""]) => [
      name + suffix,
      value,
    ]),
  );
}

it("DESIGN.md's colours and corner radius are the ones index.css draws, in light and dark", () => {
  const { radius, ...light } = cssVars(":root", "");
  const drawn = { ...light, ...cssVars(".dark", "-dark") };
  expect(Object.keys(drawn).length).toBeGreaterThan(0);
  expect(designMap("colors")).toEqual(drawn);
  expect(`${parseFloat(radius ?? "") * 16}px`).toBe(designMap("rounded")["lg"]);
});

// The lint reports a pair's contrast below WCAG AA, and a broken token
// reference, as warnings; this holds both to zero. Its components name each
// text-on-background pair, so the contrast check covers every one: a token
// drawn only as a line or a fill, such as `border` or `ring`, has no pair and
// its "never referenced" warning is expected, but a text colour (a
// `-foreground`) with no pair would skip the check.
it("DESIGN.md passes the design.md lint: every text pair meets WCAG AA, every reference resolves", () => {
  const { findings, summary } = lint(design);
  expect(summary.errors).toBe(0);
  expect(
    findings.filter(
      (f) =>
        f.severity === "warning" &&
        (f.rule !== "orphaned-tokens" || /-foreground(-dark)?$/.test(f.path ?? "")),
    ),
  ).toEqual([]);
});
