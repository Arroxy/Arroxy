// What Arroxy is for, and who is asked to read it before their downloads start
// (ARCHITECTURE.md, What Arroxy asks by itself, "One question holds what the
// window adds").  The answer is the setting `terms`, kept on this computer with
// when it came, through which client and which text it was given to; nothing
// reports it.  The page's text is the client package's (terms.ts).

import type { Micros } from "./time.ts";

/**
 * The text in force, by number, kept with each answer, so that a later change
 * of its meaning can tell who read which.  Nothing reads it yet: such a change
 * brings the page that asks again.
 */
export const TERMS = 1;

/** Where the whole of it stands. */
export const TERMS_PAGE = "https://github.com/Arroxy/arroxy#terms";

/** The event key a hold on the question waits for. */
export const termsKey = "terms";

/** The question, while nobody has answered it. */
export interface TermsAsked {
  /** The last stamp of before this core first asked; none on one that asked from its first start. */
  readonly since?: Micros;
}

// The clients whose person gets the page with its button: the app, its tray and
// hotkey included, and the phone web app.  An allow-list, since ClientKind is
// open: a client with no such page could only leave its downloads waiting.
const withPage: ReadonlySet<string> = new Set(["shell", "renderer", "phone"]);

/** Whether this kind of client shows the page; any other is told in a note, once. */
export const showsTerms = (client: string): boolean => withPage.has(client);

/**
 * Whether a download of an add made at `added` by this kind of client waits for
 * the answer: only one from a client that shows the page, and not one of before
 * this core first asked, nor what a list added then still finds.
 */
export const waitsForTerms = (
  asked: TermsAsked | undefined,
  client: string,
  added: Micros,
): boolean =>
  asked !== undefined && showsTerms(client) && (asked.since === undefined || added > asked.since);

/** The environment variable whoever runs a server may answer with, and its one value. */
export const TERMS_VARIABLE = "ARROXY_TERMS";
export const UNDERSTOOD = "understood";
