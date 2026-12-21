// The screenshot check: on the intake's own captured files, Chromium's
// encoder output, which carries an ICCP chunk the intake refuses, must come
// out as the same files stripped by the intake's script, byte for byte.

import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { stripWebp } from "../src/webp.ts";
import { riff, stillOf, vp8l, vp8x } from "./webpMake.ts";

const SIDE = 2560;
const strip = (b: Uint8Array) => stripWebp(b, SIDE);

const file = (name: string) =>
  new Uint8Array(fs.readFileSync(new URL(`./fixtures/webp/${name}.webp`, import.meta.url)));

const pic = vp8l(64, 64);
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

  it("refuses an animation, by its flag and by its chunks", () => {
    expect(strip(riff(vp8x(0x02), pic))).toBeUndefined();
    expect(strip(riff(vp8x(0x02), ["ANIM", [0, 0, 0, 0, 0, 0]], ["ANMF", pic[1]]))).toBeUndefined();
    expect(strip(riff(vp8x(0), ["ANMF", pic[1]]))).toBeUndefined();
  });

  it("takes a file of 2 000 000 bytes", () => {
    expect(strip(stillOf(2_000_000))).toBeDefined();
  });
});
