// Bundles the journey into one self-contained ESM file, `journey.mjs`, that
// the installed app's binary runs in Node mode: everything but Node's own
// modules is inlined, since a machine under test has no node_modules.  It
// is test code a release check copies to a clean machine, never part of a
// package.
//
//   node packages/journey/build.ts <out-folder> [version]

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { APP_VERSION } from "@arroxy/contract/handshake";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = path.resolve(here, "..", "..");

/**
 * Writes `journey.mjs` into `out` and answers its path.  It speaks as app
 * version `version`, as the package it drives is built (contract
 * handshake.ts, APP_VERSION), so the start never takes that package's core
 * for an older one to replace; and it says it is packaged
 * (`@arroxy/os/dataFolder`, `checkout`), so it reaches the user's data
 * folder wherever it is copied.
 */
export const buildJourney = async (out: string, version: string = APP_VERSION) => {
  await build({
    root,
    logLevel: "warn",
    configFile: false,
    define: {
      __ARROXY_VERSION__: JSON.stringify(version),
      __ARROXY_PACKAGED__: "true",
    },
    build: {
      ssr: true,
      outDir: out,
      emptyOutDir: false,
      target: "node24",
      minify: false,
      sourcemap: false,
      rollupOptions: {
        input: { journey: path.join(here, "src", "main.ts") },
        output: { format: "esm", entryFileNames: "[name].mjs", codeSplitting: false },
      },
    },
    ssr: { noExternal: true },
  });
  return path.join(out, "journey.mjs");
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
)
  await buildJourney(path.resolve(process.argv[2] ?? "out/journey"), process.argv[3]);
