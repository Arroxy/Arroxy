// The feedback form in the side pane and the asks that lead to it, on
// a real core as a user meets them: the sidebar's Feedback entry opens the
// form beside whatever screen is up, the core's stand-in intake stores what is
// sent, and the asks for feedback and a star stand in the sidebar's card, or
// on the queue while the sidebar is collapsed, until answered.  The asks'
// cores are made with finished fixture downloads (`feedback-asked`,
// `star-asked`).
// Shows: done, feedback, settings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  journey,
  routeCore,
  setDeviceLanguage,
  showOtherReports,
  usePlainProfile,
} from "./journey.ts";
import { answer } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const entry = (p: Page) =>
  p.getByRole("navigation").getByRole("button", { name: "Feedback", exact: true });
const pane = (p: Page) => p.getByRole("complementary", { name: "Send feedback" });
const reports = async (scenario: { pull: (l: string) => Promise<unknown> }) =>
  (await scenario.pull("feedback-received")) as Array<string>;
const sidebar = (p: Page) => p.getByRole("navigation");
const collapse = (p: Page) => p.getByRole("button", { name: "Hide the sidebar" }).click();
const feedbackAsk = "Enjoying Arroxy? You've finished 10 downloads.";
const starAsk = "Enjoying Arroxy? A star on GitHub helps others find it.";

test("the sidebar's Feedback entry opens the form beside Downloads, and its close shuts it", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-intake");
  await entry(p).click();
  await expect(pane(p)).toBeVisible();
  // Beside the screen, which is still there.
  await expect(p.getByRole("textbox", { name: "Find" })).toBeVisible();
  await a11y("the feedback form beside Downloads");
  await pane(p).getByRole("button", { name: "Close" }).click();
  await expect(pane(p)).toHaveCount(0);
});

test("the form stays open across screens, beside each", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await entry(p).click();
  await p.getByRole("textbox", { name: "Your message" }).fill("Kept across screens");
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  await expect(p.getByRole("listbox", { name: "Settings sections" })).toBeVisible();
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveValue("Kept across screens");
  await sidebar(p).getByRole("button", { name: "Done" }).click();
  await expect(p.getByRole("textbox", { name: "Search Done" })).toBeVisible();
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveValue("Kept across screens");
  // Closed unsent, the draft is still there when it opens again.
  await pane(p).getByRole("button", { name: "Close" }).click();
  await entry(p).click();
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveValue("Kept across screens");
});

test("Help's Feedback opens the form", async () => {
  const { page: p } = await journey(browser, "feedback-intake", { shell: true });
  await answer(p, { menu: "feedback" });
  await expect(pane(p)).toBeVisible();
  await pane(p).getByRole("button", { name: "Close" }).click();
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  // Settings has no Feedback section of its own any more.
  await expect(
    p.getByRole("listbox", { name: "Settings sections" }).getByRole("option", { name: "Feedback" }),
  ).toHaveCount(0);
});

test("where the core has no address for feedback, there is no Feedback entry", async () => {
  const { page: p } = await journey(browser, "fresh");
  await expect(sidebar(p).getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(entry(p)).toHaveCount(0);
});

// The core sends the report to its own address; the stand-in intake is the fixture site's.
test("Feedback sends the words written, the diagnostics shown unless unticked, and gives way to the report number sent", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await entry(p).click();
  const send = pane(p).getByRole("button", { name: "Send", exact: true });
  // Nothing to send until something is written.
  await expect(send).toBeDisabled();
  const message = p.getByRole("textbox", { name: "Your message" });
  await message.fill("The queue forgets a paused task");
  await p.getByRole("textbox", { name: "How to reach you" }).fill("ann@example.com");
  // The count shows only near the limit.
  await expect(p.getByText(/ left$/)).toHaveCount(0);
  await message.fill("x".repeat(4600));
  await expect(p.getByText("400 left")).toBeVisible();
  await message.fill("The queue forgets a paused task");
  // Beside it, the public way in: a new issue on GitHub.
  await expect(pane(p).getByRole("link", { name: "Report on GitHub" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/new$/i,
  );
  await p.getByRole("button", { name: "What a report contains" }).click();
  const shown = p.getByRole("textbox", { name: "The diagnostics a report would carry" });
  await expect(shown).toBeVisible();
  // Ticked from the start: what the pane shows is what leaves.
  const diagnostics = p.getByRole("checkbox", { name: "Include diagnostics" });
  await expect(diagnostics).toBeChecked();
  const text = await shown.inputValue();
  await a11y("Feedback, written, with what a report contains shown");
  await send.click();
  const status = p.getByRole("status").filter({ hasText: "Thank you. Your report number is" });
  await expect(status).toBeVisible();
  await expect(status).toContainText("deleted from our server after 30 days");
  const [first] = await reports(scenario);
  const wire = JSON.parse(first ?? "{}");
  expect(wire).toMatchObject({
    message: "The queue forgets a paused task",
    contact: "ann@example.com",
  });
  expect(wire.diagnostics).toBe(text);
  await expect(status.locator("code")).toHaveText(wire.report_id);
  await a11y("Feedback, sent");
  // Once sent, the form gives way to the confirmation: nothing there still looks editable.
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveCount(0);
  await status.getByRole("button", { name: "Write another" }).click();
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveValue("");
  // The contact sent stays for the next report, still editable.
  await expect(p.getByRole("textbox", { name: "How to reach you" })).toHaveValue("ann@example.com");
  // The sent report's number goes with it.
  await expect(status).toHaveCount(0);
  // What a report contains stays open from before.
  await expect(shown).toBeVisible();
  // A window opened afresh has the contact from the core, not from the form's draft.
  await p.reload();
  await entry(p).click();
  await expect(p.getByRole("textbox", { name: "How to reach you" })).toHaveValue("ann@example.com");
  await p.getByRole("textbox", { name: "Your message" }).fill("Second report");
  await expect(diagnostics).toBeChecked();
  await diagnostics.click();
  await p.getByRole("textbox", { name: "How to reach you" }).fill("");
  await send.click();
  await expect(status).toBeVisible();
  const sent = await reports(scenario);
  expect(sent).toHaveLength(2);
  // Unticked, the diagnostics stay on this computer; a cleared contact goes with none.
  expect(JSON.parse(sent[1] ?? "{}")).not.toHaveProperty("diagnostics");
  expect(JSON.parse(sent[1] ?? "{}")).not.toHaveProperty("contact");
});

test("Report this opens the form about a failed download and sends it first, whatever was reported before it, and the sites the last downloads were from show beside Include diagnostics while it is ticked", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-failed");
  const row = (title: string) => p.locator("[role=row][data-key]").filter({ hasText: title });
  const details = p.getByRole("complementary", { name: "Download details" });
  const message = p.getByRole("textbox", { name: "Your message" });
  await row("subtitled").click();
  await details.getByRole("button", { name: "Report this" }).click();
  await expect(pane(p)).toContainText("Fixture subtitled");
  await message.fill("It stops at once");
  // About an older one instead, from its menu: the words written stay.
  await row("q002").getByRole("button", { name: /^More/ }).click();
  await p.getByRole("menuitem", { name: "Report this" }).click();
  await expect(pane(p)).toContainText("Fixture q002");
  await expect(pane(p)).not.toContainText("Fixture subtitled");
  await expect(message).toHaveValue("It stops at once");
  await p.getByRole("button", { name: "What a report contains" }).click();
  await a11y("Feedback about a failed download, with what a report contains shown");
  const sites = pane(p).getByText(/^Your last downloads: /);
  await expect(sites).toBeVisible();
  const diagnostics = p.getByRole("checkbox", { name: "Include diagnostics" });
  await diagnostics.click();
  await expect(sites).toHaveCount(0);
  await diagnostics.click();
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const [sent] = await reports(scenario);
  expect(JSON.parse(JSON.parse(sent ?? "{}").diagnostics).recent[0]).toMatchObject({
    code: "path_too_long",
  });
});

test("after Send, the form asks whether the downloads' links go too: only those left in the list go, and none on Send without links or Escape", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-failed");
  await entry(p).click();
  const message = p.getByRole("textbox", { name: "Your message" });
  const send = pane(p).getByRole("button", { name: "Send", exact: true });
  await message.fill("Two of them failed");
  await send.click();
  const question = p.getByRole("heading", { name: "Send the links of these downloads too?" });
  await expect(question).toBeFocused();
  // As it would go: without the unlisted video's key.
  await expect(pane(p).getByText("https://vimeo.com/100000001", { exact: true })).toBeVisible();
  await a11y("Feedback, asking about the links");
  await p.getByRole("button", { name: /^Leave out .*youtube/i }).click();
  // Escape steps back to the message; what was left out stays out.
  await p.keyboard.press("Escape");
  await expect(message).toHaveValue("Two of them failed");
  await expect(message).toBeFocused();
  expect(await reports(scenario)).toHaveLength(0);
  await send.click();
  await expect(pane(p).getByText(/youtube\.com/)).toHaveCount(0);
  await p.getByRole("button", { name: "Send with the link", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  await p.getByRole("button", { name: "Write another" }).click();
  await message.fill("Once more");
  await send.click();
  await p.getByRole("button", { name: "Send without links" }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const [withOne, withNone] = (await reports(scenario)).map((r) => JSON.parse(r) as object);
  expect(withOne).toMatchObject({ links: [{ link: "https://vimeo.com/100000001" }] });
  expect(withNone).not.toHaveProperty("links");
});

test("Include diagnostics says in a tooltip what it carries", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await entry(p).click();
  await p.locator("label").filter({ hasText: "Include diagnostics" }).hover();
  await expect(p.locator("[data-slot=tooltip-content][data-open]")).toContainText(
    "without titles, links or sign-ins",
  );
});

test("Feedback that wasn't sent keeps the words, says when to try again and sends on Try again", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await entry(p).click();
  await scenario.pull("feedback-intake", "limits", "120");
  const message = p.getByRole("textbox", { name: "Your message" });
  await message.fill("A report the intake limits");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  const why = p.getByRole("alert").filter({ hasText: "The feedback wasn't sent" });
  await expect(why).toContainText("Wait about 2 minutes before you try again");
  await expect(message).toHaveValue("A report the intake limits");
  await a11y("Feedback, not sent");
  await scenario.pull("feedback-intake", "stores");
  await p.getByRole("button", { name: "Try again" }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const sent = await reports(scenario);
  expect(sent).toHaveLength(1);
  // What Try again sends is the words that were kept.
  expect(JSON.parse(sent[0] ?? "{}").message).toBe("A report the intake limits");
});

test("the feedback ask stands in the sidebar's card beside the Feedback entry, and Not now ends it", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-asked");
  const card = sidebar(p).getByText(feedbackAsk);
  await expect(card).toBeVisible();
  await expect(entry(p)).toBeVisible();
  // The card says it once: the queue shows no line of its own.
  await expect(p.getByText(feedbackAsk)).toHaveCount(1);
  await a11y("the feedback ask in the sidebar");
  await sidebar(p).getByRole("button", { name: "Not now" }).click();
  await expect(p.getByText(feedbackAsk)).toHaveCount(0);
});

test("the feedback ask, with the sidebar collapsed, is a line on the queue, which Send feedback answers by opening the form, and sending ends the ask", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-asked");
  await collapse(p);
  const line = p.getByText(feedbackAsk);
  await expect(line).toHaveCount(1);
  await expect(sidebar(p).getByText(feedbackAsk)).toHaveCount(0);
  await a11y("the feedback ask on the queue, the sidebar collapsed");
  await p.getByRole("button", { name: "Send feedback" }).click();
  await expect(pane(p)).toBeVisible();
  // While the form is open, neither shows the ask.
  await expect(line).toHaveCount(0);
  // Closed unsent, the ask is back.
  await pane(p).getByRole("button", { name: "Close" }).click();
  await expect(line).toHaveCount(1);
  await p.getByRole("button", { name: "Send feedback" }).click();
  await p.getByRole("textbox", { name: "Your message" }).fill("Liking it so far");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
  await pane(p).getByRole("button", { name: "Close" }).first().click();
  await expect(p.getByText(feedbackAsk)).toHaveCount(0);
});

test("the card's Send feedback opens the form, and closing it unsent keeps the card", async () => {
  const { page: p } = await journey(browser, "feedback-asked");
  await sidebar(p).getByRole("button", { name: "Send feedback" }).click();
  await expect(pane(p)).toBeVisible();
  await expect(p.getByText(feedbackAsk)).toHaveCount(0);
  await pane(p).getByRole("button", { name: "Close" }).click();
  await expect(sidebar(p).getByText(feedbackAsk)).toBeVisible();
});

test("the star ask opens the repository's page on Star on GitHub and ends for good, in the card or on the queue", async () => {
  const { page: p, a11y } = await journey(browser, "star-asked");
  await expect(sidebar(p).getByText(starAsk)).toBeVisible();
  await a11y("the star ask in the sidebar");
  // A popup is reported once its page answers, so the page is served here
  // and the test never reaches github.com.
  await p.context().route("https://github.com/**", (r) => r.fulfill({ body: "repository" }));
  const popup = p.waitForEvent("popup");
  await sidebar(p).getByRole("button", { name: "Star on GitHub" }).click();
  expect((await popup).url()).toBe("https://github.com/Arroxy/arroxy");
  await expect(p.getByText(starAsk)).toHaveCount(0);
});

test("the star ask on the queue, the sidebar collapsed, ends with Not now", async () => {
  const { page: p, a11y } = await journey(browser, "star-asked");
  await collapse(p);
  await expect(p.getByText(starAsk)).toHaveCount(1);
  await expect(sidebar(p).getByText(starAsk)).toHaveCount(0);
  await a11y("the star ask on the queue, the sidebar collapsed");
  await p.getByRole("button", { name: "Not now" }).click();
  await expect(p.getByText(starAsk)).toHaveCount(0);
});

// Screenshots. Pictures are made in the page, so no fixture
// file is read; each is re-encoded as WebP in the window before it is sent.
const picture = (p: Page, width: number, height: number, type = "image/png") =>
  p.evaluate(
    async ({ w, h, t }) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#3366cc";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#ffcc00";
      g.fillRect(0, 0, w / 2, h / 2);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, t));
      const bytes = new Uint8Array(await blob!.arrayBuffer());
      let text = "";
      for (const b of bytes) text += String.fromCharCode(b);
      return btoa(text);
    },
    { w: width, h: height, t: type },
  );
const file = (name: string, b64: string, mimeType = "image/png") => ({
  name,
  mimeType,
  buffer: Buffer.from(b64, "base64"),
});
const thumbs = (p: Page) => pane(p).getByRole("img", { name: /^Screenshot \d$/ });
const received = async (scenario: { pull: (l: string) => Promise<unknown> }) =>
  (await scenario.pull("feedback-images")) as Array<{
    report: string;
    image: number;
    bytes: string;
  }>;

test("Add image attaches thumbnails that Remove takes off, stops at 3 of 3, warns about what a screenshot may show, and sends each as a WebP no longer than 2560 pixels", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await entry(p).click();
  const add = pane(p).getByRole("button", { name: "Add image" });
  const picker = pane(p).locator("input[type=file]");
  await expect(pane(p).getByText("Screenshots", { exact: true })).toBeVisible();
  await expect(pane(p).getByText("Screenshots may show personal things")).toHaveCount(0);
  // Without the app's shell there is no window to take.
  await expect(pane(p).getByRole("button", { name: "Take screenshot" })).toHaveCount(0);
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveAttribute(
    "placeholder",
    /screenshot/,
  );
  const wide = await picture(p, 3000, 1200);
  await picker.setInputFiles(file("wide.png", wide));
  await expect(thumbs(p)).toHaveCount(1);
  await expect(
    pane(p).getByText("Screenshots may show personal things. Check them before you send."),
  ).toBeVisible();
  await picker.setInputFiles([
    file("a.png", await picture(p, 200, 100)),
    file("b.jpg", await picture(p, 300, 150, "image/jpeg"), "image/jpeg"),
  ]);
  await expect(thumbs(p)).toHaveCount(3);
  await expect(pane(p).getByText("3 of 3")).toBeVisible();
  await expect(add).toBeDisabled();
  await a11y("Feedback with three screenshots");
  await pane(p).getByRole("button", { name: "Remove screenshot 3" }).click();
  await expect(thumbs(p)).toHaveCount(2);
  await expect(add).toBeEnabled();
  await picker.setInputFiles(file("c.png", await picture(p, 64, 64)));
  await expect(thumbs(p)).toHaveCount(3);
  await p.getByRole("textbox", { name: "Your message" }).fill("Look at these");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const [report] = await reports(scenario);
  const wire = JSON.parse(report ?? "{}");
  expect(wire.images).toBe(3);
  const stored = await received(scenario);
  expect(stored.map((s) => s.image)).toEqual([1, 2, 3]);
  for (const s of stored) expect(s.report).toBe(wire.report_id);
  // Each is a WebP the page can decode, the first shrunk from 3000x1200 to
  // 2560 on its long side.
  const sizes = await p.evaluate(
    (all) =>
      Promise.all(
        all.map(async (b64) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const head = String.fromCharCode(...bytes.subarray(0, 4), ...bytes.subarray(8, 12));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/webp" }));
          return { head, w: bitmap.width, h: bitmap.height, size: bytes.length };
        }),
      ),
    stored.map((s) => s.bytes),
  );
  expect(sizes.map((s) => s.head)).toEqual(["RIFFWEBP", "RIFFWEBP", "RIFFWEBP"]);
  expect(sizes[0]).toMatchObject({ w: 2560, h: 1024 });
  expect(sizes[1]).toMatchObject({ w: 200, h: 100 });
  expect(sizes.every((s) => s.size <= 2_000_000)).toBe(true);
  // A sent report leaves the form empty of pictures.
  await pane(p).getByRole("button", { name: "Write another" }).click();
  await expect(thumbs(p)).toHaveCount(0);
});

test("pictures picked together are numbered and sent in the order picked, whichever is ready first, and one that can't be read holds none back", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await entry(p).click();
  // The first is the one that takes longest to re-encode, so the small one is ready before it.
  await pane(p)
    .locator("input[type=file]")
    .setInputFiles([
      file("big.png", await picture(p, 3000, 1200)),
      file("broken.png", btoa("not a picture")),
      file("small.png", await picture(p, 64, 64)),
    ]);
  await expect(pane(p).getByRole("alert")).toContainText("couldn't be read");
  await expect(thumbs(p)).toHaveCount(2);
  await p.getByRole("textbox", { name: "Your message" }).fill("Two pictures");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const stored = await received(scenario);
  expect(stored.map((s) => s.image)).toEqual([1, 2]);
  const sizes = await p.evaluate(
    (all) =>
      Promise.all(
        all.map(async (b64) => {
          const bitmap = await createImageBitmap(
            new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/webp" }),
          );
          return { w: bitmap.width, h: bitmap.height };
        }),
      ),
    stored.map((s) => s.bytes),
  );
  expect(sizes).toEqual([
    { w: 2560, h: 1024 },
    { w: 64, h: 64 },
  ]);
});

test("a picture pasted into the message box or dropped on the form attaches, and a drop of anything else is left alone", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await entry(p).click();
  const message = p.getByRole("textbox", { name: "Your message" });
  const png = await picture(p, 120, 80);
  const give = (
    target: ReturnType<Page["getByRole"]>,
    kind: "paste" | "drop",
    b64: string,
    type: string,
  ) =>
    target.evaluate(
      (el, a) => {
        const data = new DataTransfer();
        data.items.add(
          new File([Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0))], "x", { type: a.type }),
        );
        el.dispatchEvent(
          a.kind === "paste"
            ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
            : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
        );
      },
      { kind, b64, type },
    );
  await give(message, "paste", png, "image/png");
  await expect(thumbs(p)).toHaveCount(1);
  await give(message, "drop", png, "image/png");
  await expect(thumbs(p)).toHaveCount(2);
  // A file that isn't a picture attaches nothing.
  await give(message, "drop", btoa("hello"), "text/plain");
  await expect(thumbs(p)).toHaveCount(2);
  // A picture that can't be read says so and takes no place.
  await give(message, "paste", btoa("not a picture"), "image/png");
  await expect(pane(p).getByRole("alert")).toContainText("couldn't be read");
  await expect(thumbs(p)).toHaveCount(2);
});

test("with the app's shell, Take screenshot attaches the window as it was before the form opened, once, and the form asked for it as it opened", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake", { shell: true });
  const captures = () => p.evaluate(() => (globalThis as any).standIn.captures as number);
  expect(await captures()).toBe(0);
  await entry(p).click();
  await expect(pane(p)).toBeVisible();
  // Asked once, as the form opened, not when the button is pressed.
  expect(await captures()).toBe(1);
  const take = pane(p).getByRole("button", { name: "Take screenshot" });
  await expect(take).toBeEnabled();
  await take.click();
  await expect(thumbs(p)).toHaveCount(1);
  expect(await captures()).toBe(1);
  // The one window picture is taken once: no second copy of it.
  await expect(take).toBeDisabled();
  await pane(p).getByRole("button", { name: "Remove screenshot 1" }).click();
  await expect(take).toBeEnabled();
  // Closing drops it: the next opening takes the window afresh.
  await pane(p).getByRole("button", { name: "Close" }).click();
  await entry(p).click();
  expect(await captures()).toBe(2);
  await take.click();
  await p.getByRole("textbox", { name: "Your message" }).fill("The window");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  expect((await received(scenario)).map((s) => s.image)).toEqual([1]);
});

test("with the app's shell, a window that can't be captured still opens the form, with Take screenshot unavailable", async () => {
  const { page: p } = await journey(browser, "feedback-intake", { shell: true });
  await answer(p, { captureRefused: "The window has nothing painted yet" });
  await entry(p).click();
  await expect(pane(p)).toBeVisible();
  await expect(pane(p).getByRole("button", { name: "Take screenshot" })).toBeDisabled();
  await expect(thumbs(p)).toHaveCount(0);
});

test("Send waits while a picture is still being drawn as WebP, then goes with it", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await entry(p).click();
  const send = pane(p).getByRole("button", { name: "Send", exact: true });
  await p.getByRole("textbox", { name: "Your message" }).fill("Slow picture");
  await expect(send).toBeEnabled();
  // The page's decoder holds each picture until the check lets it go.
  await p.evaluate(() => {
    const g = globalThis as unknown as {
      __release?: () => void;
      createImageBitmap: (...a: Array<any>) => Promise<ImageBitmap>;
    };
    const real = g.createImageBitmap.bind(globalThis);
    g.createImageBitmap = async (...a) => {
      await new Promise<void>((done) => (g.__release = done));
      return real(...a);
    };
  });
  await pane(p)
    .locator("input[type=file]")
    .setInputFiles(file("slow.png", await picture(p, 100, 100)));
  await expect(send).toBeDisabled();
  await expect(thumbs(p)).toHaveCount(0);
  await p.evaluate(() => (globalThis as unknown as { __release: () => void }).__release());
  await expect(thumbs(p)).toHaveCount(1);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  expect(JSON.parse((await reports(scenario))[0] ?? "{}").images).toBe(1);
});

test("a report whose screenshots the intake refuses is sent without them, and says how many", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await entry(p).click();
  await scenario.pull("feedback-intake", "full");
  await pane(p)
    .locator("input[type=file]")
    .setInputFiles([
      file("a.png", await picture(p, 90, 60)),
      file("b.png", await picture(p, 90, 60)),
    ]);
  await expect(thumbs(p)).toHaveCount(2);
  await p.getByRole("textbox", { name: "Your message" }).fill("Intake full");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  await expect(
    pane(p).getByText(
      "Report sent without 2 of its screenshots: the feedback service didn't store them",
    ),
  ).toBeVisible();
  // The report went in; no screenshot was stored.
  expect(await reports(scenario)).toHaveLength(1);
  expect(await received(scenario)).toEqual([]);
});

test("closing the form unsent drops the window's picture from the draft, and keeps the other pictures and the words", async () => {
  const { page: p } = await journey(browser, "feedback-intake", { shell: true });
  await entry(p).click();
  await pane(p).getByRole("textbox", { name: "Your message" }).fill("Draft words");
  await pane(p).getByRole("button", { name: "Take screenshot" }).click();
  await pane(p)
    .locator("input[type=file]")
    .setInputFiles(file("kept.png", await picture(p, 80, 50)));
  await expect(thumbs(p)).toHaveCount(2);
  await pane(p).getByRole("button", { name: "Close" }).click();
  await entry(p).click();
  await expect(thumbs(p)).toHaveCount(1);
  await expect(p.getByRole("textbox", { name: "Your message" })).toHaveValue("Draft words");
  await expect(pane(p).getByRole("button", { name: "Take screenshot" })).toBeEnabled();
});

test("the form asks the core for what a report carries when it opens, and for no change of the window's records", async () => {
  const j = await journey(browser, "feedback-intake");
  const p = j.page;
  const core = await routeCore(p);
  // The sidebar's entry stands once the core has said it takes feedback.
  await expect(entry(p)).toBeVisible();
  const asked = core.hold((payload) => payload.includes('"_tag":"feedback"'));
  await entry(p).click();
  await expect
    .poll(() => asked.asked, { message: "the form asked when it opened" })
    .toBeGreaterThan(0);
  asked.release();
  await expect(pane(p).getByRole("button", { name: "Send", exact: true })).toBeVisible();
  const again = core.hold((payload) => payload.includes('"_tag":"feedback"'));
  const events = core.holdEvents();
  await usePlainProfile(j.scenario.data);
  await expect
    .poll(() => events.asked, { message: "the core told the window of the change" })
    .toBeGreaterThan(0);
  events.release();
  // The window takes the change in before it takes a click.
  await pane(p).getByRole("heading", { name: "Send feedback" }).click();
  expect(again.asked).toBe(0);
  again.release();
});

test("when the core can't give what a report carries, the form says so, and Try again, which keeps the focus, asks once more", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  const core = await routeCore(p);
  await expect(entry(p)).toBeVisible();
  // Hand-written on the refusal the contract's strict decode gives a value it doesn't accept.
  const refusing = core.refuse(
    (payload) => payload.includes('"_tag":"feedback"'),
    { _tag: "invalid", message: "Some values aren't ones this core accepts", problems: [] },
    { always: true },
  );
  await entry(p).click();
  await expect(pane(p).getByText("Arroxy couldn't load the feedback form.")).toBeVisible();
  const again = pane(p).getByRole("button", { name: "Try again" });
  await again.click();
  await expect(again).toBeFocused();
  refusing.lift();
  const asked = core.hold((payload) => payload.includes('"_tag":"feedback"'));
  await again.click();
  await expect(pane(p).getByText("Loading…")).toBeVisible();
  await expect(again).toHaveCount(0);
  asked.release();
  await expect(pane(p).getByRole("button", { name: "Send", exact: true })).toBeVisible();
});

test("a report goes as the form showed it when what it carries changed while it was written", async () => {
  const j = await journey(browser, "feedback-intake");
  const p = j.page;
  await entry(p).click();
  const message = p.getByRole("textbox", { name: "Your message" });
  await message.fill("A report written while the language changed");
  await setDeviceLanguage(j.scenario.data, "hu");
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const [whole] = (await reports(j.scenario)).map((r) => JSON.parse(r) as object);
  expect(whole).toHaveProperty("language");
  expect(whole).not.toMatchObject({ language: "hu" });
  expect(whole).toHaveProperty("diagnostics");
});

test("a report the core no longer knows the contents of isn't sent, says so, keeps the words, and goes on Try again with what it carries read again", async () => {
  const j = await journey(browser, "feedback-intake");
  const p = j.page;
  await entry(p).click();
  const message = p.getByRole("textbox", { name: "Your message" });
  await message.fill("A report written while the language changed");
  await setDeviceLanguage(j.scenario.data, "hu");
  await showOtherReports(j.scenario.data);
  await pane(p).getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    p.getByRole("alert").filter({ hasText: "What the report carries changed while you wrote" }),
  ).toBeVisible();
  await expect(message).toHaveValue("A report written while the language changed");
  await p.getByRole("button", { name: "Try again" }).click();
  await expect(p.getByText("Thank you. Your report number is")).toBeVisible();
  const sent = await reports(j.scenario);
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0] ?? "{}")).toMatchObject({ language: "hu" });
});
