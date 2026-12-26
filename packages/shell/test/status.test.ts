// What the tray, the taskbar and the dock show of the queue's record, the
// shortcut as Electron takes it, the Pause the menu applies, and the words
// that answer Download the copied link.

import type { Read } from "@arroxy/contract/codec";
import type { QueueRecord } from "@arroxy/contract/records";
import { names } from "@arroxy/client/names";
import { expect, expectTypeOf, it } from "vitest";
import {
  type DeviceSeen,
  devicePrefs,
  type Hotkey,
  keysText,
  addedText,
  type NeedsSeen,
  needsYou,
  type QueueSeen,
  reviewed,
  trayStatus,
  useNames,
} from "../src/status.ts";

const pause = {
  code: "pause_downloads",
  message: "the core's words for pause",
  call: { _tag: "edit", batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] },
};
const resume = {
  code: "resume_downloads",
  message: "the core's words for resume",
  call: { _tag: "edit", batch: [{ ref: { _tag: "queue" }, patch: { want: "go" } }] },
};

it.each([
  {
    name: "nothing while idle",
    q: {},
    is: { progress: undefined, line: "Nothing downloading", paused: false },
  },
  {
    name: "a fraction of the batch's bytes",
    q: {
      sections: [{ key: { section: "downloading" }, count: 2 }],
      progress: { done: 25, total: 100 },
    },
    is: { progress: 0.25, line: "2 downloading · 25%", paused: false },
  },
  {
    name: "how far the work is where the core says it, its merges counted, not the bytes' fraction",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: { done: 20, total: 40, share: 0.375 },
    },
    is: { progress: 0.375, line: "1 downloading · 37%", paused: false },
  },
  // Bug: while the last download converted, the tray said it downloaded at 99%.
  {
    name: "finishing, not downloading, once the core says only merges and conversions are left",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: {
        done: 20,
        total: 20,
        share: 0.99,
        estimate: true as const,
        finishing: true as const,
      },
      needsYou: 1,
    },
    is: { progress: 0.99, line: "1 finishing · 1 needs you", paused: false },
  },
  {
    name: "still finishing while the merged file moves into its folder, which no share says",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: { done: 20, total: 20, finishing: true as const },
    },
    is: { progress: 1, line: "1 finishing", paused: false },
  },
  {
    name: "downloading, once a download has passed its size's estimate, which then says no more than what it has",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: { done: 20, total: 20, share: 0.99, estimate: true as const },
    },
    is: { progress: 0.99, line: "1 downloading · about 99%", paused: false },
  },
  {
    name: "a fraction marked as about, while the batch's size is an estimate",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: { done: 25, total: 100, estimate: true as const },
    },
    is: { progress: 0.25, line: "1 downloading · about 25%", paused: false },
  },
  {
    name: "a full bar when more is done than the batch's size",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: { done: 120, total: 100 },
    },
    is: { progress: 1, line: "1 downloading · 100%", paused: false },
  },
  {
    name: "the core's Downloading section, not every started task",
    q: {
      sections: [
        { key: { section: "needsYou" }, count: 1 },
        { key: { section: "downloading" }, count: 2 },
        { key: { section: "inLine" }, count: 4 },
      ],
      needsYou: 1,
    },
    is: { line: "2 downloading · 1 needs you" },
  },
  {
    name: "nothing downloading while its only started task asks a question",
    q: {
      sections: [
        { key: { section: "needsYou" }, count: 1 },
        { key: { section: "downloading" }, count: 0 },
      ],
      needsYou: 1,
    },
    is: { line: "Nothing downloading · 1 needs you" },
  },
  // Bug: with every download left paused by its own button, the taskbar's
  // bar read as running and the line as nothing downloading.
  {
    name: "paused, its bar too, while every download left is paused by its own button, as the core says",
    q: {
      want: "go",
      waiting: "paused",
      sections: [{ key: { section: "paused" }, count: 1 }],
      progress: { done: 8, total: 20 },
    },
    is: { progress: 0.4, line: "Downloads paused", paused: true },
  },
  {
    name: "indeterminate while a task in the batch has no size yet",
    q: { sections: [{ key: { section: "downloading" }, count: 1 }], progress: {} },
    is: { progress: "indeterminate", line: "1 downloading", paused: false },
  },
  {
    name: "Needs you as the core counts it, its own notices with the tasks",
    q: {
      sections: [{ key: { section: "downloading" }, count: 1 }],
      progress: { done: 1, total: 4 },
      needsPerson: { count: 2 },
      needsYou: 3,
    },
    is: { progress: 0.25, line: "1 downloading · 25% · 3 need you", paused: false },
  },
  {
    name: "the queue's pause",
    q: { want: "paused", progress: { done: 10, total: 40 } },
    is: { progress: 0.25, line: "Downloads paused", paused: true },
  },
])("the tray shows $name", ({ q, is }) => {
  expect(trayStatus(q)).toMatchObject(is);
});

// The shell takes the record undecoded, so only typecheck ties what the
// tray reads to what the contract sends: a field renamed or retyped there,
// such as Needs you's total, fails here rather than falling back silently.
// (`actions` stays out: the contract's call isn't typed as one with a `_tag`.)
type Fields = Exclude<keyof QueueSeen, "actions">;
type Contract = Read<typeof QueueRecord>;
expectTypeOf<Fields>().toExtend<keyof Contract>();
expectTypeOf<Pick<Contract, Fields>>().toExtend<Pick<QueueSeen, Fields>>();

it.each([
  { name: "Pause downloads", a: pause },
  { name: "Resume downloads", a: resume },
])(
  "the menu offers the queue's own $name, as the core offers it and the catalog words it",
  ({ name, a }) => {
    const seen = trayStatus({
      actions: [{ code: "retry_tool", message: "x", call: { _tag: "edit" } }, a],
    });
    expect({ toggle: seen.toggle, label: seen.toggleLabel }).toEqual({ toggle: a, label: name });
  },
);

// Bug: with a window that couldn't show its screens, nothing told of the
// newer Arroxy that would have mended it.
it("the menu offers the queue's own Download the update until the update is down, then Restart to update", () => {
  const download = { code: "update", message: "x", call: { _tag: "edit", batch: [] } };
  const restart = { code: "restart_to_update", message: "x", call: { _tag: "edit" } };
  const offered = trayStatus({ actions: [pause, download] });
  expect([offered.update, offered.updateLabel, offered.restart]).toEqual([
    download,
    "Download the update",
    undefined,
  ]);
  const down = trayStatus({ actions: [pause, restart] });
  expect([down.update, down.updateLabel, down.restart]).toEqual([
    undefined,
    undefined,
    "Restart to update",
  ]);
});

it("Pause asks what its dry run says it costs, then applies all or nothing at the dry run's revision", () => {
  expect(
    reviewed(pause, {
      results: [
        {
          revision: 41,
          skipped: [],
          notices: [{ code: "live_gap_ahead", message: "the core's words", params: { count: 1 } }],
        },
      ],
      notices: [],
    }),
  ).toEqual({
    costs: ["Pausing leaves a gap in 1 live recording"],
    method: "edit",
    payload: {
      batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" }, revision: 41 }],
      atomic: true,
    },
  });
});

it.each([
  { hotkey: { key: "D", modifiers: ["primary", "shift"] }, mac: "⇧⌘D", others: "Ctrl+Shift+D" },
  { hotkey: { key: "Up", modifiers: ["alt", "primary"] }, mac: "⌥⌘↑", others: "Ctrl+Alt+↑" },
  { hotkey: { key: "F9", modifiers: [] }, mac: "F9", others: "F9" },
  {
    hotkey: { key: "K", modifiers: ["alt", "primary", "shift"] },
    mac: "⌥⇧⌘K",
    others: "Ctrl+Alt+Shift+K",
  },
])("the shortcut reads $mac on macOS and $others elsewhere", ({ hotkey, mac, others }) => {
  expect(keysText(hotkey as Hotkey, "darwin")).toBe(mac);
  expect(keysText(hotkey as Hotkey, "win32")).toBe(others);
  expect(keysText(hotkey as Hotkey, "linux")).toBe(others);
});

const link = "https://a.example/watch?v=1";
it.each([
  {
    name: "how many it added, and the link",
    r: { outcome: "created", tasks: [{ state: {} }], skipped: [], notices: [] },
    is: { title: "Added 1 download", body: link },
  },
  {
    name: "how many it added, when it is several",
    links: ["https://a.example/a", "https://a.example/b"],
    r: {
      outcome: "created",
      tasks: [{ state: {} }, { state: {} }],
      skipped: [],
      notices: [],
    },
    is: { title: "Added 2 downloads", body: "" },
  },
  {
    name: "a question the add waits on",
    r: {
      outcome: "created",
      tasks: [{ state: { wait: { _tag: "question", message: "the core's words" } } }],
      skipped: [],
      notices: [],
    },
    is: { title: "Added 1 download", body: `${link}\nWaiting for an answer` },
  },
  {
    name: "what it added in part, and why not the rest",
    links: [link, "https://a.example/about"],
    r: {
      outcome: "partial",
      tasks: [{ state: {} }],
      skipped: [
        {
          code: "ignored_input",
          message: "the core's words",
          params: {
            reason: { code: "unsupported_scheme", message: "x", params: { scheme: "ftp" } },
          },
        },
      ],
      notices: [],
    },
    is: { title: "Added 1 download", body: "Arroxy doesn't open ftp links" },
  },
  {
    name: "why it refused",
    r: {
      outcome: "refused",
      tasks: [],
      skipped: [{ code: "ignored_input", message: "the core's words" }],
      notices: [],
    },
    is: { title: "Nothing added", body: "Not a link Arroxy downloads" },
  },
  {
    name: "the subscription the link already has",
    r: {
      outcome: "existing",
      tasks: [],
      skipped: [],
      notices: [
        { code: "subscription_exists", message: "the core's words", params: { choices: "other" } },
      ],
    },
    is: {
      title: "Already subscribed",
      body: `${link}\nAlready subscribed to this list and kind`,
    },
  },
] as ReadonlyArray<{
  name: string;
  links?: ReadonlyArray<string>;
  r: Parameters<typeof addedText>[1];
  is: object;
}>)("the copied link's add says $name", ({ links, r, is }) => {
  expect(addedText(links ?? [link], r)).toEqual(is);
});

// The notifications `needsYou` sends, each burst told when the test says
// the moment has come.
const teller = (notifications: boolean | "unknown" = true, now?: () => number) => {
  const sent: Array<{ title: string; body: string }> = [];
  const due: Array<() => void> = [];
  const n = needsYou(
    (title, body) => sent.push({ title, body }),
    (f) => void due.push(f),
    now,
  );
  if (notifications !== "unknown") n.notifications(notifications);
  const burst = (...tasks: ReadonlyArray<NeedsSeen>) => {
    for (const t of tasks) n.task(t);
    for (const f of due.splice(0)) f();
    return sent.splice(0);
  };
  return { n, burst };
};
const input = { _tag: "link", url: "https://a.example/watch?v=1" };
const failed = (id: string, epoch = 1): NeedsSeen => ({
  ref: { _tag: "task", id },
  epoch,
  input,
  state: { failure: { code: "gone", message: "the core's words", params: { site: "example" } } },
});
const asks = (id: string): NeedsSeen => ({
  ref: { _tag: "task", id },
  epoch: 1,
  input,
  state: { wait: { _tag: "question", message: "the core's words" } },
});
const one = (why: string) => [
  { title: "A download needs you", body: `${why}\nhttps://a.example/watch?v=1` },
];

const held = (code: string, message: string): NeedsSeen => ({
  ref: { _tag: "task", id: "t9" },
  epoch: 1,
  input,
  state: {
    wait: {
      _tag: "held",
      step: "fetch",
      hold: {
        code,
        message,
        params:
          code === "sign_in"
            ? { site: "example", why: "unknown", tried: [] }
            : code === "folder_full"
              ? { path: "/Volumes/Media", need: 1_000_000 }
              : { site: "example" },
      },
      message,
    },
  },
});

it("a download that comes to need you is told once per attempt and reason, with why", () => {
  useNames(names({ sites: [{ site: "example", name: "Example Site" }] }));
  const { burst } = teller();
  expect({
    signIn: burst(held("sign_in", "the core's words")),
    folderFullAfterSigningIn: burst(held("folder_full", "the core's words")),
    asks: burst(asks("t1")),
    // Paused, then resumed: the same task, attempt and reason.
    resumed: burst(asks("t1")),
    failsAfterTheAnswer: burst(failed("t1")),
    retriedAndFailedAgain: burst(failed("t1", 2)),
  }).toEqual({
    signIn: one("Waiting for a sign-in to Example Site"),
    folderFullAfterSigningIn: one("No room in /Volumes/Media"),
    asks: one("Waiting for an answer"),
    resumed: [],
    failsAfterTheAnswer: one("Removed at Example Site"),
    retriedAndFailedAgain: one("Removed at Example Site"),
  });
  useNames(undefined);
});

// Bugs: the second link of one download that stopped, hours after the first,
// told nobody, nor did one refused before a restart; Try now on a dead link
// told the person who had just pressed it, and then one whose answer took
// minutes told nobody.
it("a file's download tells each time its link stops working after more of the file came, by the file's name, and again for a new link refused or a Try now only where the answer took over a minute, but once at a start", () => {
  const at = (minute: number) => `2026-12-26T10:${String(minute).padStart(2, "0")}:00Z`;
  let minute = 0;
  const now = () => Date.parse(at(minute));
  const { n, burst } = teller(true, now);
  // It leaves the set as the person acts, and is back so many minutes later.
  const after = (minutes: number, t: (minute: number) => NeedsSeen) => {
    n.left(t(0).ref);
    minute += minutes;
    return burst(t(minute));
  };
  const stopped = (minute: number, kept: number | undefined, refused?: string): NeedsSeen => {
    const t = held("link_stopped", "the core's words");
    const hold = {
      ...t.state!.wait!.hold!,
      since: at(minute),
      params: {
        site: "example",
        ...(kept === undefined ? {} : { kept }),
        ...(refused === undefined ? {} : { refused: { why: refused } }),
      },
    };
    return {
      ...t,
      summary: { sort: "disk_image", title: "harbor-os.iso" },
      state: { wait: { ...t.state!.wait!, hold } },
    };
  };
  const told = [
    { title: "A download needs you", body: "This link stopped working\nharbor-os.iso" },
  ];
  expect({
    first: burst(stopped(1, 100)),
    pausedAndResumed: after(5, () => stopped(1, 100)),
    triedNow: after(0, () => stopped(5, 100)),
    refused: after(1, (m) => stopped(m, 100, "another_file")),
    driveAway: burst(stopped(6, undefined)),
    driveBack: burst(stopped(6, 100)),
    triedNowAndGone: after(4, (m) => stopped(m, 100)),
    refusedAndGone: after(4, (m) => stopped(m, 100, "not_working")),
    startedOverAndGone: after(4, (m) => ({ ...stopped(m, 100, "not_working"), epoch: 7 })),
    again: after(0, () => stopped(19, 250)),
    firstRefused: teller(true, () => Date.parse(at(0))).burst(stopped(3, 100, "another_file")),
    atAStart: teller(true, () => Date.parse(at(5))).burst(stopped(3, 100, "another_file")),
  }).toEqual({
    first: told,
    pausedAndResumed: [],
    triedNow: [],
    refused: [],
    driveAway: [],
    driveBack: [],
    triedNowAndGone: told,
    refusedAndGone: told,
    startedOverAndGone: told,
    again: told,
    firstRefused: [],
    atAStart: told,
  });
});

it("downloads that come to need you at once are one notification, counting only the new ones", () => {
  const { burst } = teller();
  burst(failed("t1"));
  expect({
    oneNewBesideATold: burst(failed("t1"), failed("t2")),
    twice: burst(failed("t3"), failed("t3")),
    several: burst(failed("t4"), asks("t5")),
  }).toEqual({
    oneNewBesideATold: one("Removed at example"),
    twice: one("Removed at example"),
    several: [{ title: "2 downloads need you", body: "Open Arroxy to see them." }],
  });
});

// Bug: at a start the queue's notices were told before the device's record
// had said that notifications are off.
it.each([
  { on: false, told: [] },
  {
    on: true,
    told: [
      { title: "Arroxy needs you", body: "yt-dlp keeps arriving damaged" },
      ...one("Removed at example"),
    ],
  },
])(
  "what needs you before the switch for notifications is known waits for it: on $on",
  ({ on, told }) => {
    const { n, burst } = teller("unknown");
    n.notices([
      {
        id: "tool_check_failed:yt-dlp",
        at: "2026-11-12T10:00:00.000000Z",
        code: "tool_check_failed",
        params: { tool: "yt-dlp" },
        message: "the core's words",
        needsPerson: true,
      },
    ]);
    expect(burst(failed("t1"))).toEqual([]);
    n.notifications(on);
    expect(burst()).toEqual(told);
  },
);

// A tool that can't be set up is told at once, even with nothing queued.
it("core notices that need you are told once as they come, together in one notification, and never one that doesn't or while notifications are off", () => {
  const { n, burst } = teller();
  // Hand-written, modeled on the queue record's notices (outcomes.ts, Notice).
  const damaged = {
    id: "tool_check_failed:yt-dlp",
    at: "2026-11-12T10:00:00.000000Z",
    code: "tool_check_failed",
    params: { tool: "yt-dlp" },
    message: "the core's words",
    needsPerson: true,
  };
  const stale = {
    id: "manifest_stale",
    at: "2026-11-12T10:00:00.000000Z",
    code: "manifest_stale",
    message: "the core's words",
  };
  const noBuild = {
    id: "no_tool_for_platform:gallery-dl",
    at: "2026-11-12T10:00:00.000000Z",
    code: "no_tool_for_platform",
    params: { tool: "gallery-dl" },
    message: "the core's words",
    needsPerson: true,
  };
  n.notices([damaged, stale, noBuild]);
  const first = burst();
  n.notices([damaged, stale]);
  const again = burst();
  // Failed again later, after a Set up again.
  n.notices([{ ...damaged, at: "2026-11-12T11:00:00.000000Z" }]);
  const later = burst();
  // Off, it is marked told, so turning them on tells none of it.
  n.notifications(false);
  n.notices([{ ...damaged, at: "2026-11-12T12:00:00.000000Z" }]);
  n.notifications(true);
  n.notices([{ ...damaged, at: "2026-11-12T12:00:00.000000Z" }]);
  expect({ first, again, later, whileOff: burst() }).toEqual({
    // Those that come at once are one notification.
    first: [
      {
        title: "Arroxy needs you",
        body: "yt-dlp keeps arriving damaged\ngallery-dl has no build for this computer",
      },
    ],
    again: [],
    later: [{ title: "Arroxy needs you", body: "yt-dlp keeps arriving damaged" }],
    whileOff: [],
  });
});

// What a device's record says Arroxy ships, as the core sends it.
const shipped = {
  theme: "system",
  clipboardWatch: true,
  closeToTray: true,
  hotkeyOn: true,
  hotkey: { key: "D", modifiers: ["primary", "shift"] },
  zoom: 100,
  notifications: true,
  searchEngine: "duckduckgo",
} as const;

it.each([
  { name: "what it ships with", d: { shipped: { clipboardWatch: true } }, on: true },
  {
    name: "the device's own choice over what it ships with",
    d: { spec: { clipboardWatch: false }, shipped: { clipboardWatch: true } },
    on: false,
  },
])("the clipboard watch follows $name", ({ d, on }) => {
  expect(devicePrefs(d).clipboardWatch).toBe(on);
});

it("the shell takes no shortcut whose keys it can't all read, as a newer core may allow, rather than one without them, and says it can't read it while the shortcut is on, and one on with no keys as none", () => {
  // As the core's record reaches the shell: unread.
  const own = (hotkey: unknown, hotkeyOn = true) =>
    devicePrefs({ spec: { hotkey, hotkeyOn }, shipped } as unknown as DeviceSeen).hotkey;
  expect([
    own({ key: "D", modifiers: ["hyper", "shift"] }),
    own({ key: "Numpad1", modifiers: ["primary"] }),
    own({ key: "D", modifiers: ["hyper", "shift"] }, false),
    devicePrefs({ shipped }).hotkey,
    // On, with no keys a record gives.
    devicePrefs({ shipped: { hotkeyOn: true } }).hotkey,
  ]).toEqual(["unreadable", "unreadable", undefined, shipped.hotkey, undefined]);
});
