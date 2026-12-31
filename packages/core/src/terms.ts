// Whether new downloads wait for a person to read what Arroxy is for
// (ARCHITECTURE.md, What Arroxy asks by itself, "One question holds new
// downloads").  The answer is the setting `terms`, kept on this computer with
// when it came, through which client and which text it was given to; nothing
// reports it.  The text is the client package's (terms.ts).

import type { Micros } from "./time.ts";

/**
 * The text in force, by number, kept with each answer, so that a later change
 * of its meaning can tell who read which.  Nothing reads it yet: such a change
 * brings the page that asks again, in the window alone, since a script or a
 * server that agreed once keeps working.
 */
export const TERMS = 1;

/** The event key a hold on the question waits for. */
export const termsKey = "terms";

/** The question, while nobody has answered it. */
export interface TermsAsked {
  /** The last stamp of before this core first asked; none on one that asked from its first start. */
  readonly since?: Micros;
}

/**
 * Whether a download asked for at `added` waits for the answer: not one of
 * before this core first asked, nor what a list added then still finds.
 */
export const waitsForTerms = (asked: TermsAsked | undefined, added: Micros): boolean =>
  asked !== undefined && (asked.since === undefined || added > asked.since);

/** The environment variable whoever runs a server answers with, and its one value. */
export const TERMS_VARIABLE = "ARROXY_TERMS";
export const UNDERSTOOD = "understood";
