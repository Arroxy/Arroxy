// The Windows user's PATH, which an app on the user's own data folder
// changes as a user's does when it puts the `arroxy` command there: the real
// user's registry (`HKCU\Environment`), whatever home a test gives the app.
// A packaged test that runs the app so puts it back as it found it.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { onTestFinished } from "vitest";

const run = promisify(execFile);

const userEnvironment = (script: string) =>
  run("powershell", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true); ${script}`,
  ]).then((r) => r.stdout.replaceAll("\r", "").replace(/\n+$/, ""));

// PowerShell's single-quoted string of `s`.
const quoted = (s: string) => `'${s.replaceAll("'", "''")}'`;

/**
 * The user's PATH as the registry holds it, unexpanded, and its kind (an
 * expandable string), one per line; empty when the user has none.
 * `restoreUserPath` puts back such a read.
 */
export const rawUserPath = () =>
  userEnvironment(
    "if ($k.GetValueNames() -contains 'Path') { $k.GetValue('Path', '', 'DoNotExpandEnvironmentNames'); $k.GetValueKind('Path') }",
  );

/** Sets `value` as the user's PATH, of `kind`, as `rawUserPath` reads one. */
export const setUserPath = (value: string, kind: string) =>
  userEnvironment(`$k.SetValue('Path', ${quoted(value)}, ${quoted(kind)})`);

/** Puts back the user's PATH `rawUserPath` read: none when it read none. */
export const restoreUserPath = async (before: string) => {
  const [value, kind] = before.split("\n");
  await (value === undefined || kind === undefined
    ? userEnvironment("$k.DeleteValue('Path', $false)")
    : setUserPath(value, kind));
};

/**
 * On Windows, puts the user's PATH back once the test ends, as it is now.
 * Called inside a test before anything that cleans up after an app on the
 * user's own data folder, so it runs after them all (`onTestFinished` runs
 * them last first) and nothing the ending app writes outlasts it.
 */
export const keepUserPath = async () => {
  if (process.platform !== "win32") return;
  const before = await rawUserPath();
  onTestFinished(() => restoreUserPath(before));
};
