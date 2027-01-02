// The Torrents page: its two questions on a real core, and, as a test reaches
// nobody to download from, how torrents in every state look and what a press on
// them sends, with the core's answer for them written here.
// Shows: torrents, nav.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, onTestFinished, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { every, more } from "../torrentRecords.ts";
import { journey, routeCore } from "./journey.ts";
import { answer, chooses, outsideDone } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Obj = { readonly [k: string]: unknown };
const entry = (page: Page) =>
  page.getByRole("navigation", { name: "Arroxy" }).getByRole("button", { name: /^Torrents/ });

/** A torrent file of these files, whose pieces nobody has. */
const torrentFile = (name: string, files: ReadonlyArray<readonly [name: string, size: number]>) => {
  const text = (t: string) => `${Buffer.byteLength(t)}:${t}`;
  const listed = files.map(
    ([at, size]) => `d6:lengthi${size}e4:pathl${at.split("/").map(text).join("")}ee`,
  );
  return Buffer.from(
    `d4:infod5:filesl${listed.join("")}e4:name${text(name)}12:piece lengthi16384e6:pieces20:${"x".repeat(20)}ee`,
  );
};
/** One call to the core, by another client. */
const ask = (data: string, method: "find" | "get" | "edit" | "remove", payload: Obj) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "cli"), (c) => c.call(method, payload as never)),
    ) as Effect.Effect<Obj>,
  );
const torrents = async (data: string) =>
  (await ask(data, "find", { of: { _tag: "torrent", where: {} } }))[
    "records"
  ] as ReadonlyArray<Obj>;
/** Closes the window's toasts, which lie over the list's last rows, and over one another. */
const clear = async (page: Page) => {
  const toasts = page.locator("[data-sonner-toast]");
  await toasts
    .getByRole("button", { name: "Dismiss", includeHidden: true })
    .evaluateAll((all) => all.forEach((b) => (b as HTMLElement).click()));
  await expect(toasts).toHaveCount(0);
};
/** What the core holds: each torrent's name, and how much of it is picked. */
const held = async (data: string) =>
  (await torrents(data)).map((t) => [t["message"], t["wanted"] ?? t["size"]]);

/** The window on a core that holds `torrents`, and what it asked to be done to them. */
const withTorrents = async (page: Page, torrents: ReadonlyArray<Obj>) => {
  const asked: Array<Obj> = [];
  const core = await routeCore(page, undefined, (frame, payload) => {
    if (!frame.startsWith('{"_tag":"Chunk"') || !payload?.includes('"of":{"_tag":"torrent"'))
      return frame;
    const f = JSON.parse(frame) as { values: ReadonlyArray<Obj> };
    return `${JSON.stringify({
      ...f,
      values: f.values.flatMap((e) =>
        e["_tag"] !== "live"
          ? [e]
          : [
              ...torrents.map((record) => ({
                _tag: "record",
                cursor: e["cursor"],
                view: 1,
                record,
              })),
              e,
            ],
      ),
    })}\n`;
  });
  core.answer(
    (payload) =>
      /"batch":\[\{"ref":\{"_tag":"torrent"|"payload":\{"ref":\{"_tag":"torrent"/.test(payload),
    (payload) => {
      const { ref: one } = (JSON.parse(payload) as { readonly payload: { readonly ref?: Obj } })
        .payload;
      const got = torrents.find((t) => (t["ref"] as Obj)["id"] === one?.["id"]);
      if (got !== undefined) return { ...got, ...more };
      const { batch, dryRun = false } = (
        JSON.parse(payload) as {
          readonly payload: { readonly batch: ReadonlyArray<Obj>; readonly dryRun?: boolean };
        }
      ).payload;
      if (!dryRun) asked.push(...batch);
      return {
        dryRun,
        results: batch.map(({ ref, patch }) => ({
          ref,
          // A removal names no change.
          outcome: patch === undefined ? "removed" : "changed",
          reach: {
            tasks: { count: 0, of: { _tag: "task", where: { ids: [] } } },
            adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
          },
          changed: [],
          skipped: [],
          // Hand-written, modeled on the core's notice (core/src/torrents/records.ts, `sharingEnds`).
          notices:
            ["give", "held"].includes(String((ref as Obj)["id"])) &&
            ["category", "sharing"].some((k) => (patch as Obj | undefined)?.[k] !== undefined)
              ? [
                  {
                    id: "n1",
                    at: "2027-01-01T00:00:00Z",
                    code: "sharing_ends",
                    cause: "choice",
                    message: "1 torrent is no longer shared by it",
                    params: { count: 1 },
                    actions: [],
                  },
                ]
              : [],
        })),
        notices: [],
      };
    },
  );
  return asked;
};

test("torrents ask two questions once, each pick saved as it is made; then each stands where it is seen, and one or several are paused, stopped and removed with a press", async () => {
  const { page, a11y, scenario } = await journey(browser, "fresh", { shell: true });
  await entry(page).click();
  const questions = page.getByRole("region", { name: "How should torrents work?" });
  await expect(questions).toContainText("Downloads / Torrents");
  await expect(questions).toContainText("as much as you downloaded, or share for 24 hr");
  await a11y("the two questions");
  await questions.getByRole("button", { name: "Share until I stop it" }).click();
  await expect(questions).toContainText("Each torrent shares until you stop it");
  // Left without Done, it keeps the pick and asks again.
  await page.reload();
  await entry(page).click();
  await expect(questions.getByRole("button", { name: "Share until I stop it" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // One that waits for a pick is answered under the questions, and goes on though it was paused.
  const birds = torrentFile("Birds", [
    ["a.mkv", 1000],
    ["b.mkv", 2000],
  ]);
  await ask(scenario.data, "edit", {
    batch: [
      {
        ref: { _tag: "torrent" },
        patch: { file: birds.toString("base64"), asks: true, paused: true },
      },
    ],
  });
  // Downloads says so in one line, and what happens after the download until that is answered.
  const nav = page.getByRole("navigation", { name: "Arroxy" });
  const inDownloads = page.getByRole("main").getByRole("group", { name: "Torrents" });
  await nav.getByRole("button", { name: "Downloads" }).click();
  await expect(inDownloads).toContainText(
    "Torrents: 1 needs you After the download: Each torrent shares until you stop it",
  );
  await inDownloads.getByRole("button", { name: "Change" }).click();
  await expect(questions).toBeVisible();
  const rowOf = (name: RegExp) =>
    page.getByRole("grid", { name: "Torrents" }).getByRole("row", { name });
  await rowOf(/Birds/).getByRole("button", { name: "Choose" }).click();
  const pick = page.getByRole("dialog", { name: "Choose files" });
  await pick.getByRole("checkbox", { name: /^a\.mkv/ }).click();
  await pick.getByRole("button", { name: "Download 1 of 2 files, 2 kB" }).click();
  await expect(pick).toHaveCount(0);
  await expect
    .poll(async () => (await torrents(scenario.data)).map((t) => [t["wanted"], t["state"]]))
    .toEqual([[2000, expect.not.stringMatching(/paused|choosing/)]]);
  // The numbers Arroxy ships come back with the first answer.
  await questions.getByRole("button", { name: "Share, then stop" }).click();
  await expect(questions).toContainText("or share for 24 hr");
  await questions.getByRole("button", { name: "Done" }).click();
  await expect(questions).toHaveCount(0);
  await expect(rowOf(/Birds/)).toBeFocused();
  // The page knows its room at once, so it is a table as on every later visit.
  await expect(page.getByRole("columnheader", { name: "Name" })).toBeVisible();
  // The key takes what is picked off the list, and the focus goes on to what there is to do.
  await rowOf(/Birds/).click();
  await page.keyboard.press(process.platform === "darwin" ? "Backspace" : "Delete");
  const sure = page.getByRole("dialog", { name: "Take 1 torrent off the list?" });
  await expect(sure).toContainText("Birds");
  await page.keyboard.press("Escape");
  await expect(sure).toHaveCount(0);
  await expect(rowOf(/Birds/)).toBeFocused();
  // Escape as the question comes, before it has the focus, leaves what was picked picked.
  await rowOf(/Birds/).evaluate(
    async (row, key) => {
      const press = (key: string) =>
        row.dispatchEvent(
          new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }),
        );
      press(key);
      while (document.querySelector("[role=dialog]") === null)
        await new Promise((r) => setTimeout(r));
      press("Escape");
    },
    process.platform === "darwin" ? "Backspace" : "Delete",
  );
  await expect(sure).toHaveCount(0);
  await expect(rowOf(/Birds/)).toHaveAttribute("aria-selected", "true");
  await expect(rowOf(/Birds/)).toBeFocused();
  await page.keyboard.press(process.platform === "darwin" ? "Backspace" : "Delete");
  await expect(sure.getByRole("button", { name: "Remove, and keep its files" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("No torrents yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add torrent" })).toBeFocused();
  await a11y("no torrents");
  await page.reload();
  await entry(page).click();
  await expect(page.getByText("No torrents yet")).toBeVisible();

  // What is given is looked at first, and what was only looked at leaves nothing behind.
  const link = `magnet:?xt=urn:btih:${"a1".repeat(20)}&dn=Somebody`;
  const paste = () =>
    page.evaluate((text) => {
      const held = new DataTransfer();
      held.setData("text", text);
      window.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: held, bubbles: true, cancelable: true }),
      );
    }, link);
  await paste();
  const add = page.getByRole("dialog", { name: "Add torrent" });
  const inRivers = torrentFile("Rivers", [
    ["Films/one.mkv", 3000],
    ["Films/two.mkv", 2000],
    ["read me.txt", 10],
  ]);
  await expect(add.getByRole("button", { name: "Download all" })).toBeVisible();
  await add.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => held(scenario.data)).toEqual([]);
  // So does a look whose window went with its connection: given again, it is another.
  const core = await routeCore(page);
  await entry(page).click();
  await expect(page.getByText("No torrents yet")).toBeVisible();
  await paste();
  await expect(add.getByRole("button", { name: "Download all" })).toBeVisible();
  const looked = async () => {
    const batch = [{ ref: { _tag: "torrent" }, patch: { link, glance: true } }];
    const { results } = await ask(scenario.data, "edit", { batch });
    return (results as ReadonlyArray<Obj>)[0]!["outcome"];
  };
  expect(await looked()).toBe("unchanged");
  await core.drop();
  await expect(add).toHaveCount(0);
  await expect.poll(looked).toBe("created");
  await page.getByRole("button", { name: "Add torrent" }).click();
  await add.locator("input[type=file]").setInputFiles({
    name: "rivers.torrent",
    mimeType: "application/x-bittorrent",
    buffer: inRivers,
  });
  await expect(add.getByRole("button", { name: "Download all, 5 kB" })).toBeVisible();
  await a11y("a torrent file's files");
  await add.getByRole("checkbox", { name: /^Documents/ }).click();
  await add.getByRole("checkbox", { name: /^two\.mkv/ }).click();
  await add.getByRole("button", { name: "Download 1 of 3 files, 3 kB" }).click();
  await expect(add).toHaveCount(0);
  await expect(page.getByRole("grid", { name: "Torrents" })).toContainText("Rivers");
  await expect.poll(() => held(scenario.data)).toEqual([["Rivers", 3000]]);
  await expect(rowOf(/Rivers/)).toBeFocused();
  // Given again, it is the one there is.
  await page.getByRole("button", { name: "Add torrent" }).click();
  await add.locator("input[type=file]").setInputFiles({
    name: "rivers.torrent",
    mimeType: "application/x-bittorrent",
    buffer: inRivers,
  });
  await expect(add).toContainText("You have Rivers already");
  // Removed meanwhile, it is there to add, and added elsewhere, it is there again.
  const [rivers] = await torrents(scenario.data);
  await ask(scenario.data, "remove", { batch: [{ ref: rivers!["ref"] }] });
  await expect(add.getByRole("button", { name: "Download all, 5 kB" })).toBeVisible();
  const batch = [{ ref: { _tag: "torrent" }, patch: { file: inRivers.toString("base64") } }];
  await ask(scenario.data, "edit", { batch });
  await expect(add).toContainText("You have Rivers already");
  await add.getByRole("button", { name: "Show it in the list" }).click();
  await expect(rowOf(/Rivers/)).toHaveAttribute("aria-selected", "true");
  await expect(rowOf(/Rivers/)).toBeFocused();

  // Its details write what differs from what showed, however quick, and keep what others changed.
  const details = page.getByRole("complementary", { name: "Torrent details" });
  const one = async () =>
    (await ask(scenario.data, "get", { ref: again!["ref"] })) as {
      readonly files: ReadonlyArray<Obj>;
      readonly trackers?: ReadonlyArray<Obj>;
    };
  const [again] = await torrents(scenario.data);
  await details.getByRole("tab", { name: "Files" }).click();
  const film = details.getByRole("checkbox", { name: /^two\.mkv/ });
  await expect(film).toBeChecked();
  await film.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect
    .poll(async () => (await one()).files.map((f) => f["priority"]))
    .toEqual(["normal", "normal", "normal"]);
  await details.getByRole("tab", { name: "Trackers" }).click();
  const edit = details.getByRole("button", { name: "Edit as text…" });
  const lines = page.getByRole("dialog", { name: "Trackers" });
  await edit.click();
  await lines.getByRole("textbox").fill("udp://one.example:1\nnowhere");
  await lines.getByRole("button", { name: "Save" }).click();
  await expect(lines.getByRole("alert")).toContainText("Line 2 isn't an address");
  await lines.getByRole("textbox").fill("udp://one.example:1");
  await ask(scenario.data, "edit", {
    batch: [
      { ref: again!["ref"], patch: { trackers: [{ url: "udp://another.example:2", tier: 0 }] } },
    ],
  });
  await lines.getByRole("button", { name: "Save" }).click();
  await expect(lines).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(details.getByRole("table", { name: "Trackers" })).toContainText("another.example");
  expect((await one()).trackers?.map((t) => t["url"])).toEqual([
    "udp://one.example:1/",
    "udp://another.example:2/",
  ]);
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);

  // Magnet links from a browser are offered once, where a press is enough; an app that stays is said.
  const offer = page.getByText("Open magnet links from your browser in Arroxy?");
  await expect(offer).toHaveCount(0);
  const off = { _tag: "switch", on: false, back: true } as const;
  await answer(page, { opens: { magnet: off, torrent: off }, opensKept: true });
  await expect(offer).toBeVisible();
  await a11y("the offer to open magnet links");
  await page.getByRole("button", { name: "Open in Arroxy" }).click();
  await expect(page.getByText("Magnet links still open elsewhere.")).toBeVisible();
  await expect(offer).toHaveCount(0);

  // How all of them run is in Settings, and what is pasted may start at once.
  const settings = async (name: string) => {
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page
      .getByRole("listbox", { name: "Settings sections" })
      .getByRole("group", { name: "Torrents" })
      .getByRole("option", { name, exact: true })
      .click();
  };
  const setting = async (key: string) =>
    (
      (await ask(scenario.data, "get", { ref: { _tag: "setting", key: `torrents.${key}` } }))[
        "spec"
      ] as Obj
    )["value"];
  await page.getByRole("button", { name: "Order and groups" }).click();
  await page.getByRole("menuitem", { name: "Torrent settings" }).click();
  await expect(page.getByRole("heading", { name: "The Torrents page" })).toBeVisible();
  // Who opens them is as the system has it, whatever was pressed.
  const links = page.getByRole("switch", { name: "Open magnet links in Arroxy" });
  await links.click();
  await expect(page.getByRole("alert")).toContainText("That didn't work.");
  await expect(links).not.toBeChecked();
  await answer(page, { opensKept: false });
  await links.click();
  await expect(links).toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("switch", { name: "Open torrent files in Arroxy" }),
  ).not.toBeChecked();
  await a11y("who opens magnet links and torrent files");
  await answer(page, {
    opens: { magnet: { _tag: "choose", on: true }, torrent: { _tag: "by_hand", where: "finder" } },
  });
  await expect(page.getByText("They open in Arroxy now.")).toBeVisible();
  await expect(page.getByText("In Finder, click a torrent file")).toBeVisible();
  await page
    .getByRole("button", { name: "Open magnet links in Arroxy: choose in Windows" })
    .click();
  await expect.poll(() => chooses(page)).toBe(1);
  await settings("Saving");
  await page.getByRole("switch", { name: "Ask about files and folder first" }).click();
  const spare = page.getByRole("textbox", { name: "Stop while less is free than" });
  await spare.fill("0.5 GB");
  await spare.press("Enter");
  await expect.poll(() => setting("spare")).toBe(500_000_000);
  await settings("Sharing");
  const ratio = page.getByRole("textbox", { name: "Stop at ratio" });
  await ratio.fill("2");
  await page.getByRole("textbox", { name: "Or after, in hours" }).fill("");
  await page.keyboard.press("Enter");
  await expect.poll(() => setting("sharing")).toEqual({ _tag: "share_back", ratio: 2 });
  await expect(page.getByText("You give back 2 times what you downloaded.")).toBeVisible();
  // A press right after typing saves both, and what was typed is there again.
  await ratio.fill("3");
  await page.getByRole("button", { name: "Share until I stop it" }).click();
  await expect(ratio).toHaveCount(0);
  await expect.poll(() => setting("sharing")).toEqual({ _tag: "share_ever" });
  await page.getByRole("button", { name: "Share, then stop" }).click();
  await expect(ratio).toHaveValue("3");
  await ratio.fill("4");
  await page.getByRole("button", { name: /After the download$/ }).click();
  await expect(ratio).toHaveValue("1");
  // The connections the computer has as the list opens, and one it has no more.
  const whole = await ask(scenario.data, "get", {
    ref: { _tag: "setting", key: "torrents.connection" },
  });
  let there = ["en0", "utun4"];
  core.answer(
    (payload) => /"ref":\{"_tag":"setting","key":"torrents.connection"\}\}/.test(payload),
    () => ({
      ...whole,
      values: there.map((name) => ({ _tag: "one_connection", name })),
    }),
  );
  await settings("Connection");
  const way = page.getByRole("combobox", { name: "Connection" });
  await expect(way).toContainText("Any connection");
  await expect(page.getByPlaceholder("6881", { exact: true })).toBeVisible();
  await way.click();
  await page.getByRole("option", { name: "Only utun4 (VPN)" }).click();
  await expect.poll(() => setting("connection")).toEqual({ _tag: "one_connection", name: "utun4" });
  there = ["en0"];
  await way.click();
  await expect(page.getByRole("option", { name: "Only utun4, not connected" })).toBeVisible();
  await page.getByRole("option", { name: "Any connection" }).click();
  await settings("Privacy and blocking");
  await page.getByRole("button", { name: "Edit: Blocked addresses" }).click();
  const blocked = page.getByRole("dialog", { name: "Blocked addresses" });
  await blocked.getByRole("textbox").fill("203.0.113.0/24\n\nsomebody");
  await blocked.getByRole("button", { name: "Save" }).click();
  await expect(blocked.getByRole("alert")).toContainText("Line 3 isn't an address");
  await blocked.getByRole("textbox").fill("203.0.113.0/24\n203.0.113.0/24\n2001:db8::1");
  await blocked.getByRole("button", { name: "Save" }).click();
  await expect(blocked).toHaveCount(0);
  await expect.poll(() => setting("blocked")).toEqual(["203.0.113.0/24", "2001:db8::1"]);
  // All of their rows, over every page.
  await page.getByRole("searchbox", { name: /^Find a setting/ }).fill("torrents");
  await expect(page.getByRole("switch", { name: "DHT" })).toBeVisible();
  await a11y("every torrent setting");
  await page.getByRole("searchbox", { name: /^Find a setting/ }).fill("upnp");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("switch", { name: "Ask the router to open the port" })).toBeFocused();
  await entry(page).click();
  await expect(rowOf(/Rivers/)).toBeVisible();
  await paste();
  await expect(rowOf(/Somebody/)).toHaveAttribute("aria-selected", "true");
  await expect(add).toHaveCount(0);
  // While the person types, one that is taken leaves them at it; what isn't taken is asked about,
  // both of two.
  const findOne = page.locator("[data-slot=find-box] input");
  await findOne.fill("Riv");
  // In one step: what comes once a question is open is for that question.
  const pasteAs = (...texts: ReadonlyArray<string>) =>
    page.evaluate((texts) => {
      (document.activeElement as HTMLElement).blur();
      for (const text of texts) {
        const held = new DataTransfer();
        held.setData("text", text);
        window.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: held, bubbles: true, cancelable: true }),
        );
      }
      document.querySelector<HTMLElement>("[data-slot=find-box] input")!.focus();
    }, texts);
  await pasteAs(link.replaceAll("a1", "b2"));
  await expect(page.getByText("The torrent is on the list.")).toBeVisible();
  await expect(findOne).toBeFocused();
  await expect(findOne).toHaveValue("Riv");
  await findOne.fill("");
  await pasteAs("first, no link", "second, no link");
  for (const text of ["first, no link", "second, no link"]) {
    await expect(add.getByRole("textbox", { name: "Magnet link" })).toHaveValue(text);
    await expect(add.getByRole("alert")).toBeVisible();
    await page.waitForTimeout(600);
    await add.getByRole("button", { name: "Cancel", exact: true }).click();
  }
  await expect(add).toHaveCount(0);
  // What the system has Arroxy open is asked about all the same, one after the other.
  // And nobody is asked what a link holds before a press.
  const before = (await torrents(scenario.data)).length;
  await nav.getByRole("button", { name: "Downloads" }).click();
  const another = `magnet:?xt=urn:btih:${"c3".repeat(20)}&dn=Else`;
  await answer(page, { outside: { _tag: "link", link: another } });
  await expect(add).toContainText("Arroxy asks other people, who can then see your IP address");
  const look = add.getByRole("button", { name: "Show what's in it" });
  const glanced = () =>
    core.requests().filter((r) => r.includes('"glance":true') && r.includes("c3c3"));
  expect(glanced()).toEqual([]);
  // Nor by a key held down, or words typed on, as the window comes.
  await page.waitForTimeout(600);
  await page.keyboard.type("hello");
  await expect(add.getByRole("textbox", { name: "Magnet link" })).toHaveValue(another);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(glanced()).toEqual([]);
  // While one is asked about, the next wait, and a press meant for it is no answer to them.
  const bytes = (name: string) => [...torrentFile(name, [["a.txt", 100]])];
  for (const name of ["Hills", "Lakes"])
    await answer(page, { outside: { _tag: "file", name: `${name}.torrent`, bytes: bytes(name) } });
  await answer(page, { outside: { _tag: "file", name: "gone.torrent", why: "unread" } });
  await page.waitForTimeout(600);
  await look.click();
  await expect.poll(() => glanced().length).toBe(1);
  await expect(add.getByRole("button", { name: "Download all" })).toBeVisible();
  await page.waitForTimeout(600);
  await add.getByRole("button", { name: "Cancel", exact: true }).click();
  const all = add.getByRole("button", { name: /^Download, 100/ });
  await expect(add).toContainText("Hills");
  await expect(all).toBeVisible();
  await page.waitForTimeout(600);
  const at = (await all.boundingBox())!;
  const press = () => page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await press();
  await page.waitForTimeout(150);
  await press();
  await expect(add).toContainText("Lakes");
  await page.waitForTimeout(600);
  await expect(add).toContainText("Lakes");
  await expect.poll(async () => (await torrents(scenario.data)).length).toBe(before + 1);
  await add.getByRole("button", { name: "Cancel all 2" }).click();
  await expect(add).toHaveCount(0);
  await expect.poll(() => outsideDone(page)).toHaveLength(4);
  // Who is at something else is left to it.
  await nav.getByRole("button", { name: "Downloads" }).click();
  await page.getByRole("button", { name: "More about torrents here" }).waitFor();
  const box = page.getByRole("main").locator("input, textarea").first();
  await box.fill("half a wo");
  await answer(page, { outside: { _tag: "file", name: "gone.torrent", why: "unread" } });
  await expect(page.getByText("A torrent waits for you on the Torrents page.")).toBeVisible();
  await expect(box).toHaveValue("half a wo");
  await box.fill("");
  await entry(page).click();
  await expect(add.getByRole("alert")).toContainText("Arroxy can't read gone.torrent");
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);
  // On this page too, and two quick Escapes are an answer to one.
  await findOne.fill("Riv");
  for (const name of ["one.torrent", "two.torrent"])
    await answer(page, { outside: { _tag: "file", name, why: "unread" } });
  await expect(page.getByText("2 torrents wait for you to look at.")).toBeVisible();
  await expect(add).toHaveCount(0);
  await expect(findOne).toBeFocused();
  await page.getByRole("status").getByRole("button", { name: "Show" }).click();
  await expect(add).toContainText("one.torrent");
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(add).toContainText("two.torrent");
  await page.waitForTimeout(600);
  await expect(add).toContainText("two.torrent");
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);
  await findOne.fill("");
  await ask(scenario.data, "remove", {
    batch: (await torrents(scenario.data))
      .filter((t) => ["Somebody", "Hills"].includes(String(t["message"])))
      .map((t) => ({ ref: t["ref"] })),
  });
  await expect(rowOf(/Somebody/)).toHaveCount(0);

  // Torrents are sorted into categories and tagged from their menu, and by being dragged there.
  const sorted = async () => {
    const [t] = await torrents(scenario.data);
    return [(t!["category"] as Obj | undefined)?.["name"], t!["tags"]];
  };
  await rowOf(/Rivers/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Category" }).click();
  await page.getByRole("menuitem", { name: "New category…" }).click();
  const made = page.getByRole("dialog", { name: "New category" });
  await a11y("a new category");
  await made.getByRole("textbox", { name: "Name" }).fill("Films");
  await page.keyboard.press("Enter");
  await expect(page.getByText("It's in Films now")).toBeVisible();
  await expect.poll(sorted).toEqual(["Films", undefined]);
  await rowOf(/Rivers/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Tags" }).click();
  await page.getByRole("menuitem", { name: "New tag…" }).click();
  await page.getByRole("dialog", { name: "New tag" }).getByRole("textbox").fill("keep");
  await page.keyboard.press("Enter");
  await expect.poll(sorted).toEqual(["Films", ["keep"]]);
  const beside = page.getByRole("navigation", { name: "Filters" });
  await page.getByRole("button", { name: "Show filters" }).click();
  await beside.getByRole("button", { name: "New category" }).click();
  await made.getByRole("textbox", { name: "Name" }).fill("films");
  await made.getByRole("button", { name: "Create" }).click();
  await expect(made.getByRole("alert")).toContainText("Another category is named Films");
  await made.getByRole("textbox", { name: "Name" }).fill("Books");
  await made.getByRole("button", { name: "Create" }).click();
  await expect(made).toHaveCount(0);
  await clear(page);
  await rowOf(/Rivers/).dragTo(beside.getByRole("button", { name: /^Books 0/ }));
  await expect.poll(sorted).toEqual(["Books", ["keep"]]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(sorted).toEqual(["Films", ["keep"]]);
  await beside.getByRole("button", { name: /^Films 1/ }).click();
  await expect(page.getByRole("button", { name: "Stop filtering by Films" })).toBeVisible();
  await a11y("categories and tags beside the list");
  // By key, its menu keeps the arrows and the focus to itself.
  await beside.getByRole("button", { name: /^Films 1/ }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const inMenu = page.getByRole("menuitem");
  await expect(inMenu.filter({ hasText: "Edit…" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(inMenu.filter({ hasText: "Remove the category" })).toBeFocused();
  await page.keyboard.press("Escape");
  const moreOf = beside.getByRole("button", { name: "More for Films" });
  await expect(moreOf).toBeFocused();
  await clear(page);
  await moreOf.click();
  await inMenu.filter({ hasText: "Remove the category" }).click();
  await expect(beside.getByRole("button", { name: /^Films/ })).toHaveCount(0);
  await expect(rowOf(/Rivers/)).toBeVisible();
  await expect.poll(sorted).toEqual([undefined, ["keep"]]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(sorted).toEqual(["Films", ["keep"]]);
  await page.getByRole("button", { name: "Hide filters" }).click();
  await settings("Categories");
  await page.getByRole("button", { name: "Edit Films" }).click();
  const edited = page.getByRole("dialog", { name: "Edit the category" });
  await edited.getByRole("button", { name: "After the download: As in Settings" }).click();
  await page.getByRole("menuitemradio", { name: "Don't share" }).click();
  await edited.getByRole("button", { name: "Save" }).click();
  await expect(edited).toHaveCount(0);
  await expect(page.getByText("The folder in Settings · Don't share · 1 torrent")).toBeVisible();
  await a11y("the categories in Settings");
  await entry(page).click();
  // One that is added goes where it is put in the window, and by what its category says.
  const addHills = async () => {
    await page.getByRole("button", { name: "Add torrent" }).click();
    await add.locator("input[type=file]").setInputFiles({
      name: "hills.torrent",
      mimeType: "application/x-bittorrent",
      buffer: torrentFile("Hills", [["a.txt", 100]]),
    });
  };
  await addHills();
  // One that is removed elsewhere while it is picked here is picked no more.
  await add.getByRole("button", { name: "Category: None" }).click();
  await page.getByRole("menuitemradio", { name: "Books" }).click();
  await expect(add.getByRole("button", { name: "Category: Books" })).toBeVisible();
  const idOf = async (name: string) =>
    (
      (await ask(scenario.data, "find", { of: { _tag: "torrent_category", where: {} } }))[
        "records"
      ] as ReadonlyArray<Obj>
    ).find((c) => c["message"] === name)!["ref"] as Obj;
  await ask(scenario.data, "remove", { batch: [{ ref: await idOf("Books") }] });
  const hills = async () =>
    (await torrents(scenario.data)).find((t) => t["message"] === "Hills" && t["glance"] !== true);
  await expect(add.getByRole("button", { name: "Category: None" })).toBeVisible();
  await add.getByRole("button", { name: /^Download/ }).click();
  await expect(add).toHaveCount(0);
  await ask(scenario.data, "remove", { batch: [{ ref: (await hills())!["ref"] }] });
  await expect(rowOf(/Hills/)).toHaveCount(0);
  await addHills();
  await add.getByRole("button", { name: "Category: None" }).click();
  await page.getByRole("menuitemradio", { name: "Films" }).click();
  await expect(add.getByRole("button", { name: "After the download: Don't share" })).toBeVisible();
  await add.getByRole("button", { name: "More choices" }).click();
  await add.getByRole("button", { name: "keep" }).click();
  await a11y("a torrent added to a category");
  await add.getByRole("button", { name: /^Download/ }).click();
  await expect(add).toHaveCount(0);
  // With a category picked, it goes to the folder that showed, which one waiting to be picked
  // from may not have had.
  expect(core.requests().findLast((r) => r.includes('"take":true'))).toContain(
    '"folder":"downloads/Torrents"',
  );
  await expect.poll(hills).toMatchObject({ category: { name: "Films" }, tags: ["keep"], spec: {} });
  await ask(scenario.data, "remove", { batch: [{ ref: (await hills())!["ref"] }] });
  await expect(rowOf(/Hills/)).toHaveCount(0);
  // It begins as Settings has it, which can be told otherwise for this one.
  const addPaused = (value: boolean) =>
    ask(scenario.data, "edit", {
      batch: [{ ref: { _tag: "setting", key: "torrents.add_paused" }, patch: { value } }],
    });
  await addPaused(true);
  await addHills();
  const addAll = add.getByRole("button", { name: /^Add, / });
  await expect(addAll).toBeVisible();
  await add.getByRole("button", { name: "More choices" }).click();
  const waits = add.getByRole("switch", { name: "Add it paused" });
  await expect(waits).toBeChecked();
  await expect(add.getByRole("switch", { name: "Front of the line" })).not.toBeChecked();
  await waits.click();
  await expect(add.getByRole("button", { name: /^Download, / })).toBeVisible();
  await waits.click();
  await addAll.click();
  await expect.poll(async () => (await hills())?.["state"]).toBe("paused");
  await addPaused(false);
  await ask(scenario.data, "remove", { batch: [{ ref: (await hills())!["ref"] }] });
  await expect(rowOf(/Hills/)).toHaveCount(0);
  // An Undo leaves files where they are, also where a category's folder draws them.
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-films-"));
  onTestFinished(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  await ask(scenario.data, "edit", {
    batch: [
      { ref: await idOf("Films"), patch: { folder: elsewhere } },
      { ref: { _tag: "setting", key: "torrents.category_moves" }, patch: { value: true } },
    ],
  });
  const lies = async () => {
    const [t] = await torrents(scenario.data);
    return [(t!["category"] as Obj | undefined)?.["name"], t!["folder"], t!["movingTo"]];
  };
  const [, was] = await lies();
  await clear(page);
  await rowOf(/Rivers/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Category" }).click();
  await page.getByRole("menuitemradio", { name: "None" }).click();
  await expect.poll(lies).toEqual([undefined, was, undefined]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await lies())[0]).toBe("Films");
  await page.waitForTimeout(300);
  expect(await lies()).toEqual(["Films", was, undefined]);

  const size = page.viewportSize()!;
  const asked = await withTorrents(page, every);
  await expect(entry(page)).toHaveAccessibleName("Torrents, 2 need you");
  await expect(inDownloads).toContainText(
    /^Torrents: 2 need you, \d+ downloading, 1 in line, 2 sharing/,
  );
  await a11y("Downloads' line about torrents");
  await inDownloads.getByRole("button", { name: "More about torrents here" }).click();
  await page.getByRole("menuitem", { name: "Hide this line" }).click();
  await expect(inDownloads).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await inDownloads.getByRole("button", { name: "Show" }).click();
  const list = page.getByRole("grid", { name: "Torrents" });
  const row = (name: RegExp) => list.getByRole("row", { name });
  // A table first, whose headings order each group; what moves stays as it was ordered.
  await expect(row(/Linux/)).toContainText("3.1 MB/s");
  await a11y("torrents in a table");
  const names = (of: string) =>
    list
      .getByRole("rowgroup", { name: of })
      .getByRole("row")
      .evaluateAll((all) => all.map((r) => r.getAttribute("data-key")).filter((k) => k !== null));
  await list.getByRole("button", { name: "Size" }).click();
  await expect(list.getByRole("columnheader", { name: "Size" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await list.getByRole("button", { name: "Name" }).click();
  await expect.poll(() => names("Needs you")).toEqual(["gone", "pick"]);
  await list.getByRole("button", { name: "Name" }).click();
  await expect.poll(() => names("Needs you")).toEqual(["pick", "gone"]);
  await list.getByRole("button", { name: "Columns" }).click();
  const others = ["Active for", "Files", "Pieces"];
  for (const name of ["Stops sharing", ...others])
    await page.getByRole("menuitemcheckbox", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  for (const said of ["ratio 1 or 24 hr", "7 hr", "1,240", "2,000 pieces of 2.1 MB"])
    await expect(row(/Open textbooks/)).toContainText(said);
  await list.getByRole("button", { name: "Columns" }).click();
  for (const name of others)
    await page.getByRole("menuitemcheckbox", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  // By what moves, also those Find leaves out keep their place for when they show.
  const find = page.locator("[data-slot=find-box] input");
  await find.fill("fonts");
  await expect(row(/Linux/)).toHaveCount(0);
  await list.getByRole("button", { name: "Up", exact: true }).click();
  // The press under the box is the heading's: no hint of the box comes over it.
  await expect(list.getByRole("columnheader", { name: "Up", exact: true })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await find.hover();
  await expect(page.getByText("Filtered: “fonts”")).toBeVisible();
  await find.fill("");
  await expect.poll(() => names("Sharing")).toEqual(["give", "ever"]);
  // Beside the list stands what narrows it, and the chips count what that leaves.
  const filters = page.getByRole("navigation", { name: "Filters" });
  await page.getByRole("button", { name: "Show filters" }).click();
  await filters.getByRole("button", { name: /^None 11/ }).click();
  await expect(row(/Linux/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^All 11/ })).toBeVisible();
  await filters.getByRole("button", { name: /^Standing still/ }).click();
  // Taken off by key, the focus goes on to the next, then to where they are picked.
  const pickedChip = (name: string) =>
    page.getByRole("button", { name: `Stop filtering by ${name}` });
  await pickedChip("Standing still").press("Enter");
  await expect(pickedChip("No tracker")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Hide filters" })).toBeFocused();
  await filters.getByRole("button", { name: /^fonts\.example/ }).click();
  await expect(row(/Linux/)).toHaveCount(0);
  await expect.poll(() => names("Sharing")).toEqual(["give", "ever"]);
  await filters.getByRole("button", { name: /^Moving now/ }).click();
  await expect.poll(() => names("Sharing")).toEqual(["give"]);
  await expect(page.getByRole("button", { name: /^All 1/ })).toBeVisible();
  await a11y("torrents with filters beside them");
  await page.getByRole("button", { name: "Stop filtering by Moving now" }).click();
  await filters.getByRole("button", { name: /^Fonts 1/ }).click();
  await expect.poll(() => names("Sharing")).toEqual(["ever"]);
  // At every width nothing in the bar lies over another.
  const covered = () =>
    page.evaluate(() => {
      const [a, b] = ["[data-slot=find-box]", "[data-chips]"].map((of) =>
        document.querySelector(of)!.getBoundingClientRect(),
      );
      return a!.left < b!.right && a!.right > b!.left && a!.top < b!.bottom && a!.bottom > b!.top;
    });
  for (let width = 1400; width >= 400; width -= 50) {
    await page.setViewportSize({ width, height: size.height });
    await page.waitForTimeout(60);
    expect([width, await covered()]).toEqual([width, false]);
  }
  await page.setViewportSize(size);
  await page.getByRole("button", { name: "Hide filters" }).click();
  await expect(filters).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Filters, 2 on" })).toBeVisible();
  await page.getByRole("button", { name: /^Needs you/ }).click();
  await page.getByRole("button", { name: "Show all" }).press("Enter");
  await expect(row(/Linux/)).toBeVisible();
  await expect(list.locator("[role=row]:focus")).toHaveCount(1);
  await page.getByRole("button", { name: "Order and groups" }).click();
  await page.getByRole("menuitemradio", { name: "Newest first" }).click();
  await expect(list.getByRole("rowgroup", { name: /^\w+, \w+ \d+/ })).toBeVisible();
  // Of its height, as a table may be wider than its room.
  const inSight = (key: string) =>
    list.evaluate((el, key) => {
      const [all, one] = [el, el.querySelector(`[data-key=${key}]`)!].map((e) =>
        e.getBoundingClientRect(),
      );
      return one!.top >= all!.top && one!.bottom <= all!.bottom;
    }, key);
  // A row low in the list stays in view as its details open and as they move.
  await row(/Free fonts/).click();
  await expect(details).toContainText("Free fonts");
  await expect.poll(() => inSight("ever")).toBe(true);
  await details.getByRole("button", { name: "Show it beside the list" }).click();
  await expect(details.getByRole("button", { name: "Show it under the list" })).toBeFocused();
  await expect.poll(() => inSight("ever")).toBe(true);
  await page.keyboard.press("Enter");
  await expect(details.getByRole("button", { name: "Show it beside the list" })).toBeFocused();
  // In a wide window too, where the table stays one beside them.
  await page.setViewportSize({ width: 1700, height: 620 });
  await details.getByRole("button", { name: "Show it beside the list" }).click();
  await expect(list.getByRole("button", { name: "Name" })).toBeVisible();
  await expect.poll(() => inSight("ever")).toBe(true);
  await details.getByRole("button", { name: "Show it under the list" }).click();
  await expect.poll(() => inSight("ever")).toBe(true);
  // The list alone scrolls, whatever in its rows is only read out.
  await page.getByRole("button", { name: "Order and groups" }).click();
  await page.getByRole("menuitemradio", { name: "No groups" }).click();
  await list.getByRole("button", { name: "Name" }).click();
  await list.getByRole("button", { name: "Name" }).click();
  await expect(list.getByRole("columnheader", { name: "Name" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await page.setViewportSize({ width: 1700, height: 420 });
  await expect.poll(() => inSight("pick")).toBe(false);
  expect(
    await list.evaluate((el) => {
      for (let at: Element | null = el.parentElement; at; at = at.parentElement)
        if (at.scrollHeight > at.clientHeight && getComputedStyle(at).overflowY === "auto")
          return at.outerHTML.slice(0, 200);
      return null;
    }),
  ).toBeNull();
  await page.getByRole("button", { name: "Order and groups" }).click();
  await page.getByRole("menuitemradio", { name: "By what they do" }).click();
  await page.getByRole("button", { name: "Order and groups" }).click();
  await page.getByRole("menuitemradio", { name: "Newest first" }).click();
  await page.setViewportSize(size);
  // The details stand under it, and beside it once asked, which leaves the list room for cards alone.
  await row(/Linux/).click();
  await expect(details).toContainText("10 pieces of 4.2 MB");
  await expect(list.getByRole("button", { name: "Name" })).toBeVisible();
  await a11y("a torrent's details under the table");
  await details.getByRole("button", { name: "Show it beside the list" }).click();
  await expect(list.getByRole("button", { name: "Name" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row(/Linux/)).toBeFocused();
  // As cards, in the order picked from the menu, and it is kept.
  await page.getByRole("button", { name: "Cards" }).click();
  await page.getByRole("button", { name: "Order and groups" }).click();
  await page.getByRole("menuitemradio", { name: "Newest first" }).click();
  await page.reload();
  await entry(page).click();
  await expect(row(/Linux/)).toContainText("2.9 GB of 4 GB");
  await a11y("torrents in every state");

  const chips = page.getByRole("group", { name: "Show", exact: true });
  await chips.getByRole("button", { name: /^Sharing/ }).click();
  await expect(list.getByRole("row", { name: /Open textbooks|Free fonts/ })).toHaveCount(2);
  await expect(row(/Linux/)).toHaveCount(0);
  await page.getByRole("textbox", { name: "Find a torrent" }).fill("moon");
  await expect(page.getByText("Nothing here fits.")).toBeVisible();
  await page.getByRole("button", { name: "Show all" }).click();

  // Another category that ends its sharing is asked about first.
  const books = async () => {
    await row(/Open textbooks/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Category" }).click();
    await page.getByRole("menuitemradio", { name: "Films" }).click();
  };
  const ends = page.getByRole("dialog", { name: "Stop sharing 1 torrent?" });
  await books();
  await a11y("whether the sharing of one may end");
  await ends.getByRole("button", { name: "Cancel" }).click();
  await expect(ends).toHaveCount(0);
  expect(asked).toEqual([]);
  // So is a rule of its own, in its details.
  await row(/Open textbooks/).click();
  await details.getByRole("tab", { name: "Limits" }).click();
  await details.getByRole("button", { name: "After the download: As in Settings" }).click();
  await page.getByRole("menuitemradio", { name: "Don't share" }).click();
  await ends.getByRole("button", { name: "Cancel" }).click();
  await expect(ends).toHaveCount(0);
  expect(asked).toEqual([]);
  // A number that is taken back shows the old one again, and the focus stays where it went.
  await row(/Chess games/).click();
  const stopAt = details.getByRole("textbox", { name: "Stop at ratio" });
  await stopAt.fill("2");
  await page.keyboard.press("Tab");
  await expect(ends).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stopAt).toHaveValue("5");
  await expect(details.getByRole("textbox", { name: "Or after, in hours" })).toBeFocused();
  expect(asked).toEqual([]);
  await details.getByRole("tab", { name: "Overview" }).click();
  await details.getByRole("button", { name: "Close details" }).click();
  await books();
  await ends.getByRole("button", { name: "Change and stop sharing" }).click();
  await expect
    .poll(() => asked)
    .toEqual([{ ref: { _tag: "torrent", id: "give" }, patch: { category: expect.any(String) } }]);
  asked.length = 0;
  await row(/Open textbooks/)
    .getByRole("button", { name: "Stop sharing" })
    .click();
  await expect
    .poll(() => asked)
    .toEqual([{ ref: { _tag: "torrent", id: "give" }, patch: { share: "stop" } }]);
  asked.length = 0;
  // One click picks one, which shows beside the list, and what is changed there is one write.
  await row(/Linux/).click();
  await expect(details).toContainText("10 pieces of 4.2 MB");
  // In the room that is left the chips say their icons, on one line.
  await expect
    .poll(async () => (await chips.boundingBox())!.height, { timeout: 1500 })
    .toBeLessThan(40);
  await a11y("a torrent's overview");
  const wrote = async (patch: Obj) => {
    await expect.poll(() => asked).toEqual([{ ref: { _tag: "torrent", id: "fast" }, patch }]);
    asked.length = 0;
  };
  await details.getByRole("tab", { name: "Files" }).click();
  await expect(details.getByRole("checkbox", { name: /first\.flac/ })).toBeDisabled();
  await details.getByRole("button", { name: "How soon notes.txt comes: Skip" }).click();
  await page.getByRole("menuitemradio", { name: "First" }).click();
  await wrote({ files: [{ n: 2, priority: "top" }] });
  await a11y("a torrent's files");
  // One that is whole opens, one that isn't is only shown, and one not on the drive has no menu.
  await details.getByRole("button", { name: "More for first.flac" }).click();
  await page.getByRole("menuitem", { name: "Open", exact: true }).click();
  await wrote({ openFile: 0 });
  await details.getByRole("button", { name: "More for second.flac" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Show in folder"]);
  await page.keyboard.press("Escape");
  await expect(details.getByRole("button", { name: "More for notes.txt" })).toHaveCount(0);
  await details.getByRole("tab", { name: "Peers" }).click();
  const peers = details.getByRole("table", { name: "Peers" }).getByRole("row");
  await expect(peers.nth(1)).toContainText("203.0.113.20:51413");
  await details.getByRole("button", { name: "Up", exact: true }).click();
  await expect(peers.nth(1)).toContainText("[2001:db8::5]:6881");
  await a11y("a torrent's peers");
  await details.getByRole("tab", { name: "Trackers" }).click();
  await expect(details).toContainText("not working: host not found");
  await details.getByRole("button", { name: "Edit as text…" }).click();
  const trackers = page.getByRole("dialog", { name: "Trackers" });
  await trackers
    .getByRole("textbox")
    .fill("udp://one.example:1337/announce\n\nudp://new.example:1");
  await trackers.getByRole("button", { name: "Save" }).click();
  await wrote({
    trackers: [
      { url: "udp://one.example:1337/announce", tier: 0 },
      { url: "udp://new.example:1", tier: 1 },
    ],
  });
  await details.getByRole("switch", { name: /^DHT/ }).click();
  await wrote({ dht: false });
  await a11y("a torrent's trackers");
  await details.getByRole("tab", { name: "Speed" }).click();
  await expect(
    details.getByRole("img", { name: /^Speed over the last 5 minutes: 3 MB\/s down/ }),
  ).toBeVisible();
  await details.getByRole("button", { name: "How far back: 5 minutes" }).click();
  await page.getByRole("menuitemradio", { name: "1 minute" }).click();
  await expect(details.getByRole("img", { name: /^Speed over the last 1 minute:/ })).toBeVisible();
  await a11y("a torrent's speed");
  await details.getByRole("tab", { name: "Limits" }).click();
  await details.getByRole("textbox", { name: "Down, at most" }).fill("2.5");
  await page.keyboard.press("Enter");
  await wrote({ down: 2_500_000 });
  await details.getByRole("switch", { name: /^In order/ }).click();
  await wrote({ inOrder: true });
  await details.getByRole("switch", { name: /^Super seeding/ }).click();
  await wrote({ superSeed: true });
  await a11y("a torrent's limits");
  await details.getByRole("tab", { name: "Log" }).click();
  await expect(details.getByRole("list", { name: "Log" }).getByRole("listitem")).toContainText([
    "Downloading",
    "Its drive isn't connected",
    "Downloading",
    "Added",
  ]);
  await a11y("a torrent's log");
  // A line comes a little after what it tells, also to one that runs no more.
  await clear(page);
  await row(/Knots/).getByText("Knots and how to tie them").click();
  const told = page.getByRole("list", { name: "Log" }).getByRole("listitem");
  await expect(told).toHaveCount(4);
  const log = more as { log: ReadonlyArray<Obj> };
  const earlier = log.log;
  log.log = [{ at: new Date().toISOString(), state: "paused" }, ...earlier];
  await expect(told.first()).toContainText("Paused");
  log.log = earlier;
  await row(/Linux/).getByText("Linux for a small computer").click();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(row(/Linux/)).toBeFocused();
  // F2 asks for another name, and its own comes back with none.
  await page.keyboard.press("F2");
  const rename = page.getByRole("dialog", { name: "Rename" });
  await expect(rename.getByRole("textbox")).toHaveValue(/^Linux for a small computer/);
  await rename.getByRole("textbox").fill("My small computer");
  await a11y("a torrent's name");
  await page.keyboard.press("Enter");
  await wrote({ name: "My small computer" });
  await expect(rename).toHaveCount(0);
  await expect(row(/Linux/)).toBeFocused();
  // On the drive too where that is ticked, also under the name it has.
  await page.keyboard.press("F2");
  await rename.getByRole("checkbox", { name: /^Rename it on the drive, too/ }).click();
  await rename.getByRole("button", { name: "Rename" }).click();
  await wrote({ name: null, renameFiles: true });
  await expect(rename).toHaveCount(0);
  await expect(row(/Linux/)).toBeFocused();
  // Nothing is written of one left as it was.
  await page.keyboard.press("F2");
  await expect(rename).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(rename).toHaveCount(0);
  expect(asked).toEqual([]);
  await row(/Chess/).focus();
  await page.keyboard.press("F2");
  await expect(rename.getByRole("textbox")).toHaveAttribute("placeholder", "chess_1900");
  await rename.getByRole("textbox").fill("");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => asked)
    .toEqual([{ ref: { _tag: "torrent", id: "held" }, patch: { name: null } }]);
  asked.length = 0;
  // Cmd or Ctrl picks another with it, and a button acts on both.
  await row(/Linux/).click();
  await row(/rivers/).click({ modifiers: ["ControlOrMeta"] });
  const bar = page.getByRole("toolbar", { name: "Selected torrents" });
  await expect(bar).toContainText("2 selected");
  // The limits of both are one window, and only what is touched there is written.
  await bar.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Limits…" }).click();
  const limits = page.getByRole("dialog", { name: "Limits of 2 torrents" });
  // One that can't be taken says so, and the window stays with the rest.
  await limits.getByRole("textbox", { name: "Connected peers, at most" }).fill("2.5");
  await limits.getByRole("button", { name: "Save" }).press("Enter");
  await expect(limits).toContainText("A whole number above zero, or nothing");
  await limits.getByRole("textbox", { name: "Connected peers, at most" }).fill("");
  // The numbers of a rule show, and can be others.
  await limits.getByRole("button", { name: /^After the download/ }).click();
  await page.getByRole("menuitemradio", { name: "Share, then stop" }).click();
  await limits.getByRole("textbox", { name: "Stop at ratio" }).fill("3");
  await page.keyboard.press("Enter");
  await limits.getByRole("button", { name: /^After the download/ }).click();
  await page.getByRole("menuitemradio", { name: "No rule of their own" }).click();
  await a11y("the limits of several");
  await limits.getByRole("textbox", { name: "Up, at most" }).fill("1");
  await limits.getByRole("button", { name: "Save" }).click();
  await expect(limits).toHaveCount(0);
  await expect
    .poll(() => asked)
    .toEqual(
      ["fast", "look"].map((id) => ({ ref: { _tag: "torrent", id }, patch: { up: 1_000_000 } })),
    );
  asked.length = 0;
  await page.evaluate(() => {
    const held = window as unknown as { copied?: string };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void (held.copied = text) },
    });
  });
  const copiedNow = () => page.evaluate(() => (window as unknown as { copied?: string }).copied);
  for (const [what, is] of [
    ["Names", "Linux for a small computer, with every package\nPhotographs of rivers"],
    ["Magnet links", /^magnet:\?xt=urn:btih:fast.*&tr=.*\nmagnet:\?xt=urn:btih:look/],
    ["Folders", "/Users/somebody/Downloads/Torrents"],
  ] as const) {
    await bar.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Copy" }).click();
    await page.getByRole("menuitem", { name: what }).click();
    await expect.poll(copiedNow).toEqual(typeof is === "string" ? is : expect.stringMatching(is));
  }
  await bar.getByRole("button", { name: "Pause" }).click();
  await expect
    .poll(() => asked)
    .toEqual([
      { ref: { _tag: "torrent", id: "fast" }, patch: { want: "pause" } },
      { ref: { _tag: "torrent", id: "look" }, patch: { want: "pause" } },
    ]);
  asked.length = 0;
  // The files go to the trash only once the person says so.
  await bar.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Move its files to the trash/ }).click();
  const trash = page.getByRole("dialog", { name: /to the trash\?$/ });
  await expect(trash).toContainText("Linux for a small computer");
  expect(asked).toEqual([]);
  await trash.getByRole("button", { name: "Keep it" }).click();
  await expect(trash).toHaveCount(0);
  expect(asked).toEqual([]);
  // How they download is ticked for both, and the one that waits goes past the limit.
  await bar.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "How it downloads" }).click();
  await page.getByRole("menuitemcheckbox", { name: /^In order/ }).click();
  await expect
    .poll(() => asked.map((e) => e["patch"]))
    .toEqual([{ inOrder: true }, { inOrder: true }]);
  asked.length = 0;
  // Escape closes one menu after the other, and the selection stays.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(bar).toContainText("2 selected");
  // Moved together, to the one folder that is picked.
  await answer(page, { pick: "/Volumes/Big/New" });
  await bar.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move files…", exact: true }).click();
  await expect
    .poll(() => asked)
    .toEqual(
      ["fast", "look"].map((id) => ({
        ref: { _tag: "torrent", id },
        patch: { folder: "/Volumes/Big/New" },
      })),
    );
  asked.length = 0;
  await expect(bar.getByRole("button", { name: "More", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(row(/rivers/)).toBeFocused();
  // One that waits to move is left where it is from its details.
  await row(/Open textbooks/).click();
  await details.getByRole("tab", { name: "Overview" }).click();
  await expect(details).toContainText("will move to Books");
  await expect(details).toContainText("Moves to");
  await a11y("a torrent that waits to move");
  await details.getByRole("button", { name: "Leave the files where they are" }).click();
  await expect
    .poll(() => asked)
    .toEqual([
      {
        ref: { _tag: "torrent", id: "give" },
        patch: { folder: "/Users/somebody/Downloads/Torrents" },
      },
    ]);
  asked.length = 0;
  await page.keyboard.press("Escape");
  // One that is whole has no more to say of how it downloads, only of how it is shared.
  await row(/Free fonts/).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "How it downloads" })).toHaveCount(0);
  await page.getByRole("menuitemcheckbox", { name: /^Super seeding/ }).click();
  await expect.poll(() => asked.map((e) => e["patch"])).toContainEqual({ superSeed: true });
  asked.length = 0;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await row(/Free fonts/).click({ button: "right" });
  await expect(details).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Remove, and keep its files" }).click();
  await expect(page.getByText("Off the list. Its files stay in their folder.")).toBeVisible();
  asked.length = 0;
  await page.getByRole("button", { name: "Pause all torrents" }).click();
  await expect
    .poll(() => asked.map((e) => (e["ref"] as Obj)["id"]))
    // Rivers, added above, among them.
    .toEqual(
      [expect.any(String)].concat([
        "fast",
        "rest",
        "find",
        "look",
        "read",
        "soon",
        "line",
        "give",
        "ever",
      ]),
    );

  // In a phone's room the details are a page, and nothing covers a name in the list.
  await page.setViewportSize({ width: 390, height: 800 });
  await row(/Linux/).click();
  await page.getByRole("button", { name: "Back to Torrents" }).click();
  const mend = row(/Birdsong/).getByRole("button", { name: /Download what is missing/ });
  const name = row(/Birdsong/).getByText("Birdsong at dawn");
  await expect
    .poll(async () => (await mend.boundingBox())!.y - (await name.boundingBox())!.y)
    .toBeGreaterThan(20);
  await a11y("torrents on a phone");
});
