// An item's key in the window, apart from what the store needs, which reads it too.

/** The key the window knows an item by, on a row and in a selection. */
export const keyOf = (i: { readonly site: string; readonly id: string }) =>
  JSON.stringify([i.site, i.id]);
export const itemOfKey = (key: string): { readonly site: string; readonly id: string } => {
  const [site, id] = JSON.parse(key) as [string, string];
  return { site, id };
};
