// The person's agent programs as Arroxy finds them: the environment their
// terminal gives, where each program is, and a sign-in begun in the program
// itself.
//
// The core runs with little of the person's environment, and on macOS with
// launchd's short PATH, so a program started from there would miss its own
// folder, `node` or the person's settings for it.  T3 Code's reader asks their
// login shell, or Windows itself, for the variables named here and no others.

// Whoever imports this file checks T3's too, which name a package only take.ts's stand-in declares.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../../../vendor/t3code/typesOnly.d.ts" />

import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import {
  listExistingPosixCliDirs,
  listLoginShellCandidates,
  mergePathEntries,
  readEnvironmentFromLoginShell,
  resolveCommandPath,
  resolveWindowsEnvironment,
  runPosixProbe,
  setWindowsPath,
  WindowsShellEnvironment,
} from "@t3tools/shared/shell";
import { AnswerTrouble, type Program } from "./answers.ts";
import { inFolder, once, ran, seen, system } from "./run.ts";

type Env = Readonly<Record<string, string | undefined>>;

// What a program finds the person's account and settings by.
const accounts = [
  "CLAUDE_CONFIG_DIR",
  "ANTHROPIC_CONFIG_DIR",
  "ANTHROPIC_PROFILE",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "ANTHROPIC_VERTEX_BASE_URL",
  "ANTHROPIC_VERTEX_PROJECT_ID",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "ANTHROPIC_FOUNDRY_RESOURCE",
  "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
  "ANTHROPIC_FOUNDRY_BASE_URL",
  "AWS_PROFILE",
  "AWS_REGION",
  "AWS_BEARER_TOKEN_BEDROCK",
  "CLOUD_ML_REGION",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "CODEX_HOME",
  "CODEX_API_KEY",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
];
// And what else of theirs it runs by, their way to the network above all.
const theirs = [
  ...accounts,
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "CLAUDE_CODE_GIT_BASH_PATH",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
];
// How a version manager's own `node` is found again (T3 Code's os-jank.ts).
const managers = ["__MISE_DIFF", "FNM_MULTISHELL_PATH"];
// Of the core's own environment, what is the person's or the system's.
const kept =
  /^(PATH|HOME|USERPROFILE|TMPDIR|TEMP|TMP|SystemRoot|ProgramFiles|APPDATA|LOCALAPPDATA|XDG_.*|LANG|LC_.*|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS|DESKTOP_SESSION|GNOME_.*|KDE_.*)$/i;

/**
 * The person's environment as their terminal has it, for `Program.env`; `own`
 * is the core's, and `shells` are those to ask, the first that answers.  Takes as long as their shell takes to start, some seconds at
 * most; what a shell doesn't answer is left out.
 */
export const personEnvironment = async (
  own: Env,
  shells: ReadonlyArray<string> = listLoginShellCandidates(process.platform, undefined),
): Promise<Env> => {
  const base: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(own).filter(([k, v]) => v !== undefined && kept.test(k)),
  );
  if (process.platform === "win32") {
    const read = Effect.gen(function* () {
      const ask = yield* WindowsShellEnvironment;
      const set = yield* ask([...theirs, "ComSpec", "PATHEXT"], { loadProfile: false });
      return { ...set, ...(yield* resolveWindowsEnvironment({ ...base, ...set })) };
    });
    const { PATH, ...rest } = await once(read.pipe(Effect.provide(system)));
    const env = { ...base, ...rest };
    if (PATH !== undefined) setWindowsPath(env, PATH);
    return env;
  }
  // By name as well: macOS keeps Claude Code's sign-in under it.
  const { username } = os.userInfo();
  let shell: Env = {};
  for (const file of shells) {
    shell = await once(
      readEnvironmentFromLoginShell(
        file,
        ["PATH", ...managers, ...theirs],
        runPosixProbe,
        "20 seconds",
      ),
    ).catch(() => ({}));
    if (shell["PATH"] !== undefined) break;
  }
  const { HOME } = base;
  const more = [
    ...listExistingPosixCliDirs(base, process.platform),
    ...(HOME === undefined ? [] : [`${HOME}/.opencode/bin`, `${HOME}/.bun/bin`]),
  ].join(":");
  const known = mergePathEntries(shell["PATH"], base["PATH"], process.platform);
  const PATH = mergePathEntries(known, more, process.platform);
  return { ...base, ...shell, PATH, USER: username, LOGNAME: username };
};

/** Where the program of `kind` is, by the PATH of `env`; undefined where there is none. */
export const findProgram = (kind: Program["kind"], env: Env): Promise<string | undefined> =>
  once(
    resolveCommandPath(kind, { env }).pipe(
      Effect.map((file) => file ?? undefined),
      Effect.catch(() => Effect.succeed(undefined)),
      Effect.provide(system),
    ),
  );

const logins: { readonly [K in Program["kind"]]?: ReadonlyArray<string> } = {
  claude: ["auth", "login", "--claudeai"],
  codex: ["login"],
};
const logouts: { readonly [K in Program["kind"]]?: ReadonlyArray<string> } = {
  claude: ["auth", "logout"],
  codex: ["logout"],
};
/**
 * The programs a person signs in to, out of and into a second account of by one
 * press; OpenCode asks its questions in a terminal.
 */
export const canSignIn = (kind: Program["kind"]): boolean => logins[kind] !== undefined;

/**
 * Has the program open its own sign-in page in this computer's browser, and
 * waits until the person is through; the account is the program's alone, and
 * Arroxy sees none of it.  Rejects with an `AnswerTrouble` where the program
 * gives up, and with the signal's reason once that ends it.
 */
export const signIn = async (from: Program, signal: AbortSignal): Promise<void> => {
  const args = logins[from.kind];
  if (args === undefined) throw new AnswerTrouble("failed", "It has no sign-in to start here.");
  await using at = await inFolder(from);
  const { code, said } = await once(ran(at.source, args).pipe(Effect.provide(system)), signal);
  if (code !== 0) throw new AnswerTrouble("signed_out", said || "Nobody signed in.");
};

/**
 * Signs whoever is in `from`'s account out, as the program itself does it: of
 * the person's own account, in their terminal too.
 */
export const signOut = async (from: Program): Promise<void> => {
  const args = logouts[from.kind];
  if (args === undefined) throw new AnswerTrouble("failed", "It has no sign-out to start here.");
  await using at = await inFolder(from);
  const { code, said } = await once(ran(at.source, args).pipe(seen, Effect.provide(system)));
  if (code !== 0) throw new AnswerTrouble("failed", said || "It didn't sign out.");
};

/**
 * `from` by an account of its own, whose sign-in and settings lie in `folder`,
 * made here where it isn't yet, and in no place the person's own account uses.
 * Nothing of the person's that names an account goes with it, since a key set in
 * their terminal would answer in its place.
 *
 * On macOS Claude Code keeps the sign-in in the Keychain, under a name made of
 * the folder's path, so only `signOut` takes it from there, and `HOME` stays
 * the person's, which the Keychain is found by.  A Console sign-in lies in a
 * folder of Anthropic's instead, which every Claude Code shares, so that one is
 * the account's own as well.
 */
export const anotherAccount = async (from: Program, folder: string): Promise<Program> => {
  if (!canSignIn(from.kind)) throw new AnswerTrouble("failed", "It has one account.");
  const own = (name: string) => path.join(folder, name);
  const places: Env =
    from.kind === "claude"
      ? { CLAUDE_CONFIG_DIR: own("claude"), ANTHROPIC_CONFIG_DIR: own("anthropic") }
      : { CODEX_HOME: own("codex") };
  for (const place of Object.values(places)) await mkdir(place!, { recursive: true, mode: 0o700 });
  if (from.kind === "codex")
    // Never the system's key store, where Reset couldn't find it.
    await writeFile(own("codex/config.toml"), 'cli_auth_credentials_store = "file"\n', {
      mode: 0o600,
      flag: "wx",
    }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
    });
  const others = Object.entries(from.env).filter(([k]) => !accounts.includes(k.toUpperCase()));
  return { ...from, env: { ...Object.fromEntries(others), ...places } };
};

/** The accounts `anotherAccount` has made in `accounts`, by their folders' names. */
export const accountsIn = (accounts: string): Promise<ReadonlyArray<string>> =>
  readdir(accounts).catch(() => []);

/**
 * Signs the account in `folder` out and deletes the folder, `program` giving
 * the program it is of.  Where Claude Code can't sign it out on macOS, as when
 * the program is gone, the folder stays for another try, since only its path
 * leads to the sign-in in the Keychain; then it says false.
 */
export const dropAccount = async (
  folder: string,
  program: (kind: Program["kind"]) => Promise<Program>,
): Promise<boolean> => {
  const kind = (await accountsIn(folder)).includes("codex") ? "codex" : "claude";
  try {
    await signOut(await anotherAccount(await program(kind), folder));
  } catch {
    if (kind === "claude" && process.platform === "darwin") return false;
  }
  // On Windows a program that just ended may hold it for a moment more.
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  return true;
};
