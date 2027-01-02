// Who speaks, and whether what it says can be taken.  A page's script runs in
// the site's own process, so what it says is read as a site's word: cut to
// what is expected, and never enough to start anything.  Our own pages are
// known by the browser's word for where a message came from.
//
// Callers can rely on:
// - **Nothing unchecked passes:** each field is read one by one, and a message
//   that isn't whole is dropped without an answer.
// - **Only our own pages have a port,** by the browser's word for the address
//   and the origin of what opened it: a script in a site's process has the
//   site's, whatever it says of itself.
// - **A frame in a page is never taken for a window of ours:** only what the
//   browser says stands at the top of its own tab, or in none, is one.

import type { Port, Sender } from "../browser.ts";
import type { FromPage, Kind, OwnKind, PageLook, Pointed, Rank, Thing } from "../kinds.ts";

type Obj = { readonly [k: string]: unknown };
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
/** As long as a link may be: longer than any a browser shows. */
const LINK = 8192;
const TITLE = 300;
const THINGS = 500;
const KINDS: ReadonlyArray<string> = ["video", "sound", "picture", "file"] satisfies Array<Kind>;

const textOf = (x: unknown, most: number): string | undefined =>
  typeof x === "string" ? x.slice(0, most) : undefined;
const numberOf = (x: unknown, most: number): number | undefined =>
  typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= most ? x : undefined;
const countOf = (x: unknown): number | undefined =>
  Number.isInteger(x) ? numberOf(x, 1e9) : undefined;
/** A web link, as the browser writes it, with no name and password in it. */
export const linkFrom = (x: unknown): string | undefined => {
  const u = typeof x === "string" && x.length <= LINK ? URL.parse(x) : null;
  if (!u || !/^https?:$/.test(u.protocol)) return undefined;
  u.username = "";
  u.password = "";
  return u.href;
};
const isRank = (x: unknown): x is Rank =>
  x === "likely" || x === "maybe" || x === "whole" || x === "linked";
export const thingFrom = (x: unknown): Thing | undefined => {
  if (!isObj(x)) return undefined;
  const link = linkFrom(x["link"]);
  const title = textOf(x["title"], TITLE);
  const kind = x["kind"];
  if (link === undefined || title === undefined || !KINDS.includes(String(kind))) return undefined;
  const secs = numberOf(x["secs"], 1e7);
  return {
    link,
    title,
    kind: kind as Kind,
    ...(secs === undefined ? {} : { secs }),
    ...(x["live"] === true ? { live: true } : {}),
    ...(x["locked"] === true ? { locked: true } : {}),
    ...(isRank(x["rank"]) ? { rank: x["rank"] } : {}),
  };
};
export const thingsFrom = (x: unknown): ReadonlyArray<Thing> =>
  (Array.isArray(x) ? x.slice(0, THINGS) : []).flatMap((t) => thingFrom(t) ?? []);
/** A page as its script read it; its address is the browser's word. */
export const lookFrom = (x: unknown, url: string): PageLook | undefined => {
  if (!isObj(x)) return undefined;
  const beside = x["beside"];
  const at = x["at"];
  const box = isObj(at)
    ? (["x", "y", "width", "height", "wide"] as const).map((k) => numberOf(at[k], 1e5))
    : [];
  const [left, top, width, height, wide] = box;
  return {
    url,
    title: textOf(x["title"], TITLE) ?? "",
    shape: x["shape"] === "list" ? "list" : "some",
    things: thingsFrom(x["things"]),
    player: x["player"] === true,
    ...(isObj(beside)
      ? {
          beside: {
            title: textOf(beside["title"], TITLE) ?? "",
            things: thingsFrom(beside["things"]),
          },
        }
      : {}),
    ...(left === undefined ||
    top === undefined ||
    width === undefined ||
    height === undefined ||
    wide === undefined
      ? {}
      : { at: { x: left, y: top, width, height, wide } }),
  };
};
/** The words a page's script read, cut to a title's length. */
export const wordsFrom = (x: unknown): string => textOf(x, TITLE) ?? "";
export const pointedFrom = (x: unknown): Pointed | undefined => {
  if (!isObj(x)) return undefined;
  const thing = thingFrom(x["thing"]);
  return thing ? { thing } : x["unsure"] === true ? { unsure: true } : undefined;
};

/** A page's script, as the browser names it: its tab and its address. */
export interface From {
  readonly tab: number;
  readonly url: string;
  readonly host: string;
  readonly privately: boolean;
}
/** What a page's script said, and from where; none for anything else. */
export const pageSaid = (
  m: unknown,
  sender: Sender,
  ownId: string | undefined,
): { readonly m: FromPage; readonly from: From } | undefined => {
  const tab = sender.tab?.id;
  const url = URL.parse(sender.url ?? "");
  if (
    sender.id !== ownId ||
    tab === undefined ||
    sender.frameId !== 0 ||
    !url ||
    !/^https?:$/.test(url.protocol) ||
    !isObj(m)
  )
    return undefined;
  const doc = textOf(m["doc"], 64);
  if (!doc) return undefined;
  const from: From = {
    tab,
    url: url.href,
    host: url.hostname,
    privately: sender.tab?.incognito === true,
  };
  const at = countOf(m["at"]);
  const said = (x: Omit<FromPage, "doc">) => ({ m: { doc, ...x } as FromPage, from });
  switch (m["is"]) {
    case "here":
      return said({ is: "here" });
    case "away":
      return said({ is: "away" });
    case "count": {
      const count = countOf(m["count"]);
      return count === undefined
        ? undefined
        : said({ is: "count", count } as Omit<FromPage, "doc">);
    }
    case "pointed":
    case "gone":
      return at === undefined ? undefined : said({ is: m["is"], at } as Omit<FromPage, "doc">);
    case "stand": {
      const thing = thingFrom(m["thing"]);
      // A link that can't be taken isn't a link that isn't sure.
      if (at === undefined || (m["thing"] !== undefined && thing === undefined)) return undefined;
      return said({
        is: "stand",
        at,
        pointed: m["pointed"] === true,
        dark: m["dark"] === true,
        small: m["small"] === true,
        ...(thing ? { thing } : {}),
      } as Omit<FromPage, "doc">);
    }
  }
  return undefined;
};

/** A page of ours that stands in a site's: its tab, and whether it is the button's or any other's. */
export interface Framed {
  readonly tab: number;
  readonly button: boolean;
}
/** Which page of ours a port is from: a window of its own, a frame in a page, or none of ours. */
export const whosePort = (
  port: Port,
  ownId: string | undefined,
  own: string,
): OwnKind | Framed | undefined => {
  const s = port.sender;
  const url = URL.parse(s?.url ?? "");
  const ours = URL.parse(own);
  if (
    s?.id !== ownId ||
    !url ||
    !ours ||
    url.protocol !== ours.protocol ||
    url.host !== ours.host ||
    s?.origin !== `${ours.protocol}//${ours.host}`
  )
    return undefined;
  const tab = s.tab?.id;
  const [button, view] = [url.pathname === "/button.html", url.pathname === "/view.html"];
  if (port.name === "frame")
    return tab !== undefined && s.frameId !== undefined && s.frameId !== 0 && (button || view)
      ? { tab, button }
      : undefined;
  // At the top of its tab, or in the toolbar's window, which is no tab.
  if ((tab !== undefined && s.frameId !== 0) || !view) return undefined;
  return port.name === "popup" || port.name === "window" || port.name === "first"
    ? port.name
    : undefined;
};
