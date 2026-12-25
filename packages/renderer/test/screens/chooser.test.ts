// The playlist chooser on a real core: which videos of a list a
// person downloads, as the side pane shows a list's question.
// Shows: details.
import type { Browser, Locator } from "playwright";
import { Effect, Stream } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const listOf = (details: Locator) => details.getByRole("grid", { name: "Which videos?" });
// Answering a queued list's question leaves its pane on that download's details.
const showsDetails = (details: Locator) =>
  expect(details.getByRole("tab", { name: "Choices" })).toBeVisible();
const restOf = (details: Locator) => listOf(details).getByRole("row", { name: /not listed yet/ });
/** An entry's row by its title, through the find box, as rows are drawn only near the scroll. */
const entryOf = async (details: Locator, title: string) => {
  await details.getByRole("searchbox", { name: "Find by title" }).fill(title);
  const r = listOf(details).getByRole("row", { name: new RegExp(title) });
  await r.waitFor();
  return r;
};
type Item = { readonly site: string; readonly id: string };
type Decided = {
  readonly records: ReadonlyArray<{
    readonly leadsTo: Item;
    readonly decisions: ReadonlyArray<{
      readonly decision: {
        readonly _tag: string;
        readonly reason?: { readonly code: string };
        readonly task?: { readonly _tag: string; readonly id?: string };
      };
    }>;
  }>;
};
type Session = Effect.Success<ReturnType<typeof connect>>;
/**
 * What `read` finds once `done` holds of it or the scenario's list task has
 * ended, read after that task's changes, at the newest each time. Each
 * entry the walk decides, by the answer, its listing or an entry probe, and
 * each task it adds for one, comes with a change of the list's task; entry
 * probes queue for their slots, so on a slow machine the last comes seconds
 * after Download.
 */
const walked = <A>(
  scenario: { readonly data: string; readonly refs: ReadonlyArray<object> },
  read: (s: Session) => Effect.Effect<A>,
  done: (a: A) => boolean,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        const seen = yield* s.watch({ of: scenario.refs[0] } as never).pipe(
          Stream.filter((e) => (e as { readonly _tag: string })._tag === "record"),
          // Only the newest change: `read` calls over this same session,
          // and while it runs the watch's events wait in its buffer of 16.
          // A burst that overflows it stops the session reading, so
          // `read`'s answer never arrives and the session ends as a daemon
          // that sent nothing.
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect((e) =>
            Effect.map(read(s), (a) => ({
              a,
              ended: ["done", "failed", "cancelled"].includes(
                (e as { readonly record: { readonly state: { readonly _tag: string } } }).record
                  .state._tag,
              ),
            })),
          ),
          Stream.filter(({ a, ended }) => ended || done(a)),
          Stream.runHead,
        );
        return seen._tag === "Some" ? seen.value.a : yield* read(s);
      }),
    ),
  );
/**
 * What the core decided for each of the items `ids` names, on the list's
 * site, read as a user's agent does: `kept`, or the code it turned it away
 * with, once every item has its decision or the list's task has ended; an
 * item its walk never reached is missing.
 */
const decided = (
  scenario: { readonly data: string; readonly refs: ReadonlyArray<object> },
  ids: ReadonlyArray<string>,
) =>
  walked(
    scenario,
    (s) =>
      Effect.gen(function* () {
        const find = (where: object) =>
          s.call("find", { of: { _tag: "entry", where } } as never) as Effect.Effect<Decided>;
        // The site, as any entry leads to it.
        const site = (yield* find({})).records[0]?.leadsTo.site;
        if (site === undefined) return {};
        const these = yield* find({ item: ids.map((id) => ({ site, id })) });
        return Object.fromEntries(
          these.records.flatMap((e) =>
            e.decisions.map(({ decision: d }) => [e.leadsTo.id, d.reason?.code ?? d._tag]),
          ),
        ) as Record<string, string>;
      }),
    (d) => ids.every((id) => id in d),
  );

test("Download keeps every video but the one unticked, once more are listed, the ones still not listed included", async () => {
  const { page, scenario } = await journey(browser, "list-short-pages");
  const details = await openDetails(page);
  await listOf(details)
    .getByRole("row", { name: /Fixture p001/ })
    .click();
  await expect(details.getByText("4 of 5 ticked")).toBeVisible();
  await restOf(details)
    .getByRole("button", { name: /^List \d+ more$/ })
    .click();
  await expect(await entryOf(details, "Fixture p003")).toBeVisible();
  await details.getByRole("button", { name: "Download 4 videos" }).click();
  await showsDetails(details);
  // The walk lists the rest after the answer, deciding each entry it lists:
  // p005 wasn't listed when the answer was sent, the pane having listed to p004.
  expect(await decided(scenario, ["p001", "p002", "p005"])).toEqual({
    p001: "not_picked",
    p002: "kept",
    p005: "kept",
  });
});

test("a list's Download that would start an unknown number of downloads asks the yes in place first: Back or Escape steps back to the question", async () => {
  const { page, a11y } = await journey(browser, "uncounted-question");
  const core = await routeCore(page);
  // The pane's own copy of the list's task, whole, comes only once the yes is asked.
  const whole = core.hold((asks) => /"of":\{"_tag":"task","id":/.test(asks));
  const details = await openDetails(page);
  const download = details.getByRole("button", { name: "Download", exact: true });
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  // The list can't be counted: its count says how many of the listed are ticked, and the rest.
  await expect(details.getByText(/^\d+ of \d+ listed ticked, and the rest/)).toBeVisible();
  await download.click();
  await expect(ask).toHaveAccessibleDescription("Arroxy can't count them before they start.");
  // Not Start them: a second Enter on Download must start nothing.
  await expect(ask.getByRole("button", { name: "Back" })).toBeFocused();
  expect(whole.asked).toBeGreaterThan(0);
  whole.release();
  await core.answered();
  await a11y("a list's answer asking the yes to its size");

  await ask.getByRole("button", { name: "Back" }).click();
  await expect(ask).toBeHidden();
  await expect(download).toBeFocused();
  await download.click();
  await expect(ask.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toBeHidden();
  await expect(listOf(details)).toBeVisible();
  await expect(download).toBeFocused();
});
