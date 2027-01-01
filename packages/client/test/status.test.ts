import { expect, it } from "vitest";
import {
  listStatusOf,
  statusOf,
  statusText,
  type Task,
  troubleFixes,
  troubleStatus,
  type Words,
} from "../src/status.ts";
import { formatDue, formatLeft, formatRelative } from "../src/format.ts";
import { holdHelpText, text, translator, triedText } from "../src/text.ts";
import en from "../src/locales/en.json" with { type: "json" };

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

// Hand-written, modeled on a finished download's record (records.ts,
// TaskRecord's `result`): the file it made, read from the file.
const finished = (media: object | undefined, notices: ReadonlyArray<object> = []) =>
  ({
    state: { _tag: "done", ended: "2026-11-30T10:00:00Z" },
    result: { state: "present", ...(media === undefined ? {} : { media }) },
    notices,
    steps: [],
  }) as unknown as Task;

// Hand-written, modeled on a watch look-up's record (records.ts, TaskRecord):
// its question's offer says whether the video is live.
const lookedUp = (live?: "live" | "premiere") =>
  ({
    state: {
      _tag: "active",
      wait: { _tag: "looked_up", message: "Looked up, not started" },
      question: {
        prompts: [],
        offer: { link: "https://example.org/v", ...(live === undefined ? {} : { live }) },
      },
    },
    steps: [],
  }) as unknown as Task;

// Bug: a list's downloads moved between waiting, looking up and downloading
// every few seconds, and its rows said each in turn, never how far it was.
it("a list's one row says Downloading while any of it goes or only waits for its site's pace, else why it stands still, a pause or what holds it, whatever needs the user beside it, and its look-up before its first download", () => {
  const x = words(en);
  const task = (state: object, more: object = {}) =>
    ({ state, notices: [], steps: [], actions: [], ...more }) as unknown as Task;
  const held = (
    code: string,
    message: string,
    movedBy = "arroxy",
    section = "inLine",
    more: object = {},
  ) =>
    task(
      {
        _tag: "queued",
        wait: { _tag: "held", hold: { code, message, movedBy, params: {}, ...more } },
      },
      { section },
    );
  const now = Date.parse("2026-11-30T10:00:00Z");
  const spaced = (until?: string) =>
    held("pacing", "Spacing requests", "arroxy", "inLine", {
      params: { site: "fake.test", cap: until === undefined },
      ...(until === undefined ? {} : { until }),
    });
  const fetching = task(
    { _tag: "active" },
    {
      section: "downloading",
      steps: [{ id: "f", kind: "fetch", state: "running", progress: { done: 1, total: 2 } }],
    },
  );
  const paced = spaced("2026-11-30T10:00:06Z");
  const cooling = held("cooldown", "fake.test asked to slow down");
  const signIn = held("sign_in", "Needs a sign-in", "person", "needsYou");
  const paused = task(
    { _tag: "queued", wait: { _tag: "paused", by: "task" } },
    { section: "paused" },
  );
  const failed = task(
    { _tag: "failed", ended: "2026-11-30T10:00:00Z", failure: { code: "gone", message: "Gone" } },
    { section: "needsYou" },
  );
  const walking = (done: number, total?: number) =>
    task(
      { _tag: "active" },
      { downloads: { done, ...(total === undefined ? {} : { total }) }, section: "downloading" },
    );
  const says = (head: Task, of: ReadonlyArray<Task>) => {
    const s = listStatusOf(head, of, now);
    return [statusText(x, s), s.tone, s.ratio];
  };
  expect(says(walking(0, 60), [])).toEqual(["Looking up the link", "lookingUp", 0]);
  // Its bar moves with the video that downloads, half of it in here.
  expect(says(walking(14, 60), [fetching, paced, paused, signIn])).toEqual([
    "Downloading",
    "running",
    14.5 / 60,
  ]);
  expect(says(walking(14, 60), [paced, cooling])).toEqual(["Downloading", "running", 14 / 60]);
  expect(says(walking(14), [])).toEqual(["Downloading", "running", undefined]);
  // Its look-up goes on, its own requests filling the site's cap, or beside
  // those that need the user.
  expect(says(walking(14, 60), [spaced()])[0]).toBe("Downloading");
  expect(says(walking(14, 60), [signIn])[0]).toBe("Downloading");
  expect(says(walking(0, 60), [signIn])[0]).toBe("Looking up the link");
  const done = task(
    { _tag: "done", ended: "2026-11-30T10:00:00Z" },
    { downloads: { done: 1, total: 3 }, going: { count: 2, own: 3, of: {} } },
  );
  expect(says(done, [paused, paused])).toEqual(["Paused", "paused", 1 / 3]);
  expect(says(done, [paused, cooling])[1]).toBe("waiting");
  expect(says(done, [paused, signIn])[1]).toBe("person");
  // Waits that hold it for longer say so: another list's downloads at the
  // site's cap, a signed-in account's hour, its turn behind other downloads.
  expect(says(done, [spaced()])[1]).toBe("waiting");
  expect(says(done, [spaced("2026-11-30T10:40:00Z")])[1]).toBe("waiting");
  const turn = task({ _tag: "queued", wait: { _tag: "turn" } }, { section: "inLine" });
  expect(says(done, [turn])[0]).not.toBe("Downloading");
  // Paused whole, as its own record says seconds before the last of
  // thousands of downloads does; what needs the user is still said.
  const { downloads } = done;
  const whole = { ...done, downloads: { ...downloads, section: "paused" } } as Task;
  expect(says(whole, [turn, fetching])).toEqual(["Paused", "paused", 1.5 / 3]);
  const byQueue = task(
    { _tag: "queued", wait: { _tag: "paused", by: "queue" } },
    { section: "paused" },
  );
  expect(says(whole, [turn, byQueue])[0]).toBe("Paused with all downloads");
  expect(says(whole, [turn, signIn])[1]).toBe("person");
  // Nothing left to come, a failed one still in its total: it ended, and
  // no bar stands short of its end.
  expect(says(done, [failed])[2]).toBeUndefined();
});

it("in the command line a list says how many of its downloads are done, of how many", () => {
  const x = words(en);
  const list = (state: object, done: number, total?: number) =>
    ({
      state,
      downloads: { done, ...(total === undefined ? {} : { total }) },
      ...("ended" in state ? { going: { count: 2, own: 3, of: {} } } : {}),
      notices: [],
      steps: [],
      actions: [],
    }) as unknown as Task;
  const ended = { _tag: "done", ended: "2026-11-30T10:00:00Z" };
  expect(statusText(x, statusOf(list(ended, 14, 60)))).toBe("14 of 60 done");
  expect(statusText(x, statusOf(list({ _tag: "active" }, 14, 60)))).toBe("14 of 60 done");
  expect(statusText(x, statusOf(list({ _tag: "active" }, 0, 60)))).toBe("Looking up the link");
  // Its downloads can't be counted: how many are left.
  expect(statusText(x, statusOf(list(ended, 1)))).toBe("2 downloads left");
});

it("a looked-up live stream says it is live to watch, not ready to download, which a video or premiere that isn't live says", () => {
  const x = words(en);
  expect(statusText(x, statusOf(lookedUp("live")))).toBe("Live now: watch it");
  expect(statusText(x, statusOf(lookedUp()))).toBe("Looked up, ready to download");
  expect(statusText(x, statusOf(lookedUp("premiere")))).toBe("Looked up, ready to download");
});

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

it("when a download tries again reads as now once that time has come or passed, never as past, on its own line and on its trouble's, and a time left is said until it passes", () => {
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
          hold: {
            code: "cooldown",
            message: "",
            params: { site: "example.com", cap: false },
            until,
          },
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
    expect(statusText(x, statusOf(fetching(at(passed))))).toBe("1 B of 4 B · 2 B/s");
  }
  expect(statusText(x, statusOf(fetching(at(600))))).toBe("1 B of 4 B · 2 B/s · about 10 min left");
});

// Bug: forty dead links to files at one site read "Waiting for a sign-in", which
// gets past none of them.
it("a row for several downloads whose links a site refused says so and leads with Try now, but where others wait there for a sign-in too, it says that they wait for one", () => {
  const t = translator("en", { en });
  const x = {
    t,
    has: () => true,
    code: ((kind, c) => text(t, kind, c)) as Words["code"],
  } as unknown as Words;
  // Hand-written, modeled on a held download's record (records.ts, TaskRecord).
  const refused = {
    state: {
      _tag: "queued",
      wait: {
        _tag: "held",
        hold: {
          code: "sign_in",
          message: "",
          params: { site: "example.com", why: "link_refused" },
          firstFix: "new_link",
          actions: [{ code: "new_link" }, { code: "sign_in" }],
        },
      },
    },
    steps: [],
  } as unknown as Task;
  const set = [{ code: "sign_in" }, { code: "try_now" }];
  const row = (why?: string) => [
    statusText(x, troubleStatus(refused, undefined, 40, why)),
    troubleFixes(refused, set, why).map((a) => a.code),
  ];
  expect(row("link_refused")).toEqual(["example.com refused these links", ["try_now", "sign_in"]]);
  expect(row()).toEqual(["Waiting for a sign-in to example.com", ["sign_in", "try_now"]]);
});

// Bugs: a site that refused a VPN's network read as a slow-down or a wait for
// a sign-in, sending the person to wait or sign in for nothing; YouTube's
// refusal of a request it can't verify, for want of a site proof, read
// "YouTube refused this network", and its help sent the person to change
// networks only.
it("a download a site refused on this network, or refused for want of a site proof, says which, its help says another network may get through and never to sign in, naming requests it can't verify too for the proof, and a Try now it refused again says so", () => {
  const t = translator("en", { en });
  const tried = [{ engine: "yt-dlp", identity: "anonymous", answer: "blocked" }];
  for (const [proof, refused, helps] of [
    [false, "this network", /may refuse VPNs.*Try another network/],
    [true, "Arroxy's requests", /may refuse VPNs.*requests it can't verify.*try another network/],
  ] as const) {
    const hold = { code: "blocked", message: "", params: { site: "example", proof } };
    expect(text(t, "hold", hold)).toBe(`example refused ${refused}`);
    const help = holdHelpText(t, hold) ?? "";
    expect(help).toMatch(helps);
    expect(help).not.toMatch(/sign/i);
    expect(text(t, "hold", { ...hold, params: { site: "example", proof, tried } })).toBe(
      `Try now didn't get through: example refused ${refused} again`,
    );
  }
  // What Arroxy tried, under it, never blames the network either.
  expect(triedText(t, { params: { site: "example", tried } })).toEqual([
    "Not signed in, yt-dlp was refused by example again.",
  ]);
});
