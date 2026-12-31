// Which downloaders have a turn at a link, in order, by its site, what the
// link names and who it goes out as (ARCHITECTURE.md, Engines, "The resolver
// inside Sites").  The order is data, `scripts/tools/orders.json`, kept by
// hand from measurements of the tools at each site (`pnpm census`):
//
//   { <site>: { item | list | video | post: {
//       anonymous: [<downloader id>, ...],   best first
//       signed_in?: [<downloader id>, ...],  absent where the site takes no sign-in
//       measured: { date, tools: { <tool>: <version> } } | null,
//       why?: <the reason, in words> } } }
//
// `measured` is the check that justifies the row, or null for a row that
// keeps a site's one downloader from before the order was measured.
//
// The signed tools list carries it as `orders` (`Host.orders`), so a new
// order reaches an installed Arroxy with the next list.
//
// It is read leniently, as a newer list may meet an older core: a site or
// shape key it doesn't know is never asked for, a downloader id this core
// doesn't have is dropped from its list, and a list left empty, or missing,
// gives no order, so the link goes down the claims ladder.

// What a link names, as its site's rule reads it: an item (a post), a list
// (a profile, a gallery, a tab), or anything else, a post's video handed
// off and a video among posts (`Named.video`) included; or `post`, at a site
// whose rule tells a video's own link from every other (`Named.post`), those
// others.  An Arroxy from before `post`
// never asks for it, so a downloader that needs an adapter it lacks has a
// turn only where that adapter is.
export type Shape = "item" | "list" | "video" | "post";
export type OrderFor = (
  site: string,
  shape: Shape,
  identity: "anonymous" | "signed_in",
) => ReadonlyArray<string> | undefined;

const field = (o: unknown, k: string): unknown =>
  typeof o === "object" && o !== null && !Array.isArray(o) && Object.hasOwn(o, k)
    ? (o as { readonly [k: string]: unknown })[k]
    : undefined;

// The order `raw` gives, of the downloaders `have` names.
export const readOrders =
  (raw: unknown, have: ReadonlyArray<string>): OrderFor =>
  (site, shape, identity) => {
    const list = field(field(field(raw, site), shape), identity);
    if (!Array.isArray(list)) return undefined;
    const ids = list.filter((d): d is string => typeof d === "string" && have.includes(d));
    return ids.length === 0 ? undefined : [...new Set(ids)];
  };
