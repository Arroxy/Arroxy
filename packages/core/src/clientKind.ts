// What a session's kind of client says about who is behind its calls.  A rule
// that turns on that asks here, and only what counts or keeps the kind itself,
// as a usage mark does, reads it.  ClientKind is open, so a kind no list here
// names, as a later one's, is no person's window and no agent's.

/** Whether a person reads and presses what it shows: a window of Arroxy's own. */
export const isPersonsClient = (client: string): boolean =>
  client === "renderer" || client === "phone";

/** Whether an AI agent sends its calls; a person's own command line is theirs. */
export const isAgents = (client: string): boolean => client === "mcp";

/** Whether it is the browser extension (`extensionMay.ts` says what it may do). */
export const isExtension = (client: string): boolean => client === "extension";

/**
 * Whether its word isn't the person's own: what a site wrote may have talked
 * an agent into a call, and a site's page or a changed extension may be
 * behind the extension's.  What only a person may say, such as a yes to a
 * risk, a call from one must carry as their confirmation or is refused.
 */
export const needsPersonsWord = (client: string): boolean =>
  isAgents(client) || isExtension(client);
