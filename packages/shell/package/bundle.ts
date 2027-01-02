// Stages the app's files for the packager: the shell, the core and the CLI
// bundled into plain JavaScript (the packaged app has no node_modules and
// Node strips no types from a package's files), the preload, the assets and
// the renderer's build, in one folder `electron-builder` takes as the app.
//
//   node packages/shell/package/bundle.ts <out-folder> <version>
//
// Layout, by whose paths the app, its installer script and the packaged
// journeys find files: `dist/main.js` (the app's main process),
// `dist/core.js` (the daemon's entry), `dist/cli.js` (the `arroxy` command's), `dist/install.js` and `dist/uninstall.js` (the Windows
// installer's and uninstaller's: they put the command on the PATH and take it away), `dist/mcp.js` (the MCP adapter, which `arroxy mcp` loads),
// `dist/browser-host.js` (the browser host, which a browser starts),
// `dist/preload.cjs` and `dist/toastsPreload.cjs`, `dist/look/` (Explore's extension), `assets/`, `renderer/`.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { build, type Plugin } from "vite";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { APP_ID, APP_NAME } from "../src/identity.ts";
import type { Reporting } from "../src/reporting.ts";
import { readFiles, thirdPartyNotices } from "./notices.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const shell = path.resolve(here, "..");
const root = path.resolve(shell, "..", "..");

// The ad blocker finds its preload through node_modules at load, which a
// package has none of: the bundle ships the file beside the code and names it.
const adblockerPreload = (): Plugin => ({
  name: "adblocker-preload-path",
  transform(code, id) {
    if (!/adblocker-electron[\\/]dist[\\/]esm[\\/]preload_path\.js$/.test(id)) return;
    const call = "createRequire(import.meta.url).resolve('@ghostery/adblocker-electron-preload')";
    if (!code.includes(call)) throw new Error("The ad blocker's preload path changed");
    return {
      code: `import { fileURLToPath as __preloadUrl } from "node:url";\n${code.replace(call, '__preloadUrl(new URL("./adblocker-preload.cjs", import.meta.url))')}`,
      map: null,
    };
  },
});

// Every bundle reports the version the package is given (contract
// handshake.ts, APP_VERSION): the daemon's hello and update check, the
// command's `--version` and connect's older-or-newer check agree with the
// updater's, which reads the package's own; the renderer's hello too, so
// no part of one package reports another version.
// They also say they are packaged (`@arroxy/os/dataFolder`, `checkout`), so
// no client takes the folder it is unpacked in for a checkout.
const builtAs = (version: string) => ({
  __ARROXY_VERSION__: JSON.stringify(version),
  __ARROXY_PACKAGED__: "true",
});

/**
 * Stages the app into `out`, as version `version`.  The app names the
 * addresses in `reporting` to its daemon, none unless given (config.ts,
 * `reportingFor`, says which build has any).  A `release` lets in the
 * extensions the stores give out, any other build test ones (browsers.ts).
 */
export const bundle = async (
  out: string,
  version: string,
  reporting: Reporting = {},
  release = false,
) => {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "dist"), { recursive: true });
  // Every file the builds read, for the notices of the packages they bundle.
  const read = new Set<string>();
  await build({
    root,
    logLevel: "warn",
    configFile: false,
    plugins: [adblockerPreload(), readFiles(read)],
    define: {
      ...builtAs(version),
      __ARROXY_REPORTING__: JSON.stringify(reporting),
      __ARROXY_RELEASE__: JSON.stringify(release),
    },
    build: {
      ssr: true,
      outDir: path.join(out, "dist"),
      emptyOutDir: false,
      target: "node24",
      minify: false,
      sourcemap: false,
      rollupOptions: {
        input: {
          main: path.join(shell, "src", "main.ts"),
          core: path.join(root, "packages", "core", "src", "main.ts"),
          cli: path.join(root, "packages", "cli", "src", "main.ts"),
          install: path.join(shell, "src", "installCommand.ts"),
          uninstall: path.join(shell, "src", "uninstallCommand.ts"),
        },
        output: {
          format: "esm",
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name]-[hash].js",
        },
      },
    },
    // Everything but Electron and Node is bundled: nothing is installed beside the app.
    ssr: { noExternal: true, external: ["electron"] },
  });
  // The MCP adapter and the browser host, each one file that loads nothing
  // else: an agent host keeps the one running for days, and a browser the other
  // while a page shows a download, across updates that replace every other
  // file, and an import made after its start would load a newer build's file,
  // or one that is gone (ARCHITECTURE.md, Agents).
  for (const name of ["mcp", "browser-host"])
    await build({
      root,
      logLevel: "warn",
      configFile: false,
      plugins: [readFiles(read)],
      define: builtAs(version),
      build: {
        ssr: true,
        outDir: path.join(out, "dist"),
        emptyOutDir: false,
        target: "node24",
        minify: false,
        sourcemap: false,
        rollupOptions: {
          input: { [name]: path.join(root, "packages", name, "src", "main.ts") },
          output: { format: "esm", entryFileNames: "[name].js", inlineDynamicImports: true },
        },
      },
      ssr: { noExternal: true },
    });
  const adblocker = createRequire(
    createRequire(path.join(shell, "package.json")).resolve("@ghostery/adblocker-electron"),
  ).resolve("@ghostery/adblocker-electron-preload");
  fs.copyFileSync(adblocker, path.join(out, "dist", "adblocker-preload.cjs"));
  read.add(adblocker);
  for (const p of ["preload.cjs", "toastsPreload.cjs"])
    fs.copyFileSync(path.join(shell, "src", p), path.join(out, "dist", p));
  fs.cpSync(path.join(shell, "src", "look"), path.join(out, "dist", "look"), { recursive: true });
  fs.cpSync(path.join(shell, "assets"), path.join(out, "assets"), { recursive: true });
  // Straight into the stage: the renderer's own `dist`, which a shell run
  // from source serves, stays as its build left it.
  await build({
    root: path.join(root, "packages", "renderer"),
    logLevel: "warn",
    define: builtAs(version),
    plugins: [readFiles(read)],
    build: { outDir: path.join(out, "renderer"), emptyOutDir: true },
  });
  // Arroxy's licence and the notices of what it bundles.
  fs.copyFileSync(path.join(root, "LICENSE"), path.join(out, "LICENSE.txt"));
  fs.writeFileSync(path.join(out, "THIRD_PARTY_NOTICES.txt"), thirdPartyNotices(read));
  // The packager reads the app's name, version and entry from here, and
  // Electron its name and Linux window class (identity.ts).  No
  // `productName`: Electron would name its default profile and cache
  // folders after it (PRODUCT_NAME says why that's never done).
  fs.writeFileSync(
    path.join(out, "package.json"),
    `${JSON.stringify(
      {
        name: APP_NAME,
        desktopName: `${APP_ID}.desktop`,
        version,
        description: "Arroxy",
        author: "Arroxy",
        license: "AGPL-3.0-or-later",
        main: "dist/main.js",
        type: "module",
      },
      null,
      2,
    )}\n`,
  );
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
)
  await bundle(path.resolve(process.argv[2] ?? "out/app"), process.argv[3] ?? APP_VERSION);
