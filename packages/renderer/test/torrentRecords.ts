// Torrents in every state, as the core sends their records: for the words on
// them (torrents.test.ts) and the page that shows them (screens/torrents.test.ts).
type Obj = { readonly [k: string]: unknown };

// Hand-written, modeled on a torrent's record (contract/src/records.ts, `TorrentRecord`).
export const GB = 1e9;
/** When it was `hours` ago. */
export const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const said: { readonly [code: string]: readonly [message: string, patch: Obj] } = {
  pause: ["Pause", { want: "pause" }],
  resume: ["Resume", { want: "go" }],
  stop_sharing: ["Stop sharing", { share: "stop" }],
  share_again: ["Share again", { share: "again" }],
  mend_torrent: ["Download what is missing or changed", { mend: true }],
  move_files: ["Move files…", { folder: "/Users/somebody/Downloads/Torrents" }],
  leave_in_place: [
    "Leave the files where they are",
    { folder: "/Users/somebody/Downloads/Torrents" },
  ],
};
/** A torrent's record, which offers `codes` beside its removal. */
export const torrent = (id: string, name: string, codes: ReadonlyArray<string>, more: Obj): Obj => {
  const ref = { _tag: "torrent", id };
  return {
    _tag: "torrent",
    ref,
    revision: "1",
    message: name,
    notices: [],
    actions: [
      ...codes.map((code) => ({
        code,
        message: said[code]![0],
        call: { _tag: "edit", batch: [{ ref, patch: said[code]![1] }] },
        ...(code === "move_files"
          ? { slots: [{ at: ["batch", 0, "patch", "folder"], need: "folder" }] }
          : {}),
      })),
      {
        code: "remove_torrent",
        message: "Remove, and keep its files",
        call: { _tag: "remove", batch: [{ ref }] },
      },
      ...(!((more["done"] as number) > 0)
        ? []
        : [
            {
              code: "trash_torrent",
              message: "Move its files to the trash",
              call: { _tag: "remove", batch: [{ ref, files: "trash" }] },
              deletes: true,
              confirm: true,
            },
          ]),
    ],
    spec: {},
    state: "downloading",
    folder: "/Users/somebody/Downloads/Torrents",
    size: 4 * GB,
    done: 0,
    place: id,
    received: 0,
    sent: 0,
    added: ago(2),
    hashes: { v1: id.repeat(20).slice(0, 40) },
    ...more,
  };
};
/** What some of them are sorted into, and one that is empty. */
export const categories: ReadonlyArray<Obj> = [
  ["c2", "Music"],
  ["c1", "Linux"],
  ["c3", "Books"],
].map(([id, name]) => ({
  _tag: "torrent_category",
  ref: { _tag: "torrent_category", id },
  revision: "1",
  message: name,
  notices: [],
  actions: [],
  spec: { name },
}));
/** What one that runs does now: nothing. */
export const now = { down: 0, up: 0, seeds: 0, peers: 0 };
/** One in each state. */
export const every: ReadonlyArray<Obj> = [
  torrent("full", "Maps of the moon", ["resume"], {
    state: "retrying",
    needs: {
      code: "full",
      bytes: 9.4 * GB,
      until: new Date(Date.now() + 29_000).toISOString(),
    },
    done: 1.2 * GB,
  }),
  torrent("gone", "Birdsong at dawn", ["mend_torrent"], {
    state: "needs_you",
    needs: { code: "gone", files: 2 },
    done: 4 * GB,
    finished: ago(30),
  }),
  torrent("pick", "Course in woodwork", [], { state: "choosing" }),
  torrent("fast", "Linux for a small computer, with every package", ["pause", "move_files"], {
    done: 2.9 * GB,
    now: { ...now, down: 3.1e6, seeds: 4, peers: 7 },
    fileCount: 3,
    tracker: "linux.example",
    category: { id: "c1", name: "Linux" },
    tags: ["keep", "work"],
  }),
  torrent("rest", "Old radio plays", ["pause"], {
    done: 3.9 * GB,
    now: { ...now, peers: 2, copies: 0.98 },
  }),
  torrent("find", "Magnet link", ["pause"], { state: "finding", size: undefined }),
  torrent("look", "Photographs of rivers", ["pause", "move_files"], { now }),
  torrent("read", "A dictionary", ["pause"], { state: "checking", through: 1 * GB }),
  torrent("soon", "Star charts", ["pause"], {
    state: "retrying",
    needs: { code: "offline", until: new Date(Date.now() + 290_000).toISOString() },
  }),
  torrent("line", "Sheet music", ["pause"], { state: "waiting" }),
  torrent("held", "Chess games since 1900", ["resume"], {
    state: "paused",
    done: 1 * GB,
    spec: { name: "Chess games since 1900", sharing: { _tag: "share_back", ratio: 5 } },
    ownName: "chess_1900",
  }),
  torrent("give", "Open textbooks", ["pause", "stop_sharing", "leave_in_place"], {
    movingTo: "/Volumes/Big/Books",
    state: "sharing",
    done: 4 * GB,
    received: 4 * GB,
    sent: 1 * GB,
    finished: ago(5),
    sharedFor: 5 * 3_600_000,
    activeFor: 7 * 3_600_000,
    fileCount: 1_240,
    pieces: { count: 2_000, size: 2 * 2 ** 20 },
    now: { ...now, up: 4e5, peers: 3 },
    tracker: "fonts.example",
    category: { id: "c3", name: "Books" },
    tags: ["keep"],
  }),
  torrent("ever", "Free fonts", ["pause", "stop_sharing"], {
    state: "sharing",
    spec: { sharing: { _tag: "share_ever" } },
    tracker: "fonts.example",
    folder: "/Volumes/Big/Fonts",
    done: 4 * GB,
    received: 4 * GB,
    sent: 11 * GB,
    finished: ago(50),
    now,
  }),
  torrent("over", "Knots and how to tie them", ["share_again"], {
    state: "ended",
    done: 4 * GB,
    received: 4 * GB,
    sent: 4 * GB,
    finished: ago(60),
    ended: { at: ago(49), why: "ratio" },
  }),
];

/** What `get` adds to the record of one that runs. */
export const more: Obj = {
  log: [
    { at: ago(1), state: "downloading" },
    { at: ago(1.5), state: "retrying", need: "offline" },
    { at: ago(1.9), state: "downloading" },
  ],
  speeds: {
    every: 2000,
    down: Array.from({ length: 200 }, (_, i) =>
      i < 20 ? 0 : Math.round(2_000_000 + 1_000_000 * Math.sin(i / 9)),
    ),
    up: Array.from({ length: 200 }, (_, i) =>
      i < 40 ? 0 : Math.round(400_000 + 100_000 * Math.cos(i / 5)),
    ),
  },
  lies: { at: "/Users/somebody/Downloads/Torrents/Linux" },
  files: [
    {
      n: 0,
      name: "Music/first.flac",
      there: true,
      size: 1 * GB,
      priority: "normal",
      whole: true,
      done: 1 * GB,
    },
    {
      n: 1,
      name: "Music/second.flac",
      there: true,
      size: 2 * GB,
      priority: "high",
      done: 1.5 * GB,
    },
    { n: 2, name: "notes.txt", size: 1 * GB, priority: "off" },
  ],
  // Ten pieces, the first seven of them there.
  pieces: { count: 10, size: 4 * 2 ** 20, have: Buffer.from([0b11111110, 0]).toString("base64") },
  trackers: [
    {
      url: "udp://one.example:1337/announce",
      tier: 0,
      is: "working",
      seeds: 12,
      peers: 30,
      next: new Date(Date.now() + 290_000).toISOString(),
    },
    { url: "https://two.example/announce", tier: 1, is: "failed", says: "host not found" },
  ],
  connected: [
    {
      address: "203.0.113.20",
      port: 51413,
      app: "Somebody's app 4.1",
      has: 1,
      down: 2e6,
      up: 0,
      received: 1 * GB,
      sent: 0,
      transport: "utp",
      flags: "DKEPX",
      foundBy: ["tracker", "exchange"],
    },
    {
      address: "2001:db8::5",
      port: 6881,
      app: "Another app",
      has: 0.4,
      down: 1.1e6,
      up: 3e5,
      received: 4e8,
      sent: 2e8,
      transport: "tcp",
      came: true,
      flags: "dUI",
      foundBy: ["it_came"],
    },
  ],
};
