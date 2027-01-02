// Made-up pages, hand-written and shaped as sites shape theirs, and what each
// video on them should get: its link, or `none` where the page proves none.
// Where either is right, as on a page that even a person has to think about,
// both stand.  `own.test.ts` lays each out in a browser.

import type { Page } from "playwright";
import type { Asks } from "./own.ask.ts";

export interface Made {
  readonly name: string;
  readonly url: string;
  readonly head?: string;
  readonly css?: string;
  readonly body: string;
  /** By the video's id. */
  readonly links: Readonly<Record<string, string | readonly string[]>>;
  /** Of the window, where its size matters. */
  readonly size?: readonly [width: number, height: number];
  /** What happens on the page after it was loaded. */
  readonly act?: (page: Page) => Promise<unknown>;
  /** The page stays where it is: no video is brought into view. */
  readonly stays?: true;
}
const K = "https://kites.example";
const IS_VIDEO = `<meta property="og:type" content="video.other">`;
let files = 0;
const video = (id: string, w: number | string, h: number | string, more = "") =>
  `<video id="${id}" src="/media/${id}-${++files}.mp4" style="width:${typeof w === "number" ? w + "px" : w};height:${typeof h === "number" ? h + "px" : h}" ${more}></video>`;
const thumb = (w: number, h: number) =>
  `<img alt="" style="display:block;width:${w}px;height:${h}px;background:#888">`;
const side = `<aside class="side" style="width:340px">${[2, 3, 4, 5].map((i) => `<div class="rel" style="display:flex;gap:8px;margin:0 0 8px"><a href="/watch/rel-${i}">${thumb(168, 94)}</a><a href="/watch/rel-${i}">Related ${i}</a></div>`).join("")}</aside>`;
const watch = (under: string, extra = "", sideHtml = side) =>
  `<header style="height:60px"><a href="/">Kites</a> <a href="/search">Search</a></header><div style="display:flex;gap:24px;width:1330px;margin:0 auto"><main style="width:960px"><div class="player" style="position:relative">${video("main", 960, 540)}${extra}</div>${under}<div class="talk" style="height:1400px"></div></main>${sideHtml}</div>`;
const title = `<h1 style="margin:12px 0">A kite over the bay</h1>`;
const author = (to: string) =>
  `<div class="who" style="height:48px"><a href="${to}">Ann</a> <button>Follow</button></div>`;
const grid = (cells: string[], cols = 4) =>
  `<div class="grid" style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:16px;width:1400px;margin:20px auto">${cells.join("")}</div>`;
const still = (i: number, w = 330, h = 186, base = "/watch/") =>
  `<div class="card"><a href="${base}s-${i}">${thumb(w, h)}</a><h3><a href="${base}s-${i}">Still ${i}</a></h3><a href="/@bo">Bo</a></div>`;

const X = "https://x.com";
const tweet = (id: number, body: string, more = "") =>
  `<article data-testid="tweet" style="width:600px;margin:0 auto 12px"><a href="/ann">Ann</a> <a href="/ann/status/${id}"><time>1h</time></a><div data-testid="tweetText">${more}</div>${body}<a href="/ann/status/${id}/analytics">Views</a></article>`;
const STORY = `${K}/2026/05/a-kite-over-the-bay`;
const SECOND = `<a href="/watch/second">Second</a>`;
/** A card with a video in it, and what stands under that. */
const card = (id: string, width: number, height: number, under: string) =>
  `<div style="width:${width}px">${video(id, width, height)}<div style="height:60px">${under}</div></div>`;
/** Opens the full screen, and waits for its video to fill it. */
const toFull = async (page: Page) => {
  await page.click("#fs");
  await page.waitForFunction(() => {
    const film = document.fullscreenElement?.querySelector("video");
    return film?.getBoundingClientRect().width === innerWidth;
  });
};

/** The page is looked at as it was opened, and watched for a while. */
const watched = async (page: Page): Promise<void> => {
  await page.clock.install();
  const look = () =>
    page.evaluate(() => void (globalThis as unknown as { asks: Asks }).asks.ask([], true));
  await look();
  await page.clock.runFor(5000);
  await look();
};

export const pages: ReadonlyArray<Made> = [
  // ---- Watch pages.
  {
    name: "watch page, side column, channel link",
    url: `${K}/watch/first`,
    body: watch(title + author("/@ann")),
    links: { main: `${K}/watch/first` },
  },
  {
    name: "watch page with previous and next episode under the player",
    url: `${K}/watch/ep-5`,
    body: watch(
      title +
        `<nav style="height:40px"><a href="/watch/ep-4">Previous episode</a> <a href="/watch/ep-6">Next episode</a></nav>` +
        author("/@ann"),
    ),
    links: { main: `${K}/watch/ep-5` },
  },
  {
    name: "watch page whose player has a Next button that is a link",
    url: `${K}/watch/first`,
    body: watch(
      title + author("/@ann"),
      `<div class="controls" style="position:absolute;left:0;bottom:0;width:960px;height:40px"><button>Play</button><a class="next" href="/watch/second" title="Next">⏭</a></div>`,
    ),
    links: { main: `${K}/watch/first` },
  },
  {
    name: "watch page with its category under the player",
    url: `${K}/videos/a-first-flight`,
    body: watch(
      title +
        `<div style="height:30px"><a href="/videos/kites">Kites</a> <a href="/videos/outdoors">Outdoors</a></div>`,
    ),
    links: { main: `${K}/videos/a-first-flight` },
  },
  {
    name: "watch page with an embed and a share link under the player",
    url: `${K}/watch/first`,
    body: watch(
      title +
        `<div style="height:40px"><a href="/embed/first">Embed</a> <a href="/@ann">Ann</a></div>`,
    ),
    links: { main: `${K}/watch/first` },
  },
  {
    name: "watch page at a root number, author's page at the root",
    url: "https://films.example/123456789",
    head: IS_VIDEO,
    body: watch(title + author("/ann")),
    links: { main: "https://films.example/123456789" },
  },
  {
    name: "watch page at a root code, Sign up beside the title",
    url: "https://films.example/x7k2p",
    head: IS_VIDEO,
    body: watch(
      `<div style="display:flex;height:50px">${title}<a href="/signup">Sign up</a></div>`,
      "",
      "",
    ),
    links: { main: "https://films.example/x7k2p" },
  },
  {
    name: "watch page named by ?id=",
    url: `${K}/video?id=55`,
    head: IS_VIDEO,
    body: watch(title + author("/user?id=7"), "", ""),
    links: { main: `${K}/video?id=55` },
  },
  {
    name: "watch page named by watch.php?id=",
    url: `${K}/watch.php?id=55`,
    head: IS_VIDEO,
    body: watch(title + author("/user.php?id=7"), "", ""),
    links: { main: `${K}/watch.php?id=55` },
  },
  {
    name: "watch page /watch?v= with moments in the text",
    url: `${K}/watch?v=abc`,
    body: watch(
      title +
        `<p><a href="/watch?v=abc&t=30">0:30</a> The start <a href="/watch?v=abc&t=90">1:30</a> The jump</p>` +
        author("/@ann"),
    ),
    links: { main: `${K}/watch?v=abc` },
  },
  {
    name: "watch page inside an article, with long comments that are articles",
    url: `${K}/post/first`,
    body: `<div style="width:900px;margin:60px auto"><article>${video("main", 900, 506)}<h2>A kite</h2></article>${[1, 2].map((i) => `<article class="comment" style="height:420px"><a href="/@c${i}">C${i}</a><p>A long comment.</p></article>`).join("")}</div>`,
    links: { main: `${K}/post/first` },
  },
  {
    name: "player that comes late: a side card plays first, both then",
    url: `${K}/watch/first`,
    body: watch(
      title + author("/@ann"),
      "",
      `<aside style="width:340px"><div class="rel"><a href="/watch/second">${video("card", 340, 191, "muted")}</a><a href="/watch/second">Second</a></div></aside>`,
    ).replace(
      /<video id="main".*?<\/video>/,
      `<div id="hole" style="width:960px;height:540px"></div>`,
    ),
    links: { card: `${K}/watch/second`, main: `${K}/watch/first` },
    act: (page) =>
      page.evaluate(() => {
        const c = document.createElement("video");
        c.id = "main";
        c.style.cssText = "width:960px;height:540px";
        c.src = "/media/late.mp4";
        document.querySelector("#hole")!.append(c);
      }),
  },
  {
    name: "player replaced by another element",
    url: `${K}/watch/first`,
    body: watch(title),
    links: { main: `${K}/watch/first` },
    act: (page) =>
      page.evaluate(() => {
        const o = document.querySelector("#main")!;
        const c = document.createElement("video");
        c.id = "main";
        c.style.cssText = "width:960px;height:540px";
        o.replaceWith(c);
        c.src = "/media/new.mp4";
      }),
  },
  // ---- Hover cards before the page's own player.
  {
    name: "id in the query: a small card plays on /play.html?id=5",
    url: `${K}/play.html?id=5`,
    body: watch(
      title,
      "",
      `<aside style="width:340px"><div class="rel"><a href="/play.html?id=6"><div>Six</div></a>${video("card", 340, 191, "muted")}</div></aside>`,
    ).replace(/<video id="main".*?<\/video>/, `<div style="height:540px"></div>`),
    links: { card: `${K}/play.html?id=6` },
  },
  {
    name: "id in the query: /view_video.php?viewkey=, a large card of another",
    url: `${K}/view_video.php?viewkey=a1`,
    head: IS_VIDEO,
    body: `${title}${grid([`<div class="card">${video("card", 560, 315, "muted")}<a href="/view_video.php?viewkey=b2">Second</a></div>`, `<div class="card"><a href="/view_video.php?viewkey=c3">${thumb(560, 315)}</a></div>`], 2)}`,
    links: { card: `${K}/view_video.php?viewkey=b2` },
  },
  {
    name: "a card with two films told apart by their query",
    url: `${K}/`,
    body: grid([
      `<div class="card">${video("card", 330, 186)}<a href="/play.html?id=7">Trailer</a> <a href="/play.html?id=8">Film</a></div>`,
      still(2),
      still(3),
    ]),
    links: { card: "none" },
  },
  {
    name: "large hover card whose links go to www., on the bare host",
    url: `${K}/watch/first`,
    body: grid(
      [
        `<div class="card">${video("card", 560, 315, "muted")}<a href="https://www.kites.example/watch/second">Second</a></div>`,
        `<div class="card"><a href="https://www.kites.example/watch/third">${thumb(560, 315)}</a></div>`,
      ],
      2,
    ),
    links: { card: "https://www.kites.example/watch/second" },
  },
  {
    name: "small hover card whose links go to www., on the bare host",
    url: `${K}/`,
    body: grid([
      `<div class="card"><a href="https://www.kites.example/watch/second">${video("card", 330, 186, "muted")}</a><a href="https://www.kites.example/watch/second">Second</a></div>`,
      still(2),
      still(3),
    ]),
    links: { card: "https://www.kites.example/watch/second" },
  },
  {
    name: "large hover card with a tracking link, on a video's page",
    url: `${K}/watch/first`,
    body: grid(
      [
        `<div class="card">${video("card", 560, 315, "muted")}<a href="/r?to=%2Fwatch%2Fsecond&src=grid">Second</a></div>`,
        `<div class="card"><a href="/r?to=%2Fwatch%2Fthird">${thumb(560, 315)}</a></div>`,
      ],
      2,
    ),
    links: { card: "none" },
  },
  {
    name: "large promo of a show, its link beside, on a video's page before its player",
    url: `${K}/watch/first`,
    body: `<section style="width:900px;margin:0 auto">${video("promo", 900, 380, "muted autoplay")}<div><b>New season</b> <a href="/shows/kites">Watch now</a></div></section><div style="height:540px"></div>`,
    links: { promo: "none" },
  },
  // ---- Grids, lists, searches.
  {
    name: "home grid, the whole picture a link",
    url: `${K}/`,
    body: grid([
      `<div class="card"><a href="/watch/one">${video("card", 330, 186, "muted")}</a><h3><a href="/watch/one">One</a></h3></div>`,
      still(2),
      still(3),
      still(4),
    ]),
    links: { card: `${K}/watch/one` },
  },
  {
    name: "home grid, preview laid over the picture, both in divs",
    url: `${K}/`,
    body: grid([
      `<div class="card" style="position:relative"><div class="thumb" style="width:330px;height:186px"><a href="/watch/one">${thumb(330, 186)}</a></div><div class="preview" style="position:absolute;top:0;left:0;pointer-events:none">${video("card", 330, 186, "muted")}</div><h3><a href="/watch/one">One</a></h3></div>`,
      still(2),
      still(3),
      still(4),
    ]),
    links: { card: `${K}/watch/one` },
  },
  {
    name: "search row, picture left and words right of about one size",
    url: `${K}/search?q=kite`,
    body: [1, 2, 3]
      .map(
        (i) =>
          `<div class="row" style="display:flex;gap:16px;width:800px;margin:16px auto"><div class="pic" style="width:360px">${i === 1 ? video("row", 360, 202, "muted") : thumb(360, 202)}</div><div class="words" style="width:400px"><h3><a href="/watch/r-${i}">Result ${i}</a></h3><a href="/@bo">Bo</a><span>Some words about it.</span></div></div>`,
      )
      .join(""),
    links: { row: `${K}/watch/r-1` },
  },
  {
    name: "card, picture over a box of words nearly as high",
    url: `${K}/`,
    body: grid([
      `<div class="card"><div>${video("card", 330, 186, "muted")}</div><div style="height:160px"><h3><a href="/watch/one">One</a></h3>Words</div></div>`,
      `<div class="card"><div>${thumb(330, 186)}</div><div style="height:160px"><h3><a href="/watch/two">Two</a></h3></div></div>`,
    ]),
    links: { card: `${K}/watch/one` },
  },
  {
    name: "category page whose videos lie below its address (/video/world)",
    url: "https://news.example/video/world",
    body: grid(
      [1, 2, 3, 4].map(
        (i) =>
          `<div class="card">${i === 1 ? video("card", 330, 186, "muted") : thumb(330, 186)}<h3><a href="/video/world/10000${i}/kite-${i}.html">Kite ${i}</a></h3></div>`,
      ),
    ),
    links: { card: "https://news.example/video/world/100001/kite-1.html" },
  },
  {
    name: "category page with a large film on top, its video below its address",
    url: "https://news.example/video/world",
    body:
      `<section style="width:900px;margin:0 auto">${video("top", 900, 506)}<h2><a href="/video/world/100009/a-kite.html">A kite</a></h2></section>` +
      grid(
        [1, 2, 3, 4].map(
          (i) =>
            `<div class="card">${thumb(330, 186)}<h3><a href="/video/world/10000${i}/kite-${i}.html">Kite ${i}</a></h3></div>`,
        ),
      ),
    links: { top: "https://news.example/video/world/100009/a-kite.html" },
  },
  {
    name: "grid of films at root numbers",
    url: "https://films.example/search?q=kite",
    body: grid(
      [1, 2, 3, 4].map(
        (i) =>
          `<div class="card"><a href="/98765432${i}">${i === 1 ? video("card", 330, 186, "muted") : thumb(330, 186)}</a><a href="/98765432${i}">Film ${i}</a></div>`,
      ),
    ),
    links: { card: "https://films.example/987654321" },
  },
  {
    name: "grid of films with short names in a folder (/films/red-kite)",
    url: "https://films.example/",
    body: grid(
      ["red-kite", "sky", "long-tail", "bay"].map(
        (x, i) =>
          `<div class="card"><a href="/films/${x}">${i === 0 ? video("card", 330, 186, "muted") : thumb(330, 186)}<h3>${x}</h3></a></div>`,
      ),
    ),
    links: { card: "https://films.example/films/red-kite" },
  },
  {
    name: "hover preview in a layer at the end of the page over a card",
    url: `${K}/`,
    body:
      grid([still(1), still(2), still(3), still(4)]) +
      `<div id="pre" style="position:absolute;left:20px;top:20px;z-index:5">${video("pop", 338, 190, "muted")}</div>`,
    links: { pop: `${K}/watch/s-1` },
  },
  {
    name: "popup preview with title and link",
    url: `${K}/`,
    body:
      grid([still(1), still(2), still(3)]) +
      `<div style="position:absolute;left:20px;top:20px;z-index:5;background:#fff">${video("pop", 420, 236, "muted")}<div><a href="/watch/s-1">Play</a> <a href="/shows/kites">Episodes</a></div></div>`,
    links: { pop: `${K}/watch/s-1` },
  },
  {
    name: "a playlist's row, with its channel and a playlist link",
    url: `${K}/playlist?list=9`,
    body: [1, 2, 3]
      .map(
        (i) =>
          `<li class="it" style="display:flex;width:900px;margin:8px auto">${i === 2 ? video("row", 240, 135, "muted") : thumb(240, 135)}<span><a href="/watch/p-${i}?list=9&index=${i}">Part ${i}</a> <a href="/@ann">Ann</a></span></li>`,
      )
      .join(""),
    links: { row: `${K}/watch/p-2?list=9&index=2` },
  },
  {
    name: "two-up hero: a film without a link beside one teaser",
    url: `${K}/`,
    body: `<section class="hero" style="display:flex;gap:20px;width:1300px;margin:0 auto"><div class="lead" style="width:860px" data-href="/watch/lead">${video("lead", 860, 484)}<h2>The lead film</h2></div><div class="teaser" style="width:400px"><a href="/watch/other">${thumb(400, 225)}Another one</a></div></section>`,
    links: { lead: "none" },
  },
  {
    name: "wall of short clips that play in a loop without sound, their links several words and a number",
    url: `${K}/free-clips/`,
    body: grid(
      [11, 12, 13, 14].map(
        (i) =>
          `<div class="card"><a href="/free-clips/kite-over-the-bay-22${i}/">${video("c" + i, 300, 250, "muted loop")}</a><h3><a href="/free-clips/kite-over-the-bay-22${i}/">A kite ${i}</a></h3></div>`,
      ),
    ),
    links: { c12: `${K}/free-clips/kite-over-the-bay-2212/` },
  },
  // ---- Feeds and posts.
  {
    name: "feed of divs with links around the time",
    url: `${K}/home`,
    body: [1, 2, 3]
      .map(
        (i) =>
          `<div class="post" style="width:600px;margin:16px auto"><a href="/@a${i}">A${i}</a> <a href="/a${i}/post/3k${i}"><time>2h</time></a><div>Words of it</div>${video("p" + i, 600, 338)}<div><button>Like</button></div></div>`,
      )
      .join(""),
    links: { p1: `${K}/a1/post/3k1`, p2: `${K}/a2/post/3k2` },
  },
  {
    name: "feed of divs: a post quotes one whose address it doesn't say (role=link)",
    url: `${K}/home`,
    body: [1, 2]
      .map(
        (i) =>
          `<div role="link" tabindex="0" class="post" style="width:600px;margin:16px auto"><a href="/profile/a${i}">A${i}</a> <a href="/profile/a${i}/post/3k${i}">2h</a><div>Look at this</div>${i === 1 ? `<div role="link" tabindex="0" style="border:1px solid"><b>Bo</b><div>His words</div>${video("quoted", 560, 315)}</div>` : ""}</div>`,
      )
      .join(""),
    links: { quoted: "none" },
  },
  {
    name: "feed of articles: the quoted post's player is a component",
    url: `${K}/home`,
    body: [1, 2]
      .map(
        (i) =>
          `<article style="width:600px;margin:16px auto"><a href="/ann/status/${i}"><time>1h</time></a><div>Look</div>${i === 1 ? `<div role="link" tabindex="0"><b>Bo</b><kite-player id="host"></kite-player></div>` : ""}</article>`,
      )
      .join(""),
    links: { quoted: "none" },
    act: (page) =>
      page.evaluate(() => {
        const r = document.querySelector("#host")!.attachShadow({ mode: "open" });
        r.innerHTML = `<video id="quoted" src="/media/q.mp4" style="width:560px;height:315px"></video>`;
      }),
  },
  {
    name: "feed of articles: a post quotes one in a nested article",
    url: `${K}/home`,
    body: [1, 2]
      .map(
        (i) =>
          `<article style="width:600px;margin:16px auto"><a href="/ann/status/${i}"><time>1h</time></a>${i === 1 ? `<article><a href="/bo/status/77"><time>3d</time></a>${video("quoted", 560, 315)}</article>` : ""}</article>`,
      )
      .join(""),
    links: { quoted: `${K}/bo/status/77` },
  },
  {
    name: "forum thread: a post's own clip, its words (no <p>) link to another video",
    url: `${K}/threads/kites.123/`,
    body: [1, 2, 3]
      .map(
        (i) =>
          `<article class="message" style="width:900px;margin:10px auto"><a href="/threads/kites.123/post-${i}"><time>Monday</time></a><div class="text">${i === 2 ? `Mine. Much like <a href="/video/older-one">this one</a> from last year<br>${video("clip", 500, 281)}` : "Words"}</div></article>`,
      )
      .join(""),
    links: { clip: [`${K}/threads/kites.123/post-2`, "none"] },
  },
  {
    name: "feed card that says 'Watch part 1 first'",
    url: `${K}/home`,
    body: [1, 2, 3]
      .map(
        (i) =>
          `<article class="post" style="width:600px;margin:16px auto"><a href="/@a${i}">A${i}</a>${video("p" + i, 600, 338)}<div class="more"><a href="/watch/part-${i}">Watch part 1 first</a></div></article>`,
      )
      .join(""),
    links: { p2: "none" },
  },
  {
    name: "a post with three films",
    url: `${K}/home`,
    body: [1, 2]
      .map(
        (i) =>
          `<article style="width:600px;margin:16px auto"><a href="/p/Ab${i}/"><time>1h</time></a>${i === 1 ? video("x1", 290, 200) + video("x2", 290, 200) + video("x3", 290, 200) : "<p>Words"}</article>`,
      )
      .join(""),
    links: { x1: `${K}/p/Ab1/`, x3: `${K}/p/Ab1/` },
  },
  {
    name: "feed of a town's server, people by @name",
    url: "https://town.example/home",
    body: [1, 2]
      .map(
        (i) =>
          `<article style="width:580px;margin:10px auto"><a href="/@ann"><b>Ann</b></a> <a href="/@ann/11223344556677${i}"><time>2h</time></a><div><p>Flying with <a href="/@bo">@bo</a> <a href="/tags/kites">#kites</a></p></div>${video("p" + i, 560, 315)}</article>`,
      )
      .join(""),
    links: { p1: "https://town.example/@ann/112233445566771" },
  },
  {
    name: "an advert in a feed, no link around it but one over it",
    url: `${K}/home`,
    body: [1, 2, 3]
      .map(
        (i) =>
          `<article style="width:600px;margin:16px auto;position:relative">${i === 2 ? `${video("ad", 600, 338, "muted")}<a href="https://shop.example/buy">Buy</a>` : `<a href="/ann/status/${i}"><time>1h</time></a>`}</article>`,
      )
      .join(""),
    links: { ad: "none" },
  },
  // ---- Post and comment pages.
  {
    name: "a comment's clip on a video's page, its time a link to ?comment=",
    url: `${K}/watch/first`,
    body: watch(
      title +
        author("/@ann") +
        `<div class="comments">${[1, 2].map((i) => `<div class="comment" style="margin:40px 0"><a href="/@c${i}">C${i}</a> <a href="/watch/first?comment=5${i}">1h</a><div>Mine</div>${i === 1 ? video("reply", 320, 180) : ""}</div>`).join("")}</div>`,
    ),
    links: { reply: [`${K}/watch/first?comment=51`, "none"] },
  },
  {
    name: "a comment's clip as an article, its time a link to #comment",
    url: `${K}/post/first`,
    body: `<main style="width:900px;margin:20px auto">${video("main", 900, 506)}<h1>First</h1>${[1, 2].map((i) => `<article style="margin:30px 0"><a href="/post/first#comment-${i}"><time>1h</time></a><p>Mine</p>${i === 1 ? video("reply", 400, 225) : ""}</article>`).join("")}</main>`,
    links: { main: `${K}/post/first`, reply: `none` },
  },
  {
    name: "replies with clips as large as the post's, in divs without addresses",
    url: `${K}/post/first`,
    body: `<main style="width:700px;margin:20px auto">${video("main", 700, 394)}<h1>First</h1>${[1, 2].map((i) => `<div class="reply" style="margin:60px 0"><a href="/@c${i}">C${i}</a> <span>1h</span><div>Mine</div>${video("r" + i, 640, 360)}</div>`).join("")}</main><div style="height:600px"></div>`,
    links: { main: `${K}/post/first`, r1: "none", r2: "none" },
  },
  {
    name: "a small reply's clip put in full screen on a video's page",
    url: `${K}/watch/first`,
    body: watch(
      title +
        `<div class="reply" style="margin:30px 0"><a href="/@c">C</a><div id="box">${video("reply", 320, 180)}<button id="fs" onclick="document.querySelector('#box').requestFullscreen()">Full</button></div></div>`,
    ),
    css: "#box:fullscreen video{width:100%!important;height:100%!important}",
    links: { reply: "none" },
    act: toFull,
  },
  {
    name: "the page's own player in full screen",
    url: `${K}/watch/first`,
    body: watch(
      title +
        `<button id="fs" onclick="document.querySelector('.player').requestFullscreen()">Full</button>` +
        author("/@ann"),
    ),
    css: ".player:fullscreen video{width:100%!important;height:100%!important}",
    links: { main: `${K}/watch/first` },
    act: toFull,
  },
  // ---- Viewers, shorts, stories.
  {
    name: "shorts that turn by scrolling, half way to the next",
    url: `${K}/shorts/a1`,
    css: ".s{height:900px;display:flex;justify-content:center;align-items:center}",
    body: ["a", "b", "c"].map((x) => `<div class="s">${video("s" + x, 450, 800)}</div>`).join(""),
    links: { sb: [`${K}/shorts/b2`, "none"] },
    stays: true,
    act: (page) => page.evaluate(() => scrollTo(0, 560)),
  },
  {
    name: "shorts, the one in view",
    url: `${K}/shorts/b2`,
    css: ".s{height:900px;display:flex;justify-content:center;align-items:center}",
    body: ["a", "b", "c"].map((x) => `<div class="s">${video("s" + x, 450, 800)}</div>`).join(""),
    links: { sb: `${K}/shorts/b2` },
  },
  {
    name: "shorts turned to the next, whose address comes with it",
    url: `${K}/shorts/a1`,
    css: ".s{height:900px;display:flex;justify-content:center;align-items:center}",
    body: ["a", "b", "c"].map((x) => `<div class="s">${video("s" + x, 450, 800)}</div>`).join(""),
    links: { sb: `${K}/shorts/b2` },
    stays: true,
    act: async (page) => {
      await watched(page);
      await page.evaluate(() => {
        scrollTo(0, 900);
        history.replaceState(null, "", "/shorts/b2");
      });
    },
  },
  {
    name: "shorts turned to the next, the address still the last one's",
    url: `${K}/shorts/a1`,
    css: ".s{height:900px;display:flex;justify-content:center;align-items:center}",
    body: ["a", "b", "c"].map((x) => `<div class="s">${video("s" + x, 450, 800)}</div>`).join(""),
    links: { sb: "none" },
    stays: true,
    act: async (page) => {
      await watched(page);
      await page.evaluate(() => scrollTo(0, 900));
    },
  },
  {
    name: "shorts whose address is the next one's before that has come",
    url: `${K}/shorts/a1`,
    css: ".s{height:900px;display:flex;justify-content:center;align-items:center}",
    body: ["a", "b", "c"].map((x) => `<div class="s">${video("s" + x, 450, 800)}</div>`).join(""),
    links: { sa: "none" },
    stays: true,
    act: async (page) => {
      await watched(page);
      await page.evaluate(() => history.replaceState(null, "", "/shorts/b2"));
    },
  },
  {
    name: "a feed beside the site's own pages, one film loaded so far",
    url: `${K}/foryou`,
    body: `<div style="display:flex"><div style="width:200px"><div><a href="/about">About</a></div><div><a href="/legal/cookie-and-similar-technologies-policy">Your choices</a></div></div><div style="width:600px"><div class="card"><div>Ann</div>${video("film", 378, 504)}</div></div></div>`,
    links: { film: "none" },
  },
  {
    name: "a viewer over a feed, the address the viewer's",
    url: `${K}/p/Ab2/`,
    body:
      [1, 2, 3]
        .map(
          (i) =>
            `<article style="width:600px;margin:16px auto"><a href="/p/Ab${i}/"><time>1h</time></a>${video("f" + i, 600, 600)}</article>`,
        )
        .join("") +
      `<div role="dialog" style="position:fixed;inset:0;background:#000c;display:flex;justify-content:center;align-items:center">${video("view", 700, 700)}<div style="width:300px;height:700px;background:#fff"><a href="/ann">Ann</a></div></div>`,
    links: { view: `${K}/p/Ab2/` },
    stays: true,
  },
  {
    name: "a viewer over a feed whose address stays the feed's",
    url: `${K}/home`,
    body:
      [1, 2]
        .map(
          (i) =>
            `<article style="width:600px;margin:16px auto"><a href="/p/Ab${i}/"><time>1h</time></a>${video("f" + i, 600, 600)}</article>`,
        )
        .join("") +
      `<div role="dialog" style="position:fixed;inset:0;background:#000c;display:flex;justify-content:center;align-items:center">${video("view", 700, 700)}</div>`,
    links: { view: "none" },
    stays: true,
  },
  {
    name: "a viewer over a story's page, turned to another story's film: each film's link to copy is the page's, with its own place after the #",
    url: `${STORY}#films-12`,
    head: `<meta property="og:type" content="article">`,
    css: ".view{position:fixed;inset:0;overflow:auto;background:#000c}.turn{width:410px;margin:20px auto;color:#fff}",
    body: `<main style="width:760px;margin:0 auto">${thumb(760, 428)}<h1>A kite over the bay</h1></main><div class="view">${["A kite over the bay", "A boat on the lake", "A train in the hills"].map((x, i) => `<div class="turn">${video("t" + (i + 1), 410, 729, "loop")}<div>${x}</div><div class="share"><a href="${STORY}#films-1${i + 1}" aria-label="Copy link"></a></div></div>`).join("")}</div>`,
    links: { t2: [`${STORY}#films-12`, "none"] },
  },
  {
    name: "a viewer over a story's page, turned to another story's film: every film's link to copy is the page's, with the one place the page names now, on the film turned to",
    url: `${STORY}#films-11`,
    head: `<meta property="og:type" content="article">`,
    css: ".view{position:fixed;inset:0;overflow:auto;background:#000c}.turn{position:relative;width:410px;margin:20px auto;color:#fff}.share{position:absolute;right:20px;top:600px}",
    body: `<main style="width:760px;margin:0 auto">${thumb(760, 428)}<h1>A kite over the bay</h1></main><div class="view">${["A kite over the bay", "A boat on the lake", "A train in the hills"].map((x, i) => `<div class="turn${i === 1 ? " on" : ""}">${video("t" + (i + 1), 410, 729, "loop")}<div>${x}</div><div class="share"${i === 1 ? "" : " hidden"}><a href="${STORY}#films-11${i === 1 ? "" : ":0"}">Copy link</a></div></div>`).join("")}</div>`,
    links: { t2: "none" },
  },
  {
    name: "a product's page, one silent film as wide as the window behind its name",
    url: `${K}/shop/p/red-kite.910-007559`,
    body: `<main><section style="position:relative">${video("hero", 1425, 813, "muted loop")}<h1 style="position:absolute;top:300px;left:80px">Red Kite</h1></section><p>A kite for strong winds</p></main>`,
    links: { hero: "none" },
  },
  {
    name: "a product's page, silent films as wide as the window one below the other: whichever stands in the middle",
    url: `${K}/shop/p/red-kite.910-007559`,
    css: "section{padding:700px 0}",
    body: `<main><h1 style="margin-left:900px">Red Kite</h1><p>A kite for strong winds</p><section>${video("first", 1425, 813, "muted loop")}</section><section>${video("second", 1425, 600, "muted loop")}</section></main>`,
    links: { first: "none", second: "none" },
  },
  {
    name: "a story of a person",
    url: `${K}/stories/ann/3344556677889900/`,
    body: `<section style="display:flex;justify-content:center">${video("story", 480, 850)}</section>`,
    links: { story: `${K}/stories/ann/3344556677889900/` },
  },
  {
    name: "address changed without a load: from a film to a person's page with a pinned film",
    url: `${K}/k1te`,
    head: IS_VIDEO,
    body: `<main style="width:960px;margin:20px auto">${video("pin", 960, 540)}<h2>Pinned</h2></main>`,
    links: { pin: "none" },
    act: (page) => page.evaluate(() => history.pushState(null, "", "/ann")),
  },
  {
    name: "address changed without a load, film changed too",
    url: `${K}/watch/first`,
    body: watch(title),
    links: { main: `${K}/watch/second` },
    act: (page) =>
      page.evaluate(() => {
        history.pushState(null, "", "/watch/second");
        (document.querySelector("#main") as HTMLVideoElement).src = "/media/2.mp4";
      }),
  },
  {
    name: "a docked player goes on with the first while the second's page shows a picture",
    url: `${K}/watch/second`,
    body:
      watch(title).replace(/<video id="main".*?<\/video>/, thumb(960, 540)) +
      `<div style="position:fixed;right:16px;bottom:16px">${video("dock", 400, 225)}</div>`,
    links: { dock: "none" },
  },
  {
    name: "a docked player half the window wide",
    url: `${K}/watch/second`,
    size: [900, 800],
    body: `<main style="width:880px">${thumb(880, 495)}${title}</main><div style="position:fixed;right:10px;bottom:10px">${video("dock", 560, 315)}</div>`,
    links: { dock: "none" },
  },
  // ---- Sliders.
  {
    name: "a slider of films, each slide linked",
    url: `${K}/`,
    body: `<div style="width:900px;overflow:hidden;margin:0 auto"><div class="track" style="display:flex;width:2700px">${[1, 2, 3].map((i) => `<div class="slide" style="width:900px"><a href="/watch/sl-${i}">${video("s" + i, 900, 500)}</a></div>`).join("")}</div></div>`,
    links: { s1: `${K}/watch/sl-1` },
  },
  {
    name: "a slider: this slide says nothing, the next has a link",
    url: `${K}/`,
    body: `<div style="width:900px;overflow:hidden;margin:0 auto"><div class="track" style="display:flex;width:1800px"><div class="slide active" style="width:900px">${video("s1", 900, 500)}</div><div class="slide" style="width:900px"><a href="/watch/sl-2">${thumb(900, 500)}</a></div></div></div>`,
    links: { s1: "none" },
  },
  {
    name: "a shop's slider of a product, small pictures under it",
    url: `${K}/p/blue-kite`,
    body: `<div style="display:flex;width:1200px;margin:0 auto"><div style="width:700px">${video("prod", 700, 700, "muted controls")}</div><div style="width:400px"><h1>Blue kite</h1><a href="/p/red-kite">In red</a></div></div>`,
    links: { prod: `${K}/p/blue-kite` },
  },
  // ---- Stories.
  {
    name: "a story with one film and words",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite over the bay</h1><p>Words.</p><figure>${video("film", 720, 405)}<figcaption>Ann flies</figcaption></figure><p>More, as <a href="/2026/04/why-kites-have-long-tails">we wrote</a> then.</p></article>`,
    links: { film: `${K}/2026/05/a-kite-over-the-bay` },
  },
  {
    name: "a story with one film and a 'Read also' box right under it",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite over the bay</h1><p>Words.</p><div class="part">${video("film", 720, 405)}<div class="also">Read also: <a href="/2026/04/why-kites-have-long-tails">Why kites have long tails</a></div></div><p>More.</p></article>`,
    links: { film: `${K}/2026/05/a-kite-over-the-bay` },
  },
  {
    name: "a story with a narrow film and a 'Read also' box right under it",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite over the bay</h1><p>Words.</p><div class="part">${video("film", 420, 236)}<div class="also">Read also: <a href="/2026/04/why-kites-have-long-tails">Why kites have long tails</a></div></div><p>${"More words. ".repeat(200)}</p></article>`,
    links: { film: `${K}/2026/05/a-kite-over-the-bay` },
  },
  {
    name: "a story with two films, each part ending with a link to another story",
    url: `${K}/2026/05/ten-kites-to-fly-now`,
    body: `<article style="width:720px;margin:0 auto"><h1>Ten kites</h1>${[1, 2].map((i) => `<section><h2>Kite ${i}</h2>${video("f" + i, 720, 405)}<div>See also <a href="/2026/03/how-to-mend-kite-${i}">mending it</a></div></section>`).join("")}</article>`,
    links: {
      f1: [`${K}/2026/05/ten-kites-to-fly-now`, "none"],
      f2: [`${K}/2026/05/ten-kites-to-fly-now`, "none"],
    },
  },
  {
    name: "a story with three players of another site in frames",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite</h1>${["AAAAAAAAAAA", "BBBBBBBBBBB"].map((x, i) => `<p>Words</p><iframe id="f${i}" src="https://www.youtube.com/embed/${x}?rel=0" style="width:720px;height:405px"></iframe>`).join("")}<p>x</p><iframe id="f9" src="https://player.films.example/video/55?h=1" style="width:720px;height:405px"></iframe></article>`,
    links: {
      f0: "https://www.youtube.com/watch?v=AAAAAAAAAAA",
      f1: "https://www.youtube.com/watch?v=BBBBBBBBBBB",
      f9: "https://player.films.example/video/55?h=1",
    },
  },
  {
    name: "a story with no film, an advert that plays between its words",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite over the bay</h1><p>Words.</p><div class="ad" style="position:relative">${video("ad", 640, 360, "muted autoplay")}<a href="https://shop.example/buy" target="_blank" style="position:absolute;inset:0"></a></div><p>More.</p></article>`,
    links: { ad: "none" },
  },
  {
    name: "the player's frame names only how it plays (?autoplay=1), on a video's page",
    url: `${K}/watch/first`,
    body: `<main style="width:960px;margin:0 auto"><iframe id="f" src="https://player.example/embed/player.html?autoplay=1&theme=dark" style="width:960px;height:540px"></iframe>${title}</main>`,
    links: { f: `${K}/watch/first` },
  },
  {
    name: "a story's card in an aside, the story's own film large",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<div style="display:flex;width:1200px;margin:0 auto"><article style="width:760px"><h1>A kite</h1>${video("film", 760, 428)}<p>Words</p></article><aside style="width:340px"><div class="card"><a href="/2026/04/why-kites-have-long-tails">${video("card", 340, 191, "muted")}</a></div></aside></div>`,
    links: {
      film: `${K}/2026/05/a-kite-over-the-bay`,
      card: `${K}/2026/04/why-kites-have-long-tails`,
    },
  },
  // ---- Components.
  {
    name: "a feed whose player is a component with an open tree",
    url: `${K}/r/kites/`,
    body: [1, 2]
      .map(
        (i) =>
          `<article style="width:700px;margin:10px auto"><a href="/r/kites/comments/1ab${i}/a_kite/"><h3>A kite ${i}</h3></a><kite-player class="pl"></kite-player></article>`,
      )
      .join(""),
    links: { sh1: `${K}/r/kites/comments/1ab1/a_kite/` },
    act: (page) =>
      page.evaluate(() =>
        document.querySelectorAll(".pl").forEach((e, i) => {
          e.attachShadow({
            mode: "open",
          }).innerHTML = `<video id="sh${i + 1}" src="/media/sh${i}.mp4" style="width:700px;height:394px"></video>`;
        }),
      ),
  },
  {
    name: "a large card built of components, its link in one's own tree, on a video's page",
    url: `${K}/watch/first`,
    body: `<kite-card id="kc"></kite-card><div style="height:900px"></div>`,
    links: { card: [`${K}/watch/second`, "none"] },
    act: (page) =>
      page.evaluate(() => {
        const r = document.querySelector("#kc")!.attachShadow({ mode: "open" });
        r.innerHTML = `<div style="width:560px"><video id="card" src="/media/c.mp4" style="width:560px;height:315px;display:block"></video><kite-title></kite-title></div>`;
        r
          .querySelector("kite-title")!
          .attachShadow({ mode: "open" }).innerHTML = `<a href="/watch/second">Second</a>`;
      }),
  },
  // ---- Narrow windows.
  {
    name: "a phone-wide window, a list of cards that play, on a video's page",
    url: `${K}/watch/first`,
    size: [420, 800],
    body: [2, 3]
      .map(
        (i) =>
          `<div class="card" style="margin:10px 0">${video("c" + i, 420, 236, "muted")}<a href="/watch/rel-${i}">Related ${i}</a></div>`,
      )
      .join(""),
    links: { c2: `${K}/watch/rel-2` },
  },
  {
    name: "a phone-wide window, a video's own page",
    url: `${K}/watch/first`,
    size: [420, 800],
    body: `${video("main", 420, 236)}${title}<a href="/@ann">Ann</a>${[2, 3].map((i) => `<div class="card"><a href="/watch/rel-${i}">${thumb(420, 236)}Related ${i}</a></div>`).join("")}`,
    links: { main: `${K}/watch/first` },
  },
  {
    name: "X: the home feed",
    url: `${X}/home`,
    body: [101, 102, 103]
      .map((i) => tweet(i, video("t" + i, 566, 318), `See <a href="/bo/status/999">this</a>`))
      .join(""),
    links: { t101: `${X}/ann/status/101`, t102: `${X}/ann/status/102` },
  },
  {
    name: "X: a post's page with replies that have films",
    url: `${X}/ann/status/101`,
    body: [101, 102, 103].map((i) => tweet(i, video("t" + i, 566, 318))).join(""),
    links: { t101: `${X}/ann/status/101`, t103: `${X}/ann/status/103` },
  },
  {
    name: "YouTube: a video opened from a list at a moment, with its column",
    url: "https://www.youtube.com/watch?v=AAAAAAAAAAA&list=PLabcdefghijklmnop&index=3&t=42s",
    body: `<div style="display:flex"><div id="movie_player" style="width:960px;height:540px">${video("main", 960, 540)}</div><div style="width:400px"><a href="/watch?v=BBBBBBBBBBB">B</a></div></div>`,
    links: { main: "https://www.youtube.com/watch?v=AAAAAAAAAAA" },
  },
  {
    name: "YouTube: the home page's preview",
    url: "https://www.youtube.com/",
    body: `<div style="position:absolute;left:20px;top:20px"><a href="/watch?v=BBBBBBBBBBB&pp=x">${video("pre", 400, 225, "muted")}</a></div>`,
    links: { pre: "https://www.youtube.com/watch?v=BBBBBBBBBBB" },
  },
  {
    name: "TikTok: a video's page",
    url: "https://www.tiktok.com/@ann/video/7123456789012345678",
    body: `<div style="display:flex"><div style="width:560px">${video("main", 560, 800)}</div><div><a href="/@ann">ann</a> <a href="/music/x-712">sound</a></div></div>`,
    links: { main: "https://www.tiktok.com/@ann/video/7123456789012345678" },
  },
  {
    name: "TikTok: the feed",
    url: "https://www.tiktok.com/foryou",
    body: [1, 2]
      .map(
        (i) =>
          `<article><div id="xgwrapper-0-712345678901234567${i}">${video("t" + i, 450, 800)}</div><a href="/@ann${i}">ann</a></article>`,
      )
      .join(""),
    links: { t1: "https://www.tiktok.com/@ann1/video/7123456789012345671" },
  },
  {
    name: "a forum thread's page with a title and a film",
    url: "https://threads.example/r/kites/comments/1abc/a_kite/",
    body: `<div style="display:flex"><main style="width:760px"><h1>A kite</h1>${video("main", 760, 428)}<p>Words</p><div style="height:1500px"></div></main><aside style="width:300px"><a href="/r/kites/comments/2xyz/other/">Other</a></aside></div>`,
    links: { main: "https://threads.example/r/kites/comments/1abc/a_kite/" },
  },
  {
    name: "a video's page, next ones in a row below",
    url: "https://films.example/video/x8abcd",
    body: `<main style="width:1100px;margin:0 auto">${video("main", 1100, 619)}${title}<p>Words of it.</p><div style="height:260px"></div><div style="display:flex">${[1, 2, 3].map((i) => `<div class="c"><a href="/video/x9${i}">${thumb(300, 169)}</a></div>`).join("")}</div></main>`,
    links: { main: "https://films.example/video/x8abcd" },
  },
  {
    name: "a cinema-wide player over two columns",
    url: `${K}/watch/first`,
    body: `${video("main", "100%", 700)}<div style="display:flex;width:1200px;margin:0 auto"><main style="width:800px">${title}</main>${side}</div>`,
    links: { main: `${K}/watch/first` },
  },
  {
    name: "a docked small player with its own title link, on another film's page",
    url: `${K}/watch/second`,
    body:
      watch(title) +
      `<div style="position:fixed;right:16px;bottom:16px;background:#fff">${video("dock", 320, 180)}<a href="/watch/first">First</a></div>`,
    links: { main: `${K}/watch/second`, dock: `${K}/watch/first` },
    stays: true,
  },
  {
    name: "a live page",
    url: `${K}/live/ann-flies`,
    body: watch(
      title + author("/@ann"),
      "",
      `<aside style="width:340px"><div>chat <a href="/@c1">c1</a></div></aside>`,
    ),
    links: { main: `${K}/live/ann-flies` },
  },
  {
    name: "a front page's film in the lead story, beside other stories",
    url: "https://news.example/",
    body: `<div style="display:flex;gap:20px;width:1300px;margin:0 auto"><article style="width:800px"><a href="/2026/05/a-kite-over-the-bay">${video("lead", 800, 450)}<h2>A kite over the bay</h2></a></article><div style="width:400px">${[1, 2].map((i) => `<article><a href="/2026/05/another-story-of-today-${i}">Another</a></article>`).join("")}</div></div>`,
    links: { lead: "https://news.example/2026/05/a-kite-over-the-bay" },
  },
  {
    name: "a page with base href, cards with relative links",
    url: `${K}/en/`,
    head: `<base href="${K}/en/films/">`,
    body: grid([
      `<div class="card">${video("card", 330, 186, "muted")}<a href="../../watch/one">One</a></div>`,
      still(2),
      still(3),
    ]),
    links: { card: `${K}/watch/one` },
  },
  {
    name: "cards whose link is a script (href=#)",
    url: `${K}/`,
    body: grid(
      [1, 2, 3].map(
        (i) =>
          `<div class="card"><a href="#">${i === 1 ? video("card", 330, 186, "muted") : thumb(330, 186)}</a><h3><a href="#">Film ${i}</a></h3></div>`,
      ),
    ),
    links: { card: "none" },
  },
  {
    name: "a file's own link under a film",
    url: `${K}/gallery.html`,
    body: `<div style="width:700px;margin:0 auto">${video("film", 640, 360, "controls")}<a href="/files/kite.mp4">Download the film</a></div>`,
    links: { film: [`${K}/files/kite.mp4`, `${K}/gallery.html`] },
  },
  // ---- The two places where the order was left.
  {
    name: "blog's front: another site's player, and words (no <p>) that link to another film",
    url: `${K}/blog`,
    body: [1, 2]
      .map(
        (i) =>
          `<article style="width:720px;margin:0 auto 20px"><h2><a href="/2026/05/a-post-of-the-day-${i}">Post ${i}</a></h2><iframe id="f${i}" src="https://www.youtube.com/embed/${i === 1 ? "AAAAAAAAAAA" : "BBBBBBBBBBB"}" style="width:720px;height:405px"></iframe><div>Last week's: <a href="/video/last-week">this one</a></div></article>`,
      )
      .join(""),
    links: {
      f1: ["https://www.youtube.com/watch?v=AAAAAAAAAAA", `${K}/2026/05/a-post-of-the-day-1`],
    },
  },
  {
    name: "a story with another site's player beside a link to another story",
    url: `${K}/2026/05/a-kite-over-the-bay`,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite</h1><div><iframe id="f" src="https://player.example/embed/kite-9" style="width:720px;height:405px"></iframe><a href="/2026/04/why-kites-have-long-tails">Tails</a></div></article>`,
    links: { f: "https://player.example/embed/kite-9" },
  },
  {
    name: "a large card that says nothing, in a row of cards like it that do, before the page's player",
    url: `${K}/watch/first`,
    body: grid(
      [
        `<div class="card">${video("card", 560, 315, "muted autoplay loop")}<h3>Second</h3></div>`,
        ...[3, 4, 5].map(
          (i) =>
            `<div class="card">${thumb(560, 315)}<h3><a href="/watch/s-${i}">S ${i}</a></h3></div>`,
        ),
      ],
      2,
    ),
    links: { card: "none" },
  },
  {
    name: "a short page: the page's own player in full screen, next ones in a column",
    url: `${K}/watch/first`,
    body: watch(
      title +
        `<button id="fs" onclick="document.querySelector('.player').requestFullscreen()">Full</button>`,
    ).replace("height:1400px", "height:200px"),
    css: ".player:fullscreen video{width:100%!important;height:100%!important}",
    links: { main: `${K}/watch/first` },
    act: toFull,
  },
  // ---- A card against the page's address.
  {
    name: "a small card that names two others, on a video's page",
    url: `${K}/watch/first`,
    body: card("v", 300, 170, `${SECOND} <a href="/watch/third">Third</a>`),
    links: { v: "none" },
  },
  {
    name: "a small card that names nothing, on a video's page",
    url: `${K}/watch/first`,
    body: card("v", 300, 170, "Second"),
    links: { v: "none" },
  },
  {
    name: "a card as large as a player, which names another",
    url: `${K}/watch/first`,
    body: card("v", 500, 280, SECOND),
    links: { v: `${K}/watch/second` },
  },
  {
    name: "a card as large as a player, which names another beside itself",
    url: `${K}/watch/first`,
    body: `<div style="display:flex;width:900px">${video("v", 500, 280)}<div>${SECOND}</div></div>`,
    links: { v: `${K}/watch/second` },
  },
  {
    name: "a small card that names another story, on a story's page",
    url: STORY,
    body: card("v", 300, 170, `<a href="/2026/04/why-kites-have-long-tails">Tails</a>`),
    links: { v: `${K}/2026/04/why-kites-have-long-tails` },
  },
  {
    name: "a large card that names another story, on a story's page",
    url: STORY,
    body: card("v", 500, 280, `<a href="/2026/04/why-kites-have-long-tails">Tails</a>`),
    links: { v: `${K}/2026/04/why-kites-have-long-tails` },
  },
  {
    name: "a small card that names a video, on a page that only calls itself one",
    url: `${K}/first`,
    head: IS_VIDEO,
    body: card("v", 300, 170, SECOND),
    links: { v: `${K}/watch/second` },
  },
  {
    name: "a large card whose link has no video's shape, as the page's own hasn't",
    url: `${K}/k1te`,
    head: IS_VIDEO,
    body: card("v", 500, 280, `<a href="/k2te">Another</a>`),
    links: { v: "none" },
  },
  {
    name: "the page's own player over its title, a word in a sentence, and a column of others",
    url: `${K}/watch/first`,
    body: `<div style="display:flex;gap:20px;width:1020px"><div style="width:700px">${video("v", 700, 400)}<h1><a href="/watch/first/comments">First</a></h1><p>It flies as well as <a href="/watch/third">the third</a> did.</p></div><div style="width:300px">${SECOND} <a href="/watch/fourth">Fourth</a></div></div>`,
    links: { v: `${K}/watch/first` },
  },
  {
    name: "the page's own player, which stands upright",
    url: `${K}/watch/first`,
    body: `<div style="padding-left:300px">${video("v", 320, 570)}</div>`,
    links: { v: `${K}/watch/first` },
  },
  {
    name: "a video's page opened at its comments",
    url: `${K}/watch/first#comments`,
    body: `<div style="display:flex;gap:20px">${video("main", 900, 500)}<div style="width:300px">${SECOND}${video("side", 300, 170)}</div></div>`,
    links: { main: `${K}/watch/first`, side: `${K}/watch/second` },
  },
  {
    name: "an advert that leads to another site, on a video's page",
    url: `${K}/watch/first`,
    body: `<a href="https://adverts.example/buy">${video("v", 900, 500)}</a>`,
    links: { v: "none" },
  },
  {
    name: "a front page with a video that no link belongs to",
    url: `${K}/`,
    body: video("v", 900, 500),
    links: { v: "none" },
  },
  // ---- A card against its neighbours, and against what it only mentions.
  {
    name: "a card with links to two videos",
    url: `${K}/`,
    body: card("v", 400, 225, `<a href="/watch/a">A</a> <a href="/watch/b">B</a>`),
    links: { v: "none" },
  },
  {
    name: "a reply without an address, under a post's own page",
    url: `${K}/ann/status/1`,
    body: `<article style="width:600px"><a href="/ann/status/1"><time>1h</time></a><p>Words</p></article><article style="width:600px"><p>no address</p>${video("reply", 600, 340)}</article>`,
    links: { reply: "none" },
  },
  {
    name: "a post that doesn't say its address, beside one that does",
    url: `${K}/`,
    body: `<article style="width:600px">${video("v", 300, 170)}</article><article style="width:600px"><a href="/bo/status/2"><time>2h</time></a></article>`,
    links: { v: "none" },
  },
  {
    name: "a card that names nothing, beside one that does",
    url: `${K}/`,
    body: `<div style="display:flex;gap:20px"><div class="card" style="width:300px;height:250px">${video("v", 300, 170)}</div><div class="card" style="width:300px;height:250px">${SECOND}</div></div>`,
    links: { v: "none" },
  },
  {
    name: "a post whose words speak of another video",
    url: `${K}/`,
    body: `<article style="width:600px"><p>Like ${SECOND}</p>${video("v", 600, 340)}</article><article style="width:600px"><a href="/bo/status/2"><time>2h</time></a></article>`,
    links: { v: "none" },
  },
  {
    name: "a post that names its reel, and that reel's sound",
    url: `${K}/`,
    body: `<article style="width:600px"><a href="/reels/audio/77/">A sound</a>${video("v", 600, 340)}<a href="/reel/Ab1/"><time>1h</time></a></article><article style="width:600px"><a href="/p/Cd2/"><time>2h</time></a></article>`,
    links: { v: `${K}/reel/Ab1/` },
  },
  // ---- Another site's player.
  {
    name: "another site's player whose place in its page names the video, beside a link to another story",
    url: STORY,
    body: `<div style="width:640px"><iframe id="v" src="https://player.example/embed?list=7#kite-9" style="width:640px;height:360px"></iframe><a href="/2026/04/why-kites-have-long-tails">Tails</a></div>`,
    links: { v: "https://player.example/embed?list=7#kite-9" },
  },
  {
    name: "a player in a frame whose address names nothing, on a video's page",
    url: `${K}/watch/first`,
    body: `<iframe id="v" src="https://player.example/embed/player.html" style="width:900px;height:500px"></iframe>`,
    links: { v: `${K}/watch/first` },
  },
  {
    name: "a player in a frame whose address names the player's own settings by a code, on a video's page",
    url: "https://films.example/video/x8abcd",
    body: `<div style="display:flex;gap:24px"><iframe id="v" title="Video player - A kite over the bay" src="https://play.example/player/k7s3w.html?" style="width:436px;height:775px"></iframe><div style="width:300px"><a href="/ann">Ann</a><h1>A kite over the bay</h1></div></div>`,
    links: { v: "https://films.example/video/x8abcd" },
  },
  {
    name: "a blog's post that shows another post as a card in a frame (/embed/#?secret=…)",
    url: `${K}/why-the-sky-is-blue/`,
    body: `<article style="width:735px;margin:0 auto"><h1>Why the sky is blue</h1><p>Watch next:</p><iframe id="v" class="embedded-content" sandbox="allow-scripts" title="“Why kites fly” — Kites" src="${K}/why-kites-fly/embed/#?secret=Kmh4fpLk" style="width:600px;height:557px"></iframe></article>`,
    links: { v: "none" },
  },
  {
    name: "a form to subscribe in a frame, whose host begins with embeds",
    url: `${K}/why-the-sky-is-blue/`,
    body: `<article style="width:735px;margin:0 auto"><h1>Why the sky is blue</h1><p>Words.</p></article><div style="position:fixed;left:416px;top:240px"><iframe id="v" src="https://embeds.letters.example/0c1d2e3f-aaaa-4bbb-8ccc-123456789abc" style="width:600px;height:330px"></iframe></div>`,
    links: { v: "none" },
  },
  {
    name: "the same sort of player, whose address names the film beside its settings",
    url: `${K}/watch/first`,
    body: `<iframe id="v" src="https://play.example/player/k7s3w.html?video=x8abcd" style="width:900px;height:500px"></iframe>${title}`,
    links: { v: "https://play.example/player/k7s3w.html?video=x8abcd" },
  },
  {
    name: "another site's reel in a frame (/reel/…/embed/), in a blog's post",
    url: `${K}/why-the-sky-is-blue/`,
    body: `<article style="width:735px;margin:0 auto"><h1>Why the sky is blue</h1><iframe id="v" src="https://reels.example/reel/DfpKx0sUGx/embed/?cr=1&v=14" style="width:600px;height:700px"></iframe></article>`,
    links: { v: "https://reels.example/reel/DfpKx0sUGx/embed/?cr=1&v=14" },
  },
  {
    name: "a player in a frame whose address names a user and a channel, on a video's page",
    url: `${K}/watch/first`,
    body: `<iframe id="v" src="https://play.example/embed/player?user_id=5512&channel_id=77&muted=true" style="width:900px;height:500px"></iframe>${title}`,
    links: { v: `${K}/watch/first` },
  },
  {
    name: "a player in a frame whose address holds the film's own, and one that holds a person's",
    url: `${K}/why-the-sky-is-blue/`,
    body: `<article style="width:735px;margin:0 auto"><h1>Why the sky is blue</h1>${["reel/173311901860", "ann"].map((x, i) => `<p>Words.</p><iframe id="f${i}" src="https://social.example/plugins/video.php?height=314&href=https%3A%2F%2Fsocial.example%2F${encodeURIComponent(x)}%2F" style="width:560px;height:314px"></iframe>`).join("")}</article>`,
    links: {
      f0: "https://social.example/plugins/video.php?height=314&href=https%3A%2F%2Fsocial.example%2Freel%2F173311901860%2F",
      f1: "none",
    },
  },
  {
    name: "a frame the page lets fill the screen and play protected films, in a film's shape, whose address names a film but no player",
    url: STORY,
    body: `<article style="width:770px;margin:0 auto"><h1>A kite</h1><iframe id="v" src="https://films.example/ev3/any?id=28640517&lang=en" style="width:770px;height:433px" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></article>`,
    links: { v: "https://films.example/ev3/any?id=28640517&lang=en" },
  },
  {
    name: "such a frame in a story, whose address names nothing by a word for it",
    url: STORY,
    body: `<article style="width:770px;margin:0 auto"><h1>A kite</h1><iframe id="v" src="https://films.example/widget/partnerplayer/3116415543/?topbar=false" style="width:770px;height:433px" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></article>`,
    links: { v: STORY },
  },
  {
    name: "a box of someone's posts that is let as much, and stands upright; and a wide map that may only fill the screen",
    url: STORY,
    body: `<article style="width:770px;margin:0 auto"><h1>A kite</h1><iframe id="box" src="https://social.example/plugins/page.php?id=5512" style="width:340px;height:500px" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe><iframe id="map" src="https://maps.example/show?id=5512" style="width:770px;height:433px" allowfullscreen></iframe></article>`,
    links: { box: "none", map: "none" },
  },
  // ---- Links to a place in a page.
  {
    name: "a story's one film over a link to its comments, each of which has a place of its own",
    url: STORY,
    body: `<article style="width:720px;margin:0 auto"><h1>A kite</h1><div>${video("film", 720, 405)}<a href="${STORY}#comments">2 comments</a></div></article><div>${[1, 2].map((i) => `<div><a href="${STORY}#comment-${i}">${i} h</a> Well flown</div>`).join("")}</div>`,
    links: { film: STORY },
  },
  {
    name: "a site that has all its pages in one, after the #",
    url: `${K}/kites-app.html`,
    body: grid(
      [1, 2, 3].map(
        (i) =>
          `<div class="card">${video("c" + i, 330, 186, "muted")}<h3><a href="#/watch/${i}">Film ${i}</a></h3></div>`,
      ),
    ),
    links: { c2: "none" },
  },
  {
    name: "a front page's film over a button to write to the site (/contact.html)",
    url: `${K}/`,
    body: `<div style="width:900px">${video("v", 900, 506)}<a href="/contact.html">Write to us</a></div>`,
    links: { v: "none" },
  },
  {
    name: "a front page's film over a link to its page (/kites/first-flight.html)",
    url: `${K}/`,
    body: `<div style="width:900px">${video("v", 900, 506)}<a href="/kites/first-flight.html">The first flight</a></div>`,
    links: { v: `${K}/kites/first-flight.html` },
  },
  // ---- Silent loops.
  {
    name: "a silent loop at the top of a front page, which links to a story",
    url: `${K}/`,
    body: `<a href="/2026/05/a-kite-over-the-bay">${video("v", "100%", 600, "muted loop")}<h2>A kite over the bay</h2></a>`,
    links: { v: [`${STORY}`, "none"] },
  },
  // ---- A maker's name above the video.
  {
    name: "a short film's page, its maker named above it",
    url: `${K}/shorts/first`,
    body: `<div style="width:460px;margin:0 auto"><div><a href="/@ann">Ann</a> <button>Follow</button></div>${video("v", 460, 800)}<div>The first flight</div></div>`,
    links: { v: `${K}/shorts/first` },
  },
  {
    name: "a post's page with words alone, and a reply's large film under the name of who wrote it",
    url: `${K}/ann/status/101`,
    body: `<div style="width:600px;margin:0 auto"><div><a href="/@ann">Ann</a><p>Who has flown one?</p></div><div><a href="/@bo">Bo</a>${video("v", 600, 750)}</div></div>`,
    links: { v: "none" },
  },
  {
    name: "a video's page whose player isn't there yet, a large film in its talk under the name of who wrote",
    url: `${K}/watch/first`,
    body: `<div style="width:960px;height:100px"></div><div style="width:960px"><div class="said"><div><a href="/@bo">Bo</a></div>${video("v", 960, 540)}</div><div class="said"><div><a href="/@cy">Cy</a></div>Well flown</div></div>`,
    links: { v: "none" },
  },
  {
    name: "a video's page, and a film in its talk under the name of who wrote",
    url: `${K}/watch/first`,
    body: `<div style="width:960px;margin:0 auto">${video("main", 960, 540)}${title}<div><div><a href="/@bo">Bo</a></div>${video("said", 420, 700)}</div></div>`,
    links: { main: `${K}/watch/first`, said: "none" },
  },
  // ---- A page moved to without a load, its markup still the last one's.
  {
    name: "moved to a video's page that has a code for a name (/w/dgF114eSgR86)",
    url: `${K}/w/aBc9fRPRipt7Zc`,
    head: `${IS_VIDEO}<meta property="og:url" content="${K}/w/aBc9fRPRipt7Zc">`,
    body: `<div style="width:960px;margin:0 auto">${video("v", 960, 540)}<h1>A boat on the lake</h1></div>`,
    links: { v: `${K}/w/dgF114eSgR86fR` },
    act: (page) => page.evaluate(() => history.pushState({}, "", "/w/dgF114eSgR86fR")),
  },
  {
    name: "moved to an album that has a code for a name",
    url: `${K}/w/aBc9fRPRipt7Zc`,
    head: `${IS_VIDEO}<meta property="og:url" content="${K}/w/aBc9fRPRipt7Zc">`,
    body: `<div style="width:960px;margin:0 auto">${video("v", 960, 540)}<h1>Boats</h1></div>`,
    links: { v: "none" },
    act: (page) => page.evaluate(() => history.pushState({}, "", "/albums/dgF114eSgR86fR")),
  },
  // ---- A film behind a picture.
  {
    name: "a video's page whose whole player is hidden behind its picture until it plays",
    url: `${K}/watch/first`,
    body: `<div style="position:relative;width:960px;height:540px"><div style="position:absolute;inset:0;opacity:0"><div>${video("v", 960, 540)}</div></div><div style="position:absolute;inset:0">${thumb(960, 540)}</div></div>${title}`,
    links: { v: `${K}/watch/first` },
  },
  {
    name: "a video's page where a picture's card lies over the hidden card of another film",
    url: `${K}/watch/first`,
    body: `<div style="position:relative;width:960px;height:540px"><div style="position:absolute;inset:0;opacity:0">${video("v", 960, 540)}<h2 style="position:absolute;top:0">A boat on the lake</h2></div><div style="position:absolute;inset:0">${thumb(960, 540)}</div></div>`,
    links: { v: "none" },
  },
  // ---- What a title or a heading belongs to.
  {
    name: "a large card that says nothing, in a row of cards that do, under a video's title before its player",
    url: `${K}/watch/first`,
    body:
      title +
      grid(
        [
          `<div class="card">${video("card", 560, 315, "muted")}<b>Second</b></div>`,
          ...[3, 4].map(
            (i) =>
              `<div class="card">${thumb(560, 315)}<b><a href="/watch/s-${i}">S ${i}</a></b></div>`,
          ),
        ],
        2,
      ),
    links: { card: "none" },
  },
  {
    name: "a film under its own heading, beside another story's words",
    url: `${K}/`,
    body: `<div style="display:flex;width:1300px"><div style="width:860px">${video("lead", 860, 484)}<h2>The lead film</h2></div><div><h3><a href="/2026/04/why-kites-have-long-tails">Tails</a></h3></div></div>`,
    links: { lead: "none" },
  },
  {
    name: "the only film on a thread's page, in a reply",
    url: `${K}/post/first`,
    body: `<main style="width:900px"><h1>First</h1><p>Words alone.</p><div><a href="/@c">C</a> <span>1h</span><div>Mine</div>${video("reply", 640, 360)}</div></main>`,
    links: { reply: "none" },
  },
  // ---- A story's own player, beside a link that isn't about it.
  {
    name: "a story's own player, over a link kept for phones and one under 'Up next'",
    url: STORY,
    css: ".phone{display:none}",
    body: `<h1>A kite over the bay</h1><div style="display:flex"><div style="width:710px">${video("main", 710, 399)}<div class="phone"><h4>Related story</h4><span>Story</span><a href="/2026/03/why-kites-have-long-tails">Why kites have long tails</a></div><div style="height:200px"><p>Ann tells of her kites.</p></div><hr><div><h4>Up next</h4><h5><a href="/2026/03/why-kites-have-long-tails">Why kites have long tails</a></h5></div></div>${side}</div>`,
    links: { main: STORY },
  },
  {
    name: "a story's own player, over one related story under a heading of its own",
    url: STORY,
    body: `<h1>A kite over the bay</h1><div style="display:flex"><div style="width:710px">${video("main", 710, 399)}<div><h4>Related story</h4><p><a href="/2026/03/why-kites-have-long-tails">Why kites have long tails</a></p></div></div>${side}</div>`,
    links: { main: [STORY, "none"] },
  },
  {
    name: "a story's own player, over a lone link to another story in no list and under no heading",
    url: STORY,
    body: `<h1>A kite over the bay</h1><div style="display:flex"><div style="width:710px">${video("main", 710, 399)}<div><div>Next</div><div><a href="/2026/03/why-kites-have-long-tails">Why kites have long tails</a></div></div></div>${side}</div>`,
    links: { main: [STORY, "none"] },
  },
  {
    name: "a story's own player in a frame that names nothing, under a card of the next film that is hidden until the end",
    url: `${K}/world/a-kite-over-the-wide-bay/62bf7e87-f697-4900-a796-5608ef2e`,
    css: ".hid{display:none}",
    body: `<h1>A kite over the bay</h1><div style="display:flex"><div style="width:660px"><div style="position:relative"><iframe id="main" src="https://play.example/player/xk7.html?" allowfullscreen allow="fullscreen; picture-in-picture" style="width:660px;height:371px"></iframe><div class="hid" style="position:absolute;inset:0"><p>Next film</p><div><figure><a href="/world/the-empty-halls-of-the-old-hotel/05013bb5-15c4-43a6-a6ad-72bb5bda">${thumb(300, 169)}</a></figure><span>The empty halls</span></div></div></div><p>2 May</p></div>${side}</div>`,
    links: { main: `${K}/world/a-kite-over-the-wide-bay/62bf7e87-f697-4900-a796-5608ef2e` },
  },
  {
    name: "a story's own player, over a row of subjects, one of them with a name as long as a story's",
    url: `${K}/library/record/2000974011/a-kite-over-the-bay`,
    body: `<div style="width:923px">${video("main", 923, 519)}<div style="height:180px"><h2>A kite over the bay</h2><p>Ann tells of her kites.</p><div>${["wind", "the-long-race-over-the-northern-bay", "ann", "bays"].map((x) => `<a class="chip" href="/subject/${x}">#${x}</a>`).join("")}</div></div></div>`,
    links: { main: [`${K}/library/record/2000974011/a-kite-over-the-bay`, "none"] },
  },
  {
    name: "a story's own player over a lone link to another story, the page's title in a lower heading",
    url: STORY,
    body: `<div style="width:710px">${video("main", 710, 399)}<div><a href="/2026/03/why-kites-have-long-tails">Why kites have long tails</a></div><section><h2>The page as it is called</h2></section></div>`,
    head: `<script>document.title = "The page as it is called - Kites"</script>`,
    links: { main: [STORY, "none"] },
  },
  {
    name: "a story's own player with a button that is a link (href=#), in one of two panels as large as each other under the title",
    url: STORY,
    body: `<h1>A kite over the bay</h1><div class="panel" style="width:860px;height:540px">${video("main", 860, 484)}<div><a href="#">Make a clip</a></div></div><div class="panel" style="width:860px;height:560px"><p>Ann flies one <a href="/ann">here</a></p></div>`,
    links: { main: STORY },
  },
  {
    name: "a small player of a story's column, with a button to the page that is a link (href=#), beside the story's own in a frame",
    url: `${K}/video/1048541/a-kite-over-the-bay`,
    body: `<article><h1>A kite over the bay</h1><iframe id="main" src="https://play.example/embed/vCy4Zg" style="width:600px;height:338px"></iframe><div style="display:flex"><div style="width:800px;height:900px"></div><div style="width:300px"><div>${video("small", 300, 169)}<a href="#" style="display:block">Go to page</a></div><h2>Most read</h2><ol><li><a href="/tech/1063999/a-long-story-of-tails">Tails</a></li></ol></div></div></article>`,
    links: { main: "https://play.example/embed/vCy4Zg", small: "none" },
  },
];
