// What the window says after an add, from the core's report: the count it
// added, and each link it skipped with the core's reason; and from
// a refusal, or no answer at all. Reports
// hand-written, modeled on the core's `add` answer (core `front.ts`).
import { expect, it } from "vitest";
import { CallRefused } from "@arroxy/client/live";
import { addToast, sendAdd } from "../src/view/added.ts";

const inputs = [
  { _tag: "link", url: "https://example.org/a" },
  { _tag: "link", url: "ftp://example.org/b" },
] as const;
const added = { ref: { _tag: "task", id: "t_a" }, input: 0, state: { _tag: "queued" } };
const paused = { ...added, state: { _tag: "queued", wait: { _tag: "paused", by: "add" } } };
const skippedB = {
  code: "ignored_input",
  path: ["inputs", 1],
  params: { reason: { code: "unsupported_scheme", params: { scheme: "ftp" } } },
  message: "Arroxy doesn't open ftp links",
};
const report = (tasks: ReadonlyArray<unknown>, skipped: ReadonlyArray<unknown>) =>
  ({ outcome: tasks.length ? "partial" : "refused", tasks, skipped, notices: [] }) as never;

it("an add that skipped a link says how many it added and names the link it skipped, with the core's reason; a look-up says how many it left out", () => {
  const lines = [
    {
      kind: "ignored",
      code: "unsupported_scheme",
      params: { scheme: "ftp" },
      message: "Arroxy doesn't open ftp links",
      about: "ftp://example.org/b",
    },
  ];
  expect(addToast({ inputs } as never, report([added], [skippedB]), false)).toEqual({
    key: "toast.added",
    values: { count: 1 },
    lines,
  });
  expect(addToast({ inputs } as never, report([added], [skippedB]), true)).toEqual({
    key: "toast.leftOut",
    values: { count: 1 },
    lines,
  });
});

it("an add whose downloads the core reports paused says so; a quiet one that skipped nothing says nothing", () => {
  expect(addToast({ inputs } as never, report([paused, paused], []), false)).toEqual({
    key: "toast.addedPaused",
    values: { count: 2 },
  });
  expect(addToast({ inputs } as never, report([paused, added], []), false)).toMatchObject({
    key: "toast.added",
  });
  expect(addToast({ inputs } as never, report([added], []), true)).toBeUndefined();
});

it("a quiet add leaves out a link repeating another, which its caller shows; one not quiet names it", () => {
  const repeat = {
    code: "repeat",
    path: ["inputs", 1],
    params: { of: 0 },
    message: "The same download as an earlier link",
  };
  expect(addToast({ inputs } as never, report([added], [repeat]), true)).toBeUndefined();
  expect(addToast({ inputs } as never, report([added], [repeat]), false)).toMatchObject({
    lines: [{ kind: "skip", code: "repeat", about: "ftp://example.org/b" }],
  });
});

it("an add that added nothing says so with why; a look-up says nothing was looked up", () => {
  const lines = [{ code: "unsupported_scheme", about: "ftp://example.org/b" }];
  expect(addToast({ inputs } as never, report([], [skippedB]), false)).toMatchObject({
    key: "toast.notAdded",
    lines,
  });
  expect(addToast({ inputs } as never, report([], [skippedB]), true)).toMatchObject({
    key: "toast.notLookedUp",
    lines,
  });
});

// What the window says when an add's answer is a refusal, or never
// comes. The refusal is hand-written, modeled on the core's `invalid`.
// Why is each of its problems, which the window words from its code
// and shows with what the field takes, never the refusal's own English.
it("an add the core refuses says nothing was added and why, and one whose answer never came says it isn't known whether it was", async () => {
  const problem = {
    path: ["choices", "folder"],
    code: "invalid",
    message: "Not a value this core accepts",
    expected: [{ code: "path", message: "?" }],
  };
  const refusal = {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [problem],
  };
  const refused = await sendAdd(
    () => Promise.reject(new CallRefused(refusal)),
    { inputs } as never,
    true,
  );
  expect(refused).toEqual({
    ids: [],
    said: { key: "toast.notAdded", lines: [{ kind: "problem", ...problem }] },
  });
  // One that names no problems, modeled on the core's `stale`, says why by
  // its own kind and words.
  const stale = { _tag: "stale", message: "It changed since you read it" };
  const unnamed = await sendAdd(
    () => Promise.reject(new CallRefused(stale)),
    { inputs } as never,
    true,
  );
  expect(unnamed).toEqual({
    ids: [],
    said: {
      key: "toast.notAdded",
      lines: [{ kind: "refusal", code: "stale", message: stale.message }],
    },
  });
  const cut = await sendAdd(() => Promise.reject(new Error("closed")), { inputs } as never, true);
  expect(cut).toEqual({ ids: [], said: { key: "toast.addUnknown" } });
});
