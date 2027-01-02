import { expect, it } from "vitest";
import { EVERY, makeSpeeds } from "../src/torrents/speeds.ts";

const at = (n: number) => 1_000_000 * EVERY + n * EVERY;

it("the last ten minutes of a torrent's speeds, with what it stood still", () => {
  const speeds = makeSpeeds();
  expect(speeds.of("a", at(0))).toBeUndefined();
  speeds.add("a", at(0), 10.4, 1);
  // The last word of a sample's time stands.
  speeds.add("a", at(0) + EVERY - 1, 20, 2);
  expect(speeds.of("a", at(0))).toEqual({ every: EVERY, down: [20], up: [2] });
  // Nobody tells what stays the same.
  speeds.add("a", at(3), 30, 3);
  expect(speeds.of("a", at(3))?.down).toEqual([20, 20, 20, 30]);
  // Nothing is heard of one that is paused, and then it goes on.
  speeds.add("a", at(8), 40, 4);
  expect(speeds.of("a", at(8))?.up).toEqual([2, 2, 2, 3, 3, 3, 3, 0, 4]);
  // A clock set back loses nothing, and goes on from there.
  speeds.add("a", at(5), 50, 5);
  expect(speeds.of("a", at(5))?.up).toEqual([2, 2, 2, 3, 3, 3, 3, 0, 5]);
  expect(speeds.of("a", at(200))?.down).toHaveLength(204);
  const late = speeds.of("a", at(304))!;
  expect([late.down.length, late.down[0], late.down[3], late.down[4]]).toEqual([300, 50, 50, 0]);
  expect(speeds.of("a", at(400))).toBeUndefined();
  // Another has its own, and one that is removed none.
  speeds.add("b", at(400), 1, 1);
  speeds.forget("b");
  expect(speeds.of("b", at(400))).toBeUndefined();
});

it("one that is read again and again after it stopped stands still, too", () => {
  const speeds = makeSpeeds();
  speeds.add("a", at(0), 100, 0);
  for (let n = 1; n < 20; n++) speeds.of("a", at(n));
  expect(speeds.of("a", at(20))?.down.slice(0, 6)).toEqual([100, 100, 100, 100, 0, 0]);
  expect(speeds.of("a", at(20))?.down.at(-1)).toBe(0);
});
