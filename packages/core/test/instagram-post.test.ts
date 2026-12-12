// An Instagram post of pictures is the same item with the same parts whichever
// downloader read it: gallery-dl signed in, or yt-dlp signed out, which reads
// it when gallery-dl is refused (ARCHITECTURE.md, Engines, "The resolver inside
// Sites"), so a user who adds the post before and after signing in gets one item
// (docs/adr/0010-items-keyed-by-site-id.md), not two.

import * as fs from "node:fs";
import { expect, it } from "@effect/vitest";
import { offerOf } from "@arroxy/engine-gallerydl/gallerydl";
import { instagramPictures } from "@arroxy/engine-ytdlp/ytdlp";
import { siteRules } from "../src/sites.ts";

const captured = (file: string) =>
  JSON.parse(fs.readFileSync(new URL(file, import.meta.url), "utf8")) as {
    readonly command: ReadonlyArray<string>;
    readonly stdout: ReadonlyArray<string>;
  };

it("an Instagram post of pictures has the same item key and parts read by gallery-dl signed in and by yt-dlp signed out", () => {
  // yt-dlp's real signed-out read of a post of 20 pictures (4 kept).
  const out = captured("../../engine-ytdlp/test/captured/instagram-post-signed-out.json");
  const link = out.command.at(-1)!;
  const info = JSON.parse(out.stdout[0]!);
  const signedOut = instagramPictures(info, link)!;
  // gallery-dl's signed-in read: hand-written from its real capture of a
  // carousel (the pictures of test/captured/instagram-carousel.json, its
  // videos left out), given this post's shortcode and the same four pictures.
  const carousel = captured("../../engine-gallerydl/test/captured/instagram-carousel.json");
  const messages = carousel.stdout
    .map((l) => JSON.parse(l) as [number, ...Array<unknown>])
    .filter((m) => m[0] === 2 || (typeof m[1] === "string" && !m[1].startsWith("ytdl:")))
    .slice(0, 5)
    .map((m) => {
      const kwdict = m.at(-1) as { [k: string]: unknown };
      const own = { ...kwdict, post_shortcode: info.id, count: 4 };
      return m[0] === 2 ? { type: 2, kwdict: own } : { type: 3, url: m[1] as string, kwdict: own };
    });
  const signedIn = offerOf(link, messages).offer;

  const rules = siteRules({ fixture: false });
  const key = (offerLink: string) => {
    const r = rules.recognize(offerLink);
    return r._tag === "link" ? { site: r.site, item: r.item } : undefined;
  };
  expect(key(signedOut.link)).toEqual({
    site: "instagram",
    item: { site: "instagram", id: info.id },
  });
  expect(key(signedOut.link)).toEqual(key(signedIn.link));
  expect(signedOut.list).toBeUndefined();
  expect(signedIn.list).toBeUndefined();
  expect(signedOut.parts).toEqual(signedIn.parts);
  expect(signedOut.formats.map((f) => [f.id, f.carries, f.container])).toEqual(
    signedIn.formats.map((f) => [f.id, f.carries, f.container]),
  );
  expect(signedOut.outputs).toEqual(signedIn.outputs.filter((o) => o !== "description"));
});
