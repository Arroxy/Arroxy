// What a client takes as a link in copied text: what a user copies from an
// address bar or a chat, with or without its scheme.
import { expect, it } from "vitest";
import { copiedLinks, linksFoundIn, linksIn } from "../src/links.ts";

it("takes links with or without https://, and magnet links, and leaves plain words, bare hosts and file paths", () => {
  expect(
    linksIn(
      "see HTTPS://youtu.be/a1 and www.youtube.com/watch?v=b2 or youtube.com/@chan, WWW.site.com, e.g. this. done " +
        "magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a node.js /Users/me/a.torrent C:\\a.mp4",
    ),
  ).toEqual([
    "HTTPS://youtu.be/a1",
    "https://www.youtube.com/watch?v=b2",
    "https://youtube.com/@chan",
    "https://WWW.site.com",
    "magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a",
  ]);
});

it.each([
  { copied: "https://youtu.be/a1", offers: ["https://youtu.be/a1"] },
  {
    copied: " youtu.be/a1\nwww.site.com/b \n",
    offers: ["https://youtu.be/a1", "https://www.site.com/b"],
  },
  { copied: "watch this https://youtu.be/a1", offers: [] },
  { copied: "https://youtu.be/a1\nhunter2", offers: [] },
])(
  "the clipboard watch offers a copy only when it is nothing but links ($copied)",
  ({ copied, offers }) => {
    expect(copiedLinks(copied)).toEqual(offers);
  },
);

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
    text: "Notes from Tuesday:\n- youtu.be/a1 (the long one)\n- magnet:?xt=urn:btih:c12f, then www.site.com/b.",
    found: ["https://youtu.be/a1", "magnet:?xt=urn:btih:c12f", "https://www.site.com/b"],
  },
])("finds every link in $of once, in order, wherever it sits", ({ text, found }) => {
  expect(linksFoundIn(text)).toEqual(found);
});
