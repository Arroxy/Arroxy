// The actions on a finished video, on a core that runs the real tools: no
// gate path makes a video result without them.  The item is a 3-second
// clip FFmpeg makes (blackbox `makeMedia`), served by the fixture site with
// two chapters, "Intro" to 1.5 s and "Outro" after (hand-written, modeled on
// a video a site splits into chapters), downloaded once over the API before
// the tests; each test's core starts on a copy of that core's data folder.
// Shows: actions.
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { startDaemon, stopDaemon } from "@arroxy/dev/daemon";
import { tempFolder } from "@arroxy/dev/temp";
import { devToolsCache, unpackDevTool } from "@arroxy/dev/tools";
import * as fixture from "../../../fixture-site/src/site.ts";
import { makeMedia } from "../../../blackbox/test/media.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

const ITEM = "chaptered";
const TITLE = `Fixture ${ITEM}`;

const call = (data: string, method: string, payload: unknown) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "cli"), (s) => s.call(method as never, payload as never)),
    ),
  ) as Promise<Record<string, any>>;

let browser: Browser;
let site: fixture.Site;
// A stopped core's data folder: the real tools, routed through the site, the
// clip downloaded whole, and Your defaults evening the loudness by adjusting
// the sound.
let seed: string;
beforeAll(async () => {
  browser = await launch();
  const cache = devToolsCache();
  const ff = await unpackDevTool("ffmpeg", tempFolder("actions-ff"));
  const media = makeMedia(ff.files["ffmpeg"]!, tempFolder("actions-media"), ff.env ?? {});
  const clip = new Uint8Array(readFileSync(path.join(media, "clip.mp4")));
  site = await fixture.start(
    [
      {
        ...fixture.subtitled(ITEM, {
          formats: [
            {
              id: "clip",
              ext: "mp4",
              type: "video/mp4",
              bytes: clip,
              video: { width: 640, height: 360, fps: 30, codec: "avc1.64001e" },
              audio: { codec: "mp4a.40.2", channels: 1, language: "en", original: true },
            },
          ],
        }),
        duration: 3,
        chapters: [
          { start: 0, end: 1.5, title: "Intro" },
          { start: 1.5, end: 3, title: "Outro" },
        ],
        segments: [],
      },
    ],
    { tools: cache },
  );
  const folder = tempFolder("actions-seed");
  seed = path.join(folder, "data");
  mkdirSync(seed);
  // Without the answer the download would wait for a person.
  const started = await startDaemon(seed, ["--tools", cache], undefined, {
    ARROXY_TERMS: "understood",
  });
  if (started._tag !== "ready")
    throw new Error(`The core didn't start: ${JSON.stringify(started)}`);
  try {
    await call(seed, "edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    });
    const added = await call(seed, "add", {
      inputs: [{ _tag: "link", url: fixture.link(ITEM) }],
      choices: { folder: path.join(folder, "out") },
    });
    const ref = added["tasks"][0]["ref"];
    await call(seed, "wait", { ref });
    const got = await call(seed, "get", { ref });
    if (got["state"]?.["_tag"] !== "done")
      throw new Error(`The download didn't finish: ${JSON.stringify(got["state"])}`);
    await call(seed, "edit", {
      batch: [{ ref: { _tag: "defaults" }, patch: { choices: { loudness: "adjust" } } }],
    });
  } finally {
    await stopDaemon(seed);
  }
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await site?.close();
});

// Starts a core on a copy of the seed's data folder.
const open = async (folder: string) => {
  const data = path.join(folder, "data");
  cpSync(seed, data, { recursive: true });
  const started = await startDaemon(data, ["--tools", devToolsCache()]);
  if (started._tag !== "ready")
    throw new Error(`The core didn't start: ${JSON.stringify(started)}`);
  return { data, stop: async () => void (await stopDaemon(data)) };
};

const doneRows = (page: Page) =>
  page.getByRole("grid", { name: "Downloads" }).getByRole("row").filter({ hasText: TITLE });
async function menuOf(page: Page) {
  await expect(doneRows(page)).toHaveCount(1);
  await doneRows(page)
    .getByRole("button", { name: /^More for/ })
    .click();
  return page.getByRole("menu");
}

test("a finished video's menu lists its copies, then what changes this file, and Change container to MKV under defaults that adjust the loudness offers Change file", async () => {
  const { page, a11y } = await journey(browser, { name: "actions-tools-menu", open });
  const menu = await menuOf(page);
  const acts = ["Trim", "Extract audio", "Convert", "Loudness", "Change container", "Embed"];
  await expect(
    menu.getByRole("menuitem").filter({ hasText: new RegExp(`^(${acts.join("|")})$`) }),
  ).toHaveText(acts);
  await expect(menu.getByRole("group", { name: "Change this file" })).toContainText(
    "LoudnessChange containerEmbed",
  );
  await a11y("a finished video's menu");

  // Change container: the defaults' loudness adjustment would rewrite the
  // sound, which the action turns off, so it changes this file.
  await menu.getByRole("menuitem", { name: "Change container" }).click();
  const pane = page.locator("[data-pane]");
  await pane.getByRole("combobox", { name: "Video file type" }).click();
  await page.getByRole("option", { name: /^MKV/ }).click();
  await expect(pane.getByRole("button", { name: "Change file" })).toBeEnabled();
  await expect(pane).toContainText("Changes this file; the old one goes to the trash.");
  await a11y("Change container to MKV");
});

test("Trim opens on a finished video's chapters, ready to pick one and not marked optional, makes nothing of times it can't read, and puts a copy of the chapter beside it in Downloads", async () => {
  const { page, a11y } = await journey(browser, { name: "actions-tools-trim", open });
  // The file's two chapters, listed as the pane opens, the second kept.
  await (await menuOf(page)).getByRole("menuitem", { name: "Trim" }).click();
  const pane = page.locator("[data-pane]");
  const part = pane.getByRole("region", { name: /^Part to keep/ });
  await expect(part.getByRole("heading")).toHaveText("Part to keep");
  await expect(part.getByRole("option")).toHaveText([/Intro/, /Outro/]);
  await expect(
    part.getByRole("button", { name: /^(Pick a part…|Whole file instead)$/ }),
  ).toHaveCount(0);
  await part.getByRole("option").filter({ hasText: "Outro" }).click();
  await expect(part.getByRole("status")).toHaveText(/^Chapter “Outro”/);
  await a11y("Trim of a chapter");
  // The whole file again keeps the picker open, with nothing to go back to
  // and the keyboard still there.
  await part.getByRole("button", { name: "Whole file instead" }).click();
  await expect(part.getByRole("option")).toHaveText([/Intro/, /Outro/]);
  await expect(part.getByRole("button", { name: "Whole file instead" })).toHaveCount(0);
  await expect(part.getByRole("heading")).toBeFocused();
  // The defaults' loudness would still make a copy, of the whole file.
  const makeCopy = pane.getByRole("button", { name: "Make copy" });
  await expect(makeCopy).toBeEnabled();
  await part.getByRole("textbox", { name: "Start" }).fill("soon");
  await expect(makeCopy).toBeDisabled();
  await part.getByRole("option").filter({ hasText: "Outro" }).click();
  await expect(part.getByRole("status")).toHaveText(/^Chapter “Outro”/);
  await makeCopy.click();
  await expect(doneRows(page)).toHaveCount(2);
});
