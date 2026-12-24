// The queue on a real core: Pause, Resume and Resume all, and a long list's
// pictures and redraws.
// Shows: queue, upgrade.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { withCore } from "./atScale.ts";
import { journey } from "./journey.ts";
import { bringEverythingOver } from "./oldArroxy.ts";
import { countRedraws } from "./redraws.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("with every download paused by its add, the queue's line offers Resume all, saying how many, before Pause downloads; paused, the banner says the three stay paused beside the one Resume downloads, which leaves them paused; Resume all starts them", async () => {
  const { page, a11y } = await journey(browser, "paused-add");
  const held = page.getByText("Paused with the 2 other downloads added with it");
  await expect(held).toHaveCount(3);
  const resumeAll = page.getByRole("button", { name: "Resume all (3 downloads)" });
  const pause = page.getByRole("button", { name: "Pause downloads" });
  const resume = page.getByRole("button", { name: "Resume downloads" });
  // In the order a person reads them: what starts the rows first.
  await expect(page.getByRole("button", { name: /^(Resume all|Pause downloads)/ })).toHaveText([
    "Resume all",
    "Pause downloads",
  ]);
  await a11y("the queue with every download paused by its add");

  await pause.click();
  await expect(page.getByText("3 are paused separately and stay paused.")).toBeVisible();
  await expect(resume).toHaveCount(1);
  await expect(resumeAll).toHaveCount(0);
  await expect(pause).toHaveCount(0);
  await a11y("the queue paused over downloads paused by their add");

  await resume.click();
  await expect(page.getByText("Downloads are paused.")).toHaveCount(0);
  await expect(held).toHaveCount(3);
  await resumeAll.click();
  await expect(held).toHaveCount(0);
  await expect(resumeAll).toHaveCount(0);
});

// Bug: the first draw drew every row, and each row asks for its picture, so
// an old Arroxy's thousands of unfinished downloads were all asked for.
test("opening Downloads with over 150 downloads waiting asks for the pictures of the rows near the view alone", async () => {
  const { page: p, scenario } = await journey(browser, "upgrade-downloads");
  const waiting = 200;
  // Old Arroxy's list, under the home the scenario's core runs in.
  const home = path.join(path.dirname(scenario.data), "home");
  const list = path.join(
    home,
    fs
      .readdirSync(home, { recursive: true, encoding: "utf8" })
      .find((f) => path.basename(f) === "queue.json")!,
  );
  const { items } = JSON.parse(fs.readFileSync(list, "utf8"));
  const one = items.find((r: { status: string }) => r.status === "paused-held");
  const many = Array.from({ length: waiting }, (_, i) => ({
    ...one,
    id: `many-${i}`,
    url: `http://fixture.test/item/many-${i}`,
  }));
  fs.writeFileSync(list, JSON.stringify({ items: many }));
  await bringEverythingOver(p);
  const grid = p.getByRole("grid", { name: "Downloads" });
  await expect
    .poll(async () => Number(await grid.getAttribute("aria-rowcount")))
    .toBeGreaterThan(waiting);
  await p.getByRole("button", { name: "Settings" }).first().click();
  await grid.waitFor({ state: "detached" });
  // The pictures the window asks the core for from here on.
  await p.evaluate(() => {
    const w = window as unknown as { asked: number };
    w.asked = 0;
    const { send } = WebSocket.prototype;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string") w.asked += data.split('"_tag":"thumbnail"').length - 1;
      send.call(this, data);
    };
  });
  const asked = () => p.evaluate(() => (window as unknown as { asked: number }).asked);
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await grid.locator("[role=row][data-key]").first().waitFor();
  await expect.poll(asked).toBeGreaterThan(0);
  expect(await asked()).toBeLessThan(waiting / 4);
});

// Bug: every row read the whole store, or a context new at each message, so
// each message of a running download drew every row in view.
test("in a long Downloads list, a change to one download draws that row again and no other row", async () => {
  // Every download is paused, so the core says nothing by itself.
  const { page, scenario } = await journey(browser, "paused-add");
  await withCore(scenario.data, (c) =>
    c.call("add", {
      profile: "builtin.everything",
      inputs: Array.from({ length: 60 }, (_, i) => ({
        _tag: "link",
        url: `http://fixture.test/item/many-${i}`,
      })),
      want: "paused",
    }),
  );
  const count = await countRedraws(page);
  const rows = page.getByRole("grid", { name: "Downloads" }).locator("[role=row][data-key]");
  await expect(rows).toHaveCount(63);
  const keys = await rows.evaluateAll((all) => all.map((el) => el.getAttribute("data-key")!));
  // The count sees every row: each was drawn as the page loaded.
  expect(Object.keys(await count.drawn()).sort()).toEqual(keys.toSorted());

  // Another client's change to a choice of one download: it keeps its place, and no other
  // download's record says anything of it, as a pause's count of those paused together does.
  const change = async (key: string) => {
    await withCore(scenario.data, (c) =>
      c.call("edit", {
        batch: [{ ref: { _tag: "task", id: key }, patch: { choices: { duplicates: "again" } } }],
      }),
    );
    await expect.poll(async () => Object.keys(await count.drawn())).toContain(key);
  };
  const changed = [keys[30]!, keys[10]!];
  await count.forget();
  // One after the other: what the first still had to draw comes before what the second does.
  for (const key of changed) await change(key);
  const others = Object.entries(await count.drawn()).filter(([key]) => !changed.includes(key));
  expect(others).toEqual([]);
});
