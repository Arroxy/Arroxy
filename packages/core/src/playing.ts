// A session's playback of a watch look-up's item (ARCHITECTURE.md, Site
// pages, "Playback"): Sites plays the picked formats of the task's offer,
// the playback server serves them, and a read the site refuses as expired
// has the task probe again and plays on from the new offer under the same
// id.  This module owns no state a restart keeps: a playback ends with its
// session, its task, or the daemon.

import * as path from "node:path";
import type { Playable } from "@arroxy/engine/downloader";
import type { DownloaderError, Fetched, Offer, Pick } from "@arroxy/engine/values";
import { Deferred, Effect } from "effect";
import { dataFolderFiles as files } from "./files.ts";
import { captionText } from "./media-outputs.ts";
import type { StepRef } from "./model.ts";
import { type Named, playPicks } from "./play-picks.ts";
import type { Playback } from "./playback.ts";
import type { FetchData, OwnEnded, SiteEnded, Started } from "./sites.ts";
import type { Micros } from "./time.ts";

/** What `play` answers (contract `PlaybackPaths`). */
export interface PlaybackPaths {
  readonly manifest?: string;
  readonly media?: string;
  readonly duration: number; // ms; 0 for a live stream
  readonly live?: true; // a live stream, its manifest moving as it goes on
  readonly pictures?: ReadonlyArray<Named>;
  readonly captions: ReadonlyArray<{
    readonly language: string;
    readonly label: string;
    readonly path: string;
  }>;
}

/** How soon a playback may probe its item again. */
export const REPROBE_EVERY: Micros = 15_000_000;
/**
 * How soon a session may play the same task again: each start reads indexes
 * from the site outside the site's own limits, so one session can't restart
 * the same playback in a loop.
 */
export const OPEN_EVERY: Micros = 2_000_000;
/** How long a playback waits for its formats before it gives up. */
const READY_WITHIN = "60 seconds";
/** How long a caption fetch may take. */
const CAPTION_WITHIN = "60 seconds";
/** How long a playback waits for the probe that renews its data. */
const REPROBE_WITHIN = "30 seconds";

/** What Tasks says of a task a session may play. */
export interface PlayTask {
  readonly task: string;
  readonly epoch: number;
  readonly site: string;
  readonly fetchData: FetchData;
  readonly offer: Offer;
}

export interface PlayingDeps {
  readonly sites: {
    readonly play: (
      step: StepRef,
      site: string,
      fetchData: FetchData,
      picks: ReadonlyArray<Pick>,
      ready: (ps: ReadonlyArray<Playable>) => Effect.Effect<void>,
      onEnd: (e: SiteEnded<never>) => Effect.Effect<void>,
    ) => Effect.Effect<Started>;
    readonly stop: (step: StepRef) => Effect.Effect<void>;
    readonly forget: (fetchData: FetchData) => Effect.Effect<void>;
    readonly plays: (fetchData: FetchData) => boolean;
  };
  readonly playback: Playback;
  // A caption's WebVTT, fetched on the route when a player turns it on
  // (`captionFetcher`).
  readonly caption: (
    t: PlayTask,
    step: StepRef,
    pick: Pick,
  ) => Effect.Effect<string, DownloaderError>;
  readonly now: Effect.Effect<Micros>;
  readonly tasks: {
    // The task, when it is a watch look-up the session holds, its item
    // looked up.
    readonly of: (task: string, session: string) => Effect.Effect<PlayTask | undefined>;
    // Clears the task's offer and probes it again.
    readonly reprobe: (task: string) => Effect.Effect<void>;
    // The task's offer once the probe `reprobe` asked for has landed.
    readonly awaitNew: (task: string, session: string) => Effect.Effect<PlayTask | undefined>;
  };
}

/**
 * Why a session can't play a task: it holds no look-up of it that is still
 * quiet (`not_held`), none of the offer's formats plays here (`no_format`),
 * its playback's step ended as it opened (`not_ready`), or it asked a moment
 * ago (`too_soon`).
 */
export type PlayRefusal = "not_held" | "no_format" | "not_ready" | "too_soon";

export type Opened =
  | { readonly _tag: "opened"; readonly paths: PlaybackPaths }
  | { readonly _tag: "refused"; readonly why: PlayRefusal };

interface Running {
  id: string;
  readonly session: string;
  readonly task: string;
  readonly step: () => StepRef;
  readonly cancel: AbortController;
  // The caption fetches it started, which end with it.
  readonly captions: Set<StepRef>;
}

const unavailable = (code: string): DownloaderError => ({
  _tag: "engine_error",
  code,
  class: { _tag: "downloader", why: "unreadable" },
});

/**
 * What a playback plays of the formats the engine gave.  A ladder plays those
 * it indexed, since a manifest can't hold a file with no index beside them; a
 * ladder left with no picture or no sound plays nothing.  A lone format, the
 * muxed file, plays as it is.  A list of HLS formats plays when the engine
 * gave each as a list; files and lists are never mixed.
 */
export const usable = (
  ps: ReadonlyArray<Playable>,
  as: "files" | "lists" = "files",
): ReadonlyArray<Playable> | undefined => {
  if (as === "lists") return ps.length > 0 && ps.every((p) => p._tag === "list") ? ps : undefined;
  const files = ps.filter((p) => p._tag === "file");
  if (files.length !== ps.length) return undefined;
  if (files.length <= 1) return files;
  const indexed = files.filter((p) => p.index._tag === "pieces");
  return indexed.some((p) => p.mime.startsWith("video/")) &&
    indexed.some((p) => p.mime.startsWith("audio/"))
    ? indexed
    : undefined;
};

export const makePlaying = (deps: PlayingDeps) => {
  const running = new Map<string, Running>();
  let counter = 0;

  const stopRun = (r: Running) =>
    Effect.suspend(() => {
      running.delete(r.id);
      r.cancel.abort();
      deps.playback.end(r.id);
      return Effect.andThen(
        deps.sites.stop(r.step()),
        Effect.forEach([...r.captions], (c) => deps.sites.stop(c), { discard: true }),
      );
    });

  // One run of Sites' play step: the playables it hands over; `stale` when
  // its data was past its time before it started; undefined when it never
  // gave any.
  const startStep = (
    step: StepRef,
    t: PlayTask,
    picks: ReadonlyArray<Pick>,
    ended: (e: SiteEnded<never>) => Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<ReadonlyArray<Playable>, "refused" | "stale">();
      const started = yield* deps.sites.play(
        step,
        t.site,
        t.fetchData,
        picks,
        (ps) => Effect.asVoid(Deferred.succeed(ready, ps)),
        (e) =>
          // Data past its time before the first formats came is `stale`,
          // the caller's to probe again; any other end stops the playback.
          Effect.flatMap(
            Deferred.fail(ready, e._tag === "reprobe" ? ("stale" as const) : ("refused" as const)),
            (first) => (first && e._tag === "reprobe" ? Effect.void : ended(e)),
          ),
      );
      if (started._tag !== "started") yield* Deferred.fail(ready, "refused" as const);
      return yield* Deferred.await(ready).pipe(
        Effect.timeout(READY_WITHIN),
        Effect.catch((e) => Effect.succeed(e === "stale" ? ("stale" as const) : undefined)),
      );
    });

  // Why the session couldn't play the task now, as `open` would refuse it,
  // which a dry run previews; `OPEN_EVERY` is left to the real call.
  const whyNot = (
    session: { readonly id: string },
    taskId: string,
  ): Effect.Effect<PlayRefusal | undefined> =>
    Effect.map(deps.tasks.of(taskId, session.id), (t) =>
      t === undefined
        ? "not_held"
        : deps.sites.plays(t.fetchData) && picksOf(playPicks(t.offer)) !== undefined
          ? undefined
          : "no_format",
    );

  const picksOf = (c: ReturnType<typeof playPicks>) =>
    c._tag === "ladder" || c._tag === "listed"
      ? c.picks
      : c._tag === "whole"
        ? [c.pick]
        : undefined;

  // When each session last played each task, for `OPEN_EVERY`.
  const lastOpen = new Map<string, Micros>();

  const open = (session: { readonly id: string }, taskId: string): Effect.Effect<Opened> =>
    Effect.gen(function* () {
      const t = yield* deps.tasks.of(taskId, session.id);
      if (t === undefined) return { _tag: "refused", why: "not_held" } as const;
      const chosen = playPicks(t.offer);
      const picks = picksOf(chosen);
      if (chosen._tag === "none" || picks === undefined || !deps.sites.plays(t.fetchData))
        return { _tag: "refused", why: "no_format" } as const;
      // Asking again at once is refused, and the playback it names plays on.
      const asked = yield* deps.now;
      for (const [k, at] of lastOpen) if (asked >= at + OPEN_EVERY) lastOpen.delete(k);
      const mine = `${session.id}\0${taskId}`;
      if (lastOpen.has(mine)) return { _tag: "refused", why: "too_soon" } as const;
      lastOpen.set(mine, asked);
      // A session that asks again plays afresh, as a reload does.
      yield* endWhere((r) => r.session === session.id && r.task === taskId);

      const shape = chosen._tag === "listed" ? "lists" : "files";
      const serial = ++counter;
      let current = t;
      let generation = 0;
      // The playback's own step, apart from the task's fetch.
      let step: StepRef = {
        task: t.task,
        epoch: t.epoch,
        kind: "fetch",
        on: `${serial}`,
        playing: true,
      };
      const run: Running = {
        id: "",
        session: session.id,
        task: taskId,
        step: () => step,
        cancel: new AbortController(),
        captions: new Set(),
      };
      const alive = () => !run.cancel.signal.aborted;
      const endedBy = (own: number) => (_e: SiteEnded<never>) =>
        Effect.suspend(() => (own === generation && alive() ? stopRun(run) : Effect.void));

      // Probes the item again and starts the next step from the new offer.
      const again = Effect.gen(function* () {
        yield* deps.sites.stop(step);
        yield* deps.sites.forget(current.fetchData);
        yield* deps.tasks.reprobe(taskId);
        const next = yield* deps.tasks.awaitNew(taskId, session.id).pipe(
          Effect.timeout(REPROBE_WITHIN),
          Effect.catch(() => Effect.succeed(undefined)),
        );
        if (next === undefined || !alive())
          return yield* Effect.fail(unavailable("reprobe_failed"));
        const nextChosen = playPicks(next.offer);
        const nextPicks = picksOf(nextChosen);
        if (
          nextPicks === undefined ||
          (nextChosen._tag === "listed") !== (chosen._tag === "listed")
        )
          return yield* Effect.fail(unavailable("reprobe_failed"));
        generation++;
        step = {
          task: next.task,
          epoch: next.epoch,
          kind: "fetch",
          on: `${serial}.${generation}`,
          playing: true,
        };
        const ps = yield* startStep(step, next, nextPicks, endedBy(generation));
        const indexed = ps === undefined || ps === "stale" ? undefined : usable(ps, shape);
        if (indexed === undefined || !alive()) {
          yield* deps.sites.stop(step);
          return yield* Effect.fail(unavailable("reprobe_failed"));
        }
        current = next;
        return indexed;
      });

      let lastAt = (yield* deps.now) - REPROBE_EVERY;
      // The formats, which a first request waits for: from the offer as it
      // stands, or, its data past its time, from a new probe.
      const first = Effect.gen(function* () {
        const ps = yield* startStep(step, t, picks, endedBy(0));
        if (ps === "stale") {
          lastAt = yield* deps.now;
          return yield* again;
        }
        const indexed = ps === undefined ? undefined : usable(ps, shape);
        if (indexed === undefined) return yield* Effect.fail(unavailable("play_not_ready"));
        return indexed;
      });
      const started = Effect.runPromise(Effect.result(first), { signal: run.cancel.signal }).catch(
        () => undefined,
      );
      const ready = Effect.promise(() => started).pipe(
        Effect.flatMap((r) =>
          r === undefined
            ? Effect.fail(unavailable("play_not_ready"))
            : r._tag === "Success"
              ? Effect.succeed(r.success)
              : Effect.fail(r.failure),
        ),
      );

      const refresh = Effect.gen(function* () {
        const at = yield* deps.now;
        if (at < lastAt + REPROBE_EVERY) return yield* Effect.fail(unavailable("reprobe_too_soon"));
        lastAt = at;
        return yield* again;
      });

      // Each caption is fetched once, when first asked for, from the offer
      // the playback stands on then; asked together, it is one fetch.
      const kept = new Map<string, string>();
      const fetching = new Map<string, Promise<string | undefined>>();
      const captions = chosen.captions.map((c) => ({
        id: c.part.replace(/^subtitle:/, ""),
        language: c.language,
        label: c.label,
        vtt: Effect.suspend(() => {
          const had = kept.get(c.part);
          if (had !== undefined) return Effect.succeed(had);
          let pending = fetching.get(c.part);
          if (pending === undefined) {
            const as: StepRef = {
              task: current.task,
              epoch: current.epoch,
              kind: "subtitles",
              on: `${serial}.${c.part}`,
              playing: true,
            };
            run.captions.add(as);
            pending = Effect.runPromise(
              Effect.result(deps.caption(current, as, { format: c.format, parts: [c.part] })),
            )
              .then((r) => (r._tag === "Success" ? r.success : undefined))
              .finally(() => fetching.delete(c.part));
            fetching.set(c.part, pending);
          }
          return Effect.promise(() => pending).pipe(
            Effect.flatMap((text) =>
              text === undefined
                ? Effect.fail(unavailable("caption_unavailable"))
                : Effect.as(
                    Effect.sync(() => void kept.set(c.part, text)),
                    text,
                  ),
            ),
          );
        }),
      }));
      const duration = t.offer.duration !== undefined ? t.offer.duration / 1000 : 0;
      const opened = deps.playback.open(session.id, {
        kind: chosen._tag === "listed" ? "hls" : "dash",
        ready,
        duration,
        captions,
        refresh,
        closed: Effect.suspend(() => stopRun(run)),
      });
      run.id = opened.id;
      // Its step ended before the playback was open: nothing to play.
      if (!alive()) {
        yield* stopRun(run);
        lastOpen.delete(mine);
        return { _tag: "refused", why: "not_ready" } as const;
      }
      running.set(run.id, run);
      return {
        _tag: "opened",
        paths: {
          ...(chosen._tag === "ladder" || chosen._tag === "listed"
            ? { manifest: opened.paths.manifest, pictures: chosen.pictures }
            : { media: `/play/${run.id}/media/0` }),
          duration: Math.round(duration * 1000),
          ...(t.offer.live === "live" ? { live: true as const } : {}),
          captions: opened.paths.captions,
        },
      } as const;
    });

  const endWhere = (keep: (r: Running) => boolean) =>
    Effect.suspend(() =>
      Effect.forEach([...running.values()].filter(keep), stopRun, { discard: true }),
    );

  return {
    open,
    whyNot,
    // The task went: its playbacks end.
    endTask: (task: string) => endWhere((r) => r.task === task),
    // The session ended: its playbacks end.
    endSession: (session: string) => endWhere((r) => r.session === session),
    // The daemon stops: every playback ends.
    endAll: endWhere(() => true),
  };
};
export type Playing = ReturnType<typeof makePlaying>;

/**
 * A caption's WebVTT as a fetch of its subtitle pick through Sites, into a
 * folder of its own under `root` that goes with it.
 */
export const captionFetcher =
  (
    sites: {
      readonly fetch: (
        step: StepRef,
        site: string,
        fetchData: FetchData,
        picks: ReadonlyArray<Pick>,
        folder: string,
        onEnd: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
        extra?: number,
        tryAt?: Micros,
        more?: { readonly request?: "subtitles" | "thumbnail" },
      ) => Effect.Effect<Started>;
    },
    root: string,
  ): PlayingDeps["caption"] =>
  (t, step, pick) =>
    Effect.gen(function* () {
      const none: DownloaderError = {
        _tag: "engine_error",
        code: "caption_unavailable",
        class: { _tag: "downloader", why: "nothing" },
      };
      const folder = yield* Effect.orDie(
        Effect.andThen(files.mkdir(root), files.mkdtemp(path.join(root, "caption-"))),
      );
      return yield* Effect.gen(function* () {
        const done = yield* Deferred.make<ReadonlyArray<Fetched>, DownloaderError>();
        const started = yield* sites.fetch(
          step,
          t.site,
          t.fetchData,
          [pick],
          folder,
          (e) =>
            e._tag === "done"
              ? Effect.asVoid(Deferred.succeed(done, e.value))
              : Effect.asVoid(Deferred.fail(done, none)),
          0,
          undefined,
          { request: "subtitles" },
        );
        if (started._tag !== "started") return yield* Effect.fail(none);
        const fetched = yield* Deferred.await(done).pipe(
          Effect.timeout(CAPTION_WITHIN),
          Effect.catch(() => Effect.fail(none)),
        );
        const file = fetched.find((f) => f.parts.includes(pick.parts[0]!));
        if (file === undefined) return yield* Effect.fail(none);
        const text = yield* Effect.mapError(
          captionText(files, path.resolve(folder, file.path)),
          () => none,
        );
        return text === undefined || text === "too_large" ? yield* Effect.fail(none) : text;
      }).pipe(Effect.ensuring(Effect.ignore(files.remove(folder))));
    });
