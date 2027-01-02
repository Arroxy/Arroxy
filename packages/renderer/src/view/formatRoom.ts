// How much room each kind of format takes in a question's panel, in units of
// the text (`useRoom`): what stands beside what follows from it (columns.ts).
import type { FormatBlock } from "./chooseOrder.ts";
import type { Block } from "./columns.ts";

/** The width of the picture's column of heights. */
export const LABEL = 3;
// One codec's cards with the space beside them.
const CODEC = 5.5;
/** The width of the picture's grid, by its codec columns. */
export const pictureNeeds = (columns: number) => LABEL + CODEC * columns;
// A card's height, or a line of ticks', with the space under it, and what either is wide.
const CARD = 2.875;
const TICKS = 1.75;
const CELL = 8.5;
const rowsOf = (count: number, width: number) =>
  Math.ceil(count / Math.max(1, Math.floor(width / CELL)));

/**
 * The blocks of a download, in Arroxy's order; none for what it hasn't got.
 * `picture`: its codec columns and the most cards one under another;
 * `sound`: the most formats one of its tracks has; `together` and
 * `subtitles`: how many there are.
 */
export const formatRoom = (of: {
  readonly picture?: { readonly columns: number; readonly cards: number } | undefined;
  readonly sound?: number | undefined;
  readonly together?: number | undefined;
  readonly subtitles?: number | undefined;
  readonly part?: boolean;
}): ReadonlyArray<Block<FormatBlock>> => {
  const { picture, sound, together, subtitles } = of;
  const blocks: ReadonlyArray<Block<FormatBlock> | undefined> = [
    picture && {
      id: "picture",
      // The codec's buttons under it are as wide as three columns.
      needs: pictureNeeds(Math.max(3, picture.columns)),
      tall: () => 8 + CARD * picture.cards,
      leads: true,
    },
    sound === undefined
      ? undefined
      : { id: "sound", needs: 12.5, tall: () => 7.5 + CARD * Math.min(5, sound), leads: true },
    together === undefined
      ? undefined
      : { id: "together", needs: 12.5, tall: (w) => 2 + CARD * rowsOf(together, w) },
    subtitles === undefined
      ? undefined
      : {
          id: "subtitles",
          needs: 18,
          tall: (w) => 5 + TICKS * rowsOf(subtitles, w),
          spreads: true,
        },
    of.part ? { id: "part", needs: 18, tall: () => 3 } : undefined,
  ];
  return blocks.filter((b) => b !== undefined);
};

/** Those of an ordinary video, where no download is at hand: 8 heights in 3 codecs, 22 subtitle languages. */
export const ordinaryVideo = formatRoom({
  picture: { columns: 3, cards: 8 },
  sound: 3,
  together: 1,
  subtitles: 22,
  part: true,
});
