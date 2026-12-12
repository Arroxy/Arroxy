// What a person sends to get help or gives feedback with names
// no secret.  The lines are hand-written, modeled on yt-dlp's `--verbose`
// output, ffmpeg's and Node's error text, and the HTTP debug a download
// tool prints; none is captured.
import { expect, it } from "vitest";
import { redact } from "../src/host.ts";

const who = { user: "annsmith", host: "Anns-MacBook-Pro.local" };
const clean = (text: string, home = "/home/annsmith", platform = "linux") =>
  redact({ lines: [text] }, home, platform, who).lines[0];

it("keeps a signed link's shape and hides what signs it", () => {
  expect(
    clean(
      "[download] Got error: HTTP Error 403: Forbidden for https://rr3---sn-4g5e6nsz.googlevideo.com/videoplayback?expire=1763800000&ei=aBcD&ip=203.0.113.5&id=o-AB12&itag=18&source=youtube&requiressl=yes&sig=AJfQdSswRQIhAL_x%3D&lsig=AG3C_xAwRQIgYz&pot=Mlv1Gabc",
    ),
  ).toBe(
    "[download] Got error: HTTP Error 403: Forbidden for https://rr3---sn-4g5e6nsz.googlevideo.com/videoplayback?expire=<redacted>&ei=aBcD&ip=203.0.113.5&id=o-AB12&itag=18&source=youtube&requiressl=yes&sig=<redacted>&lsig=<redacted>&pot=<redacted>",
  );
  expect(
    clean(
      "GET https://bucket.s3.amazonaws.com/v.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA%2F20261122%2Fus%2Fs3&X-Amz-Signature=0123abcd&X-Amz-Security-Token=FwoGZX",
    ),
  ).toBe(
    "GET https://bucket.s3.amazonaws.com/v.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=<redacted>&X-Amz-Signature=<redacted>&X-Amz-Security-Token=<redacted>",
  );
});

it("hides a signed link's parameters inside another link and in a fragment", () => {
  expect(
    clean(
      "Redirected to https://cdn.example.com/r?u=https%3A%2F%2Fv.example.com%2Fa.mp4%3Fid%3D7%26sig%3Dabc123%26itag%3D18",
    ),
  ).toBe(
    "Redirected to https://cdn.example.com/r?u=https%3A%2F%2Fv.example.com%2Fa.mp4%3Fid%3D7%26sig%3D%3Credacted%3E%26itag%3D18",
  );
  expect(clean("callback http://localhost:8080/cb#access_token=ya29.abc&state=x")).toBe(
    "callback http://localhost:8080/cb#access_token=<redacted>&state=x",
  );
});

it("hides a site proof and the visitor data in a tool's argument list, each in its own value", () => {
  expect(
    clean(
      "[debug] Command-line config: ['--extractor-args', 'youtube:po_token=web.gvs+MnQx/y=;visitor_data=CgtA_b']",
    ),
  ).toBe(
    "[debug] Command-line config: ['--extractor-args', 'youtube:po_token=<redacted>;visitor_data=<redacted>']",
  );
});

it("hides the parameters of a signed link whose secret is a path segment, and keeps the other segments", () => {
  expect(
    clean(
      "GET https://rr1---sn-4g5e6nsz.googlevideo.com/videoplayback/expire/1763800000/ei/aBcD/ip/203.0.113.5/id/o-AB12/itag/18/sig/AJfQdSswRQIh/lsig/AG3C_xAwRQ/pot/Mlv1Gabc/file/seg-1.ts?x=1",
    ),
  ).toBe(
    "GET https://rr1---sn-4g5e6nsz.googlevideo.com/videoplayback/expire/<redacted>/ei/aBcD/ip/203.0.113.5/id/o-AB12/itag/18/sig/<redacted>/lsig/<redacted>/pot/<redacted>/file/seg-1.ts?x=1",
  );
});

it("hides a camelCase poToken, visitorData or accessToken as it hides its snake_case name", () => {
  expect(clean("[debug] extractor args: youtube:poToken=web.gvs+MnQx/y=;visitorData=CgtA_b")).toBe(
    "[debug] extractor args: youtube:poToken=<redacted>;visitorData=<redacted>",
  );
  expect(clean("callback http://localhost:8080/cb?accessToken=ya29.abc&state=x")).toBe(
    "callback http://localhost:8080/cb?accessToken=<redacted>&state=x",
  );
});

it("hides a secret's value in JSON and in a printed dict, whatever its quotes or type", () => {
  expect(
    clean(
      '{"token": "abc.def", "visitorData": "CgtA_b", "poToken": "web.gvs+Mn=", "expires": 1763800000, "title": "A video"}',
    ),
  ).toBe(
    '{"token": "<redacted>", "visitorData": "<redacted>", "poToken": "<redacted>", "expires": <redacted>, "title": "A video"}',
  );
  expect(clean("{'access_token': 'ya29.a0', 'lang': 'en'}")).toBe(
    "{'access_token': '<redacted>', 'lang': 'en'}",
  );
  // A value with an escaped quote ends at its own closing quote.
  expect(clean('{"password": "p\\"w", "lang": "en"}')).toBe(
    '{"password": "<redacted>", "lang": "en"}',
  );
});

it("hides the X-Goog-Visitor-Id header, in a header line or a printed dict", () => {
  expect(clean("X-Goog-Visitor-Id: CgtAb_9xYz")).toBe("X-Goog-Visitor-Id: <redacted>");
  expect(clean("{'X-Goog-Visitor-Id': 'CgtAb_9xYz', 'Accept': '*/*'}")).toBe(
    "{'X-Goog-Visitor-Id': '<redacted>', 'Accept': '*/*'}",
  );
});

it("hides a SAPISIDHASH of any of its three schemes, with or without its header", () => {
  expect(clean("retry with SAPISIDHASH 1763800000_0a1b2c SAPISID1PHASH 1763800000_3d4e")).toBe(
    "retry with SAPISIDHASH <redacted> SAPISID1PHASH <redacted>",
  );
  expect(clean("Authorization: SAPISIDHASH 1763800000_0a1b2c SAPISID3PHASH 1763800000_5f6a")).toBe(
    "Authorization: <redacted> SAPISID3PHASH <redacted>",
  );
});

it("hides the value of every Netscape cookie-file line, HttpOnly ones included, and keeps its other fields", () => {
  expect(
    clean(
      "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1795000000\t__Secure-3PSID\tg.a000abc_DEF\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tg.a000xyz",
    ),
  ).toBe(
    "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1795000000\t__Secure-3PSID\t<redacted>\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tSID\t<redacted>",
  );
  // Inside an error line, where a tool prints the line it could not parse.
  expect(clean("ERROR: invalid cookie line: .example.com\tFALSE\t/\tFALSE\t0\tsid\tabc123")).toBe(
    "ERROR: invalid cookie line: .example.com\tFALSE\t/\tFALSE\t0\tsid\t<redacted>",
  );
});

it("hides an Authorization value of any scheme, in a header line or a printed dict, and keeps the text after it", () => {
  expect(clean("Authorization: Bearer ya29.a0AfH6SMBx")).toBe("Authorization: <redacted>");
  // Bug: the redaction ran to the end of the line, hiding the tool's words.
  expect(clean("Authorization: Bearer ya29.a0AfH6SMBx was refused (HTTP 401)")).toBe(
    "Authorization: <redacted> was refused (HTTP 401)",
  );
  // A scheme's parameters are all part of its credential.
  expect(
    clean('Authorization: Digest username="ann", nonce="dcd98b", response="6629fae4" failed'),
  ).toBe("Authorization: <redacted> failed");
  expect(clean("Proxy-Authorization: Basic dXNlcjpwYXNz")).toBe("Proxy-Authorization: <redacted>");
  expect(
    clean("[debug] Request Headers: {'authorization': 'Bearer ya29.a0AfH6', 'Accept': '*/*'}"),
  ).toBe("[debug] Request Headers: {'authorization': '<redacted>', 'Accept': '*/*'}");
  // A bearer token written without its header.
  expect(clean("retry with Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc")).toBe(
    "retry with Bearer <redacted>",
  );
});

it("hides every cookie on a Cookie or Set-Cookie line", () => {
  expect(clean("Cookie: SID=abc123; HSID=def456; __Secure-3PSID=g.hij")).toBe("Cookie: <redacted>");
  expect(clean("< Set-Cookie: session=abc; Path=/; HttpOnly")).toBe("< Set-Cookie: <redacted>");
  expect(clean("GET /watch?v=x&cookie=SID%3Dabc&hl=en")).toBe(
    "GET /watch?v=x&cookie=<redacted>&hl=en",
  );
});

it("hides an email address wherever it stands", () => {
  expect(clean("[youtube] Logging in as ann.smith+yt@example.co.uk")).toBe(
    "[youtube] Logging in as <email>",
  );
  expect(clean("fatal: git@git.example.com:ann/repo.git")).toBe("fatal: <email>:ann/repo.git");
  // A link's user and password still read `…`, never an email.
  expect(clean("proxy http://ann@example.com:p@ss@proxy.lan:8080/")).toBe(
    "proxy http://…@proxy.lan:8080/",
  );
});

it("hides the account's name as a folder and the machine's name, and only those", () => {
  expect(clean("open '/media/annsmith/Backup/x.mp4'")).toBe("open '/media/<user>/Backup/x.mp4'");
  expect(clean("EACCES: 'D:\\Users\\AnnSmith\\Videos'", "C:\\Users\\other", "win32")).toBe(
    "EACCES: 'D:\\Users\\<user>\\Videos'",
  );
  expect(clean("connect ECONNREFUSED Anns-MacBook-Pro.local:9100")).toBe(
    "connect ECONNREFUSED <host>.local:9100",
  );
  // A folder or word that only contains the name stays.
  expect(clean("/media/annsmithers/x and annsmith@")).toBe("/media/annsmithers/x and annsmith@");
});

it("leaves what a diagnosis reads: addresses, versions, ordinary words and the tools' lines", () => {
  for (const line of [
    "connect ETIMEDOUT 192.168.1.20:8080",
    "yt-dlp@2026.11.01 and ffmpeg@7.1.1 ready",
    "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you’re not a bot",
    "The key frame at 00:12:30 is missing; 3 cookies were read",
    "ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers",
    "GET https://example.com/videoplayback/sigma/7/session/new/key/rotate",
    '{"title": "A video", "tokens": 3, "keyframes": [0, 12]}',
    "# Netscape HTTP Cookie File",
  ])
    expect(clean(line), line).toBe(line);
});

it("leaves a name too short or common to be one's own, so /usr/bin/al and /home/root read as they are", () => {
  const line = "/usr/bin/al /home/root pc";
  expect(redact({ l: line }, "/x", "linux", { user: "al", host: "pc" })).toEqual({ l: line });
  expect(redact({ l: line }, "/x", "linux", { user: "root", host: "localhost" })).toEqual({
    l: line,
  });
  // The account of the node image and the name a container gives its machine.
  const tool = "/usr/bin/node and Arroxy 1.0";
  expect(redact({ l: tool }, "/x", "linux", { user: "node", host: "arroxy" })).toEqual({ l: tool });
});

it("reads a long run of address characters once: a megabyte with no @ ends within the test's own limit", () => {
  // A base64 blob in an error message must not hold the core's loop; a rule
  // that reads it again from every character takes minutes.
  const blob = "a1b2.".repeat(200_000);
  // Compared as a boolean, so a failure doesn't print a megabyte.
  expect(redact({ l: blob }, "/x", "linux", {}).l === blob).toBe(true);
});
