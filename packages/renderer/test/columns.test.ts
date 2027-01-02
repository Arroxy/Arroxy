// The blocks of Choose first as an ordinary video makes them.
import { describe, expect, it } from "vitest";
import { type Block, columnsOf } from "../src/view/columns.ts";
import { ordinaryVideo } from "../src/view/formatRoom.ts";

const block = (id: string) => ordinaryVideo.find((b) => b.id === id)!;
const picture = block("picture");
const sound = block("sound");
const together = block("together");
const subtitles = block("subtitles");
const part = block("part");
const shown = (blocks: ReadonlyArray<Block<string>>, room: number) =>
  columnsOf(blocks, room)
    .map((row) => row.map((c) => c.ids.join("+")).join(" | "))
    .join(" / ");

describe("the blocks of a panel side by side", () => {
  const usual = [picture, sound, together, subtitles, part];
  it.each([
    [61, "picture | sound+together | subtitles+part"],
    [48, "picture | sound+together / subtitles / part"],
    [34.5, "picture | sound+together / subtitles / part"],
    [21, "picture / sound / together / subtitles / part"],
  ])("in %s rem, the usual order stands as %s", (room, as) => {
    expect(shown(usual, room)).toBe(as);
  });

  it("keeps the person's order, whatever it is, and leaves no block out", () => {
    for (const order of [
      [sound, picture, together, subtitles, part],
      [subtitles, picture, sound, together, part],
      [part, together, subtitles, sound, picture],
    ])
      for (const room of [0, 12, 21, 34.5, 48, 61, 120])
        expect(columnsOf(order, room).flatMap((row) => row.flatMap((c) => c.ids))).toEqual(
          order.map((b) => b.id),
        );
  });

  it("never makes the columns of a row wider together than the room", () => {
    for (const room of [34.5, 48, 61, 120])
      for (const row of columnsOf(usual, room))
        expect(row.reduce((sum, c) => sum + c.width, 1.5 * (row.length - 1))).toBeLessThanOrEqual(
          room + 1e-9,
        );
  });
});
