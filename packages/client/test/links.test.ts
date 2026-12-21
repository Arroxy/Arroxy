// What a client takes as a link in copied text: what a user copies from an
// address bar or a chat, with or without its scheme.
import { expect, it } from "vitest";
import { linksFoundIn, typedLink } from "../src/links.ts";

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

// A command's argument, as the add bar reads the same text.
it.each([
  ["www.youtube.com/watch?v=a1", "https://www.youtube.com/watch?v=a1"],
  // Typed, an address keeps its last character, as one with its scheme does.
  ["en.wikipedia.org/wiki/Apple_Inc.", "https://en.wikipedia.org/wiki/Apple_Inc."],
  // A host's port is no scheme; a host in any script is a host, its
  // letters' marks included, and a dotted word in one is a word.
  ["site.test:8080/v", "https://site.test:8080/v"],
  ["пример.com/a", "https://пример.com/a"],
  ["новини.укр/відео", "https://новини.укр/відео"],
  ["उदाहरण.भारत/x", "https://उदाहरण.भारत/x"],
  ["ตัวอย่าง.ไทย/x", "https://ตัวอย่าง.ไทย/x"],
  ["приклад.укр", undefined],
  ["site.test:8080", undefined],
  ["http://site.test/a", "http://site.test/a"],
  ["magnet:?xt=urn:btih:abc", "magnet:?xt=urn:btih:abc"],
  ["youtube/a1", undefined],
  ["node.js", undefined],
  ["see www.youtube.com/watch?v=a1", undefined],
])("a word typed as %j is the link %j", (word, link) => {
  expect(typedLink(word)).toBe(link);
});
