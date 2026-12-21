import { describe, expect, it } from "vitest";
import { type DevCookies, release, type Secret, secretsFor } from "./probe.ts";

// A hand-written cookies.txt in the Netscape format curl and yt-dlp read:
// domain, subdomains, path, secure, expiry, name, value, tab-separated; a
// line starting `#HttpOnly_` is an HttpOnly cookie, any other `#` line a
// comment.  Values modeled on YouTube's sign-in cookies.
const COOKIES = [
  "# Netscape HTTP Cookie File",
  ".youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tq3Zx9LmP0aB7cD2eF/AhIjKlMnOpQrStU",
  "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-3PSID\tg.a000Hx7Yz+Kq==Qw/9",
  '.youtube.com\tTRUE\t/\tFALSE\t1893456000\tLOGIN_INFO\t"AFmmF2swRQIhAJ"',
  ".youtube.com\tTRUE\t/\tFALSE\t1893456000\tPREF\ten",
  ".youtube.com\tTRUE\t/\tTRUE\t1893456000\tVISITOR_PRIVACY_METADATA\tCgJVUxIEGgAgOQ%3D%3D",
  ".youtube.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-ROLLOUT_TOKEN\ttok~en~value~~~1",
].join("\n");
const EXIT = "198.51.100.77";
const EXIT6 = "2001:db8:5::77";
const found = (text: string): DevCookies => ({ _tag: "cookies", text });
const secrets = (cookies = COOKIES): ReadonlyArray<Secret> => {
  const got = secretsFor(["youtube"], [EXIT, EXIT6], () => found(cookies));
  if (got._tag !== "secrets") throw new Error(got.reason);
  return got.secrets;
};
const bytes = (text: string) => new TextEncoder().encode(text);
const out = (text: string, s = secrets()) => release({ out: bytes(text), err: bytes("") }, s);

describe("release", () => {
  it("lets a run's output out without signed links or the cookies yt-dlp would send, the rest as printed", () => {
    const rows: ReadonlyArray<readonly [out: string, leaves: string]> = [
      [
        "https://rr1---sn-ab.googlevideo.com/videoplayback?expire=1&sig=AOq",
        "https://rr1---sn-ab.googlevideo.com/videoplayback",
      ],
      // YouTube's `xtags` names what the track is, such as an AI dub.
      [
        "https://rr1---sn-ab.googlevideo.com/videoplayback?expire=1&ip=203.0.113.9&xtags=acont%3Ddubbed-auto%3Alang%3Dde-DE&sig=AOq",
        "https://rr1---sn-ab.googlevideo.com/videoplayback?xtags=acont%3Ddubbed-auto%3Alang%3Dde-DE",
      ],
      [
        JSON.stringify({
          id: "1",
          formats: [
            {
              format_id: "140-1",
              url: "https://rr1---sn-ab.googlevideo.com/videoplayback?ip=203.0.113.9&xtags=acont%3Ddubbed-auto%3Alang%3Dde-DE&sig=AOq",
            },
          ],
        }),
        JSON.stringify({
          id: "1",
          formats: [
            {
              format_id: "140-1",
              url: "https://rr1---sn-ab.googlevideo.com/videoplayback?xtags=acont%3Ddubbed-auto%3Alang%3Dde-DE",
            },
          ],
        }),
      ],
      // Another host's `xtags` is no such tag.
      ["https://cdn.example.net/v.mp4?ip=203.0.113.9&xtags=a", "https://cdn.example.net/v.mp4"],
      // A captions query inside a manifest's path, as YouTube's HLS links carry it.
      [
        "https://manifest.googlevideo.com/api/manifest/hls_playlist/id/7/tts_params/caps%3Dasr%26lang%3Den%26ip%3D203.0.113.9%26ipbits%3D0/file/index.m3u8",
        "https://manifest.googlevideo.com/api/manifest/hls_playlist/id/7/tts_params/REDACTED/file/index.m3u8",
      ],
      ["https://cdn.example.net/v.mp4?ip=203.0.113.9&s=1", "https://cdn.example.net/v.mp4"],
      [
        "https://cdn.example.net/hls/ip/203.0.113.9/id/7/index.m3u8",
        "https://cdn.example.net/hls/ip/REDACTED/id/7/index.m3u8",
      ],
      [
        "<a href=https://cdn.example.net/v.mp4?s=1&amp;ip=203.0.113.9>",
        "<a href=https://cdn.example.net/v.mp4>",
      ],
      ["https://a.akamaized.net/v.mp4?hdnts=exp=1~acl=*~hmac=ab", "https://a.akamaized.net/v.mp4"],
      ["https://a.akamaized.net/v.mp4?__token__=exp=1~hmac=ab", "https://a.akamaized.net/v.mp4"],
      [
        "https://d1.cloudfront.net/v.mp4?Expires=1&Signature=Ab~c&Key-Pair-Id=K2",
        "https://d1.cloudfront.net/v.mp4",
      ],
      [
        "https://b.s3.amazonaws.com/v.mp4?X-Amz-Credential=AK%2F1&X-Amz-Signature=ab",
        "https://b.s3.amazonaws.com/v.mp4",
      ],
      [
        "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        "https://www.youtube.com/watch?v=jNQXAC9IVRw",
      ],
      [
        JSON.stringify({
          id: "1",
          formats: [
            {
              format_id: "22",
              url: "https://cdn.example.net/a?tok=1",
              manifest_url: "https://cdn.example.net/m.mpd?tok=1",
              fragment_base_url: "https://cdn.example.net/f/?tok=1",
              fragments: [{ url: "https://cdn.example.net/f/1?tok=1" }],
              cookies: "SAPISID=q3Zx9LmP0aB7cD2eF/AhIjKlMnOpQrStU",
              http_headers: { Cookie: "__Secure-3PSID=g.a000Hx7Yz+Kq==Qw/9" },
            },
          ],
        }),
        JSON.stringify({
          id: "1",
          formats: [
            {
              format_id: "22",
              url: "https://cdn.example.net/a",
              manifest_url: "https://cdn.example.net/m.mpd",
              fragment_base_url: "https://cdn.example.net/f/",
              fragments: [{ url: "https://cdn.example.net/f/1" }],
              // Which cookies a format carries, never their values.
              cookies: "SAPISID=REDACTED",
            },
          ],
        }),
      ],
      [
        JSON.stringify({
          _type: "playlist",
          entries: [{ _type: "url", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw" }],
          thumbnails: [{ url: "https://i.ytimg.com/vi/jNQXAC9IVRw/hq.jpg?sqp=1" }],
        }),
        JSON.stringify({
          _type: "playlist",
          entries: [{ _type: "url", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw" }],
          thumbnails: [{ url: "https://i.ytimg.com/vi/jNQXAC9IVRw/hq.jpg?sqp=1" }],
        }),
      ],
      // gallery-dl prints X's ids as JSON numbers past 2^53 (captured
      // 2026-11-16, engine-gallerydl's test/captured/x-mixed.json).
      [
        '[2,{"tweet_id":1577924293023133696,"width":1800}]',
        '[2,{"tweet_id":1577924293023133696,"width":1800}]',
      ],
    ];
    for (const [text, leaves] of rows)
      expect(out(`${text}\nnext line`)).toEqual({
        _tag: "text",
        out: `${leaves}\nnext line`,
        err: "",
      });
  });

  it("holds back both streams when either holds a value of a cookie it held, as is, escaped, folded, as hex or as base64", () => {
    const value = "g.a000Hx7Yz+Kq==Qw/9";
    const b64 = (prefix: string) => Buffer.from(`${prefix}${value} and more`).toString("base64");
    const wrap = (s: string, width: number) => s.replace(new RegExp(`(.{${width}})`, "g"), "$1\n");
    // Long enough that each wrapped form breaks inside the value's encoding.
    const long = "id: a run's output before the value, ";
    const rows = [
      "Cookie: SAPISID=q3Zx9LmP0aB7cD2eF/AhIjKlMnOpQrStU",
      `token ${value} found`,
      // Python's urllib.parse.quote, which keeps `/`.
      "https://example.com/?c=g.a000Hx7Yz%2BKq%3D%3DQw/9",
      "https://example.com/?c=g.a000Hx7Yz%2bKq%3d%3dQw%2f9",
      `https://example.com/?c=${encodeURIComponent(encodeURIComponent(value))}`,
      JSON.stringify({ note: '"AFmmF2swRQIhAJ"' }),
      '{"c":"g.a000Hx7Yz\\u002bKq\\u003d\\u003dQw\\/9"}',
      "<td>g.a000Hx7Yz&#43;Kq&#x3D;&#x3d;Qw&#x2F;9</td>",
      // A jar value held percent-encoded, printed decoded.
      "visitor CgJVUxIEGgAgOQ==",
      // Folded across lines, as fold or a column layout prints it.
      "g.a000Hx7Y\nz+Kq==Qw/9",
      // xxd -p, wrapped at 60, and upper-case hex.
      wrap(Buffer.from(`${long}${value}\n`).toString("hex"), 60),
      Buffer.from(`id: ${value}`).toString("hex").toUpperCase(),
      // base64 at each byte alignment, wrapped at 76 as coreutils does.
      wrap(b64(long), 76),
      wrap(b64(`${long}a`), 76),
      wrap(b64(`${long}ab`), 76),
      JSON.stringify({ blob: wrap(b64(`${long}ab`), 76) }),
      // URL-safe base64, whose alphabet differs here (`-` for `+`).
      Buffer.from("ab tok~en~value~~~1 and more").toString("base64url"),
    ];
    for (const row of rows)
      for (const stream of ["out", "err"] as const) {
        const streams = { out: bytes("fine"), err: bytes("fine") };
        streams[stream] = bytes(`fine\n${row}`);
        const got = release(streams, secrets());
        expect(got, `${stream}: ${row}`).toMatchObject({ _tag: "held" });
        if (got._tag === "held") expect(got.reason).not.toContain(value);
      }
  });
});

describe("secretsFor", () => {
  it("checks every site that has been in the sandbox, and nothing leaves while a site can't be read or no exit address is known", () => {
    const other = ".vimeo.com\tTRUE\t/\tTRUE\t1893456000\tvuid\tpl1234567.890123";
    const stores: { readonly [site: string]: string } = { youtube: COOKIES, vimeo: other };
    const read = (site: string): DevCookies =>
      stores[site] === undefined ? { _tag: "none", reason: "no item" } : found(stores[site]);
    const got = secretsFor(["youtube", "vimeo"], [EXIT], read);
    expect(got._tag).toBe("secrets");
    if (got._tag === "secrets") {
      expect(out("vuid pl1234567.890123", got.secrets)).toMatchObject({ _tag: "held" });
      expect(out("token g.a000Hx7Yz+Kq==Qw/9", got.secrets)).toMatchObject({ _tag: "held" });
    }
    expect(secretsFor(["youtube", "dailymotion"], [EXIT], read)._tag).toBe("unchecked");
    expect(secretsFor([], [], read)._tag).toBe("unchecked");
  });
});
