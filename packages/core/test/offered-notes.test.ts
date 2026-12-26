// What an offered release brings, read from GitHub's list of releases
// (offered-notes.ts).

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { offeredIn, releasesBeside } from "../src/offered-notes.ts";

// Captured on 2026-12-26 with
// `curl https://github.com/Arroxy/Arroxy/releases.atom`, cut after its first
// entry, the page of Arroxy 1.2.1.
const captured = fs.readFileSync(
  path.join(import.meta.dirname, "captured", "github-releases.atom"),
  "utf8",
);

it("a release's page comes out as its What's new and what follows, line by line, with no downloads, no list of commits and no paragraph that only leads to another release", () => {
  const lines = offeredIn(captured, "1.2.1") ?? [];
  expect(lines[0]).toEqual({
    kind: "paragraph",
    text: "A small update to 1.2.0 with security fixes. We recommend it to everyone.",
  });
  expect(lines[2]).toEqual({
    kind: "point",
    lead: "More care with files:",
    text: "Arroxy is stricter about which files it opens and converts, and a file that could start something on your computer gets .download at the end of its name",
  });
  expect(lines.map((l) => l.lead ?? l.text.slice(0, 20))).toEqual([
    "A small update to 1.",
    "A safer Explore:",
    "More care with files:",
    "Agents ask you:",
    "Download folder:",
    "Explore:",
    "Fixed",
    "On Windows, commands",
    "On Linux, Open shows",
    "Your proxy's sign-in",
    "Behind a SOCKS5 prox",
  ]);
  expect(offeredIn(captured, "1.2.0")).toBeUndefined();
});

// A page as GitHub's list holds it, from its HTML.
const of = (html: string) =>
  offeredIn(
    `<entry><link href="https://x.test/releases/tag/v1.0.0"/><content type="html">${html.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</content></entry>`,
    "1.0.0",
  );

it("a page brings plain words within a size, whatever its markup holds", () => {
  expect(
    of(
      '<h2>What’s new</h2><p>One <a href="javascript:alert(1)">two</a> <img src=x onerror=alert(1)>&lt;b&gt;three\u001b[31m</p>',
    ),
  ).toEqual([{ kind: "paragraph", text: "One two <b>three [31m" }]);
  expect(of("<p>No such heading</p>")).toBeUndefined();
  const long = of(`<h2>What's new</h2>${"<p>a line of words</p>".repeat(100_000)}`) ?? [];
  expect(JSON.stringify(long).length).toBeLessThan(100_000);
  expect(long.length).toBeGreaterThan(100);
});

it("a page a maintainer words or orders another way still tells its news, and none of its downloads", () => {
  const link = (text: string) => `<a href="https://x.test/releases/tag/v0.9.0">${text}</a>`;
  const news = [{ kind: "paragraph", text: "News." }];
  for (const html of [
    "<h2>🎉 What's new in 1.0.0</h2><p>News.</p>",
    "<h2>Download</h2><details><summary>All</summary><p>A file</p></details><h2>What's new</h2><p>News.</p>",
    "<h2>What's new</h2><p>News.</p><h2>Download</h2><p>A file</p>",
    `<h2>What's new</h2><p>News.</p><p>New to 1.0? ${link("What 0.9.0 brought")}</p>`,
  ])
    expect([html, of(html)]).toEqual([html, news]);
  expect(
    of(
      `<h2>What's new</h2><p>Your settings move to a new folder at the first start, as ${link("0.9.0")} told</p><ul><li><strong>Explore</strong>: faster</li><li><strong>Subtitles</strong> .srt files</li></ul><h3>Downloads</h3><p>A list.</p><h3>What's new for agents</h3><p>Forms.</p>`,
    ),
  ).toEqual([
    {
      kind: "paragraph",
      text: "Your settings move to a new folder at the first start, as 0.9.0 told",
    },
    { kind: "point", lead: "Explore:", text: "faster" },
    { kind: "point", lead: "Subtitles", text: ".srt files" },
    { kind: "heading", text: "Downloads" },
    { kind: "paragraph", text: "A list." },
    { kind: "heading", text: "What's new for agents" },
    { kind: "paragraph", text: "Forms." },
  ]);
});

it("reads the list of the repository whose latest release the feed is, else the one beside the feed", () => {
  expect(releasesBeside("https://github.com/Arroxy/arroxy/releases/latest/download/")).toBe(
    "https://github.com/Arroxy/arroxy/releases.atom",
  );
  expect(releasesBeside("https://dl.example/arroxy/")).toBe(
    "https://dl.example/arroxy/releases.atom",
  );
});
