// YouTube's reader (ARCHITECTURE.md, Site pages): the only package that
// imports YouTube.js.  It runs in the daemon's process and evaluates no
// site code: its sessions make no request when made, the library's
// JavaScript evaluator stays the one that throws, and every request goes
// through the `http` Sites gives it (the user's route, under the site's
// pacing), anonymous, with the library's platform `fetch` replaced by one
// that fails.  A response is read to 8 MB at most, which bounds a parse.

import type {
  CommentSort,
  CommentsRead,
  NoPage,
  PageFailure,
  PageRead,
  Reader,
  Recognized,
  SearchFilters,
} from "@arroxy/pages/reader";
import { parseYoutubeLink } from "@arroxy/youtube-links/links";
import { Effect, Stream } from "effect";
import { HttpClientRequest, type HttpClient, type HttpClientError } from "effect/http";
import { Constants } from "youtubei.js";
import { decodeFilters, encodeFilters } from "./filters.ts";
import { Empty, Gone, isTab, reads, type Ids, type Tab } from "./read.ts";
import { LIBRARY_VERSION, makeSession } from "./session.ts";

const BASE = "https://www.youtube.com";
/** The most one answer may hold. */
export const MAX_BODY = 8 * 1024 * 1024;

const no = (reason: NoPage): Recognized => ({ viewable: false, reason });

/** The address of a search: YouTube's results page, with `sp` only where a filter is set. */
export const searchAddress = (words: string, filters: SearchFilters = {}): string => {
  const sp = encodeFilters(filters);
  const q = new URLSearchParams({ search_query: words, ...(sp === undefined ? {} : { sp }) });
  return `${BASE}/results?${q.toString()}`;
};

// A list id YouTube reads as a page of videos: not a Mix, nor an account's own.
const readableList = (id: string) => !/^(RD|LL|LM|WL)/.test(id);

export const recognize = (address: string): Recognized => {
  const link = parseYoutubeLink(address);
  if (link === undefined) return no("no_page");
  if (link.music) return no("music");
  const { page } = link;
  switch (page.page) {
    case "video": {
      if (page.video === undefined) return no("no_page");
      if (new URL(address).pathname.startsWith("/shorts/")) return no("short");
      return { viewable: true, kind: "watch", canonical: `${BASE}/watch?v=${page.video}` };
    }
    case "playlist":
    case "videoseries": {
      const list = link.list;
      if (list === undefined || !readableList(list) || !/^[A-Za-z0-9_-]+$/.test(list))
        return no("no_page");
      return { viewable: true, kind: "playlist", canonical: `${BASE}/playlist?list=${list}` };
    }
    case "search": {
      if (page.query === "") return no("no_page");
      const sp = page.filter;
      const filters = sp === undefined ? {} : (decodeFilters(sp) ?? {});
      const q = new URLSearchParams({
        search_query: page.query,
        ...(sp === undefined ? {} : { sp }),
      });
      return {
        viewable: true,
        kind: "search",
        canonical: `${BASE}/results?${q.toString()}`,
        search: { words: page.query, filters },
      };
    }
    case "browse":
    case "clip":
    case "hashtag":
      return no("no_page");
    case "channel": {
      const tab = page.tab ?? "videos";
      const segment = tab === "live" ? "streams" : tab;
      if (!isTab(segment)) return no("no_page");
      if (page.via === "channel" && !/^UC[A-Za-z0-9_-]{22}$/.test(page.name)) return no("no_page");
      const path = page.via === "handle" ? page.path.toLowerCase() : page.path;
      return { viewable: true, kind: "channel", canonical: `${BASE}/${path}/${segment}` };
    }
    case "other":
      return no("no_page");
  }
};

/** What went wrong around the library, as the bridge saw it. */
interface Seen {
  refused?: { readonly status: 403 | 429; readonly after?: number };
  network?: HttpClientError.HttpClientError;
  status?: number;
  big?: boolean;
  // The answer's body broke off on the route.
  broken?: boolean;
}
class Bridge extends Error {}

const readCapped = (res: { readonly stream: Stream.Stream<Uint8Array, unknown> }) =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    yield* Stream.runForEach(res.stream, (c) =>
      size + c.length > MAX_BODY
        ? Effect.fail("big" as const)
        : Effect.sync(() => {
            size += c.length;
            chunks.push(c);
          }),
    );
    return Buffer.concat(chunks);
  });

/**
 * The library's `fetch`, as a request on the route's client: anonymous (no
 * cookie, no authorization), the answer uncompressed, and the failures the
 * reader tells apart written to `seen` while the library gets an ordinary
 * `Response`, whose own errors it then throws.
 */
export const bridged =
  (http: HttpClient.HttpClient, seen: Seen, signal: AbortSignal): typeof fetch =>
  async (input, init) => {
    const req = new Request(input as never, init);
    const headers = Object.fromEntries(
      [...req.headers].filter(([k]) => !["cookie", "authorization", "accept-encoding"].includes(k)),
    );
    const body =
      req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    let request = HttpClientRequest.make(req.method as "GET" | "POST")(req.url).pipe(
      HttpClientRequest.setHeaders({ ...headers, "accept-encoding": "identity" }),
    );
    if (body !== undefined)
      request = HttpClientRequest.bodyUint8Array(
        request,
        new Uint8Array(body),
        req.headers.get("content-type") ?? "application/json",
      );
    const answered = await Effect.runPromise(
      Effect.result(
        Effect.gen(function* () {
          const res = yield* http.execute(request);
          const bytes = yield* Effect.result(readCapped(res));
          return { res, bytes };
        }),
      ),
      { signal },
    );
    if (answered._tag === "Failure") {
      seen.network = answered.failure;
      throw new Bridge("the route failed");
    }
    const { res, bytes } = answered.success;
    seen.status = res.status;
    if (res.status === 403 || res.status === 429) {
      const after = Number(res.headers["retry-after"]);
      seen.refused = {
        status: res.status,
        ...(Number.isFinite(after) && after > 0 ? { after } : {}),
      };
    }
    if (bytes._tag === "Failure") {
      if (bytes.failure === "big") seen.big = true;
      else seen.broken = true;
      throw new Bridge("an answer past the cap or broken off");
    }
    return new Response(
      res.status === 204 || res.status === 304 ? null : new Uint8Array(bytes.success),
      {
        status: res.status,
        headers: Object.entries(res.headers).flatMap(([k, v]) =>
          v === undefined ? [] : [[k, v] as [string, string]],
        ),
      },
    );
  };

const failureOf = (e: unknown, seen: Seen, continuing: boolean): PageFailure => {
  if (seen.refused !== undefined) return { _tag: "refused", ...seen.refused };
  if (seen.network !== undefined) return { _tag: "network", cause: seen.network };
  if (e instanceof Gone) return { _tag: "gone", text: e.alert };
  // An address the site refuses to answer (a 404 or 410, or a 400 for a filter it
  // can't read) is no page; a continuation it refuses has expired.
  if (seen.status === 400 || seen.status === 404 || seen.status === 410)
    return continuing ? { _tag: "empty" } : { _tag: "gone", text: "Not found" };
  // The site failing for now, or an answer broken off, is nothing it changed.
  if (seen.broken || (seen.status !== undefined && seen.status >= 500)) return { _tag: "empty" };
  if (
    e instanceof Empty ||
    (e instanceof Error && e.message.startsWith("No contents found in search response"))
  )
    return { _tag: "empty" };
  const why = seen.big
    ? "an answer past the cap"
    : e instanceof Error
      ? `${e.constructor.name}: ${e.message}`.slice(0, 300)
      : String(e);
  return { _tag: "unreadable", version: LIBRARY_VERSION, why };
};

/**
 * YouTube's reader.  `region`: the region code of the core's locale, which
 * YouTube.js sends as `gl`.
 */
export const youtubeReader = (region: string): Reader => {
  const ids: Ids = new Map();
  // One read through a session on `http`, its failure as the reader tells them apart.
  const through = <A>(
    http: HttpClient.HttpClient,
    continuing: boolean,
    read: (
      yt: Awaited<ReturnType<typeof makeSession>>,
      english: () => ReturnType<typeof makeSession>,
    ) => Promise<A>,
    language?: string,
  ): Effect.Effect<A, PageFailure> =>
    Effect.tryPromise({
      try: async (signal) => {
        const seen: Seen = {};
        try {
          const session = (asked?: string) =>
            makeSession(bridged(http, seen, signal), region, asked);
          return await read(await session(language), () => session());
        } catch (e) {
          throw Object.assign(new Error("read failed"), {
            failure: failureOf(e, seen, continuing),
          });
        }
      },
      catch: (e) =>
        (e as { readonly failure?: PageFailure }).failure ??
        ({ _tag: "unreadable", version: LIBRARY_VERSION, why: String(e) } satisfies PageFailure),
    });
  return {
    site: "youtube",
    version: LIBRARY_VERSION,
    recognize,
    read: (canonical, token, http, language) =>
      through(
        http,
        token !== undefined,
        (yt, english) => readOf(yt, canonical, token, ids, english),
        language,
      ),
    comments: (canonical, sort, token, http) =>
      through(http, token !== undefined, (yt) => commentsOf(yt, canonical, sort, token)),
    suggestionsFrom: Constants.URLS.YT_SUGGESTIONS,
    suggestions: (words, http) => through(http, false, (yt) => yt.getSearchSuggestions(words)),
  };
};

/** The comments of a watch page's canonical address through a session, whoever made it. */
export const commentsOf = (
  yt: Awaited<ReturnType<typeof makeSession>>,
  canonical: string,
  sort: CommentSort,
  token: string | undefined,
): Promise<CommentsRead> => {
  const known = recognize(canonical);
  if (!known.viewable || known.kind !== "watch") throw new Error("not a video's page");
  return reads.readComments(yt, new URL(known.canonical).searchParams.get("v")!, sort, token);
};

/** A read of a canonical address through a session, whoever made it. */
export const readOf = async (
  yt: Awaited<ReturnType<typeof makeSession>>,
  canonical: string,
  token: string | undefined,
  ids: Ids = new Map(),
  // A session whose pages come in English, where `yt`'s may not.
  english: () => ReturnType<typeof makeSession> = () => Promise.resolve(yt),
): Promise<PageRead> => {
  const known = recognize(canonical);
  if (!known.viewable) throw new Error(`not a page: ${known.reason}`);
  const u = new URL(known.canonical);
  switch (known.kind) {
    case "search":
      return reads.readSearch(
        yt,
        known.search!.words,
        known.search!.filters,
        u.searchParams.get("sp") ?? undefined,
        token,
      );
    case "watch":
      return reads.readWatch(yt, u.searchParams.get("v")!, token, english);
    case "playlist":
      return reads.readPlaylist(yt, u.searchParams.get("list")!, token);
    case "channel": {
      const parts = u.pathname.split("/").filter((p) => p !== "");
      const tab = parts.pop() as Tab;
      return reads.readChannel(yt, ids, parts.join("/"), tab, token);
    }
  }
};
