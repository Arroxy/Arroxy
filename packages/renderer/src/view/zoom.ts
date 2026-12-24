// The window's one zoom: its sizes, and what a key press asks of it.

/** The sizes Settings offers and the keys step through. */
export const ZOOMS = [80, 90, 100, 110, 125, 150, 175] as const;

/**
 * The zoom after a step `d` from `zoom`, which may sit between the steps, or
 * past either end, as the command line sets it: the next step that way, else
 * `zoom` as it is.
 */
export const stepZoom = (zoom: number, d: -1 | 1): number => {
  if (d > 0) return ZOOMS.find((z) => z > zoom) ?? zoom;
  return [...ZOOMS].reverse().find((z) => z < zoom) ?? zoom;
};

/** What a key press asks of the zoom, when it is one of the three; else undefined. */
export const zoomKey = (
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">,
  zoom: number,
): number | undefined => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return undefined;
  if (e.key === "=" || e.key === "+") return stepZoom(zoom, 1);
  if (e.key === "-" || e.key === "_") return stepZoom(zoom, -1);
  if (e.key === "0") return 100;
  return undefined;
};

/** Sizes the window's text and controls at `zoom` percent: every rem follows the root's font size. */
export const paintZoom = (zoom: number) => {
  document.documentElement.style.fontSize = `${zoom}%`;
};
