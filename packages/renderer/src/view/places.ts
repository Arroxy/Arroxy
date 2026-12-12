// A folder Save to's Custom… was given, as the choice stores it.
import { parsePlace } from "@arroxy/contract/base";

/**
 * `path` as the place it is in, with the folders under it (`videos/Channels`),
 * when it is a served place's folder or a folder under one, so it stays the
 * same folder on every computer; undefined for any other path. `folderOf`
 * gives the folder the core has for a place.
 */
export const asPlace = (
  path: string,
  places: ReadonlyArray<string>,
  folderOf: (place: string) => string | undefined,
): string | undefined => {
  for (const place of places) {
    const at = folderOf(place);
    if (at === undefined || at === "") continue;
    const base = at.replace(/[\\/]+$/, "");
    if (path.replace(/[\\/]+$/, "") === base) return place;
    if (!path.startsWith(base) || !/[\\/]/.test(path[base.length] ?? "")) continue;
    const under = path
      .slice(base.length)
      .split(/[\\/]+/)
      .filter((f) => f !== "");
    const named = [place, ...under].join("/");
    if (parsePlace(named) !== undefined) return named;
  }
  return undefined;
};
