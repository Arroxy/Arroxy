// A run from a checkout's tools list: the dev tools cache
// `scripts/tools/build.ts` builds, which ARROXY_DEV_TOOLS names.

import * as path from "node:path";

/** The dev tools cache ARROXY_DEV_TOOLS names, from `cwd`; none when it is unset or empty. */
export const devToolsFolder = (
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string | undefined => {
  const cache = env["ARROXY_DEV_TOOLS"];
  return cache === undefined || cache === "" ? undefined : path.resolve(cwd, cache);
};

/**
 * The daemon's `flags` with `--tools` on the dev tools cache (`devToolsFolder`),
 * unless they name a tools list already or there is none.
 */
export const withDevTools = (
  flags: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): ReadonlyArray<string> => {
  const cache = devToolsFolder(env, cwd);
  if (cache === undefined || flags.includes("--tools")) return flags;
  return [...flags, "--tools", cache];
};
