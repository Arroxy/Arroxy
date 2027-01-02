// Torrents as clients see and write them (contract, `torrent`): what of the stored
// record and of what goes on now makes one state, and which call each edit is.

import { isIPv4, isIPv6 } from "node:net";
import * as path from "node:path";
import { Cause, Effect, Result } from "effect";
import type { SqlError as Sql } from "effect/sql";
import { type TorrentSharing, wordKey } from "@arroxy/contract/torrents";
import type { PeerNow, Swarm, SwarmFailed, TrackerNow } from "@arroxy/engine/swarm";
import { withoutTurns } from "@arroxy/engine/files";
import { readTorrent } from "@arroxy/engine/torrentFile";
import { readMagnet, trackerOf } from "@arroxy/engine/torrentLinks";
import type { By, Did, Offered, Owned, OwnedRecords } from "../owned.ts";
import { type Files, isOffline } from "../files.ts";
import type { Host } from "../host.ts";
import { givenName } from "../names.ts";
import type { TorrentLog } from "./log.ts";
import { pathIn } from "./places.ts";
import { type Micros, now as clockNow, rfc3339 } from "../time.ts";
import type { Categories } from "./categories.ts";
import {
  type Needs,
  NotTaken,
  type Now,
  type LinePlace,
  type OwnTuning,
  type SharingRule,
  type TorrentRecord,
  type Torrents,
} from "./torrents.ts";

type Obj = { readonly [k: string]: unknown };
type Sharing = (typeof TorrentSharing)["strict"]["Type"];
type Priority = "off" | "normal" | "high" | "top";

export const ruleOf = (v: Sharing): SharingRule => {
  switch (v._tag) {
    case "share_ever":
      return { _tag: "ever" };
    case "share_none":
      return { _tag: "none" };
    case "share_back":
      // With neither there would be no end to it, which is the other choice.
      return v.ratio === undefined && v.hours === undefined
        ? { _tag: "back", ratio: 1 }
        : {
            _tag: "back",
            ...(v.ratio === undefined ? {} : { ratio: v.ratio }),
            ...(v.hours === undefined ? {} : { hours: v.hours }),
          };
  }
};
export const sharingOf = ({ _tag, ...rest }: SharingRule): Obj => ({
  _tag: `share_${_tag}`,
  ...rest,
});

type Why = Needs["code"] | "terms";
/** One's state, and what it needs where it can't go on; `move` needs nothing of the rest. */
export const stateOf = (
  t: TorrentRecord,
  now: Now,
): {
  readonly state: string;
  readonly needs?: Partial<Omit<Needs, "code">> & { readonly code: Why };
} => {
  const needs = t.needs === undefined ? {} : { needs: t.needs };
  // Whatever holds its removal up, it is on its way out.
  if (t.leaving) return { state: "removing", ...needs };
  if (now._tag === "moving") return { state: "moving", ...needs };
  if (now._tag === "reading") return { state: "checking", ...needs };
  if (now._tag === "running" && now.reading?.doing === "reading")
    return { state: "checking", ...needs };
  // One that is paused isn't tried again, whatever held it up before.
  if (t.needs !== undefined && t.needs.of === undefined && now._tag !== "running") {
    if (t.needs.until === undefined) return { state: "needs_you", ...needs };
    if (!t.paused || t.stage === "ended") return { state: "retrying", ...needs };
  }
  if (t.stage === "choosing") return { state: "choosing", ...needs };
  if (t.paused && t.stage !== "ended") return { state: "paused", ...needs };
  if (now._tag === "terms") return { state: "needs_you", needs: { code: "terms" } };
  if (now._tag === "program")
    return { state: now.stopped ? "needs_you" : "retrying", needs: { code: "program" } };
  if (t.stage === "looking") return { state: "finding", ...needs };
  if (t.stage === "ended") return { state: "ended", ...needs };
  if (now._tag !== "running") return { state: "waiting", ...needs };
  return { state: t.stage === "finished" ? "sharing" : "downloading", ...needs };
};

const when = (key: string, value: unknown): Obj =>
  value === undefined || value === false || (Array.isArray(value) && value.length === 0)
    ? {}
    : { [key]: value };

/** A stranger's words on one line, without marks that turn their direction; a break is a space. */
const inLine = (text: string): string => withoutTurns(text.replace(/[\s\p{Cc}]+/gu, " ")).trim();

/** Its name as it is shown: a stranger's, so without marks that turn it, and never nothing. */
const ownNameOf = (t: TorrentRecord): string => {
  const name = withoutTurns(t.name);
  return name.trim() === "" ? (t.hashes.v1 ?? t.hashes.v2 ?? t.id) : name;
};
/** What it is called here: as the person named it, else by its own name. */
const nameOf = (t: TorrentRecord): string => t.tuning.name ?? ownNameOf(t);

const at = (us: number | undefined) => (us === undefined ? undefined : rfc3339(us));

// The name of the first tracker's server: the rest of its address may hold a key of the person's own.
const serverOf = ([first]: TorrentRecord["trackers"]): string | undefined => {
  if (first === undefined || !URL.canParse(first.url)) return undefined;
  return inLine(new URL(first.url).hostname) || undefined;
};
const fieldsOf = (t: TorrentRecord, now: Now, wanted: number | undefined): Obj => {
  const { state, needs } = stateOf(t, now);
  const r = now._tag === "running" ? now.reading : undefined;
  const { name, down, up, connections, uploads } = t.tuning;
  const { inOrder, endsFirst, superSeed, dht, peerExchange } = t.tuning;
  return {
    spec: {
      ...when("name", name),
      ...when("sharing", t.rule && sharingOf(t.rule)),
      ...when("down", down),
      ...when("up", up),
      ...when("connections", connections),
      ...when("uploads", uploads),
      ...when("inOrder", inOrder),
      ...when("endsFirst", endsFirst),
      ...when("first", t.first),
      ...when("superSeed", superSeed),
      ...(dht === false ? { dht } : {}),
      ...(peerExchange === false ? { peerExchange } : {}),
    },
    state,
    ...when("ownName", name === undefined ? undefined : ownNameOf(t)),
    ...(needs === undefined
      ? {}
      : {
          needs: {
            code: needs.code,
            ...when("path", needs.path),
            ...when("bytes", needs.bytes),
            ...when("files", needs.files?.length),
            ...when("until", at(needs.until)),
            ...when("of", needs.of),
          },
        }),
    ...when("glance", t.glance),
    ...when(
      "category",
      t.category && {
        id: t.category.id,
        name: t.category.name,
        ...when("sharing", t.category.rule && sharingOf(t.category.rule)),
      },
    ),
    ...when("tags", t.tags),
    folder: t.folder,
    ...when("movingTo", t.moving),
    ...when("size", t.size),
    ...when("wanted", wanted === t.size ? undefined : wanted),
    done: r === undefined || r.doing === "reading" ? t.done : r.done,
    place: t.place,
    received: t.received,
    sent: t.sent,
    added: rfc3339(t.added),
    ...when("finished", at(t.finished)),
    ...when("ended", t.ended && { at: rfc3339(t.ended.at), why: t.ended.why }),
    ...when("sharedFor", t.shared > 0 ? Math.round(t.shared) : undefined),
    ...when("activeFor", t.active + t.shared > 0 ? Math.round(t.active + t.shared) : undefined),
    ...when("fileCount", t.about.files),
    ...when("pieces", t.about.pieces),
    ...when(
      "now",
      r && {
        down: Math.round(r.down),
        up: Math.round(r.up),
        seeds: r.seeds,
        peers: r.peers,
        ...when("seedsInAll", r.seedsInAll),
        ...when("peersInAll", r.peersInAll),
        ...when("copies", r.copies),
        ...when("trackersFail", now._tag === "running" ? now.trackersFail : undefined),
      },
    ),
    ...when(
      "through",
      now._tag === "reading" ? now.done : now._tag === "moving" ? now.copied : undefined,
    ),
    hashes: t.hashes,
    ...when("private", t.about.private),
    ...when("tracker", serverOf(t.trackers)),
    ...when("comment", t.about.comment && inLine(t.about.comment)),
    ...when("madeBy", t.about.madeBy && inLine(t.about.madeBy)),
    ...when("madeAt", at(t.about.madeAt === undefined ? undefined : t.about.madeAt * 1000)),
  };
};

// Whether it is connected to others, or looks for some.
const isOnline = (now: Now) =>
  now._tag === "running" && (now.reading?.doing === "fetching" || now.reading?.doing === "sharing");
// `address:port`, an address of version 6 in brackets.
const isPeer = (text: string) => {
  const [, six, four, port] = /^(?:\[([^\]]+)\]|([\d.]+)):(\d{1,5})$/.exec(text.trim()) ?? [];
  return (six === undefined ? isIPv4(four ?? "") : isIPv6(six)) && +port! > 0 && +port! < 65536;
};

const offers = (t: TorrentRecord, now: Now): ReadonlyArray<Offered> => {
  const { state, needs } = stateOf(t, now);
  // Again, as it was said before.
  if (state === "removing") return needs === undefined ? [] : [{ code: "remove" }];
  const remove: Offered = { code: "remove_torrent" };
  const act = (code: Offered["code"], patch: Obj): Offered => ({ code, patch });
  const mends = needs?.code === "gone" || needs?.code === "changed";
  const files = (code: Offered["code"], how: string): Offered => ({
    code,
    remove: { files: how },
    confirm: true,
  });
  const reading = now._tag === "running" ? now.reading : undefined;
  const has =
    t.stage === "finished" || t.stage === "ended" || t.done > 0 || (reading?.done ?? 0) > 0;
  const known = t.stage !== "looking" && t.stage !== "choosing" && !t.glance;
  return [
    ...(t.moving === undefined ? [] : [act("leave_in_place", { folder: t.folder })]),
    ...(mends ? [act("mend_torrent", { mend: true })] : []),
    ...(t.glance || state === "choosing" || t.stage === "ended"
      ? []
      : t.paused || (state === "needs_you" && !mends && needs?.code !== "terms")
        ? [act("resume", { want: "go" })]
        : [act("pause", { want: "pause" })]),
    ...(now._tag === "in_line" ? [act("start_now", { first: true })] : []),
    ...(t.stage === "finished" ? [act("stop_sharing", { share: "stop" })] : []),
    ...(t.stage === "ended" ? [act("share_again", { share: "again" })] : []),
    ...(isOnline(now) ? [act("ask_for_peers", { askAgain: true })] : []),
    ...(known && state !== "checking" && state !== "moving"
      ? [act("check_files", { check: true })]
      : []),
    // One that waits for a pick gets its folder with that.
    ...(t.glance || t.stage === "choosing"
      ? []
      : [
          {
            ...act("move_files", { folder: t.moving ?? t.folder }),
            slots: [{ at: ["folder"], need: "folder" }],
          },
        ]),
    ...(known
      ? [
          {
            ...act("save_torrent_file", { saveTo: t.folder }),
            slots: [{ at: ["saveTo"], need: "folder" as const }],
            persons: true as const,
          },
        ]
      : []),
    remove,
    ...(!known || !has
      ? []
      : [
          files("trash_torrent", "trash"),
          ...(needs?.code === "no_trash"
            ? [{ ...files("delete_torrent", "for_good"), persons: true as const }]
            : []),
        ]),
  ];
};

type Live = {
  readonly at: Micros;
  readonly trackers: ReadonlyArray<TrackerNow>;
};
const trackersOf = (t: TorrentRecord, live: Live | undefined): ReadonlyArray<Obj> =>
  t.trackers.map(({ url, tier }) => {
    const is = live?.trackers.find((x) => x.url === url);
    return {
      url,
      tier,
      ...when("is", is?.is),
      ...when("says", is?.says && inLine(is.says)),
      ...when("seeds", is?.seeds),
      ...when("peers", is?.peers),
      ...when("downloads", is?.downloads),
      ...when("next", is?.next === undefined ? undefined : rfc3339(live!.at + is.next * 1_000_000)),
    };
  });
const peerOf = ({ came, encrypted, down, up, ...p }: PeerNow): Obj => ({
  ...p,
  app: inLine(p.app),
  down: Math.round(down),
  up: Math.round(up),
  ...when("came", came),
  ...when("encrypted", encrypted),
});

export const skipped = (code: "not_settable" | "not_found" | "person_only"): Did => ({
  _tag: "skipped",
  code,
  params: {},
});
export const sharingEnds = (count: number) => ({
  code: "sharing_ends" as const,
  params: { count },
});
export const refused = (why: NotTaken["why"] | "not_fetched" | "terms"): Did => ({
  _tag: "skipped",
  code: "no_torrent",
  params: { why },
});
// What an act fails of that nothing it was asked with could tell.
export const orRefused = (e: Effect.Effect<Did, unknown>) =>
  Effect.catchIf(
    e,
    (x): x is NotTaken => x instanceof NotTaken,
    (x) => Effect.succeed(refused(x.why)),
  );

export const makeTorrentRecords = (deps: {
  readonly torrents: Torrents;
  /** Where one goes that names no folder. */
  readonly folder: Effect.Effect<string, unknown>;
  /** A folder as a client names it, `~/…` too, as a path of this computer. */
  readonly folderAt: (folder: string) => Effect.Effect<string>;
  /** Whether nothing is saved in a folder (host.ts, `barred`). */
  readonly barred: (folder: string) => Effect.Effect<boolean>;
  /** A new file, never in place of one that is there. */
  readonly createNew: Files["createNew"];
  /** A file in its app, or shown in its folder (host.ts, `open`). */
  readonly open: Host["open"];
  /** What it did, the newest first (log.ts). */
  readonly log: TorrentLog["of"];
  /** Whether the drive of a folder isn't connected. */
  readonly isAway: (folder: string) => Effect.Effect<boolean>;
  readonly categories: Pick<Categories, "named">;
  /** Whether a torrent that gets another category goes to that one's folder. */
  readonly categoryMoves: Effect.Effect<boolean, unknown>;
  /** How one that is added begins, where the write says nothing else. */
  readonly added: Effect.Effect<
    { readonly paused: boolean; readonly front: boolean; readonly superSeed: boolean },
    unknown
  >;
  /** Whether nothing goes online yet for this kind of client, as nobody has read what Arroxy is for. */
  readonly termsUnread: (client: string) => Effect.Effect<boolean>;
}): OwnedRecords => {
  const { torrents } = deps;
  // What the program says of one that runs; nothing where it gives no answer soon.
  const liveOf = (id: string) => {
    const ask = <A>(none: A, of: (s: Swarm) => Effect.Effect<A, SwarmFailed>) =>
      torrents.ofRunning(id, none, of).pipe(
        Effect.timeout("2 seconds"),
        Effect.orElseSucceed(() => none),
      );
    return Effect.all(
      {
        at: clockNow,
        files: ask<ReadonlyArray<number>>([], (s) => s.files(id)),
        trackers: ask<ReadonlyArray<TrackerNow>>([], (s) => s.trackers(id)),
        pieces: ask(new Uint8Array(), (s) => s.pieces(id)),
        peers: ask<ReadonlyArray<PeerNow>>([], (s) => s.peers(id)),
      },
      { concurrency: "unbounded" },
    );
  };
  // What these fail of is the database, or a fault of Arroxy's.
  const sound = <A>(e: Effect.Effect<A, unknown>) => e as Effect.Effect<A, Sql.SqlError>;

  const add = (patch: Obj, by: By, dryRun: boolean): Effect.Effect<Did, unknown> =>
    Effect.gen(function* (): Effect.fn.Return<Did, unknown> {
      const { link, file } = patch as { readonly link?: string; readonly file?: string };
      const leaveOut = patch["leaveOut"] as ReadonlyArray<number> | undefined;
      if ((link === undefined) === (file === undefined)) return skipped("not_settable");
      // Nobody knows yet which files a link has.
      if (link !== undefined && leaveOut !== undefined) return skipped("not_settable");
      if (link !== undefined && readMagnet(link) === undefined)
        return refused(
          !/^https?:/i.test(link.trim())
            ? "not_a_torrent"
            : (yield* deps.termsUnread(by.client))
              ? "terms"
              : "not_fetched",
        );
      const bytes = file === undefined ? undefined : new Uint8Array(Buffer.from(file, "base64"));
      let priorities: ReadonlyArray<Priority> | undefined;
      if (bytes !== undefined) {
        const read = readTorrent(bytes);
        if (Result.isFailure(read)) return refused(read.failure.why);
        const { entries } = read.success.content;
        const out = new Set(leaveOut);
        if ([...out].some((n) => entries[n] === undefined)) return skipped("not_settable");
        if (entries.every((e, n) => e.link || out.has(n))) return refused("none_picked");
        if (out.size > 0) priorities = entries.map((_, n) => (out.has(n) ? "off" : "normal"));
      }
      const named = patch["category"] as string | undefined;
      const into = named === undefined ? undefined : yield* deps.categories.named(named);
      if (named !== undefined && into === undefined) return refused("no_category");
      const folder =
        patch["folder"] === undefined
          ? (into?.folder ?? (yield* deps.folder))
          : yield* deps.folderAt(String(patch["folder"]));
      if (yield* deps.barred(folder)) return refused("barred");
      if (dryRun) return { _tag: "changed", fields: [] };
      const sharing = patch["sharing"] as Sharing | undefined;
      const usual = yield* deps.added;
      // One that is only looked at is told the rest as it is taken.
      const isLook = patch["glance"] === true;
      const { id, joined } = yield* torrents.add({
        given: bytes === undefined ? { _tag: "link", link: link! } : { _tag: "file", bytes },
        folder,
        client: by.client,
        ...(patch["folder"] === undefined ? { unpicked: true } : {}),
        // One that is to ask looks for its files first, or there would be nothing to ask about.
        ...(patch["paused"] === true || (usual.paused && !isLook && patch["asks"] !== true)
          ? { paused: true }
          : {}),
        ...(patch["front"] === true || (usual.front && !isLook) ? { front: true } : {}),
        ...(usual.superSeed ? { tuning: { superSeed: true } } : {}),
        ...(patch["glance"] === true ? { glance: by.session } : {}),
        ...(patch["asks"] === true ? { asks: true } : {}),
        ...(patch["there"] === true ? { there: true } : {}),
        ...(priorities === undefined ? {} : { priorities }),
        ...(sharing === undefined ? {} : { rule: ruleOf(sharing) }),
        ...(into === undefined ? {} : { category: into.id }),
        ...(patch["tags"] === undefined ? {} : { tags: patch["tags"] as ReadonlyArray<string> }),
      });
      const created = { _tag: "torrent", id };
      return joined === "as_it_was"
        ? { _tag: "unchanged", created }
        : { _tag: "changed", fields: [], created };
    }).pipe(orRefused);

  const newName = (t: TorrentRecord, patch: Obj): string =>
    patch["name"] === null ? ownNameOf(t) : inLine(String(patch["name"]));
  // Whether a write asks for what one at this stage can't do, or for two things that
  // rule each other out: nothing of it is done then.
  const fits = (t: TorrentRecord, patch: Obj, files: number): boolean => {
    const is = (k: string, v: unknown = true) => patch[k] === v;
    const has = (k: string) => patch[k] !== undefined;
    const whole = t.stage === "finished" || t.stage === "ended";
    const known = t.stage !== "looking" && t.stage !== "choosing";
    const mends = is("mend");
    return (
      (is("take") ? !known : !has("there") && !t.glance) &&
      (!has("files") || files > 0) &&
      // Each by itself: with more in the same write the file could say what was before.
      ["saveTo", "openFile"].every(
        (k) => !has(k) || (known && Object.keys(patch).filter(has).length === 1),
      ) &&
      // One of marks alone, which are taken out, would be none.
      (typeof patch["name"] !== "string" || inLine(patch["name"]) !== "") &&
      (!is("renameFiles") ||
        (has("name") && known && !has("folder") && !has("category") && t.moving === undefined)) &&
      (!is("share", "stop") || (t.stage === "finished" && !has("files"))) &&
      (!is("share", "again") || (whole && !is("want", "pause"))) &&
      (!is("check") || (known && !mends)) &&
      ((!is("askAgain") && !has("addPeers")) ||
        (isOnline(torrents.now(t.id)) && !is("want", "pause"))) &&
      ((patch["addPeers"] ?? []) as ReadonlyArray<string>).every(isPeer) &&
      (!mends ||
        ((whole || ["gone", "changed", "another"].includes(t.needs?.code ?? "")) &&
          !has("share") &&
          !is("want", "pause"))) &&
      ((patch["trackers"] ?? []) as ReadonlyArray<{ readonly url: string }>).every(
        (x) => trackerOf(x.url) !== undefined,
      )
    );
  };
  // Its name is cut and cleaned before the ending comes, or a stranger's could leave another
  // one at the end; nor does it hide the file, as a dot at the start does.
  const savedName = (t: TorrentRecord, n: number) => {
    const ending = `${n < 2 ? "" : ` (${n})`}.torrent`;
    const own = ownNameOf(t).replace(/^[\s.]+/u, "");
    return `${givenName(own, { folder: true, max: 255 - ending.length })}${ending}`;
  };
  /** Writes its torrent file into a folder, beside whatever is there, and answers where. */
  const saveFile = (t: TorrentRecord, to: string) =>
    Effect.gen(function* () {
      const bytes = yield* torrents.torrentFile(t.id);
      if (bytes === undefined) return { why: "failed" } as const;
      const folder = yield* deps.folderAt(to);
      if (yield* deps.barred(folder)) return { why: "failed" } as const;
      for (let n = 1; n < 1000; n++) {
        const file = path.join(folder, savedName(t, n));
        const made = yield* deps.createNew(file, bytes);
        if (made === "made") return { path: file };
        if (made === "too_long") return { why: "path_too_long" } as const;
      }
      return { why: "failed" } as const;
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.succeed({
              why: isOffline(Cause.squash(cause)) ? ("offline" as const) : ("failed" as const),
            }),
      ),
    );
  /** One of its files in its app, by the rules of Open: what may run is only shown in its folder. */
  const openFile = (t: TorrentRecord, n: number, by: By, dryRun: boolean) =>
    Effect.gen(function* (): Effect.fn.Return<Did, unknown> {
      const not = (why: string) => ({ code: "not_opened" as const, params: { why } });
      const refusal = (why: string): Did => ({ _tag: "skipped", ...not(why) });
      if (!by.here) return refusal("not_here");
      const [f, at] = [(yield* torrents.files(t.id))[n], yield* torrents.at(t.id)];
      if (f === undefined || at === undefined) return skipped("not_settable");
      // Of one that runs, the program knows better than the last note of it.
      const live = f.whole ? undefined : yield* liveOf(t.id);
      if (!f.whole && (!f.made || (live?.files[n] ?? 0) < f.size)) return refusal("not_done");
      // An app that is careful with what strangers send goes by the mark.
      if (!f.whole && !dryRun) yield* torrents.mark(t.id, n);
      const opened = yield* deps.open(pathIn(at, f), dryRun);
      if (opened === "opened" || opened === "asked")
        return { _tag: "changed", fields: ["openFile"] };
      return opened === "shown" || opened === "no_app"
        ? { _tag: "unchanged", left: [not(opened)] }
        : refusal(
            opened !== "missing" ? opened : (yield* deps.isAway(t.folder)) ? "offline" : "no_file",
          );
    });
  const edit = (id: string, patch: Obj, by: By, dryRun: boolean): Effect.Effect<Did, unknown> =>
    Effect.gen(function* (): Effect.fn.Return<Did, unknown> {
      const t = yield* torrents.get(id);
      if (t === undefined || t.leaving) return skipped("not_found");
      const has = (k: string) => patch[k] !== undefined;
      const fields = Object.keys(patch).filter(has);
      if (fields.length === 0) return { _tag: "unchanged" };
      if (has("glance")) {
        if (fields.length > 1) return skipped("not_settable");
        if (!t.glance) return { _tag: "unchanged" };
        if (!dryRun) yield* torrents.lookedAt(id, by.session);
        return { _tag: "changed", fields };
      }
      const files = patch["files"] as
        | ReadonlyArray<{ readonly n: number; readonly priority: Priority }>
        | undefined;
      const listed = files === undefined ? [] : yield* torrents.files(id);
      // One that isn't in it: nothing of the write is done.
      if (files?.some((f) => listed[f.n] === undefined) === true) return skipped("not_settable");
      if (!fits(t, patch, listed.length)) return skipped("not_settable");
      const picked = new Map(files?.map((f) => [f.n, f.priority]));
      const priorities = listed.map((f) => picked.get(f.n) ?? f.priority);
      if (files !== undefined && listed.every((f, n) => f.link || priorities[n] === "off"))
        return refused("none_picked");
      const named = patch["category"] as string | null | undefined;
      const into = typeof named === "string" ? yield* deps.categories.named(named) : undefined;
      if (typeof named === "string" && into === undefined) return refused("no_category");
      const category = named === undefined ? undefined : (into?.id ?? null);
      // One that is taken goes where its category says, unless a folder was picked as it was
      // looked at; one that gets another later only where the person had that set.
      const categoryFolder = Effect.gen(function* () {
        if (category === undefined) return undefined;
        if (patch["take"] !== true)
          return into?.folder !== undefined &&
            into.id !== t.category?.id &&
            (yield* deps.categoryMoves)
            ? into.folder
            : undefined;
        const usual = yield* deps.folder;
        const isPicked = t.folder !== usual && t.folder !== t.category?.folder;
        return isPicked ? undefined : (into?.folder ?? usual);
      });
      const folder = has("folder")
        ? yield* deps.folderAt(String(patch["folder"]))
        : yield* categoryFolder;
      if (folder !== undefined && folder !== t.folder && (yield* deps.barred(folder)))
        return refused("barred");
      // What is asked of its sharing may end it at once.
      const ends =
        patch["sharing"] === undefined && category === undefined
          ? 0
          : yield* torrents.ending((x, all) => {
              if (x.id !== id) return x.rule ?? x.category?.rule ?? all;
              const asked = patch["sharing"] as Sharing | null | undefined;
              const had = x.lent === true && into !== undefined ? undefined : x.rule;
              const own = asked === undefined ? had : asked === null ? undefined : ruleOf(asked);
              return own ?? (category === undefined ? x.category?.rule : into?.rule) ?? all;
            });
      const said = ends > 0 ? { notices: [sharingEnds(ends)] } : {};
      if (patch["renameFiles"] === true) {
        const o = { agent: by.agent, dry: true };
        const did = yield* torrents.renameFiles(id, newName(t, patch), o);
        if (did !== "asked") return skipped(did === "kind" ? "person_only" : "not_settable");
      }
      if (dryRun && has("openFile")) return yield* openFile(t, Number(patch["openFile"]), by, true);
      if (dryRun) return { _tag: "changed", fields, ...said };
      if (has("openFile")) return yield* openFile(t, Number(patch["openFile"]), by, false);
      if (has("saveTo")) {
        const saved = yield* saveFile(t, String(patch["saveTo"]));
        return "why" in saved
          ? { _tag: "skipped", code: "not_saved", params: saved }
          : { _tag: "changed", fields, notices: [{ code: "file_saved", params: saved }] };
      }

      // First what can still be refused, as where no name fits the folder; the rest can't.
      if (patch["take"] === true) {
        const there = yield* torrents.take(id, {
          client: by.client,
          ...(folder === undefined ? {} : { folder }),
          ...(files === undefined ? {} : { priorities }),
          ...(patch["there"] === true ? { there: true } : {}),
          paused: has("want") ? patch["want"] === "pause" : t.paused,
        });
        if (!there) return skipped("not_found");
      } else {
        if (folder !== undefined) yield* torrents.move(id, folder);
        if (patch["renameFiles"] === true) {
          const did = yield* torrents.renameFiles(id, newName(t, patch), { agent: by.agent });
          if (did !== "asked") return skipped("not_settable");
        }
        if (picked.size > 0) yield* torrents.prefer(id, [...picked]);
      }
      // Its own way of sharing is set before its category changes, and taken off after: a
      // third that held between the two could end it.
      const inCategory =
        category === undefined ? Effect.void : torrents.categorise(id, category ?? undefined);
      if (patch["sharing"] === null) yield* inCategory;
      const tuned = [
        "name",
        "down",
        "up",
        "connections",
        "uploads",
        "inOrder",
        "endsFirst",
        "superSeed",
        "dht",
        "peerExchange",
      ].filter(has);
      const sharing = patch["sharing"] as Sharing | null | undefined;
      const rule = sharing === undefined || sharing === null ? undefined : ruleOf(sharing);
      if (tuned.length > 0 || sharing !== undefined) {
        const own: Record<string, unknown> = { ...t.tuning };
        for (const k of tuned)
          if (patch[k] === null) delete own[k];
          else own[k] = k === "name" ? inLine(String(patch[k])) : patch[k];
        yield* torrents.tune(
          id,
          own as OwnTuning,
          sharing === undefined ? undefined : rule === undefined ? {} : { own: rule },
        );
      }
      if (patch["sharing"] !== null) yield* inCategory;
      if (has("addTags") || has("removeTags"))
        yield* torrents.tag(id, {
          add: (patch["addTags"] ?? []) as ReadonlyArray<string>,
          remove: (patch["removeTags"] ?? []) as ReadonlyArray<string>,
        });
      if (has("first")) yield* torrents.putFirst(id, patch["first"] === true);
      if (has("trackers")) yield* torrents.setTrackers(id, patch["trackers"] as never);
      // No answer of the program's is no fault of the rest.
      if (has("addPeers"))
        yield* Effect.ignore(
          torrents.ofRunning(id, undefined, (s) =>
            s.addPeers(
              id,
              (patch["addPeers"] as ReadonlyArray<string>).map((p) => p.trim()),
            ),
          ),
        );
      if (patch["askAgain"] === true)
        yield* Effect.ignore(torrents.ofRunning(id, undefined, (s) => s.askAgain(id)));
      if (has("line")) yield* torrents.reorder(id, patch["line"] as LinePlace);
      if (patch["share"] === "stop") yield* torrents.stopSharing([id]);
      // By the rule that comes with it, else for as long as the person likes: by the one
      // it had it would end at once.
      if (patch["share"] === "again") yield* torrents.shareAgain(id, sharing ? rule : undefined);
      if (patch["mend"] === true) yield* torrents.downloadAgain(id);
      if (patch["check"] === true) yield* torrents.check(id);
      if (patch["take"] !== true) {
        if (patch["want"] === "pause") yield* torrents.pause([id]);
        if (patch["want"] === "go") yield* torrents.resume([id]);
      }
      return { _tag: "changed", fields, ...said };
    }).pipe(orRefused);

  return {
    keyOf: (ref) => String(ref["id"]),
    refOf: (id) => ({ _tag: "torrent", id }),
    record: (id, whole) =>
      sound(
        Effect.gen(function* (): Effect.fn.Return<Owned | undefined, unknown> {
          const t = yield* torrents.get(id);
          if (t === undefined) return undefined;
          const now = torrents.now(id);
          const files = whole ? yield* torrents.files(id) : [];
          const at = whole ? yield* torrents.at(id) : undefined;
          const live = whole && isOnline(now) ? yield* liveOf(id) : undefined;
          return {
            message: nameOf(t),
            fields: {
              ...fieldsOf(t, now, yield* torrents.wanted(id)),
              ...when(
                "lies",
                at !== undefined &&
                  files.some((f) => f.made) && { at, ...when("alone", files[0]!.name === "") },
              ),
              ...when(
                "files",
                files.map((f) => ({
                  n: f.n,
                  name: f.name === "" ? ownNameOf(t) : withoutTurns(f.name),
                  ...when("there", f.made),
                  size: f.size,
                  priority: f.priority,
                  ...when("whole", f.whole),
                  ...when("done", live?.files[f.n]),
                })),
              ),
              ...when("trackers", whole ? trackersOf(t, live) : undefined),
              ...when(
                "pieces",
                t.about.pieces && {
                  ...t.about.pieces,
                  ...when("have", live && Buffer.from(live.pieces).toString("base64")),
                },
              ),
              ...when("connected", live?.peers.map(peerOf)),
              ...when(
                "log",
                whole
                  ? (yield* deps.log(id)).map((l) => ({
                      at: rfc3339(l.at),
                      state: l.state,
                      ...when("need", l.need),
                    }))
                  : undefined,
              ),
              ...when("speeds", whole ? yield* torrents.speeds(id) : undefined),
              ...when("webSeeds", whole ? t.webSeeds : undefined),
            },
            // Addresses that may hold a key of the person's own, and other people's; and a
            // graph's hundreds of numbers, which tell an agent nothing `now` doesn't.
            persons: ["tracker", "trackers", "webSeeds", "connected", "speeds"],
            passing: [
              "needs.until",
              "done",
              "received",
              "sent",
              "sharedFor",
              "activeFor",
              "now",
              "through",
            ],
            actions: offers(t, now),
          };
        }),
      ),
    keys: (where) =>
      sound(
        Effect.map(torrents.list, (all) => {
          const ids = where["ids"] as ReadonlyArray<string> | undefined;
          const states = where["state"] as ReadonlyArray<string> | undefined;
          const categories = where["category"] as ReadonlyArray<string> | undefined;
          const tags = (where["tag"] as ReadonlyArray<string> | undefined)?.map(wordKey);
          return all
            .filter(
              (t) =>
                (ids === undefined || ids.includes(t.id)) &&
                (states === undefined || states.includes(stateOf(t, torrents.now(t.id)).state)) &&
                (categories === undefined ||
                  (t.category !== undefined &&
                    (categories.includes(t.category.id) ||
                      categories.some((c) => wordKey(c) === wordKey(t.category!.name))))) &&
                (tags === undefined || t.tags.some((x) => tags.includes(wordKey(x)))),
            )
            .map((t) => t.id);
        }),
      ),
    write: (id, patch, by, dryRun) =>
      sound(
        id === undefined
          ? add(patch, by, dryRun)
          : // The whole list is written, and an agent isn't shown the one there is.
            // Nor is it given one in a file.  What strangers sent opens by a person's hand alone.
            by.agent && ["trackers", "saveTo", "openFile"].some((k) => patch[k] !== undefined)
            ? Effect.succeed(skipped("person_only"))
            : edit(id, patch, by, dryRun),
      ),
    remove: (id, by, dryRun, asked) =>
      sound(
        Effect.gen(function* (): Effect.fn.Return<Did, unknown> {
          const files = asked?.["files"] as "keep" | "trash" | "for_good" | undefined;
          // What can't be taken back is the person's own word.
          if (files === "for_good" && by.agent) return skipped("person_only");
          if (!dryRun) yield* torrents.remove([id], files);
          return { _tag: "removed" };
        }),
      ),
    sessionClosed: (session) => sound(torrents.sessionClosed(session)),
  };
};
