// Votes to Arroxy's maintainers (the contract's `VoteSend`): the one place
// that knows what a vote is.  A feature counts by its id; a language by its
// language and script alone (`languageOnly`: `pl-PL` is `pl`), the same key
// whether it comes from a write, a device's setting or its locale, or old
// Arroxy's file, and one this build has words for, by the rule that picks
// the language shown, is no vote.  It says which language a person asked for
// has no words (`lacking`), whether a vote for one went (`asked`), and plans
// each vote: shipped, already sent or on its way, or to send, holding it as
// on its way until the send settles, so two racing votes send once.  The
// votes that went are kept by Feedback (feedback.ts), which sends them; a
// core with no feedback address takes no votes.

import { Effect } from "effect";
import { languageOnly, languageShown, matchLanguage } from "@arroxy/contract/language";
import type { Feedback, Voted } from "./feedback.ts";
import type { Hub } from "./hub.ts";
import { shippedLanguages } from "./release-notes.ts";

/** A vote as the write names it. */
export type VoteWrite =
  | { readonly kind: "feature"; readonly id: string }
  | { readonly kind: "language"; readonly code: string };

/**
 * What a vote comes to: no feedback address to send it to; a language this
 * build has words for (`language`, the one it has); already sent or on its
 * way; or a send of `message`.  `send` runs it through `transport`, the
 * feedback send of that message, holding the vote as on its way only while
 * it runs and keeping it once it went; a vote another send took up in the
 * meantime answers `onTheWay` instead and sends nothing.
 */
export type Plan<R> =
  | { readonly _tag: "none" }
  | { readonly _tag: "shipped"; readonly language: string }
  | { readonly _tag: "unchanged" }
  | {
      readonly _tag: "send";
      readonly message: string;
      readonly send: (
        transport: Effect.Effect<{ readonly report: R; readonly went: boolean }>,
        onTheWay: R,
      ) => Effect.Effect<R>;
    };

export const makeVotes = (deps: {
  // Read when asked, as Host, which holds it, is made after Settings.
  readonly feedback: () => Feedback | undefined;
  readonly hub: Hub;
  // The languages this build has words for; Arroxy's, unless a test says.
  readonly languages?: ReadonlyArray<string>;
  // Every device's record, which a vote for a language changes (what it
  // offers, first start's offer).
  readonly devicesChanged: Effect.Effect<void>;
}) => {
  const languages = deps.languages ?? shippedLanguages;
  const flying = new Set<string>();
  const voted: Effect.Effect<Voted | undefined> = Effect.suspend(() => {
    const feedback = deps.feedback();
    return feedback === undefined ? Effect.succeed(undefined) : feedback.voted();
  });
  return {
    /** A tag as a vote names its language, such as `pl` for `pl-PL`; undefined for one that names none. */
    named: (code: string): string | undefined => languageOnly(code),
    /**
     * The language a person asked for that this build has no words for:
     * their Language `setting`, else the `locale` their app reports, as the
     * language shown is picked; undefined when it has words or nothing names one.
     */
    lacking: (setting: string | undefined, locale: string | undefined): string | undefined => {
      const tag = languageShown(setting, locale === undefined ? [] : [locale], languages).lacking;
      return tag === undefined ? undefined : languageOnly(tag);
    },
    /** Whether this core takes votes: it has a feedback address. */
    takes: (): boolean => deps.feedback() !== undefined,
    /** The votes that went; undefined where the core takes none. */
    voted,
    /** Whether a vote for `language` (as `named` gives it) went. */
    asked: (language: string): Effect.Effect<boolean> =>
      Effect.map(voted, (v) => v?.languages.includes(language) === true),
    /** What `vote` comes to; nothing is held as on its way until its `send` runs. */
    plan: <R>(vote: VoteWrite): Effect.Effect<Plan<R>> =>
      Effect.gen(function* () {
        const feedback = deps.feedback();
        if (feedback === undefined) return { _tag: "none" } as const;
        const kind = vote.kind;
        const id = kind === "feature" ? vote.id : languageOnly(vote.code);
        if (id === undefined) return { _tag: "none" } as const;
        if (kind === "language") {
          const shipped = matchLanguage([id], languages);
          if (shipped !== undefined) return { _tag: "shipped", language: shipped } as const;
        }
        const key = `${kind}:${id}`;
        const sent = yield* feedback.voted();
        if (flying.has(key) || (kind === "feature" ? sent.features : sent.languages).includes(id))
          return { _tag: "unchanged" } as const;
        return {
          _tag: "send",
          message: kind === "feature" ? `I want this: ${id}` : `I want this language: ${id}`,
          send: (transport, onTheWay) =>
            Effect.suspend(() => {
              if (flying.has(key)) return Effect.succeed(onTheWay);
              flying.add(key);
              return Effect.gen(function* () {
                // Another send for it may have gone since this one was planned.
                const kept = yield* feedback.voted();
                if ((kind === "feature" ? kept.features : kept.languages).includes(id))
                  return onTheWay;
                const { report, went } = yield* transport;
                if (went) {
                  yield* feedback.keepVote({ kind, id });
                  yield* deps.hub.publish({ type: "vote", key: "" });
                  if (kind === "language") yield* deps.devicesChanged;
                }
                return report;
              }).pipe(Effect.ensuring(Effect.sync(() => void flying.delete(key))));
            }),
        } as const;
      }),
  };
};
export type Votes = ReturnType<typeof makeVotes>;
