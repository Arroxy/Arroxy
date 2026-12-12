// The release-1 sites whose sign-in matters, for real, as a user fetches
// from them: one small public item each, on a daemon of its own, checked by
// the file it ends in (a finished picture, or a video with sound), never by
// a site's markup.  Each case asks its site once, so a run stays gentle and a
// throwaway account isn't flagged.  Which downloader reads a link, and
// whether it goes signed in first, are the core's calls (ARCHITECTURE.md,
// Engines); a case sets the sign-in to `always` where it has an account,
// so it measures that the account's session works end to end.
//
// A site that refuses is never a pass: a case fails naming what it met (a
// bot check, a rate limit, a sign-in wall), which is a finding for the
// maintainer, never something a change here works around.  A case whose
// account the dev cookie store lacks skips, saying which account is
// missing, as scripts/dev-cookies.ts does for the run; one whose account's
// session has expired skips the same way, since a person must sign in
// again.
//
// Items are tools' own test items where one exists (their maintainers keep
// them alive), each small, public and old, so no one's fresh post is
// fetched again and again:
// - TikTok: pokemonlife22's video of 2022-02-01, yt-dlp's own test video.
// - Instagram: one picture of 2018-11-29, gallery-dl's own test post.
// - Reddit: the three-picture gallery hrrh23 of 2020, gallery-dl's own test
//   post, whose pictures are Reddit's own (r/lavaporn's 8cqhub, which
//   gallery-dl's tests also use, links to a picture on another site).
// - X: supernaturepics' one-picture post of 2015-05-29, gallery-dl's own
//   test post.  No throwaway X account exists yet, so the case runs signed
//   out, and says so in its name; when the store gets `x.txt`, it becomes a
//   signed-in case like the others.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { devSignIn } from "@arroxy/dev/cookies";
import { type RealSite, realSite } from "./realSite.ts";

type Obj = { readonly [k: string]: any };

const TIKTOK = "https://www.tiktok.com/@pokemonlife22/video/7059698374567611694";
const TIKTOK_SECONDS = 0;
const INSTAGRAM = "https://www.instagram.com/p/BqvsDleB3lV/";
const REDDIT = "https://www.reddit.com/gallery/hrrh23";
const X = "https://twitter.com/supernaturepics/status/604341487988576256";

// What a refusal was, from the record's own words: the state's code and the
// downloaders' answers it keeps.  The first match wins, a bot check before
// the sign-in wall it leads to.
const REFUSALS: ReadonlyArray<readonly [RegExp, string]> = [
  [/bot_check/, "a bot check"],
  [/too_many|allowance|cooldown/, "a rate limit"],
  [/backoff/, "a backoff the core took after the site's refusals"],
  [/turned_away/, "a connection the site turned away"],
  [/"(answer|code)":"sign_in"/, "a sign-in wall"],
];
// A signed-in task ended as an expired session: the sign-in hold's own
// `why`, or a `sign_in_failed` with no refusal among its tries.
const expiredSignIn = (state: string, refusal: string | undefined) =>
  /"why":"expired"/.test(state) || (refusal === undefined && /sign_in_failed/.test(state));

// Longer than a fetch of one small item takes, and shorter than the suite's
// own limit, so a task that never ends is reported as what it was doing.
const WITHIN_MS = 240_000;

const say = (line: string) => process.stderr.write(`real-site: ${line}\n`);

// The picture streams of one delivered file: its video streams, a cover
// and any data track aside.
const pictureOf = (site: RealSite, file: string) =>
  site
    .probe(file)
    .streams.filter(
      (s: Obj) => s["codec_type"] === "video" && s["disposition"]?.["attached_pic"] !== 1,
    );

// `count` delivered files, each a still picture (an image codec, not a
// video's) of some size.
const STILL_CODECS = ["mjpeg", "png", "webp", "bmp", "jpegxl"];
const expectPictures = (site: RealSite, files: ReadonlyArray<string>, count = 1) => {
  expect(files).toHaveLength(count);
  expect(new Set(files).size, "each picture its own file").toBe(count);
  for (const file of files) {
    const pictures = pictureOf(site, file);
    expect(pictures, file).toHaveLength(1);
    expect(STILL_CODECS, file).toContain(pictures[0]!["codec_name"]);
    expect(pictures[0]!["width"], file).toBeGreaterThan(0);
    expect(pictures[0]!["height"], file).toBeGreaterThan(0);
    expect(
      site.probe(file).streams.map((s: Obj) => s["codec_type"]),
      file,
    ).toEqual(["video"]);
  }
};

// One delivered file with a picture and sound, each as long as `seconds`
// within a second (0: only longer than a second).
const expectVideo = (site: RealSite, files: ReadonlyArray<string>, seconds: number) => {
  expect(files).toHaveLength(1);
  const media = site
    .probe(files[0]!)
    .streams.filter(
      (s: Obj) => s["codec_type"] !== "data" && s["disposition"]?.["attached_pic"] !== 1,
    );
  expect(media.map((s: Obj) => s["codec_type"]).sort()).toEqual(["audio", "video"]);
  for (const s of media) {
    expect(s["seconds"], s["codec_type"]).toBeGreaterThan(seconds === 0 ? 1 : seconds - 1);
    if (seconds !== 0) expect(s["seconds"], s["codec_type"]).toBeLessThan(seconds + 1);
  }
};

/**
 * Fetches `link` on a daemon of its own, signed in with the store's file
 * for `site` when it has one, and returns the delivered files once the
 * task is done; any other end is a failure naming the refusal, or a skip
 * when the account's session expired.
 */
const fetchOne = (
  ctx: { readonly skip: (note?: string) => never },
  site: string,
  file: string | undefined,
  link: string,
  choices: Obj,
) =>
  Effect.gen(function* () {
    // The File source is never rewritten, so the store's file stays as it was.
    const hash = () =>
      file === undefined
        ? ""
        : crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    const before = hash();
    const rs = yield* realSite(file === undefined ? undefined : { site, file });
    const { record, files } = yield* rs.download(link, choices, WITHIN_MS);
    if (record["state"]["_tag"] !== "done") {
      // A task left running is interrupted by the daemon's stop, which
      // logs on its stdout where the daemon's events are read.
      const cancel = (record["actions"] as ReadonlyArray<Obj> | undefined)?.find(
        (a) => a["code"] === "cancel",
      );
      if (cancel !== undefined)
        yield* Effect.ignore(rs.call("edit", { batch: cancel["call"]["batch"] }));
      const state = JSON.stringify({
        state: record["state"],
        steps: (record["steps"] as ReadonlyArray<Obj>).map((s) => ({
          kind: s["kind"],
          state: s["state"],
          attempt: s["attempt"],
        })),
      });
      const refusal = REFUSALS.find(([re]) => re.test(state))?.[1];
      if (file !== undefined && expiredSignIn(state, refusal)) {
        say(`${site}: case skipped: the ${site} account's sign-in has expired: ${state}`);
        ctx.skip(`the ${site} account's sign-in has expired`);
      }
      throw new Error(
        `${site} ${refusal === undefined ? "didn't deliver" : `refused with ${refusal}`}: ${state}`,
      );
    }
    expect(hash()).toBe(before);
    // Each probe and fetch step's last attempt went out under the identity
    // the case asked for.
    const steps = (record["steps"] as ReadonlyArray<Obj>).filter(
      (s) => s["kind"] === "probe" || s["kind"] === "fetch",
    );
    expect(steps.map((s) => s["kind"])).toEqual(expect.arrayContaining(["probe", "fetch"]));
    for (const step of steps)
      expect(step["attempt"], step["id"]).toMatchObject({
        identity: file === undefined ? "anonymous" : "signed_in",
        route: "proxy",
      });
    return { site: rs, files };
  });

// A case with the store's file for `site`, or skipped saying which account
// is missing.
const signedIn = (site: string) => {
  const found = devSignIn(site);
  if (found._tag === "none") say(`${site}: signed-in case skipped, no account: ${found.reason}`);
  return found._tag === "none" ? undefined : found.path;
};

describe("signed in", () => {
  const tiktok = signedIn("tiktok");
  it.live.skipIf(tiktok === undefined)(
    "a public TikTok video arrives with picture and sound, signed in",
    (ctx) =>
      Effect.gen(function* () {
        const { site, files } = yield* fetchOne(ctx, "tiktok", tiktok, TIKTOK, { kind: "video" });
        expectVideo(site, files, TIKTOK_SECONDS);
      }).pipe(Effect.scoped),
  );

  const instagram = signedIn("instagram");
  it.live.skipIf(instagram === undefined)(
    "a public Instagram post's picture arrives, signed in",
    (ctx) =>
      Effect.gen(function* () {
        const { site, files } = yield* fetchOne(ctx, "instagram", instagram, INSTAGRAM, {});
        expectPictures(site, files);
      }).pipe(Effect.scoped),
  );

  const reddit = signedIn("reddit");
  it.live.skipIf(reddit === undefined)(
    "a public Reddit gallery's three pictures arrive, signed in (Reddit serves nobody signed out)",
    (ctx) =>
      Effect.gen(function* () {
        const { site, files } = yield* fetchOne(ctx, "reddit", reddit, REDDIT, {});
        expectPictures(site, files, 3);
      }).pipe(Effect.scoped),
  );
});

// X has no throwaway account yet, so its case runs signed out, and says so.
describe("signed out", { tags: ["anonymous"] }, () => {
  it.live("a public X post's picture arrives, signed out (no X account exists yet)", (ctx) =>
    Effect.gen(function* () {
      const { site, files } = yield* fetchOne(ctx, "x", undefined, X, {});
      expect(files, "one picture").toHaveLength(1);
      expectPictures(site, files);
    }).pipe(Effect.scoped),
  );
});
