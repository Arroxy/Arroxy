// Scoop's manifest and Homebrew's cask a published release writes
// (channels.ts): what `scoop install arroxy` and `brew install --cask
// arroxy` then download and check.

import * as fs from "node:fs";
import { expect, it } from "vitest";
import { MAC_COMMAND } from "../packages/shell/src/identity.ts";
import { caskVersion, homebrewCask, refuseOlder, scoopManifest, wingetLocale } from "./channels.ts";

const hex = (c: string) => c.repeat(64);
const release = {
  version: "1.2.3",
  repo: "Arroxy/Arroxy",
  sums: new Map([
    ["Arroxy-win-x64-Portable.exe", hex("a")],
    ["Arroxy-win-x64-Setup.exe", hex("b")],
    ["Arroxy-mac-arm64.dmg", hex("c")],
    ["Arroxy-mac-x64.dmg", hex("d")],
  ]),
};

it("neither channel's file can be made for a release whose SHA256SUMS lacks the file it downloads, which the error names", () => {
  const without = (file: string) => ({
    ...release,
    sums: new Map([...release.sums].filter(([name]) => name !== file)),
  });
  expect(() =>
    scoopManifest({}, without("Arroxy-win-x64-Portable.exe"), "AGPL-3.0-or-later"),
  ).toThrow("Arroxy-win-x64-Portable.exe");
  expect(() => homebrewCask(without("Arroxy-mac-x64.dmg"))).toThrow("Arroxy-mac-x64.dmg");
});

it("a channel never goes back to an older release: publishing one again while the channel holds a newer one is refused", () => {
  const tap = (version: string) => caskVersion(homebrewCask({ ...release, version }));
  const refused = (was: string | undefined, version: string) => {
    try {
      refuseOlder("the channel", was, version);
      return false;
    } catch {
      return true;
    }
  };
  expect({
    older: refused("1.0.1", "1.0.0"),
    olderInTheTap: refused(tap("1.0.1"), "1.0.0"),
    // A rerun of the same release's job.
    same: refused("1.0.0", "1.0.0"),
    fromOldArroxy: refused("0.7.4", "1.0.0"),
    numeric: refused("1.9.0", "1.10.0"),
    empty: refused(undefined, "1.0.0"),
  }).toEqual({
    older: true,
    olderInTheTap: true,
    same: false,
    fromOldArroxy: false,
    numeric: false,
    empty: false,
  });
});

it("WinGet's listing names the release's repository and licence, Arroxy's site, and the store listing's untranslated summary and first paragraph as its descriptions", () => {
  // Hand-written, modeled on the Flatpak's metainfo
  // (packages/shell/package/flatpak/*.metainfo.xml), a translation first.
  const metainfo = `<component type="desktop-application">
  <summary xml:lang="de">Video- und Audio-Downloader</summary>
  <summary>Video &amp; audio downloader</summary>
  <description>
    <p>
      Arroxy downloads what you
      watch &amp; listen to.
    </p>
    <p>Features:</p>
  </description>
</component>`;
  expect(wingetLocale(release, "AGPL-3.0-or-later", metainfo)).toEqual({
    PublisherUrl: "https://github.com/Arroxy",
    PublisherSupportUrl: "https://github.com/Arroxy/Arroxy/issues",
    PackageUrl: "https://arroxy.com",
    License: "AGPL-3.0-or-later",
    LicenseUrl: "https://github.com/Arroxy/Arroxy/blob/HEAD/LICENSE",
    ShortDescription: "Video & audio downloader",
    Description: "Arroxy downloads what you watch & listen to.",
  });
});

it("the cask links the command the macOS package puts in the bundle", () => {
  const linked = /^\s*binary "#\{appdir\}\/Arroxy\.app\/Contents\/([^"]+)"$/m.exec(
    homebrewCask(release),
  )?.[1];
  expect(linked).toBe(MAC_COMMAND.join("/"));
});

// A Windows checkout keeps no mode bits.
it.skipIf(process.platform === "win32")(
  "the bundle's command ships runnable, as a terminal and Homebrew's link run it",
  () => {
    const shipped = new URL("../packages/shell/package/arroxy.sh", import.meta.url);
    expect(fs.statSync(shipped).mode & 0o111).toBe(0o111);
  },
);
