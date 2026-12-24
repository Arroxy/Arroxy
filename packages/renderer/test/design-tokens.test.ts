// DESIGN.md gives each token its reason; the themes' rule (themes.ts) makes
// the colours the renderer draws, and index.css holds the corner radius.
import { readFileSync } from "node:fs";
import { lint } from "@google/design.md/linter";
import { expect, it } from "vitest";
import type { ThemeId } from "@arroxy/contract/values";
import { over, ratio, type Rgb, rgb } from "@arroxy/client/colour";
import {
  accents,
  contrasts,
  glasses,
  themeColours,
  themeGlass,
  themeIds,
  type Tuning,
} from "@arroxy/client/themes";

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

/**
 * A theme's colours in the flat window, light and dark, named as DESIGN.md
 * names them; glass's own grounds are see-through, which the lint would
 * judge as if they were solid.
 */
const coloursOf = (id: ThemeId, tuning: Tuning = {}): Record<string, string> => {
  const flat: Tuning = { ...tuning, glass: "off" };
  return {
    ...themeColours(id, "light", flat),
    ...Object.fromEntries(
      Object.entries(themeColours(id, "dark", flat)).map(([name, c]) => [`${name}-dark`, c]),
    ),
  };
};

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
      // The hardest a selected row is drawn, pointed at or open: its tint isn't a pair the lint can mix.
      for (const mode of ["", "-dark"]) {
        const [page, tint] = ["background", "primary"].map((n) => drawn(colours[n + mode]!)[0]);
        for (const name of ["foreground", "muted-foreground", "destructive"])
          expect(
            ratio(drawn(colours[name + mode]!)[0], over(tint!, 0.15, page!)),
            `${name}${mode} on a selected row, ${JSON.stringify(tuning)}`,
          ).toBeGreaterThanOrEqual(4.5);
      }
    }
  },
);

// What a word stands on in glass, laid as index.css lays it (Glass), over
// each colour of the light behind.  Aurora's are its sky's hardest to read
// on, measured from its pictures and as much stronger as a pane shows them.
const SKY = {
  light: [
    [0, 0.49, 0.79],
    [0.2, 0.65, 0.95],
  ],
  dark: [
    [0, 0.55, 0.62],
    [0.16, 0.43, 0.96],
    [0.67, 0.22, 0.92],
  ],
} as const satisfies Record<string, ReadonlyArray<Rgb>>;
const drawn = (css: string): readonly [Rgb, number] => {
  const [l = 0, c = 0, h = 0, percent = 100] = css.match(/-?[\d.]+/g)?.map(Number) ?? [];
  return [rgb([l, c, h]), percent / 100];
};
const inLight = (css: string, page: Rgb) =>
  [...css.matchAll(/rgb\(([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)/g)].map((m) => {
    const [r = 0, g = 0, b = 0, a = 0] = m.slice(1).map(Number);
    return over([r / 255, g / 255, b / 255], a, page);
  });

it.each(themeIds)(
  "on glass in %s, at each step, contrast and accent, words keep 4.5:1 on the hardest spot of every pane",
  (id) => {
    const faint: Array<string> = [];
    for (const mode of ["light", "dark"] as const)
      for (const contrast of contrasts)
        for (const glass of glasses)
          for (const accent of [undefined, ...Object.values(accents)]) {
            const tuning = { contrast, glass, accent };
            const made = themeGlass(id, mode, tuning);
            if (made === undefined) continue;
            const all = { ...themeColours(id, mode, tuning), ...made.variables };
            const page = drawn(themeColours(id, mode, { glass: "off" })["background"]!)[0];
            const lights =
              made.backdrop._tag === "sky" ? SKY[mode] : inLight(made.backdrop.light, page);
            const under = (...layers: ReadonlyArray<string>) =>
              lights.map((light) =>
                layers.reduce<Rgb>((below, name) => over(...drawn(all[name]!), below), light),
              );
            // The bloom from its lower edge, half as strong where the first words may stand.
            const [bloom, much] = drawn(all["glass-bloom"]!);
            const lit = (on: ReadonlyArray<Rgb>) => on.map((g) => over(bloom, much / 2, g));
            const panes = [
              ...under("glass-panel"),
              ...lit(under("glass-edge-2", "glass-stage", "glass-veil")),
              ...under(
                "glass-edge-1",
                "glass-stage",
                "glass-haze",
                "glass-wash-start",
                "glass-veil",
              ),
              ...lit(under("glass-edge-3", "glass-stage", "glass-wash-end", "glass-veil")),
            ];
            const picked = (alpha: number) =>
              panes.map((g) => over(drawn(all["primary"]!)[0], alpha, g));
            const pointed = panes.map((g) => over(...drawn(all["muted"]!), g));
            const everywhere = [...panes, ...under("glass-nav")];
            const reads = (name: string, on: ReadonlyArray<Rgb>) => {
              const least = Math.min(...on.map((g) => ratio(drawn(all[name]!)[0], g)));
              if (least < 4.5) faint.push(`${name} ${least.toFixed(2)} ${JSON.stringify(tuning)}`);
            };
            for (const name of ["foreground", "muted-foreground", "primary"])
              reads(name, [...everywhere, ...pointed]);
            for (const name of ["warning", "destructive"]) reads(name, everywhere);
            reads("primary", picked(0.1));
            for (const name of ["foreground", "muted-foreground"]) reads(name, picked(0.15));
            reads("success", panes);
            // A section's heading, which names what is set inside, is solid while it is pointed at.
            for (const name of ["layer-defaults", "layer-profile", "layer-builtin"])
              reads(name, [...panes, over(...drawn(all["accent"]!), page)]);
          }
    expect(faint).toEqual([]);
  },
);
