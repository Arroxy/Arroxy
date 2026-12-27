// The names in a pasted text: one a line, without what a list puts around
// them. The lists are hand-written, as people paste them: a note, a
// tracklist from a video's description, a copied table.
import { expect, it } from "vitest";
import { nameLine, namesIn } from "../src/pasted-names.ts";

it("reads one name a line, dropping a list's numbers, bullets and times, keeping a length it gives and a number that is the name's own, and giving none for a line with a link", () => {
  const words = (text: string) => namesIn(text).map((n) => n.words);
  expect(
    words(
      "My list:\n1. Ana Vale - Paper Moon\n2) Mira Okafor – Glass River\n• 7 lanterns\n- [x] 1954\n03 - Slow Train\n\n---\nhttps://www.youtube.com/watch?v=abc and Harbour\n1954",
    ),
  ).toEqual([
    "My list:",
    "Ana Vale - Paper Moon",
    "Mira Okafor – Glass River",
    "7 lanterns",
    "1954",
    "Slow Train",
  ]);
  // A tracklist: where each starts says nothing of its length.
  expect(namesIn("0:00 Paper Moon\n[3:41] Glass River\n1:02:10 - Harbour")).toEqual([
    { words: "Paper Moon" },
    { words: "Glass River" },
    { words: "Harbour" },
  ]);
  expect(namesIn("Paper Moon 0:00\nGlass River 3:41")).toEqual([
    { words: "Paper Moon" },
    { words: "Glass River" },
  ]);
  // A copied table's numbers, and each song's length.
  expect(namesIn("1\tPaper Moon\t3:41\n2\t99 Kettles\t1:02:10\n3\tHarbour\t(4:05)")).toEqual([
    { words: "Paper Moon", length: 221_000 },
    { words: "99 Kettles", length: 3_730_000 },
    { words: "Harbour", length: 245_000 },
  ]);
  expect(words("1 - Paper Moon\n2 - Glass River")).toEqual(["Paper Moon", "Glass River"]);
  expect(words("My list\n1 - Paper Moon\n3 - Glass River\n1954 - Ana Doe")).toEqual([
    "My list",
    "Paper Moon",
    "Glass River",
    "1954 - Ana Doe",
  ]);
  expect(words("7 lanterns\n8 Rivers")).toEqual(["7 lanterns", "8 Rivers"]);
  expect(words("01 Paper Moon\n03 Glass River")).toEqual(["Paper Moon", "Glass River"]);
  expect(words("0:00 - 3:41 Paper Moon\n3:41 - 7:20 Glass River")).toEqual([
    "Paper Moon",
    "Glass River",
  ]);
  // One time or number alone may be the name's own, but a length put back into the text is read again.
  expect(words("004 Lantern Theme\nPaper Moon")).toEqual(["004 Lantern Theme", "Paper Moon"]);
  for (const length of [221_000, 3_730_000, 45_000])
    expect(namesIn(nameLine({ words: "Paper Moon", length }))).toEqual([
      { words: "Paper Moon", length },
    ]);
  expect(words("Jo Doe - 6:52\nPaper Moon")).toEqual(["Jo Doe - 6:52", "Paper Moon"]);
});
