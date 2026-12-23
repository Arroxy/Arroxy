// What a report says of a download by itself (recentDownloads.ts): the names
// it may give a site, and the choices whose value it tells.  The rows of real
// downloads are tested with the tasks (tasks.test.ts).

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { choiceFields } from "@arroxy/contract/choices";
import { siteSaid } from "../src/knownSites.ts";
import { makeRecentDownloads, SAID } from "../src/recentDownloads.ts";
import { rules } from "./rules.ts";

it.each([
  { host: "youtube", said: "youtube" },
  { host: "moewalls.com", said: "moewalls.com" },
  // Only the main domain: a subdomain can hold a person's name.
  { host: "ann.moewalls.com", said: "moewalls.com" },
  // A server of someone's own, whatever it runs or is called.
  { host: "media.ann-smith.org", said: undefined },
  { host: "moewalls.com.ann-smith.org", said: undefined },
  { host: "ann.duckdns.org", said: undefined },
  { host: "192.168.1.5", said: undefined },
  { host: "nas.local", said: undefined },
  { host: "moewalls.com:8096", said: undefined },
])("a report names the site $host as $said", ({ host, said }) => {
  expect(siteSaid(host, rules.ruled(host))).toBe(said);
});

it("each choice's value is told in a report or kept back on purpose, a new one until someone decides", () => {
  const keptBack = Object.keys(choiceFields).filter((k) => SAID[k] === undefined);
  expect(keptBack.filter((k) => !/^(?:names|filter)\./.test(k)).sort()).toEqual(
    ["files", "folder", "liveEnd", "quality.formats", "subtitles.tracks"].sort(),
  );
});

it("a report tells languages only as languages, never a word typed in their place", () => {
  const said = SAID["subtitles.languages"]!;
  expect(said("auto")).toBe(true);
  expect(said(["en", "pt-BR"])).toBe(true);
  expect(said(["en", "annsvideo"])).toBe(false);
});

// The tasks stubbed: which one comes first is this module's own rule.
it.effect(
  "the ten newest go, the download a report is about first however old it is, once, and one that is gone changes nothing",
  () =>
    Effect.gen(function* () {
      const task = (n: number) => ({
        added: { at: `2026-01-0${n}T00:00:00Z` },
        state: { _tag: "done", ended: `2026-01-0${n}T00:00:00Z` },
        input: { _tag: "link", url: "https://moewalls.com/x" },
        item: { site: "moewalls.com", id: "x" },
        steps: [],
        resolved: {},
        notices: [],
      });
      const tasks: Record<string, unknown> = { old: task(1), b: task(3), c: task(4) };
      for (let n = 0; n < 9; n++) tasks[`more-${n}`] = task(5);
      const ended = { ids: ["c", "b"] };
      const recent = makeRecentDownloads({
        tasks: {
          page: (where: { readonly listTask?: boolean }) =>
            Effect.succeed({
              rows: where.listTask === false ? ended.ids.map((id) => ({ t: { id } })) : [],
            }),
          taskRecord: (id: string) => Effect.succeed(tasks[id]),
          givenTo: () => Effect.succeed({}),
        } as never,
        rules,
        fetchedBy: () => Effect.succeed(undefined),
      });
      const days = (about?: string) =>
        Effect.map(recent(about), (rows) => rows.map((r) => r.at.slice(8, 10)));
      expect(yield* days()).toEqual(["04", "03"]);
      expect(yield* days("old")).toEqual(["01", "04", "03"]);
      expect(yield* days("b")).toEqual(["03", "04"]);
      expect(yield* days("gone")).toEqual(["04", "03"]);
      ended.ids = [...Array.from({ length: 9 }, (_, n) => `more-${n}`), "c", "b"];
      const nine = Array.from({ length: 9 }, () => "05");
      expect(yield* days()).toEqual([...nine, "04"]);
      expect(yield* days("old")).toEqual(["01", ...nine]);
    }),
);
