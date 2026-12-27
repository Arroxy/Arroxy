// Windows' portable version beside the installed one, and the update list that
// names its file.  The installer itself runs only on Windows.

import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { portableFile, releaseFile } from "@arroxy/core/update";
import { withPortable } from "../package/feed.ts";
import { APP_ID } from "../src/identity.ts";
import { releasedInstaller } from "./fixtures/released-feed.ts";
import { givesWay, INSTALL_KEY, installedArroxy } from "../src/portable.ts";

const dirs: Array<string> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
// electron-updater's own modules, and the id electron-builder gives an app.
const updater = createRequire(
  createRequire(import.meta.url).resolve("electron-updater/package.json"),
);
const { UUID } = updater("builder-util-runtime");

// An old file opened out of habit would run an older core on the data the
// installed version wrote.
it("a portable opens the Arroxy installed here where that one is as new or newer, and runs itself beside an older one, an old Arroxy, one whose files are gone, and none", async () => {
  const at = async (o: { app?: string; exe?: boolean; key?: boolean }) => {
    // A folder in another script, as a Cyrillic user name's.
    const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-installed-")), "Їжак");
    dirs.push(path.dirname(folder));
    const app = path.join(folder, "resources", "app");
    fs.mkdirSync(app, { recursive: true });
    if (o.exe !== false) fs.writeFileSync(path.join(folder, "Arroxy.exe"), "");
    if (o.app !== undefined)
      fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ version: o.app }));
    const asked: Array<string> = [];
    const found = await installedArroxy(async (key) => {
      asked.push(key);
      return o.key === false
        ? undefined
        : `    InstallLocation    REG_SZ    ${folder}\r\n    KeepShortcuts    REG_SZ    true`;
    });
    expect(asked).toEqual([INSTALL_KEY]);
    return { opens: givesWay(found, "1.4.0"), exe: found?.exe === path.join(folder, "Arroxy.exe") };
  };
  expect({
    same: await at({ app: "1.4.0" }),
    newer: await at({ app: "1.10.0" }),
    older: await at({ app: "1.3.9" }),
    // Its app is one archive, with no `resources\\app`.
    old: (await at({})).opens,
    gone: (await at({ app: "1.4.0", exe: false })).opens,
    none: (await at({ key: false })).opens,
  }).toEqual({
    same: { opens: true, exe: true },
    newer: { opens: true, exe: true },
    older: { opens: false, exe: true },
    old: false,
    gone: false,
    none: false,
  });
  const builder = UUID.v5(APP_ID, UUID.parse("50e065bc-3134-11e6-9bab-38c9862bdaf3"));
  expect(INSTALL_KEY).toBe(`HKCU\\Software\\${builder}`);
});

// Every Arroxy released before runs the first `.exe` of `files:` as its
// installer, so the portable file listed there would run in its place.
it("an update list that names the portable file still gives every Arroxy there is its installer: the released ones, old Arroxy and this one", () => {
  // The list 1.1.0 was published with, its hash shortened.
  const published = [
    "version: 1.1.0",
    "files:",
    "  - url: Arroxy-win-x64-Setup.exe",
    "    sha512: oioxjPL31beiwHonnCn+Jw==",
    "    size: 127216700",
    "path: Arroxy-win-x64-Setup.exe",
    "sha512: oioxjPL31beiwHonnCn+Jw==",
    "releaseDate: '2026-12-24T15:20:45.423Z'",
    "",
  ].join("\n");
  const file = { name: "Arroxy-win-x64-Portable.exe", size: 115_000_000, sha512: "cG9ydGFibGU=" };
  const list = withPortable(published, file);
  const { findFile, parseUpdateInfo, resolveFiles } = updater("./out/providers/Provider.js");
  const url = new URL("https://updates.test/latest.yml");
  const info = parseUpdateInfo(list, "latest.yml", url);
  expect({
    updater: findFile(resolveFiles(info, url), "exe").url.pathname,
    core: releaseFile(list, "win32", "x64")?.name,
    portable: portableFile(list),
    // A build started over lists it once.
    again: withPortable(list, file) === list,
    released: releasedInstaller(list),
  }).toEqual({
    updater: "/Arroxy-win-x64-Setup.exe",
    released: "Arroxy-win-x64-Setup.exe",
    core: "Arroxy-win-x64-Setup.exe",
    portable: file,
    again: true,
  });
});
