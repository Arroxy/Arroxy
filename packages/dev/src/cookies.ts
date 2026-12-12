// The dev cookie store: sign-ins of throwaway accounts, which only the
// real-site suite and the probe use (CONTRIBUTING.md, Traps).
// `ARROXY_DEV_COOKIES` names it, so no one's path is committed: a folder,
// by its absolute path and outside every git worktree, which is checked,
// holding one Netscape cookies.txt file per site, named for the site's key,
// such as `youtube.txt`.  A plain folder on a Mac too: its accounts are
// throwaway, worth no Keychain prompt on every run.
//
// The store is read, never written: a run's daemon is given the file as its
// `cookies_file`, which the core never rewrites.

import * as fs from "node:fs";
import * as path from "node:path";

/** A site's sign-in in the store, or why there is none to use here. */
export type DevSignIn =
  | { readonly _tag: "file"; readonly path: string }
  | { readonly _tag: "none"; readonly reason: string };

export const STORE_VARIABLE = "ARROXY_DEV_COOKIES";

/**
 * Why the store `ARROXY_DEV_COOKIES` names can't be used, which a script
 * refuses to run on, or undefined: a relative path, which would mean a
 * different folder in each place a run starts from, or a folder inside a
 * git worktree, even through a symlink, where a commit could take a
 * sign-in along.
 */
export const storeMisplaced = (env: NodeJS.ProcessEnv = process.env): string | undefined => {
  const store = env[STORE_VARIABLE];
  if (store === undefined || store === "") return undefined;
  if (!path.isAbsolute(store))
    return `${STORE_VARIABLE} must name a folder by its absolute path: ${store}`;
  for (let dir = fs.existsSync(store) ? fs.realpathSync(store) : store; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git")))
      return `the dev cookie store must be outside every git worktree: ${store}`;
    if (path.dirname(dir) === dir) return undefined;
  }
};

/** The cookies.txt file the store holds for `site`, by its key such as `youtube`. */
export const devSignIn = (site: string, env: NodeJS.ProcessEnv = process.env): DevSignIn => {
  const store = env[STORE_VARIABLE];
  if (store === undefined || store === "")
    return { _tag: "none", reason: `${STORE_VARIABLE} is unset, so no site is signed in` };
  const misplaced = storeMisplaced(env);
  if (misplaced !== undefined) return { _tag: "none", reason: misplaced };
  const file = path.join(store, `${site}.txt`);
  return fs.existsSync(file)
    ? { _tag: "file", path: file }
    : { _tag: "none", reason: `the dev cookie store holds no ${site}.txt` };
};

/**
 * Every cookie value in a Netscape cookies.txt, the secrets a leak check
 * looks for.  A line starting `#HttpOnly_` is a cookie, not a comment.
 */
export const cookieValues = (text: string): ReadonlyArray<string> =>
  text
    .split("\n")
    .map((line) => line.replace(/\r$/, ""))
    .filter((line) => line !== "" && (!line.startsWith("#") || line.startsWith("#HttpOnly_")))
    .map((line) => line.split("\t"))
    .filter((fields) => fields.length >= 7)
    .map((fields) => fields.slice(6).join("\t"))
    .filter((value) => value !== "");
