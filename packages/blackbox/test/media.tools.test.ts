// The journeys that run the real tools: yt-dlp fetching real media from the
// fixture site through the deny proxy, and FFmpeg merging and converting
// it, with both set up by the daemon itself from a signed manifest the
// fixture site serves.  Only the arroxy dev sandbox and CI's runners run
// them, never a developer's own computer, since the tools are downloaded
// binaries: `ARROXY_DEV_TOOLS` names the dev tools cache that
// `scripts/tools/build.ts` made there, holding the list, its signature, the
// public key `manifest.pub` and the packages.  Without it the suite fails,
// never skips.

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { goesWithout } from "@arroxy/dev/tools";
import * as fixture from "@arroxy/fixture-site/site";
import {
  call,
  data,
  download,
  media,
  playable,
  settled,
  site,
  split,
  streams,
  until,
  useRealTools,
  type Obj,
} from "./media.tools.shared.ts";

useRealTools();

describe("real tools", () => {
  it.live("sets up yt-dlp and FFmpeg itself, then delivers a direct video as it is", () =>
    Effect.gen(function* () {
      const { record, files } = yield* download(fixture.mediaLink("clip.mp4"), {});
      expect(record["state"]["_tag"]).toBe("done");
      expect(record["steps"].map((s: Obj) => [s["kind"], s["state"]])).toEqual([
        ["probe", "done"],
        ["fetch", "done"],
        ["pass", "done"],
        ["deliver", "done"],
      ]);
      expect(files).toHaveLength(1);
      // General's names, `{title} [{id}]`: a direct file's id, its link's
      // path, shows as the path's last segment.
      expect(path.basename(files[0]!)).toBe("clip [clip].mp4");
      expect(streams(files[0]!)).toEqual([
        { type: "video", codec: "h264", language: "und" },
        { type: "audio", codec: "aac", language: "und" },
      ]);
      // Every tool a download may run is set up with no step asking,
      // the site proof's minter and gallery-dl included.
      const queue = yield* until({ _tag: "queue" }, (q) =>
        (q["tools"] as ReadonlyArray<Obj>).every((t) => t["state"] === "ready"),
      );
      expect((queue["tools"] as ReadonlyArray<Obj>).map((t) => t["tool"]).sort()).toEqual([
        ...(goesWithout("aria2-next") ? [] : ["aria2-next"]),
        "bgutils",
        "ffmpeg",
        "gallery-dl",
        "yt-dlp",
      ]);
      expect(site.denied).toEqual([]);
    }),
  );

  // Many file servers and storage buckets send every file so: yt-dlp then names
  // one address and no format.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each(["untyped.m4v", "untyped"])(
    "delivers a video the site sends as plain bytes, at /media/%s",
    (name) =>
      Effect.gen(function* () {
        fs.copyFileSync(path.join(media, "clip.mp4"), path.join(media, name));
        const { record, files } = yield* download(fixture.openMediaLink(name), {});
        expect(record["state"]["failure"]).toBeUndefined();
        expect(record["state"]["_tag"]).toBe("done");
        expect(files).toHaveLength(1);
        expect(streams(files[0]!).map((x) => [x.type, x.codec])).toEqual([
          ["video", "h264"],
          ["audio", "aac"],
        ]);
      }),
  );

  // The browser's own goes only for a file of the very same size, which yt-dlp leaves out of such
  // a link, and which a tag put into the file, or an MP4 made of an MKV, would change.
  it.live(
    "a video taken over from the browser is known by its size, and arrives byte for byte",
    () =>
      Effect.gen(function* () {
        const name = "clip.mkv";
        const file = path.join(media, name);
        // One session, which a look-up ends with.
        const s = yield* connect(data, "extension");
        const ask = (method: string, payload: unknown) =>
          s.call(method, payload) as Effect.Effect<Obj, unknown>;
        const added = yield* ask("add", {
          inputs: [{ _tag: "link", url: fixture.openMediaLink(name) }],
          choices: { "*": "ask" },
          facts: {
            lookUp: true,
            tookOver: true,
            browserFile: { size: fs.statSync(file).size, ending: path.extname(name).slice(1) },
          },
        });
        const ref = added["tasks"][0].ref as Obj;
        const looked = yield* until(ref, (r) => {
          const q = r["state"]["question"];
          return r["state"]["_tag"] === "failed" || (q !== undefined && q["pending"] === undefined);
        });
        expect(looked["tookOver"]).toBe("same_file");
        const { revision } = yield* ask("get", { ref });
        yield* ask("edit", { batch: [{ ref, revision, patch: { press: { code: "accept" } } }] });
        const { record, files } = yield* settled(ref);
        expect(record["tookOver"]).toBe("whole");
        expect(path.extname(files[0]!)).toBe(path.extname(name));
        expect(fs.readFileSync(files[0]!).equals(fs.readFileSync(file))).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.live("merges a DASH picture with the original sound track", () =>
    Effect.gen(function* () {
      const { record, files } = yield* download(fixture.mediaLink("dash/manifest.mpd"), {
        kind: "video",
      });
      expect(record["state"]["_tag"]).toBe("done");
      expect(path.extname(files[0]!)).toBe(".mp4");
      const s = streams(files[0]!);
      expect(s.map((x) => x.type)).toEqual(["video", "audio"]);
    }),
  );

  // gallery-dl says "Unsupported URL" of a manifest before any request, and
  // the probe goes on to yt-dlp, whose attempt the step's details show.
  it.live("a link gallery-dl can't read goes on to yt-dlp, which the probe's details name", () =>
    Effect.gen(function* () {
      // On a host no site rule names, which the fixture site also answers to.
      const { record } = yield* download(fixture.openMediaLink("dash/manifest.mpd"), {
        kind: "video",
      });
      expect(record["state"]["_tag"]).toBe("done");
      const probe = record["steps"].find((s: Obj) => s["kind"] === "probe") as Obj;
      expect(probe["attempt"]).toMatchObject({ engine: "yt-dlp", n: 2 });
    }),
  );

  it.live("takes the selected sound track from a DASH manifest", () =>
    Effect.gen(function* () {
      const { record, files } = yield* download(fixture.mediaLink("dash/manifest.mpd"), {
        kind: "audio",
        soundTracks: { _tag: "selected", languages: ["de"] },
      });
      expect(record["state"]["_tag"]).toBe("done");
      expect(streams(files[0]!)).toEqual([{ type: "audio", codec: "aac", language: "deu" }]);
    }),
  );

  it.live("takes the sound out of a muxed file for audio only", () =>
    Effect.gen(function* () {
      const { record, files } = yield* download(fixture.mediaLink("clip.mp4"), { kind: "audio" });
      expect(record["state"]["_tag"]).toBe("done");
      expect(path.extname(files[0]!)).toBe(".m4a");
      expect(streams(files[0]!).map((x) => [x.type, x.codec])).toEqual([["audio", "aac"]]);
    }),
  );

  it.live("converts to MP3 at the chosen bitrate", () =>
    Effect.gen(function* () {
      const { record, files } = yield* download(fixture.mediaLink("talk.mp4"), {
        kind: "audio",
        "container.audio": "mp3",
        audioBitrate: "320",
      });
      expect(record["state"]["failure"]).toBeUndefined();
      expect(record["state"]["_tag"]).toBe("done");
      expect(path.extname(files[0]!)).toBe(".mp3");
      expect(streams(files[0]!).map((x) => [x.type, x.codec])).toEqual([["audio", "mp3"]]);
    }),
  );

  it.live(
    "converts a VP9 video the site serves to H.264 and AAC in MP4 under Convert, naming what it was",
    () =>
      Effect.gen(function* () {
        const { record, files } = yield* download(fixture.mediaLink("clip.webm"), {
          "quality.codec": "h264",
          "convert.missing": true,
        });
        expect(record["state"]["failure"]).toBeUndefined();
        expect(record["state"]["_tag"]).toBe("done");
        expect(path.extname(files[0]!)).toBe(".mp4");
        expect(streams(files[0]!).map((x) => [x.type, x.codec])).toEqual([
          ["video", "h264"],
          ["audio", "aac"],
        ]);
        expect(record["notices"]).toContainEqual(
          expect.objectContaining({
            code: "picture_converted",
            params: { from: "vp9", to: "h264" },
          }),
        );
      }),
  );

  it.live(
    "Convert on a finished video makes an H.265 copy beside it that plays, and leaves the video as it was",
    () =>
      Effect.gen(function* () {
        // A copy of its own: another test here may have downloaded the clip.
        const source = yield* download(fixture.mediaLink("clip.mp4"), { duplicates: "again" });
        expect(source.record["state"]["_tag"]).toBe("done");
        const file = source.files[0]!;
        const was = fs.readFileSync(file);
        const result = yield* call("get", { ref: source.record["result"].ref });
        const convert = (result["actions"] as ReadonlyArray<Obj>).find(
          (a) => a["code"] === "convert",
        )!;
        const { _tag, ...payload } = convert["call"];
        const added = yield* call(_tag, {
          ...payload,
          choices: { ...payload.choices, "quality.codec": "h265" },
        });
        const copy = yield* settled(added["tasks"][0].ref);
        expect(copy.record["state"]["_tag"]).toBe("done");
        expect(path.dirname(copy.files[0]!)).toBe(path.dirname(file));
        expect(streams(copy.files[0]!).map((x) => x.codec)).toEqual(["hevc", "aac"]);
        playable(copy.files[0]!);
        expect(fs.readFileSync(file).equals(was)).toBe(true);
      }),
  );

  it.live("ends as a duplicate when the video it would make is had", () =>
    Effect.gen(function* () {
      const { manifest } = split("again");
      const first = yield* download(manifest, { kind: "video" });
      expect(first.record["state"]["_tag"]).toBe("done");
      expect(first.record["notices"].map((n: Obj) => n["code"])).not.toContain("duplicate");
      const again = yield* download(manifest, {
        folder: first.out,
      });
      expect(again.record["state"]["_tag"]).toBe("done");
      expect(again.record["notices"].map((n: Obj) => n["code"])).toContain("duplicate");
    }),
  );
});
