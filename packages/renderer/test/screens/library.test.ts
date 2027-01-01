// The Library on a real core: what it shows of everything downloaded, a
// course's own page, taking things out, back and to the trash, and reading the
// PDF beside a course.
// Shows: library, nav.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect, Stream } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, routeCore } from "./journey.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** The entries that show, by the one label each has. */
const entries = (page: Page) => page.getByRole("grid", { name: "Library" }).getByRole("row");
const shows = async (page: Page, ...names: ReadonlyArray<RegExp>) => {
  await expect(entries(page)).toHaveCount(names.length);
  // Those downloaded side by side end in either order.
  for (const name of names)
    await expect(entries(page).and(page.getByRole("row", { name }))).toHaveCount(1);
};
const line = (page: Page, name: RegExp) =>
  page.getByRole("navigation", { name: "Filters" }).getByRole("button", { name });

/** Puts `n` more things in the Library, every tenth a playlist, straight into the core's database: downloading as many would take minutes. */
const fill = (data: string, n: number) => {
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  const thing = db.prepare(
    `INSERT INTO library_items (site, id, link, catalog, shown, chip, newest)
      VALUES ('fixture', ?, '', json_object('title', ?), 'entry', 'videos', ?)`,
  );
  const list = db.prepare(
    `INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
      VALUES ('fixture', ?, 'playlist', 0, 0, 1)`,
  );
  db.exec("BEGIN");
  for (let i = 1; i <= n; i++) {
    thing.run(`more${i}`, `More ${i}`, i);
    if (i % 10 === 0) list.run(`more${i}`);
  }
  db.exec("COMMIT");
  db.close();
};

/** Puts a course in sections in the Library, as one in a folder of the person's own is kept. */
const inSections = (
  data: string,
  title: string,
  parts: Readonly<Record<string, ReadonlyArray<string>>>,
) => {
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  const put = (id: string, name: string, holds: ReadonlyArray<readonly [string, string]>) => {
    db.prepare(
      `INSERT INTO library_items (site, id, link, catalog, shown, chip, newest, things)
        VALUES ('folder', ?, '', json_object('title', ?), ?, 'courses', 1, ?)`,
    ).run(id, name, id === title ? "entry" : "inside", holds.length);
    if (holds.length === 0) return;
    db.prepare(
      `INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed, library_type)
        VALUES ('folder', ?, 'show', 0, 0, 1, 'courses')`,
    ).run(id);
    for (const [n, [held]] of holds.entries()) {
      db.prepare(
        `INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id, is_list,
            recorded, last_position, first_listed)
          VALUES (?, 'folder', ?, 'folder', ?, ?, ?, ?, 1)`,
      ).run(`e_${id}_${held}`, id, held, Number(held in parts), n + 1, n + 1);
      db.prepare(
        `INSERT INTO library_holds (list_site, list_id, site, id, since)
          VALUES ('folder', ?, 'folder', ?, 1)`,
      ).run(id, held);
    }
  };
  db.exec("BEGIN");
  put(
    title,
    title,
    Object.keys(parts).map((p) => [p, p]),
  );
  for (const [part, lessons] of Object.entries(parts)) {
    put(
      part,
      part,
      lessons.map((l) => [l, l]),
    );
    for (const l of lessons) put(l, l, []);
  }
  db.exec("COMMIT");
  db.close();
};

/** A PDF with a page for each of `pages`, which says it; on the first, a link for each of `links`. */
const pdfOf = (pages: ReadonlyArray<string>, links: ReadonlyArray<string>) => {
  const annotations = links.map(
    (action, i) =>
      `<< /Type /Annot /Subtype /Link /Rect [50 ${600 - i * 50} 250 ${630 - i * 50}] /A << ${action} >> >>`,
  );
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((words, i) => {
      const drawn = `BT /F 24 Tf 50 700 Td (${words}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F 3 0 R >> >> /Annots [${i === 0 ? annotations.join(" ") : ""}] >>`,
        `<< /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`,
      ];
    }),
  ];
  let file = "%PDF-1.7\n";
  const starts = objects.map((o, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const count = objects.length + 1;
  return `${file}xref\n0 ${count}\n0000000000 65535 f \n${starts.join("")}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`;
};

const course = /^Watercolour from zero, 3 of 4, Course, 1 didn't arrive$/;
const bread = /^Making bread at home, /;
const album = /^Dusk, 3 tracks, Album, Northern Lights$/;
const maps = /^A short history of maps, Not found$/;

test("the Library shows each thing downloaded once, a course as one that says a lesson didn't arrive; its page gets that lesson; what is taken out leaves, waits under Taken out and comes back; the trash asks first, naming what stays; as a table it goes by name both ways; and Select all of hundreds says how many at once, takes all but one unticked meanwhile, offers what they take once all are read, and asks what its lists hold once; a course in sections numbers its lessons through them, and keeps one folded, whose lessons Select all takes and Find shows; and a PDF beside a course opens in the place of its details, again at the page it was left at, with no link but a web page's leading anywhere", async () => {
  const { page, scenario, a11y } = await journey(browser, "library");
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await shows(page, course, bread, album, maps);
  await line(page, /^Music/).click();
  await shows(page, album);
  await line(page, /^Lists/).click();
  await shows(page, course, album);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await shows(page, course, bread, album, maps);

  // The course's page, by the keyboard, and back to where the person was.
  await entries(page).filter({ hasText: "Watercolour" }).focus();
  await page.keyboard.press("Enter");
  const lessons = page.getByRole("grid", { name: "Watercolour from zero" }).getByRole("row");
  await expect(lessons).toHaveText([
    /Brushes and paper/,
    /Your first wash/,
    /Mixing greens.*Cancelled/,
    /Skies/,
    /Wet on wet.*Taken out/,
  ]);
  await page.getByRole("button", { name: /^Missing/ }).click();
  await expect(lessons).toHaveText([/Mixing greens.*Cancelled/]);
  await page.getByRole("button", { name: /^All/ }).click();
  await expect(lessons).toHaveCount(5);
  const get = page.getByRole("button", { name: "Get the missing one" });
  await get.click();
  await expect(get).toHaveCount(0);
  await expect(lessons.nth(2)).not.toContainText(/Cancelled|On its way/);
  await lessons.nth(2).focus();
  await page.keyboard.press("Escape");
  const back = entries(page).filter({ hasText: "Watercolour" });
  await expectFocus(page, back, "the course");
  await expect(back).toHaveAccessibleName(/^Watercolour from zero, 4 lessons, Course, /);

  // Taken out, its files stay, and the message brings it back.
  await entries(page).filter({ hasText: "Dusk" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Take out of the Library" }).click();
  await expect(entries(page).filter({ hasText: "Dusk" })).toHaveCount(0);
  await line(page, /^Taken out/).click();
  await shows(page, /^Wet on wet, /, /^Spring garden tour, /, album);
  // Its details still show what it holds.
  await entries(page).filter({ hasText: "Dusk" }).click();
  await expect(page.getByRole("region", { name: "What it holds" }).getByRole("button")).toHaveCount(
    3,
  );
  await page.getByRole("button", { name: "Close details" }).click();
  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Put back" }).click();
  await shows(page, /^Wet on wet, /, /^Spring garden tour, /);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(entries(page).filter({ hasText: "Dusk" })).toHaveCount(1);

  // The trash says how many files go and what stays, and leaving the question keeps them.
  await entries(page).filter({ hasText: "Watercolour" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to trash…" }).click();
  const question = page.getByRole("dialog", { name: "Move 4 files to the trash?" });
  await expect(question).toContainText("Wet on wet: you took it out of the Library by itself");
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(question).toHaveCount(0);
  await expect(entries(page).filter({ hasText: "Watercolour" })).toHaveCount(1);

  // As a table, a heading orders it, and the other way round.
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const names = entries(page).filter({ hasNot: page.getByRole("columnheader") });
  const head = page.getByRole("columnheader", { name: "Name", exact: true }).getByRole("button");
  await head.click();
  await expect(names).toHaveText([/^A short history/, /^Dusk/, /^Making bread/, /^Watercolour/]);
  await head.click();
  await expect(names).toHaveText([/^Watercolour/, /^Making bread/, /^Dusk/, /^A short history/]);

  // Several pages of them, each with lists.
  fill(scenario.data, 260);
  const core = await routeCore(page);
  await page.reload();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await names.first().focus();
  const pages = core.hold((sent) => sent.includes('"method":"find"') && sent.includes('"after"'));
  await page.keyboard.press("ControlOrMeta+a");
  const bar = page.getByRole("toolbar", { name: "Picked in the Library" });
  const trash = bar.getByRole("button", { name: /^Move to trash/ });
  await expect(bar).toContainText("264 selected");
  await expect(trash).toHaveCount(0);
  await names.first().click({ modifiers: ["ControlOrMeta"] });
  await expect(bar).toContainText("263 selected");
  pages.release();
  await expect(trash).toBeVisible();
  await expect(bar).toContainText("263 selected");
  const ofLists = () => core.requests().filter((r) => r.includes('"where":{"list":'));
  await expect.poll(() => ofLists().length).toBe(1);

  // Folded, a section hides its lessons and loses none of them.
  inSections(scenario.data, "Pottery", {
    Clay: ["Wedging", "Coils"],
    Glaze: ["Dipping", "Firing"],
  });
  // Its row shows before the search narrows the table too, which then draws its rows anew, so
  // one reached before that loses the focus, and the key goes nowhere.
  const found = async (title: string) => {
    await page.getByLabel("Search the Library").fill(title);
    await expect(names).toHaveText([new RegExp(`^${title}`)]);
    return names.first();
  };
  const pottery = async () => {
    await page.reload();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await (await found("Pottery")).focus();
    await page.keyboard.press("Enter");
    return page.getByRole("grid", { name: "Pottery" }).getByRole("row");
  };
  let parts = await pottery();
  await expect(parts).toHaveText([/Clay/, /1Wedging/, /2Coils/, /Glaze/, /3Dipping/, /4Firing/]);
  await parts.first().focus();
  await page.keyboard.press("Enter");
  await expect(parts).toHaveText([/Clay/, /Glaze/, /3Dipping/, /4Firing/]);
  parts = await pottery();
  await expect(parts).toHaveText([/Clay/, /Glaze/, /3Dipping/, /4Firing/]);
  await parts.last().focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(bar).toContainText("4 selected");
  await page.keyboard.press("Escape");
  await page.getByPlaceholder("Search these lessons").fill("Coils");
  await expect(parts).toHaveText([/Clay/, /2Coils/]);

  // A PDF beside a course is read in the place of its details, and again from the page it
  // was left at; of its links only a web page's leads anywhere.
  const folder = path.join(scenario.data, "..", "Ceramics");
  mkdirSync(folder);
  writeFileSync(
    path.join(folder, "Plan.pdf"),
    pdfOf(
      ["What to bring", "Wedging", "Firing"],
      [
        "/S /URI /URI (https://ceramics.example/shop)",
        "/S /JavaScript /JS (app.alert\\(1\\))",
        "/S /URI /URI (javascript:alert\\(1\\))",
        "/S /URI /URI (file:///etc/hosts)",
        "/S /URI /URI (mailto:ann@ceramics.example)",
        "/S /Launch /F (Clay.mp4)",
      ],
    ),
  );
  // Once its sync ended, which settles by itself what in it is a course.
  // oxlint-disable-next-line typescript/no-explicit-any -- the contract's records, read as JSON
  const synced: any = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "own_folder" }, patch: { path: folder } }],
        } as never);
        const told = c.watch({ of: { _tag: "own_folder", where: {} } } as never);
        return yield* (told as Stream.Stream<any, unknown>).pipe(
          Stream.filter((e) => e._tag === "record" && e.record.state === "idle"),
          Stream.runHead,
          Effect.map((o) => (o._tag === "Some" ? o.value.record : undefined)),
        );
      }),
    ) as Effect.Effect<unknown>,
  );
  inSections(scenario.data, "Ceramics", { Kiln: ["Loading"] });
  const db = new DatabaseSync(path.join(scenario.data, "arroxy.db"));
  db.prepare(`INSERT INTO library_folder_courses (folder, path, list) VALUES (?, '', ?)`).run(
    synced.ref.id,
    "Ceramics",
  );
  db.close();
  await page.reload();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await (await found("Ceramics")).click();

  const plan = page
    .getByRole("group", { name: "Files that go with it" })
    .getByRole("button", { name: /^Plan/ })
    .first();
  const drawn = page.getByRole("region", { name: "Plan.pdf" });
  await plan.click();
  await expect(drawn).toContainText("What to bring");
  // One that leads nowhere has no address.
  const links = drawn.locator("a[href]");
  await expect(links).toHaveAttribute("href", "https://ceramics.example/shop");
  await expect(links).toHaveCount(1);
  await a11y("a PDF");
  const at = page.getByLabel("Page", { exact: true });
  await at.fill("3");
  await at.press("Enter");
  await expect(drawn).toContainText("Firing");
  await page.keyboard.press("Escape");
  await expectFocus(page, plan, "the PDF");
  await plan.click();
  await expect(at).toHaveValue("3");
  await expect(drawn).toContainText("Firing");
});
