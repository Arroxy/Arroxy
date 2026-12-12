import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { CacheKeyIdGenerator, VitestPluginContext } from "vitest/node";
import config, { globsUncached } from "../vitest.config.ts";

// The cache key generator each project's plugin hook registers.
const keyOf = (): CacheKeyIdGenerator => {
  let generator: CacheKeyIdGenerator | undefined;
  globsUncached.configureVitest({
    defineCacheKeyGenerator: (g: CacheKeyIdGenerator) => {
      generator = g;
    },
  } as unknown as VitestPluginContext);
  return generator!;
};
const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

it("keeps a module that globs files out of Vitest's file cache in every project, the window's catalog loader with its type argument included, so a language added later is found, and leaves every other module cached", () => {
  expect(config.plugins).toContain(globsUncached);
  // A project gets the root's plugins only by extending it.
  for (const project of config.test!.projects as ReadonlyArray<{ extends?: unknown }>)
    expect(project.extends).toBe(true);
  const key = keyOf();
  const at = (file: string) => key({ id: file, sourceCode: source(file) } as never);
  expect(at("packages/renderer/src/lib/i18n.ts")).toBe(false);
  expect(at("packages/client/src/language.ts")).toBeUndefined();
});
