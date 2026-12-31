// What a client takes as a link in copied text: what a user copies from an
// address bar or a chat, with or without its scheme.
import { expect, it } from "vitest";
import { copiedLinks, linksFoundIn, linksIn, typedLink } from "../src/links.ts";

// Hand-written, modeled on Firefox's bookmarks export (Netscape bookmark
// file format, with its ICON_URI attributes), a CSV of links in either
// separator and Markdown notes.
it.each([
  {
    of: "a browser's bookmarks export",
    text: `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><A HREF="https://www.youtube.com/watch?v=a1&amp;list=PL1" ADD_DATE="1" ICON_URI="https://www.youtube.com/s/desktop/1a2b/img/favicon_32x32.png">Synth basics</A>
  <DT><A HREF="https://example.org/page/17">A page</A>
  <DT><A HREF="https://www.youtube.com/watch?v=a1&amp;list=PL1">Again</A>
</DL>`,
    found: ["https://www.youtube.com/watch?v=a1&list=PL1", "https://example.org/page/17"],
  },
  {
    of: "a CSV",
    text: "title,link\nOne,https://youtu.be/a1,https://bandcamp.com/x\n",
    found: ["https://youtu.be/a1", "https://bandcamp.com/x"],
  },
  {
    of: "a CSV with semicolons",
    text: "title;link\nOne;https://youtu.be/a1;https://bandcamp.com/x\n",
    found: ["https://youtu.be/a1", "https://bandcamp.com/x"],
  },
  {
    of: "Markdown notes",
    text: "- [the talk](https://www.youtube.com/watch?v=abc) (also https://youtu.be/a1).\n- \u201chttps://youtu.be/b2\u201d, [https://youtu.be/c3]\n- https://en.wikipedia.org/wiki/Foo_(bar)\n- Link: https://youtu.be/d4: watch",
    found: [
      "https://www.youtube.com/watch?v=abc",
      "https://youtu.be/a1",
      "https://youtu.be/b2",
      "https://youtu.be/c3",
      "https://en.wikipedia.org/wiki/Foo_(bar)",
      "https://youtu.be/d4",
    ],
  },
  {
    of: "a note with a link written as HTML among plain ones",
    text: 'https://youtu.be/a1\n<a href="https://bandcamp.com/x" data-src="https://img.example/t.jpg">x</a>\nhttps://youtu.be/c3',
    found: ["https://bandcamp.com/x", "https://youtu.be/a1", "https://youtu.be/c3"],
  },
  {
    of: "a note with Markdown autolinks and a < beside one HTML link",
    text: 'a < b https://youtu.be/lt2\n- <https://youtu.be/auto1>\n- <a href="https://bandcamp.com/z">z</a>\n- <https://youtu.be/auto2>',
    found: [
      "https://bandcamp.com/z",
      "https://youtu.be/lt2",
      "https://youtu.be/auto1",
      "https://youtu.be/auto2",
    ],
  },
  {
    of: "a saved page, its scripts and styles left out",
    text: '<html><head><style>body{background:url(https://cdn.example/bg.png)}</style><script>var c={"embed":"https://www.youtube.com/watch?v=SCRIPTONLY"}</script></head><link rel="preconnect" href="https://fonts.gstatic.com"><body><img src="https://img.example/t.jpg"><iframe src="https://www.youtube.com/embed/e5"></iframe><a href="https://youtu.be/a1">a</a> see https://youtu.be/b2&nbsp;now &lt;https://youtu.be/c3&gt;</body></html>',
    found: [
      "https://www.youtube.com/embed/e5",
      "https://youtu.be/a1",
      "https://youtu.be/b2",
      "https://youtu.be/c3",
    ],
  },
  {
    of: "a text with an entity that names no character",
    text: "x &#99999999; https://youtu.be/a1&#x26;b=2",
    found: ["https://youtu.be/a1&b=2"],
  },
  {
    of: "notes",
    text: "Notes from Tuesday, St.Louis/MO:\n- youtu.be/a1 (the long one)\n- magnet:?xt=urn:btih:c12f, then www.site.com/b.",
    found: ["https://youtu.be/a1", "magnet:?xt=urn:btih:c12f", "https://www.site.com/b"],
  },
  {
    of: "links joined by commas, semicolons or |, bare or in quotes",
    text: "https://a.test/1,https://b.test/2;https://c.test/3|https://d.test/4,www.e.test/5\n['https://f.test/6','https://g.test/7', \"https://h.test/8\"]\n| https://i.test/9|Its title |",
    found: [
      "https://a.test/1",
      "https://b.test/2",
      "https://c.test/3",
      "https://d.test/4",
      "https://www.e.test/5",
      "https://f.test/6",
      "https://g.test/7",
      "https://h.test/8",
      "https://i.test/9",
    ],
  },
  {
    of: "a chat, with <\u2026>, bold and a link shown as its own words",
    text: "<https://youtu.be/a1> **https://youtu.be/b2**, [https://youtu.be/c3](https://youtu.be/c3) [watch https://youtu.be/d4](https://youtu.be/d4) link:https://youtu.be/e5",
    found: [
      "https://youtu.be/a1",
      "https://youtu.be/b2",
      "https://youtu.be/c3",
      "https://youtu.be/d4",
      "https://youtu.be/e5",
    ],
  },
  {
    of: "YouTube links whose ids a mark or a | after them never belongs to",
    text: "https://www.youtube.com/watch?v=dFx7mAdeUpZ!!\n(https://www.youtube.com/watch?v=aaaaaaaaaaa?)\nhttps://www.youtube.com/watch?v=bbbbbbbbbbb|Intro\nyoutu.be/a1|youtu.be/b2\nhttps://www.youtube.com/results?search_query=why?",
    found: [
      "https://www.youtube.com/watch?v=dFx7mAdeUpZ",
      "https://www.youtube.com/watch?v=aaaaaaaaaaa",
      "https://www.youtube.com/watch?v=bbbbbbbbbbb",
      "https://youtu.be/a1",
      "https://youtu.be/b2",
      "https://www.youtube.com/results?search_query=why?",
    ],
  },
  {
    of: "a bracket opened on the line before, and one around a link in quotes that holds its own",
    text: '(see\nhttps://a.test/1)\n(see "https://b.test/2)%20Intro.mp4" now)',
    found: ["https://a.test/1", "https://b.test/2)%20Intro.mp4"],
  },
  {
    of: "Slack's links with a title and a forum's heading",
    text: "<https://a.test/1|My talk> [h1]https://b.test/2[/h1]",
    found: ["https://a.test/1", "https://b.test/2"],
  },
  {
    of: "brackets around words and a link, whatever follows them",
    text: "\u00ab(\u0434\u0438\u0432. https://a.test/1)\u00bb (see https://b.test/2)[2] [Fig https://c.test/3][ref] [x https://d.test/4](/rel) (or https://e.test/5 and https://f.test/6)\u2014so [url]https://g.test/7[/url] [url=https://h.test/8]it[/url] \u7247\uff08\u898b https://i.test/9\uff09\u548c\u300chttps://j.test/10\u300d",
    found: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `https://${"abcdefghij"[n - 1]}.test/${n}`),
  },
  {
    of: "sentences, whose marks and 's aren't the link's",
    text: "Can you get https://www.youtube.com/watch?v=dFx7mAdeUpZ? Or https://b.test/2's intro! (https://vimeo.com/search?q=cats)?",
    found: [
      "https://www.youtube.com/watch?v=dFx7mAdeUpZ",
      "https://b.test/2",
      "https://vimeo.com/search?q=cats",
    ],
  },
])("finds every link in $of once, in order, wherever it sits", ({ text, found }) => {
  expect(linksFoundIn(text)).toEqual(found);
});

// The paste says a repeat is the same as the link before it, so its reader
// drops none.
it.each([
  [
    "https://a.test/1\nhttps://b.test/2\nhttps://a.test/1",
    ["https://a.test/1", "https://b.test/2", "https://a.test/1"],
  ],
  ["<https://a.test/1>, <https://a.test/1>", ["https://a.test/1", "https://a.test/1"]],
])("a paste of %j, and a copy of it, holds each link as often as it does: %j", (text, links) => {
  expect(linksIn(text)).toEqual(links);
  expect(copiedLinks(text)).toEqual(links);
  expect(linksFoundIn(text)).toEqual([...new Set(links)]);
});

it.each([
  ["[https://a.test/1](https://a.test/1)", ["https://a.test/1"]],
  ["[**https://a.test/1**](<https://a.test/1>)", ["https://a.test/1"]],
  ["[url=https://a.test/1]https://a.test/1[/url]", ["https://a.test/1"]],
  ['<a href="https://a.test/1">https://a.test/1</a>', ["https://a.test/1"]],
  ["[https://a.test/1](https://b.test/2)", ["https://a.test/1", "https://b.test/2"]],
])("a paste of %j, a link shown as an address, holds %j", (text, links) => {
  expect(linksIn(text)).toEqual(links);
});

// Links that hold what also parts links from text: the first ones are test
// links of yt-dlp's extractors (tvn24, LBRY, Last.fm, a film site, Teamcoco,
// Yandex and, below, 20min), Last.fm's and the film site's with made-up names
// and the same punctuation, the rest hand-written.
it.each([
  "http://fakty.tvn24.pl/ogladaj-online,60/53-konferencja-bezpieczenstwa-w-monachium,716431.html",
  "https://lbry.tv/@lacajadepandora:a/TRUMP-EST%C3%81-BIEN-PUESTO-con-Pilar-Baselga,-Carlos-Senra,-Luis-Palacios-(720p_30fps_H264-192kbit_AAC):1",
  "https://www.last.fm/music/Ozira/(Who%27s+the+Baker)+Evening+Bread%3F",
  "http://www.films.test/videos/[LEMON][ABCD-123]-Paper-Boat-Harbour-25826.html",
  "http://teamcoco.com/video/full-episode?playlist=x;eyJ0eXBlIjoidGFnIiwiaWQiOjl9",
  "https://yandex.ru/video/preview/?text=Le%20Bon%20Et%20Les%20MC)chants&path=wizard",
  "https://cdn.test/John's-video.mp4",
  "https://cdn.test/course/1)%20Intro.mp4",
  "https://cdn.test/a).mp4",
  "https://a.test/v?x=a)&b=2",
  "https://cdn.test/a),b.mp4",
  "https://a.test/v?token=abc!",
  "https://web.archive.org/web/2006/http://www.youtube.com:80/watch.php?v=a1",
])("keeps %s whole alone, in <\u2026>, in quotes and before the next line's link", (link) => {
  for (const text of [link, `<${link}>`, `"${link}"`, `${link}\nhttps://b.test/2`])
    expect(linksIn(text)).toEqual(text.endsWith("/2") ? [link, "https://b.test/2"] : [link]);
});

it.each([
  "http://www.20min.ch/videoplayer/videoplayer.html?params=client@twentyDE|videoId@523629",
  "https://cdn.test/files/a|b.mp4",
])("keeps %s, which holds a |, whole alone and in quotes", (link) => {
  for (const text of [link, `see "${link}" now`]) expect(linksIn(text)).toEqual([link]);
});

// What the clipboard watch offers: a copy that is only links.
it.each([
  ["<https://youtu.be/a1>", ["https://youtu.be/a1"]],
  ["https://youtu.be/a1, https://youtu.be/b2", ["https://youtu.be/a1", "https://youtu.be/b2"]],
  ["[the talk](https://youtu.be/a1)", []],
  ["hunter2 https://youtu.be/a1", []],
  ['<a href="https://youtu.be/a1" title="hunter2"><img></a>', []],
])("a copy of %j is only links, or offers none: %j", (text, links) => {
  expect(copiedLinks(text)).toEqual(links);
});

// A command's argument, as the add bar reads the same text.
it.each([
  ["www.youtube.com/watch?v=a1", "https://www.youtube.com/watch?v=a1"],
  ["www.com", "https://www.com"],
  // Typed, an address keeps its last character, as one with its scheme does.
  ["en.wikipedia.org/wiki/Apple_Inc.", "https://en.wikipedia.org/wiki/Apple_Inc."],
  // A host's port is no scheme; a host in any script is a host, its
  // letters' marks included, and a dotted word in one is a word.
  ["site.test:8080/v", "https://site.test:8080/v"],
  ["пример.com/a", "https://пример.com/a"],
  ["новини.укр/відео", "https://новини.укр/відео"],
  ["उदाहरण.भारत/x", "https://उदाहरण.भारत/x"],
  ["ตัวอย่าง.ไทย/x", "https://ตัวอย่าง.ไทย/x"],
  ["nas.local/video.mp4", "https://nas.local/video.mp4"],
  ["wiki.intranet/x", "https://wiki.intranet/x"],
  // A port says it is an address, whatever its host ends in.
  ["nas.office:8080/v", "https://nas.office:8080/v"],
  // Text with a dot and a slash is no link unless its host ends in a domain there is.
  ["St.Louis/MO", undefined],
  ["вул.Шевченка/5", undefined],
  ["My.Videos/clip.mp4", undefined],
  // Nor is an address with a port no computer has.
  ["site.test:65535/x", "https://site.test:65535/x"],
  ["site.test:65536/x", undefined],
  ["www.site.com:99999", undefined],
  ["приклад.укр", undefined],
  ["site.test:8080", undefined],
  ["http://site.test/a", "http://site.test/a"],
  ["magnet:?xt=urn:btih:abc", "magnet:?xt=urn:btih:abc"],
  // One argument is one link, whatever it holds.
  ["site.test/a,www.site.test/b", "https://site.test/a,www.site.test/b"],
  ["<www.site.test/a>", undefined],
  ["youtube/a1", undefined],
  ["node.js", undefined],
  ["see www.youtube.com/watch?v=a1", undefined],
])("a word typed as %j is the link %j", (word, link) => {
  expect(typedLink(word)).toBe(link);
});
