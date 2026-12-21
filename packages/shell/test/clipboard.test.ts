// What the clipboard watch offers the window's page, and when: old Arroxy's
// watch filled its box with a link copied in another app once its window
// had focus again, offered a copy already there as it started, and never
// the same copy twice.
import { expect, it } from "vitest";
import { clipboardWatch } from "../src/clipboard.ts";

// A window whose page has loaded and listens, with the watch on.
const opened = async (copied: string, focused = true) => {
  const h = { copied, focused, offers: [] as Array<ReadonlyArray<string>> };
  const watch = clipboardWatch({
    read: async () => h.copied,
    focused: () => h.focused,
    offer: (links) => void h.offers.push(links),
  });
  await watch.use(true);
  await watch.load();
  watch.listen();
  return { h, watch };
};

it("offers nothing while it is off, the copy there when it turns on, and nothing that isn't only links", async () => {
  const { h, watch } = await opened("https://youtu.be/a1");
  await watch.use(false);
  h.copied = "https://youtu.be/b2";
  await watch.focus();
  expect(h.offers).toEqual([["https://youtu.be/a1"]]);
  await watch.use(true);
  h.copied = "see https://youtu.be/c3";
  await watch.focus();
  expect(h.offers).toEqual([["https://youtu.be/a1"], ["https://youtu.be/b2"]]);
});
