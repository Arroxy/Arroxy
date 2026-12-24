// The feedback form in the side pane, on a real core as a user meets it: the
// sidebar's Feedback entry opens it beside whatever screen is up, and the
// core's stand-in intake stores what is sent.
// Shows: feedback.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const entry = (p: Page) =>
  p.getByRole("navigation").getByRole("button", { name: "Feedback", exact: true });
const pane = (p: Page) => p.getByRole("complementary", { name: "Send feedback" });
// A 1x1 PNG, hand-written; the window re-encodes it as WebP.
const picture = {
  name: "window.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
};
const reports = async (scenario: { pull: (l: string) => Promise<unknown> }) =>
  (await scenario.pull("feedback-received")) as Array<string>;

// The core sends the report to its own address; the stand-in intake is the fixture site's.
test("Feedback sends the words written, the diagnostics shown unless unticked and no screenshot taken off, and gives way to the report number sent", async () => {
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
  await pane(p).locator("input[type=file]").setInputFiles(picture);
  const shot = pane(p).getByRole("img", { name: "Screenshot 1" });
  await expect(shot).toBeVisible();
  await pane(p).getByRole("button", { name: "Remove screenshot 1" }).click();
  await expect(shot).toHaveCount(0);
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
  expect(await scenario.pull("feedback-images")).toEqual([]);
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
