// Made-up pages, hand-written and shaped as sites shape theirs, and what a
// person is offered to pick from on each: where the button at a video isn't
// sure, or in the toolbar's window.  `own.test.ts` lays each out in a browser.

import type { Asks } from "./own.ask.ts";
import type { Made } from "./own.pages.ts";

export interface Offers extends Omit<Made, "links"> {
  /** The video pointed at, by its id; none: the toolbar was pressed. */
  readonly at?: string;
  /** It was taken away before the person came to pick. */
  readonly isGone?: true;
  /**
   * All that is offered, in its order, as `rank link title`: `likely` is ticked,
   * and may be what was meant as `maybe` is; `whole` is the page's own link, for Arroxy to look through,
   * `linked` the page only links to, and `here` it has itself.
   */
  readonly offers: readonly string[];
}
const K = "https://kites.example";
const video = (id: string, w: number, h: number, more = "") =>
  `<video id="${id}" src="/media/${id}.mp4" style="width:${w}px;height:${h}px" ${more}></video>`;
const thumb = (w: number, h: number, alt = "") =>
  `<img alt="${alt}" style="display:block;width:${w}px;height:${h}px;background:#888">`;
/** A card of a film elsewhere on the site, with what lies on its picture. */
const card = (to: string, title: string, on = "") =>
  `<div class="card" style="width:330px"><a href="${to}"><div style="position:relative">${thumb(330, 186)}${on === "" ? "" : `<span style="position:absolute;right:8px;bottom:8px">${on}</span>`}</div></a><h3><a href="${to}">${title}</a></h3><a href="/@bo">Bo</a></div>`;
const grid = (cells: readonly string[]) =>
  `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;width:1400px;margin:20px auto">${cells.join("")}</div>`;
const RAIL = `<div style="width:340px">${card("/watch/second", "A boat on the lake", "2:37")}${card("/watch/third", "A train in the hills", "1:02:03")}</div>`;
const RAILED = [
  `linked ${K}/watch/second A boat on the lake`,
  `linked ${K}/watch/third A train in the hills`,
];
/** A player whose address names only its settings. */
const FRAME = `<iframe id="v" src="https://play.example/player/k7s3w.html" style="width:900px;height:506px"></iframe>`;
const WHOLE = `whole ${K}/ The page`;
/** A film in the front page's first place, with what the site says of it beside it. */
const first = (on: string) =>
  `<div style="display:flex;width:800px"><div style="position:relative;width:560px">${video("v", 560, 315)}<span style="position:absolute;left:8px;top:8px">${on}</span></div><div><a href="/ann"><img alt="" width="48" height="48"></a><p><a href="/ann">Ann flies</a></p><a href="/directory/category/night-kites">Night kites</a> <a href="/directory/all/tags/wind">Wind</a></div></div>`;
/** What a search found: the site plays a film in a box of its own over the card pointed at. */
const found = (cards: string) =>
  `<div id="over" style="position:absolute;left:20px;top:60px;z-index:2;width:504px;height:284px"><a href="/watch?v=k1">${video("v", 504, 284, "muted")}</a></div><div style="position:absolute;left:20px;top:60px">${cards}</div>`;
const hit = (id: string, title: string) =>
  `<div class="hit" style="display:flex;width:1100px;height:300px"><a href="/watch?v=${id}&pp=ygUF${id}">${thumb(504, 284)}</a><div><h3><a href="/watch?v=${id}&pp=ygUF${id}" title="${title}">${title}</a></h3><a href="/@bo">Bo</a><p>${title}, seen from the pier.</p></div></div>`;
const SEARCH = `${K}/results?search_query=kites`;
/** A post, with what a site counts of it. */
const COUNTS = `<div><a href="/ann/post/3n5cdh/reposted-by">9 reposts</a> <a href="/ann/post/3n5cdh/quotes">1 quote</a> <a href="/ann/post/3n5cdh/liked-by">92 likes</a></div>`;
const POST = `${K}/ann/post/3n5cdh`;

export const offers: ReadonlyArray<Offers> = [
  // ---- On a page that is about one thing.
  {
    name: "a film's own page whose player names nothing: the page, ticked, then the films beside it",
    url: `${K}/watch/first`,
    at: "v",
    body: `<div style="display:flex;gap:20px"><div style="width:900px">${FRAME}</div>${RAIL}</div>`,
    offers: [`likely ${K}/watch/first The page`, ...RAILED],
  },
  {
    name: "the same page with two such players: the page, and nothing ticked",
    url: `${K}/watch/first`,
    at: "v",
    body: `<div style="display:flex;gap:20px"><div style="width:900px">${FRAME}${FRAME.replace('id="v"', 'id="w"')}</div>${RAIL}</div>`,
    offers: [`maybe ${K}/watch/first The page`, ...RAILED],
  },
  {
    name: "a quoted film in a post: the post, not ticked, and none of its counts",
    url: POST,
    at: "v",
    body: `<div style="width:600px"><div><a href="/@ann">Ann</a></div><p>See this</p><div role="link">${video("v", 540, 340)}</div>${COUNTS}</div>`,
    offers: [`maybe ${POST} The page`],
  },
  {
    name: "a post's own film: the post, ticked",
    url: POST,
    at: "v",
    body: `<div style="width:600px"><h1>See this</h1>${video("v", 540, 340)}${COUNTS}</div>`,
    offers: [`likely ${POST} The page`],
  },
  {
    name: "a second film in a story, over links to subjects in the words: the story is the first film's",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    at: "v",
    body: `<article style="width:720px"><h1>A kite over the bay</h1><div>${video("lead", 720, 405)}<a href="/2026/05/a-kite-over-the-bay">A kite</a></div><div style="height:900px"></div><div><div><a href="/@bo">Bo</a></div>${video("v", 720, 405)}<p>Of <a href="/wind-and-weather/t-19148951">the wind</a> and <a href="/sea-and-shore/t-78218950">the sea</a>.</p></div></article>`,
    offers: [`here ${K}/2026/05/a-kite-over-the-bay The page`],
  },
  // ---- On a page of many.
  {
    name: "a film under a link whose address is only a name: that link, ticked, then what is live",
    url: `${K}/`,
    at: "v",
    body: `<div style="position:relative;width:754px"><a href="/ann"><div style="position:absolute;inset:0">${thumb(754, 424, "Ann flies at night")}</div>${video("v", 754, 424)}</a></div>${grid([card("/bo-live", "Bo flies", "LIVE"), card("/cy-live", "Cy rests", "offline")])}`,
    offers: [`likely ${K}/ann Ann flies at night`, WHOLE, `linked ${K}/bo-live Bo flies`],
  },
  {
    name: "an advert's film, under a link to another site: nothing it may be, then the page itself and its films",
    url: `${K}/`,
    at: "v",
    body: `<div style="position:relative;width:754px"><a href="https://adverts.example/buy">${video("v", 754, 424)}</a></div>${grid([card("/watch/second", "A boat on the lake", "2:37")])}`,
    offers: [WHOLE, `linked ${K}/watch/second A boat on the lake`],
  },
  {
    name: "a front page's film that says nothing: the page itself and the films the page links to, no section, no article and no hour of the news",
    url: `${K}/videos`,
    at: "v",
    body: `<nav><a href="/videos/live">${thumb(120, 70)}Network TV</a> <a href="/videos/fast/all-day">Headlines</a></nav><div style="width:900px">${video("v", 878, 494)}</div><div>12:30 <a href="/2026/05/the-wind-turns-tonight">${thumb(200, 112)}The wind turns tonight</a></div>${grid([card("/select/best-kites-of-the-year", "The best kites of the year"), card("/video/boats-on-the-lake", "Boats on the lake"), card("/2026/05/a-race-in-the-hills", "A race in the hills", "0:48")])}`,
    offers: [
      `whole ${K}/videos The page`,
      `linked ${K}/video/boats-on-the-lake Boats on the lake`,
      `linked ${K}/2026/05/a-race-in-the-hills A race in the hills`,
    ],
  },
  {
    name: "a list's film whose neighbours lead nowhere, over the name of its series: the page itself, not ticked",
    url: `${K}/videos`,
    at: "v",
    body: `<div style="display:flex;gap:20px"><div style="width:880px">${video("v", 878, 494)}<div>A kite over the bay</div><a href="/shows/the-wind">The wind</a></div><div>${["A kite over the bay", "A boat on the lake"].map((t) => `<div role="button" style="position:relative">${thumb(148, 84)}<span>2:10</span>${t}</div>`).join("")}</div></div>`,
    offers: [`whole ${K}/videos The page`],
  },
  {
    name: "a front page's film that plays now, by the name of who makes it: her page, not ticked, and no subject of hers",
    url: `${K}/`,
    at: "v",
    body: first("LIVE"),
    offers: [`maybe ${K}/ann Ann flies`, WHOLE],
  },
  {
    name: "the same with a film that has an end: the page itself alone",
    url: `${K}/`,
    at: "v",
    body: first("New"),
    offers: [WHOLE],
  },
  {
    name: "a front page whose film was taken away before the press: the page itself",
    url: `${K}/`,
    isGone: true,
    body: grid([card("/watch/second", "A boat on the lake", "2:37")]),
    offers: [WHOLE],
  },
  {
    name: "a shop's page: the page, not ticked, and the film it links to as a file",
    url: `${K}/kites/`,
    at: "v",
    body: `<div style="width:1400px">${video("v", 1400, 700, "muted")}</div><a href="/media/2025/films/kite.m3u8">See how it is made</a><a href="/terms/the-two-year-warranty">The warranty</a>`,
    offers: [
      `maybe ${K}/kites/ The page`,
      `here ${K}/media/2025/films/kite.m3u8 See how it is made`,
    ],
  },
  {
    name: "a page of thousands of films: as many as are ever listed, each card read by itself and not through all the others",
    url: `${K}/all`,
    at: "v",
    body: `${video("v", 900, 506)}${grid(Array.from({ length: 5000 }, (_, i) => card(`/watch/k-${i}`, `Flight ${i} of many`, "2:37")))}`,
    offers: [
      `whole ${K}/all The page`,
      ...Array.from({ length: 499 }, (_, i) => `linked ${K}/watch/k-${i} Flight ${i} of many`),
    ],
  },
  // ---- In the toolbar's window.
  {
    name: "a film's page by the toolbar: the film, ticked, the films beside it, and its pictures last",
    url: `${K}/watch/first`,
    body: `<div style="display:flex;gap:20px"><div style="width:900px">${video("v", 900, 506)}<h1>A kite</h1><img alt="The bay" width="800" height="400" src="/media/bay.svg"></div>${RAIL}</div>`,
    offers: [`likely ${K}/watch/first The page`, ...RAILED, `here ${K}/media/bay.svg The bay`],
  },
  {
    name: "a front page by the toolbar, where nothing plays: nothing, as its links are a list's",
    url: `${K}/`,
    body: grid([card("/watch/second", "A boat on the lake", "2:37")]),
    offers: [],
  },
  // ---- What each is called.
  {
    name: "a film a search found, whose card links to it with words of the search: the card's words",
    url: SEARCH,
    at: "v",
    body: found(hit("k1", "A kite over the bay") + hit("k2", "A boat on the lake")),
    offers: [
      `likely ${K}/watch?v=k1 A kite over the bay`,

      `linked ${K}/watch?v=k2&pp=ygUFk2 A boat on the lake`,
    ],
  },
  {
    name: "the same once its film was taken away and put back: the card's words still",
    url: SEARCH,
    at: "v",
    body: found(hit("k1", "A kite over the bay")),
    act: async (page) => {
      await page.evaluate(() => {
        const g = globalThis as unknown as { asks: Asks };
        g.asks.offers("v", false);
        const over = document.querySelector("#over")!;
        const inside = over.innerHTML;
        over.replaceChildren();
        g.asks.offers(undefined, true);
        over.innerHTML = inside;
      });
    },
    offers: [`likely ${K}/watch?v=k1 A kite over the bay`],
  },
  {
    name: "a film a search found with no words at all: its address, never what was searched for",
    url: SEARCH,
    at: "v",
    body: found(""),
    offers: [`likely ${K}/watch?v=k1 kites.example/watch?v=k1`],
  },
  {
    name: "a film's own page that has dropped from its address how it was reached: the page's title, and no comment's date",
    url: `${K}/watch?v=k1&pp=ygUFk1`,
    at: "v",
    body: `${video("v", 900, 506)}<h1>A kite</h1><div><h3><a href="/@bo">@bo</a></h3><span dir="auto"><a href="/watch?v=k1&lc=Ugzk4A">7 years ago (edited)</a></span><p>Lovely</p></div>`,
    act: (page) => page.evaluate(() => history.replaceState(null, "", "/watch?v=k1")),
    offers: [`likely ${K}/watch?v=k1 The page`],
  },
  {
    name: "a film whose link holds only what its player says of itself: its address",
    url: `${K}/ann`,
    at: "v",
    body: `<div style="width:480px"><a href="/ann/421"><div style="position:relative">${video("v", 480, 270)}<div>This media is not supported in your browser</div></div></a></div><p>See <a href="/ann/421">2</a></p>`,
    offers: [`likely ${K}/ann/421 kites.example/ann/421`],
  },
  {
    name: "the same with words of its own beside that: those",
    url: `${K}/ann`,
    at: "v",
    body: `<div style="width:480px"><a href="/ann/421"><div style="position:relative">${video("v", 480, 270)}<div>This media is not supported in your browser</div></div></a><a href="/ann/421">A kite at night</a></div>`,
    offers: [`likely ${K}/ann/421 A kite at night`],
  },
  {
    name: "a channel's films, each over words of its own, under the channel's name: those words",
    url: `${K}/s/ann`,
    at: "v2",
    body: [1, 2]
      .map(
        (i) =>
          `<div class="said" style="width:480px;margin:20px"><a href="/ann"><span dir="auto">Ann's kites</span></a><a href="/ann/42000${i}">${video("v" + i, 480, 270)}</a><div dir="auto"><b>Flight ${i}.</b> Over the bay, as <a href="/ann/419">before</a></div><a href="/ann/42000${i}"><time>10:0${i}</time></a></div>`,
      )
      .join(""),
    offers: [
      `likely ${K}/ann/420002 Flight 2. Over the bay, as before`,

      `here ${K}/ann/420001 Flight 1. Over the bay, as before`,
    ],
  },
  {
    name: "a story's film in a frame that isn't named, under the story's section: the story's title",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    at: "v",
    body: `<article style="width:720px"><p>Weather</p><h1>A kite flew over the bay</h1><p>Words.</p><iframe id="v" title="Kites video player" src="https://player.example/embed/kite-9" style="width:640px;height:360px"></iframe></article>`,
    offers: [`likely https://player.example/embed/kite-9 A kite flew over the bay`],
  },
  {
    name: "a film whose link says only Video: its address",
    url: `${K}/`,
    at: "v",
    body: `<div style="width:480px">${video("v", 480, 270)}<a href="/news/videos/c9m22yyn4e07o">Video</a></div>`,
    offers: [`likely ${K}/news/videos/c9m22yyn4e07o kites.example/news/videos/c9m22yyn4e07o`],
  },
  {
    name: "a reply with no words, under the name of who wrote it: its address, never the name",
    url: `${K}/ann/status/101`,
    at: "v",
    body: `<article style="width:600px"><div dir="auto"><a href="/bo">Bo the flyer</a></div><a href="/bo/status/102"><time>1h</time></a>${video("v", 560, 315)}</article>`,
    offers: [`likely ${K}/bo/status/102 kites.example/bo/status/102`],
  },
  {
    name: "a reply with words: its words",
    url: `${K}/ann/status/101`,
    at: "v",
    body: `<article style="width:600px"><div dir="auto"><a href="/bo">Bo the flyer</a></div><a href="/bo/status/102"><time>1h</time></a><div dir="auto">Mine flew higher</div>${video("v", 560, 315)}</article>`,
    offers: [`likely ${K}/bo/status/102 Mine flew higher`],
  },
];
