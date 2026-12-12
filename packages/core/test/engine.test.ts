import { expect, expectTypeOf, it } from "@effect/vitest";
import { Schema } from "effect";
import { Catalog, catalogFields } from "@arroxy/contract/values";
import type { Catalog as EngineCatalog } from "@arroxy/engine/values";

// The engine declares its catalog itself, so it depends only on Effect; this
// is what keeps it the contract's: the same fields, each of the same type.
it("the engine's catalog is the contract's catalog fields", () => {
  expectTypeOf<EngineCatalog>().toEqualTypeOf<typeof Catalog.Encoded>();
  // Every field, so a field only one side has fails here as well as in tsc.
  const every: Required<EngineCatalog> = {
    title: "The Pilot",
    artist: "Fixture Artist",
    album: "Morning Records",
    track: 3,
    show: "Fixture Show",
    season: 2,
    episode: 5,
    year: 2025,
    date: "2025-09-12",
    uploader: "Fixture Network",
    category: "Music",
  };
  expect(Object.keys(every).sort()).toEqual(Object.keys(catalogFields).sort());
  expect(Schema.decodeUnknownSync(Catalog)(every)).toEqual(every);
});
