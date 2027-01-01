// The made-up sites a story downloads from, and the downloader that asks them.
// Each answers as the story last told it to, after a set time, and every
// request is noted as the site saw it: when it came, for what, as whom.  The
// rules read these notes, never what the core says of its own requests.

import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Exit } from "effect";
import type { Downloader, Instance, Probe } from "@arroxy/engine/downloader";
import type {
  DownloaderClass,
  DownloaderError,
  Entry,
  Fetched,
  Offer,
} from "@arroxy/engine/values";

/** The sites, by the host of their links; each keeps limits of its own, and one sends its files from other servers. */
export const SITES = {
  "example.org": { files: "own" },
  "example.net": { files: "own" },
  "vimeo.com": { files: "apart" },
} as const;
export type Site = keyof typeof SITES;
export const siteNames = Object.keys(SITES) as ReadonlyArray<Site>;

/** Whether a link of these sites is a post, whose files go at its place in the list that holds it. */
export const isPost = (link: string) => /\/post\d+$/.test(link);

/** How a site answers whoever asks: `refusing` until told otherwise. */
export type Mood =
  | { readonly _tag: "open" }
  /** `named`: how long it says to wait, in seconds. */
  | { readonly _tag: "refusing"; readonly why: "slow_down" | "blocked"; readonly named?: number }
  /** It asks whoever isn't signed in whether they are a bot. */
  | { readonly _tag: "bot" }
  /** It refuses everyone, and never says why. */
  | { readonly _tag: "unsaid" }
  /** It gives no answer. */
  | { readonly _tag: "away" };
/** What comes of one video, whatever its site's mood. */
export type Fate = "fine" | "gone" | "refused" | "members" | "drops_once";

export interface Request {
  readonly n: number;
  readonly site: Site;
  /** `extra`: a picture beside the video. */
  readonly kind: "look_up" | "download" | "extra";
  /** The video or list asked for. */
  readonly link: string;
  readonly as: "signed_out" | "account";
  readonly route: string;
  readonly at: number;
  /** When it ended, and how: `cut`, stopped by the core. */
  ended?: {
    readonly at: number;
    readonly how: "served" | "refused" | "failed" | "cut";
    /** What it was refused for, and for how long, in microseconds, where the site said. */
    readonly why?: "slow_down" | "blocked" | "bot" | "unsaid" | "silent";
    readonly after?: number;
  };
}

const failed = (code: string, cls: DownloaderClass): DownloaderError => ({
  _tag: "engine_error",
  code,
  class: cls,
});

export const offerOf = (link: string): Offer => ({
  link,
  catalog: { title: link.slice(link.lastIndexOf("/") + 1) },
  parts: [
    { id: "picture", kind: "picture" },
    { id: "sound", kind: "sound" },
  ],
  formats: [
    {
      id: "both",
      carries: ["picture", "sound"],
      height: 720,
      videoCodec: "h264",
      audioCodec: "aac",
      size: 1000,
    },
  ],
  thumbnails: [{ id: "still", ext: "jpg" }],
  outputs: ["media", "thumbnail"],
});

/** The proxies that don't answer, by address, while a story plays. */
export const deadProxies = new Set<string>();

export const makeSitesModel = (now: () => number) => {
  deadProxies.clear();
  /** How long each site takes to answer a look-up, in seconds; a file takes ten times as long. */
  const takes = new Map<Site, number>();
  const requests: Array<Request> = [];
  const moods = new Map<Site, Mood>();
  const fates = new Map<string, Fate>();
  const dropped = new Set<string>();
  /** Links that lead to another's video, as a short link does, by theirs. */
  const same = new Map<string, string>();
  const videoOf = (link: string) => same.get(link) ?? link;
  /** What each list lists, videos and lists, by its link. */
  const lists = new Map<string, ReadonlyArray<string>>();
  const moodOf = (site: Site): Mood => moods.get(site) ?? { _tag: "open" };
  const siteOf = (link: string) => new URL(link).hostname.replace(/^www\./, "") as Site;

  // The site's answer to one request, as its downloader words it.
  const answer = (r: Request): DownloaderError | undefined => {
    if (deadProxies.has(r.route)) return failed("no_answer", { _tag: "backoff", noAnswer: true });
    const mood = moodOf(r.site);
    // A site's file servers don't share its mood.
    if (r.kind === "look_up" || SITES[r.site].files === "own") {
      if (mood._tag === "refusing")
        return failed(mood.why, {
          _tag: "cooldown",
          on: "site",
          ...(mood.why === "blocked" ? { blocked: true as const } : {}),
          ...(mood.named === undefined ? {} : { after: mood.named * 1000 }),
        });
      if (mood._tag === "away") return failed("no_answer", { _tag: "backoff", noAnswer: true });
      if (mood._tag === "bot" && r.as === "signed_out")
        return failed("bot", { _tag: "downloader", why: "turned_away", bot: true });
      if (mood._tag === "unsaid") return failed("no", { _tag: "downloader", why: "turned_away" });
    }
    switch (fates.get(videoOf(r.link)) ?? "fine") {
      case "fine":
        return undefined;
      case "gone":
        return { _tag: "gone" };
      case "refused":
        return failed("http_403", { _tag: "downloader", why: "refused" });
      case "members":
        return r.as === "account"
          ? undefined
          : failed("sign_in", { _tag: "wall", reason: "sign_in" });
      case "drops_once":
        if (r.kind !== "download" || dropped.has(r.link)) return undefined;
        dropped.add(r.link);
        return failed("cut_short", { _tag: "backoff" });
    }
  };

  // One request: noted as it goes out, answered `seconds` later.
  const ask = <A>(
    of: Pick<Request, "site" | "kind" | "link" | "as" | "route">,
    seconds: number,
    then: Effect.Effect<A>,
  ): Effect.Effect<A, DownloaderError> =>
    Effect.suspend(() => {
      const r: Request = { ...of, n: requests.length, at: now() };
      requests.push(r);
      const over = (
        how: NonNullable<Request["ended"]>["how"],
        more: Pick<NonNullable<Request["ended"]>, "why" | "after"> = {},
      ) => void (r.ended ??= { at: now(), how, ...more });
      return Effect.sleep(seconds * 1000).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            const no = answer(r);
            if (no === undefined) return Effect.tap(then, () => Effect.sync(() => over("served")));
            const said = no._tag === "engine_error" ? no.class : undefined;
            if (said?._tag === "cooldown")
              over("refused", {
                why: said.blocked === true ? "blocked" : "slow_down",
                ...(said.after === undefined ? {} : { after: said.after * 1000 }),
              });
            else if (said?._tag === "downloader" && said.why === "turned_away")
              over("refused", { why: said.bot === true ? "bot" : "unsaid" });
            else if (said?._tag === "backoff" && said.noAnswer === true)
              over("failed", { why: "silent" });
            else over("failed");
            return Effect.fail(no);
          }),
        ),
        Effect.onExit((e) => Effect.sync(() => over(Exit.isSuccess(e) ? "served" : "cut"))),
      );
    });

  const downloader: Downloader = {
    id: "made-up",
    leaves: () => () => [],
    claims: (link) => (siteNames.includes(siteOf(link)) ? "yes" : "no"),
    routes: ["direct", "http_proxy", "socks_proxy"],
    tools: { probe: [], fetch: [] },
    live: { spacing: false },
    seeds: false,
    filtersAtSite: [],
    open: ({ identity, route }) => {
      const as = identity._tag === "anonymous" ? "signed_out" : "account";
      const by = route._tag === "direct" ? "direct" : route.url;
      const instance: Instance = {
        probe: ({ link, walk, report }) => {
          const videos = lists.get(link);
          const of = { site: siteOf(link), kind: "look_up", link, as, route: by } as const;
          return ask(
            of,
            takes.get(of.site) ?? 2,
            Effect.gen(function* (): Effect.fn.Return<Probe> {
              if (videos === undefined || walk === undefined)
                return {
                  _tag: "probed",
                  probed: { offer: offerOf(videoOf(link)), data: { link } },
                  appliedAtSite: [],
                };
              const list = {
                link,
                kind: isPost(link) ? "post" : "playlist",
                newestFirst: false,
                total: videos.length,
                title: "A list",
              } as const;
              yield* report.list(list);
              const rows = videos.map((v, i): Entry => ({
                link: v,
                isList: lists.has(v),
                position: i + 1,
                title: v,
              }));
              yield* report.entries(rows, { at: rows.length }, true);
              return {
                _tag: "probed",
                probed: {
                  offer: { ...offerOf(link), parts: [], formats: [], outputs: [], list },
                  data: { link },
                },
                appliedAtSite: [],
              };
            }),
          );
        },
        fetch: ({ data, picks, folder, report }) => {
          const { link } = data as { readonly link: string };
          const picture = picks.some((p) => "thumbnail" in p);
          const kind = picture ? "extra" : "download";
          const of = { site: siteOf(link), kind, link, as, route: by } as const;
          return ask(
            of,
            (picture ? 1 : 10) * (takes.get(of.site) ?? 2),
            Effect.gen(function* () {
              yield* report.progress({ done: 1000, total: 1000, unit: "bytes" });
              // As yt-dlp and gallery-dl make their folder where it is gone.
              fs.mkdirSync(folder, { recursive: true });
              return picks.map((p): Fetched => {
                if ("thumbnail" in p) {
                  const file = path.join(folder, `thumbnail.jpg`);
                  fs.writeFileSync(file, `the picture at ${videoOf(link)}`);
                  return { format: p.thumbnail, parts: [], path: file };
                }
                const file = path.join(folder, `${p.format}.mp4`);
                fs.writeFileSync(file, `the video at ${videoOf(link)}`);
                return { format: p.format, parts: p.parts, path: file };
              });
            }),
          );
        },
      };
      return Effect.succeed(instance);
    },
  };
  return {
    downloader,
    requests,
    lists,
    moods,
    fates,
    takes,
    same,
    videoOf,
    moodOf,
    siteOf,
    /**
     * The computer stopped just now: what comes of the requests from here on
     * never happened.  Answers how to say so, once whoever made them is gone.
     */
    stopped: () => {
      const n = requests.length;
      const out = requests.filter((r) => r.ended === undefined);
      const at = now();
      return () => {
        requests.length = n;
        for (const r of out) r.ended = { at, how: "cut" };
      };
    },
  };
};
export type SitesModel = ReturnType<typeof makeSitesModel>;
