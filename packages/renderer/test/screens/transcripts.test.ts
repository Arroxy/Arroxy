// The Transcripts page on a real core, as a user looks for what a video said.
// Shows: transcripts, details.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { withCore } from "./atScale.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

// oxlint-disable-next-line typescript/no-explicit-any -- the contract's records, read as JSON
type Rec = any;

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("Transcripts finds the videos that say a word, and a press on a place opens the text there, of one removed from Downloads too, the list staying where it was scrolled", async () => {
  // So little height that the two videos found don't fit.
  const { page: p, scenario, a11y } = await journey(browser, "fresh", { width: 1100, height: 240 });
  await withCore(scenario.data, (c) => {
    const call = (method: string, payload: object): Effect.Effect<Rec, unknown> =>
      c.call(method, payload);
    return Effect.gen(function* () {
      const [older] = yield* Effect.forEach(["subtitled", "watch-0"], (id) =>
        Effect.gen(function* () {
          const { tasks } = yield* call("add", {
            inputs: [{ _tag: "link", url: `http://fixture.test/item/${id}` }],
            choices: { kind: "subtitles" },
          });
          const ref = { _tag: "task", id: tasks[0].ref.id };
          yield* call("wait", { ref });
          return ref;
        }),
      );
      yield* call("remove", { batch: [{ ref: older }] });
    });
  });
  await p.getByRole("button", { name: "Transcripts", exact: true }).click();
  await p.getByRole("searchbox", { name: "Search what your videos say" }).fill("workshop");
  await expect(p.getByText("Found in 2 videos")).toBeVisible();
  const last = p.getByRole("list", { name: "Where it says it" }).last().getByRole("button");
  await last.scrollIntoViewIfNeeded();
  await last.click();
  // In the Library's details, as Downloads has none of it any more.
  const pane = p.getByRole("complementary", { name: "Details from the Library" });
  await expect(pane.locator("mark")).toHaveText("workshop");
  await expect(pane.getByText("Thanks for watching.")).toBeAttached();
  await a11y("a place found");
  await expect(last).toBeInViewport();
  await pane.getByRole("button", { name: /^Close/ }).click();
  await expect(pane).toHaveCount(0);
  await expect(last).toBeInViewport();
  // Its files removed by an agent, say: no download tells of it.
  await withCore(scenario.data, (c) => {
    const call = (method: string, payload: object): Effect.Effect<Rec, unknown> =>
      c.call(method, payload);
    return Effect.gen(function* () {
      const found = yield* call("find", {
        of: { _tag: "result", where: { text: "workshop", kind: ["subtitles"] } },
      });
      const gone = found.records.find((r: Rec) => r.item?.id === "subtitled");
      yield* call("remove", { batch: [{ ref: gone.ref }] });
    });
  });
  await expect(p.getByText("Found in 1 video")).toBeVisible();
});
