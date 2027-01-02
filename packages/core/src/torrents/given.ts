// Torrents among what a call gives: a magnet link, or the web address of a torrent
// file, which is fetched here, before any write, as a site may take half a minute.

import { Effect, Fiber, Result } from "effect";
import { readTorrent } from "@arroxy/engine/torrentFile";
import { readMagnet } from "@arroxy/engine/torrentLinks";

type Obj = { readonly [k: string]: unknown };
/**
 * What a web address gives: `nothing` where no answer came whole, `terms` where who
 * asks has still to read what Arroxy is for (terms.ts), when no site is asked.
 */
export type FetchTorrent = (url: string) => Effect.Effect<Uint8Array | "nothing" | "terms">;

// For all the addresses of one call together: those past it give nothing.
const LONGEST = "60 seconds";
const LARGEST = 64 * 1024 * 1024;

export const isMagnet = (url: unknown): boolean =>
  typeof url === "string" && readMagnet(url) !== undefined;
const isWeb = (url: unknown): url is string =>
  typeof url === "string" && /^https?:\/\//i.test(url.trim());
/** Whether an address says it is a torrent file's; any other is a page's or another file's, as far as anybody can tell unasked. */
export const namesTorrentFile = (url: unknown): boolean =>
  isWeb(url) && /^[^?#]*\.torrent(?:[?#]|$)/i.test(url.trim());

interface TorrentGot {
  readonly file: string; // base64
  readonly magnet: string;
}
// Fetches for one call.  `other`: what came is no torrent file.
const fetcher = (fetch: FetchTorrent) =>
  Effect.gen(function* () {
    const over = yield* Effect.forkScoped(Effect.sleep(LONGEST));
    let taken = 0;
    return (url: string): Effect.Effect<TorrentGot | "nothing" | "terms" | "other"> =>
      Effect.suspend(() => {
        if (taken >= LARGEST || over.pollUnsafe() !== undefined) return Effect.succeed("nothing");
        return Effect.raceFirst(
          fetch(url.trim()),
          Effect.as(Fiber.join(over), "nothing" as const),
        ).pipe(
          Effect.map((bytes) => {
            if (typeof bytes === "string") return bytes;
            taken += bytes.length;
            const read = readTorrent(bytes);
            if (Result.isFailure(read)) return "other";
            const { v1, v2 } = read.success.content.hashes;
            return {
              file: Buffer.from(bytes).toString("base64"),
              magnet: `magnet:?xt=urn:${v1 === undefined ? `btmh:1220${v2}` : `btih:${v1}`}`,
            };
          }),
        );
      });
  });

/**
 * What an add makes of an input that is a torrent: `patch` adds it (contract,
 * `TorrentAdd`), or `why` it is left out (`ignored`).  `link` names it, which no
 * downloader takes.
 */
export type Given = { readonly link: string } & (
  | { readonly patch: Obj }
  | { readonly why: "torrent_later" | "torrent_not_fetched" | "torrent_terms" }
);
const WHY = { nothing: "torrent_not_fetched", terms: "torrent_terms" } as const;
// Names no torrent, so nothing takes it for one.
const LEFT_OUT = "magnet:?";

/**
 * Which of an add's inputs are torrents, by their place.  An address that brings
 * something else stays a link like any other.  `later`: the add has a start time,
 * which torrents don't know, so none is fetched.
 */
export const torrentsAmong = (
  inputs: ReadonlyArray<Obj>,
  fetch: FetchTorrent,
  later: boolean,
): Effect.Effect<ReadonlyMap<number, Given>> =>
  Effect.gen(function* () {
    const get = yield* fetcher(fetch);
    const found = yield* Effect.forEach(
      inputs,
      ({ _tag, url }, i): Effect.Effect<ReadonlyArray<readonly [number, Given]>> => {
        const link = String(url);
        if (_tag !== "link" || !(isMagnet(link) || namesTorrentFile(link)))
          return Effect.succeed([]);
        if (later) return Effect.succeed([[i, { link: LEFT_OUT, why: "torrent_later" }]]);
        if (isMagnet(link)) return Effect.succeed([[i, { link, patch: { link } }]]);
        return Effect.map(get(link), (got) =>
          got === "other"
            ? []
            : typeof got === "string"
              ? [[i, { link: LEFT_OUT, why: WHY[got] }]]
              : [[i, { link: got.magnet, patch: { file: got.file } }]],
        );
      },
      { concurrency: 4 },
    );
    return new Map(found.flat());
  }).pipe(Effect.scoped);

/** An edit's batch, with the torrent file itself for each new torrent given by a web address that has one. */
export const withTorrentFiles = <A>(batch: ReadonlyArray<A>, fetch: FetchTorrent) =>
  Effect.gen(function* () {
    const get = yield* fetcher(fetch);
    return yield* Effect.forEach(
      batch,
      (item) => {
        const { ref, patch } = item as { readonly ref: Obj; readonly patch?: Obj };
        const { link, ...rest } = patch ?? {};
        if (ref["_tag"] !== "torrent" || ref["id"] !== undefined || !isWeb(link))
          return Effect.succeed(item);
        return Effect.map(get(link), (got): A =>
          typeof got === "string" ? item : { ...item, patch: { ...rest, file: got.file } },
        );
      },
      { concurrency: 4 },
    );
  }).pipe(Effect.scoped);
