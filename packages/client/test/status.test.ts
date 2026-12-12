import { expect, it } from "vitest";
import {
  statusOf,
  statusText,
  type Task,
  troubleFixes,
  troubleStatus,
  type Words,
} from "../src/status.ts";
import { formatDue, formatLeft, formatRelative } from "../src/format.ts";
import { text, translator } from "../src/text.ts";
import en from "../src/locales/en.json" with { type: "json" };

// Hand-written, modeled on a task waiting on a question (records.ts,
// TaskRecord): its status line reads the catalog's words for the choice.
const asking = (choice: string) =>
  ({
    state: {
      _tag: "active",
      wait: { _tag: "question", message: "Pick one" },
      question: { prompts: [{ _tag: "choice", choice }] },
    },
    steps: [],
  }) as unknown as Task;

// The catalog is a small one: the real one has no question line that takes a param yet.
const words = (catalog: object): Words => {
  const t = translator("en", { en: catalog as never });
  return {
    t,
    has: (key, values) => t(key, { ...values, defaultValue: "" }) !== "",
    bytes: String,
    relative: String,
    due: String,
    left: String,
    percent: String,
    timeOfDay: String,
    dateTime: String,
    code: () => "",
  };
};

it("a question's status line is the catalog's words for its choice even when they take a param, and the general question's only for a choice the catalog has none for", () => {
  const x = words({
    status: { ask: { quality: { height: "Choose {message}" }, other: "A question" } },
  });
  expect(statusText(x, statusOf(asking("quality.height")))).toBe("Choose Pick one");
  expect(statusText(x, statusOf(asking("quality.codec")))).toBe("A question");
});

// Hand-written, modeled on a finished download's record (records.ts,
// TaskRecord's `result`): the file it made, read from the file.
const finished = (media: object | undefined, notices: ReadonlyArray<object> = []) =>
  ({
    state: { _tag: "done", ended: "2026-11-30T10:00:00Z" },
    result: { state: "present", ...(media === undefined ? {} : { media }) },
    notices,
    steps: [],
  }) as unknown as Task;

it("a finished download's pane names the file's height, codec and size, and SDR when HDR was made SDR, while its row says only Finished", () => {
  const t = translator("en", { en });
  const x: Words = {
    t,
    has: () => true,
    bytes: (n) => `${n / 1_000_000} MB`,
    relative: () => "today",
    due: () => "today",
    dateTime: String,
    left: String,
    percent: String,
    timeOfDay: String,
    code: () => "",
  };
  const file = { size: 211_000_000, height: 1080, codec: "h264" };
  expect(statusText(x, statusOf(finished(file), "pane"))).toBe(
    "Finished today · 1080p H.264, 211 MB",
  );
  expect(statusText(x, statusOf(finished(file, [{ code: "made_sdr" }]), "pane"))).toBe(
    "Finished today · 1080p H.264 SDR, 211 MB",
  );
  expect(
    statusText(
      x,
      statusOf(finished({ ...file, codec: "vp9" }, [{ code: "picture_made_8bit_sdr" }]), "pane"),
    ),
  ).toBe("Finished today · 1080p VP9 SDR, 211 MB");
  expect(
    statusText(
      x,
      statusOf(
        finished({ ...file, codec: "vp9" }, [{ code: "picture_made_8bit_retagged" }]),
        "pane",
      ),
    ),
  ).toBe("Finished today · 1080p VP9 SDR, 211 MB");
  expect(statusText(x, statusOf(finished({ size: 211_000_000 }), "pane"))).toBe(
    "Finished today · 211 MB",
  );
  expect(statusText(x, statusOf(finished(undefined), "pane"))).toBe("Finished today");
  expect(statusText(x, statusOf(finished(file), "row"))).toBe("Finished today");
});

it("a download held for a free processor or graphics card slot says how many conversions are ahead of it, and any other hold keeps its reason", () => {
  const t = translator("en", { en });
  const x: Words = {
    t,
    has: () => true,
    bytes: String,
    relative: String,
    due: String,
    dateTime: String,
    left: String,
    percent: String,
    timeOfDay: String,
    code: () => "the reason",
  };
  const held = (extra: object) =>
    ({
      state: {
        _tag: "queued",
        wait: { _tag: "held", hold: { code: "slot", message: "" }, ...extra },
      },
      steps: [],
    }) as unknown as Task;
  expect(statusText(x, statusOf(held({ ahead: 1 })))).toBe("In line · after 1 conversion");
  expect(statusText(x, statusOf(held({ ahead: 3 })))).toBe("In line · after 3 conversions");
  expect(statusOf(held({})).key).toBe("status.held");
});

it("a trouble's row says what holds its downloads as one of them does, with when the soonest goes on, and a trial Try now let through as what it means for all of them", () => {
  const t = translator("en", { en });
  const x: Words = {
    t,
    has: () => true,
    bytes: String,
    relative: (iso) => `at ${iso.slice(11, 16)}`,
    due: (iso) => `at ${iso.slice(11, 16)}`,
    dateTime: String,
    left: String,
    percent: String,
    timeOfDay: String,
    code: (kind, c) => text(t, kind, c),
  };
  // Hand-written, modeled on a task the hold's code holds (records.ts,
  // TaskRecord; codes.ts, `after_trial` and `cooldown`).
  const held = (code: string, message: string, until: string) =>
    ({
      state: {
        _tag: "queued",
        wait: {
          _tag: "held",
          hold: { code, message, params: { site: "example.com" }, until, actions: [] },
        },
      },
      steps: [],
    }) as unknown as Task;
  const cooldown = held(
    "cooldown",
    "example.com asked Arroxy to slow down",
    "2026-12-09T18:09:00Z",
  );
  expect(statusText(x, troubleStatus(cooldown, "2026-12-09T18:05:00Z", 80))).toBe(
    "example.com asked Arroxy to slow down (tries again at 18:05)",
  );
  const waiting = held(
    "after_trial",
    "Waiting while one download tries example.com; this one follows if it gets through",
    "2026-12-09T18:09:00Z",
  );
  expect(statusText(x, troubleStatus(waiting, undefined, 79))).toBe(
    "One download is trying example.com; the other 79 follow if it gets through",
  );
  expect(statusText(x, troubleStatus(waiting, undefined, 1))).toBe(
    "One download is trying example.com; the other one follows if it gets through",
  );
  // One such download on a row of its own says it as its own.
  expect(statusText(x, statusOf(waiting))).toBe(
    "Waiting while one download tries example.com; this one follows if it gets through (tries again at 18:09)",
  );
});
it("when a download tries again or ends reads as now once that time has come or passed, never as past, on its own line and on its trouble's", () => {
  const t = translator("en", { en });
  const now = Date.parse("2026-12-09T18:00:00Z");
  const x: Words = {
    t,
    has: () => true,
    bytes: (n) => `${n} B`,
    relative: (iso) => formatRelative("en", iso, now),
    due: (iso) => formatDue("en", iso, now),
    left: (iso) => formatLeft("en", iso, now),
    dateTime: String,
    percent: String,
    timeOfDay: String,
    code: (kind, c) => text(t, kind, c),
  };
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  // Hand-written, modeled on a task its site asked to slow down (records.ts,
  // TaskRecord; codes.ts, `cooldown`) and one downloading with a time it ends.
  const cooling = (until: string) =>
    ({
      state: {
        _tag: "queued",
        wait: {
          _tag: "held",
          hold: { code: "cooldown", message: "", params: { site: "example.com" }, until },
        },
      },
      steps: [],
    }) as unknown as Task;
  const fetching = (eta: string) =>
    ({
      state: { _tag: "active" },
      steps: [{ kind: "fetch", state: "running", progress: { done: 1, total: 4, rate: 2, eta } }],
    }) as unknown as Task;
  const slow = "example.com asked Arroxy to slow down";
  expect(statusText(x, statusOf(cooling(at(300))))).toBe(`${slow} (tries again in 5 minutes)`);
  for (const passed of [0, -1, -90]) {
    expect(statusText(x, statusOf(cooling(at(passed))))).toBe(`${slow} (tries again now)`);
    expect(statusText(x, troubleStatus(cooling(at(600)), at(passed), 40))).toBe(
      `${slow} (tries again now)`,
    );
    expect(statusText(x, statusOf(fetching(at(passed))))).toBe("1 B of 4 B · 2 B/s · done now");
  }
});

it("a trouble's row leads with what one of its downloads' details lead with, the fix that lifts the trouble first whatever order its set lists them in: a failure's own fixes and then the way to start it again, Check again for one removed at its site, a hold's fixes and then Try now", () => {
  // Hand-written, modeled on the core's actions for a task and its set
  // (core/src/verbs.ts: a failed task's Retry, or Check again for `gone`,
  // then Remove, which deletes; a held one's Pause, Start now, Try now and
  // Cancel), the set offering each fix of its tasks' too.
  const act = (code: string, deletes = false) => ({ code, ...(deletes ? { deletes: true } : {}) });
  const failed = (code: string, fixes: ReadonlyArray<string>, own: ReadonlyArray<string>) =>
    ({
      state: {
        _tag: "failed",
        failure: { code, message: code, actions: fixes.map((c) => act(c)) },
      },
      actions: own.map((c) => act(c, c === "remove")),
      steps: [],
    }) as unknown as Task;
  const held = (code: string, fixes: ReadonlyArray<string>) =>
    ({
      state: {
        _tag: "queued",
        wait: { _tag: "held", hold: { code, message: code, actions: fixes.map((c) => act(c)) } },
      },
      actions: ["pause", "start_now", "try_now", "cancel"].map((c) => act(c)),
      steps: [],
    }) as unknown as Task;
  const leads = (one: Task, set: ReadonlyArray<string>) =>
    troubleFixes(
      one,
      set.map((c) => act(c, c === "remove")),
    ).map((a) => a.code);
  expect(leads(failed("gone", [], ["check_again", "remove"]), ["check_again", "remove"])).toEqual([
    "check_again",
  ]);
  expect(
    leads(failed("path_too_long", ["pick_folder"], ["retry", "remove"]), [
      "pick_folder",
      "retry",
      "remove",
    ]),
  ).toEqual(["pick_folder", "retry"]);
  expect(leads(held("sign_in", ["sign_in"]), ["sign_in", "pause", "start_now", "cancel"])).toEqual([
    "sign_in",
  ]);
  expect(leads(held("cooldown", []), ["pause", "start_now", "try_now", "cancel"])).toEqual([
    "try_now",
  ]);
  expect(
    leads(failed("path_too_long", ["pick_folder"], ["retry", "remove"]), [
      "retry",
      "remove",
      "pick_folder",
    ]),
  ).toEqual(["pick_folder", "retry"]);
  expect(
    leads(held("no_answer", ["show_setting"]), ["try_now", "pause", "show_setting", "cancel"]),
  ).toEqual(["show_setting", "try_now"]);
});
