// Which video a right-click means, on hand-written pages.  A box's place stands
// in its `data-at` (left top width height), as no page is laid out here, and a
// video's file in its `data-src`.  Which link each video has: `own.test.ts`.

import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { makeLinks } from "../src/page/links.ts";
import { site } from "../src/site.ts";

const page = (url: string, body: string, head = "") => {
  const { window } = new JSDOM(`<!doctype html><title>The page</title>${head}<body>${body}`, {
    url,
  });
  window.Element.prototype.getBoundingClientRect = function (this: Element) {
    const at = this.closest("[data-at]")?.getAttribute("data-at") ?? "0 0 0 0";
    const [left = 0, top = 0, width = 0, height = 0] = at.split(" ").map(Number);
    return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect;
  };
  Object.defineProperty(window.HTMLMediaElement.prototype, "currentSrc", {
    get(this: HTMLElement) {
      return this.dataset["src"] ?? "";
    },
  });
  return makeLinks(window.document, site);
};
const video = (id: string, at: string) => `<video id="${id}" poster="p" data-at="${at}"></video>`;
const FEED = "https://kites.example/";

const blob = (n: number) => `blob:https://kites.example/${n}`;
const POSTS = ["one", "two"]
  .map(
    (
      x,
      i,
    ) => `<article data-at="0 ${i * 600} 600 560"><a href="/ann/status/${i + 1}"><time>1h</time></a>
      <video id="${x}" data-src="${blob(i + 1)}" data-at="0 ${i * 600 + 60} 600 340"></video></article>`,
  )
  .join("");
const player = (v: string, at: string) =>
  `<iframe src="https://player.example/embed/player?v=${v}" data-at="${at}"></iframe>`;
const PLAYERS = player("A", "700 0 600 340") + player("B", "700 400 280 150");
const framed = (v: string) => ({ frame: `https://player.example/embed/player?v=${v}` });
const AT_ONE = { x: 300, y: 100 };
it.each([
  {
    name: "a post's video",
    body: POSTS,
    click: { x: 300, y: 700 },
    by: { src: blob(2) },
    link: "https://kites.example/ann/status/2",
  },
  {
    name: "a post's video, after a click on another's that the page heard",
    body: POSTS,
    click: AT_ONE,
    by: { src: blob(2) },
    link: "none",
  },
  {
    name: "one of two videos, by the file the browser names",
    body: POSTS,
    click: undefined,
    by: { src: blob(2) },
    link: "https://kites.example/ann/status/2",
  },
  {
    name: "one of two videos, of which the browser names no file",
    body: POSTS,
    click: AT_ONE,
    by: {},
    link: "none",
  },
  {
    name: "a post's video, of which the browser names no file, as the last thing done on the page",
    body: POSTS,
    click: { x: 300, y: 700, isLast: true },
    by: {},
    link: "https://kites.example/ann/status/2",
  },
  {
    name: "a video whose file a browser would have named, which it didn't",
    body: POSTS.replace(blob(1), "https://kites.example/one.mp4"),
    click: { ...AT_ONE, isLast: true },
    by: {},
    link: "none",
  },
  {
    name: "another site's player, after a post's video",
    body: POSTS + PLAYERS,
    click: AT_ONE,
    by: framed("A"),
    link: "https://player.example/embed/player?v=A",
  },
  {
    name: "a small player beside a large one of the same site",
    body: PLAYERS,
    click: undefined,
    by: framed("B"),
    link: "https://player.example/embed/player?v=B",
  },
  {
    name: "one of two players, which has gone on to another video",
    body: PLAYERS,
    click: undefined,
    by: framed("C"),
    link: "none",
  },
  {
    name: "the only player, which has gone on to another video",
    body: player("A", "700 0 600 340"),
    click: undefined,
    by: framed("C"),
    link: "https://player.example/embed/player?v=C",
  },
  {
    name: "a frame that is no player of the page's",
    body: POSTS + PLAYERS,
    click: AT_ONE,
    by: { frame: "https://adverts.example/spot" },
    link: "none",
  },
  {
    name: "a front page's one video",
    body: video("v", "0 0 900 500"),
    click: undefined,
    by: {},
    link: "none",
  },
])("a right-click on a video means that video or none: $name", ({ body, click, by, link }) => {
  const its = page(FEED, body).clicked(by, click && { el: undefined, ...click });
  expect("thing" in its ? its.thing.link : "none").toBe(link);
});

const card = (n: number, link: string) =>
  `<div data-at="0 ${n * 400} 500 380"><a href="/watch/${n}"><video id="v${n}" poster="p" data-at="0 ${n * 400} 500 280"></video></a>${link}</div>`;
it.each([
  {
    name: "its link's words, and not its marks or what its controls say",
    body: [0, 1]
      .map((n) =>
        card(
          n,
          `<a href="/watch/${n}" aria-label="Play video" title="Add text"><span>6.06K LIVE</span></a><a href="/watch/${n}">Kite number ${n}<button>Upvote 12</button></a><a href="/watch/${n}/comments">Show the comments</a>`,
        ),
      )
      .join(""),
    title: "Kite number 0",
  },
  {
    name: "its heading, though a link beside it says more",
    body: card(
      0,
      `<h3><a href="/watch/0">A kite</a></h3><a href="/watch/0">See what others have made of it</a>`,
    ),
    title: "A kite",
  },
  {
    name: "its address, and never the title of a page of many, where its links say only what a press does",
    body: [0, 1].map((n) => card(n, `<a href="/watch/${n}">Play video</a>`)).join(""),
    title: "kites.example/watch/0",
  },
  {
    name: "a frame's own title, less the player's name",
    body: `<article data-at="0 0 900 900"><h2>Ten kites</h2><iframe id="v0" title="Kites video player - A kite over the bay" src="https://player.example/embed/kite-9" data-at="0 0 700 400"></iframe></article>`,
    title: "A kite over the bay",
  },
  {
    name: "the characters its site wrote as code, as text",
    body: card(
      0,
      `<a href="/watch/0">The Year&amp;#39;s &amp;lt;b&amp;gt;kites&amp;lt;/b&amp;gt; &amp;amp; C&amp;apos;mon &amp;#x2019; &amp;#8238;</a>`,
    ),
    title: "The Year's <b>kites</b> & C'mon \u2019 &#8238;",
  },
  {
    name: "the post's words, where a frame's title is only the player's name",
    body: `<article data-at="0 0 900 900"><h2>Ten kites</h2><iframe id="v0" title="Kites video player" src="https://player.example/embed/kite-9" data-at="0 0 700 400"></iframe></article>`,
    title: "Ten kites",
  },
])("a video is called by $name", ({ body, title }) => {
  const links = page(FEED, body);
  const all = links.players();
  expect(links.thingOf(all.find((p) => p.id === "v0")!)?.title).toBe(title);
});
