// Scoop's manifest and Homebrew's cask a published release writes
// (channels.ts): what `scoop install arroxy` and `brew install --cask
// arroxy` then download and check.

import { expect, it } from "vitest";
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
const download = (file: string) =>
  `https://github.com/Arroxy/Arroxy/releases/download/v1.2.3/${file}`;

it("Scoop's manifest downloads the release's portable build with the hash SHA256SUMS lists, under the licence it's given, keeps the bucket's own description, and checks the release's repository for newer versions", () => {
  // Hand-written, modeled on the bucket's bucket/arroxy.json as old
  // Arroxy's release 0.7.4 left it (read 2026-11-20), its description
  // shortened.
  const was = {
    version: "0.7.4",
    description: "Free, open-source video downloader for YouTube and 2000+ other sites.",
    homepage: "https://github.com/antonio-orionus/Arroxy",
    license: "GPL-3.0-or-later",
    url: "https://github.com/antonio-orionus/Arroxy/releases/download/v0.7.4/Arroxy-win-x64-Portable.exe",
    hash: `sha256:${hex("0")}`,
    bin: "Arroxy-win-x64-Portable.exe",
    shortcuts: [["Arroxy-win-x64-Portable.exe", "Arroxy"]],
    checkver: "github",
    autoupdate: {
      url: "https://github.com/antonio-orionus/Arroxy/releases/download/v$version/Arroxy-Portable-$version.exe",
    },
  };
  const m = scoopManifest(was, release, "AGPL-3.0-or-later");
  expect({
    version: m["version"],
    description: m["description"],
    license: m["license"],
    url: m["url"],
    hash: m["hash"],
    bin: m["bin"],
    shortcuts: m["shortcuts"],
    // Scoop's checkver reads a GitHub homepage only, and the homepage is
    // arroxy.com.
    checkver: m["checkver"],
    // Scoop's autoupdate fills in `$version` when the maintainer runs it.
    autoupdate: m["autoupdate"],
  }).toEqual({
    version: "1.2.3",
    description: was.description,
    license: "AGPL-3.0-or-later",
    url: download("Arroxy-win-x64-Portable.exe"),
    hash: `sha256:${hex("a")}`,
    bin: "Arroxy-win-x64-Portable.exe",
    shortcuts: [["Arroxy-win-x64-Portable.exe", "Arroxy"]],
    checkver: { github: "https://github.com/Arroxy/Arroxy" },
    autoupdate: {
      url: "https://github.com/Arroxy/Arroxy/releases/download/v$version/Arroxy-win-x64-Portable.exe",
    },
  });
});

it("Homebrew's cask downloads the release's DMG for the Mac's architecture with the hash SHA256SUMS lists, only on the macOS the app runs on, leaves Gatekeeper's quarantine alone, and says the app updates itself, so a plain brew upgrade leaves it to its own updater", () => {
  const cask = homebrewCask(release);
  // Ruby's own `#{version}`, as Homebrew expands it.
  const block = (arch: string) => {
    const b = new RegExp(`on_${arch} do\\n([\\s\\S]*?)\\n\\s*end`).exec(cask)?.[1] ?? "";
    return {
      sha256: /sha256 "(.*)"/.exec(b)?.[1],
      url: /url "(.*)"/.exec(b)?.[1]?.replace("#{version}", /version "(.*)"/.exec(cask)?.[1] ?? ""),
    };
  };
  expect({
    arm: block("arm"),
    intel: block("intel"),
    // Electron 45's LSMinimumSystemVersion is 13.0: Ventura.
    macos: /depends_on macos: (.*)/.exec(cask)?.[1],
    // Notarized: no step strips Gatekeeper's quarantine.
    quarantine: cask.includes("quarantine"),
    // Homebrew's `auto_updates true`: `brew upgrade` skips the app unless
    // asked `--greedy`, so its updater replaces it after draining the core.
    updatesItself: /^\s*auto_updates true$/m.test(cask),
  }).toEqual({
    arm: { sha256: hex("c"), url: download("Arroxy-mac-arm64.dmg") },
    intel: { sha256: hex("d"), url: download("Arroxy-mac-x64.dmg") },
    macos: ":ventura",
    quarantine: false,
    updatesItself: true,
  });
});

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
