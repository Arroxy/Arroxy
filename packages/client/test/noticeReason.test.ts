// The reason a notice carries, such as why an extra wasn't made, in the
// catalog's words, so the window and the command line say the same of it.
import { expect, it } from "vitest";
import { catalogs } from "../src/catalogs.ts";
import { noticeReason, text, translator } from "../src/text.ts";

const t = translator("en", catalogs);
const wordsOf = (reason: unknown) => {
  const r = noticeReason({ params: { output: "subtitles", reason } });
  return r === undefined ? undefined : [r.kind, text(t, r.kind, r.reason)];
};

it("words an extra's reason by what ended it: a hold, a failure, or the user turning it off or the file it goes with being had or deleted", () => {
  expect(wordsOf({ code: "cooldown", params: { site: "youtube" }, message: "Too fast" })).toEqual([
    "hold",
    "youtube asked Arroxy to slow down",
  ]);
  expect(wordsOf({ code: "gone", message: "Removed" })?.[0]).toBe("failure");
  expect(wordsOf({ code: "dropped", message: "Dropped by the user while its step ran" })).toEqual([
    "extra_end",
    "You turned it off before it finished",
  ]);
  expect(wordsOf({ code: "had", message: "The result it would join was already had" })).toEqual([
    "extra_end",
    "The main file was already downloaded",
  ]);
  expect(wordsOf({ code: "deleted", message: "The result it would join was deleted" })).toEqual([
    "extra_end",
    "The main file was deleted",
  ]);
});

it("words a rework's refusal as the skip it shares its words with, not as a failure", () => {
  const notice = {
    params: {
      output: "subtitles",
      reason: { code: "rework_refused", params: { why: "changed" }, message: "Can't remake it" },
    },
  };
  const r = noticeReason(notice)!;
  expect([r.kind, text(t, r.kind, r.reason)]).toEqual([
    "skip",
    "Can't remake it from the delivered file: the file has changed since",
  ]);
});

it("reads a reason code a newer core sends as the core's own message, and a notice with no coded reason has none", () => {
  expect(wordsOf({ code: "brand_new_end", message: "Ended in a new way" })).toEqual([
    "failure",
    "Ended in a new way",
  ]);
  // The wire's reason has no message: the code stands for it.
  expect(wordsOf({ code: "brand_new_end" })).toEqual(["failure", "brand_new_end"]);
  // The reading tool's own words are the notice's to show, not the catalog's.
  expect(noticeReason({ params: { reason: "the keyring gave no key" } })).toBeUndefined();
  expect(noticeReason({ params: { output: "subtitles" } })).toBeUndefined();
  expect(noticeReason({})).toBeUndefined();
});
