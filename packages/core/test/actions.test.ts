// The offer an action's plan resolves over is made from what Library records
// of its result (actions.ts): its media file's parts alone, so a plan never
// plans to fetch from a site an action doesn't ask.

import { expect, it } from "@effect/vitest";
import { offerOfResult } from "../src/actions.ts";

const item = { link: "https://fake.test/one", catalog: { title: "One" } };

it("a part no recorded format carries gets the file's own quality as its format", () => {
  const offer = offerOfResult(
    {
      parts: ["picture", "sound:und"],
      formats: [],
      container: "mkv",
      arrived: { height: 1080, videoCodec: "av1", audioCodec: "opus", duration: 12.5 },
    },
    item,
  );
  expect(offer.formats).toEqual([
    expect.objectContaining({
      carries: ["picture", "sound:und"],
      container: "mkv",
      height: 1080,
      videoCodec: "av1",
    }),
  ]);
  expect(offer.duration).toBe(12_500);
});

it("a video Convert made another codec of is offered in the codecs its file holds, not those fetched", () => {
  const offer = offerOfResult(
    {
      parts: ["picture", "sound"],
      formats: [
        { id: "v", carries: ["picture"], videoCodec: "vp9" },
        { id: "a", carries: ["sound"], audioCodec: "opus" },
      ],
      container: "mp4",
      arrived: { videoCodec: "h264", audioCodec: "aac" },
    },
    item,
  );
  expect(offer.formats.map((f) => [f.id, f.videoCodec, f.audioCodec])).toEqual([
    ["v", "h264", undefined],
    ["a", undefined, "aac"],
  ]);
});
