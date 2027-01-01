// Whether a link still serves the file whose first bytes are kept: the one
// comparison a downloader goes by before it continues a file fetched whole,
// since the tools go on from a length alone and append whatever the site
// serves from there, which makes one file of two versions, whole by its size.
// A stream goes on by its pieces' numbers and isn't compared.
//
// What tells two versions apart, in this order:
// - Bytes: the last stretch kept is asked for again and compared, which
//   shows as well whether the site can start in the middle.
// - The size, where the site gave one both times.
// - The version tag (`ETag`), and where there is none to compare the date
//   (`Last-Modified`).  Both belong to the address that answered, a
//   redirect's end: a mirror gives its own for the same file.  A word that
//   changes with every answer is none: a date that is the answer's own, or a
//   tag another of the address's servers gives otherwise.
// - Where neither can be compared, stretches spread over all that is kept,
//   more of them the more is kept.  Two files of one size that differ only
//   between the stretches would pass, so a site's own word goes first.
// A site that gives none of these can't be continued from.
//
// An answer that isn't the file says nothing of it: a refusal, a web page where
// the file was, as a sign-in page, or one the site packed (`Content-Encoding`)
// though asked not to, which the tools unpack, so no length or byte of it is
// the kept file's.

import { Data, Effect, Result, Stream } from "effect";
import { HttpClient, type HttpClientError, HttpClientRequest, Url } from "effect/http";
import type { Continues } from "./downloader.ts";

/** What a site says of the file an address serves, as a downloader notes it. */
export interface Seen {
  readonly at: string; // the address that answered, without its query
  readonly size?: number;
  readonly tag?: string;
  readonly date?: string;
  readonly page?: true; // called a web page, as some scripts call any file
  readonly empty?: true; // of no bytes
}

/** Where to ask, on the call's own route and as its identity. */
export interface Asked {
  readonly http: HttpClient.HttpClient;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** The first `size` bytes of a file, by any stretch of them. */
export interface Kept<E> {
  readonly size: number;
  readonly read: (from: number, length: number) => Effect.Effect<Uint8Array, E>;
}

/**
 * The site answered with this status, or with a web page (`page`), instead of
 * the file.  `agreed`: only after an answer in which all it could tell was the
 * kept file's, as a link that works once does.
 */
export class NotServed extends Data.TaggedError("NotServed")<{
  readonly status: number;
  readonly page?: true;
  readonly agreed?: true;
  readonly empty?: true; // refused as a range of a file of no bytes
}> {}
/** A comparison's answer, with what the site said as it was made, to note where nothing was noted. */
export interface Compared {
  readonly is: Continues;
  readonly byWord?: true; // `another` by the site's tag or date alone
  readonly seen?: Seen;
}
/**
 * The site gave no answer, or one that broke off.  `reached`: not for want of
 * a network, so the next try may end the same, as a TLS handshake it refuses.
 * `packed`: it answered, with the file packed.
 */
export class NoAnswer extends Data.TaggedError("NoAnswer")<{
  readonly reason: string;
  readonly reached: boolean;
  readonly packed?: true;
}> {}
// The codes of a connection that never opened (Node's and undici's), as while
// this computer is offline, wherever in the error's causes they are.
const UNOPENED = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_FAIL",
  "EAI_NODATA",
  "ENETDOWN",
  "ENETUNREACH",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "EADDRNOTAVAIL",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const noAnswer = (e: unknown): NoAnswer => {
  let reached = true;
  for (let at = e, n = 0; typeof at === "object" && at !== null && n < 8; n++) {
    const { code, cause } = at as { readonly code?: unknown; readonly cause?: unknown };
    if (typeof code === "string" && UNOPENED.has(code)) reached = false;
    at = cause;
  }
  return new NoAnswer({ reason: String(e), reached });
};

// A `Last-Modified` this close to the answer's own `Date`, in ms, is the time
// of the answer, as a script that forbids caching sends, not the file's.
const NOW = 60_000;
const STRETCH = 64 * 1024;
// Enough of a web page to tell it from a file's start.
const PAGE = 512;
// One stretch for each this many bytes kept, within these bounds.
const APART = 32 * 1024 * 1024;
const FEWEST = 3;
const MOST = 8;

interface Served {
  readonly seen: Seen;
  readonly bytes?: Uint8Array; // absent where the site served no range
  readonly start?: Uint8Array; // the file's first bytes, where `starting` or called a web page
  readonly packed?: true;
  readonly name?: string; // `Content-Disposition`, as it came
  readonly type?: string;
}

const REDIRECTED: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const HOPS = 10;
const originOf = (url: string) => /^[^/]*\/\/[^/?#]*/.exec(url)?.[0].toLowerCase();
// What another host than the format's own may be told: anything else a downloader
// gave may be a sign-in's.
const withoutSecrets = (a: Asked) =>
  Object.fromEntries(
    Object.entries(a.headers).filter(([k]) =>
      /^(?:accept|accept-language|origin|referer|sec-fetch-\w+|user-agent)$/i.test(k),
    ),
  );

// The answer to `a`, past the redirects it meets, and the address that gave it.
// Each hop is a request of its own, so the client gives it the sign-in of its own
// host, and the format's cookie stays with the host it was for.
const follow = <R>(
  http: HttpClient.HttpClient.With<HttpClientError.HttpClientError, R>,
  a: Asked,
  headers: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const hop = (url: string) =>
      http
        .execute(
          HttpClientRequest.get(url).pipe(
            HttpClientRequest.setHeaders({
              ...(originOf(url) === originOf(a.url) ? a.headers : withoutSecrets(a)),
              "accept-encoding": "identity",
              ...headers,
            }),
          ),
        )
        .pipe(Effect.mapError(noAnswer));
    let address = a.url;
    let res = yield* hop(address);
    for (let hops = 0; hops < HOPS && REDIRECTED.has(res.status); hops++) {
      const next = Url.fromString(res.headers["location"] ?? "", address);
      if (Result.isFailure(next) || next.success.href === address) break;
      address = next.success.href;
      res = yield* hop(address);
    }
    return { res, address };
  });

/**
 * A small text file its site gives whole, such as a stream's playlist, and the
 * address it came from, which its own links are relative to; undefined where the
 * site gives none within half a minute.
 */
export const textOf = (
  a: Asked,
): Effect.Effect<{ readonly text: string; readonly at: string } | undefined> =>
  follow(a.http, a, {}).pipe(
    Effect.flatMap(({ res, address }) =>
      res.status === 200
        ? Effect.map(res.text, (text) => ({ text, at: address }))
        : Effect.succeed(undefined),
    ),
    Effect.timeout("30 seconds"),
    Effect.orElseSucceed(() => undefined),
  );

// The bytes `from` to `to`, both included, and what the site says of the
// file.  A site that answers with the whole file is hung up on.  `starting`:
// asked for a file's first bytes, which such a site's answer has too, and of
// which there may be fewer.  `onward`: asked for all that follows as well,
// which is hung up on too.
const ask = (
  a: Asked,
  from: number,
  to: number,
  how?: "starting" | "onward",
): Effect.Effect<Served, NotServed | NoAnswer> =>
  Effect.gen(function* () {
    const starting = how === "starting";
    const http = HttpClient.withScope(a.http);
    const { res, address } = yield* follow(http, a, {
      range: `bytes=${from}-${how === "onward" ? "" : to}`,
    });
    const { status, headers } = res;
    if (status !== 200 && status !== 206)
      return yield* new NotServed({
        status,
        ...(status === 416 && /^bytes \*\/0$/.test(headers["content-range"] ?? "")
          ? { empty: true }
          : {}),
      });
    const range = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(headers["content-range"] ?? "");
    const packed = !/^(?:identity)?$/i.test((headers["content-encoding"] ?? "").trim());
    const ranged = !packed && status === 206 && range !== null && Number(range[1]) === from;
    const size = Number(status === 206 ? range?.[2] : headers["content-length"]);
    const page = /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(
      headers["content-type"] ?? "",
    );
    const tag = headers["etag"];
    const modified = headers["last-modified"];
    const own = Date.parse(headers["date"] ?? "") - Date.parse(modified ?? "") < NOW;
    const date = own ? undefined : modified;
    const seen: Seen = {
      at: address.replace(/[?#].*$/s, ""),
      ...(!packed && Number.isSafeInteger(size) && size > 0 ? { size } : {}),
      ...(status === 200 && headers["content-length"] === "0" ? { empty: true } : {}),
      ...(tag === undefined || tag === "" ? {} : { tag }),
      ...(date === undefined || date === "" ? {} : { date }),
      ...(page ? { page } : {}),
    };
    const name = headers["content-disposition"];
    const type = headers["content-type"];
    const served = {
      seen,
      ...(name === undefined ? {} : { name }),
      ...(type === undefined ? {} : { type }),
      ...(packed ? { packed } : {}),
    };
    const starts = !ranged && !packed && status === 200 && (page || starting);
    if (!ranged && !starts) return served;
    const wanted = Math.min(
      ranged || starting ? to - from + 1 : PAGE,
      (seen.size ?? Infinity) - (ranged ? from : 0),
    );
    const chunks: Array<Uint8Array> = [];
    let got = 0;
    let broke = false;
    yield* res.stream.pipe(
      Stream.takeUntil((c) => {
        chunks.push(c);
        got += c.length;
        return got >= wanted;
      }),
      Stream.runDrain,
      // What it said of the file came before the break.
      Effect.catch((e) =>
        starting
          ? Effect.sync(() => {
              broke = true;
            })
          : Effect.fail(new NoAnswer({ reason: String(e), reached: true })),
      ),
    );
    if (ranged && got < wanted && !starting)
      return yield* new NoAnswer({ reason: `${got} bytes of ${wanted}`, reached: true });
    const bytes = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    const read = bytes.subarray(0, wanted);
    // Told to its end without a byte, where it gave no length.
    const empty = starts && got === 0 && !broke && seen.size === undefined;
    return {
      ...served,
      ...(empty ? { seen: { ...seen, empty } } : {}),
      ...(ranged ? { bytes: read } : {}),
      ...(starts || starting ? { start: read } : {}),
    };
  }).pipe(Effect.scoped);

// It can't start in the middle, or gives nothing to tell its version by.
const restartsOf = ({ seen, bytes }: Served): { readonly restarts?: true } =>
  bytes !== undefined &&
  (seen.size !== undefined || seen.tag !== undefined || seen.date !== undefined)
    ? {}
    : { restarts: true };

/** What the site says of the file now, by one byte of it; `restarts` as `Looked`'s. */
export const see = (
  a: Asked,
): Effect.Effect<Seen & { readonly restarts?: true }, NotServed | NoAnswer> =>
  Effect.map(ask(a, 0, 0), (s) => ({ ...s.seen, ...restartsOf(s) }));

/**
 * Whether the site says the file has no bytes, by its length or, where it
 * gives none, by an answer that ends before a first one; a site that gives no
 * answer, or one that breaks off, doesn't.
 */
export const isEmpty = (a: Asked): Effect.Effect<boolean> =>
  ask(a, 0, 0, "starting").pipe(
    Effect.map((s) => s.seen.empty === true),
    Effect.catch((e) => Effect.succeed(e._tag === "NotServed" && e.empty === true)),
  );

/** What a site's one small answer says of the file a link leads to. */
export interface Looked {
  readonly size?: number;
  readonly name?: string; // its `Content-Disposition` header
  readonly type?: string;
  readonly start: Uint8Array; // its first bytes, `START` of them at most
  readonly restarts?: true; // it can't start in the middle, or gives nothing to tell by
}
// Enough to know a file by its first bytes (`files.ts`, `endingOfBytes`).
const START = 4096;
/** Looks at a file before its download, by its first few bytes. */
export const look = (a: Asked): Effect.Effect<Looked, NotServed | NoAnswer> =>
  Effect.map(ask(a, 0, START - 1, "starting"), (served) => {
    const { seen, name, type, start } = served;
    return {
      start: start ?? new Uint8Array(),
      ...(seen.size === undefined ? {} : { size: seen.size }),
      ...(name === undefined ? {} : { name }),
      ...(type === undefined ? {} : { type }),
      ...restartsOf(served),
    };
  });

const differ = <A>(a: A | undefined, b: A | undefined) =>
  a !== undefined && b !== undefined && a !== b;

// What the site's own words say of two versions; undefined when they can't tell.
const said = (then: Seen, now: Seen): "yes" | "another" | undefined => {
  if (differ(then.size, now.size)) return "another";
  const word =
    then.tag !== undefined && now.tag !== undefined
      ? then.tag === now.tag
      : then.date !== undefined && now.date !== undefined
        ? then.date === now.date
        : undefined;
  if (word === true) return "yes";
  return word === false && then.at === now.at ? "another" : undefined;
};

// Whether another word than `then`'s is really another version's: the site is
// asked three times more, and one that gives the noted word again, or a third,
// gives a word of its servers', which tells nothing.  One connection may meet
// one server each time, so what this says is never certain.
const steady = (a: Asked, then: Seen, now: Seen): Effect.Effect<boolean, NotServed | NoAnswer> =>
  Effect.gen(function* () {
    for (let i = 0; i < 3; i++) {
      const again = yield* see(a);
      if (said(then, again) !== "another" || said(now, again) !== "yes") return false;
    }
    return true;
  });

const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

// Whether stretches spread from the kept file's start to its last one, which
// is left out, are the site's.
const stretches = <E>(
  a: Asked,
  kept: Kept<E>,
): Effect.Effect<Continues, E | NotServed | NoAnswer> =>
  Effect.gen(function* () {
    const n = Math.min(MOST, Math.max(FEWEST, Math.ceil(kept.size / APART)));
    const apart = Math.max(STRETCH, Math.floor(kept.size / n));
    for (let from = 0; from < kept.size - STRETCH; from += apart) {
      const length = Math.min(STRETCH, kept.size - from);
      const { bytes } = yield* ask(a, from, from + length - 1);
      if (bytes === undefined) return "cannot";
      if (!equal(yield* kept.read(from, length), bytes)) return "another";
    }
    return "yes";
  });

/**
 * Whether the link serves the rest of the file whose start is `kept`, more
 * than 0 bytes of it.  `then` is what the site said as it was begun, absent
 * where nobody noted it.  `asTool`: asked as a tool asks for the rest, to the
 * file's end, and hung up on, since a site may serve a small range and answer
 * the tool's with the whole file.  Only where that would cost what is kept: a
 * site may count such a request as a download, or allow one at a time.  Fails
 * `NotServed` for a web page where the file was.
 */
export const continues = <E>(
  a: Asked,
  kept: Kept<E>,
  then?: Seen,
  asTool = false,
): Effect.Effect<Compared, E | NotServed | NoAnswer> =>
  Effect.gen(function* () {
    const from = Math.max(0, kept.size - STRETCH);
    const { seen, bytes, start, packed } = yield* ask(
      a,
      from,
      kept.size - 1,
      asTool ? "onward" : undefined,
    );
    const answer = (is: Continues): Compared => ({ is, seen });
    if (seen.page === true && then?.page !== true) {
      // The file all the same, only called a page, where its bytes are there.
      const has = bytes ?? start?.subarray(0, kept.size);
      const same =
        has !== undefined &&
        has.length > 0 &&
        equal(yield* kept.read(bytes === undefined ? 0 : from, has.length), has);
      if (!same) return yield* new NotServed({ status: 403, page: true });
    }
    if (packed === true) return yield* new NoAnswer({ reason: "packed", reached: true, packed });
    if (differ(then?.size, seen.size) || (seen.size ?? Infinity) < kept.size)
      return answer("another");
    if (bytes === undefined) return answer("cannot");
    if (!equal(yield* kept.read(from, kept.size - from), bytes)) return answer("another");
    const word = then === undefined ? undefined : said(then, seen);
    if (word === "yes") return answer("yes");
    // A site that won't say it again is taken at its word.
    if (word === "another" && (yield* Effect.orElseSucceed(steady(a, then!, seen), () => true)))
      return { is: "another", byWord: true, seen } as const;
    if (seen.size === undefined) return answer("cannot");
    return answer(
      yield* stretches(a, kept).pipe(
        Effect.mapError((e) =>
          e instanceof NotServed ? new NotServed({ status: e.status, agreed: true }) : e,
        ),
      ),
    );
  }).pipe(
    // Asked for bytes past its end: the site's file is shorter than what is kept.
    Effect.catch((e) =>
      e instanceof NotServed && e.status === 416
        ? Effect.succeed<Compared>({ is: "another" })
        : Effect.fail(e),
    ),
  );

/** Some of a file, in stretches with gaps between them. */
export interface KeptIn<E> {
  readonly stretches: ReadonlyArray<readonly [from: number, to: number]>;
  readonly read: Kept<E>["read"];
}
/**
 * As `continues`, for a file kept in stretches: compared only inside them, its
 * last one first, since what lies between holds nothing of the file.  More than
 * 0 bytes are kept.
 */
export const continuesIn = <E>(
  a: Asked,
  kept: KeptIn<E>,
  then: Seen,
): Effect.Effect<Compared, E | NotServed | NoAnswer> =>
  Effect.gen(function* () {
    const all = kept.stretches.reduce((n, [from, to]) => n + to - from, 0);
    const n = Math.min(MOST, Math.max(FEWEST, Math.ceil(all / APART)));
    // Evenly over what is kept, from its end.
    const at = (counted: number): readonly [number, number] => {
      let before = 0;
      for (const [from, to] of kept.stretches) {
        if (counted < before + to - from) {
          const start = from + counted - before;
          return [start, Math.min(to, start + STRETCH)];
        }
        before += to - from;
      }
      const [from, to] = kept.stretches.at(-1)!;
      return [Math.max(from, to - STRETCH), to];
    };
    let seen: Seen | undefined;
    for (let i = n - 1; i >= 0; i--) {
      const [from, to] = at(Math.floor((Math.max(0, all - STRETCH) * i) / (n - 1)));
      const answer = yield* ask(a, from, to - 1);
      if (answer.packed === true)
        return yield* new NoAnswer({ reason: "packed", reached: true, packed: true });
      if (answer.seen.page === true && then.page !== true)
        return yield* new NotServed({ status: 403, page: true });
      seen ??= answer.seen;
      if (differ(then.size, answer.seen.size)) return { is: "another", seen };
      if (answer.bytes === undefined) return { is: "cannot", seen };
      if (!equal(yield* kept.read(from, to - from), answer.bytes)) return { is: "another", seen };
      if (i < n - 1) continue;
      const word = said(then, seen);
      if (word === "yes") return { is: "yes", seen };
      if (word === "another" && (yield* Effect.orElseSucceed(steady(a, then, seen), () => true)))
        return { is: "another", byWord: true, seen };
    }
    return { is: "yes", ...(seen === undefined ? {} : { seen }) };
  });

/**
 * Whether `file`, just fetched whole, came from `one` version of it, by what
 * the site said as it was begun: a tool goes on by itself after a dropped
 * connection, unseen, so the site is asked once more at the end.  Where it
 * gives no word to compare, the file's stretches decide, unless a tool has
 * rewritten it since, which its size shows.  `unsure`: only the site's word
 * says that it is `another`, not its bytes.  A file begun anew for that is
 * compared by its stretches alone (`again`), whatever the word, or a site whose
 * servers each give their own would never see it finished.  `one` where nothing
 * can tell: the site no longer serves it, or says neither a word nor a size.
 */
export const cameWhole = <E>(
  a: Asked,
  file: Kept<E>,
  then: Seen,
  again: boolean,
): Effect.Effect<"one" | "another" | "unsure"> =>
  Effect.gen(function* () {
    const { seen: now, packed } = yield* ask(a, 0, 0);
    if (packed === true || (now.page === true && then.page !== true)) return "one";
    const word = said(then, now);
    if (word === "yes") return "one";
    if (differ(then.size, now.size)) return "another";
    const bytes =
      now.size === file.size
        ? Effect.map(continues(a, file), (c) => c.is)
        : Effect.succeed("cannot" as const);
    if (word === "another" && !again && (yield* steady(a, then, now)))
      return (yield* Effect.orElseSucceed(bytes, () => "cannot" as const)) === "another"
        ? "another"
        : "unsure";
    return (yield* bytes) === "another" ? "another" : "one";
  }).pipe(Effect.catch(() => Effect.succeed("one" as const)));
