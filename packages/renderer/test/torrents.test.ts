// What the Torrents page says of a torrent in each state, and where it stands.
import { Result } from "effect";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { TorrentRecord } from "@arroxy/contract/records";
import { expect, it } from "vitest";
import { formatBytes } from "@arroxy/client/bytes";
import {
  formatDue,
  formatHours,
  formatLeft,
  formatPercent,
  formatTime,
} from "@arroxy/client/format";
import { torrentSettings } from "@arroxy/contract/torrents";
import { torrentKeys, torrentPageOf } from "../src/view/torrentPages.ts";
import { i18n } from "../src/lib/i18n.ts";
import type { Torrent, TorrentCategory } from "../src/store.ts";
import { chipOf, groupOf, offeredOn, saysOf, SHARE_BACK } from "../src/view/torrents.ts";
import { byFolder, changesOf, kindOf, pathOf, standing, turned } from "../src/view/torrentFiles.ts";
import {
  isPeerLine,
  isTrackerLine,
  linesOf,
  magnetOf,
  sharesOf,
  textOfTrackers,
  trackersNow,
  trackersOfText,
  wrongLine,
} from "../src/view/torrentParts.ts";
import {
  fits,
  folderNames,
  itsTag,
  linesOf as filterLines,
  tagsOf,
} from "../src/view/torrentFilters.ts";
import { inLine, movedInLine, placesOf } from "@arroxy/client/torrentLine";
import { H, lineOf, topOf, W } from "../src/view/speedLines.ts";
import { isVpn, noWayOf } from "../src/view/torrentWay.ts";
import { moves, ordered, type TorrentSort, torrentTable } from "../src/view/torrentTable.ts";
import { ago, categories, every, GB, more, now, torrent } from "./torrentRecords.ts";

const clock = Date.now();
const x = {
  t: i18n.t.bind(i18n),
  bytes: (n: number) => formatBytes("en", n),
  hours: (ms: number) => formatHours("en", ms),
  left: (iso: string) => formatLeft("en", iso, clock),
  due: (iso: string) => formatDue("en", iso, clock),
  time: (iso: string) => formatTime("en", iso, clock),
  percent: (n: number) => formatPercent("en", n),
};
/** As the window reads it, refused unless the core could send it. */
const sent = (raw: unknown): Torrent => {
  const as = JSON.parse(JSON.stringify(raw)) as unknown;
  expect(Result.isSuccess(decodeStrict(TorrentRecord, as)), JSON.stringify(as)).toBe(true);
  return read(TorrentRecord, as) as Torrent;
};
const says = (raw: unknown, usual = SHARE_BACK) => {
  const { words, also, ratio } = saysOf(x, sent(raw), usual, clock);
  return [[words, ...also].join(" · "), ratio === undefined ? undefined : Math.round(ratio * 100)];
};

it("each state is said in a line, with how far it is", () => {
  const lines = Object.fromEntries(
    every.map((raw) => [(raw["ref"] as { readonly id: string }).id, says(raw)]),
  );
  expect(lines).toMatchObject({
    full: [
      expect.stringMatching(
        /^There's no room for it on its drive · 9\.4 GB needed · tries again .* · 1\.2 GB of 4 GB$/,
      ),
      30,
    ],
    gone: ["Some of its files are gone · 4 GB of 4 GB", undefined],
    pick: ["Choose which files to download · 4 GB", undefined],
    fast: ["2.9 GB of 4 GB · about 6 min left · 3.1 MB/s · from 11 peers", 73],
    rest: [expect.stringMatching(/^Nobody online has the rest right now · goes on by itself/), 98],
    find: ["Asking peers what's in it · the name and the files come first", undefined],
    look: ["Looking for peers · 4 GB", 0],
    read: ["Checking the files that are there · 25%", 25],
    soon: ["Its drive isn't connected · tries again in 5 minutes · 4 GB", 0],
    line: ["In line until another one finishes · 4 GB", undefined],
    held: ["Paused · 1 GB of 4 GB", 25],
    give: [
      "Sharing for 19 hr more at most · will move to Books · gave back 1 GB of 4 GB · 400 kB/s to 3 peers",
      25,
    ],
    ever: [
      "Sharing until you stop it · gave back 11 GB · nobody is connected right now",
      undefined,
    ],
    over: [expect.stringMatching(/^Finished .* · 4 GB · gave back 4 GB$/), undefined],
  });
});

it("how a torrent is shared is said by its own rule, or by the one for all, and of what was picked of it", () => {
  const share = (more: object) =>
    torrent("s", "S", [], { state: "sharing", done: 1 * GB, finished: ago(1), now, ...more });
  expect(says(share({}), { _tag: "share_ever" })[0]).toMatch(/^Sharing until you stop it/);
  // Its category's holds before the one for all, and its own before both.
  const category = { id: "c1", name: "Linux", sharing: { _tag: "share_ever" } };
  expect(says(share({ category }))[0]).toMatch(/^Sharing until you stop it/);
  const sharing = { _tag: "share_back", ratio: 1 };
  expect(says(share({ category, spec: { sharing } }))[0]).not.toMatch(/until you stop it/);
  const half = share({ wanted: 1 * GB, received: 1 * GB, sent: 0.5 * GB });
  expect(says(half, { _tag: "share_back", ratio: 1 })).toEqual([
    "Sharing · gave back 500 MB of 1 GB · nobody is connected right now",
    50,
  ]);
  expect(says(half, { _tag: "share_back", hours: 2 })[0]).toMatch(
    /^Sharing for 2 hr more at most · gave back 500 MB · /,
  );
  expect(says(share({ now: { ...now, peers: 2 } }))[0]).toMatch(/nobody needs it right now$/);
});

it("what a row says is so: a website's speed, a share nobody asked for, and files that couldn't move", () => {
  expect(says(torrent("w", "W", [], { done: 1 * GB, now: { ...now, down: 1e6 } }))[0]).toMatch(
    /^1 GB of 4 GB · about .* left · 1 MB\/s · from the web$/,
  );
  const ended = (more: object) =>
    says(torrent("e", "E", [], { state: "ended", finished: ago(25), ...more }))[0];
  expect(ended({ sharedFor: 24 * 3_600_000 })).toMatch(/ · shared, nobody asked for it$/);
  expect(ended({})).toMatch(/ · not shared$/);
  expect(
    says(
      torrent("m", "M", [], {
        state: "paused",
        done: 1 * GB,
        needs: { code: "offline", of: "move" },
      }),
    )[0],
  ).toBe("Paused · couldn't be moved: Its drive isn't connected · 1 GB of 4 GB");
  const waits = (needs: object, state = "paused") =>
    says(torrent("m", "M", [], { state, movingTo: "/Volumes/Big/Films", needs, through: 0 }))[0];
  expect(waits({ code: "offline", of: "move" })).toBe(
    "Paused · moves to Films once its drive is connected · 4 GB",
  );
  expect(waits({ code: "full", of: "move", bytes: 2 * GB })).toBe(
    "Paused · moves to Films once 2 GB more is free there · 4 GB",
  );
  expect(waits({ code: "offline" }, "moving")).toBe("Moving its files · 0%");
});

it("one that is downloaded stands with those shared whatever it waits for, and one that isn't never does", () => {
  const at = (more: Parameters<typeof torrent>[3]) => {
    const t = sent(torrent("s", "S", [], more));
    return [groupOf(t), chipOf(t)];
  };
  const finished = ago(1);
  expect(at({ state: "waiting" })).toEqual(["line", "going"]);
  expect(at({ state: "waiting", finished })).toEqual(["share", "share"]);
  expect(at({ state: "checking" })).toEqual(["down", "going"]);
  expect(at({ state: "moving", finished })).toEqual(["share", "share"]);
  expect(at({ state: "moving", finished, ended: { at: finished, why: "person" } })).toEqual([
    "done",
    "done",
  ]);
  expect(at({ state: "paused", finished })).toEqual(["paused", "going"]);
});

it("an act on several is one call for those that offer it", () => {
  const all = every.map(sent);
  const stop = offeredOn(all, "stop_sharing");
  expect(stop?.count).toBe(2);
  expect(stop?.action.call).toEqual({
    _tag: "edit",
    batch: ["give", "ever"].map((id) => ({
      ref: { _tag: "torrent", id },
      patch: { share: "stop" },
    })),
  });
  expect(offeredOn(all, "nothing")).toBeUndefined();
  // What is filled in goes to each of them.
  expect(offeredOn(all, "move_files")?.action.slots?.map((s) => s.at)).toEqual(
    [0, 1].map((n) => ["batch", n, "patch", "folder"]),
  );
});

it("files are picked by kind, folder and one by one, and a write says only what changed", () => {
  const files = ["A/one.mkv", "A/one.srt", "B/two.mp4", "notes"].map((name, n) => ({
    n,
    name,
    size: 10 ** n,
    priority: n === 2 ? ("top" as const) : ("normal" as const),
  }));
  expect(files.map((f) => kindOf(f.name))).toEqual(["video", "subtitles", "video", "other"]);
  expect(byFolder(files).map((f) => [f.folder, f.its.map((i) => i.n)])).toEqual([
    ["A", [0, 1]],
    ["B", [2]],
    ["", [3]],
  ]);
  const videos = files.filter((f) => kindOf(f.name) === "video");
  const none = turned(videos, new Map());
  expect([standing(videos, none), standing(files, none)]).toEqual(["none", "some"]);
  expect(changesOf(files, none)).toEqual([
    { n: 0, priority: "off" },
    { n: 2, priority: "off" },
  ]);
  // Some on and some off turn on all, and what is as it was is no change.
  const again = turned([files[0]!, files[1]!], none);
  expect(changesOf(files, again)).toEqual([{ n: 2, priority: "off" }]);
  // While the first write is on its way, the next says what differs from what showed.
  expect(changesOf(files, again, none)).toEqual([{ n: 0, priority: "normal" }]);
});

it("the bar of its pieces has each stretch's share, the first piece first", () => {
  const { have } = more["pieces"] as { readonly have: string };
  sent({ ...every.find((t) => t["message"] === "A dictionary"), ...more });
  expect(sharesOf(have, 10, 120)).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 0, 0]);
  expect(sharesOf(have, 10, 5)).toEqual([1, 1, 1, 0.5, 0]);
  // Every piece counts once, however they fall on the columns.
  const all = Buffer.alloc(125, 0xff).toString("base64");
  expect(sharesOf(all, 1000, 7)).toEqual(Array.from({ length: 7 }, () => 1));
});

it("trackers are edited as lines, an empty one between tiers, and each address is there once", () => {
  const ts = [
    { url: "udp://a.example:1", tier: 0 },
    { url: "https://b.example/x", tier: 2 },
    { url: "https://c.example/x", tier: 0 },
  ];
  const text = "udp://a.example:1\nhttps://c.example/x\n\nhttps://b.example/x";
  expect(textOfTrackers(ts)).toBe(text);
  expect(trackersOfText(` ${text}\n\n\n udp://a.example:1 \n\nudp://d.example:2\n`)).toEqual([
    { url: "udp://a.example:1", tier: 0 },
    { url: "https://c.example/x", tier: 0 },
    { url: "https://b.example/x", tier: 1 },
    { url: "udp://d.example:2", tier: 2 },
  ]);
  expect(trackersOfText(" \n\n")).toEqual([]);
  expect(linesOf("1.2.3.4:5 \n\n [::1]:6")).toEqual(["1.2.3.4:5", "[::1]:6"]);
});

it("an edit of the trackers keeps what somebody else added or took away meanwhile", () => {
  const at = (tier: number, ...urls: ReadonlyArray<string>) => urls.map((url) => ({ url, tier }));
  const from = at(0, "a", "b", "c");
  // The person takes b away and adds d; meanwhile c went and e came.
  expect(trackersNow(from, [...at(0, "a", "c"), ...at(1, "d")], at(0, "a", "b", "e"))).toEqual([
    ...at(0, "a"),
    ...at(1, "d"),
    ...at(2, "e"),
  ]);
  // Both added the same one.
  expect(trackersNow([], at(0, "d"), at(0, "d"))).toEqual(at(0, "d"));
});

it("a line that is no address is named before it is sent", () => {
  for (const ok of [
    "udp://tracker.example:1337/announce",
    "https://tracker.example/x?key=1",
    "udp://203.0.113.5:80",
    "http://[2001:db8::1]:80/announce",
    "http://10.tracker.example/a",
  ])
    expect(isTrackerLine(ok), ok).toBe(true);
  for (const no of [
    "tracker.example:1337",
    "udp://tracker.example/announce",
    "file:///etc/hosts",
    "https://a.example, https://b.example",
    "http://192.168.1.1/",
    "http://router/",
    "http://printer.local/",
  ])
    expect(isTrackerLine(no), no).toBe(false);
  expect(["203.0.113.20:51413", "[2001:db8::5]:6881"].map(isPeerLine)).toEqual([true, true]);
  expect(
    ["203.0.113.20", "203.0.113.999:1", "203.0.113.20:0", "1.2.3.4:70000", "a.example:1"].map(
      isPeerLine,
    ),
  ).toEqual([false, false, false, false, false]);
  expect(wrongLine("udp://a.example:1\n\n nope ", isTrackerLine)).toEqual({
    line: 3,
    text: "nope",
  });
  expect(wrongLine("\n", isTrackerLine)).toBeUndefined();
  // What the torrent had already isn't the person's to mend, and a long one is cut.
  expect(wrongLine("odd\nudp://a.example:1", isTrackerLine, "odd")).toBeUndefined();
  expect(wrongLine("x".repeat(9000), isTrackerLine)!.text).toHaveLength(81);
});

it("torrents stand in the order of a column, those with nothing in it last either way", () => {
  const ts = [
    sent(torrent("a", "Ten 10", [], { added: ago(1), size: 5 * GB })),
    sent(torrent("b", "Ten 9", [], { added: ago(3), size: 7 * GB, now: { ...now, down: 5 } })),
    sent(torrent("c", "ants", [], { added: ago(2), size: undefined, sent: 3, received: 2 })),
  ];
  const ids = (sort: TorrentSort) => ordered(ts, sort, "en").map((t) => t.ref.id);
  expect(ids("added_down")).toEqual(["a", "c", "b"]);
  expect(ids("added_up")).toEqual(["b", "c", "a"]);
  expect(ids("name_up")).toEqual(["c", "b", "a"]);
  expect(ids("size_down")).toEqual(["b", "a", "c"]);
  expect(ids("size_up")).toEqual(["a", "b", "c"]);
  // Equals stand as they came, the newest first.
  expect(ids("down_down")).toEqual(["b", "a", "c"]);
  expect(ids("down_up")).toEqual(["a", "c", "b"]);
  expect(ids("ratio_down")).toEqual(["c", "a", "b"]);
  expect([moves("down_up"), moves("size_up"), moves("added_down")]).toEqual([true, false, false]);
  const state = (id: string, more: Parameters<typeof torrent>[3]) =>
    sent(torrent(id, id, [], more));
  const stand = [
    state("over", { state: "ended" }),
    state("down", {}),
    state("need", { state: "needs_you" }),
    state("hours", { spec: { sharing: { _tag: "share_back", hours: 1 } } }),
    state("twice", { spec: { sharing: { _tag: "share_back", ratio: 2 } } }),
    state("ever", { spec: { sharing: { _tag: "share_ever" } } }),
  ];
  expect(ordered(stand, "status_up", "en").map((t) => t.ref.id)[0]).toBe("need");
  expect(ordered(stand, "status_down", "en").map((t) => t.ref.id)[0]).toBe("over");
  expect(ordered(stand.slice(3), "stops_up", "en").map((t) => t.ref.id)).toEqual([
    "twice",
    "hours",
    "ever",
  ]);
  // Every column has a value to go by, and both its orders are known.
  for (const id of torrentTable.ids)
    for (const sort of torrentTable.sorts[id]!) expect(ordered(ts, sort, "en")).toHaveLength(3);
});

it("the table starts with as many of its usual columns as the room holds", () => {
  const starts = (width: number) => torrentTable.ids.filter((id) => torrentTable.starts(id, width));
  expect(starts(45)).toEqual(["name", "status", "size"]);
  expect(starts(200)).toEqual(
    expect.arrayContaining(["status", "size", "down", "up", "left", "seeds", "peers", "ratio"]),
  );
  // More room never takes one away.
  for (let w = 20; w < 200; w++) for (const id of starts(w)) expect(starts(w + 1)).toContain(id);
});

it("Settings says where the proxy and the connection picked leave torrents no way out", () => {
  const any = { _tag: "any_connection" } as const;
  const vpn = { _tag: "one_connection", name: "utun4" } as const;
  const socks = { _tag: "proxy", url: "socks5://127.0.0.1:1080" };
  const http = { _tag: "proxy", url: "http://127.0.0.1:8080" };
  const system = { _tag: "system" };
  for (const [connection, proxy, route, computer, no] of [
    [any, "arroxys", socks, undefined, undefined],
    [vpn, "arroxys", socks, undefined, "both"],
    [vpn, "none", socks, undefined, undefined],
    [any, "arroxys", http, undefined, "kind"],
    [any, "none", http, undefined, undefined],
    [vpn, "arroxys", { _tag: "direct" }, http, undefined],
    [any, "arroxys", system, http, "kind"],
    [vpn, "arroxys", system, socks, "both"],
    [vpn, "arroxys", system, { _tag: "direct" }, undefined],
    // What this computer is set to isn't read yet.
    [vpn, "arroxys", system, undefined, undefined],
  ] as const)
    expect(noWayOf(connection, proxy, route, computer), JSON.stringify([route, computer])).toBe(no);
  expect(["en0", "ppp0", "utun4", "wg0", "Ethernet 2", "tunnel office"].filter(isVpn)).toEqual([
    "utun4",
    "wg0",
  ]);
});

it("Settings has a place for every setting of torrents the core has", () => {
  expect(Object.keys(torrentSettings).filter((k) => !torrentKeys.includes(k))).toEqual([]);
  expect(torrentPageOf("torrents.connection")).toBe("torrentsConnection");
  expect(torrentPageOf("speed_limit")).toBe(undefined);
});

it("the filters count what each line leaves of what the others do, and keep a picked one that nothing has any more", () => {
  const ts = every as unknown as ReadonlyArray<Torrent>;
  const ids = (to: Parameters<typeof fits>[1]) =>
    ts.filter((t) => fits(t, to)).map((t) => t.ref.id);
  expect(ids({ moves: "yes" })).toEqual(["fast", "give"]);
  // Shared ones nobody asks for stand still by their nature, so they aren't named.
  expect(ids({ moves: "no" })).toEqual(["rest", "look"]);
  expect(ids({ moves: "yes", tracker: "fonts.example" })).toEqual(["give"]);
  const sorted = categories as unknown as ReadonlyArray<TorrentCategory>;
  const lines = (
    by: Parameters<typeof filterLines>[0],
    to: Parameters<typeof fits>[1],
    shown = ts,
    of = sorted,
  ) => filterLines(by, ts, shown, to, of, "en").map((l) => `${l.key}=${l.count}`);
  const none = ts.length - 3;
  // Those whose trackers all fail stand under their own tracker, too, and come first.
  const failing = ts.map((t) =>
    t.ref.id === "fast" ? { ...t, now: { ...t.now!, trackersFail: true as const } } : t,
  );
  expect(
    filterLines("tracker", failing, failing, {}, sorted, "en").map((l) => `${l.key}=${l.count}`),
  ).toEqual(["!=1", "fonts.example=2", "linux.example=1", `?=${none}`]);
  expect(failing.filter((t) => fits(t, { tracker: "!" })).map((t) => t.ref.id)).toEqual(["fast"]);
  expect(lines("tracker", {})).toEqual(["fonts.example=2", "linux.example=1", `?=${none}`]);
  // Its own pick doesn't count, another's does, as do the chips and Find.
  expect(lines("tracker", { tracker: "linux.example", moves: "yes" })).toEqual([
    "fonts.example=1",
    "linux.example=1",
    "?=0",
  ]);
  expect(lines("moves", { tracker: "fonts.example" })).toEqual(["yes=1", "no=0"]);
  // Every category by its name, an empty one too, and a torrent under each of its tags.
  const rest = ts.length - 2;
  expect(lines("category", {})).toEqual(["c3=1", "c1=1", "c2=0", `=${rest}`]);
  expect(lines("category", {}, ts, [])).toEqual([]);
  expect(lines("tag", {})).toEqual(["keep=2", "work=1", `=${rest}`]);
  expect(lines("tag", { category: "c3" })).toEqual(["keep=1", "work=0", "=0"]);
  expect(lines("tag", { tag: "gone" })).toEqual(["gone=0", "keep=2", "work=1", `=${rest}`]);
  expect(ids({ tag: "keep" })).toEqual(["fast", "give"]);
  // A tag in several spellings is one, called by one of them.
  const spelled = ts.map((t) => (t.ref.id === "give" ? { ...t, tags: ["KEEP", "Ünder"] } : t));
  expect(
    filterLines("tag", spelled, spelled, {}, sorted, "en").map((l) => `${l.key}=${l.count}`),
  ).toEqual(["keep=2", "ünder=1", "work=1", `=${rest}`]);
  expect(tagsOf(spelled, "en")).toEqual(["keep", "Ünder", "work"]);
  expect(
    itsTag(
      spelled.find((t) => t.ref.id === "give"),
      "Keep",
    ),
  ).toBe("KEEP");
  expect(ids({ tag: "", moves: "no" })).toEqual(["rest", "look"]);
  expect(ids({ category: "", tag: "keep" })).toEqual([]);
  expect(lines("tracker", { tracker: "gone.example" }, [])).toEqual([
    "fonts.example=0",
    "gone.example=0",
    "linux.example=0",
    "?=0",
  ]);
});

it("a folder is called by as much of its end as tells it from the others", () => {
  const all = ["/home/a/Torrents", "/home/b/Torrents", "C:\\x\\Films", "/"];
  expect([...folderNames(all).values()]).toEqual(["a › Torrents", "b › Torrents", "Films", "/"]);
  // One is another's end: the whole of both.
  expect([...folderNames(["/Films", "/Old/Films"]).values()]).toEqual(["/Films", "/Old/Films"]);
});

it("a torrent's magnet link names it by every hash and its trackers, and a private one has none", () => {
  const of = (more: object) =>
    ({ ...every[0], message: "Maps & moons", ...more }) as unknown as Torrent;
  const open = { url: "udp://one.example:1337/announce", tier: 0 };
  // Those whose address may hold a key of the person's own stay out.
  const keyed = [
    "https://t.example/a1b2c3d4e5f6a7b8c9d0/announce",
    "https://t.example/announce?passkey=1",
    "https://me:1@t.example/announce",
    "https://a1b2c3d4e5f6a7b8c9d0.t.example/announce",
    "https://t.example/a1b2c3d4e5f6/announce",
    "https://t.example/AbcdefghIjklmnopqrst/announce",
    "https://t.example/u;key=a1b2c3",
  ].map((url) => ({ url, tier: 0 }));
  const trackers = [open, ...keyed];
  const both = of({ hashes: { v1: "a1".repeat(20), v2: "b2".repeat(32) }, trackers });
  expect(magnetOf(both)).toBe(
    `magnet:?xt=urn:btih:${"a1".repeat(20)}&xt=urn:btmh:1220${"b2".repeat(32)}&dn=Maps%20%26%20moons&tr=udp%3A%2F%2Fone.example%3A1337%2Fannounce`,
  );
  expect(magnetOf(of({ private: true, trackers }))).toBeUndefined();
  // Plain ones stay, and its name is its own, not what the person calls it.
  const plain = [
    "http://[2001:470:1:189:0:1:2:3]:6969/announce",
    "https://xn--80aaa1cbgbm2ag4e.example/announce.php",
    "udp://torrent-tracker-2024.example:80",
  ].map((url) => ({ url, tier: 0 }));
  const named = magnetOf(of({ trackers: plain, message: "Mine", ownName: "Theirs" }))!;
  expect(named.match(/&tr=/g)).toHaveLength(3);
  expect(named).toContain("&dn=Theirs");
  // Nor is it known to be private before its files are known.
  const { size: _, ...unknown } = both;
  expect(magnetOf(unknown as Torrent)).not.toContain("&tr=");
});

it("those picked go somewhere in line together and keep their order", () => {
  const of = (id: string, more: object = {}) =>
    ({
      ...every[0],
      ref: { _tag: "torrent", id },
      state: "waiting",
      spec: {},
      finished: undefined,
      place: id,
      ...more,
    }) as unknown as Torrent;
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => of(id)) as [
    Torrent,
    Torrent,
    Torrent,
    Torrent,
  ];
  const runs = of("aa", { state: "downloading" });
  const shares = of("b1", { finished: ago(1) });
  const all = [d, shares, c, runs, b, a];
  expect(inLine(all).map((t) => t.ref.id)).toEqual(["a", "aa", "b", "b1", "c", "d"]);
  expect([...placesOf(all)]).toEqual([
    ["a", 1],
    ["b", 2],
    ["c", 3],
    ["d", 4],
    ["b1", 1],
  ]);
  // As the core does it, one after the other.
  const went = (ts: ReadonlyArray<Torrent>, to: "front" | "up" | "down" | "end") => {
    let line = ["a", "b", "c", "d"];
    for (const { ref } of movedInLine(ts, to, all)) {
      const at = line.indexOf(ref.id);
      const rest = line.filter((id) => id !== ref.id);
      const put = { front: 0, up: Math.max(0, at - 1), down: at + 1, end: rest.length }[to];
      line = rest.toSpliced(put, 0, ref.id);
    }
    return line.join("");
  };
  expect(went([c, b], "front")).toBe("bcad");
  expect(went([c, b], "end")).toBe("adbc");
  expect(went([c, d], "up")).toBe("acdb");
  expect(went([b, a], "down")).toBe("cabd");
  // Those at the edge already stay as they are.
  expect(went([a, b], "up")).toBe("abcd");
  expect(went([a, c], "up")).toBe("acbd");
  expect(went([d, c], "down")).toBe("abcd");
  // One that never waits, or is over, has no place.
  expect(
    movedInLine([of("x", { spec: { first: true } }), of("y", { state: "ended" })], "front", all),
  ).toEqual([]);
});

it("a torrent's file lies below its folder, as its computer writes a path, or is all there is", () => {
  const coming = { n: 0, name: "Music/first.flac", size: 1, priority: "normal" } as const;
  const file = { ...coming, there: true } as const;
  const of = (lies: object | undefined) => ({ ...every[0], lies }) as unknown as Torrent;
  expect(pathOf(of({ at: "/Users/me/Lab" }), file)).toBe("/Users/me/Lab/Music/first.flac");
  expect(pathOf(of({ at: "D:\\Torrents\\Lab" }), file)).toBe(
    "D:\\Torrents\\Lab\\Music\\first.flac",
  );
  expect(pathOf(of({ at: "/Users/me/lab (2).iso", alone: true }), file)).toBe(
    "/Users/me/lab (2).iso",
  );
  expect(pathOf(of(undefined), file)).toBeUndefined();
  expect(pathOf(of({ at: "/a" }), coming)).toBeUndefined();
});

it("a graph of speeds ends at now on its right edge, under a round number", () => {
  expect([0, 99_000, 100_000, 120_000, 3_100_000, 9_000_000].map(topOf)).toEqual([
    100_000, 100_000, 100_000, 200_000, 5_000_000, 10_000_000,
  ]);
  expect(lineOf([], 5, 100)).toBeUndefined();
  // Three of five places: the first two stay empty.
  expect(lineOf([0, 50, 100], 5, 100)).toBe(`M${W / 2} ${H}L${(W * 3) / 4} ${H / 2}L${W} 0`);
  // Of more than fit, the last ones.
  expect(lineOf([7, 7, 0, 100], 2, 100)).toBe(`M0 ${H}L${W} 0`);
  expect(lineOf([100], 5, 100)).toBe(`M${W} 0h0.01`);
});
