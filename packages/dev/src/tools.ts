// The dev tools cache: the real tools as `scripts/tools/build.ts` builds
// them, signed with a dev key, which `ARROXY_DEV_TOOLS` names.  Only the
// arroxy dev sandbox and CI have one, never a developer's own computer,
// since the tools are downloaded binaries (scripts/sbx-test.sh).

import * as fs from "node:fs";
import * as path from "node:path";
import type { ToolName, ToolRef } from "@arroxy/engine/values";
import { devToolsFolder } from "@arroxy/os/devTools";
import { unpackTarBr } from "@arroxy/manifest/tar";

type Obj = { readonly [k: string]: any };

/** The cache's folder; throws, naming where the cache exists, when there is none. */
export const devToolsCache = (): string => {
  const cache = devToolsFolder();
  if (cache === undefined)
    throw new Error(
      "ARROXY_DEV_TOOLS is unset or empty: tests that run the real tools run in the arroxy dev sandbox and on CI",
    );
  return cache;
};

/**
 * Whether tests go without `name`: the list in `cache`, by default the dev
 * tools cache, names no version of it and says one was taken back, as the list
 * a release is tested with says of each tool its users aren't given
 * (scripts/tools/update.ts, `told`).  One that only lacks it is a broken cache.
 */
export const goesWithout = (name: ToolName, cache: string = devToolsCache()): boolean => {
  const list = JSON.parse(fs.readFileSync(path.join(cache, "manifest.json"), "utf8")) as Obj;
  const withdrawn = (list["withdrawn"] ?? []) as ReadonlyArray<string>;
  return list["tools"][name] === undefined && withdrawn.some((w) => w.startsWith(`${name}@`));
};

/**
 * The newest version of `name` for this machine (else its first platform,
 * for a tool that is the same everywhere) in `cache`, by default the dev
 * tools cache, unpacked into `dir`.
 */
export const unpackDevTool = async (
  name: ToolName,
  dir: string,
  cache: string = devToolsCache(),
): Promise<ToolRef> => {
  const list = JSON.parse(fs.readFileSync(path.join(cache, "manifest.json"), "utf8")) as Obj;
  const version = list["tools"][name]["versions"][0];
  const platforms = version["platforms"] as Obj;
  const build = (platforms[`${process.platform}-${process.arch}`] ??
    Object.values(platforms)[0]) as Obj | undefined;
  if (build === undefined)
    throw new Error(`${cache} holds no build of ${name} for ${process.platform}-${process.arch}`);
  await unpackTarBr(path.join(cache, path.basename(new URL(build["url"]).pathname)), dir);
  return {
    tool: name,
    version: version["version"],
    dir,
    files: Object.fromEntries(
      Object.entries(build["files"] as Obj).map(([k, v]) => [k, path.join(dir, v as string)]),
    ),
    env: Object.fromEntries(
      Object.entries((build["env"] ?? {}) as Obj).map(([k, v]) => [
        k,
        String(v).replaceAll("${dir}", dir),
      ]),
    ),
  };
};
