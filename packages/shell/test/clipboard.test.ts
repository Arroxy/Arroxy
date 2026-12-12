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

it("offers the copy there as it turns on, then a link copied in another app once the window has focus again, and never the same copy twice, even as another preference changes", async () => {
  const { h, watch } = await opened("https://youtu.be/a1");
  h.copied = "https://youtu.be/b2 www.site.com/c";
  await watch.focus();
  await watch.focus();
  // Another preference of the device changed.
  await watch.use(true);
  expect(h.offers).toEqual([
    ["https://youtu.be/a1"],
    ["https://youtu.be/b2", "https://www.site.com/c"],
  ]);
});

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

it("offers the copy already there at the window's first focus when it opened unfocused", async () => {
  const { h, watch } = await opened("https://youtu.be/a1", false);
  expect(h.offers).toEqual([]);
  h.focused = true;
  await watch.focus();
  expect(h.offers).toEqual([["https://youtu.be/a1"]]);
});

it("keeps a copy read before the page listens for it, offers each page a copy once however often it listens, and offers it again to a reloaded page", async () => {
  const h = { offers: [] as Array<ReadonlyArray<string>> };
  const watch = clipboardWatch({
    read: async () => "https://youtu.be/a1",
    focused: () => true,
    offer: (links) => void h.offers.push(links),
  });
  await watch.use(true);
  await watch.load();
  await watch.focus();
  expect(h.offers).toEqual([]);
  watch.listen();
  watch.listen();
  await watch.focus();
  expect(h.offers).toEqual([["https://youtu.be/a1"]]);
  await watch.load();
  watch.listen();
  expect(h.offers).toEqual([["https://youtu.be/a1"], ["https://youtu.be/a1"]]);
});

it("offers the newer copy when an older read ends after it, and takes a failed read as no copy", async () => {
  const reads: Array<PromiseWithResolvers<string>> = [];
  const offers: Array<ReadonlyArray<string>> = [];
  const watch = clipboardWatch({
    read: () => {
      const r = Promise.withResolvers<string>();
      reads.push(r);
      return r.promise;
    },
    focused: () => false,
    offer: (links) => void offers.push(links),
  });
  await watch.use(true);
  await watch.load();
  watch.listen();
  const older = watch.focus();
  const newer = watch.focus();
  reads[1]!.resolve("https://youtu.be/new");
  await newer;
  reads[0]!.resolve("https://youtu.be/old");
  await older;
  const failed = watch.focus();
  reads[2]!.reject(new Error("no clipboard"));
  await failed;
  expect(offers).toEqual([["https://youtu.be/new"]]);
});
