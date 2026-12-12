// The screenshot check: on the intake's own captured files, Chromium's
// encoder output, which carries an ICCP chunk the intake refuses, must come
// out as the same files stripped by the intake's script, byte for byte.

import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { stripWebp } from "../src/webp.ts";
import { riff, stillOf, vp8, vp8l, vp8x } from "./webpMake.ts";

const SIDE = 2560;
const strip = (b: Uint8Array) => stripWebp(b, SIDE);

const file = (name: string) =>
  new Uint8Array(fs.readFileSync(new URL(`./fixtures/webp/${name}.webp`, import.meta.url)));

const pic = vp8l(64, 64);
const lossy = vp8(64, 64);
describe("stripping a screenshot", () => {
  it.each(["alpha", "opaque", "lossless"])(
    "takes Chromium's %s file to the intake's stripped form",
    (name) => {
      const out = strip(file(`chromium-${name}`));
      expect(out && Buffer.from(out).equals(Buffer.from(file(`stripped-${name}`)))).toBe(true);
    },
  );

  it("passes an already stripped file unchanged", () => {
    expect(strip(file("stripped-alpha"))).toEqual(file("stripped-alpha"));
  });

  it("takes a lone picture chunk and a VP8X with an optional ALPH before VP8", () => {
    expect(strip(riff(pic))).toBeDefined();
    expect(strip(riff(lossy))).toBeDefined();
    expect(strip(riff(vp8x(0x10), ["ALPH", [1, 2, 3, 4]], lossy))).toBeDefined();
  });

  it("drops EXIF and XMP too, and their flags", () => {
    const out = strip(riff(vp8x(0x10 | 0x08 | 0x04), ["EXIF", [1, 2]], ["XMP ", [3]], pic));
    expect(out).toEqual(riff(vp8x(0x10), pic));
  });

  it("refuses an animation, by its flag and by its chunks", () => {
    expect(strip(riff(vp8x(0x02), pic))).toBeUndefined();
    expect(strip(riff(vp8x(0x02), ["ANIM", [0, 0, 0, 0, 0, 0]], ["ANMF", pic[1]]))).toBeUndefined();
    expect(strip(riff(vp8x(0), ["ANMF", pic[1]]))).toBeUndefined();
  });

  it("takes a picture of 2560 pixels on its long side and refuses 2561, by each header", () => {
    expect(strip(riff(vp8l(2560, 100)))).toBeDefined();
    expect(strip(riff(vp8l(100, 2561)))).toBeUndefined();
    expect(strip(riff(vp8(2560, 1)))).toBeDefined();
    expect(strip(riff(vp8(2561, 1)))).toBeUndefined();
    // The VP8X canvas counts too, whatever the picture chunk says.
    expect(strip(riff(vp8x(0, 2560, 2560), vp8l(64, 64)))).toBeDefined();
    expect(strip(riff(vp8x(0, 2561, 64), vp8l(64, 64)))).toBeUndefined();
    // A header that isn't a picture's (the lossy start code) is no picture.
    expect(strip(riff(["VP8 ", Array.from({ length: 12 }, () => 0)]))).toBeUndefined();
  });

  it("takes a file of 2 000 000 bytes", () => {
    expect(strip(stillOf(2_000_000))).toBeDefined();
  });

  it("refuses what is not a WebP, a wrong size, trailing bytes and an unknown chunk", () => {
    expect(strip(new Uint8Array(Buffer.from("\x89PNG\r\n\x1a\n".padEnd(40, "x"))))).toBeUndefined();
    expect(strip(new Uint8Array(0))).toBeUndefined();
    const good = riff(pic);
    expect(strip(good.subarray(0, good.length - 1))).toBeUndefined();
    expect(strip(new Uint8Array([...good, 0, 0]))).toBeUndefined();
    expect(strip(riff(pic, ["JUNK", [1, 2]]))).toBeUndefined();
    expect(strip(riff(["VP8L", [1, 2]]))).toBeUndefined();
    expect(strip(riff(vp8x(0), lossy, pic))).toBeUndefined();
  });
});
