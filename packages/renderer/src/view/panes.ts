// Where the window's panes of glass are, for the sky behind them to be
// blurred there.  The sky does it, not `backdrop-filter`: that blurs again
// for every frame in which anything on the page moves, which took more of
// the graphics card than the sky itself, where the sky's own blur is made
// once for each of its pictures.  Which surfaces are panes (of glass, not
// the side pane), and how much each blurs, the styles say, in `--pane`
// (index.css, Glass).

export interface Pane {
  /** In CSS pixels from the window's top left. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly radius: number;
  readonly blur: "little" | "much";
}

/** What the styles may make a pane. */
const SURFACES = "[data-ground], .top-row";

/** The panes that show now, those behind first. */
export const panes = (): ReadonlyArray<Pane> =>
  [...document.querySelectorAll(SURFACES)].flatMap((el) => {
    const style = getComputedStyle(el);
    const blur = style.getPropertyValue("--pane");
    if (blur !== "little" && blur !== "much") return [];
    // A list under the page that covers it keeps its place, unseen.
    if (style.visibility === "hidden") return [];
    const { x, y, width: w, height: h } = el.getBoundingClientRect();
    const seen = w > 0 && h > 0 && x < innerWidth && y < innerHeight && x + w > 0 && y + h > 0;
    return seen ? [{ x, y, w, h, radius: parseFloat(style.borderTopLeftRadius) || 0, blur }] : [];
  });
