// What a person sends to get help or gives feedback with names
// no secret.  The lines are hand-written, modeled on yt-dlp's `--verbose`
// output, ffmpeg's and Node's error text, and the HTTP debug a download
// tool prints; none is captured.
import { expect, it } from "vitest";
import { redact } from "../src/host.ts";

const who = { user: "annsmith", host: "Anns-MacBook-Pro.local" };
const clean = (text: string, home = "/home/annsmith", platform = "linux") =>
  redact({ lines: [text] }, home, platform, who).lines[0];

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
