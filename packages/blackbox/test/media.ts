// Real media for the journeys that run the real tools, made at test start
// by the FFmpeg the dev tools cache holds, so the fixture site serves what
// a real site would: a muxed MP4 (twice, as two items), a muxed VP9 WebM,
// an MP3, a DASH
// manifest with one picture stream and two sound tracks in two languages,
// and DASH manifests that name one picture file and one sound file whole,
// as YouTube's do, which yt-dlp fetches with plain requests and ranges.
// Only the arroxy dev sandbox has the tools (media.tools.test.ts).

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const SECONDS = "3";
const picture = ["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=30:duration=${SECONDS}`];
const tone = (hz: number) => ["-f", "lavfi", "-i", `sine=frequency=${hz}:duration=${SECONDS}`];

// A manifest naming `picture.mp4` and `sound.m4a` beside it, each whole.
const wholeFiles = (seconds: number, width: number, height: number) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" minBufferTime="PT2S"
  mediaPresentationDuration="PT${seconds}S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <Representation id="picture" codecs="avc1.64000d" width="${width}" height="${height}"
        frameRate="30" bandwidth="4000000">
        <BaseURL>picture.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4" lang="en">
      <Representation id="sound" codecs="mp4a.40.2" audioSamplingRate="48000" bandwidth="128000">
        <BaseURL>sound.m4a</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>
`;

// The whole-file DASH items under `split/`, one folder each, so no journey
// meets another's result or requests: a 320×180 picture of noise, several
// megabytes, for a fetch to stop partway through, with its sound.  `next/`
// holds another picture, 256×144, for a file that changes at its site.
// `long/` runs four hours of a still, silent picture: over a million
// packets, so merging them takes FFmpeg seconds, long enough to stop it
// partway, while fetching them stays as short as that allows.
export const SPLIT = [
  "paused",
  "killed",
  "ended",
  "dropped",
  "ignored",
  "changed",
  "again",
  "tool",
] as const;

// Writes the media into `folder` and returns it.  `ffmpeg` is the binary's
// path; `env` is what its manifest entry adds, such as Linux's library path.
export const makeMedia = (
  ffmpeg: string,
  folder: string,
  env: { readonly [k: string]: string } = {},
): string => {
  const run = (args: ReadonlyArray<string>, cwd?: string) =>
    execFileSync(ffmpeg, ["-nostdin", "-hide_banner", "-v", "error", "-y", ...args], {
      env: { PATH: "/usr/bin:/bin", ...env },
      ...(cwd === undefined ? {} : { cwd }),
    });
  const split = (name: string) => {
    const dir = path.join(folder, "split", name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const noise = (seconds: number, size: string, out: string) =>
    run([
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${size}:rate=30:duration=${seconds},noise=alls=60:allf=t+u`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "10",
      "-pix_fmt",
      "yuv420p",
      out,
    ]);
  const first = split(SPLIT[0]);
  noise(4, "320x180", path.join(first, "picture.mp4"));
  run([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=4",
    "-c:a",
    "aac",
    path.join(first, "sound.m4a"),
  ]);
  fs.writeFileSync(path.join(first, "manifest.mpd"), wholeFiles(4, 320, 180));
  for (const name of SPLIT.slice(1))
    for (const f of ["picture.mp4", "sound.m4a", "manifest.mpd"])
      fs.copyFileSync(path.join(first, f), path.join(split(name), f));
  noise(3, "256x144", path.join(split("next"), "picture.mp4"));

  // Ten minutes made once, then looped by copying packets, which is fast.
  const long = split("long");
  const fourHours = (input: ReadonlyArray<string>, codec: ReadonlyArray<string>, out: string) => {
    const piece = path.join(long, `piece-${out}`);
    run([...input, ...codec, piece]);
    run(["-stream_loop", "23", "-i", piece, "-c", "copy", path.join(long, out)]);
    fs.rmSync(piece);
  };
  fourHours(
    ["-f", "lavfi", "-i", "color=c=black:size=64x36:rate=25:duration=600"],
    ["-c:v", "libx264", "-preset", "ultrafast", "-g", "250", "-pix_fmt", "yuv420p"],
    "picture.mp4",
  );
  fourHours(
    ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "600"],
    ["-c:a", "aac"],
    "sound.m4a",
  );
  fs.writeFileSync(path.join(long, "manifest.mpd"), wholeFiles(4 * 3600, 64, 36));
  fs.mkdirSync(path.join(folder, "dash"), { recursive: true });
  run([
    ...picture,
    ...tone(440),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    path.join(folder, "clip.mp4"),
  ]);
  // The same clip under another name: another item, for a journey that
  // must not meet a result another journey made of the clip.
  fs.copyFileSync(path.join(folder, "clip.mp4"), path.join(folder, "talk.mp4"));
  // H.264 and AAC in Matroska, which an Automatic file format makes an MP4 of.
  run(["-i", path.join(folder, "clip.mp4"), "-c", "copy", path.join(folder, "clip.mkv")]);
  run([...tone(660), "-c:a", "libmp3lame", "-b:a", "128k", path.join(folder, "song.mp3")]);
  // A muxed WebM, VP9 and Opus, as a site serving no H.264 would.
  run([
    ...picture,
    ...tone(440),
    "-c:v",
    "libvpx-vp9",
    "-deadline",
    "realtime",
    "-b:v",
    "300k",
    "-c:a",
    "libopus",
    "-shortest",
    path.join(folder, "clip.webm"),
  ]);
  run(
    [
      ...picture,
      ...tone(440),
      ...tone(880),
      "-map",
      "0:v",
      "-map",
      "1:a",
      "-map",
      "2:a",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-metadata:s:a:0",
      "language=eng",
      "-metadata:s:a:1",
      "language=deu",
      "-f",
      "dash",
      "-use_template",
      "1",
      "-use_timeline",
      "1",
      "-adaptation_sets",
      "id=0,streams=v id=1,streams=1 id=2,streams=2",
      // Named bare, in its folder: the DASH muxer puts the segments where
      // the name's last `/` says, and a Windows path has none.
      "manifest.mpd",
    ],
    path.join(folder, "dash"),
  );
  return folder;
};
