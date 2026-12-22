import { expect, it } from "vitest";
import {
  listRowStatusOf,
  statusOf,
  statusText,
  type Task,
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

// Bug: a list's task, done once its walk kept its entries as tasks, read
// Finished while those still downloaded.
it("a list done while its entries' downloads go on says how many are left, in its row and its pane, and Finished once none is", () => {
  const x = words(en);
  const list = (going?: number) =>
    ({
      state: { _tag: "done", ended: "2026-11-30T10:00:00Z" },
      ...(going === undefined
        ? {}
        : { going: { count: going, of: { _tag: "task", where: { origin: ["7"] } } } }),
      notices: [],
      steps: [],
    }) as unknown as Task;
  expect(statusText(x, statusOf(list(2)))).toBe("2 downloads left");
  expect(statusText(x, statusOf(list(1), "pane"))).toBe("1 download left");
  expect(statusOf(list(1)).tone).toBe("running");
  expect(statusText(x, statusOf(list()))).toMatch(/^Finished /);
});

// Bug: in Done, a list's row said when the download it showed first
// finished, while the list's details said when the list did.
it("a list's row says when the list finished, as its details do, once the list and the row's downloads have finished, and its first download's line before", () => {
  const x: Words = { ...words(en), relative: (at) => `at ${at}` };
  // Hand-written, modeled on a list's task record (records.ts, TaskRecord's
  // `state` and `going`) and on its entries' records.
  const list = (going?: number) =>
    ({
      state: { _tag: "done", ended: "2026-11-30T10:15:00Z" },
      ...(going === undefined ? {} : { going: { count: going, own: 2, of: {} } }),
      notices: [],
      steps: [],
    }) as unknown as Task;
  const entry = (state: object) => ({ state, notices: [], steps: [] }) as unknown as Task;
  const done = entry({ _tag: "done", ended: "2026-11-30T10:10:00Z" });
  const cancelled = entry({ _tag: "cancelled", ended: "2026-11-30T10:10:00Z" });
  expect(statusText(x, listRowStatusOf(list(), done))).toBe("Finished at 2026-11-30T10:15:00Z");
  expect(statusText(x, listRowStatusOf(list(1), done))).toBe("Finished at 2026-11-30T10:10:00Z");
  expect(statusText(x, listRowStatusOf(undefined, done))).toBe("Finished at 2026-11-30T10:10:00Z");
  expect(statusText(x, listRowStatusOf(list(), cancelled))).toBe(
    "Cancelled at 2026-11-30T10:10:00Z",
  );
  // A list still walking has no `going` yet: its row says its download's end.
  const walking = entry({ _tag: "active" });
  expect(statusText(x, listRowStatusOf(walking, done))).toBe("Finished at 2026-11-30T10:10:00Z");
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

it("a look-up whose site has stopped answering says so, naming the site, with when it last answered, not that it is looking up", () => {
  const t = translator("en", { en });
  const now = Date.parse("2026-12-13T20:00:00Z");
  const x: Words = {
    t,
    has: () => true,
    bytes: String,
    relative: (iso) => formatRelative("en", iso, now),
    due: (iso) => formatDue("en", iso, now),
    left: (iso) => formatLeft("en", iso, now),
    dateTime: String,
    percent: String,
    timeOfDay: String,
    code: (kind, c) => text(t, kind, c),
  };
  // Hand-written, modeled on a list's look-up whose next pages never come
  // (outcomes.ts, Wait's `quiet`), its probe still running.
  const quiet = {
    state: {
      _tag: "active",
      wait: {
        _tag: "quiet",
        message: "No answer from example.com yet",
        movedBy: "arroxy",
        cause: "network",
        step: "s1",
        site: "example.com",
        since: new Date(now - 45_000).toISOString(),
      },
    },
    steps: [{ id: "s1", kind: "probe", state: "running" }],
  } as unknown as Task;
  const s = statusOf(quiet);
  expect(s.tone).toBe("waiting");
  expect(statusText(x, s)).toBe("No answer from example.com yet (last heard 45 seconds ago)");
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

it("a trouble's row words a site that didn't answer as the trouble, never as one download's Try now that didn't get through", () => {
  const t = translator("en", { en });
  const x = {
    t,
    has: () => true,
    code: ((kind, c) => text(t, kind, c)) as Words["code"],
  } as unknown as Words;
  // Hand-written, modeled on a download Try now sent past its wait that the
  // host didn't answer (records.ts, TaskRecord; codes.ts, `no_answer`).
  const quiet = {
    state: {
      _tag: "queued",
      wait: {
        _tag: "held",
        hold: {
          code: "no_answer",
          message: "",
          params: {
            site: "example.com",
            tried: [{ engine: "yt-dlp", identity: "anonymous", answer: "no_answer" }],
          },
        },
      },
    },
    steps: [],
  } as unknown as Task;
  expect(statusText(x, statusOf(quiet))).toContain("Try now didn't get through");
  const row = statusText(x, troubleStatus(quiet, undefined, 20));
  expect(row).toContain("example.com");
  expect(row).not.toContain("Try now");
});

it("a row for several downloads that wait for a sign-in names none of their reasons, such as one's members-only video, while one download's names its own", () => {
  const t = translator("en", { en });
  const x = {
    t,
    has: () => true,
    code: ((kind, c) => text(t, kind, c)) as Words["code"],
  } as unknown as Words;
  // Hand-written, modeled on a held download's record (records.ts,
  // TaskRecord; codes.ts, `sign_in`).
  const waiting = (why: string) =>
    ({
      state: {
        _tag: "queued",
        wait: {
          _tag: "held",
          hold: { code: "sign_in", message: "", params: { site: "example.com", why } },
        },
      },
      steps: [],
    }) as unknown as Task;
  const own = {
    age: "Age-restricted: sign in to example.com",
    members: "Members only: sign in to example.com",
    premium: "Premium only: sign in to example.com",
    private: "Private: sign in to example.com",
  };
  for (const [why, title] of Object.entries(own)) {
    expect(statusText(x, statusOf(waiting(why)))).toBe(title);
    expect(statusText(x, troubleStatus(waiting(why), undefined, 1))).toBe(title);
    expect(statusText(x, troubleStatus(waiting(why), undefined, 15))).toBe(
      "Waiting for a sign-in to example.com",
    );
  }
});

// Bug: a download the site's request cap held read "Spacing requests to
// YouTube", which reads as seconds, though it waits for a download to end.
it("a download the site's request cap holds says it waits for another of the site's downloads to finish, and one its spacing holds that it spaces requests", () => {
  const t = translator("en", { en });
  const pacing = (params: object) => text(t, "hold", { code: "pacing", message: "", params });
  expect(pacing({ site: "example", cap: true })).toBe(
    "Waiting for another download from example to finish",
  );
  expect(pacing({ site: "example", cap: false })).toBe("Spacing requests to example");
});

// Bug: a site that refused a VPN's network read as a slow-down or a wait for
// a sign-in, sending the person to wait or sign in for nothing.
it("a download a site refused on this network says so, and its help says another network may get through and never to sign in, and a Try now it refused again says so", () => {
  const t = translator("en", { en });
  const hold = { code: "blocked", message: "", params: { site: "example", proof: false } };
  expect(text(t, "hold", hold)).toBe("example refused this network");
  const help = holdHelpText(t, hold) ?? "";
  expect(help).toMatch(/may refuse VPNs.*Try another network/);
  expect(help).not.toMatch(/sign/i);
  const tried = [{ engine: "yt-dlp", identity: "anonymous", answer: "blocked" }];
  expect(text(t, "hold", { ...hold, params: { site: "example", proof: false, tried } })).toBe(
    "Try now didn't get through: example refused this network again",
  );
});

// Bug: YouTube's refusal of a request it can't verify, for want of a site
// proof, read "YouTube refused this network", and its help sent the person
// to change networks only.
it("a download a site that demands a site proof refused says it refused Arroxy's requests, its help names both an unverified request and the network, and a Try now it refused again says so", () => {
  const t = translator("en", { en });
  const hold = { code: "blocked", message: "", params: { site: "example", proof: true } };
  expect(text(t, "hold", hold)).toBe("example refused Arroxy's requests");
  const help = holdHelpText(t, hold) ?? "";
  expect(help).toMatch(/may refuse VPNs.*requests it can't verify.*try another network/);
  expect(help).not.toMatch(/sign/i);
  const tried = [{ engine: "yt-dlp", identity: "anonymous", answer: "blocked" }];
  expect(text(t, "hold", { ...hold, params: { site: "example", proof: true, tried } })).toBe(
    "Try now didn't get through: example refused Arroxy's requests again",
  );
  // What Arroxy tried, under it, never blames the network either.
  expect(triedText(t, "example", tried)).toEqual([
    "Not signed in, yt-dlp was refused by example again.",
  ]);
});
