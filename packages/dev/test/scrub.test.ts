import { expect, it } from "vitest";
import { scrubLine } from "../src/scrub.ts";

// A format's `cookies` as yt-dlp 2026.11.23 writes them
// (YoutubeDL._calc_headers): each cookie's `name=value`, a `;` in a value
// quoted as `\073`, then its attributes in a fixed order.  Hand-written,
// with cookies named as attributes are and with a space, which Python's
// cookie jar takes.
it("keeps which formats carry cookies and each cookie's name and attributes, never a value or a header yt-dlp would send", () => {
  const sent = [
    "tt_chain_token=AbC1dEf2==; Domain=.tiktok.com; Path=/; Secure; Expires=1797465600",
    'msToken="a\\073b"; Domain=.tiktok.com; Path=/',
    "my token=SECRET1; Domain=.tiktok.com; Path=/",
    "version=SECRET2; Domain=.tiktok.com; Path=/; Version=1",
    "expires=SECRET3; Path=/",
  ].join("; ");
  const line = JSON.stringify({
    id: "1",
    cookies: { odd: "not-a-string-value" },
    formats: [
      {
        format_id: "bytevc1_540p",
        url: "https://v16-webapp-prime.tiktok.com/video/tos/x/?expire=1797465600",
        cookies: sent,
        http_headers: { "User-Agent": "Mozilla/5.0", Cookie: "sid=signed-in-value" },
      },
      { format_id: "audio", url: "https://sf16.tiktokcdn.com/a.mp3" },
    ],
  });
  const scrubbed = JSON.parse(scrubLine(line)) as {
    cookies?: unknown;
    formats: Array<{ cookies?: string; http_headers?: unknown }>;
  };
  expect(scrubbed.formats.map((f) => f.cookies)).toEqual([
    [
      "tt_chain_token=REDACTED; Domain=.tiktok.com; Path=/; Secure; Expires=1797465600",
      "msToken=REDACTED; Domain=.tiktok.com; Path=/",
      "my token=REDACTED; Domain=.tiktok.com; Path=/",
      "version=REDACTED; Domain=.tiktok.com; Path=/; Version=1",
      "expires=REDACTED; Path=/",
    ].join("; "),
    undefined,
  ]);
  expect(scrubbed.formats.some((f) => "http_headers" in f)).toBe(false);
  // A `cookies` that isn't yt-dlp's string can't be read by its layout, so it goes.
  expect(scrubbed).not.toHaveProperty("cookies");
  expect(scrubLine(line)).not.toMatch(/AbC1dEf2|073b|SECRET|signed-in-value|not-a-string-value/);
});
