// How a task reads in the queue: its status line, from the state, wait,
// steps and section the core sends (glossary: wait, hold, paused).
import { Result } from "effect";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { TaskRecord } from "@arroxy/contract/records";
import { describe, expect, it } from "vitest";
import { ConnectError } from "@arroxy/client/session";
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
import { downloadingCount } from "../src/view/queueLine.ts";
import { unsavedBy, unsavedText, unsavedToast, unsavedToasts } from "../src/view/refused.ts";
import { retriedBy } from "../src/view/retried.ts";
import { i18n } from "../src/lib/i18n.ts";
import {
  outputStateText,
  outputText,
  statusOf,
  statusText,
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

// Paused by its add, whose Resume, on the task, lets go `count` downloads
// (records.ts, the task's actions; outcomes.ts, `reach`).
const pausedByAdd = (count: number) =>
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
    false,
    {
      actions: [
        {
          code: "resume_add",
          message: "Resume its add",
          call: {
            _tag: "edit",
            batch: [{ ref: { _tag: "add", key: "k" }, patch: { want: "go" } }],
          },
          reach: { count, of: { _tag: "task", where: { add: ["k"], pausedBy: ["add"] } } },
        },
      ],
    },
  );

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
      what: "its add's pause, the add's Resume letting go this one alone",
      t: () => pausedByAdd(1),
      key: "status.pausedAt",
    },
    {
      what: "its add's pause, the add's Resume letting go two others with it",
      t: () => pausedByAdd(3),
      key: "status.pausedWithOthers",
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
      what: "the picture's second conversion, for a smaller file",
      t: () =>
        task(
          { _tag: "active" },
          [
            {
              id: "s1",
              kind: "pass",
              op: "convert_picture",
              state: "running",
              outputs: [],
              secondRun: true,
            },
          ],
          true,
        ),
      key: "status.convertingAgain",
    },
    {
      what: "a made file whose folder's drive gives no answer",
      t: () =>
        task(
          { _tag: "active" },
          [
            {
              id: "s1",
              kind: "pass",
              op: "convert_picture",
              state: "running",
              outputs: [],
              again: { ...hold("arroxy"), code: "folder_offline", params: { path: "/w" } },
            },
          ],
          true,
        ),
      key: "status.held",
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

  it("a download paused by its add counts the others its add's Resume lets go, as that Resume counts them", () => {
    expect(statusOf(pausedByAdd(3)).values).toEqual({ others: 2 });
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
});

it("writes that weren't saved are said together: each reason the core refused them for once in one toast, saying how many downloads but never counting pastes; those that failed on their way, as for a lost connection, say why in one of their own, beside it or alone, and those that failed with no code in another", () => {
  // Hand-written, modeled on the core's report of a write refused as
  // changed since it was read.
  const stale = {
    lines: [{ kind: "skip" as const, code: "changed_since", message: "Changed" }],
  };
  const cutOff = { reason: "Cut off" };
  expect(unsavedToasts([stale], "download")).toEqual([
    { key: "toast.notSaved", lines: stale.lines },
  ]);
  expect(unsavedToasts([stale, stale, stale], "download")).toEqual([
    { key: "toast.notSavedMany", values: { count: 3 }, lines: stale.lines },
  ]);
  expect(unsavedToasts([stale, stale], "paste")).toEqual([
    { key: "toast.notSaved", lines: stale.lines },
  ]);
  expect(unsavedToasts([cutOff, cutOff], "download")).toEqual([
    { key: "action.notSaved", values: { reason: "Cut off" } },
  ]);
  // A lost connection kept these from the core, which refused none of them.
  const lost = unsavedBy(
    new ConnectError({ code: "closed", message: "Not connected to the core" }),
  );
  expect(unsavedToasts([stale, lost, cutOff, stale, lost], "download")).toMatchObject([
    { key: "toast.notSavedMany", values: { count: 2 }, lines: stale.lines },
    { key: "toast.notSaved", lines: [{ kind: "connect_failure" }] },
    { key: "action.notSaved", values: { reason: "Cut off" } },
  ]);
  // A write the core refused naming no reason is still said.
  expect(unsavedToasts([{ lines: [] }], "download")).toEqual([
    { key: "toast.notSaved", lines: [] },
  ]);
});

it("a write the window couldn't send for a lost connection says why in the window's words, never the client's English", () => {
  const t = i18n.t.bind(i18n);
  const toast = unsavedToast(
    unsavedBy(new ConnectError({ code: "closed", message: "Not connected to the core" })),
  );
  expect([toast.key, toast.lines?.map((l) => text(t, l.kind, l))]).toEqual([
    "toast.notSaved",
    ["The core closed the connection"],
  ]);
});

it("a write a lost connection kept from the core says Not saved ahead of why where a control holds one line, while the core's own reason at a field says only itself", () => {
  const t = i18n.t.bind(i18n);
  const said = (u: Parameters<typeof unsavedText>[2]) =>
    unsavedText(t, (l) => text(t, l.kind, l), u);
  expect([
    said(unsavedBy(new ConnectError({ code: "closed", message: "Not connected to the core" }))),
    said({ lines: [{ kind: "problem", code: "missing", message: "is missing" }] }),
    said({ reason: "disk full" }),
  ]).toEqual(["Not saved: The core closed the connection", "Required", "Not saved: disk full"]);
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

// Bug: an image post 40% in read "40 bytes of 100 bytes".  gallery-dl's
// adapter counts the post's files and reports them as a percent.
it("an image post's download says what percent of it is in, running, paused and in its details, never a size", () => {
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
  const step = (state: string) =>
    ({ ...fetching, state, progress: { done: 40, total: 100, unit: "percent" } }) as never;
  const paused = {
    _tag: "paused",
    message: "Paused",
    movedBy: "person",
    cause: "want",
    by: "task",
    stamp,
  };
  expect([
    statusText(x, statusOf(task({ _tag: "active" }, [step("running")]))),
    statusText(x, statusOf(task({ _tag: "queued", wait: paused }, [step("waiting")]))),
    stepLine(x, step("running")).join(" · "),
  ]).toEqual(["Downloading · 40%", "Paused · 40%", "40%"]);
});

// Each of Media's files of their own is a step of its own, so the steps' list
// names the one it makes, not the same words for every one.
it("a pass that makes one of a download's own files is named by that file, its other passes by what they do", () => {
  const t = i18n.t.bind(i18n);
  expect([
    stepText(t, { kind: "pass", outputs: ["subtitles"] }),
    stepText(t, { kind: "pass", outputs: ["thumbnail"] }),
    stepText(t, { kind: "pass", outputs: ["description"] }),
    stepText(t, { kind: "pass", outputs: ["metadata"] }),
    stepText(t, { kind: "pass", outputs: ["list_files"] }),
    stepText(t, { kind: "pass", outputs: ["list_files"], part: "nfo" }),
    stepText(t, { kind: "pass", outputs: ["list_files"], part: "image" }),
    stepText(t, { kind: "pass", outputs: ["media"], part: "subtitle:en" }),
    stepText(t, { kind: "pass", outputs: ["media"] }),
    stepText(t, { kind: "pass", op: "merge", outputs: ["media"] }),
    stepText(t, { kind: "pass", outputs: ["a file a newer core makes"] }),
  ]).toEqual([
    "Write the subtitle files",
    "Make the thumbnail",
    "Write the description",
    "Write the info file for media servers",
    "Make the list's own files",
    "Write the list's info file",
    "Make the list's image",
    "Write the subtitle files",
    "Work on the files",
    "Join picture and sound",
    "Work on the files",
  ]);
});

// The core lists each track of a subtitles-only download as its main output,
// in the track's language.
it("a subtitles-only download's file is named by its language, and any other main file as the download", () => {
  const t = i18n.t.bind(i18n);
  expect([outputText(t, "media", "English"), outputText(t, "media", "")]).toEqual([
    "Subtitles, English",
    "The download",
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
    outputText(t, "storyboard", ""),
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
