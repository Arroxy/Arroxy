// The fixture site's reader: pages made here, the same each time, which a dev
// or test core's screens browse (fixture.ts).

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import { fixturePages } from "@arroxy/pages/fixture";

// A reader makes no request: its client is never used.
const none = {} as HttpClient.HttpClient;
const read = (address: string, token?: string) =>
  fixturePages.read(
    (fixturePages.recognize(address) as { canonical: string }).canonical,
    token,
    none,
  );

it("an address of the fixture site is a channel, a playlist, a search or a video's page, each by its canonical form", () => {
  expect(fixturePages.recognize("http://fixture.test/channel/abc")).toEqual({
    viewable: true,
    kind: "channel",
    canonical: "http://fixture.test/channel/abc/videos",
  });
  expect(fixturePages.recognize("http://fixture.test/channel/abc/videos")).toMatchObject({
    canonical: "http://fixture.test/channel/abc/videos",
  });
  expect(fixturePages.recognize("http://fixture.test/list/pl")).toMatchObject({ kind: "playlist" });
  expect(fixturePages.recognize("http://fixture.test/results?q=cats%20and%20dogs")).toMatchObject({
    kind: "search",
    search: { words: "cats and dogs" },
  });
  expect(fixturePages.recognize("http://fixture.test/item/x")).toEqual({
    viewable: true,
    kind: "watch",
    canonical: "http://fixture.test/item/x",
  });
  for (const other of [
    "http://fixture.test/item/x/file",
    "http://fixture.test/results",
    "https://www.youtube.com/@x",
    "not an address",
  ])
    expect(fixturePages.recognize(other), other).toEqual({ viewable: false, reason: "no_page" });
});

it.effect("a search carries its words, and a missing channel is gone", () =>
  Effect.gen(function* () {
    const found = yield* read("http://fixture.test/results?q=cats");
    expect(found.header).toMatchObject({ kind: "search", words: "cats" });
    const gone = yield* Effect.flip(read("http://fixture.test/channel/gone"));
    expect(gone).toMatchObject({ _tag: "gone" });
  }),
);

it.effect(
  "a video's page gives its details and chapters, its channel by the item's id, and the channel's next videos beside it; a premiere says when it starts",
  () =>
    Effect.gen(function* () {
      const watched = yield* read("http://fixture.test/item/alpha-2");
      expect(watched.header).toMatchObject({
        kind: "watch",
        title: "Video 3 of alpha",
        channel: { name: "Channel alpha", link: "http://fixture.test/channel/alpha" },
        live: false,
        chapters: [
          { title: "Intro", start: 0 },
          { title: "Workshop", start: 20 },
          { title: "Outro", start: 90 },
        ],
      });
      expect(watched.header).not.toHaveProperty("starts");
      expect(watched.rows.map((r) => r.link)).toEqual(
        [3, 4, 5, 6].map((n) => `http://fixture.test/item/alpha-${n}`),
      );
      expect(watched.next).toBeUndefined();
      const own = yield* read("http://fixture.test/item/subtitled");
      expect(own.header).toMatchObject({
        title: "Fixture subtitled",
        channel: { name: "Channel fixture" },
      });
      const soon = yield* read("http://fixture.test/item/soon-1");
      expect(soon.header).toMatchObject({ starts: "Tomorrow at 10:00" });
    }),
);
