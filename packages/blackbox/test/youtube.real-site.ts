// YouTube, for real, as a user downloads from it, each case on a daemon of
// its own and fetching its video once.  Each run stays small, since a
// throwaway account that gets flagged has to be replaced.  Whether yt-dlp
// asks for a site proof is its own call, and for these videos, anonymous,
// its default client asks none: not for the formats, nor for "Me at the zoo"'s
// caption tracks, which it would ask while reading the video, whether or
// not subtitles are written, only if YouTube required one there.
// Anonymous, whenever it asks, the attempt must carry one.  Signed in,
// the attempt gets no way to ask, since YouTube refuses the anonymous
// minter's proof there, and yt-dlp skips what a client wants a proof for,
// as it does alone (2026.12.12 wants one for `web`'s HTTPS formats).  So
// the signed-in cases are the canary that a client needing no proof still
// serves the offer's top picture, the measurement a signed-in minter would
// wait for.  Whether YouTube accepts the proofs
// Arroxy mints is measured on the tv_simply client in core's
// siteproof.real-site.ts.  A refusal by YouTube is a finding for the
// maintainer, never something a change here works around; a video gone
// from YouTube means picking another, as below.
//
// Three videos, each for what the others lack:
// - "Me at the zoo" (19 seconds, the site's first upload) is the stable one,
//   with caption tracks, so its cases would see a subtitle proof ask.  Its
//   best picture is 240p.
// - A 3-second Short (18NGQq7p3LY, 2024; in yt-dlp's own tests since then)
//   has no captions, and offers pictures up to 2160x2964 at 60 fps in VP9
//   and AV1, the top ones DASH streams, which a client that wants a proof
//   withholds without one: 6.7 MB as delivered, the smallest download found
//   that shows them.  Measured signed in with yt-dlp 2026.10.26 on
//   2026-11-16.  yt-dlp's own test video gHKT4uU8Zng (5 s) wasn't taken:
//   it offers only H.264, up to 1080p.
// - "Big Buck Bunny" (aqz-KE-bpKQ, 2014), on the Blender Foundation's own
//   channel and free to share, so likely to stay, has its sound in 5.1 as
//   well: E-AC-3 and AC-3 of 30 MB each at 384 kbit/s, and AAC at 388.  Three
//   people's published yt-dlp listings of 2026 (January, November and
//   December, the last one without cookies) agree on them to the byte; no
//   listing of ours has shown them yet, as YouTube asked it to sign in.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { devSignIn } from "@arroxy/dev/cookies";
import { type RealSite, realSite } from "./realSite.ts";

type Obj = { readonly [k: string]: any };
const noticeCodes = (record: Obj) =>
  (record["notices"] as ReadonlyArray<Obj>).map((n) => n["code"] as string);
// Why a task isn't done, such as a hold after YouTube refused: its state
// and its notices, after a plain word where the video itself is gone, which
// is no bug of Arroxy's.
const notDone = (record: Obj) =>
  `${record["state"]["failure"]?.["code"] === "gone" ? "the test's video is gone, pick another (see the top of this file): " : ""}${JSON.stringify(record["state"])}; notices ${noticeCodes(record).join(", ")}`;

const VIDEO = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
const VIDEO_SECONDS = 19;
const SHORT = "https://www.youtube.com/watch?v=18NGQq7p3LY";
const SHORT_SECONDS = 3;
const SURROUND = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

// One delivered file whose picture and sound each last as long as the
// site's video, within a second; the cover a download embeds and any data
// track aside.  Returns its picture stream.
const expectWholeVideo = (site: RealSite, files: ReadonlyArray<string>, seconds: number) => {
  expect(files).toHaveLength(1);
  const { streams } = site.probe(files[0]!);
  const media = streams.filter(
    (s: Obj) => s["codec_type"] !== "data" && s["disposition"]?.["attached_pic"] !== 1,
  );
  expect(media.map((s: Obj) => s["codec_type"]).sort()).toEqual(["audio", "video"]);
  for (const s of media) {
    expect(s["seconds"], s["codec_type"]).toBeGreaterThan(seconds - 1);
    expect(s["seconds"], s["codec_type"]).toBeLessThan(seconds + 1);
  }
  return media.find((s: Obj) => s["codec_type"] === "video")!;
};
// Each probe and fetch step's last attempt went out on yt-dlp as
// `identity`, on the route the daemon was given, and none went without a
// proof it asked for, which signed in means none was asked; and the
// route carried the requests for the page and media.
const expectAttempts = (site: RealSite, record: Obj, identity: string) => {
  const steps = (record["steps"] as ReadonlyArray<Obj>).filter(
    (s) => s["kind"] === "probe" || s["kind"] === "fetch",
  );
  expect(steps.map((s) => s["kind"])).toEqual(expect.arrayContaining(["probe", "fetch"]));
  for (const step of steps) {
    expect(step["attempt"], step["id"]).toMatchObject({
      engine: "yt-dlp",
      identity,
      route: "proxy",
    });
    if (identity === "signed_in")
      expect(
        step["attempt"],
        `${step["id"]}: signed in, an attempt has no way to ask`,
      ).not.toHaveProperty("siteProof");
    else
      expect(
        step["attempt"]["siteProof"],
        `${step["id"]}: went without the site proof it asked for`,
      ).not.toBe("none");
  }
  expect(noticeCodes(record)).not.toContain("site_proof_missing");
  // The route carried the page and the media, which comes from googlevideo.com.
  expect(site.tunneled.some((h) => /(^|\.)youtube\.com$/.test(h))).toBe(true);
  expect(site.tunneled.some((h) => /(^|\.)googlevideo\.com$/.test(h))).toBe(true);
};

describe("anonymous", { tags: ["anonymous"] }, () => {
  it.live("fetches a public video anonymously, with picture and sound", () =>
    Effect.gen(function* () {
      const site = yield* realSite();
      const { record, files } = yield* site.download(VIDEO, { kind: "video" });
      expect(record["state"]["_tag"], notDone(record)).toBe("done");
      expectAttempts(site, record, "anonymous");
      expectWholeVideo(site, files, VIDEO_SECONDS);
    }).pipe(Effect.scoped),
  );

  // YouTube gives its Dolby tracks to some clients only.  Where the offer
  // has none, or the track doesn't come, the download takes another, so the
  // file alone tells.  The smallest picture keeps it small.
  it.live("surround sound arrives as Dolby with its six channels", () =>
    Effect.gen(function* () {
      const site = yield* realSite();
      const { record, files } = yield* site.download(SURROUND, {
        kind: "video",
        "quality.height": 144,
        "quality.channels": "surround",
      });
      expect(record["state"]["_tag"], notDone(record)).toBe("done");
      expect(
        (record["offer"]["formats"] as ReadonlyArray<Obj>).map((f) => f["channels"]),
        "the offer lacks surround sound",
      ).toContain(6);
      expect(noticeCodes(record)).not.toContain("stereo_taken");
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/\.(mp4|mkv)$/);
      const sound = site.probe(files[0]!).streams.find((s: Obj) => s["codec_type"] === "audio")!;
      expect(["eac3", "ac3"]).toContain(sound["codec_name"]);
      expect(sound["channels"]).toBe(6);
    }).pipe(Effect.scoped),
  );
});

// The store's YouTube file, or the case fails saying why it can't run.
const signedIn = () => {
  const signIn = devSignIn("youtube");
  if (signIn._tag === "none")
    throw new Error(`signed-in runs need the dev cookie store's YouTube account: ${signIn.reason}`);
  return signIn.path;
};
// The tallest picture of 2026-11-16's offer for SHORT (see the top).
const SHORT_TOP = 2964;

describe("signed in", () => {
  it.live("fetches a public video signed in, with picture and sound", () =>
    Effect.gen(function* () {
      const file = signedIn();
      // The File source is never rewritten, so the store's file stays as it was.
      const hash = () => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      const before = hash();
      const site = yield* realSite({ site: "youtube", file });
      const { record, files } = yield* site.download(VIDEO, { kind: "video" });
      expect(record["state"]["_tag"], notDone(record)).toBe("done");
      expectAttempts(site, record, "signed_in");
      expectWholeVideo(site, files, VIDEO_SECONDS);
      expect(hash()).toBe(before);
    }).pipe(Effect.scoped),
  );

  // A height of "any" (Best quality's, not Automatic's 1080) promises the
  // highest picture the item offers, leaving out AI-upscaled formats, which
  // the shipped rule avoids.  The offer must also still
  // reach SHORT_TOP: a client that wants a proof it doesn't get drops the
  // DASH streams from the offer itself (tv_simply kept only format 18, measured
  // 2026-12-04), which a file equal to that offer's top would hide.
  it.live("a picture offered only as DASH arrives at the offer's top signed in", () =>
    Effect.gen(function* () {
      const site = yield* realSite({ site: "youtube", file: signedIn() });
      const { record, files } = yield* site.download(SHORT, {
        kind: "video",
        "quality.height": "any",
      });
      expect(record["state"]["_tag"], notDone(record)).toBe("done");
      expectAttempts(site, record, "signed_in");
      const heights = (record["offer"]["formats"] as ReadonlyArray<Obj>).flatMap((f) =>
        f["height"] === undefined || f["aiUpscaled"] === true ? [] : [f["height"] as number],
      );
      const top = Math.max(...heights);
      expect(top, "signed in, the offer lacks the DASH pictures").toBeGreaterThanOrEqual(SHORT_TOP);
      expect(expectWholeVideo(site, files, SHORT_SECONDS)["height"]).toBe(top);
    }).pipe(Effect.scoped),
  );
});
