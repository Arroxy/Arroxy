// What the rule takes for a name, over real answers of YouTube's search
// (fixtures/name-searches.json, its songs and films renamed).  How a pasted
// name's search asks, waits and says its doubt is lists.test.ts's.
import * as fs from "node:fs";
import { expect, it } from "vitest";
import { matchOf } from "../src/match.ts";

const { names } = JSON.parse(
  fs.readFileSync(new URL("./fixtures/name-searches.json", import.meta.url), "utf8"),
) as {
  names: ReadonlyArray<{
    name: string;
    right: ReadonlyArray<number>;
    results: ReadonlyArray<{ title: string; by: string; seconds: number }>;
  }>;
};

// The top result alone is wrong for two of them: an official live take.
it("takes a right result, with no doubt told, for each of 60 names of songs, talks, trailers and how-tos as YouTube answered them", () => {
  const wrong = names.flatMap(({ name, right, results }) => {
    const taken = matchOf(
      { words: name },
      results.map((r) => ({ title: r.title, by: r.by, duration: r.seconds * 1000 })),
    )!;
    return right.includes(taken.at + 1) && taken.doubt === undefined
      ? []
      : [{ name, took: results[taken.at]!.title, doubt: taken.doubt }];
  });
  expect(names).toHaveLength(60);
  expect(wrong).toEqual([]);
});

it("doubts a karaoke, an extended take and a full album where nothing else is there", () => {
  const doubt = (words: string, title: string) =>
    matchOf({ words }, [{ title, by: "Someone", duration: 200_000 }])?.doubt?.version;
  expect(doubt("Лиман Орисі - Обрії", "Лиман Орисі — Обрії (Караоке)")).toBe("караоке");
  expect(doubt("Ana - Paper Moon", "Ana - Paper Moon (Extended)")).toBe("extended");
  expect(doubt("Ana - Paper Moon", "Ana - Paper Moon | Full Album HD")).toBe("full album");
});
