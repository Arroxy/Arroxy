// Feedback, part of Host: one report to the address the daemon's
// `--feedback-url` names, sent when a person asks and never otherwise
// (ARCHITECTURE.md, Daemon, "Feedback is one ref").  Its twin is
// `reports.ts`, which sends anonymous usage by default under a setting;
// this sends what a person wrote, once, with no retry and no queue, and reads
// no setting, since it goes only on a person's word, so the `usage_reports`
// switch doesn't touch it.  It keeps the contact the last report carried,
// which the next form opens with, and the votes that went (a vote is a
// report too, sent by the front), which every client shows as sent.  Why no retry: the
// person's text stays in their form to send again, and a hidden retry would
// put words on the wire they didn't see go.
//
// An answer that never came may be of a report that was stored, which the
// person, told it wasn't sent, sends again.  So one report keeps one id until
// it is answered as sent, and the address stores an id once.  One report is
// what the person sent (`sameReport`), within the hour: the address drops
// what it takes for a report it has, so another report under its id would be
// lost, which is worse than one stored twice.  In memory, as the text itself
// is.
//
// The body is JSON.  `message`, `contact` and `diagnostics` (the redacted
// diagnostics record as text) are what the person saw; the rest is the
// machine they were shown too.  The address answers 2xx once the report is
// stored, 429 with `Retry-After` when it limits the sender.  Screenshots go
// before it, one POST each to `<address>/image` as `image/webp`, under the
// report's id and their number, so the report's `images` count is final
// when it is sent and a report never promises one that wasn't tried
// (ARCHITECTURE.md, Daemon, "Feedback screenshots").

import { createHash, randomUUID } from "node:crypto";
import Undici from "@effect/platform-node/Undici";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { FEEDBACK_IMAGE_SIDE } from "@arroxy/contract/base";
import { type CurrentRoute, dispatcherFor } from "./routes.ts";
import type { Audience } from "./asks.ts";
import { type Micros, now } from "./time.ts";
import { stripWebp } from "./webp.ts";

/** The address of the maintainers' feedback intake, from `--feedback-url`. */
export interface FeedbackConfig {
  readonly url: string;
}

/** What one report carries: what the person wrote, and what they were shown. */
export interface FeedbackBody {
  readonly message: string;
  readonly contact?: string;
  readonly app: string;
  readonly platform: { readonly os: string; readonly release: string; readonly arch: string };
  readonly language: string;
  readonly diagnostics?: string;
  // The links the person said yes to, each with the place of its download in
  // the diagnostics' `recent` when those go.
  readonly links?: ReadonlyArray<{ readonly row?: number; readonly link: string }>;
}

/** A vote that went: a coming feature by its id, a language by its language and script. */
export interface Vote {
  readonly kind: "feature" | "language";
  readonly id: string;
}

/** The votes that went, by kind. */
export interface Voted {
  readonly features: ReadonlyArray<string>;
  readonly languages: ReadonlyArray<string>;
}

/**
 * `sent` with the report's id, which the person may quote, and how many of
 * the screenshots offered the address didn't store; or `not_sent`, for any reason
 * (no connection, a route that is down, the address refusing or limiting),
 * with the seconds the address asked to wait.
 */
export type Sent =
  | { readonly _tag: "sent"; readonly report: string; readonly unstored: number }
  | { readonly _tag: "not_sent"; readonly seconds?: number };

// The reports sent with no answer yet whose ids are kept.
const UNANSWERED_KEPT = 50;
// How long one stays the report to send again: the same few words later are
// more likely a new one.
const UNANSWERED_FOR: Micros = 3_600_000_000;
// What the person sent, which tells one report from another: their words and
// contact, the download it is about, whether the diagnostics go, the links
// and the screenshots.  Not the text of the diagnostics, which moves while
// they press Send again.
const sameReport = (
  body: FeedbackBody,
  images: ReadonlyArray<Uint8Array>,
  about: string | undefined,
): string => {
  const {
    diagnostics,
    links = [],
    app: _app,
    platform: _platform,
    language: _language,
    ...said
  } = body;
  const hash = createHash("sha256").update(
    JSON.stringify([said, about ?? null, diagnostics !== undefined, links.map((l) => l.link)]),
  );
  for (const image of images) hash.update(createHash("sha256").update(image).digest());
  return hash.digest("hex");
};

const REPORT_MS = 10_000;
const IMAGE_MS = 20_000;
// The longest wait a limit may ask for that a person is told of.
const LONGEST_WAIT = 3600;
// Marks the request as Arroxy's own for the intake, which holds no secret.
const MARKER = "feedback-v1";

/**
 * The screenshots a send was given, each base64, checked and stripped of
 * metadata (webp.ts): the bytes to post, or `bad`, the place of the first
 * that is no still WebP the intake takes.
 */
export const checkImages = (
  given: ReadonlyArray<string>,
): { readonly images: ReadonlyArray<Uint8Array> } | { readonly bad: number } => {
  const images: Array<Uint8Array> = [];
  for (const [i, text] of given.entries()) {
    const stripped = stripWebp(Buffer.from(text, "base64"), FEEDBACK_IMAGE_SIDE);
    if (stripped === undefined) return { bad: i };
    images.push(stripped);
  }
  return { images };
};

export const makeFeedback = (
  config: FeedbackConfig,
  deps: {
    readonly route: CurrentRoute;
    // Called once feedback went out, never for a report that didn't, nor for a vote.
    readonly onSent?: (by: Audience) => Effect.Effect<void>;
    readonly sql?: SqlClient.SqlClient;
  },
) => {
  const { sql } = deps;
  // The votes kept where there is no database, as in a test core.
  const kept: Array<Vote> = [];
  // The id of each report not answered as sent, the oldest first.
  const unanswered = new Map<string, { readonly id: string; readonly at: Micros }>();
  const idOf = (key: string, at: Micros): string => {
    const last = unanswered.get(key);
    const id = last !== undefined && at - last.at < UNANSWERED_FOR ? last.id : randomUUID();
    unanswered.delete(key);
    unanswered.set(key, { id, at });
    if (unanswered.size > UNANSWERED_KEPT) unanswered.delete(unanswered.keys().next().value!);
    return id;
  };
  // One request to the address, on the route the user set for Host's own
  // requests.  A redirect is a refusal: a report goes to the address named,
  // no other.  `pressed`: when the person sent it, a Try now for a route that
  // is down.  Answers the status and `Retry-After`; fails when nothing
  // answered.
  const request = (
    url: string,
    headers: Record<string, string>,
    body: string | Uint8Array,
    ms: number,
    pressed: Micros,
  ) =>
    Effect.gen(function* () {
      if ((yield* deps.route.gate([url], yield* now, pressed)) !== undefined)
        return yield* Effect.fail("held");
      const route = yield* deps.route.to(url);
      if (route === undefined) return yield* Effect.fail("held");
      return yield* Effect.tryPromise(async (signal) => {
        const dispatcher = dispatcherFor(route);
        try {
          const res = await Undici.request(url, {
            method: "POST",
            dispatcher,
            signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
            headers: { ...headers, "x-arroxy-upload": MARKER },
            body,
          });
          await res.body.dump();
          return { status: res.statusCode, wait: Number(res.headers["retry-after"]) };
        } finally {
          dispatcher.destroy().catch(() => undefined);
        }
      });
    });
  const ok = (status: number) => status >= 200 && status < 300;

  // The screenshots first, in order, each under the report's id.  The first
  // one the address refuses or fails ends the run, since the rest would meet
  // the same limit and a retry would only repeat the wait.  Answers how many were posted (the one that failed
  // included) and how many were stored.
  const postImages = (report: string, images: ReadonlyArray<Uint8Array>, pressed: Micros) =>
    Effect.gen(function* () {
      let posted = 0;
      let stored = 0;
      for (const [i, image] of images.entries()) {
        posted++;
        const res = yield* request(
          `${config.url}/image`,
          {
            "content-type": "image/webp",
            "x-arroxy-report": report,
            "x-arroxy-image": String(i + 1),
          },
          image,
          IMAGE_MS,
          pressed,
        ).pipe(Effect.orElseSucceed(() => undefined));
        if (res === undefined || !ok(res.status)) break;
        stored++;
      }
      return { posted, stored };
    });

  const post = (
    report: string,
    body: FeedbackBody,
    images: ReadonlyArray<Uint8Array>,
  ): Effect.Effect<Sent> =>
    Effect.gen(function* () {
      const pressed = yield* now;
      const { posted, stored } = yield* postImages(report, images, pressed);
      const res = yield* request(
        config.url,
        { "content-type": "application/json" },
        JSON.stringify({ report_id: report, ...body, ...(posted > 0 ? { images: posted } : {}) }),
        REPORT_MS,
        pressed,
      );
      if (ok(res.status))
        return { _tag: "sent", report, unstored: images.length - stored } as const;
      return res.status === 429 && Number.isInteger(res.wait) && res.wait > 0
        ? ({ _tag: "not_sent", seconds: Math.min(res.wait, LONGEST_WAIT) } as const)
        : ({ _tag: "not_sent" } as const);
    }).pipe(Effect.orElseSucceed((): Sent => ({ _tag: "not_sent" })));

  return {
    check: checkImages,
    /** The contact the last report carried, if it had one. */
    contact: (): Effect.Effect<string | undefined> =>
      sql === undefined
        ? Effect.succeed(undefined)
        : sql<{ contact: string | null }>`SELECT contact FROM feedback_contact`.pipe(
            Effect.map((rows) => rows[0]?.contact ?? undefined),
            Effect.orDie,
          ),
    /** Keeps the contact a report carried, or clears it when it had none. */
    remember: (contact: string | undefined): Effect.Effect<void> =>
      sql === undefined
        ? Effect.void
        : sql`UPDATE feedback_contact SET contact = ${contact ?? null}`.pipe(
            Effect.asVoid,
            Effect.orDie,
          ),
    /** The votes that went, each once, in the order they went. */
    voted: (): Effect.Effect<Voted> =>
      Effect.map(
        sql === undefined
          ? Effect.succeed(kept)
          : sql<Vote>`SELECT kind, id FROM feedback_votes ORDER BY at, rowid`.pipe(Effect.orDie),
        (rows) => ({
          features: rows.filter((r) => r.kind === "feature").map((r) => r.id),
          languages: rows.filter((r) => r.kind === "language").map((r) => r.id),
        }),
      ),
    /** Keeps that a vote went; one kept already stays as it was. */
    keepVote: (vote: Vote): Effect.Effect<void> =>
      sql === undefined
        ? Effect.sync(() => {
            if (!kept.some((k) => k.kind === vote.kind && k.id === vote.id)) kept.push(vote);
          })
        : Effect.flatMap(now, (at) =>
            sql`INSERT OR IGNORE INTO feedback_votes (kind, id, at)
              VALUES (${vote.kind}, ${vote.id}, ${at})`.pipe(Effect.asVoid, Effect.orDie),
          ),
    /**
     * Sends one report, under a new id unless it is one sent within the hour
     * that got no answer, after its screenshots (stripped WebP files, at most
     * three; the report says how many were posted).  `about`: the download it
     * is about, which tells two reports of the same words apart and isn't
     * sent.  `by`: whose client sends it; left out for a vote, which goes the
     * same way and says nothing of Arroxy.  Never fails, and keeps nothing: the
     * caller keeps the contact (`remember`).
     */
    send: (
      body: FeedbackBody,
      images: ReadonlyArray<Uint8Array> = [],
      about?: string,
      by?: Audience,
    ): Effect.Effect<Sent> =>
      Effect.flatMap(now, (at) => {
        const key = sameReport(body, images, about);
        return Effect.tap(post(idOf(key, at), body, images), (sent) => {
          if (sent._tag !== "sent") return Effect.void;
          unanswered.delete(key);
          return (by === undefined ? undefined : deps.onSent?.(by)) ?? Effect.void;
        });
      }),
  };
};
export type Feedback = ReturnType<typeof makeFeedback>;
