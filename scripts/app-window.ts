// Whether a run may start the tests that open Arroxy's real window: the shell
// journeys and the packaged app's.  vitest.config.ts leaves them out of a run
// that may not; each of those files also asks here itself, since Vitest finds
// no config when it is started in a package's folder.
import * as path from "node:path";

/**
 * Whether the window stays shut: on macOS, where dozens of starts come up in
 * front of whoever uses the Mac, unless in CI or where whoever runs the tests
 * asks for them with `ARROXY_APP_TESTS_HERE=1`, as in a macOS VM.  CI is told
 * by what only GitHub's and Forgejo's runners set, since people set `CI` by
 * hand to get a tool's plain output.
 */
export const windowShut =
  process.platform === "darwin" &&
  process.env["GITHUB_ACTIONS"] !== "true" &&
  process.env["FORGEJO_ACTIONS"] !== "true" &&
  process.env["ARROXY_APP_TESTS_HERE"] !== "1";

/** The line that says `files` didn't run, why, and how to run them. */
export const notRun = (files: ReadonlyArray<string>): string =>
  `Not run: ${files.join(", ")}. They open Arroxy's window again and again on this Mac's screen. To run them here anyway, set ARROXY_APP_TESTS_HERE=1.`;

/**
 * Throws, with `notRun`'s line, where the window stays shut.  Every test file
 * that opens it calls this with its own path before its first test.
 */
export const opensWindow = (file: string): void => {
  if (windowShut)
    throw new Error(notRun([path.relative(path.join(import.meta.dirname, ".."), file)]));
};
