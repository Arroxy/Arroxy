import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
// The adapter's reading of gallery-dl, without the tool: which links it
// takes, a probe's JSON lines mapped to an offer, and errors to classes.
// Every line here but test/captured's is hand-written, modeled on gallery-dl 1.32.19's `-j -o
// output.jsonl=true` output as it printed it for the fixture site's direct
// links and generic pages (2026-11-08), with the fields its site extractors
// give (`content`, `author`, `date`, `width`, `height`).  The real tool runs
// in gallerydl.tools.test.ts.

import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { NodeFileSystem } from "@effect/platform-node";
import { HttpClient, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Effect,
  type Exit,
  Fiber,
  FileSystem,
  Layer,
  PlatformError,
  Sink,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { givenLinks } from "@arroxy/dev/givenLinks";
import { tempFolder } from "@arroxy/dev/temp";
import type { ProbeReport } from "@arroxy/engine/downloader";
import {
  type Command,
  type Entry,
  type Json,
  type ListHeader,
  type Route,
  type Run,
  Spawner,
} from "@arroxy/engine/values";
import {
  classify,
  classifyLog,
  type Message,
  gallerydl,
  messageOf,
  offerOf,
  postLinkOf,
} from "../src/gallerydl.ts";

const lines = (...ls: ReadonlyArray<unknown>) =>
  ls.map((l) => messageOf(JSON.stringify(l))).filter((m): m is Message => m !== undefined);

describe("a probe's offer", () => {
  it("claims a video's sound unless its site's fields say it has none", () => {
    for (const [kw, parts] of [
      [{ category: "imgur", id: "Ab1", has_sound: false }, ["picture"]],
      [{ category: "imgur", id: "Ab2", has_sound: true }, ["picture", "sound:und"]],
      [{ category: "twitter", type: "animated_gif" }, ["picture"]],
      [{ category: "twitter", type: "video" }, ["picture", "sound:und"]],
      [{ category: "tumblr" }, ["picture", "sound:und"]],
    ] as const) {
      const { offer } = offerOf(
        "https://example.org/p",
        lines(
          [2, kw],
          [3, "https://cdn.example/v.mp4", { filename: "v", ...kw, extension: "mp4" }],
        ),
      );
      expect([kw, offer.parts.map((p) => p.id)]).toEqual([kw, parts]);
    }
    // Imgur's GIF served as an mp4, with `has_sound` false.
    const { offer } = offerOf(
      "https://imgur.com/0gybAXR",
      captured("imgur-gifv").flatMap((l) => messageOf(l) ?? []),
    );
    expect(offer.parts.map((p) => p.id)).toEqual(["picture"]);
  });

  // A Bluesky video's file carries its alt text as `description`.
  it("a post's text and title are the post's own, never its file's alt text", () => {
    const { offer } = offerOf(
      "https://bsky.app/profile/did:plc:cslxjqkeexku6elp5xowxkq7/post/3l46q5glfex27",
      captured("bluesky-video").flatMap((l) => messageOf(l) ?? []),
    );
    // The post's text, as Bluesky shows it and yt-dlp titles the post.
    const text = ytdlpOf("bluesky-video")["title"];
    expect([offer.catalog.title, offer.description]).toEqual([text, text]);
  });

  it("titles a direct link's image by its file name, and cuts a long text's first line at a word", () => {
    const direct = offerOf(
      "http://fixture.test/media/a.png",
      lines(
        [2, { filename: "a", extension: "png", category: "directlink" }],
        [
          3,
          "http://fixture.test/media/a.png",
          { filename: "a", extension: "png", category: "directlink" },
        ],
      ),
    );
    expect(direct.offer.catalog).toEqual({ title: "a" });
    const long = "word ".repeat(40).trim();
    const cut = offerOf(
      "https://x.com/a/status/3",
      lines([2, { content: long }], [3, "u.jpg", { filename: "u", extension: "jpg" }]),
    );
    expect(cut.offer.catalog.title).toBe(`${"word ".repeat(20).trim()}…`);
  });
});

it.effect(
  "a post's attached .zip is its document, while a link straight to one is left to the next downloader",
  () =>
    Effect.gen(function* () {
      const link = "https://files.example.org/scans.zip";
      const read = (category: string) =>
        Effect.map(
          walked(
            link,
            [
              [2, { filename: "scans", extension: "zip", category }],
              [3, link, { filename: "scans", extension: "zip", category }],
            ],
            undefined,
            undefined,
            runOf(),
            { walk: false },
          ),
          (w) => w.probe,
        );
      expect(yield* read("patreon")).toMatchObject({
        probed: { offer: { parts: [{ id: "document:1" }] } },
      });
      expect(yield* Effect.flip(read("directlink"))).toMatchObject({
        class: { _tag: "downloader", why: "no_reader" },
      });
    }),
);

describe("errors", () => {
  const refused = { _tag: "downloader", why: "refused" };
  const noReader = { _tag: "downloader", why: "no_reader" };
  const unreadable = { _tag: "downloader", why: "unreadable" };
  const answered = { _tag: "downloader", why: "answered" };
  // Who spoke, for each sort of output: the site's own answer (removed, its
  // rate limit, trouble that may pass, a person to confirm), or gallery-dl's
  // own (a refusal it reads no reason in, a client turned away, a link it
  // doesn't read, a rule of its own, an error it doesn't know).  gallery-dl
  // relays a site's reason for a wall only in TikTok's status.  Hand-written from
  // the error classes and messages of gallery-dl 1.32.19's exception.py and
  // extractors, unless the row says otherwise.
  it.each([
    ["NotFoundError", "Requested post could not be found", { _tag: "gone" }],
    ["AuthRequired", "'username & password' needed", { code: "sign_in", class: refused }],
    ["AuthorizationError", "Insufficient privileges", { code: "sign_in", class: refused }],
    // Hand-written from gallery-dl 1.32.19's `ChallengeError` (exception.py).
    [
      "ChallengeError",
      "Cloudflare challenge (403 Forbidden) for 'https://x'",
      { code: "challenge", class: { _tag: "downloader", why: "bot_check" } },
    ],
    // Hand-written from gallery-dl 1.32.19's `instagram.py` `request`: an
    // account Instagram asks to confirm it's human is redirected to its
    // challenge page, which only the account's owner clears at the site.
    [
      "AbortExtraction",
      "HTTP redirect to challenge page (https://www.instagram.com/challenge/)",
      { code: "account_check", class: { _tag: "account_check" } },
    ],
    // A redirect to the sign-in page, which gallery-dl's extractors abort on
    // for anything the site won't show this visitor.
    [
      "AbortExtraction",
      "HTTP redirect to login page (https://www.instagram.com/accounts/login/)",
      { code: "sign_in", class: refused },
    ],
    // Bug: X no longer taking a sign-in's cookies read as a page a newer
    // gallery-dl would read.  Hand-written from `twitter.py`'s `_call` at the
    // pinned commit, which quotes X's words.
    ["AbortExtraction", "'Could not authenticate you'", { code: "sign_in", class: refused }],
    ["AbortExtraction", "'could not authenticate you.'", { code: "sign_in", class: refused }],
    // Reddit's block page, which it serves an anonymous visitor from any
    // address, in the words of test/captured/reddit-network-block.json.
    [
      "AbortExtraction",
      "You've been blocked by network security.",
      { code: "sign_in", class: { _tag: "downloader", why: "turned_away" } },
    ],
    // TikTok's status codes, hand-written from the words gallery-dl
    // 1.32.21's `tiktok.py` `_check_status_code` logs for each: 10204, which
    // yt-dlp's `tiktok.py` reads as an address blocked, not a removal, a
    // missing account (10221), a country block (10231), a private post
    // (10222); the private profile it can't tell from an empty one, and a
    // code it doesn't know, stay unknown.
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a/video/1: Requested post not available",
      {
        code: "gone_or_closed",
        class: { _tag: "downloader", why: "turned_away" },
        raw: "AbortExtraction: https://www.tiktok.com/@a/video/1: Requested post not available",
      },
    ],
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a: Requested profile not available",
      { code: "post_not_available", class: unreadable },
    ],
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a: User account could not be found",
      { _tag: "gone" },
    ],
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a/video/1: Region locked - Try downloading with a VPN/proxy connection",
      { code: "geo_restricted", class: { _tag: "final" } },
    ],
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a/video/1: Login required to access this post",
      { class: { _tag: "wall", reason: "private" } },
    ],
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a: Login required to access this profile, or this profile has no videos posted",
      {
        class: answered,
        said: "Login required to access this profile, or this profile has no videos posted",
      },
    ],
    [
      "AbortExtraction",
      "https://www.tiktok.com/@a/video/1: Received unknown error code 10000 ('')",
      { class: answered, said: "Received unknown error code 10000 ('')" },
    ],
    // pixiv's token, which gallery-dl asks for before any request.
    [
      "AuthenticationError",
      "'refresh-token' required",
      { code: "token_sign_in_not_supported_yet", class: { _tag: "final" } },
    ],
    ["HttpError", "'404 Not Found' for 'https://x'", { _tag: "gone" }],
    ["HttpError", "'403 Forbidden' for 'https://x'", { code: "sign_in", class: refused }],
    [
      "HttpError",
      "'429 Too Many Requests' for 'https://x'",
      { class: { _tag: "cooldown", on: "site" } },
    ],
    // A site that answered it can't now, unlike a request that got no answer.
    [
      "HttpError",
      "'503 Service Unavailable' for 'https://x'",
      { class: { _tag: "backoff" }, said: "503 Service Unavailable" },
    ],
    [
      "HttpError",
      "ConnectionError: Connection reset by peer",
      { class: { _tag: "backoff", noAnswer: true } },
    ],
    // Hand-written from requests' ConnectionError over urllib3 2's
    // NameResolutionError, which gallery-dl's `request` raises as HttpError
    // once its retries run out: a host that didn't resolve, with its name.
    [
      "HttpError",
      "HTTPSConnectionPool(host='www.no-such-host-arroxy-check.invalid', port=443): Max retries exceeded with url: / (Caused by NameResolutionError(\"<urllib3.connection.HTTPSConnection object at 0x10a0b0c10>: Failed to resolve 'www.no-such-host-arroxy-check.invalid' ([Errno 8] nodename nor servname provided, or not known)\"))",
      {
        code: "unresolved",
        class: {
          _tag: "backoff",
          noAnswer: true,
          unresolved: { host: "www.no-such-host-arroxy-check.invalid" },
        },
      },
    ],
    // The same over urllib3 1, in glibc's (Linux) words, which name no host.
    [
      "HttpError",
      "HTTPSConnectionPool(host='x.invalid', port=443): Max retries exceeded with url: / (Caused by NewConnectionError('<urllib3.connection.HTTPSConnection object at 0x7f3a2c1b0d90>: Failed to establish a new connection: [Errno -3] Temporary failure in name resolution'))",
      { code: "unresolved", class: { _tag: "backoff", noAnswer: true, unresolved: {} } },
    ],
    // Hand-written from requests' SSLError and ProxyError, which gallery-dl's
    // `request` raises as HttpError once its retries run out: a network
    // that intercepts TLS, and a proxy that refused the tunnel.  Neither is
    // the site's answer.
    [
      "HttpError",
      "HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed certificate in certificate chain (_ssl.c:1010)')))",
      { code: "connection", class: { _tag: "backoff", noAnswer: true } },
    ],
    [
      "HttpError",
      "HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by ProxyError('Unable to connect to proxy', OSError('Tunnel connection failed: 403 Forbidden')))",
      { code: "connection", class: { _tag: "backoff", noAnswer: true } },
    ],
    // The site's own certificate, expired: no network fixes it.
    [
      "HttpError",
      "HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (_ssl.c:1010)')))",
      { code: "gallery_dl", class: unreadable },
    ],
    ["HttpError", "'410 Gone' for 'https://x'", { _tag: "gone" }],
    ["HttpError", "'401 Unauthorized' for 'https://x'", { code: "sign_in", class: refused }],
    [
      "HttpError",
      "'400 Bad Request' for 'https://x'",
      {
        code: "http_status",
        class: answered,
        raw: "HttpError: '400 Bad Request' for 'https://x'",
      },
    ],
    ["NoExtractorError", "Unsupported URL 'x'", { code: "unsupported", class: noReader }],
    ["InputError", "Unsupported URL 'x'", { code: "unsupported", class: noReader }],
    ["KeyError", "'thing'", { code: "gallery_dl", class: unreadable, raw: "KeyError: 'thing'" }],
    // Bug: a post X says is gone read as a gallery-dl that needs an update.
    // Hand-written from `twitter.py` and `instagram.py` at the pinned commit:
    // gallery-dl giving up on what the site said, and on a reply it couldn't
    // make out.
    [
      "AbortExtraction",
      "Tweet unavailable ('BounceDeleted')",
      { class: answered, said: "Tweet unavailable ('BounceDeleted')" },
    ],
    ["AbortExtraction", "Failed to load API data (KeyError: 'data')", { class: unreadable }],
    ["AbortExtraction", "Account closed for terror offences", { class: answered }],
    // Instagram's words, which 1.32.23 quotes so (instagram.py).
    [
      "AbortExtraction",
      '"Please wait a few minutes before you try again."',
      { class: answered, said: "Please wait a few minutes before you try again." },
    ],
    // Bug: these sites' common answers read as a gallery-dl that needs an
    // update, or as a sign-in the site refused.  Hand-written from
    // `bluesky.py`, `tumblr.py`, `twitter.py` and `imgur.py` at the pinned
    // commit; Tumblr's body as seen in gallery-dl's issue 5664, Bluesky's
    // profile in its issue 5429.
    ["AbortExtraction", "Tweet unavailable ('Suspended')", { _tag: "gone" }],
    [
      "AbortExtraction",
      "API request failed ('InvalidRequest: Profile not found')",
      { _tag: "gone" },
    ],
    [
      "AbortExtraction",
      "API request failed (403 Forbidden)",
      { class: { _tag: "cooldown", on: "site", blocked: true } },
    ],
    [
      "AbortExtraction",
      "API request failed (900 HTTPSConnectionPool(host='api.bsky.app', port=443): Read timed out. (read timeout=30.0))",
      { class: { _tag: "backoff", noAnswer: true } },
    ],
    [
      "AbortExtraction",
      "{'meta': {'status': 429, 'msg': 'Limit Exceeded'}, 'response': [], 'errors': []}",
      { class: { _tag: "cooldown", on: "site" } },
    ],
    [
      "AbortExtraction",
      "You've been temporarily blocked from viewing images.\nPlease try using a different account, using a VPN or waiting before you retry.",
      {
        class: { _tag: "downloader", why: "turned_away" },
        said: "You've been temporarily blocked from viewing images.",
      },
    ],
    // `smugmug.py`'s words for the site's limit.
    ["AbortExtraction", "Rate limit reached", { class: { _tag: "cooldown", on: "site" } }],
    ["AuthorizationError", "Account temporarily locked", { class: { _tag: "account_check" } }],
    [
      "AuthorizationError",
      "someone's Tweets are protected",
      { class: { _tag: "wall", reason: "private" } },
    ],
    [
      "HttpError",
      "'403 Forbidden' for 'https://api.imgur.com/post/v1/media/abc'",
      { class: { _tag: "cooldown", on: "site", blocked: true } },
    ],
  ])("%s %s", (error, message, expected) => {
    const got = classify(error, message);
    expect(got).toMatchObject(expected);
    // Only a request that got no answer says so; one the site answered never does.
    expect((got as { class?: { noAnswer?: unknown } }).class?.noAnswer).toBe(
      (expected as { class?: { noAnswer?: true } }).class?.noAnswer,
    );
  });

  // Tumblr's daily limit on the API key gallery-dl carries, shared by all who
  // use it (`tumblr.py` of the pinned 2026.10.31: an `AbortExtraction`, which
  // `-j` prints as `[-1, {"error": "AbortExtraction", "message": ...}]`
  // (modeled on that) and a download logs by its message alone, as a VM
  // printed it 2026-11-30: `[tumblr][error] Aborting - Rate limit will reset
  // at 20:07:31`).  The time of day is by this machine's clock.
  it("reads Tumblr's daily limit, in a probe's error and a download's log, as a wait until the time it resets at", () => {
    const now = new Date(2026, 10, 30, 18, 40, 0);
    const wait = (1 * 3600 + 27 * 60 + 31) * 1000 + 5000;
    const limited = {
      code: "rate_limited",
      class: {
        _tag: "downloader",
        why: "allowance",
        until: new Date(now.getTime() + wait).toISOString(),
      },
    };
    expect(
      classify("AbortExtraction", "Aborting - Rate limit will reset at 20:07:31", now),
    ).toMatchObject(limited);
    expect(
      classifyLog(
        [
          "[tumblr][info] Daily API rate limit exceeded",
          "[tumblr][error] Aborting - Rate limit will reset at 20:07:31",
        ],
        4,
        now,
      ),
    ).toMatchObject(limited);
    // A time already past today is tomorrow's.
    expect(
      classify("AbortExtraction", "Aborting - Rate limit will reset at 06:00:00", now),
    ).toMatchObject({
      class: { until: new Date(now.getTime() + (11 * 3600 + 20 * 60) * 1000 + 5000).toISOString() },
    });
    // A class-less line of another message is no limit.
    expect(classifyLog(["[tumblr][error] Something else"], 4, now)).toMatchObject({
      code: "gallery_dl",
    });
  });

  it("reads a failed fetch from its log: the download's status, that its request got no answer, an extraction's error, else the exit's bits", () => {
    expect(
      classifyLog(
        [
          "[downloader.http][warning] '404 Not Found' for 'http://fixture.test/media/missing.png'",
          "[download][error] Failed to download missing.png",
        ],
        4,
      ),
    ).toEqual({ _tag: "gone" });
    // Hand-written from downloader/http.py at the pinned commit, with urllib3
    // 2's words: no connection, a body cut short, and one reset on Windows,
    // which names the reset in words of its own.
    for (const words of [
      "NewConnectionError: Failed to establish a new connection: [Errno 61] Connection refused",
      "('Connection broken: IncompleteRead(4096 bytes read, 9000 more expected)', IncompleteRead(4096 bytes read, 9000 more expected))",
      "('Connection broken: ConnectionResetError(10054, 'An existing connection was forcibly closed by the remote host', None, 10054, None)', ConnectionResetError(10054, 'An existing connection was forcibly closed by the remote host', None, 10054, None))",
    ])
      expect(
        classifyLog(
          [
            `[downloader.http][warning] ${words} (1/1)`,
            "[download][error] Failed to download sky.jpg",
          ],
          4,
        ),
      ).toMatchObject({ class: { _tag: "backoff", noAnswer: true } });
    // Its own disk's error, after a file the site didn't have (hand-written
    // from gallery-dl's `job.py`).
    expect(
      classifyLog(
        [
          "[downloader.http][warning] '404 Not Found' for 'http://fixture.test/media/missing.png'",
          "[fixture][error] Unable to download data:  OSError: [Errno 28] No space left on device",
        ],
        4,
      ),
    ).toMatchObject({ code: "no_space", class: { _tag: "backoff" } });
    // A file another program held as Arroxy's add-on came to compare it.
    expect(
      classifyLog(
        [
          "[arroxy:version] held: [Errno 13] Permission denied: '1_1.png.part'",
          "[downloader.http][warning] [Errno 13] Permission denied: '1_1.png.part'",
          "[download][error] Failed to download 1_1.png",
        ],
        4,
      ),
    ).toMatchObject({ code: "write", class: { _tag: "backoff" } });
    expect(
      classifyLog(
        ["[arroxy:version] held: [Errno 28] No space left on device: 'versions.json'"],
        4,
      ),
    ).toMatchObject({ code: "no_space" });
    expect(
      classifyLog(["[twitter][error] HttpError: '429 Too Many Requests' for 'https://x'"], 4),
    ).toMatchObject({ class: { _tag: "cooldown" } });
    // An extractor's status logged by its words alone, as TikTok's reader
    // logs one (hand-written from gallery-dl 1.32.21's `tiktok.py`).
    expect(
      classifyLog(
        [
          "[tiktok][error] https://www.tiktok.com/@a/video/1: Region locked - Try downloading with a VPN/proxy connection",
        ],
        0,
      ),
    ).toMatchObject({ code: "geo_restricted" });
    expect(
      classifyLog(
        ["[tiktok][error] https://www.tiktok.com/@a: User account could not be found"],
        0,
      ),
    ).toEqual({ _tag: "gone" });
    // Hand-written from gallery-dl's `common.py` `request` and `pinterest.py`:
    // the reason is only in the warning before its last words.
    expect(
      classifyLog(
        [
          "[pinterest][warning] '429 Too Many Requests' for 'https://www.pinterest.com/resource/PinResource/get/'",
          "[pinterest][error] API request failed",
        ],
        4,
      ),
    ).toMatchObject({ class: { _tag: "cooldown", on: "site" } });
    expect(classifyLog(["something else"], 16)).toMatchObject({
      class: { _tag: "downloader", why: "refused" },
    });
    expect(classifyLog([], 1)).toMatchObject({ class: { _tag: "downloader", why: "unreadable" } });
  });
});

// ---- Walks, through the adapter with a stand-in for the tool that prints
// the given lines and exits 0, recording each call's arguments.

const scratch = tempFolder("gdl-scratch");
// What gallery-dl logs as it starts on the link it was given (`main`), and what
// it runs on: its arguments, its links read from their file.
const STARTED = "[gallery-dl][debug] Starting DataJob for 'the link'";
const given = (c: Command) => givenLinks(c.args, "--input-file");
const runOf = (more: Partial<Run> = {}): Run => ({
  tools: {
    "gallery-dl": {
      tool: "gallery-dl",
      version: "1.32.19",
      dir: "/t",
      files: { "gallery-dl": "/t/g" },
    },
  },
  http: undefined as never,
  cacheDir: "/c",
  scratch,
  spacing: { get: Effect.succeed(undefined), changes: Stream.empty },
  rate: { get: Effect.succeed(undefined), changes: Stream.empty },
  ...more,
});
// The cursor after a list's first `n` posts, each of which made a row.
const after = (n: number) => ({ position: n, at: { posts: n, links: 0, rows: n } });
const walked = (
  link: string,
  // What gallery-dl prints: the same for every run, or by the link it runs
  // and its arguments.
  out:
    | ReadonlyArray<unknown>
    | ((link: string, args: ReadonlyArray<string>) => ReadonlyArray<unknown>),
  answer: (batch: number) => "more" | "enough" = () => "more",
  cursor?: Json,
  run: Run = runOf(),
  // `walk: false`: probed without a walk; `own`: for that item alone;
  // `account`: a walk of what Sites' rules name an account's page;
  // `stderr` and `exit`: what each run logs and exits with; `kept` takes the
  // rows and cursors as they come, which a walk that fails gives no other way.
  how: {
    readonly walk?: false;
    readonly own?: string;
    readonly account?: true;
    readonly stderr?: ReadonlyArray<string>;
    readonly exit?: number;
    readonly route?: Route;
    readonly kept?: Array<readonly [rows: ReadonlyArray<Entry>, cursor: Json]>;
  } = {},
) =>
  Effect.gen(function* () {
    const calls: Array<ReadonlyArray<string>> = [];
    const raw: Array<ReadonlyArray<string>> = [];
    const batches: Array<ReadonlyArray<Entry>> = [];
    const cursors: Array<Json> = [];
    const headers: Array<ListHeader> = [];
    const requests: Array<{ readonly n: number; readonly reached?: number }> = [];
    const waits: Array<number> = [];
    const spawner = Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const args = given(c);
          raw.push(c.args);
          calls.push(args);
          return {
            stdin: Sink.drain,
            stdout: Stream.fromIterable(
              // A captured line as the tool printed it, else a message written out.
              (typeof out === "function" ? out(args.at(-1)!, args) : out).map((l) =>
                typeof l === "string" ? l : JSON.stringify(l),
              ),
            ),
            stderr: Stream.fromIterable([STARTED, ...(how.stderr ?? [])]),
            exit: Effect.succeed(how.exit ?? 0),
          };
        }),
    });
    const report: ProbeReport = {
      progress: () => Effect.void,
      notice: () => Effect.void,
      strategy: () => Effect.void,
      waiting: (ms) => Effect.sync(() => void waits.push(ms)),
      requests: (n, reached) =>
        Effect.sync(() => void requests.push(reached === undefined ? { n } : { n, reached })),
      list: (h) => Effect.sync(() => void headers.push(h)),
      entries: (es, c) =>
        Effect.sync(() => {
          batches.push(es);
          cursors.push(c);
          how.kept?.push([es, c]);
          return answer(batches.length);
        }),
    };
    const probe = yield* Effect.flatMap(
      gallerydl.open({
        identity: { _tag: "anonymous" },
        route: how.route ?? { _tag: "direct" },
      }),
      (inst) =>
        inst.probe({
          link,
          run,
          report,
          ...(how.own === undefined ? {} : { own: how.own }),
          ...(how.walk === false || how.own !== undefined
            ? {}
            : {
                walk: {
                  filters: [],
                  ...(cursor === undefined ? {} : { cursor }),
                  ...(how.account === undefined ? {} : { account: how.account }),
                },
              }),
        }),
    ).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)));
    return { probe, calls, raw, batches, cursors, headers, requests, waits };
  });

// gallery-dl's `-j` before 1.32.23 (job.py, `DataJob.run`), hand-written from
// 1.32.20's source: with `-o output.jsonl=true` it prints each message as it
// comes but never an extraction error, which from 1.32.23 on is its last line;
// without it, it prints every message, the error last as
// `[-1, {error, message}]`, as one JSON array indented by 2 at the run's
// end.  It stops at the error and exits 0 either way.
const dataJob =
  (messages: ReadonlyArray<ReadonlyArray<unknown>>) => (args: ReadonlyArray<string>) =>
    args.includes("output.jsonl=true")
      ? messages.filter((m) => m[0] !== -1).map((m) => JSON.stringify(m))
      : JSON.stringify(messages, null, 2).split("\n");
const probed = (
  link: string,
  // What each run prints, by its arguments and its number from 0; a line
  // `logged` names goes to stderr, with exit 4.
  outOf: (args: ReadonlyArray<string>, n: number) => ReadonlyArray<string>,
  run: Run,
  logged?: string,
  calls: Array<ReadonlyArray<string>> = [],
) =>
  Effect.gen(function* () {
    const spawner = Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const args = given(c);
          const out = outOf(args, calls.length);
          calls.push(args);
          return {
            stdin: Sink.drain,
            stdout: Stream.fromIterable(out.filter((l) => l !== logged)),
            stderr: Stream.fromIterable([STARTED, ...out.filter((l) => l === logged)]),
            exit: Effect.succeed(out.some((l) => l === logged) ? 4 : 0),
          };
        }),
    });
    const result = yield* Effect.exit(
      Effect.flatMap(
        gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
        (inst) =>
          inst.probe({
            link,
            run,
            report: {
              progress: () => Effect.void,
              notice: () => Effect.void,
              strategy: () => Effect.void,
              waiting: () => Effect.void,
              requests: () => Effect.void,
              list: () => Effect.void,
              entries: () => Effect.succeed("more"),
            },
          }),
      ).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer))),
    );
    return { result, calls };
  });
const jsonl = (args: ReadonlyArray<string>) => args.includes("output.jsonl=true");
const failure = (r: Exit.Exit<unknown, unknown>) =>
  r._tag === "Failure" ? Cause.squash(r.cause) : undefined;

// Anonymous, Instagram answers gallery-dl's media request with a
// redirect to its login page, which gallery-dl's JSON lines leave out.
// The other runs are `dataJob`'s.
it.effect(
  "an error gallery-dl's JSON lines leave out is read from one post of the same run as one array, after the run's spacing, so a login page is a sign-in, not a post with no files; a post the array finds makes the empty answer trouble that may pass",
  () =>
    Effect.gen(function* () {
      const link = "https://www.instagram.com/p/CuZLd-iMknW/";
      // Captured: the same post as JSON lines and as one array.
      const { runs } = JSON.parse(
        fs.readFileSync(
          path.join(import.meta.dirname, "captured", "instagram-login-wall.json"),
          "utf8",
        ),
      ) as { readonly runs: ReadonlyArray<{ readonly stdout: ReadonlyArray<string> }> };
      const first = yield* Deferred.make<void>();
      const wall = (args: ReadonlyArray<string>) => {
        Deferred.doneUnsafe(first, Effect.void);
        return runs[jsonl(args) ? 0 : 1]!.stdout;
      };
      const calls: Array<ReadonlyArray<string>> = [];
      const spaced = runOf({ spacing: { get: Effect.succeed(5000), changes: Stream.empty } });
      const fiber = yield* Effect.forkChild(probed(link, wall, spaced, undefined, calls));
      yield* Deferred.await(first);
      yield* TestClock.adjust("4999 millis");
      expect(calls).toHaveLength(1);
      yield* TestClock.adjust("1 millis");
      const walled = yield* Fiber.join(fiber);
      expect(failure(walled.result)).toMatchObject({
        code: "sign_in",
        class: { _tag: "downloader", why: "refused" },
      });
      // The same run, as one array, for its first post alone.
      const at = calls[0]!.indexOf("output.jsonl=true");
      expect(calls).toEqual([
        calls[0],
        calls[0]!.toSpliced(at - 1, 2, "--post-range", "1-1", "--child-range", "1-1"),
      ]);
      // The site answered the array with a post: the first run is tried again later.
      const post = dataJob([
        [2, { content: "a" }],
        [3, "u.jpg", { filename: "u", extension: "jpg" }],
      ]);
      const found = yield* probed(link, (args, n) => (n === 0 ? [] : post(args)), runOf());
      expect(failure(found.result)).toMatchObject({ class: { _tag: "backoff" } });
      expect(found.calls).toHaveLength(2);
    }),
);

// Arroxy's build is a Python runtime with gallery-dl among its modules,
// listed with the one file `python`.  Python reads its own options up to
// `-m <module>` and hands the module everything after it.
it.effect(
  "a build that is Python with gallery-dl in it hands gallery-dl the same arguments as gallery-dl's own executable, a browser run's too, with Python isolated and its compiled modules kept out of the tool's folder",
  () =>
    Effect.gen(function* () {
      const link = "https://x.com/a/status/1";
      const challenge = [-1, { error: "ChallengeError", message: "Cloudflare challenge" }];
      const logged = "[twitter][error] ChallengeError: Cloudflare challenge";
      const post = dataJob([
        [2, { content: "a" }],
        [3, "u.jpg", { filename: "u", extension: "jpg" }],
      ]);
      const browser = (args: ReadonlyArray<string>) => args.includes("browser=firefox");
      const report: ProbeReport = {
        progress: () => Effect.void,
        notice: () => Effect.void,
        strategy: () => Effect.void,
        waiting: () => Effect.void,
        requests: () => Effect.void,
        list: () => Effect.void,
        entries: () => Effect.succeed("more"),
      };
      // A probe and a fetch, each challenged until it goes out as a browser.
      const commands = (files: { readonly [file: string]: string }) =>
        Effect.gen(function* () {
          const seen: Array<{ readonly file?: string; readonly args: ReadonlyArray<string> }> = [];
          const spawner = Layer.succeed(Spawner, {
            spawn: (c) =>
              Effect.sync(() => {
                seen.push({ ...(c.file === undefined ? {} : { file: c.file }), args: given(c) });
                const fetching = c.args.includes("--Print");
                const out = browser(c.args)
                  ? fetching
                    ? [
                        c.args[c.args.indexOf("--Print") + 1]!.replace(
                          /^prepare:|\{filename\}/g,
                          "",
                        ) + "u",
                      ]
                    : post(c.args)
                  : fetching
                    ? []
                    : dataJob([challenge])(c.args);
                return {
                  stdin: Sink.drain,
                  stdout: Stream.fromIterable(out),
                  stderr: Stream.fromIterable(fetching && !browser(c.args) ? [logged] : [STARTED]),
                  exit: Effect.succeed(fetching && !browser(c.args) ? 4 : 0),
                };
              }),
          });
          const run = runOf({
            tools: {
              "gallery-dl": { tool: "gallery-dl", version: "2026.10.31", dir: "/t", files },
            },
          });
          yield* Effect.gen(function* () {
            const inst = yield* gallerydl.open({
              identity: { _tag: "anonymous" },
              route: { _tag: "direct" },
            });
            const probe = yield* inst.probe({ link, run, report });
            if (probe._tag !== "probed") return expect.unreachable();
            yield* Effect.exit(
              inst.fetch({
                data: probe.probed.data,
                picks: [{ format: "1", parts: ["image:1"] }],
                folder: "/w",
                run,
                ending: Effect.never,
                report,
              }),
            );
          }).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)));
          return seen;
        });
      const own = yield* commands({ "gallery-dl": "/t/gallery-dl" });
      expect(own.map((c) => [c.file, browser(c.args), c.args.includes("--Print")])).toEqual([
        [undefined, false, false],
        [undefined, false, false],
        [undefined, true, false],
        [undefined, false, true],
        [undefined, true, true],
      ]);
      const python = yield* commands({ python: "/t/python/bin/python3.13" });
      expect(python.map((c) => c.file)).toEqual(own.map(() => "python"));
      const module = python.map((c) => c.args.indexOf("-m"));
      expect(python.map((c, i) => c.args.slice(module[i]! + 1, module[i]! + 2))).toEqual(
        own.map(() => ["gallery_dl"]),
      );
      expect(python.map((c, i) => c.args.slice(module[i]! + 2))).toEqual(own.map((c) => c.args));
      for (const [i, c] of python.entries()) {
        const options = c.args.slice(0, module[i]);
        expect(options).toContain("-I");
        const prefix = options.find((o) => o.startsWith("pycache_prefix="));
        expect(prefix?.startsWith("pycache_prefix=/c/")).toBe(true);
      }
    }),
);

// A timeline of tweets with one image each, newest first, as gallery-dl's
// `twitter` extractor yields them: each post's metadata, then its file,
// with the timeline's owner as `user` (`_transform_tweet`).
const jo = { id: 44196397, name: "jo", nick: "Jo" };
const tweets = (ids: ReadonlyArray<number>) =>
  ids.flatMap((id) => {
    const post = {
      category: "twitter",
      tweet_id: id,
      content: `tweet ${id}`,
      author: jo,
      user: jo,
    };
    return [
      [2, post],
      [
        3,
        `https://pbs.example/${id}.jpg`,
        { ...post, num: 1, filename: String(id), extension: "jpg" },
      ],
    ];
  });

// A profile's own run: gallery-dl's profile extractor prints only a link
// to the listing it stands for, captured 2026-11-09 from gallery-dl 1.32.19
// (PyPI; `gallery-dl -j --range 1-2 https://bsky.app/profile/bsky.app` and
// `https://www.deviantart.com/spyed` printed exactly this, with their own
// links and categories).  The other sites' are modeled on these: their
// profile extractors are the same gallery-dl class (`Dispatch`).
const profileHop = (category: string, listing: string) => [
  [6, listing, { category, subcategory: "user" }],
];

// Posts with videos, hand-written, modeled on gallery-dl 1.32.19's
// `twitter`, `bluesky`, `reddit` and `instagram` extractors: an X video's
// file is its best variant at `video.twimg.com/ext_tw_video/<media id>/…`
// or `amplify_video/<media id>/…`, a GIF's at `tweet_video/<key>.mp4` with
// `type` `animated_gif`; a Bluesky video's a `getBlob` link named by its
// cid; an Instagram carousel's children carry their own `shortcode`; a
// Reddit video post's
// one file is `ytdl:` and its DASH playlist, with the post's `id` and
// `permalink`; a Reddit gallery's files are `i.redd.it/<media id>.<ext>`.
const x = (() => {
  const link = "https://x.com/jo/status/11";
  const media = "1850000000000000001";
  const post = { category: "twitter", tweet_id: 11, content: "a pier", author: { name: "jo" } };
  const image = [
    3,
    "https://pbs.twimg.com/media/Abc.jpg",
    { filename: "Abc", ...post, num: 1, extension: "jpg" },
  ];
  const video = (id: string, num: number) => [
    3,
    `https://video.twimg.com/ext_tw_video/${id}/pu/vid/avc1/1280x720/v.mp4?tag=12`,
    { filename: "v", ...post, num, type: "video", extension: "mp4", width: 1280, height: 720 },
  ];
  const gif = [
    3,
    "https://video.twimg.com/tweet_video/GaBcDeFxYz.mp4",
    { filename: "GaBcDeFxYz", ...post, num: 3, type: "animated_gif", extension: "mp4" },
  ];
  return {
    link,
    // The post's own link, as gallery-dl's data names it.
    own: "https://x.com/i/status/11",
    media,
    videoOnly: [[2, post], video(media, 1)],
    mixed: [[2, post], image, video(media, 2), gif],
    twoVideos: [
      [2, post],
      video(media, 1),
      [
        3,
        "https://video.twimg.com/amplify_video/1850000000000000002/vid/avc1/1280x720/w.mp4",
        { filename: "w", ...post, num: 2, type: "video", extension: "mp4" },
      ],
    ],
    // A post that hands on a link to another site's video, as a quoted card.
    handing: [[2, post], image, [6, "https://www.youtube.com/watch?v=aaaaaaaaaaa", { ...post }]],
  };
})();
const bsky = (() => {
  const link = "https://bsky.app/profile/jo.bsky.social/post/3kabcdefg2x";
  const post = {
    category: "bluesky",
    post_id: "3kabcdefg2x",
    author: { did: "did:plc:jo", handle: "jo.bsky.social" },
    text: "a clip",
  };
  return {
    link,
    // The post's own link, by its author's DID (see docs/adr/0010-items-keyed-by-site-id.md).
    own: "https://bsky.app/profile/did:plc:jo/post/3kabcdefg2x",
    videoOnly: [
      [2, post],
      [
        3,
        "https://pds.example/xrpc/com.atproto.sync.getBlob?did=did:plc:jo&cid=bafkreivid",
        { ...post, num: 1, filename: "bafkreivid", extension: "mp4" },
      ],
    ],
  };
})();
// TikTok's, hand-written, modeled on gallery-dl's tiktok.py (2026-11): a
// post's metadata names its author by `uniqueId` as `user` and carries the
// author's own `id`; a video's file is its play address, which ends in `/`
// so `nameext_from_url` names no file, its extension the video's format.
const tiktok = (() => {
  const author = { id: "6812345678901234567", uniqueId: "jo.dance", nickname: "Jo" };
  // `post` for a post's own link, `posts` for a profile's listing.
  const post = (id: string, desc: string, subcategory = "post") => ({
    category: "tiktok",
    subcategory,
    id,
    desc,
    user: "jo.dance",
    author,
    post_type: "video",
  });
  const video = (id: string, sub?: string) => [
    [2, post(id, `dance ${id}`, sub)],
    [
      3,
      `https://v16-webapp-prime.tiktok.com/video/tos/useast2a/o${id}/?mime_type=video_mp4`,
      { ...post(id, `dance ${id}`, sub), filename: "", extension: "mp4", type: "video", num: 0 },
    ],
  ];
  const id = "7301234567890123456";
  return {
    link: `https://www.tiktok.com/@jo.dance/video/${id}`,
    own: `https://www.tiktok.com/@jo.dance/video/${id}`,
    id,
    author,
    videoOnly: video(id),
    posts: (ids: ReadonlyArray<string>) => ids.flatMap((i) => video(i, "posts")),
  };
})();
const reddit = (() => {
  const permalink = "https://www.reddit.com/r/pics/comments/1ab/a_clip/";
  const post = {
    category: "reddit",
    id: "1ab",
    permalink: "/r/pics/comments/1ab/a_clip/",
    title: "a clip",
  };
  const gpost = {
    category: "reddit",
    id: "1cd",
    permalink: "/r/pics/comments/1cd/two/",
    title: "two",
  };
  return {
    link: permalink,
    permalink,
    videoOnly: [
      [2, post],
      [
        3,
        "ytdl:https://v.redd.it/xyz123/DASHPlaylist.mpd",
        { filename: "DASHPlaylist", ...post, extension: "mp4" },
      ],
    ],
    gallery: [
      [2, gpost],
      [3, "https://i.redd.it/m1pic.jpg", { ...gpost, num: 1, filename: "m1pic", extension: "jpg" }],
      [3, "https://i.redd.it/m2vid.mp4", { ...gpost, num: 2, filename: "m2vid", extension: "mp4" }],
    ],
  };
})();

// Real posts' output, captured anonymously on 2026-11-16 through `pnpm
// probe run` (test/captured, each file with its tool's version and
// command): gallery-dl 1.32.20's for a post, and yt-dlp 2026.10.26's for
// the link the adapter hands the post's video on by (`-ytdlp`).
const captured = (name: string): ReadonlyArray<string> =>
  (
    JSON.parse(
      fs.readFileSync(path.join(import.meta.dirname, "captured", `${name}.json`), "utf8"),
    ) as { readonly stdout: ReadonlyArray<string> }
  ).stdout;
const ytdlpOf = (name: string) =>
  JSON.parse(captured(`${name}-ytdlp`)[0]!) as { readonly [k: string]: unknown };

// What `-v` adds to a probe's log, hand-written from gallery-dl 1.32.20's
// logging (output.py, job.py) and urllib3 2's (connectionpool.py): its
// own debug lines, a line for each response, and an error's traceback.
const verboseLog = (responses: number) => [
  "[gallery-dl][debug] Version 1.32.20 - Executable",
  "[gallery-dl][debug] Configuration Files []",
  "[urllib3.connectionpool][debug] Starting new HTTPS connection (1): www.tiktok.com:443",
  ...Array.from(
    { length: responses },
    (_, i) =>
      `[urllib3.connectionpool][debug] https://www.tiktok.com:443 "GET /api/post/item_list/?cursor=${i}&msToken=secret HTTP/1.1" 200 None`,
  ),
  "[tiktok][debug] Sleeping 1.00 seconds (request)",
];

describe("a probe's requests", () => {
  it.effect(
    "runs gallery-dl verbose and reports each response its log shows, a resumed listing's as reaching the posts it passed",
    () =>
      Effect.gen(function* () {
        const profile = "https://www.tiktok.com/@jo.dance";
        // No post after the cursor: each of its two runs (`runJsonRaw`)
        // logs its responses before any post could come.
        const w = yield* walked(
          profile,
          [],
          undefined,
          { ...after(40), listing: `${profile}/posts` },
          undefined,
          { stderr: verboseLog(3) },
        );
        expect(w.calls[0]).toContain("-v");
        expect(w.requests).toEqual([1, 2, 3, 4, 5, 6].map((n) => ({ n, reached: 40 })));
      }),
  );

  it.effect(
    "reads a verbose probe's error as without -v, no debug line, request or traceback in its raw",
    () =>
      Effect.gen(function* () {
        const error = "[tiktok][error] An unexpected error occurred: KeyError - 'itemStruct'";
        const failed = yield* Effect.flip(
          walked(tiktok.link, [], undefined, undefined, undefined, {
            walk: false,
            exit: 1,
            stderr: [
              ...verboseLog(2),
              error,
              "[tiktok][debug] ",
              "Traceback (most recent call last):",
              '  File "gallery_dl/job.py", line 168, in run',
              "    msg = self.dispatch(extractor)",
              "KeyError: 'itemStruct'",
            ],
          }),
        );
        expect(failed).toEqual({
          _tag: "engine_error",
          code: "gallery_dl",
          class: { _tag: "downloader", why: "unreadable" },
          raw: error,
        });
      }),
  );
});

// Hand-written from extractor/common.py's `request`, pinterest.py, smugmug.py and tumblr.py
// at the pinned commit; Pinterest's answers as gallery-dl's issues 6513 and 9920
// quote them.
describe("a refusal or a silence gallery-dl leaves out of its last words", () => {
  const pin = "https://www.pinterest.com/pin/1/";
  const failed = ["AbortExtraction", "API request failed"] as const;
  const asked = (status: number, host = "www.pinterest.com") =>
    `[urllib3.connectionpool][debug] https://${host}:443 "GET /resource/PinResource/get/?data=secret HTTP/1.1" ${status} None`;
  const says = (body: string) => `[pinterest][debug] Server response: ${body}`;
  const blog = "https://jo.tumblr.com/";
  const tumblr = (status: number) =>
    `[urllib3.connectionpool][debug] https://api.tumblr.com:443 "GET /v2/blog/jo/info?api_key=secret HTTP/1.1" ${status} None`;
  const turnedAway = { class: { _tag: "downloader", why: "turned_away" } };
  const noAnswer = { class: { _tag: "backoff", noAnswer: true } };
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["Pinterest's 403 turns this network away", pin, failed, [asked(403), says("")], turnedAway],
    [
      "so does another country's Pinterest",
      "https://pinterest.de/pin/1/",
      failed,
      [asked(403, "pinterest.de"), says("<html>")],
      turnedAway,
    ],
    [
      "Pinterest's 403 for a private account is private",
      pin,
      failed,
      [asked(403), says('{"resource_response":{"error":{"message":"This account is private"}}}')],
      { class: { _tag: "wall", reason: "private" } },
    ],
    [
      "Pinterest's 403 for a request it no longer takes waits for a newer gallery-dl",
      pin,
      failed,
      [asked(403), says("Invalid Resource Request")],
      { class: { _tag: "downloader", why: "unreadable" } },
    ],
    [
      "Pinterest's 403 with another reason is Pinterest's words",
      pin,
      failed,
      [asked(403), says('{"resource_response":{"error":{"message":"Only for its owner"}}}')],
      { class: { _tag: "downloader", why: "answered" }, said: "Only for its owner" },
    ],
    [
      "a blog Tumblr gave once asked again isn't turned away",
      blog,
      ["KeyError", "'offset'"],
      [tumblr(403), tumblr(200)],
      { class: { _tag: "downloader", why: "unreadable" } },
    ],
    [
      "SmugMug asking to slow down with a page, which its reader takes for a missing photo, is its limit",
      "https://jo.smugmug.com/a-walk/i-aBcDeFg",
      ["NotFoundError", "Requested image could not be found"],
      [
        '[urllib3.connectionpool][debug] https://api.smugmug.com:443 "GET /api/v2/image/aBcDeFg?APIKey=secret HTTP/1.1" 429 None',
      ],
      { class: { _tag: "cooldown", on: "site" } },
    ],
    [
      "Pinterest not reached is no answer",
      pin,
      failed,
      ["[pinterest][warning]  NewConnectionError: Failed to establish a new connection: refused"],
      noAnswer,
    ],
    [
      "Tumblr's 403 with a page turns this network away",
      blog,
      ["AttributeError", "'str' object has no attribute 'get'"],
      [tumblr(403)],
      turnedAway,
    ],
    [
      "Tumblr cutting the connection is no answer",
      blog,
      ["KeyError", "'meta'"],
      ["[tumblr][warning] ('Connection aborted.', ConnectionResetError(104, 'reset by peer'))"],
      noAnswer,
    ],
  ] as const)("%s", ([, link, [error, message], stderr, expected]) =>
    Effect.gen(function* () {
      const e = yield* Effect.flip(
        walked(
          link,
          (_, args) => dataJob([[-1, { error, message }]])(args),
          undefined,
          undefined,
          undefined,
          { walk: false, stderr },
        ),
      );
      expect(e).toMatchObject(expected);
      expect(JSON.stringify(e)).not.toContain("secret");
    }),
  );
});

// Hand-written from 1.32.23's flickr.py, job.py and urllib3's log line, after
// what gallery-dl said of Flickr on 2027-01-01.  A download reads the post
// again, so it can be refused where its look-up wasn't.
it.effect(
  "a download whose site asks to slow down as gallery-dl reads its post again says so",
  () =>
    Effect.gen(function* () {
      const spawner = Layer.succeed(Spawner, {
        spawn: () =>
          Effect.succeed({
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.make(
              STARTED,
              '[urllib3.connectionpool][debug] https://api.flickr.com:443 "GET /services/rest/?photo_id=1&api_key=secret HTTP/1.1" 429 None',
              '[flickr][error] An unexpected error occurred: TypeError - can only concatenate str (not "bytes") to str. Please run gallery-dl again with the --verbose flag, copy its output and report this issue on https://codeberg.org/mikf/gallery-dl/issues .',
            ),
            exit: Effect.succeed(1),
          }),
      });
      const failed = yield* Effect.flatMap(
        gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
        (inst) =>
          inst.fetch({
            data: {
              link: "https://www.flickr.com/photos/jo/1/",
              files: [{ index: 1, ext: "jpg", name: "1" }],
            },
            picks: [{ format: "1", parts: ["image:1"] }],
            folder: path.join(scratch, "none"),
            run: runOf(),
            ending: Effect.never,
            report: {
              progress: () => Effect.void,
              notice: () => Effect.void,
              strategy: () => Effect.void,
            },
          }),
      ).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
        Effect.flip,
      );
      expect(failed).toMatchObject({ class: { _tag: "cooldown", on: "site" } });
      expect(JSON.stringify(failed)).not.toContain("secret");
    }),
);

// Hand-written from extractor/common.py's `wait` and `sleep` at the
// pinned commit, as X's, Tumblr's and Bluesky's readers call them.
it.effect("tells Sites each wait gallery-dl announces, at its longest", () =>
  Effect.gen(function* () {
    const w = yield* walked(tiktok.link, tiktok.videoOnly, undefined, undefined, undefined, {
      walk: false,
      stderr: [
        "[twitter][info] Waiting for 14 minutes until 22:47:12 (rate limit)",
        "[tumblr][info] Hourly API rate limit exceeded",
        "[tumblr][info] Waiting for 1h 0min until 23:47:13 (rate limit)",
        "[bluesky][info] Waiting for 42 seconds until 22:33:55 (rate limit)",
        "[tiktok][debug] Sleeping 1.50 seconds (request)",
      ],
    });
    expect(w.waits).toEqual([15 * 60_000, 61 * 60_000, 43_000, 1500]);
  }),
);

describe("a walk", () => {
  it.effect(
    "lists a profile's posts as entries with their whole offers, newest first, in batches",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 22 }, (_, i) => 100 - i);
        const w = yield* walked("https://x.com/jo", (l) =>
          l === "https://x.com/jo"
            ? profileHop("twitter", "https://x.com/jo/timeline")
            : tweets(ids),
        );
        // The profile's own run hops to its listing, walked under the profile's link.
        expect(w.calls.map((c) => c.at(-1))).toEqual([
          "https://x.com/jo",
          "https://x.com/jo/timeline",
        ]);
        expect(w.headers).toEqual([
          {
            link: "https://x.com/jo",
            kind: "gallery",
            newestFirst: true,
            account: "44196397",
            title: "jo",
          },
        ]);
        expect(w.batches.map((b) => b.length)).toEqual([20, 2]);
        const rows = w.batches.flat();
        expect(rows.map((r) => [r.position, r.link])).toEqual(
          ids.map((id, i) => [i + 1, `https://x.com/i/status/${id}`]),
        );
        expect(rows[0]).toMatchObject({
          isList: false,
          title: "tweet 100",
          probed: {
            offer: {
              link: "https://x.com/i/status/100",
              parts: [{ id: "image:1", kind: "image" }],
            },
          },
        });
        expect(w.cursors).toEqual([
          { ...after(20), listing: "https://x.com/jo/timeline" },
          // Its last post is read again: nothing came after it to end it.
          { position: 22, at: after(21).at, listing: "https://x.com/jo/timeline" },
        ]);
        expect(w.probe).toMatchObject({
          _tag: "probed",
          probed: { offer: { list: { link: "https://x.com/jo", kind: "gallery" }, parts: [] } },
        });
      }),
  );

  it.effect(
    "a TikTok profile walks its posts, its header naming the account by its posts' author's own id, and one with no posts, or none after its cursor, by the id its avatar's data gives",
    () =>
      Effect.gen(function* () {
        const profile = "https://www.tiktok.com/@jo.dance";
        const w = yield* walked(
          profile,
          (l) =>
            l === profile
              ? profileHop("tiktok", `${profile}/posts`)
              : tiktok.posts(["7301234567890123457", "7301234567890123456"]),
          undefined,
          undefined,
          undefined,
          { account: true },
        );
        expect(w.headers).toMatchObject([
          { link: profile, kind: "gallery", newestFirst: true, account: tiktok.author.id },
        ]);
        expect(w.batches.flat().map((r) => [r.link, r.probed?.offer.handOff?.id])).toEqual([
          ["https://www.tiktok.com/@jo.dance/video/7301234567890123457", "7301234567890123457"],
          [tiktok.own, tiktok.id],
        ]);
        const avatar = [
          [
            2,
            {
              category: "tiktok",
              subcategory: "avatar",
              id: tiktok.author.id,
              uniqueId: "jo.dance",
              user: "jo.dance",
            },
          ],
        ];
        for (const cursor of [undefined, { ...after(2), listing: `${profile}/posts` }]) {
          const none = yield* walked(
            profile,
            (l) =>
              l.endsWith("/avatar")
                ? avatar
                : l.endsWith("/posts")
                  ? []
                  : profileHop("tiktok", `${profile}/posts`),
            undefined,
            cursor,
            undefined,
            { account: true },
          );
          expect(none.headers).toMatchObject([{ link: profile, account: tiktok.author.id }]);
          expect(none.batches).toEqual([]);
        }
      }),
  );

  it.effect(
    "goes on after its cursor, counting from the top, and stops once the walk has enough",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 30 }, (_, i) => 200 - i);
        const w = yield* walked("https://x.com/jo/media", tweets(ids), () => "enough", after(40));
        expect(w.calls[0]).toEqual(expect.arrayContaining(["--post-range", "41-"]));
        expect(w.batches).toHaveLength(1);
        expect(w.batches[0]!.map((r) => r.position)).toEqual(
          Array.from({ length: 20 }, (_, i) => 41 + i),
        );
        expect(w.probe._tag).toBe("probed");
        // A profile's cursor goes straight at the listing it hopped to.
        const profile = yield* walked("https://x.com/jo", tweets(ids), () => "enough", {
          ...after(40),
          listing: "https://x.com/jo/timeline",
        });
        expect(profile.calls).toHaveLength(1);
        expect(profile.calls[0]!.at(-1)).toBe("https://x.com/jo/timeline");
        expect(profile.calls[0]).toEqual(expect.arrayContaining(["--post-range", "41-"]));
        expect(profile.batches[0]![0]).toMatchObject({ position: 41 });
      }),
  );

  // gallery-dl counts posts and links apart, and no link of a post it passes
  // over (job.py's `dispatch` at the pinned commit).
  it.effect(
    "a list of pictures, links to other sites and posts of text, walked in parts, gives every entry once, and one an older Arroxy began is given again from its top",
    () =>
      Effect.gen(function* () {
        const posts = Array.from({ length: 60 }, (_, i) => {
          const id = `p${i}`;
          const of = {
            category: "reddit",
            subcategory: "subreddit",
            id,
            permalink: `/r/sky/comments/${id}/a/`,
          };
          const picture = [
            3,
            `https://i.redd.it/${id}.jpg`,
            { ...of, filename: id, extension: "jpg" },
          ];
          const link = (n: number) => [6, `https://other.example/${id}-${n}`, of];
          return [
            [2, of],
            ...[[picture], [link(1)], [], [picture, link(1), link(2), link(3), link(4)]][i % 4]!,
          ];
        });
        const out = (_: string, args: ReadonlyArray<string>) => {
          const from = (option: string) => {
            const at = args.indexOf(option);
            return at < 0 ? 1 : Number.parseInt(args[at + 1]!);
          };
          let links = 0;
          return dataJob(
            posts
              .slice(from("--post-range") - 1)
              .flat()
              .filter((m) => m[0] !== 6 || ++links >= from("--child-range")),
          )(args);
        };
        const link = "https://www.reddit.com/r/sky/";
        const rows = (w: { readonly batches: ReadonlyArray<ReadonlyArray<Entry>> }) =>
          w.batches.flat().map((e) => [e.position, e.link]);
        const whole = rows(yield* walked(link, out));
        expect(whole).toHaveLength(105);
        const parts: Array<unknown> = [];
        let cursor: Json | undefined;
        // A batch is 20 rows, and the 20th is in the middle of a post.
        for (let n = 0; n < 6; n++) {
          const w = yield* walked(link, out, () => "enough", cursor);
          parts.push(...rows(w));
          cursor = w.cursors.at(-1);
        }
        expect(parts).toEqual(whole);
        expect(rows(yield* walked(link, out, undefined, { position: 20 }))).toEqual(whole);
      }),
  );

  it.effect(
    "an Imgur user's posts, each a link gallery-dl hands on, are entries their own probes read",
    () =>
      Effect.gen(function* () {
        // Hand-written, modeled on gallery-dl 1.32.19's `imgur` user extractor,
        // which yields each post as a link for its album or image extractor.
        const post = (id: string, isAlbum: boolean) => [
          6,
          `https://imgur.com/${isAlbum ? "a/" : ""}${id}`,
          { category: "imgur", subcategory: "user", id, is_album: isAlbum, title: `post ${id}` },
        ];
        const w = yield* walked("https://imgur.com/user/jo", [
          post("Ab1", true),
          post("Cd2", false),
        ]);
        expect(w.calls).toHaveLength(1);
        expect(w.batches.flat().map((r) => [r.position, r.link, r.isList])).toEqual([
          [1, "https://imgur.com/a/Ab1", false],
          [2, "https://imgur.com/Cd2", false],
        ]);
      }),
  );

  // A profile's own data as gallery-dl's `info` extractor prints it,
  // hand-written, modeled on 1.32.19's: Bluesky's is its `getProfile`
  // answer, X's its `_transform_user` (`id`, `name`, `nick`).
  const profileInfo = (l: string) =>
    l.startsWith("https://bsky.app/")
      ? [
          [
            2,
            {
              category: "bluesky",
              subcategory: "info",
              did: "did:plc:jo",
              handle: "jo.bsky.social",
            },
          ],
        ]
      : [[2, { category: "twitter", subcategory: "info", ...jo }]];
  it.effect(
    "an account's profile, or one of its tabs, with no posts is an empty list, its account from the profile's info, and one behind a sign-in wall waits for a sign-in; a link of another kind that prints nothing is no list",
    () =>
      Effect.gen(function* () {
        const profile = "https://bsky.app/profile/jo.bsky.social";
        const w = yield* walked(
          profile,
          (l) =>
            l.endsWith("/info")
              ? profileInfo(l)
              : l.endsWith("/media")
                ? []
                : profileHop("bluesky", `${l}/media`),
          undefined,
          undefined,
          undefined,
          { account: true },
        );
        // A run that printed nothing runs once more as one array, which
        // would carry an error gallery-dl's JSON lines leave out.
        expect(w.calls.map((c) => c.at(-1))).toEqual([
          profile,
          `${profile}/media`,
          `${profile}/media`,
          `${profile}/info`,
        ]);
        expect(w.headers).toEqual([
          { link: profile, kind: "gallery", newestFirst: true, account: "did:plc:jo" },
        ]);
        expect(w.batches).toEqual([]);
        // A tab gallery-dl prints nothing for is an empty list too, never
        // a post with no files.
        const tab = yield* walked(
          "https://x.com/jo/media",
          (l) => (l.endsWith("/info") ? profileInfo(l) : []),
          undefined,
          undefined,
          undefined,
          { account: true },
        );
        expect(tab.calls.map((c) => c.at(-1))).toEqual([
          "https://x.com/jo/media",
          "https://x.com/jo/media",
          "https://x.com/jo/info",
        ]);
        expect(tab.headers).toEqual([
          {
            link: "https://x.com/jo/media",
            kind: "gallery",
            newestFirst: true,
            account: "44196397",
          },
        ]);
        // The probe's offer names the list as its header does.
        expect(tab.probe).toMatchObject({
          _tag: "probed",
          probed: { offer: { list: tab.headers[0] } },
        });
        // A tab behind a sign-in wall is the sign-in's, never an empty list;
        // modeled on instagram.py's redirect to its login page.
        const walled = yield* Effect.flip(
          walked(
            "https://www.instagram.com/jo/reels/",
            (_, args) =>
              dataJob([
                [
                  -1,
                  {
                    error: "AbortExtraction",
                    message:
                      "HTTP redirect to login page (https://www.instagram.com/accounts/login/)",
                  },
                ],
              ])(args),
            undefined,
            undefined,
            undefined,
            { account: true },
          ),
        );
        expect(walled).toMatchObject({
          code: "sign_in",
          class: { _tag: "downloader", why: "refused" },
        });
        // A post that prints nothing, as a text-only tweet: no list, no
        // profile asked.
        const text = yield* Effect.flip(walked("https://x.com/jo/status/7", []));
        expect(text).toMatchObject({ code: "no_files" });
      }),
  );

  it.effect(
    "names the account whose page it walks by the site's own id for the page's owner, never a post's author's",
    () =>
      Effect.gen(function* () {
        // Hand-written, modeled on gallery-dl 1.32.19: on a user's page,
        // X's and Instagram's `user` is the page's owner, Bluesky's too
        // with `metadata=user`, where `author` (and Instagram's `owner_id`)
        // is a post's own, as a like's or a collab post's.
        const ann = { id: 2, name: "ann", nick: "Ann" };
        const one = (k: object) => [
          [2, k],
          [3, "https://cdn.example/a.jpg", { ...k, num: 1, filename: "a", extension: "jpg" }],
        ];
        for (const [link, post, account] of [
          [
            "https://x.com/jo/likes",
            { category: "twitter", subcategory: "likes", tweet_id: 9, author: ann, user: jo },
            "44196397",
          ],
          [
            "https://www.instagram.com/jo/posts/",
            {
              category: "instagram",
              subcategory: "posts",
              post_shortcode: "C0deX",
              owner_id: "999",
              username: "ann",
              user: { id: "1234567", username: "jo" },
            },
            "1234567",
          ],
          [
            "https://bsky.app/profile/jo.bsky.social/likes",
            {
              category: "bluesky",
              subcategory: "likes",
              post_id: "3k",
              author: { did: "did:plc:ann", handle: "ann.bsky.social" },
              user: { did: "did:plc:jo", handle: "jo.bsky.social" },
            },
            "did:plc:jo",
          ],
          // Tumblr names no account apart from its blog's name.
          [
            "https://someblog.tumblr.com/",
            { category: "tumblr", subcategory: "user", blog_name: "someblog", id: 7 },
            undefined,
          ],
        ] as const) {
          const w = yield* walked(link, one(post));
          expect([link, w.headers[0]?.account]).toEqual([link, account]);
          // Bluesky's posts name their page's owner only when asked.
          if (link.startsWith("https://bsky.app/"))
            expect(w.calls[0]).toEqual(
              expect.arrayContaining(["-o", "extractor.bluesky.metadata=user"]),
            );
        }
      }),
  );

  it.effect(
    "a link it walks that yields one post is that post, unless its extractor is a listing's",
    () =>
      Effect.gen(function* () {
        const one = yield* walked("https://x.com/jo/status/7", tweets([7]));
        expect(one.headers).toEqual([]);
        expect(one.probe).toMatchObject({
          _tag: "probed",
          // By the post's own link, as gallery-dl's data names it.
          probed: { offer: { link: "https://x.com/i/status/7", parts: [{ id: "image:1" }] } },
        });
        expect(one.probe._tag === "probed" && one.probe.probed.offer.list).toBe(undefined);
        // A timeline holding one post is still a list.
        const timeline = tweets([8]).map((m) => [
          ...m.slice(0, -1),
          { ...(m.at(-1) as object), subcategory: "timeline" },
        ]);
        const listed = yield* walked("https://x.com/jo", timeline);
        expect(listed.headers).toHaveLength(1);
        expect(listed.batches.flat().map((r) => r.link)).toEqual(["https://x.com/i/status/8"]);
        // So is one holding a single post in any of the other listings that
        // Tumblr, DeviantArt, pixiv, Reddit and Instagram have (`gallery-dl
        // --list-extractors`, 1.32.21).
        for (const subcategory of [
          "day",
          "scraps",
          "gallery-search",
          "watch",
          "watch-posts",
          "followed",
          "ranking",
          "series",
          "photos",
          "reels",
          "reposts",
          "saved",
          "stories",
          "highlights",
          "tagged",
        ]) {
          const only = tweets([9]).map((m) => [
            ...m.slice(0, -1),
            { ...(m.at(-1) as object), subcategory },
          ]);
          const other = yield* walked("https://x.com/jo", only);
          expect([subcategory, other.headers.length]).toEqual([subcategory, 1]);
        }
        // And X's and Bluesky's `media` and DeviantArt's `gallery`, names that
        // mean one post on other sites.
        for (const [category, subcategory] of [
          ["twitter", "media"],
          ["bluesky", "media"],
          ["deviantart", "gallery"],
        ]) {
          const only = tweets([9]).map((m) => [
            ...m.slice(0, -1),
            { ...(m.at(-1) as object), category, subcategory },
          ]);
          const other = yield* walked("https://x.com/jo", only);
          expect([category, other.headers.length]).toEqual([category, 1]);
        }
        // Real output (test/captured, gallery-dl 1.33.0-dev nightly 2026.10.31,
        // 2026-12-02): the first post of a DeviantArt group's folder
        // (`group-folder`) and of a Reddit user's posts (`user-submitted`,
        // signed in) is a list's.  A BBC gallery is one post whose extractor,
        // gallery-dl's own class for one gallery, as dozens of sites' are, is
        // named `gallery` as DeviantArt's listing is.
        for (const [link, name] of [
          [
            "https://www.deviantart.com/yakuzafc/gallery/A571EB89-B9EB-1299-8365-D415B5F1A7A3/3D%20renders",
            "deviantart-group-folder",
          ],
          ["https://www.reddit.com/user/astro_pettit/submitted/", "reddit-user"],
        ] as const) {
          const first = yield* walked(link, captured(name).slice(0, 2));
          expect([name, first.headers.length, first.batches.flat().length]).toEqual([name, 1, 1]);
        }
        const gallery = yield* walked(
          "https://www.bbc.co.uk/programmes/p084qtzs",
          captured("bbc-gallery"),
        );
        expect(gallery.headers).toEqual([]);
        expect(gallery.probe._tag === "probed" && gallery.probe.probed.offer).toMatchObject({
          catalog: { title: "The Timeless Children" },
        });
        expect(gallery.probe._tag === "probed" && gallery.probe.probed.offer.parts).toHaveLength(
          37,
        );
      }),
  );

  // X's ids pass 2^53, which a JSON number read as a double can't hold.  An
  // Instagram post's images are entries of yt-dlp's answer too, with no
  // formats; its videos are the ones with formats.  A Reddit text post's
  // videos (2026-12-02, signed in: Reddit refuses an anonymous visitor) are
  // in its text, all with the post's `id`.
  it.effect(
    "a post's video goes to yt-dlp by the post's exact link and yt-dlp's own id for it",
    () =>
      Effect.gen(function* () {
        for (const [asked, name] of [
          ["https://x.com/carrotsprout_/status/1577924293023133696", "x-mixed"],
          ["https://bsky.app/profile/mikf.bsky.social/post/3l46q5glfex27", "bluesky-video"],
          ["https://www.instagram.com/p/CuZLd-iMknW/", "instagram-carousel"],
          ["https://www.reddit.com/comments/zzmade", "reddit-embed"],
        ] as const) {
          const w = yield* walked(asked, captured(name));
          const offers = [
            ...(w.probe._tag === "probed" ? [w.probe.probed.offer] : []),
            ...w.batches.flat().flatMap((e) => (e.probed === undefined ? [] : [e.probed.offer])),
          ];
          const yt = ytdlpOf(name);
          const videos = Array.isArray(yt["entries"])
            ? (yt["entries"] as ReadonlyArray<{ readonly [k: string]: unknown }>).filter(
                (e) => (e["formats"] as ReadonlyArray<unknown>).length > 0,
              )
            : [yt];
          expect(
            offers.flatMap((o) => (o.handOff === undefined ? [] : [o.handOff])),
            name,
          ).toEqual(videos.map((v) => ({ link: v["webpage_url"], id: v["id"] })));
          // A video that is an entry of the post is keyed by that id too.
          const entries = w.batches.flat().filter((e) => e.probed?.offer.handOff !== undefined);
          expect(
            entries.map((e) => e.id),
            name,
          ).toEqual(entries.map((e) => e.probed!.offer.handOff!.id));
        }
      }),
  );

  it.effect(
    "a post holding one video alone is that video's item, as served, with where its site's video downloader finds it",
    () =>
      Effect.gen(function* () {
        // Its offer goes by the post's own link, which Sites keys it by.
        for (const [link, out, own, handOff] of [
          [x.link, x.videoOnly, x.own, { link: x.own, id: x.media }],
          [bsky.link, bsky.videoOnly, bsky.own, { link: bsky.own, id: "3kabcdefg2x" }],
          [reddit.link, reddit.videoOnly, reddit.permalink, { link: reddit.permalink, id: "1ab" }],
          // Its play address names no file, which a video handed off needs none of.
          [tiktok.link, tiktok.videoOnly, tiktok.own, { link: tiktok.own, id: tiktok.id }],
        ] as const)
          for (const how of [{}, { walk: false }] as const) {
            const w = yield* walked(link, out, undefined, undefined, undefined, how);
            expect(w.headers).toEqual([]);
            expect(w.probe).toMatchObject({
              _tag: "probed",
              probed: {
                offer: { link: own, handOff, parts: [{ id: "picture" }, { id: "sound:und" }] },
                data: { files: [{ index: 1 }] },
              },
            });
            expect(w.probe._tag === "probed" && w.probe.probed.offer.list).toBe(undefined);
          }
      }),
  );

  it.effect(
    "a post with images and any video, or several videos, is a post list: its images its own, each video an entry by its own id with its offer and where it's handed off",
    () =>
      Effect.gen(function* () {
        const w = yield* walked(x.link, x.mixed);
        expect(w.headers).toEqual([
          { link: x.own, kind: "post", newestFirst: false, title: "a pier" },
        ]);
        expect(w.batches.flat()).toMatchObject([
          {
            link: x.own,
            id: x.media,
            isList: false,
            position: 1,
            probed: {
              offer: {
                parts: [{ id: "picture" }, { id: "sound:und" }],
                handOff: { link: "https://x.com/i/status/11", id: x.media },
              },
              data: { files: [{ index: 2 }] },
            },
          },
          // A GIF is a picture alone, which yt-dlp can't name: gallery-dl keeps it.
          {
            link: x.own,
            id: "GaBcDeFxYz",
            position: 2,
            probed: { offer: { parts: [{ id: "picture" }] }, data: { files: [{ index: 3 }] } },
          },
        ]);
        expect(w.batches.flat()[1]!.probed!.offer).not.toHaveProperty("handOff");
        expect(w.probe).toMatchObject({
          _tag: "probed",
          probed: {
            offer: { list: { kind: "post" }, parts: [{ id: "image:1" }] },
            data: { files: [{ index: 1 }] },
          },
        });
        // Without a walk, what the post holds of its own: its images.
        const own = yield* walked(x.link, x.mixed, undefined, undefined, undefined, {
          walk: false,
        });
        expect(own.headers).toEqual([]);
        expect(own.probe).toMatchObject({
          _tag: "probed",
          probed: { offer: { parts: [{ id: "image:1" }] }, data: { files: [{ index: 1 }] } },
        });
        expect(own.probe._tag === "probed" && own.probe.probed.offer.list).toBe(undefined);
        // Two videos alone; a Reddit gallery's video, by its file's name,
        // which yt-dlp can't name either.
        const two = yield* walked(x.link, x.twoVideos);
        expect(two.batches.flat().map((e) => [e.id, e.probed?.offer.handOff?.id])).toEqual([
          [x.media, x.media],
          ["1850000000000000002", "1850000000000000002"],
        ]);
        // A link the post hands on, as to another site's video, is an
        // entry of the post too.
        const handing = yield* walked(x.link, x.handing);
        expect(handing.headers).toMatchObject([{ link: x.own, kind: "post" }]);
        expect(handing.batches.flat()).toEqual([
          { link: "https://www.youtube.com/watch?v=aaaaaaaaaaa", isList: false, position: 1 },
        ]);
        const gallery = yield* walked(reddit.link, reddit.gallery);
        expect(gallery.headers).toMatchObject([{ kind: "post" }]);
        expect(gallery.batches.flat()).toMatchObject([
          { id: "m2vid", probed: { offer: { parts: [{ id: "picture" }, { id: "sound:und" }] } } },
        ]);
        expect(gallery.batches.flat()[0]!.probed!.offer).not.toHaveProperty("handOff");
      }),
  );

  it.effect(
    "given an own id, a post's probe answers that video alone, gone once the post lacks it",
    () =>
      Effect.gen(function* () {
        const one = yield* walked(x.link, x.mixed, undefined, undefined, undefined, {
          own: "GaBcDeFxYz",
        });
        expect(one.calls[0]).not.toEqual(expect.arrayContaining(["--post-range"]));
        expect(one.probe).toMatchObject({
          _tag: "probed",
          probed: { offer: { parts: [{ id: "picture" }] }, data: { files: [{ index: 3 }] } },
        });
        const gone = yield* Effect.flip(
          walked(x.link, x.mixed, undefined, undefined, undefined, { own: "1850000000000000099" }),
        );
        expect(gone).toEqual({ _tag: "gone" });
      }),
  );

  // Hand-written, modeled on instagram.py's files: a CDN link carries its
  // expiry as `oe`, hex unix seconds (2026-12-01T00:00:00Z, 2026-12-03T12:00:00Z).
  const signed = (() => {
    const post = {
      category: "instagram",
      shortcode: "C0deX",
      post_url: "https://www.instagram.com/p/C0deX/",
    };
    const image = (n: number, query: string) => [
      3,
      `https://scontent.cdninstagram.com/v/t51/${n}.jpg?${query}`,
      { ...post, filename: `img${n}`, extension: "jpg", num: n },
    ];
    return {
      post,
      writtenOut: image(4, "Expires=20261224120000"),
      early: image(1, "_nc_ht=x&oe=6B0E0E00&oh=aa"),
      late: image(2, "oe=6B1159C0"),
      unsigned: image(3, "_nc_ht=x"),
    };
  })();

  it.effect(
    "a post's probe is stale when its earliest offered file's link says it expires, and not otherwise",
    () =>
      Effect.gen(function* () {
        const at = (messages: ReadonlyArray<unknown>) =>
          walked(x.link, [[2, signed.post], ...messages], undefined, undefined, undefined, {
            walk: false,
          }).pipe(Effect.map((w) => (w.probe._tag === "probed" ? w.probe.probed.staleAt : "?")));
        expect(yield* at([signed.late, signed.early, signed.unsigned])).toBe(
          "2026-12-01T00:00:00Z",
        );
        expect(yield* at([signed.late])).toBe("2026-12-03T12:00:00Z");
        expect(yield* at([signed.unsigned])).toBe(undefined);
        // A CDN that writes the date out in digits says no unix time.
        expect(yield* at([signed.writtenOut])).toBe(undefined);
        expect(yield* at([signed.writtenOut, signed.late])).toBe("2026-12-03T12:00:00Z");
        // A profile's row carries its post's own, which its item probe skips.
        const listed = yield* walked("https://www.instagram.com/jo/posts/", [
          [2, { ...signed.post, subcategory: "posts" }],
          ...[signed.late].map((m) => [
            ...m.slice(0, -1),
            { ...(m.at(-1) as object), subcategory: "posts" },
          ]),
        ]);
        expect(listed.batches.flat()[0]).toMatchObject({
          probed: { staleAt: "2026-12-03T12:00:00Z" },
        });
      }),
  );

  it.effect(
    "never runs gallery-dl's own ytdl downloader, and offers no `ytdl:` file that has no hand-off to yt-dlp",
    () =>
      Effect.gen(function* () {
        const w = yield* walked(reddit.link, reddit.videoOnly);
        expect(w.calls[0]!.join(" ")).toContain("-o downloader.ytdl.enabled=false");
        // A Reddit file with no `id` to hand off by, and one with no permalink to hand off at.
        const [meta, file] = reddit.videoOnly as ReadonlyArray<ReadonlyArray<unknown>>;
        const { id: _id, ...noId } = file![2] as { readonly id: string };
        const { permalink: _p, ...noLink } = file![2] as { readonly permalink: string };
        for (const kwdict of [noId, noLink]) {
          const lost = yield* Effect.flip(
            walked(reddit.link, [meta, [3, file![1], kwdict]], undefined, undefined, undefined, {
              walk: false,
            }),
          );
          // Left out and said so: the post holds nothing else.
          expect(lost).toMatchObject({
            _tag: "engine_error",
            code: "files_unsupported",
            params: { count: 1, names: expect.stringMatching(/\.mp4$/) },
          });
        }
      }),
  );

  it.effect(
    "a profile lists a post that is a post list as a list row carrying what its own walk would list, and one holding one video alone as its video's item",
    () =>
      Effect.gen(function* () {
        const listed = yield* walked("https://www.reddit.com/r/pics/", [
          ...tweets([5]),
          ...[...reddit.gallery, ...reddit.videoOnly].map((m) => [
            ...m.slice(0, -1),
            { ...(m.at(-1) as object), subcategory: "subreddit" },
          ]),
        ]);
        expect(listed.batches.flat()).toMatchObject([
          { link: "https://x.com/i/status/5", isList: false },
          {
            link: "https://www.reddit.com/r/pics/comments/1cd/two/",
            isList: true,
            listKind: "post",
            position: 2,
          },
          {
            link: reddit.permalink,
            isList: false,
            position: 3,
            probed: { offer: { handOff: { link: reddit.permalink, id: "1ab" } } },
          },
        ]);
        expect(listed.batches.flat()[1]).not.toHaveProperty("probed");
        // The post list's row carries its listing, the same as a walk of
        // the post itself gives, which its walk takes instead.
        const post = yield* walked(
          "https://www.reddit.com/r/pics/comments/1cd/two/",
          reddit.gallery,
        );
        if (post.probe._tag !== "probed") return expect.unreachable();
        expect(listed.batches.flat()[1]!.listed).toEqual({
          probed: post.probe.probed,
          entries: post.batches.flat(),
          cursor: post.cursors.at(-1),
        });
        expect(post.probe.probed.offer.list).toEqual(post.headers[0]);
      }),
  );

  // Real Wikimedia Commons output (test/captured, gallery-dl 1.33.0-dev
  // nightly 2026.10.31, 2026-11-30): one File page prints its post header
  // once for each version of the file, four times alike.
  it.effect(
    "offers a Wikimedia Commons file page, which repeats its post header for each older version, as one image, its current version, and not a list",
    () =>
      Effect.gen(function* () {
        const page = "https://commons.wikimedia.org/wiki/File:Example.jpg";
        const w = yield* walked(page, captured("wikimedia-file"));
        expect(w.headers).toEqual([]);
        expect(w.batches).toEqual([]);
        expect(w.probe._tag === "probed" && w.probe.probed.offer).toMatchObject({
          link: page,
          catalog: { date: "2010-03-14" },
          parts: [{ id: "image:1" }],
          formats: [{ container: "jpg" }],
        });
        expect(w.probe._tag === "probed" && w.probe.probed.offer.list).toBe(undefined);
        // The same link probed with no walk offers the same one image.
        const bare = yield* walked(
          page,
          captured("wikimedia-file"),
          undefined,
          undefined,
          undefined,
          {
            walk: false,
          },
        );
        expect(bare.probe._tag === "probed" && bare.probe.probed.offer).toMatchObject({
          parts: [{ id: "image:1" }],
          formats: [{ container: "jpg" }],
        });
      }),
  );

  // Hand-written from that File page's first version and gallery-dl 1.32.23's
  // extractor (wikimedia.py): an article prints each of its pictures so, with
  // the article as `page`.
  it.effect("lists a wiki article's pictures, each by its own page, under the article's name", () =>
    Effect.gen(function* () {
      // A drawing is one too: without a kind, a list that leaves pictures out would take it.
      const files = ["Box_kite.jpg", "Kite_reel.jpg", "Kite_parts.svg"];
      const of = (file: string) =>
        captured("wikimedia-file")
          .slice(0, 2)
          .map((line) =>
            line
              .replaceAll('"page":"File:Example.jpg"', '"page":"Kite_flying"')
              .replaceAll("Example.jpg", file)
              .replaceAll('"extension":"jpg"', `"extension":"${file.split(".")[1]!}"`),
          );
      const w = yield* walked("https://en.wikipedia.org/wiki/Kite_flying", files.flatMap(of));
      expect(w.headers).toMatchObject([{ title: "Kite flying", newestFirst: false }]);
      expect(w.batches.flat()).toMatchObject(
        files.map((file) => ({
          link: `https://commons.wikimedia.org/wiki/File:${file}`,
          isList: false,
          probed: { offer: { parts: [{ id: "image:1" }] } },
        })),
      );
    }),
  );

  // Real Imgur output (test/captured, gallery-dl 1.33.0-dev nightly
  // 2026.10.31, 2026-12-02): an album prints a post header before each of
  // its 19 images, each the image's own data, untitled, with the album's,
  // titled "138", under `album`.
  it.effect(
    "offers a real Imgur album as one post of its images in order, titled by the album, and not a list",
    () =>
      Effect.gen(function* () {
        const album = "https://imgur.com/a/TcBmP";
        for (const how of [{}, { walk: false }] as const) {
          const w = yield* walked(
            album,
            captured("imgur-album"),
            undefined,
            undefined,
            undefined,
            how,
          );
          expect(w.headers).toEqual([]);
          expect(w.batches).toEqual([]);
          const offer = w.probe._tag === "probed" ? w.probe.probed.offer : undefined;
          expect(offer).toMatchObject({
            link: album,
            catalog: { title: "138", date: "2015-10-09" },
          });
          expect(offer?.list).toBe(undefined);
          expect(offer?.parts).toHaveLength(19);
          expect(
            w.probe._tag === "probed" &&
              (w.probe.probed.data as { files: ReadonlyArray<{ name: string }> }).files
                .slice(0, 3)
                .map((f) => f.name),
          ).toEqual(["693j2Kr", "ZNalkAC", "lMox9Ek"]);
        }
      }),
  );

  // Real Tumblr, DeviantArt and Instagram output (test/captured, gallery-dl
  // 1.32.21, 2026-11-29; Instagram signed in with the dev cookie store's
  // throwaway): a post with no file, such as a blog's text post, gets no row.
  // The Instagram profile's hop to its posts is written out, not captured.
  it.effect(
    "reads a real Tumblr blog as a list of its posts that have files, newest first, and a real post as its pictures in order, by its blog, with no title of its own",
    () =>
      Effect.gen(function* () {
        const blog = "https://staff.tumblr.com/";
        const w = yield* walked(blog, captured("tumblr-blog"));
        expect(w.headers).toMatchObject([
          { link: blog, kind: "gallery", newestFirst: true, title: "staff" },
        ]);
        // The blog's newest post is text alone, so the first row is the one before it.
        expect(w.batches.flat().map((r) => [r.position, r.link, r.date])).toEqual([
          [1, "https://staff.tumblr.com/post/828009069026721792", "2026-09-17"],
        ]);
        const post = "https://staff.tumblr.com/post/828009069026721792";
        const p = yield* walked(post, captured("tumblr-post"), undefined, undefined, undefined, {
          walk: false,
        });
        expect(p.probe).toMatchObject({
          _tag: "probed",
          probed: {
            offer: {
              link: post,
              catalog: { uploader: "staff", date: "2026-09-17" },
              outputs: ["media"],
              parts: [{ id: "image:1" }, { id: "image:2" }, { id: "image:3" }, { id: "image:4" }],
              formats: [
                { container: "png" },
                { container: "gif" },
                { container: "gif" },
                { container: "gif" },
              ],
            },
          },
        });
        expect(p.probe._tag === "probed" && p.probe.probed.offer.catalog.title).toBe(undefined);
      }),
  );

  // Real Reddit output (test/captured, gallery-dl 1.32.21, 2026-11-29), signed
  // in with the dev cookie store's throwaway: Reddit refuses an anonymous visitor.
  // A sorted subreddit's messages name their extractor `subreddit-top`.
  it.effect(
    "reads a real Reddit top listing as a list titled by its subreddit, in the site's ranking and not by date, and its posts as rows by their authors; the same link as `new` is newest first",
    () =>
      Effect.gen(function* () {
        const top = "https://www.reddit.com/r/aww/top/";
        const w = yield* walked(top, captured("reddit-top"));
        expect(w.headers).toMatchObject([
          { link: top, kind: "gallery", newestFirst: false, changes: true, title: "aww" },
        ]);
        expect(
          w.batches
            .flat()
            .map((r) => [r.position, r.link, r.date, r.catalog?.title, r.catalog?.uploader]),
        ).toEqual([
          [
            1,
            "https://www.reddit.com/r/aww/comments/1y7vvl1/my_soon_to_be_17_year_old_on_his_cat_pillow/",
            "2026-11-28",
            "My soon to be 17 year old on his Cat Pillow",
            "AnthMosk",
          ],
          [
            2,
            "https://www.reddit.com/r/aww/comments/1y7n90h/i_swear_their_eyes_get_physically_bigger_when/",
            "2026-11-28",
            "I swear their eyes get physically bigger when they beg for food 👀",
            "ProudnotLoud",
          ],
          [
            3,
            "https://www.reddit.com/r/aww/comments/1y825yf/caught_my_cat_blepping/",
            "2026-11-29",
            "Caught my cat blepping",
            "LaraMeiLin",
          ],
          [
            4,
            "https://www.reddit.com/r/aww/comments/1y7y46o/aww/",
            "2026-11-28",
            "aww",
            "cowcowcowcow123",
          ],
        ]);
        // `new` is Reddit's date order; the capture's messages renamed, the
        // posts being the same (Reddit refused a `new` link when captured).
        const news = yield* walked(
          "https://www.reddit.com/r/aww/new/",
          captured("reddit-top").map((l) => l.replaceAll('"subreddit-top"', '"subreddit-new"')),
        );
        expect(news.headers).toMatchObject([{ kind: "gallery", newestFirst: true, title: "aww" }]);
        expect(news.headers[0]).not.toHaveProperty("changes");
      }),
  );

  it.effect(
    "reads a real Reddit gallery as its pictures in order, and a real Reddit video post as one video handed on to yt-dlp by the post's id",
    () =>
      Effect.gen(function* () {
        const gallery = yield* walked(
          "https://www.reddit.com/comments/1y4sxx0",
          captured("reddit-gallery"),
          undefined,
          undefined,
          undefined,
          { walk: false },
        );
        expect(gallery.probe).toMatchObject({
          _tag: "probed",
          probed: {
            offer: {
              link: "https://www.reddit.com/r/pics/comments/1y4sxx0/oc_dubais_changes_over_22_years_photographed_from/",
              catalog: { uploader: "astro_pettit", date: "2026-11-25" },
              parts: [{ id: "image:1" }, { id: "image:2" }, { id: "image:3" }],
              formats: [{ container: "jpeg" }, { container: "jpeg" }, { container: "jpeg" }],
            },
            data: {
              files: [
                { name: "7wj74w81gn3i1" },
                { name: "3os3p712gn3i1" },
                { name: "ynbp6at2gn3i1" },
              ],
            },
          },
        });
        const video = yield* walked(
          "https://www.reddit.com/comments/1y5h4oz",
          captured("reddit-video"),
          undefined,
          undefined,
          undefined,
          { walk: false },
        );
        const permalink = "https://www.reddit.com/r/Unexpected/comments/1y5h4oz/perfect_painting/";
        expect(video.probe).toMatchObject({
          _tag: "probed",
          probed: {
            offer: {
              link: permalink,
              catalog: { title: "Perfect painting", uploader: "Crypto_crafy", date: "2026-11-25" },
              parts: [{ id: "picture" }, { id: "sound:und" }],
              formats: [{ container: "mp4" }],
              handOff: { link: permalink, id: "1y5h4oz" },
            },
          },
        });
      }),
  );

  it.effect(
    "reads a real DeviantArt tag as a list of deviations, each by its artist as the site spells it, and a real deviation as one picture",
    () =>
      Effect.gen(function* () {
        const tag = "https://www.deviantart.com/tag/landscape";
        const w = yield* walked(tag, captured("deviantart-tag"));
        // The tag's own name, not its first artist's, and in the site's ranking,
        // not by date: the three dates below run 2020, 2017, 2022.
        expect(w.headers).toMatchObject([
          { link: tag, kind: "gallery", newestFirst: false, changes: true, title: "landscape" },
        ]);
        expect(
          w.batches
            .flat()
            .map((r) => [r.position, r.link, r.catalog?.title, r.catalog?.uploader, r.date]),
        ).toEqual([
          [
            1,
            "https://www.deviantart.com/jordangrimmer/art/Landscape-Digital-Painting-Tutorial-854840766",
            "Landscape Digital Painting Tutorial",
            "jordangrimmer",
            "2020-09-11",
          ],
          [
            2,
            "https://www.deviantart.com/mleth/art/Range-654611924",
            "Range",
            "MLeth",
            "2017-01-01",
          ],
          [
            3,
            "https://www.deviantart.com/mr-singh-art/art/Valley-912125031",
            "Valley",
            "Mr-Singh-Art",
            "2022-04-05",
          ],
        ]);
        const deviation =
          "https://www.deviantart.com/jordangrimmer/art/Landscape-Digital-Painting-Tutorial-854840766";
        const d = yield* walked(
          deviation,
          captured("deviantart-deviation"),
          undefined,
          undefined,
          undefined,
          { walk: false },
        );
        expect(d.probe).toMatchObject({
          _tag: "probed",
          probed: {
            offer: {
              link: deviation,
              catalog: {
                title: "Landscape Digital Painting Tutorial",
                uploader: "jordangrimmer",
                date: "2020-09-11",
              },
              parts: [{ id: "image:1" }],
              formats: [{ container: "jpg" }],
            },
          },
        });
      }),
  );

  // Reddit's home feed and a date-sorted search, hand-written from gallery-dl
  // 1.32.21's reddit.py (the throwaway's home feed lists nothing, and Reddit
  // refuses a signed-in search): the capture of a `/top/` listing, its
  // subcategory renamed.
  it.effect(
    "a Reddit home feed is titled Home and is a ranking unless it is the new sort, and a search reads newest first only when its link sorts by date",
    () =>
      Effect.gen(function* () {
        const as = (subcategory: string) =>
          captured("reddit-top").map((l) =>
            l.replaceAll('"subreddit-top"', JSON.stringify(subcategory)),
          );
        const header = (link: string, subcategory: string) =>
          walked(link, as(subcategory)).pipe(Effect.map((w) => w.headers[0]));
        expect(yield* header("https://www.reddit.com/best/", "home-best")).toMatchObject({
          newestFirst: false,
          changes: true,
          title: "Home",
        });
        expect(yield* header("https://www.reddit.com/", "home")).toMatchObject({
          newestFirst: false,
          changes: true,
          title: "Home",
        });
        expect(yield* header("https://www.reddit.com/new/", "home-new")).toMatchObject({
          newestFirst: true,
          title: "Home",
        });
        // The site-wide search and `popular` are taken by the same extractor, and are not the home feed.
        expect(yield* header("https://www.reddit.com/search/?q=cat", "home-search")).toMatchObject({
          newestFirst: false,
          changes: true,
          title: "cat",
        });
        expect(
          yield* header("https://www.reddit.com/search/?q=cat&sort=new", "home-search"),
        ).toMatchObject({ newestFirst: true, title: "cat" });
        expect((yield* header("https://www.reddit.com/popular/", "home-popular"))?.title).not.toBe(
          "Home",
        );
        const search = (query: string) =>
          header(`https://www.reddit.com/r/aww/search/?q=cat${query}`, "subreddit-search");
        expect(yield* search("&sort=new")).toMatchObject({ newestFirst: true, title: "cat" });
        expect(yield* search("&sort=new")).not.toHaveProperty("changes");
        expect(yield* search("")).toMatchObject({ newestFirst: false, changes: true });
        expect(yield* search("&sort=top")).toMatchObject({ newestFirst: false, changes: true });
      }),
  );

  // X's and Bluesky's own search, hand-written from gallery-dl's
  // twitter.py and bluesky.py (`TwitterSearchExtractor` and
  // `BlueskySearchExtractor`, subcategory `search`): the capture of a Reddit
  // `/top/` listing, its category and subcategory renamed.
  it.effect("reads X's and Bluesky's search as a list of kind search", () =>
    Effect.gen(function* () {
      const kindOf = (link: string, category: string) =>
        walked(
          link,
          captured("reddit-top").map((l) =>
            l
              .replaceAll('"subreddit-top"', '"search"')
              .replaceAll('"category":"reddit"', `"category":${JSON.stringify(category)}`),
          ),
        ).pipe(Effect.map((w) => w.headers[0]?.kind));
      expect(yield* kindOf("https://x.com/search?q=lofi+mix", "twitter")).toBe("search");
      expect(yield* kindOf("https://bsky.app/search?q=lofi+mix", "bluesky")).toBe("search");
    }),
  );

  // Hand-written from gallery-dl's twitter.py and bluesky.py: X's
  // `TwitterHashtagExtractor` prints only a link to X's search for the tag,
  // whose posts are a `search`'s, and `BlueskyHashtagExtractor` prints the
  // posts itself.
  it.effect("lists a hashtag's posts under its own link, named by its tag and never a search", () =>
    Effect.gen(function* () {
      const posts = (category: string, subcategory: string, ids = [3, 2]) =>
        tweets(ids).map((m) => [
          ...m.slice(0, -1),
          { ...(m.at(-1) as object), category, subcategory },
        ]);
      const x = "https://x.com/hashtag/Cats";
      const search = "https://x.com/search?q=%23Cats";
      const onX = (l: string) =>
        l === x
          ? [[6, search, { category: "twitter", subcategory: "hashtag" }]]
          : posts("twitter", "search");
      const w = yield* walked(x, onX);
      expect(w.batches.flat().map((r) => r.link)).toEqual([
        "https://x.com/i/status/3",
        "https://x.com/i/status/2",
      ]);
      const of = { kind: "gallery", newestFirst: true, title: "Cats" };
      expect(w.headers).toMatchObject([{ link: x, ...of }]);
      // One that goes on reads the search at once, and is still the hashtag's.
      expect(w.cursors.at(-1)).toMatchObject({ listing: search });
      const on = yield* walked(x, onX, undefined, {
        listing: search,
        position: 1,
        at: { posts: 1, links: 0, rows: 1 },
      });
      expect(on.calls.map((c) => c.at(-1))).toEqual([search]);
      expect(on.headers).toMatchObject([{ link: x, ...of }]);

      const sky = "https://bsky.app/hashtag/Cats";
      // One post is still a list of it.
      const b = yield* walked(sky, posts("bluesky", "hashtag", [3]));
      expect(b.headers).toMatchObject([{ link: sky, ...of }]);
    }),
  );

  // A list a term picks is named by it, whatever the link adds: a sort, a
  // page of the tag, an encoded name; one that names none keeps the old title.
  it.effect("names a list of a tag, a search or a subreddit by what its link names", () =>
    Effect.gen(function* () {
      const one = (category: string, subcategory: string) =>
        tweets([3]).map((m) => [
          ...m.slice(0, -1),
          { ...(m.at(-1) as object), category, subcategory },
        ]);
      for (const [link, category, subcategory, title] of [
        ["https://www.reddit.com/r/aww/top/?t=week", "reddit", "subreddit", "aww"],
        ["https://www.pixiv.net/en/tags/%E9%A2%A8%E6%99%AF/artworks", "pixiv", "tag", "風景"],
        ["https://www.deviantart.com/search?q=cats", "deviantart", "search", "cats"],
        ["https://staff.tumblr.com/tagged/new%20features", "tumblr", "tag", "new features"],
        ["https://mastodon.social/tags/r", "mastodon", "hashtag", "r"],
      ] as const) {
        const w = yield* walked(link, one(category, subcategory));
        expect(w.headers[0]?.title).toBe(title);
      }
    }),
  );

  // `with_replies` listed an account's posts too until gallery-dl 1.32.23.
  it.effect(
    "names a list of one of an X account's tabs by the account and the tab, whoever wrote its first post, even one post long, and its page and Media by the account alone",
    () =>
      Effect.gen(function* () {
        const ann = { id: 2, name: "ann", nick: "Ann" };
        for (const [tab, subcategory, title] of [
          ["/with_replies", "with-replies", "jo - Replies"],
          ["/tweets", "tweets", "jo - Posts and replies"],
          ["/posts", "tweets", "jo - Posts"],
          ["/reposts", "reposts", "jo - Reposts"],
          ["/highlights", "highlights", "jo - Highlights"],
          ["/articles", "articles", "jo - Articles"],
          ["/likes", "likes", "jo - Likes"],
          ["/media", "media", "jo"],
          ["", "timeline", "jo"],
        ] as const) {
          const author = title === "jo" ? jo : ann;
          const one = tweets([3]).map((m) => [
            ...m.slice(0, -1),
            { ...(m.at(-1) as object), author, subcategory },
          ]);
          const w = yield* walked(`https://x.com/jo${tab}`, one);
          expect([tab, w.headers[0]?.title]).toEqual([tab, title]);
        }
      }),
  );

  it.effect(
    "reads a real signed-in Instagram profile as its posts, a reel as a video handed to yt-dlp by its code, and a carousel as a list of its files",
    () =>
      Effect.gen(function* () {
        const profile = "https://www.instagram.com/instagram/";
        const w = yield* walked(profile, (l) =>
          l === profile
            ? profileHop("instagram", "https://www.instagram.com/instagram/posts/")
            : captured("instagram-posts"),
        );
        expect(w.headers).toMatchObject([
          {
            link: profile,
            kind: "gallery",
            newestFirst: true,
            account: "25025320",
            title: "instagram",
          },
        ]);
        const rows = w.batches.flat();
        expect(rows.map((r) => [r.position, r.link, r.isList, r.date])).toEqual([
          [1, "https://www.instagram.com/p/DgLBIFYxY4O/", false, "2026-11-25"],
          [2, "https://www.instagram.com/p/DgIxT9JG6no/", true, "2026-11-24"],
        ]);
        expect(rows[0]!.probed?.offer).toMatchObject({
          handOff: { link: "https://www.instagram.com/p/DgLBIFYxY4O/", id: "DgLBIFYxY4O" },
        });
        // The carousel's first file is a picture, its own offer; its second is
        // a video, yt-dlp's entry for its own shortcode.
        expect(rows[1]!.listed?.probed.offer).toMatchObject({
          parts: [{ id: "image:1" }],
          formats: [{ container: "jpg" }],
        });
        expect(rows[1]!.listed?.entries).toHaveLength(1);
        expect(rows[1]!.listed?.entries?.[0]).toMatchObject({
          id: "DgIw70tDUfE",
          probed: {
            offer: {
              handOff: { link: "https://www.instagram.com/p/DgIxT9JG6no/", id: "DgIw70tDUfE" },
            },
          },
        });
      }),
  );

  // Pixiv asks for a token its own `oauth:pixiv` run makes, and Reddit
  // refused the probe's exit (test/captured, anonymous, 2026-11-29).
  it.effect(
    "a real pixiv link that needs a refresh token is not a sign-in Arroxy can ask for, and a real Reddit link its network refuses an anonymous visitor is a sign-in to ask for, with the site's words kept",
    () =>
      Effect.gen(function* () {
        const refused = (name: string) => {
          const { runs } = JSON.parse(
            fs.readFileSync(path.join(import.meta.dirname, "captured", `${name}.json`), "utf8"),
          ) as { readonly runs: ReadonlyArray<{ readonly stdout: ReadonlyArray<string> }> };
          return (args: ReadonlyArray<string>) => runs[jsonl(args) ? 0 : 1]!.stdout;
        };
        const pixiv = yield* probed(
          "https://www.pixiv.net/en/artworks/100000000",
          refused("pixiv-token-wall"),
          runOf(),
        );
        // A cookie sign-in is never what pixiv wants, so no identity is asked for.
        expect(failure(pixiv.result)).toMatchObject({
          code: "token_sign_in_not_supported_yet",
          class: { _tag: "final" },
          raw: expect.stringContaining("'refresh-token' required"),
        });
        const reddit = yield* probed(
          "https://www.reddit.com/r/aww/comments/1p0000/x/",
          refused("reddit-network-block"),
          runOf(),
        );
        // Reddit's block is what an anonymous visitor meets from any address,
        // and a sign-in passes: the account's to give, never another network's.
        expect(failure(reddit.result)).toMatchObject({
          code: "sign_in",
          class: { _tag: "wall", reason: "sign_in" },
          raw: expect.stringContaining("blocked by network security"),
          said: "You've been blocked by network security.",
        });
      }),
  );

  // Bug: a video pin's one file, a `ytdl:` link to its HLS playlist, had no
  // hand-off, so the pin's offer was empty (test/captured, anonymous,
  // 2026-12-02: the pin is yt-dlp's own test pin, which yt-dlp ids by the
  // pin's id at its `/pin/<id>/` link).
  it.effect(
    "a real Pinterest video pin is one video handed off to the site's video downloader at the pin's own link, by the pin's id",
    () =>
      Effect.gen(function* () {
        const runs = (name: string) => {
          const { runs } = JSON.parse(
            fs.readFileSync(path.join(import.meta.dirname, "captured", `${name}.json`), "utf8"),
          ) as { readonly runs: ReadonlyArray<{ readonly stdout: ReadonlyArray<string> }> };
          return (args: ReadonlyArray<string>) => runs[jsonl(args) ? 0 : 1]!.stdout;
        };
        const link = "https://www.pinterest.com/pin/664281013778109217/";
        // Asked by its link with a slug, the pin is still handed off at its own.
        for (const asked of [link, "https://www.pinterest.com/pin/origami--664281013778109217/"]) {
          const pin = yield* probed(asked, runs("pinterest-video-pin"), runOf());
          expect(pin.result).toMatchObject({
            _tag: "Success",
            value: {
              _tag: "probed",
              probed: {
                offer: {
                  parts: [{ id: "picture" }, { id: "sound:und" }],
                  handOff: { link, id: "664281013778109217" },
                },
              },
            },
          });
        }
      }),
  );

  // A story pin's videos each have a `media_id` of their own, and yt-dlp
  // answers the pin with its first video alone, so none can be handed off.
  // Hand-written: the captured video pin's file given a `media_id`, as
  // gallery-dl's `_extract_story` gives each page's video.
  it.effect(
    "a Pinterest story pin's video, which has a media id of its own, isn't handed off at the pin, and is named as a file Arroxy can't download",
    () =>
      Effect.gen(function* () {
        const { runs } = JSON.parse(
          fs.readFileSync(
            path.join(import.meta.dirname, "captured", "pinterest-video-pin.json"),
            "utf8",
          ),
        ) as { readonly runs: ReadonlyArray<{ readonly stdout: ReadonlyArray<string> }> };
        const story = runs[0]!.stdout.map((line) => {
          const m = JSON.parse(line) as Array<any>;
          return m[0] === 3 ? JSON.stringify([3, m[1], { ...m[2], media_id: "5551234" }]) : line;
        });
        const pin = yield* probed(
          "https://www.pinterest.com/pin/664281013778109217/",
          (args) => (jsonl(args) ? story : runs[1]!.stdout),
          runOf(),
        );
        expect(failure(pin.result)).toMatchObject({
          code: "files_unsupported",
          params: { count: 1 },
        });
      }),
  );

  // TikTok's page came back without its data (its challenge's answer
  // expired in the wait; test/captured, anonymous, 2026-12-02): gallery-dl
  // never read the post or the profile, so neither is "nothing to download".
  it.effect(
    "a real TikTok post or profile whose page gallery-dl couldn't read answers its logged error as unreadable, never as nothing to download, where a profile with no posts is still nothing to download",
    () =>
      Effect.gen(function* () {
        const capture = (name: string) =>
          JSON.parse(
            fs.readFileSync(path.join(import.meta.dirname, "captured", `${name}.json`), "utf8"),
          ) as {
            readonly runs: ReadonlyArray<{
              readonly stdout: ReadonlyArray<string>;
              readonly stderr: ReadonlyArray<string>;
            }>;
          };
        const unreadable = { _tag: "downloader", why: "unreadable" };
        const post = capture("tiktok-post-challenge").runs;
        const read = yield* Effect.flip(
          walked(
            "https://www.tiktok.com/@memezar/video/7449708266168274208",
            (_, args) => post[jsonl(args) ? 0 : 1]!.stdout,
            undefined,
            undefined,
            runOf(),
            { walk: false, stderr: post[1]!.stderr },
          ),
        );
        expect(read).toMatchObject({
          code: "gallery_dl",
          class: unreadable,
          raw: "[tiktok][error] https://www.tiktok.com/@memezar/video/7449708266168274208: Failed to extract post (JSONDecodeError: Expecting value: line 1 column 1 (char 0))",
        });
        const profile = capture("tiktok-walk-challenge").runs;
        const walk = yield* Effect.flip(
          walked(
            "https://www.tiktok.com/@memezar/posts",
            (_, args) => profile[jsonl(args) ? 0 : 1]!.stdout,
            undefined,
            undefined,
            runOf(),
            { stderr: profile[1]!.stderr },
          ),
        );
        expect(walk).toMatchObject({
          code: "gallery_dl",
          class: unreadable,
          raw: expect.stringContaining("JSONDecodeError"),
        });
        // Hand-written from tiktok.py at the pin (`_check_status_code`, status
        // 10222 with no videos): an error it logs for a profile with no
        // posts, then exits 0 having printed nothing.
        const none = yield* Effect.flip(
          walked(
            "https://www.tiktok.com/@jo.dance/posts",
            (_, args) => (jsonl(args) ? [] : ["[]"]),
            undefined,
            undefined,
            runOf(),
            {
              stderr: [
                "[tiktok][error] https://www.tiktok.com/@jo.dance: Login required to access this profile, or this profile has no videos posted",
              ],
            },
          ),
        );
        expect(none).toMatchObject({
          code: "no_files",
          class: { _tag: "downloader", why: "nothing" },
        });
      }),
  );

  // Hand-written from gallery-dl 1.32.21's `tiktok.py`: its readers log
  // TikTok's status (`_check_status_code`); a post's then exits 0 having
  // printed nothing, and a profile's raises "could not extract rehydration
  // data" (`_extract_rehydration_data_user`), which `-j` prints as an error
  // that names no cause.
  it.effect(
    "a TikTok post's or profile's status the reader logged is the run's error, past an empty answer and past gallery-dl's own error that names no cause",
    () =>
      Effect.gen(function* () {
        const post = yield* Effect.flip(
          walked(
            "https://www.tiktok.com/@a/video/1",
            (_, args) => (jsonl(args) ? [] : ["[]"]),
            undefined,
            undefined,
            runOf(),
            {
              walk: false,
              stderr: [
                "[tiktok][error] https://www.tiktok.com/@a: User account could not be found",
              ],
            },
          ),
        );
        expect(post).toEqual({ _tag: "gone" });
        const profile = yield* Effect.flip(
          walked(
            "https://www.tiktok.com/@a/posts",
            [
              [
                -1,
                {
                  error: "ExtractionError",
                  message: "https://www.tiktok.com/@a: could not extract rehydration data",
                },
              ],
            ],
            undefined,
            undefined,
            runOf(),
            {
              stderr: [
                "[tiktok][error] https://www.tiktok.com/@a: Region locked - Try downloading with a VPN/proxy connection",
              ],
            },
          ),
        );
        expect(profile).toMatchObject({ code: "geo_restricted", class: { _tag: "final" } });
      }),
  );

  // Reddit answers New, Hot and Rising lists, a search, a site-wide search and
  // r/all with the same block page, signed in or not (measured 2026-11-29 with
  // the dev cookie store's throwaway: a bare subreddit, `/controversial/`,
  // `/top/`, `/best/`, r/popular and posts passed).  The anonymous capture's
  // output stands for its text.  A signed-in run is told from one whose
  // sign-in is stale by r/popular's Top, which passes only for a good sign-in.
  it.effect(
    "a Reddit block on a list Reddit refuses to every account is its own failure, signed in only while r/popular's Top still passes, and on anything else it stays a sign-in's",
    () =>
      Effect.gen(function* () {
        const { runs } = JSON.parse(
          fs.readFileSync(
            path.join(import.meta.dirname, "captured", "reddit-network-block.json"),
            "utf8",
          ),
        ) as { readonly runs: ReadonlyArray<{ readonly stdout: ReadonlyArray<string> }> };
        const blocked = (args: ReadonlyArray<string>) => runs[jsonl(args) ? 0 : 1]!.stdout;
        const isReference = (args: ReadonlyArray<string>) =>
          args.at(-1) === "https://www.reddit.com/r/popular/top/";
        const signedIn = runOf({ cookies: { file: "/s/cookies.txt" } });
        const met = (link: string, run: Run, referencePasses: boolean) => {
          const calls: Array<ReadonlyArray<string>> = [];
          return probed(
            link,
            (args) =>
              referencePasses && isReference(args)
                ? captured("reddit-top").slice(0, 2)
                : blocked(args),
            run,
            undefined,
            calls,
          ).pipe(
            Effect.map((p) => ({
              failure: failure(p.result),
              asked: calls.filter((c) => isReference(c)).length,
            })),
          );
        };
        const refused = [
          "https://www.reddit.com/r/aww/new/",
          "https://www.reddit.com/r/aww/hot/",
          "https://www.reddit.com/r/aww/rising/",
          "https://www.reddit.com/r/aww/search/?q=cat&sort=new",
          "https://www.reddit.com/search/?q=cat",
          "https://www.reddit.com/r/all/",
          "https://www.reddit.com/r/all/top/",
        ];
        for (const link of refused) {
          // Signed in, the reference list passes: the list's own failure, after one more request.
          expect(yield* met(link, signedIn, true), link).toMatchObject({
            failure: {
              code: "reddit_list_refused",
              class: { _tag: "final" },
              raw: expect.stringContaining("blocked by network security"),
            },
            asked: 1,
          });
          // The reference list is blocked too, as the run that printed nothing is
          // run once more to say why: the sign-in is stale, and its error stands.
          expect(yield* met(link, signedIn, false), link).toMatchObject({
            failure: { code: "sign_in", class: { _tag: "downloader", why: "turned_away" } },
            asked: 2,
          });
          // Not signed in there is no sign-in to tell, and none to ask for.
          expect(yield* met(link, runOf(), false), link).toMatchObject({
            failure: { code: "reddit_list_refused" },
            asked: 0,
          });
        }
        // The reference list fails for another reason: its failure is the answer.
        const flaky = yield* probed(
          "https://www.reddit.com/r/aww/new/",
          (args) =>
            isReference(args)
              ? jsonl(args)
                ? []
                : [
                    "[",
                    "  [",
                    "    -1,",
                    '    {"error": "ConnectionError", "message": "timed out"}',
                    "  ]",
                    "]",
                  ]
              : blocked(args),
          signedIn,
        );
        expect(failure(flaky.result)).toMatchObject({
          code: "connection",
          class: { _tag: "backoff" },
        });
        for (const link of [
          "https://www.reddit.com/r/aww/",
          "https://www.reddit.com/r/aww/top/",
          "https://www.reddit.com/r/aww/best/",
          "https://www.reddit.com/r/aww/controversial/",
          "https://www.reddit.com/r/popular/",
          "https://www.reddit.com/r/aww/comments/1p0000/x/",
          "https://www.reddit.com/user/spez/submitted/",
        ])
          for (const [run, cls] of [
            [signedIn, { _tag: "downloader", why: "turned_away" }],
            [runOf(), { _tag: "wall", reason: "sign_in" }],
          ] as const)
            expect(yield* met(link, run, true), link).toMatchObject({
              failure: { code: "sign_in", class: cls },
              asked: 0,
            });
      }),
  );

  // A session Reddit doesn't know (here a copy of a real one with junk for
  // its values, test/captured, gallery-dl 1.32.21, 2026-11-29) is answered
  // with an older block page.
  it.effect(
    "a session Reddit doesn't know, met on its older block page, is a sign-in's error",
    () =>
      Effect.gen(function* () {
        const { runs } = JSON.parse(
          fs.readFileSync(
            path.join(import.meta.dirname, "captured", "reddit-stale-session.json"),
            "utf8",
          ),
        ) as { readonly runs: ReadonlyArray<{ readonly stdout: ReadonlyArray<string> }> };
        const stale = yield* probed(
          "https://www.reddit.com/r/aww/top/",
          (args) => runs[jsonl(args) ? 0 : 1]!.stdout,
          runOf({ cookies: { file: "/s/cookies.txt" } }),
        );
        expect(failure(stale.result)).toMatchObject({
          code: "sign_in",
          class: { _tag: "downloader", why: "refused" },
          raw: expect.stringContaining("Blocked body"),
        });
      }),
  );

  // Real MangaDex output (test/captured, gallery-dl 1.32.21, anonymous,
  // 2026-11-28): a title's `-j` is one link for each chapter (subcategory
  // `manga`), a chapter's is its metadata message and one file for each page.
  it.effect(
    "reads a real MangaDex title as a list of its chapters, oldest first, and a real chapter as its pages in order, by its author, with no text of its own",
    () =>
      Effect.gen(function* () {
        const manga = "https://mangadex.org/title/f13162c2-2ef4-685a-c433-5f37fd41e1c4";
        const w = yield* walked(manga, captured("mangadex-manga"));
        expect(w.headers).toEqual([
          {
            link: manga,
            kind: "gallery",
            newestFirst: false,
            title: "Tobi-san wa Tobenaishou Desu.",
          },
        ]);
        // A chapter's number is an integer there, which the row carries as text.
        expect(w.batches.flat().map((r) => [r.position, r.link, r.siteNumber])).toEqual([
          [1, "https://mangadex.org/chapter/f89c71dc-8c98-4639-8644-b441876efa8b", "1"],
          [2, "https://mangadex.org/chapter/2151384e-8ea3-8d11-fc26-a7aa15f43dc9", "2"],
          [3, "https://mangadex.org/chapter/f6b42af5-793d-976a-f764-dbcac9ead766", "3"],
        ]);
        const chapter = "https://mangadex.org/chapter/f89c71dc-8c98-4639-8644-b441876efa8b";
        const c = yield* walked(
          chapter,
          captured("mangadex-chapter"),
          undefined,
          undefined,
          undefined,
          {
            walk: false,
          },
        );
        expect(c.probe).toMatchObject({
          _tag: "probed",
          probed: {
            offer: {
              link: chapter,
              catalog: {
                title: "Tobi-san wa Tobenaishou Desu",
                uploader: "Abe Norimaki",
                date: "2025-06-22",
              },
              outputs: ["media"],
              parts: [{ id: "image:1" }, { id: "image:2" }, { id: "image:3" }],
            },
            data: { files: [{ index: 1, ext: "jpg" }, { index: 2 }, { index: 3 }] },
          },
        });
        // The series' synopsis is its own, not the chapter's.
        expect(c.probe._tag === "probed" && c.probe.probed.offer.description).toBe(undefined);
      }),
  );

  // Hand-written from extractor/common.py's `request` at the pinned commit:
  // the site's status shows only in the verbose log, and `DataJob` ends the
  // JSON lines as at a list's end.
  it.effect(
    "a list whose later page the site refuses fails with the rows before it given, and one that ends on a refusal of no matter is listed to its end",
    () =>
      Effect.gen(function* () {
        const profile = "https://www.tumblr.com/jo";
        const post = (id: string) => {
          const of = { category: "tumblr", subcategory: "user", blog_name: "jo", id };
          return [
            [2, of],
            [3, `https://64.media.tumblr.com/${id}.jpg`, { ...of, filename: id, extension: "jpg" }],
          ];
        };
        const listed = [...post("11"), ...post("12"), ...post("13")];
        const refusal = {
          stderr: [
            '[urllib3.connectionpool][debug] https://api.tumblr.com:443 "GET /v2/blog/jo/posts?offset=0 HTTP/1.1" 200 None',
            '[urllib3.connectionpool][debug] https://api.tumblr.com:443 "GET /v2/blog/jo/posts?offset=3 HTTP/1.1" 503 None',
          ],
        };
        const run = (after: ReadonlyArray<ReadonlyArray<unknown>>) => {
          const kept: Array<string> = [];
          const asked: Array<ReadonlyArray<string>> = [];
          const out = (_: string, args: ReadonlyArray<string>) => {
            asked.push(args);
            return jsonl(args) ? dataJob(listed)(args) : dataJob(after)(args);
          };
          return { kept, asked, out };
        };
        const cut = run([
          [-1, { error: "HttpError", message: "'503 Service Unavailable' for 'https://x/'" }],
        ]);
        let batches = 0;
        const failed = yield* Effect.flip(
          walked(profile, cut.out, (n) => ((batches = n), "more"), undefined, undefined, refusal),
        );
        expect(failed).toMatchObject({ code: "unavailable", class: { _tag: "backoff" } });
        expect(batches).toBe(1);
        // It asked for the one post after the three it had.
        expect(cut.asked[1]!.join(" ")).toContain("--post-range 4-4 --child-range 1-1");
        const whole = yield* walked(profile, run([]).out, undefined, undefined, undefined, refusal);
        expect(whole.batches.flat().map((e) => e.position)).toEqual([1, 2, 3]);
      }),
  );

  // Hand-written from job.py's `DataJob.run` in 1.32.23, which prints the
  // error that ended a run as its JSON lines' last.
  it.effect(
    "a list that loses an answer after its first posts fails with why, asking nothing again, keeps the posts before it and goes on after them; an answer gone there isn't the list gone, an account deleted since is",
    () =>
      Effect.gen(function* () {
        const link = "https://x.com/jo";
        for (const [error, message, expected] of [
          ["KeyError", "'legacy'", { code: "gallery_dl", raw: "KeyError: 'legacy'" }],
          ["HttpError", "'502 Bad Gateway' for 'https://x/'", { code: "unavailable" }],
          ["HttpError", "'404 Not Found' for 'https://x/'", { code: "gallery_dl" }],
        ] as const) {
          const kept: Array<readonly [rows: ReadonlyArray<Entry>, cursor: Json]> = [];
          let runs = 0;
          const cut = () => (runs++, [...tweets([9, 8, 7]), [-1, { error, message }]]);
          const failed = yield* Effect.flip(
            walked(link, cut, undefined, undefined, undefined, {
              kept,
              // A refused request alone would have it ask for one post more.
              stderr: [
                '[urllib3.connectionpool][debug] https://x.com:443 "GET /i/api HTTP/1.1" 502 None',
              ],
            }),
          );
          expect(failed).toMatchObject(expected);
          expect(runs).toBe(1);
          // The third may lack a file, so it is read again.
          expect(kept.flatMap(([rows]) => rows.map((e) => e.link))).toEqual([
            "https://x.com/i/status/9",
            "https://x.com/i/status/8",
          ]);
          const on = yield* walked(link, tweets([7, 6]), undefined, kept.at(-1)![1]);
          expect(on.calls[0]!.join(" ")).toContain("--post-range 3-");
          expect(on.batches.flat().map((e) => [e.position, e.link])).toEqual([
            [3, "https://x.com/i/status/7"],
            [4, "https://x.com/i/status/6"],
          ]);
        }
        // An account deleted since is gone, whatever was listed of it before.
        const gone = [[-1, { error: "NotFoundError", message: "Requested user not found" }]];
        expect(yield* Effect.flip(walked(link, gone, undefined, after(2)))).toMatchObject({
          _tag: "gone",
        });
      }),
  );

  it.effect("a list whose site's posts have no link gives each as a row that leads nowhere", () =>
    Effect.gen(function* () {
      const post = (id: number) => {
        const of = { category: "danbooru", subcategory: "tag", id };
        return [
          [2, of],
          [3, `https://cdn.example/${id}.jpg`, { ...of, filename: `${id}`, extension: "jpg" }],
        ];
      };
      const w = yield* walked("https://danbooru.donmai.us/posts?tags=sky", [
        ...post(11),
        ...post(12),
      ]);
      expect(w.batches.flat()).toEqual([
        { link: "", isList: false, position: 1 },
        { link: "", isList: false, position: 2 },
      ]);
    }),
  );

  it.effect("lists a manga's chapters, in order, as entries their own probes read", () =>
    Effect.gen(function* () {
      const manga = "https://mangadex.org/title/0b7e1c5e-1111-2222-3333-444455556666";
      const chapter = (n: string) => [
        6,
        `https://mangadex.org/chapter/${n}`,
        { category: "mangadex", manga: "A Manga", chapter: n, title: `Chapter ${n}` },
      ];
      const w = yield* walked(manga, [chapter("1"), chapter("2")]);
      expect(w.headers).toEqual([
        { link: manga, kind: "gallery", newestFirst: false, title: "A Manga" },
      ]);
      expect(w.batches.flat()).toEqual([
        {
          link: "https://mangadex.org/chapter/1",
          isList: false,
          position: 1,
          title: "Chapter 1",
          siteNumber: "1",
        },
        {
          link: "https://mangadex.org/chapter/2",
          isList: false,
          position: 2,
          title: "Chapter 2",
          siteNumber: "2",
        },
      ]);
    }),
  );
});

describe("a post's own link, by its site's extractor's fields", () => {
  it.each([
    [{ category: "instagram", post_shortcode: "C0deX" }, "https://www.instagram.com/p/C0deX/"],
    [{ category: "twitter", tweet_id: 179 }, "https://x.com/i/status/179"],
    [
      { category: "reddit", permalink: "/r/pics/comments/1ab/t/" },
      "https://www.reddit.com/r/pics/comments/1ab/t/",
    ],
    [{ category: "reddit", id: "1ab" }, "https://www.reddit.com/comments/1ab/"],
    // By its author's DID, which a handle change keeps (see docs/adr/0010-items-keyed-by-site-id.md).
    [
      {
        category: "bluesky",
        post_id: "3k",
        author: { did: "did:plc:jo", handle: "jo.bsky.social" },
      },
      "https://bsky.app/profile/did:plc:jo/post/3k",
    ],
    [{ category: "tumblr", blog_name: "blog", id: 712 }, "https://blog.tumblr.com/post/712"],
    [{ category: "pixiv", id: 42 }, "https://www.pixiv.net/artworks/42"],
    [
      { category: "deviantart", url: "https://www.deviantart.com/jo/art/T-9" },
      "https://www.deviantart.com/jo/art/T-9",
    ],
    [{ category: "imgur", id: "img1", album: { id: "AbC" } }, "https://imgur.com/a/AbC"],
    [{ category: "imgur", id: "img1" }, "https://imgur.com/img1"],
    [
      { category: "tiktok", id: "7301234567890123456", user: "jo.dance", post_type: "video" },
      "https://www.tiktok.com/@jo.dance/video/7301234567890123456",
    ],
    [
      { category: "tiktok", id: "7309876543210987654", user: "jo.dance", post_type: "image" },
      "https://www.tiktok.com/@jo.dance/photo/7309876543210987654",
    ],
    [{ category: "unknown" }, undefined],
  ] as const)("%o: %s", (k, link) => {
    expect(postLinkOf(k)).toBe(link);
  });
});

describe("an attempt's sign-in, spacing and speed limit", () => {
  // Reddit refuses a client that isn't a browser's, a signed-in one too: the
  // run's headers and ciphers are the family of the browser the sign-in came from.
  it.effect(
    "Reddit's requests go out as the browser family the sign-in came from, else Firefox",
    () =>
      Effect.gen(function* () {
        const browserOf = (userAgent: string | undefined) =>
          walked(
            reddit.link,
            reddit.videoOnly,
            undefined,
            undefined,
            runOf(
              userAgent === undefined ? {} : { cookies: { file: "/s/cookies.txt", userAgent } },
            ),
          ).pipe(
            Effect.map((w) =>
              (w.calls[0] ?? []).filter((a) => a.startsWith("extractor.reddit.browser=")),
            ),
          );
        expect(yield* browserOf(undefined)).toEqual(["extractor.reddit.browser=firefox"]);
        expect(
          yield* browserOf(
            "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
          ),
        ).toEqual(["extractor.reddit.browser=firefox"]);
        expect(
          yield* browserOf(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
          ),
        ).toEqual(["extractor.reddit.browser=chrome"]);
      }),
  );

  // Both may be secrets: the run's own config file holds them, as cookies are
  // a file, and no command line shows them.
  it.effect(
    "a user's own site key and a proxy's address reach gallery-dl in a config file of the run's, never on its command line",
    () =>
      Effect.gen(function* () {
        const scratch = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "gdl-key-")));
        const link = "https://x.com/jo/status/7";
        const run = runOf({ scratch, siteKey: { site: "tumblr", key: "S3CRET-KEY" } });
        const url = "http://ann:S3CRET-WORD@proxy.example:3128";
        const w = yield* walked(link, tweets([7]), undefined, undefined, run, {
          route: { _tag: "proxy", url },
        });
        const args = w.calls[0]!;
        const file = args[args.indexOf("-c") + 1]!;
        expect(JSON.parse(yield* Effect.promise(() => readFile(file, "utf8")))).toEqual({
          extractor: { tumblr: { "api-key": "S3CRET-KEY" } },
          proxy: url,
        });
        expect(args.join(" ")).not.toContain("S3CRET");
        const without = yield* walked(link, tweets([7]), undefined, undefined, runOf());
        expect(without.calls[0]).not.toContain("-c");
      }),
  );

  // Other users of a computer can read a command line, and a link says what
  // the person downloads and may carry a key its site gave them.
  it.effect(
    "a link reaches gallery-dl in a file of the run's that only its user may read, never on its command line; a file gallery-dl can't read is tried again",
    () =>
      Effect.gen(function* () {
        const link = "https://x.com/jo/status/7?key=s3cret";
        const { raw } = yield* walked(link, tweets([7]), undefined, undefined, runOf());
        expect(raw[0]!.join(" ")).not.toContain("x.com/jo");
        const file = raw[0]![raw[0]!.indexOf("--input-file") + 1]!;
        expect(fs.readFileSync(file, "utf8")).toBe(`${link}\n`);
        if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o077).toBe(0);
        // Captured: gallery-dl 2026.10.31, given a missing file, 2026-12-26.
        const unread = "[inputfile][error] [Errno 2] No such file or directory: 'links-1.txt'";
        expect(classifyLog([unread], 32)).toMatchObject({
          code: "write",
          class: { _tag: "backoff" },
        });
      }),
  );

  // TikTok's pages read only under its challenge cookie's life
  // (`TIKTOK_SPACING`, measured 2026-12-02), a post's and a profile's alike.
  it.effect(
    "TikTok's requests go at most 4 s apart, under its challenge's life, a post's and a profile's walk's alike, and a closer spacing stays",
    () =>
      Effect.gen(function* () {
        const live = <A>(a: A) => ({ get: Effect.succeed(a), changes: Stream.empty });
        const run = runOf({ spacing: live(18_000) });
        const post = yield* walked(tiktok.link, tiktok.videoOnly, undefined, undefined, run);
        expect(post.calls[0]).toEqual(
          expect.arrayContaining([
            "-o",
            "extractor.sleep-request=18",
            "-o",
            "extractor.tiktok.sleep-request=4",
          ]),
        );
        const share = yield* walked(
          `https://www.tiktok.com/share/video/${tiktok.id}`,
          tiktok.videoOnly,
          undefined,
          undefined,
          run,
        );
        expect(share.calls[0]).toContain("extractor.tiktok.sleep-request=4");
        const profile = yield* walked(
          "https://www.tiktok.com/@jo.dance",
          tiktok.posts(["7301234567890123457"]),
          undefined,
          undefined,
          run,
        );
        expect(profile.calls[0]).toEqual(
          expect.arrayContaining([
            "-o",
            "extractor.sleep-request=18",
            "-o",
            "extractor.tiktok.sleep-request=4",
          ]),
        );
        const close = yield* walked(
          tiktok.link,
          tiktok.videoOnly,
          undefined,
          undefined,
          runOf({ spacing: live(2_000) }),
        );
        expect(close.calls[0]).toContain("extractor.sleep-request=2");
        expect(close.calls[0]?.join(" ")).not.toContain("extractor.tiktok.sleep-request");
      }),
  );

  it.effect("reach gallery-dl's own requests, and a fetch's speed limit its downloads", () =>
    Effect.gen(function* () {
      const live = <A>(a: A) => ({ get: Effect.succeed(a), changes: Stream.empty });
      const run = runOf({
        cookies: { file: "/s/cookies.txt", userAgent: "UA/1" },
        spacing: live(2500),
        rate: live(50_000),
      });
      const w = yield* walked("https://x.com/jo/status/7", tweets([7]), undefined, undefined, run);
      expect(w.calls[0]).toEqual(
        expect.arrayContaining([
          "--cookies",
          "/s/cookies.txt",
          "--user-agent",
          "UA/1",
          "-o",
          "extractor.sleep-request=2.5",
        ]),
      );
      if (w.probe._tag !== "probed") return expect.unreachable();
      const fetchArgs: Array<ReadonlyArray<string>> = [];
      const spawner = Layer.succeed(Spawner, {
        spawn: (c) =>
          Effect.sync(() => {
            fetchArgs.push(c.args);
            const mark = c.args[c.args.indexOf("--Print") + 1]?.replace("prepare:", "") ?? "";
            return {
              stdin: Sink.drain,
              stdout: Stream.make(mark.replace("{filename}", "7")),
              stderr: Stream.empty,
              exit: Effect.succeed(0),
            };
          }),
      });
      const report: ProbeReport = {
        progress: () => Effect.void,
        notice: () => Effect.void,
        strategy: () => Effect.void,
        waiting: () => Effect.void,
        requests: () => Effect.void,
        list: () => Effect.void,
        entries: () => Effect.succeed("more"),
      };
      const fetch = (format: string) =>
        Effect.flatMap(
          gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
          (inst) =>
            inst.fetch({
              data: w.probe._tag === "probed" ? w.probe.probed.data : null,
              picks: [{ format, parts: ["image:1"] }],
              folder: "/w",
              run,
              ending: Effect.never,
              report,
            }),
        ).pipe(
          Effect.scoped,
          Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
          Effect.flip,
        );
      // Run with the tool starting the file but writing none: no file came,
      // which may pass.
      expect(yield* fetch("1")).toMatchObject({
        code: "files_missing",
        class: { _tag: "backoff" },
      });
      expect(fetchArgs[0]).toEqual(
        expect.arrayContaining([
          "--cookies",
          "/s/cookies.txt",
          "-o",
          "extractor.sleep-request=2.5",
          "--limit-rate",
          "50000",
        ]),
      );
      // A format its probe didn't offer is no pick, and no run.
      expect(yield* fetch("9")).toMatchObject({
        code: "bad_pick",
        class: { _tag: "downloader", why: "unreadable" },
      });
      expect(fetchArgs).toHaveLength(1);
    }),
  );

  it.effect("a post whose every file is one Arroxy can make nothing of fails naming them", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(
        walked("https://x.com/jo/status/9", [
          [2, {}],
          [3, "https://cdn.example/notes.txt", { filename: "notes", extension: "txt" }],
          // An image its data names nothing (gallery-dl's 8muses, 500px,
          // Behance, Seiga and Xfolio extractors set no `filename`): its
          // fetch could neither check it nor name it apart, so it goes by
          // its link's last part.
          [3, "https://cdn.example/x/page.jpg", { extension: "jpg" }],
          [3, "https://cdn.example/a.mp3", { filename: "a", extension: "mp3" }],
          [3, "https://cdn.example/b.psd", { filename: "b", extension: "psd" }],
        ]),
      );
      expect(failed).toMatchObject({
        code: "files_unsupported",
        class: { _tag: "downloader", why: "nothing" },
        params: { names: "notes.txt, page.jpg, a.mp3", count: 4 },
      });
    }),
  );

  // A profile's timeline of X posts, each of the files given.
  const timeline = (posts: ReadonlyArray<ReadonlyArray<readonly [string, string]>>) =>
    walked(
      "https://x.com/jo",
      posts.flatMap((files, i) => {
        const meta = {
          category: "twitter",
          tweet_id: i + 1,
          content: `t ${i + 1}`,
          subcategory: "timeline",
        };
        return [
          [2, meta],
          ...files.map(([name, ext]) => [
            3,
            `https://pbs.example/${name}.${ext}`,
            { ...meta, filename: name, extension: ext },
          ]),
        ];
      }),
    );

  it.effect(
    "a post of a profile's listing whose every file is one Arroxy can make nothing of still gets a row, with no offer",
    () =>
      Effect.gen(function* () {
        const rows = (yield* timeline([[["c", "psd"]], [["d", "jpg"]]])).batches.flat();
        expect(rows.map((r) => [r.link, r.probed === undefined])).toEqual([
          ["https://x.com/i/status/1", true],
          ["https://x.com/i/status/2", false],
        ]);
      }),
  );

  it.effect(
    "a post of a profile's listing names the files of it that are left out on its offer",
    () =>
      Effect.gen(function* () {
        const rows = (yield* timeline([
          [
            ["a", "jpg"],
            ["b", "mp3"],
          ],
        ])).batches.flat();
        expect(rows.map((r) => r.probed?.offer.skipped)).toEqual([["b.mp3"]]);
      }),
  );

  // Hand-written from what gallery-dl 1.32.23's tiktok.py yields for a photo
  // post: its pictures, then its sound under the id its address ends in.
  // Bug: the sound was a file left out, named by that id.
  it.effect(
    "a photo post's sound is left out as the post's sound, never as a file named by an id, while a recording at another site keeps its name",
    () =>
      Effect.gen(function* () {
        const post = { category: "tiktok", subcategory: "post", id: "7309876543210987654" };
        const picture = (n: number) => [
          3,
          `https://p16.example/tos-1/${n}~tplv-photomode-image.jpeg?x-expires=1`,
          {
            ...post,
            type: "image",
            num: n,
            filename: `${n}~tplv-photomode-image`,
            extension: "jpeg",
          },
        ];
        const w = yield* walked("https://www.tiktok.com/@jo.dance/photo/7309876543210987654", [
          [2, post],
          picture(1),
          picture(2),
          [
            3,
            "https://v16.example/obj/owCBRHDdExample",
            { ...post, type: "audio", num: 0, filename: "owCBRHDdExample", extension: "mp3" },
          ],
        ]);
        const offer = w.probe._tag === "probed" ? w.probe.probed.offer : undefined;
        expect(offer?.parts.map((p) => p.kind)).toEqual(["image", "image"]);
        expect(offer).toMatchObject({ soundLeftOut: true });
        expect(offer).not.toHaveProperty("skipped");

        // Hand-written from its newgrounds.py, which marks a song's own page so.
        const own = { category: "newgrounds", index: 99999999999 };
        const other = yield* walked("https://www.newgrounds.com/audio/listen/99999999999", [
          [2, own],
          [3, "https://cdn.example/a.jpg", { ...own, filename: "a", extension: "jpg" }],
          [
            3,
            "https://cdn.example/song.mp3",
            { ...own, type: "audio", filename: "A made-up song", extension: "mp3" },
          ],
        ]);
        const its = other.probe._tag === "probed" ? other.probe.probed.offer : undefined;
        expect(its).toMatchObject({ skipped: ["A made-up song.mp3"] });
        expect(its).not.toHaveProperty("soundLeftOut");
      }),
  );

  it.effect("a post with no file at all fails no_files", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(
        walked("https://x.com/jo/status/9", [[2, { content: "words only" }]]),
      );
      expect(failed).toMatchObject({
        code: "no_files",
        class: { _tag: "downloader", why: "nothing" },
      });
    }),
  );
});

describe("a fetch", () => {
  it.effect(
    "whose post changed since its probe, another file now at a picked place, probes it again; its offer, and a listing row's, never goes stale by itself",
    () =>
      Effect.gen(function* () {
        // Hand-written, modeled on gallery-dl 1.32.19: `filename` is a
        // file's name without its extension, which `{filename}` prints.
        const post = { category: "twitter", tweet_id: 7, content: "two", author: { name: "jo" } };
        const w = yield* walked(
          "https://x.com/jo/status/7",
          [
            [2, post],
            [3, "https://pbs.example/a.jpg", { ...post, num: 1, extension: "jpg", filename: "a" }],
            [3, "https://pbs.example/b.jpg", { ...post, num: 2, extension: "jpg", filename: "b" }],
          ],
          undefined,
          undefined,
          runOf(),
          { walk: false },
        );
        if (w.probe._tag !== "probed") return expect.unreachable();
        // The name check catches a changed post, so its links' expiry is
        // the only staleness gallery-dl has: none (Sites caps the rest).
        expect(w.probe.probed.staleAt).toBeUndefined();
        // Nor a row's whole offer a listing gives, which an entry fetches
        // from hours on in a large gallery, where probing each post again would
        // double the requests to the site.
        const row = (yield* walked("https://x.com/jo", tweets([8, 7]))).batches.flat()[0];
        expect(row).toMatchObject({ isList: false, probed: { offer: {} } });
        expect(row).not.toHaveProperty("probed.staleAt");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gdl-"));
        // gallery-dl as it prints each file it starts with `--Print
        // prepare:<format>`, then the file's path, which it writes.
        const fetchAs = (name: string) =>
          Effect.flatMap(
            gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
            (inst) =>
              inst.fetch({
                data: w.probe._tag === "probed" ? w.probe.probed.data : null,
                picks: [{ format: "2", parts: ["image:2"] }],
                folder: dir,
                run: runOf(),
                ending: Effect.never,
                report: {
                  progress: () => Effect.void,
                  notice: () => Effect.void,
                  strategy: () => Effect.void,
                },
              }),
          ).pipe(
            Effect.scoped,
            Effect.provide(
              Layer.merge(
                Layer.succeed(Spawner, {
                  spawn: (c) =>
                    Effect.sync(() => {
                      const format = c.args[c.args.indexOf("--Print") + 1]!.replace("prepare:", "");
                      const file = path.join(dir, `${name}.jpg`);
                      fs.writeFileSync(file, "x");
                      return {
                        stdin: Sink.drain,
                        stdout: Stream.make(format.replace("{filename}", name), file),
                        stderr: Stream.empty,
                        exit: Effect.succeed(0),
                      };
                    }),
                }),
                NodeFileSystem.layer,
              ),
            ),
            Effect.result,
          );
        const changed = yield* fetchAs("c");
        expect(changed).toMatchObject({
          _tag: "Failure",
          failure: { code: "files_changed", class: { _tag: "reprobe" } },
        });
        const same = yield* fetchAs("b");
        expect(same).toMatchObject({
          _tag: "Success",
          success: [{ format: "2", parts: ["image:2"], path: path.join(dir, "b.jpg") }],
        });
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );
  // Bug: a path gallery-dl printed that held no file was classed a backoff,
  // so the fetch retried for good, though no wait brings the file: on
  // Windows it printed the path in the ANSI code page, with `?` for letters.
  it.effect("a file gallery-dl says it wrote that isn't there is gallery-dl's own failure", () =>
    Effect.gen(function* () {
      // Hand-written, modeled on gallery-dl 1.32.19, as the tests above.
      const post = { category: "twitter", tweet_id: 7, content: "one", author: { name: "jo" } };
      const w = yield* walked(
        "https://x.com/jo/status/7",
        [
          [2, post],
          [3, "https://pbs.example/b.jpg", { ...post, num: 1, extension: "jpg", filename: "b" }],
        ],
        undefined,
        undefined,
        runOf(),
        { walk: false },
      );
      if (w.probe._tag !== "probed") return expect.unreachable();
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gdl-"));
      const got = yield* Effect.flatMap(
        gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
        (inst) =>
          inst.fetch({
            data: w.probe._tag === "probed" ? w.probe.probed.data : null,
            picks: [{ format: "1", parts: ["image:1"] }],
            folder: dir,
            run: runOf(),
            ending: Effect.never,
            report: {
              progress: () => Effect.void,
              notice: () => Effect.void,
              strategy: () => Effect.void,
            },
          }),
      ).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            Layer.succeed(Spawner, {
              spawn: (c) =>
                Effect.sync(() => {
                  const mark = c.args[c.args.indexOf("--Print") + 1]!.replace("prepare:", "");
                  return {
                    stdin: Sink.drain,
                    stdout: Stream.make(mark.replace("{filename}", "b"), path.join(dir, "?.jpg")),
                    stderr: Stream.empty,
                    exit: Effect.succeed(0),
                  };
                }),
            }),
            NodeFileSystem.layer,
          ),
        ),
        Effect.flip,
      );
      fs.rmSync(dir, { recursive: true, force: true });
      expect(got).toMatchObject({
        code: "files_missing",
        class: { _tag: "downloader", why: "unreadable" },
      });
    }),
  );
  // Bug: while antivirus held its notes or the file itself for a moment, the file
  // counted as one never gone on from, or as compared.
  // One go at the file: how gallery-dl ends, and what antivirus holds meanwhile.
  type Attempt = { readonly exit?: number; readonly held?: "notes" | "note" | "file" };
  // As Windows answers while it does.
  const busy = (f: string) =>
    Effect.fail(
      PlatformError.systemError({
        _tag: "Busy",
        module: "FileSystem",
        method: "open",
        pathOrDescriptor: f,
      }),
    );
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["in one go", []],
    [
      "stopped before it was compared, its notes then held for a moment",
      [{ exit: 1 }, { held: "notes" }],
    ],
    ["its note first refused", [{ held: "note" }]],
    ["held itself for a moment as it is compared", [{ held: "file" }]],
  ] as ReadonlyArray<readonly [string, ReadonlyArray<Attempt>]>)(
    "never keeps a file whose post gave gallery-dl another address than the one it began at, %s",
    ([, before]) =>
      Effect.gen(function* () {
        const old = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 31 + 5) % 251);
        const post = { category: "patreon", id: 7, title: "one" };
        const w = yield* walked(
          "https://www.patreon.com/posts/harbor-photos-100000000000000001",
          [
            [2, post],
            [
              3,
              "https://files.example.org/a1/1.png",
              { ...post, num: 1, extension: "png", filename: "1" },
            ],
          ],
          undefined,
          undefined,
          runOf(),
          { walk: false },
        );
        if (w.probe._tag !== "probed") return expect.unreachable();
        const { data } = w.probe.probed;
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gdl-"));
        const [file, part] = [path.join(dir, "1_1.png"), path.join(dir, "1_1.png.part")];
        const notes = `${dir}/compared.json`;
        fs.writeFileSync(part, old.subarray(0, 100_000));
        // The old address still has the old file.
        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(request.headers["range"] ?? "")!;
            const headers = { "content-range": `bytes ${a}-${b}/${old.length}` };
            return HttpClientResponse.fromWeb(
              request,
              new Response(old.slice(Number(a), Number(b) + 1), { status: 206, headers }),
            );
          }),
        );
        const attempt = (as: Attempt = {}) =>
          Effect.flatMap(
            gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
            (inst) =>
              inst.fetch({
                data,
                picks: [{ format: "1", parts: ["image:1"] }],
                folder: dir,
                run: { ...runOf(), http },
                ending: Effect.never,
                report: {
                  progress: () => Effect.void,
                  notice: () => Effect.void,
                  strategy: () => Effect.void,
                },
              }),
          ).pipe(
            Effect.scoped,
            Effect.provide(
              Layer.merge(
                Layer.succeed(Spawner, {
                  spawn: (c) =>
                    Effect.sync(() => {
                      // As gallery-dl does: the new file's rest after what is
                      // there, and a whole file left as it is.
                      const whole = fs.existsSync(file);
                      if (!whole) {
                        const had = fs.readFileSync(part);
                        fs.rmSync(part);
                        fs.writeFileSync(file, Buffer.concat([had, Buffer.alloc(100_000, 1)]));
                      }
                      const mark = c.args[c.args.indexOf("--Print") + 1]!.replace("prepare:", "");
                      return {
                        stdin: Sink.drain,
                        stdout: Stream.make(
                          mark.replace("{filename}", "1"),
                          whole ? `# ${file}` : file,
                        ),
                        stderr: Stream.empty,
                        exit: Effect.succeed(as.exit ?? 0),
                      };
                    }),
                }),
                Layer.effect(
                  FileSystem.FileSystem,
                  Effect.map(FileSystem.FileSystem, (real) => ({
                    ...real,
                    readFileString: (f: string, encoding?: string) =>
                      as.held === "notes" && f === notes
                        ? busy(f)
                        : real.readFileString(f, encoding),
                    writeFileString: (f: string, text: string) =>
                      as.held === "note" && f.startsWith(notes)
                        ? busy(f)
                        : real.writeFileString(f, text),
                    stat: (f: string) =>
                      as.held === "file" && f === file ? busy(f) : real.stat(f),
                  })),
                ).pipe(Layer.provide(NodeFileSystem.layer)),
              ),
            ),
            Effect.flip,
          );
        for (const as of before) {
          const e = yield* attempt(as);
          if (as.held !== undefined)
            expect(e).toMatchObject({ code: "write", class: { _tag: "backoff" } });
        }
        const got = yield* attempt();
        const left = fs.existsSync(file);
        fs.rmSync(dir, { recursive: true, force: true });
        expect(got).toMatchObject({ code: "files_changed", class: { _tag: "reprobe" } });
        expect(left).toBe(false);
      }),
  );
  // Bug: the comparison used up each new address of a site whose addresses
  // serve one request, so gallery-dl was refused at every try; and where a site
  // refused the comparison alone, the file started over at each pause.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["whose addresses serve one request goes on", false, false, true],
    ["that refuses only Arroxy's check goes on where gallery-dl compares it", true, true, true],
    ["that refuses only Arroxy's check starts over where nothing can", true, false, false],
  ] as const)("at the second try, a stopped file of a site %s", ([, refusesCheck, held, goesOn]) =>
    Effect.gen(function* () {
      const whole = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 31 + 5) % 251);
      const address = "https://files.example.org/a1/1.png";
      const post = { category: "patreon", id: 7, title: "one" };
      const w = yield* walked(
        "https://www.patreon.com/posts/harbor-photos-100000000000000001",
        [
          [2, post],
          [3, address, { ...post, num: 1, extension: "png", filename: "1" }],
        ],
        undefined,
        undefined,
        runOf(),
        { walk: false },
      );
      if (w.probe._tag !== "probed") return expect.unreachable();
      const { data } = w.probe.probed;
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gdl-"));
      const [file, part] = [path.join(dir, "1_1.png"), path.join(dir, "1_1.png.part")];
      fs.writeFileSync(part, whole.subarray(0, 100_000));
      // As the add-on in Arroxy's gallery-dl notes it.
      const run = runOf();
      const tool = run.tools["gallery-dl"]!;
      const share = path.join(import.meta.dirname, "../../engine/share/arroxy_share.py");
      const tools = held
        ? { "gallery-dl": { ...tool, files: { ...tool.files, share } } }
        : run.tools;
      if (held)
        fs.writeFileSync(
          path.join(dir, "versions.json"),
          JSON.stringify({ "1_1.png.part": { size: String(whole.length), tag: '"a"' } }),
        );
      let used = false;
      const met: Array<boolean> = [];
      const http = HttpClient.make((request) =>
        Effect.sync(() => {
          const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(request.headers["range"] ?? "")!;
          const headers = { "content-range": `bytes ${a}-${b}/${whole.length}` };
          const answer =
            used || refusesCheck
              ? new Response(null, { status: 403 })
              : new Response(whole.slice(Number(a), Number(b) + 1), { status: 206, headers });
          used = !refusesCheck;
          return HttpClientResponse.fromWeb(request, answer);
        }),
      );
      const spawner = Layer.succeed(Spawner, {
        spawn: (c) =>
          Effect.sync(() => {
            const mark = c.args[c.args.indexOf("--Print") + 1]!.replace("prepare:", "");
            const refused = used;
            met.push(fs.existsSync(part));
            used = true;
            if (!refused) fs.writeFileSync(file, whole);
            return {
              stdin: Sink.drain,
              stdout: refused ? Stream.empty : Stream.make(mark.replace("{filename}", "1"), file),
              stderr: refused
                ? Stream.make(`[downloader.http][warning] '403 Forbidden' for '${address}'`)
                : Stream.empty,
              exit: Effect.succeed(refused ? 4 : 0),
            };
          }),
      });
      // Each try has an address of its own, from a look-up before it.
      const attempt = Effect.suspend(() => {
        used = false;
        return Effect.flatMap(
          gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
          (inst) =>
            inst.fetch({
              data,
              picks: [{ format: "1", parts: ["image:1"] }],
              folder: dir,
              run: { ...run, tools, http },
              ending: Effect.never,
              report: {
                progress: () => Effect.void,
                notice: () => Effect.void,
                strategy: () => Effect.void,
              },
            }),
        ).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)));
      });
      const first = yield* Effect.flip(attempt);
      const kept = fs
        .readdirSync(dir)
        .filter((n) => n.startsWith("1_1.png."))
        .map((n) => fs.statSync(path.join(dir, n)).size);
      const second = yield* Effect.exit(attempt);
      fs.rmSync(dir, { recursive: true, force: true });
      expect(first).toMatchObject({ class: { _tag: "reprobe" } });
      expect(kept).toEqual([100_000]);
      expect(second._tag).toBe("Success");
      expect(met.every(Boolean)).toBe(goesOn);
    }),
  );
  // Its address serves one request, which showed the add-on that the file changed.
  it.effect("a changed file whose address is used up is looked up again, not a sign-in's", () =>
    Effect.gen(function* () {
      const address = "https://files.example.org/a1/1.png";
      const post = { category: "patreon", id: 7, title: "one" };
      const w = yield* walked(
        "https://www.patreon.com/posts/harbor-photos-100000000000000001",
        [
          [2, post],
          [3, address, { ...post, num: 1, extension: "png", filename: "1" }],
        ],
        undefined,
        undefined,
        runOf(),
        { walk: false },
      );
      if (w.probe._tag !== "probed") return expect.unreachable();
      const { data } = w.probe.probed;
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gdl-"));
      const part = path.join(dir, "1_1.png.part");
      fs.writeFileSync(part, Buffer.alloc(1000));
      fs.writeFileSync(path.join(dir, "versions.json"), '{"1_1.png.part":{"size":"2000"}}');
      fs.writeFileSync(path.join(dir, "compared.json"), '{"spent":["1_1.png.part"]}');
      const run = runOf();
      const tool = run.tools["gallery-dl"]!;
      const share = path.join(import.meta.dirname, "../../engine/share/arroxy_share.py");
      const spawner = Layer.succeed(Spawner, {
        spawn: () =>
          Effect.sync(() => {
            fs.writeFileSync(part, "");
            return {
              stdin: Sink.drain,
              stdout: Stream.empty,
              stderr: Stream.make(`[downloader.http][warning] '403 Forbidden' for '${address}'`),
              exit: Effect.succeed(4),
            };
          }),
      });
      const got = yield* Effect.flatMap(
        gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
        (inst) =>
          inst.fetch({
            data,
            picks: [{ format: "1", parts: ["image:1"] }],
            folder: dir,
            run: {
              ...run,
              tools: { "gallery-dl": { ...tool, files: { ...tool.files, share } } },
              http: HttpClient.make(() => Effect.die("the address is gallery-dl's alone")),
            },
            ending: Effect.never,
            report: {
              progress: () => Effect.void,
              notice: () => Effect.void,
              strategy: () => Effect.void,
            },
          }),
      ).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
        Effect.flip,
      );
      fs.rmSync(dir, { recursive: true, force: true });
      expect(got).toMatchObject({ code: "files_changed", class: { _tag: "reprobe" } });
    }),
  );
  it.effect("stops at the first file that changed since its probe, reading on no further", () =>
    Effect.gen(function* () {
      // Hand-written, modeled on gallery-dl 1.32.19, as the test above.
      const post = { category: "twitter", tweet_id: 7, content: "two", author: { name: "jo" } };
      const w = yield* walked(
        "https://x.com/jo/status/7",
        [
          [2, post],
          [3, "https://pbs.example/a.jpg", { ...post, num: 1, extension: "jpg", filename: "a" }],
          [3, "https://pbs.example/b.jpg", { ...post, num: 2, extension: "jpg", filename: "b" }],
        ],
        undefined,
        undefined,
        runOf(),
        { walk: false },
      );
      if (w.probe._tag !== "probed") return expect.unreachable();
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gdl-"));
      // gallery-dl reporting the first file under another name; the second
      // comes only if the fetch reads on.
      let second = false;
      const got = yield* Effect.flatMap(
        gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
        (inst) =>
          inst.fetch({
            data: w.probe._tag === "probed" ? w.probe.probed.data : null,
            picks: [
              { format: "1", parts: ["image:1"] },
              { format: "2", parts: ["image:2"] },
            ],
            folder: dir,
            run: runOf(),
            ending: Effect.never,
            report: {
              progress: () => Effect.void,
              notice: () => Effect.void,
              strategy: () => Effect.void,
            },
          }),
      ).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            Layer.succeed(Spawner, {
              spawn: (c) =>
                Effect.sync(() => {
                  const mark = c.args[c.args.indexOf("--Print") + 1]!.replace("prepare:", "");
                  return {
                    stdin: Sink.drain,
                    stdout: Stream.concat(
                      Stream.make(mark.replace("{filename}", "z")),
                      Stream.suspend(() => {
                        second = true;
                        return Stream.make(mark.replace("{filename}", "b"));
                      }),
                    ),
                    stderr: Stream.empty,
                    exit: Effect.succeed(0),
                  };
                }),
            }),
            NodeFileSystem.layer,
          ),
        ),
        Effect.result,
      );
      expect(got).toMatchObject({
        _tag: "Failure",
        failure: { code: "files_changed", class: { _tag: "reprobe" } },
      });
      expect(second).toBe(false);
      fs.rmSync(dir, { recursive: true, force: true });
    }),
  );
});
