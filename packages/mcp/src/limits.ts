// What agent hosts allow a tool call (spec: results; ARCHITECTURE.md, Agents).

/** A result stays under this many characters, under every host's cut. */
export const RESULT_LIMIT = 20_000;
/** A wait ends within this many milliseconds, under every host's tool timeout. */
export const WAIT_LIMIT_MS = 50_000;
