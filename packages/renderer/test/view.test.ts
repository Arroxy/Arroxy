// How a task reads in the queue: its status line, from the state, wait,
// steps and section the core sends (glossary: wait, hold, paused).
import { Result } from "effect";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { TaskRecord } from "@arroxy/contract/records";
import { describe, expect, it } from "vitest";
import { text } from "@arroxy/client/text";
import {
  formatAge,
  formatBytes,
  formatDateTime,
  formatDue,
  formatLeft,
  formatPercent,
  formatRelative,
  formatTime,
} from "../src/lib/format.ts";
import type { Queue, Task } from "../src/store.ts";
import { downloadingCount, needsYouCount } from "../src/view/queueLine.ts";
import { unsavedToastAll } from "../src/view/refused.ts";
import { retriedBy } from "../src/view/retried.ts";
import { i18n } from "../src/lib/i18n.ts";
import {
  outputStateText,
  outputText,
  statusOf,
  statusText,
  titleOf,
  stepLine,
  stepStateText,
  stepText,
  encoderText,
  holdAsks,
  type Words,
} from "../src/view/task.ts";

const at = "2026-11-11T12:00:00.000Z";
const stamp = { at, client: "renderer" };
// A link's task, hand-written on the contract's `TaskRecord`; each check sets
// its state, steps and section, which are what a status line reads.
const base = {
  _tag: "task",
  ref: { _tag: "task", id: "t1" },
  revision: "1",
  message: "Downloading",
  name: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  notices: [],
  actions: [],
  spec: {},
  choicesReach: "task",
  readsProfile: "builtin.1080p",
  want: "go",
  input: { _tag: "link", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  add: "add-t1",
  origin: [],
  added: stamp,
  epoch: 1,
  outputs: [],
  resolved: {},
};
/** A task in `state` with `steps` and any other `fields`, such as its section, refused unless the contract accepts it as the core would send it. */
const task = (
  state: unknown,
  steps: ReadonlyArray<unknown> = [],
  fromNewerCore = false,
  fields: object = {},
): Task => {
  const raw = { ...base, state, steps, needsPerson: false, ...fields };
  if (!fromNewerCore) expect(Result.isSuccess(decodeStrict(TaskRecord, raw))).toBe(true);
  return read(TaskRecord, raw) as Task;
};
const hold = (movedBy: "person" | "arroxy", until?: string) => ({
  ...(movedBy === "person"
    ? { code: "sign_in", cause: "sign_in" }
    : { code: "backoff", cause: "site" }),
  message: "Held",
  params:
    movedBy === "person"
      ? { site: "soundcloud", why: "sign_in", tried: [] }
      : { site: "soundcloud" },
  movedBy,
  since: at,
  ...(until ? { until } : {}),
  passes: { startNow: false, tryNow: true },
  actions: [],
});
const held = (tag: "queued" | "active", movedBy: "person" | "arroxy", until?: string) => ({
  _tag: tag,
  wait: { _tag: "held", message: "Held", step: "s1", output: "main", hold: hold(movedBy, until) },
});
const question = (prompt: unknown) => ({
  _tag: "queued",
  wait: {
    _tag: "question",
    message: "Waiting for an answer",
    movedBy: "person",
    cause: "choice",
    step: "s1",
  },
  question: { step: "s1", opened: at, prompts: [prompt], plan: { planned: [] }, actions: [] },
});
const why = { code: "layer", message: "Set in the profile", params: { layer: "profile" } };
const fetching = {
  id: "s1",
  kind: "fetch",
  state: "waiting",
  outputs: [],
  progress: { done: 300, total: 1200, unit: "bytes" },
};

describe("a task's status line", () => {
  it.each([
    {
      what: "a question about which entries",
      t: () =>
        task(
          question({
            _tag: "entries",
            message: "Which?",
            list: { item: { site: "fake.test", id: "PL" }, entryWord: "items" },
            listed: { count: 0, of: { _tag: "listed", where: { walk: { task: "t1", epoch: 1 } } } },
            had: 0,
            more: false,
            looked: 0,
            howMany: false,
          }),
        ),
      key: "status.ask.entries",
    },
    {
      what: "a question about how many",
      t: () =>
        task(
          question({
            _tag: "entries",
            message: "How many?",
            list: { item: { site: "fake.test", id: "PL" }, entryWord: "items" },
            listed: { count: 0, of: { _tag: "listed", where: { walk: { task: "t1", epoch: 1 } } } },
            had: 0,
            more: false,
            looked: 0,
            howMany: true,
          }),
        ),
      key: "status.ask.howMany",
    },
    {
      what: "a question about item or list",
      t: () =>
        task(question({ _tag: "choice", message: "Item or list?", choice: "itemOrList", why })),
      key: "status.ask.itemOrList",
    },
    {
      what: "its turn, with no position sent",
      t: () =>
        task({
          _tag: "queued",
          wait: { _tag: "turn", message: "In line", movedBy: "arroxy", cause: "queue", step: "s1" },
        }),
      key: "status.inLine",
    },
    {
      what: "In line with nothing running and no wait",
      t: () => task({ _tag: "queued" }, [], false, { section: "inLine" }),
      key: "status.inLine",
    },
    {
      what: "a paste's look-up not started yet, which no section shows",
      t: () => task({ _tag: "queued" }, [], false, { quietLookUp: true }),
      key: "status.lookingUp",
    },
    {
      what: "its turn, at a position",
      t: () =>
        task({
          _tag: "queued",
          wait: {
            _tag: "turn",
            message: "In line",
            movedBy: "arroxy",
            cause: "queue",
            step: "s1",
            position: 3,
          },
        }),
      key: "status.inLineAt",
    },
    {
      what: "a hold with an end",
      t: () => task(held("queued", "arroxy", "2026-11-11T12:05:00.000Z")),
      key: "status.heldUntil",
    },
    {
      what: "a hold whose own words name its time, as a premiere, with no second time after them",
      t: () => {
        const h = held("queued", "arroxy", "2026-11-11T12:05:00.000Z");
        return task({
          ...h,
          wait: {
            ...h.wait,
            hold: {
              ...h.wait.hold,
              code: "not_yet",
              cause: "site",
              params: { at: "2026-11-11T12:05:00.000Z" },
            },
          },
        });
      },
      key: "status.held",
    },
    {
      what: "a pause partway through a download",
      t: () =>
        task(
          {
            _tag: "queued",
            wait: {
              _tag: "paused",
              message: "Paused",
              movedBy: "person",
              cause: "want",
              by: "task",
              stamp,
            },
          },
          [fetching],
        ),
      key: "status.pausedAt",
    },
    {
      what: "its add's pause",
      t: () =>
        task(
          {
            _tag: "queued",
            wait: {
              _tag: "paused",
              message: "Paused",
              movedBy: "person",
              cause: "want",
              by: "add",
              stamp,
            },
          },
          [fetching],
        ),
      key: "status.pausedAdd",
    },
    {
      what: "the queue's pause",
      t: () =>
        task({
          _tag: "queued",
          wait: {
            _tag: "paused",
            message: "Paused",
            movedBy: "person",
            cause: "want",
            by: "queue",
            stamp,
          },
        }),
      key: "status.pausedAll",
    },
    {
      what: "the picture's conversion",
      t: () =>
        task(
          { _tag: "active" },
          [{ id: "s1", kind: "pass", op: "convert_picture", state: "running", outputs: [] }],
          true,
        ),
      key: "status.pass.convert_picture",
    },
    {
      what: "a pass a newer core added",
      t: () =>
        task(
          { _tag: "active" },
          [{ id: "s1", kind: "pass", op: "upscale", state: "running", outputs: [] }],
          true,
        ),
      key: "status.pass.other",
    },
    {
      what: "a download whose size the site doesn't say",
      t: () =>
        task({ _tag: "active" }, [
          { ...fetching, state: "running", progress: { done: 300, rate: 50, unit: "bytes" } },
        ]),
      key: "status.fetchingSoFar",
    },
    {
      what: "a download that has received nothing yet",
      t: () =>
        task({ _tag: "active" }, [{ id: "s1", kind: "fetch", state: "running", outputs: [] }]),
      key: "status.downloading",
    },
    {
      what: "a torrent seeding",
      t: () =>
        task({ _tag: "active" }, [{ id: "s1", kind: "seed", state: "running", outputs: [] }]),
      key: "status.seeding",
    },
    {
      what: "a download getting its sponsor segments",
      t: () =>
        task({ _tag: "active" }, [{ id: "s1", kind: "segments", state: "running", outputs: [] }]),
      key: "status.segments",
    },
    // A stalled download read "· 0 bytes/s".
    {
      what: "a stalled download of unknown size",
      t: () =>
        task({ _tag: "active" }, [
          { ...fetching, state: "running", progress: { done: 300, unit: "bytes" } },
        ]),
      key: "status.fetchingSoFarNoRate",
    },
    {
      what: "a stalled download of known size",
      t: () =>
        task({ _tag: "active" }, [
          {
            ...fetching,
            state: "running",
            progress: {
              done: 300,
              total: 900,
              rate: 0,
              eta: "2026-11-17T12:00:00Z",
              unit: "bytes",
            },
          },
        ]),
      key: "status.fetchingNoRate",
    },
  ])("$what reads as $key", ({ t, key }) => {
    expect(statusOf(t()).key).toBe(key);
  });

  it("a download whose size the site doesn't say reads how much it has so far", () => {
    const t = task({ _tag: "active" }, [
      { ...fetching, state: "running", progress: { done: 300, rate: 50, unit: "bytes" } },
    ]);
    expect(statusOf(t)).toMatchObject({
      key: "status.fetchingSoFar",
      values: { done: 300, rate: 50 },
    });
  });

  // While a step's tool is set up, the row's bar is the setup's, not
  // the fetch's progress so far.
  it("a task held while its tool is set up shows the setup's progress as its bar", () => {
    const setup = {
      code: "tool_setup",
      cause: "tool",
      message: "Preparing",
      params: { tool: "yt-dlp" },
      movedBy: "arroxy",
      since: at,
      passes: { startNow: false, tryNow: true },
      progress: { done: 90_000_000, total: 120_000_000, unit: "bytes" },
      actions: [],
    };
    const t = task(
      {
        _tag: "active",
        wait: { _tag: "held", message: "Preparing", step: "s1", output: "main", hold: setup },
      },
      [fetching],
    );
    expect(statusOf(t)).toMatchObject({ key: "status.held", ratio: 0.75 });
  });

  // The pause mark says a task can go on; a cancelled one has ended.
  it("a cancelled task isn't marked as paused", () => {
    const paused = task({
      _tag: "queued",
      wait: {
        _tag: "paused",
        message: "Paused",
        movedBy: "person",
        cause: "want",
        by: "task",
        stamp,
      },
    });
    expect(statusOf(task({ _tag: "cancelled", ended: at })).tone).not.toBe(statusOf(paused).tone);
  });

  // DESIGN.md's states: the down arrow says it downloads, which a look-up doesn't yet.
  it.each([
    { what: "its link", steps: [{ id: "s0", kind: "probe", state: "running", outputs: [] }] },
    {
      what: "a list's entry",
      steps: [{ id: "s0", kind: "entry_probe", state: "running", outputs: [] }],
    },
    {
      what: "a list's entries to screen",
      steps: [{ id: "s0", kind: "screen", state: "running", outputs: [] }],
    },
  ])("a task looking up $what isn't marked as downloading", ({ steps }) => {
    // Not started until a step that makes an output starts: In line.
    const looking = task({ _tag: "queued" }, steps, false, { section: "inLine" });
    expect(statusOf(looking).key).toBe("status.lookingUp");
    const downloading = task({ _tag: "active" }, [{ ...fetching, state: "running" }]);
    expect(statusOf(looking).tone).not.toBe(statusOf(downloading).tone);
  });
});

it("a row's title is the name the core gives the download, never one the window works out", () => {
  const named = task({ _tag: "active" }, [], true, {
    name: "The core's name",
    summary: { link: "https://example.test/v", title: "The site's title" },
  });
  expect(titleOf(named)).toBe("The core's name");
});

it("several writes that weren't saved make one toast: how many, each coded reason once; failures with no code say what they failed for", () => {
  const stale = (row: string) => ({
    lines: [{ kind: "skip" as const, code: "changed_since", message: "Changed", of: row }],
  });
  expect(unsavedToastAll([stale("a")])).toMatchObject({ key: "toast.notSaved" });
  const many = unsavedToastAll([stale("a"), stale("b"), stale("c")]);
  expect(many).toMatchObject({ key: "toast.notSavedMany", values: { count: 3 } });
  expect(many.lines).toHaveLength(1);
  expect(unsavedToastAll([{ reason: "Cut off" }, { reason: "Cut off" }])).toEqual({
    key: "action.notSaved",
    values: { reason: "Cut off" },
  });
});

it("a write that retries says how many tasks it retried as its report counts each item that retries, not the others it writes", () => {
  // Hand-written, modeled on a tool's fix on a trouble's set (an edit of a
  // setting, then Retry on the set; core tasks.ts) and its WriteReport (calls.ts).
  const set = { _tag: "task", where: { reach: "r1" } };
  const fix = {
    code: "reset_tool_and_retry",
    message: "Use Arroxy's own yt-dlp and retry",
    reach: { count: 14, of: set },
    call: {
      _tag: "edit",
      batch: [
        { ref: { _tag: "setting", key: "tools.yt-dlp" }, patch: { value: null } },
        { ref: set, patch: { retry: true } },
      ],
    },
  };
  const result = (count: number) => ({
    ref: set,
    outcome: "changed",
    changed: [],
    skipped: [],
    reach: { tasks: { count, of: set }, adds: { count: 0, of: { _tag: "add", where: {} } } },
    notices: [],
  });
  const report = (...counts: ReadonlyArray<number>) =>
    ({ dryRun: false, results: counts.map(result), notices: [] }) as never;
  // Two of the 14 changed since it was read, so 12 retried.
  expect(retriedBy(fix as never, report(1, 12))).toBe(12);
  const pause = {
    ...fix,
    code: "pause",
    call: { _tag: "edit", batch: [{ ref: set, patch: { want: "paused" } }] },
  };
  expect(retriedBy(pause as never, report(14))).toBe(0);
});

describe("sizes", () => {
  it.each([
    [999, "999 bytes"],
    [640_000_000, "640 MB"],
    [999_600_000, "1 GB"],
    [1_920_000_000, "1.9 GB"],
  ])("%d bytes read as %s, in decimal units", (n, text) => {
    expect(formatBytes("en", n)).toBe(text);
  });
});

describe("relative times", () => {
  const now = Date.parse("2026-11-12T12:00:00Z");
  const read = (seconds: number) =>
    formatRelative("en", new Date(now + seconds * 1000).toISOString(), now);
  it.each([
    [59.6, "in 1 minute"],
    [59.6 * 60, "in 1 hour"],
    [23.6 * 3600, "tomorrow"],
  ])(
    "%s seconds from now reads %s: a count that rounds up to the next unit reads in it",
    (seconds, text) => {
      expect(read(seconds)).toBe(text);
    },
  );
  it("a time just past reads ago", () => {
    expect(read(-11)).toBe("11 seconds ago");
  });
});

describe("ages of a day", () => {
  const now = Date.parse("2026-11-25T12:00:00Z");
  it.each([
    ["2026-11-25", "today"],
    ["2026-11-24", "1 day ago"],
    ["2026-11-10", "15 days ago"],
    ["2026-10-20", "1 month ago"],
    ["2026-05-25", "6 months ago"],
    ["2025-11-25", "1 year ago"],
    ["2023-03-01", "3 years ago"],
  ])("%s reads %s: whole days, months and years, plural from 2", (day, text) => {
    expect(formatAge("en", day, now)).toBe(text);
  });
});

// The core counts Needs you once, for every client.
describe("Needs you", () => {
  // The queue record's counts, hand-written on the contract's QueueRecord:
  // three tasks and one notice of the core's own need the person.
  const queue = (needsYou?: number) =>
    ({
      needsPerson: { count: 3, of: { _tag: "task", where: { needsPerson: true } } },
      notices: [{ id: "n1", code: "no_tool_for_platform", needsPerson: true, actions: [] }],
      ...(needsYou === undefined ? {} : { needsYou }),
    }) as unknown as Queue;
  it("is the core's total as it comes, which may count less than the tasks and notices together, and from an older core with none, its task count", () => {
    expect(needsYouCount(queue(2))).toBe(2);
    expect(needsYouCount(queue())).toBe(3);
  });
});

describe("Downloading", () => {
  // The queue record's counts, hand-written on the contract's QueueRecord:
  // five tasks started, two of them paused and one needing the person, so
  // the core counts two in Downloading.
  const ref = (section: string) => ({ _tag: "task", where: { section: [section] } });
  const queue = {
    tasks: [
      { key: { state: "active" }, count: 5, of: { _tag: "task", where: { state: ["active"] } } },
    ],
    sections: [
      { key: { section: "needsYou" }, count: 1, of: ref("needsYou") },
      { key: { section: "downloading" }, count: 2, of: ref("downloading") },
      { key: { section: "inLine" }, count: 0, of: ref("inLine") },
      { key: { section: "paused" }, count: 2, of: ref("paused") },
      { key: { section: "done" }, count: 7, of: ref("done") },
    ],
  } as unknown as Queue;
  it("is the core's count of Downloading, never the tasks started", () => {
    expect(downloadingCount(queue)).toBe(2);
  });
});

// The words the spec promises for a conversion to H.264 on the graphics
// card, 43% through with about 2 minutes left, and once it is done.
it("the picture's conversion says what it makes, how far it is, where it runs and how long is left, in its row, its pane's status and its step, and still says what it made once done", () => {
  const t = i18n.t.bind(i18n);
  const now = Date.parse(at);
  const x: Words = {
    t,
    has: (key) => i18n.exists(key),
    bytes: (n) => formatBytes("en", n),
    relative: (iso) => formatRelative("en", iso, now),
    due: (iso) => formatDue("en", iso, now),
    left: (iso) => formatLeft("en", iso, now),
    percent: (r) => formatPercent("en", r),
    timeOfDay: (iso) => formatTime("en", iso, Date.parse(iso)),
    dateTime: (iso) => formatDateTime("en", iso),
    code: (kind, c) => text(t, kind, c),
  };
  const converting = {
    id: "s1",
    kind: "pass",
    op: "convert_picture",
    state: "running",
    outputs: ["media"],
    resource: "gpu",
    progress: {
      done: 129,
      total: 300,
      unit: "seconds",
      rate: 1.43,
      eta: new Date(now + 120_000).toISOString(),
    },
    encoder: { on: "gpu", name: "Apple VideoToolbox" },
    to: "h264",
    into: "mp4",
  };
  const running = task({ _tag: "active" }, [converting]);
  const done = task({ _tag: "done", ended: at }, [
    {
      id: "s1",
      kind: "pass",
      op: "convert_picture",
      state: "done",
      outputs: ["media"],
      resource: "cpu",
      encoder: { on: "cpu", name: "x264" },
      to: "h264",
      into: "mp4",
    },
  ]);
  expect([
    statusText(x, statusOf(running)),
    statusText(x, statusOf(running, "pane")),
    stepText(t, running.steps[0]!),
    stepLine(x, running.steps[0]!).join(" · "),
    encoderText(t, { on: "cpu", name: "x264" }),
    stepText(t, done.steps[0]!),
  ]).toEqual([
    "Converting the picture · 43% · about 2 min left",
    "Converting the picture to H.264 · 43% · about 2 min left",
    "Convert the picture to H.264 and put both into MP4",
    "43% · on the graphics card (Apple VideoToolbox) · about 2 min left",
    "on the processor (x264)",
    "Convert the picture to H.264 and put both into MP4",
  ]);
});

// A finished conversion's step says where it ran and for how long, what it
// did beside (HDR made SDR, the card failing) and the sizes before and after;
// a failed one says where it stopped, and its pane says the conversion failed.
it("a conversion's step says how long it took, the sizes, HDR made SDR and a card that failed, and a failed one where it stopped", () => {
  const t = i18n.t.bind(i18n);
  const now = Date.parse(at);
  const x: Words = {
    t,
    has: (key) => i18n.exists(key),
    bytes: (n) => formatBytes("en", n),
    relative: (iso) => formatRelative("en", iso, now),
    due: (iso) => formatDue("en", iso, now),
    left: (iso) => formatLeft("en", iso, now),
    percent: (r) => formatPercent("en", r),
    dateTime: (iso) => formatTime("en", iso, Date.parse(iso)),
    timeOfDay: (iso) => formatTime("en", iso, Date.parse(iso)),
    code: (kind, c) => text(t, kind, c),
  };
  const step = (state: string, rest: object) =>
    ({
      id: "s1",
      kind: "pass",
      op: "convert_picture",
      state,
      outputs: ["media"],
      to: "h264",
      ...rest,
    }) as never;
  const line = (s: never, failure?: { code: string; params: object }) =>
    stepLine(x, s, failure).join(" · ");
  const gpu = { on: "gpu", name: "Apple VideoToolbox" };
  const cpu = { on: "cpu", name: "x264" };
  expect([
    line(step("done", { encoder: gpu, converted: { took: 190_000, before: 5, after: 5 } })),
    line(
      step("done", {
        encoder: cpu,
        converted: { took: 41 * 60_000, before: 9, after: 9, sdr: true },
      }),
    ),
    line(
      step("done", {
        encoder: cpu,
        converted: { took: 39 * 60_000, before: 211_000_000, after: 224_000_000 },
      }),
    ),
    line(
      step("done", {
        encoder: cpu,
        converted: { took: 9 * 60_000, before: 4, after: 4, fellBack: true },
      }),
    ),
    line(step("failed", {}), { code: "conversion_failed", params: { tool: "ffmpeg", at: 724 } }),
    line(step("failed", {}), { code: "conversion_failed", params: { tool: "ffmpeg" } }),
    line(step("failed", {}), { code: "pass_failed", params: { tool: "ffmpeg" } }),
  ]).toEqual([
    "Finished · on the graphics card (Apple VideoToolbox), 3 min 10 s",
    "Finished · HDR made SDR · on the processor (x264), 41 min",
    "Finished · on the processor (x264), 39 min · 211 MB → 224 MB",
    "Finished · on the processor (x264), 9 min · the graphics card failed",
    "Failed · ffmpeg stopped reading the picture at 12:04",
    "Failed · ffmpeg stopped reading the picture",
    "Failed",
  ]);
  const failed = task(
    {
      _tag: "failed",
      ended: at,
      failure: {
        code: "conversion_failed",
        message: "",
        cause: "tool",
        movedBy: "person",
        at,
        actions: [],
        params: { tool: "ffmpeg", at: 724 },
      },
    } as never,
    [],
  );
  expect([statusText(x, statusOf(failed, "pane")), statusText(x, statusOf(failed))]).toEqual([
    "Converting the picture failed",
    "Failed: Couldn't convert the picture: ffmpeg stopped. The downloaded file is kept",
  ]);
});

// A pass's time left is reckoned when it last reported, so a conversion that
// stalls runs past it: it says no time left then, never "about 1 sec".
it("a conversion that has run past its time left says only how far it is, in its row, its pane's status and its step", () => {
  const t = i18n.t.bind(i18n);
  const now = Date.parse(at);
  const x: Words = {
    t,
    has: (key) => i18n.exists(key),
    bytes: (n) => formatBytes("en", n),
    relative: (iso) => formatRelative("en", iso, now),
    due: (iso) => formatDue("en", iso, now),
    left: (iso) => formatLeft("en", iso, now),
    percent: (r) => formatPercent("en", r),
    timeOfDay: (iso) => formatTime("en", iso, Date.parse(iso)),
    dateTime: (iso) => formatDateTime("en", iso),
    code: (kind, c) => text(t, kind, c),
  };
  const stalled = task({ _tag: "active" }, [
    {
      id: "s1",
      kind: "pass",
      op: "convert_picture",
      state: "running",
      outputs: ["media"],
      resource: "cpu",
      progress: {
        done: 129,
        total: 300,
        unit: "seconds",
        rate: 1.43,
        eta: new Date(now - 5_000).toISOString(),
      },
      encoder: { on: "cpu", name: "x264" },
      to: "h264",
      into: "mp4",
    } as never,
  ]);
  expect([
    statusText(x, statusOf(stalled)),
    statusText(x, statusOf(stalled, "pane")),
    stepLine(x, stalled.steps[0]!).join(" · "),
  ]).toEqual([
    "Converting the picture · 43%",
    "Converting the picture to H.264 · 43%",
    "43% · on the processor (x264)",
  ]);
});

// A part fetched as stream segments has only an estimate of its total until
// its pieces are counted: every line that names it says "about", never an
// exact size.
it("a download's row, pane and step say a total that is an estimate is about that much", () => {
  const t = i18n.t.bind(i18n);
  const now = Date.parse(at);
  const x: Words = {
    t,
    has: (key) => i18n.exists(key),
    bytes: (n) => formatBytes("en", n),
    relative: (iso) => formatRelative("en", iso, now),
    due: (iso) => formatDue("en", iso, now),
    left: (iso) => formatLeft("en", iso, now),
    percent: (r) => formatPercent("en", r),
    timeOfDay: (iso) => formatTime("en", iso, Date.parse(iso)),
    dateTime: (iso) => formatDateTime("en", iso),
    code: (kind, c) => text(t, kind, c),
  };
  const step = (progress: object) => ({ ...fetching, state: "running", progress }) as never;
  const estimated = step({ done: 3_000_000, total: 7_000_000, unit: "bytes", estimate: true });
  const exact = step({ done: 3_000_000, total: 7_000_000, unit: "bytes" });
  const row = (s: never) => statusText(x, statusOf(task({ _tag: "active" }, [s])));
  expect([
    row(estimated),
    row(exact),
    stepLine(x, estimated).join(" · "),
    stepLine(x, exact).join(" · "),
  ]).toEqual([
    "3 MB of about 7 MB",
    "3 MB of 7 MB",
    "Running now · 3 MB of about 7 MB",
    "Running now · 3 MB of 7 MB",
  ]);
});

// A newer core may add a step kind, a pass, a state or an output this
// client's contract reads as an unknown value (open on read).
it("a step, a pass, a state and an output a newer core adds read in general words in a download's details, never as their keys", () => {
  const t = i18n.t.bind(i18n);
  expect([
    stepText(t, { kind: "fetch" }),
    stepText(t, { kind: "upscale" }),
    stepText(t, { kind: "pass", op: "denoise" }),
    stepStateText(t, "done"),
    stepStateText(t, "throttled"),
    outputText(t, "subtitles", "French"),
    outputText(t, "lyrics", ""),
    outputStateText(t, "delivered"),
    outputStateText(t, "uploaded"),
  ]).toEqual([
    "Download",
    "Another step",
    "Work on the files",
    "Finished",
    "In a state this version of Arroxy doesn't know",
    "Subtitles, French",
    "Another file",
    "In its folder",
    "In a state this version of Arroxy doesn't know",
  ]);
});

describe("a hold that asks the person", () => {
  const signIn = {
    code: "sign_in",
    message: "Sign in",
    params: { site: "soundcloud", source: { _tag: "file" } },
  };
  const withFix = (t: ReturnType<typeof held>, actions: ReadonlyArray<unknown>) => ({
    ...t,
    wait: { ...t.wait, hold: { ...t.wait.hold, actions } },
  });
  it("is one only the person can lift, with a fix to offer: its details say what to do in a card of their own, where Arroxy's own holds and one with no fix leave the pane to the work they wait on", () => {
    expect(holdAsks(task(withFix(held("queued", "person"), [signIn])))).toBe(true);
    expect(holdAsks(task(held("queued", "person")))).toBe(false);
    // Arroxy's own hold, though it offers a fix, is for Arroxy to lift.
    expect(
      holdAsks(task(withFix(held("queued", "arroxy", "2026-11-11T12:05:00.000Z"), [signIn]))),
    ).toBe(false);
  });
});
