// **The app tells each browser on this computer where the browser host is,**
// by the core's `browser_extension` setting, on by default: one launcher in the
// app's own folder, which runs the host (packages/browser-host) on this
// install, and a small file for each browser that names it, where that browser
// looks (@arroxy/os/browsers); on Windows two files of ours and the registry
// keys that name them.  Written at each start and change of the setting, and by
// the Windows installer, so a moved or updated app is found; off, and as Arroxy
// is uninstalled on Windows, all of it goes.
//
// - **Only the extensions listed here may start the host:** the browser holds
//   them to the file's list.  A build that isn't a release lists test
//   extensions under a host name of its own, so neither reaches the other.
// - **Only browsers that have run here are told:** one whose folder isn't there
//   gets none made for it.
// - **No link is written through,** and every file is the user's alone.
// - **The launcher clears the browser's environment** of what would change how
//   the host's runtime starts (`NODE_`, `ELECTRON_`, `ARROXY_`) before it starts
//   it: the host itself would be too late.
//
// On Windows, browsers of Chrome's family start the launcher through `cmd.exe`,
// which puts a variable's value in place of its name in percent signs, quoted or
// not: in a data folder called such as `%PATH%` they don't find it.
//
// Node only: tests run it with folders of their own.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { HOST_NAME } from "@arroxy/contract/browserHost";
import {
  browserPlaces,
  formatOf,
  type HostFormat,
  registryKeys,
  type Store,
  storeListings,
} from "@arroxy/os/browsers";
import { isUserDataFolder } from "@arroxy/os/dataFolder";
import { BROWSER_HOST, type HostCommand, hostCommand } from "@arroxy/os/hostCommand";
import { browsersUnsupported, type Install } from "@arroxy/os/installKind";
import { launched, removeShim, replace, sh, sideOf, sweepAside } from "./shimFiles.ts";

/** The extensions let in, by their ids, and the name they ask for the host by. */
export interface Extensions {
  readonly host: string;
  // Chrome's family: each store's id, and an unpacked build's.
  readonly chrome: ReadonlyArray<string>;
  readonly firefox: ReadonlyArray<string>;
}

/**
 * The ids the stores gave the extension, from the one table that has its
 * addresses too.  One goes in there only once it is ours: a file that names an
 * id anyone could still claim would let them in.
 */
const idsIn = (...stores: ReadonlyArray<Store>) => [
  ...new Set(stores.flatMap((s) => storeListings[s]?.id ?? [])),
];
const released: Extensions = {
  host: HOST_NAME,
  chrome: idsIn("chrome", "edge"),
  firefox: idsIn("firefox"),
};

/**
 * The ids a test build lets in.  Chrome's follows from the public `key` in the
 * test extension's manifest:
 * MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwJYZwEp54/4WSucnWsvZc9WiFmPvI3599c595W2pkJXZwLYAsukXaJfxli8gQ73dPbBvwrPUuxXWyk42keM2UHEBGf/Tb+FUUG56VA7tQ9qFA2yjS2/0+3DZeppvy85cUNJv5TbhxIdqmokAI7n+E3oYFFYrYNe+co07whhJN6edqQLOHpWowddiNgRsZtMOmovN1DByVOBUvH3Q15XV+F2tz82xyecc8/qm4Ba+vOxRsZkXLnOeRfICYo0r45NazT1YoOFHlBBZsW0SMG5yABn1/2rSD028NLUT0OQ0nMTRRPRm8gzcznf25d1yNKH2HAcj8ZQ9cJstbMRKMwTtUQIDAQAB
 */
const test: Extensions = {
  host: `${HOST_NAME}.test`,
  chrome: ["ebmginbnfighmnfehadhhpleggmbgngo"],
  firefox: ["extension-test@arroxy.com"],
};

// Defined by a package's build (packages/shell/package/bundle.ts); code run
// from source has none.
declare const __ARROXY_RELEASE__: boolean | undefined;

/** The extensions this build lets in. */
export const builtExtensions: Extensions =
  typeof __ARROXY_RELEASE__ === "boolean" && __ARROXY_RELEASE__ ? released : test;

/** The registry under the user's own root, a test's own in a test. */
export interface Registry {
  // Sets the key's default value, making the key.
  readonly set: (key: string, value: string) => Promise<void>;
  // Deletes the key; one that isn't there is no failure.
  readonly remove: (key: string) => Promise<void>;
}

/** What the app knows of itself, from which the files are written. */
export interface BrowsersHost {
  readonly packaged: boolean;
  readonly install: Install;
  // The app's executable and the browser host's entry script.
  readonly runtime: string;
  readonly entry: string;
  // The launcher the app ships, which Windows' is a copy of.
  readonly launcher: string;
  readonly dataFolder: string;
  // The app's own folder in it (`appFolder`, command.ts).
  readonly folder: string;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly extensions?: Extensions;
  readonly registry?: Registry;
}

type Places = Pick<BrowsersHost, "folder" | "env" | "home" | "platform"> & {
  readonly flatpak: boolean;
  readonly extensions: Extensions;
  readonly registry: Registry;
};

const MARK = "arroxy-browser-host";

// What was last applied: the setting, which the Windows installer, with no
// core to ask, goes by; and the install the launcher runs.
interface Kept {
  readonly on: boolean;
  readonly kind?: Install["kind"];
  readonly runs?: string;
}
const keptFile = (folder: string) => path.join(folder, "browsers.json");
const readKept = (folder: string): Partial<Kept> => {
  try {
    return JSON.parse(fs.readFileSync(keptFile(folder), "utf8")) as Partial<Kept>;
  } catch {
    return {};
  }
};
const keep = (folder: string, kept: Kept) => {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  replace(keptFile(folder), JSON.stringify(kept), 0o600);
};

// The folder of the launcher, and on Windows of the files the registry names:
// one for each host name, so a test build's extensions never start a release's
// host.
type Own = Pick<Places, "folder" | "platform" | "extensions">;
const ownFolder = (p: Own) => path.join(p.folder, "browsers", p.extensions.host);
const launcherIn = (p: Own) =>
  path.join(ownFolder(p), p.platform === "win32" ? `${MARK}.exe` : MARK);

const CLEARED = ["NODE_", "ELECTRON_", "ARROXY_"];

type Runs = Extract<HostCommand, { _tag: "runs" }>;

// The launcher's own words: what it clears, then sets, then runs.  On Windows
// this is its side file, in the launcher's format.
const launcherText = (c: Runs, entry: string, platform: NodeJS.Platform) => {
  const mark = `# ${MARK}: the Arroxy app rewrites this file at each start.`;
  if (platform === "win32")
    return [
      mark,
      ...CLEARED.map((prefix) => `clear ${prefix}`),
      `run ${c.command}`,
      `need ${entry}`,
      ...c.args.map((a) => `arg ${a}`),
      ...Object.entries(c.env).map(([k, v]) => `env ${k}=${v}`),
      `gone Arroxy is no longer at ${c.command}`,
      "",
    ].join("\r\n");
  return [
    "#!/bin/sh",
    mark,
    "while IFS= read -r arroxy_line; do",
    "  arroxy_name=${arroxy_line%%=*}",
    "  case $arroxy_name in",
    "    *[!A-Za-z0-9_]*) ;;",
    `    ${CLEARED.map((prefix) => `${prefix}*`).join(" | ")}) unset "$arroxy_name" ;;`,
    "  esac",
    "done <<ARROXY_END",
    "$(/usr/bin/env)",
    "ARROXY_END",
    `${Object.entries(c.env)
      .map(([k, v]) => `${k}=${sh(v)} `)
      .join("")}exec ${[c.command, ...c.args].map(sh).join(" ")}`,
    "",
  ].join("\n");
};

// The file by which a browser of `format` finds `launcher` and knows who may
// start it.
const hostFile = (e: Extensions, format: HostFormat, launcher: string) =>
  `${JSON.stringify(
    {
      name: e.host,
      description: "Arroxy",
      path: launcher,
      type: "stdio",
      ...(format === "chrome"
        ? { allowed_origins: e.chrome.map((id) => `chrome-extension://${id}/`) }
        : { allowed_extensions: e.firefox }),
    },
    null,
    2,
  )}\n`;
const idsOf = (e: Extensions, format: HostFormat) => (format === "chrome" ? e.chrome : e.firefox);

const isLink = (file: string) =>
  fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;
const isFolder = (folder: string) =>
  fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true;

const write = async (p: Places, launcher: string) => {
  if (p.platform === "win32") {
    for (const format of ["chrome", "firefox"] as const) {
      if (idsOf(p.extensions, format).length === 0) continue;
      const file = path.join(ownFolder(p), `${format}.json`);
      replace(file, hostFile(p.extensions, format, launcher), 0o600);
      await Promise.all(
        registryKeys
          .filter((k) => k.format === format)
          .map((k) => p.registry.set(`${k.key}\\${p.extensions.host}`, file)),
      );
    }
    return;
  }
  // Each folder once: browsers share some.
  const folders = new Map<string, HostFormat>();
  for (const b of browserPlaces(p))
    if (b.hosts !== undefined && isFolder(b.seen)) folders.set(b.hosts, formatOf(b.browser));
  for (const [folder, format] of folders) {
    if (idsOf(p.extensions, format).length === 0) continue;
    // One browser's folder that can't be written keeps no other from its file.
    try {
      // A person's own link to another browser's folder, which gets its own file.
      if (isLink(folder)) continue;
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const file = path.join(folder, `${p.extensions.host}.json`);
      if (isLink(file)) fs.rmSync(file);
      replace(file, hostFile(p.extensions, format, launcher), 0o600);
    } catch (e) {
      console.error("A browser can't be told where Arroxy is:", e);
    }
  }
};

const takeAway = async (p: Places) => {
  if (p.platform === "win32")
    await Promise.all(registryKeys.map((k) => p.registry.remove(`${k.key}\\${p.extensions.host}`)));
  // Of every browser, here still or not.
  for (const b of browserPlaces(p))
    try {
      if (b.hosts !== undefined && !isLink(b.hosts))
        fs.rmSync(path.join(b.hosts, `${p.extensions.host}.json`), { force: true });
    } catch (e) {
      console.error("A browser still names Arroxy:", e);
    }
  const own = ownFolder(p);
  if (!fs.existsSync(own)) return;
  removeShim(launcherIn(p));
  sweepAside(own);
  for (const format of ["chrome", "firefox"])
    fs.rmSync(path.join(own, `${format}.json`), { force: true });
  try {
    fs.rmdirSync(own);
    fs.rmdirSync(path.dirname(own));
  } catch {
    // A launcher a browser still runs, which a later start deletes, or another
    // build's beside it.
  }
};

type Where = Pick<BrowsersHost, "folder" | "env" | "home" | "platform" | "extensions" | "registry">;
const placesOf = (h: Where, flatpak: boolean): Places => ({
  folder: h.folder,
  env: h.env,
  home: h.home,
  platform: h.platform,
  flatpak,
  extensions: h.extensions ?? builtExtensions,
  registry: h.registry ?? userRegistry,
});

const isPortable = (kind: Install["kind"] | undefined) => kind === "portable" || kind === "scoop";

/**
 * Applies the setting: `on`, every browser here is told of this install; off,
 * none is told of any.  Does nothing where no browser could reach this install
 * (`browsersUnsupported`).  The portable build, which a browser reaches only
 * while it is open, leaves the launcher to an installed Arroxy that is there.
 * Without `on`, as the Windows installer asks, what was last applied holds,
 * and with nothing applied yet, on.
 */
export const applyBrowsers = async (h: BrowsersHost, on?: boolean): Promise<void> => {
  const { install } = h;
  const ownDataFolder = isUserDataFolder(h.dataFolder, h.platform, h.env, h.home);
  if (browsersUnsupported({ packaged: h.packaged, ownDataFolder, install }) !== undefined) return;
  const p = placesOf(h, install.kind === "flatpak");
  const kept = readKept(h.folder);
  if (!(on ?? kept.on ?? true)) {
    keep(h.folder, { on: false });
    return takeAway(p);
  }
  const launcher = launcherIn(p);
  const installed =
    isPortable(install.kind) &&
    kept.runs !== undefined &&
    !isPortable(kept.kind) &&
    fs.existsSync(kept.runs) &&
    fs.existsSync(launcher);
  if (!installed) {
    const c = hostCommand(
      {
        runtime: h.runtime,
        entry: h.entry,
        node: false,
        install,
        // Named always, so the host follows this app's folder whatever the
        // browser's environment says of one.
        data: h.dataFolder,
        // The browser runs in the person's session already.
        env: {},
      },
      BROWSER_HOST,
    );
    if (c._tag === "unsupported") return;
    fs.mkdirSync(ownFolder(p), { recursive: true, mode: 0o700 });
    sweepAside(ownFolder(p));
    const text = launcherText(c, h.entry, h.platform);
    if (launched(launcher)) {
      // The side file first: a launcher never runs with no side file.
      replace(sideOf(launcher), text, 0o600);
      replace(launcher, fs.readFileSync(h.launcher));
    } else replace(launcher, text, 0o700);
    keep(h.folder, {
      on: true,
      kind: install.kind,
      runs: "file" in install ? install.file : h.runtime,
    });
  }
  await write(p, launcher);
};

/**
 * Takes away all that `applyBrowsers` wrote, as the Windows uninstaller asks.
 * The setting stays, as the data folder does.
 */
export const retireBrowsers = (h: Where): Promise<void> => takeAway(placesOf(h, false));

const reg = (...args: ReadonlyArray<string>) =>
  new Promise<void>((resolve, reject) =>
    execFile(
      path.win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe"),
      args,
      { windowsHide: true, timeout: 10_000 },
      (e) => (e === null ? resolve() : reject(new Error(`reg ${args[0]} failed: ${e.code}`))),
    ),
  );
const userRegistry: Registry = {
  set: (key, value) =>
    reg("add", `HKCU\\${key}`, "/ve", "/t", "REG_SZ", "/d", value, "/f").catch((e: unknown) =>
      console.error("A browser can't be told where Arroxy is:", e),
    ),
  // Its failure mostly says that there was none.
  remove: (key) => reg("delete", `HKCU\\${key}`, "/f").catch(() => {}),
};
