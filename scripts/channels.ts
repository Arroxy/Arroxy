// The package managers a published release reaches beyond its own page
// Scoop's bucket and Homebrew's tap, each a repository beside the
// release's own, `<owner>/scoop-bucket` and `<owner>/homebrew-arroxy`,
// which `release-build.ts channels` writes once the maintainer publishes a
// release.  Old Arroxy's users added them under the old owner's names,
// which GitHub redirects to these, so one repository each serves
// both.  WinGet's manifest is Microsoft's tool's to write (publish.yml).

import { PACKAGES } from "../packages/shell/package/packages.ts";

/** What a release's channel files are made of. */
export interface Published {
  // `x.y.z`, without the tag's `v`.
  readonly version: string;
  // The release's repository, `<owner>/<name>`.
  readonly repo: string;
  // SHA256SUMS, by file name.
  readonly sums: ReadonlyMap<string, string>;
}

const fileOf = (name: string, arch: string) => {
  const p = PACKAGES.find((x) => x.name === name && x.arch === arch);
  if (p === undefined) throw new Error(`no ${name} for ${arch} is listed`);
  return p.file;
};
// The portable build, which runs where Scoop puts it, and each Mac's DMG.
const PORTABLE = fileOf("portable", "x64");
const DMGS = { arm: fileOf("dmg", "arm64"), intel: fileOf("dmg", "x64") };

/** The oldest macOS Arroxy runs on, its Electron's (LSMinimumSystemVersion), and Homebrew's name for it. */
export const MACOS_NEEDED = { version: "13.0", homebrew: ":ventura" };

const hashOf = (r: Published, file: string) => {
  const h = r.sums.get(file);
  if (h === undefined) throw new Error(`the release's SHA256SUMS lists no ${file}`);
  return h;
};

/**
 * Throws unless `version` is `was` (the version a channel holds, if it
 * holds one) or newer, so publishing an older release again, or rerunning
 * its job, never takes a channel's users back to it.
 */
export const refuseOlder = (channel: string, was: string | undefined, version: string) => {
  if (was === undefined) return;
  const parts = (v: string) => v.split(".").map(Number);
  const [a, b] = [parts(was), parts(version)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d > 0) return;
    if (d < 0) throw new Error(`${channel} holds ${was}, newer than ${version}`);
  }
};

/** The version a cask (`homebrewCask`) names, if it names one. */
export const caskVersion = (cask: string): string | undefined =>
  /^\s*version "([^"]*)"/m.exec(cask)?.[1];

const download = (repo: string, version: string, file: string) =>
  `https://github.com/${repo}/releases/download/v${version}/${file}`;

/**
 * The bucket's `bucket/arroxy.json` for release `r`, from the one the
 * bucket holds (`was`): the portable build at the release's address,
 * with the hash SHA256SUMS lists; the licence the release's package.json
 * names; the rest, such as the description, as the bucket has it.
 */
export const scoopManifest = (
  was: Readonly<Record<string, unknown>>,
  r: Published,
  licence: string,
): Record<string, unknown> => ({
  ...was,
  version: r.version,
  homepage: "https://arroxy.com",
  license: licence,
  url: download(r.repo, r.version, PORTABLE),
  hash: `sha256:${hashOf(r, PORTABLE)}`,
  bin: PORTABLE,
  shortcuts: [[PORTABLE, "Arroxy"]],
  // Scoop's own check for a newer version, which needs the repository
  // spelled out once the homepage isn't it.
  checkver: { github: `https://github.com/${r.repo}` },
  autoupdate: { url: download(r.repo, "$version", PORTABLE) },
});

/**
 * The tap's `Casks/arroxy.rb` for release `r`: the DMG of the Mac's
 * architecture, with the hash SHA256SUMS lists.  The build is notarized,
 * so the cask leaves Gatekeeper's quarantine alone.  It says the app
 * updates itself (`auto_updates`), so `brew upgrade` leaves it alone
 * unless asked `--greedy`, and the app's own updater replaces it.  Why:
 * the updater drains the daemon first, so no download is lost, while
 * Homebrew would replace the app under a running daemon.  `zap` names the
 * folders the app and old Arroxy keep (`dataFolder.ts`, `identity.ts`)
 * and its updater's (`updater.ts`, Squirrel's ShipIt).  `binary` links the
 * bundle's own `arroxy` command (packages/shell/package/arroxy.sh) into
 * Homebrew's bin folder, so a terminal and an agent have it before the app
 * ever opens; uninstalling the cask takes the link away.
 */
export const homebrewCask = (r: Published): string => `cask "arroxy" do
  version "${r.version}"

  on_arm do
    sha256 "${hashOf(r, DMGS.arm)}"
    url "https://github.com/${r.repo}/releases/download/v#{version}/${DMGS.arm}"
  end
  on_intel do
    sha256 "${hashOf(r, DMGS.intel)}"
    url "https://github.com/${r.repo}/releases/download/v#{version}/${DMGS.intel}"
  end

  name "Arroxy"
  desc "Video and audio downloader for YouTube and 2000+ other sites"
  homepage "https://arroxy.com"

  auto_updates true
  # The macOS the app's Electron needs (its LSMinimumSystemVersion, ${MACOS_NEEDED.version}).
  depends_on macos: ${MACOS_NEEDED.homebrew}

  app "Arroxy.app"
  binary "#{appdir}/Arroxy.app/Contents/Resources/arroxy"

  zap trash: [
    "~/Library/Application Support/Arroxy",
    "~/Library/Application Support/Arroxy Core",
    "~/Library/Caches/arroxy-app-updater",
    "~/Library/Caches/com.arroxy.app.ShipIt",
    "~/Library/Logs/Arroxy",
    "~/Library/Preferences/com.arroxy.app.plist",
    "~/Library/Saved Application State/com.arroxy.app.savedState",
  ]
end
`;

/**
 * The fields of WinGet's default-locale manifest a release sets: from its
 * repository and its licence, and the words WinGet shows and searches, kept
 * here as WinGet's catalogue is no other store's.  At most 16 tags of 40
 * characters and a short description of 256: more, and Microsoft's tool
 * refuses the manifest.  wingetcreate carries every other field over from
 * the last version.
 */
export const wingetLocale = (
  r: Pick<Published, "repo">,
  licence: string,
): Record<string, string | ReadonlyArray<string>> => {
  const [owner] = r.repo.split("/");
  return {
    PublisherUrl: `https://github.com/${owner}`,
    PublisherSupportUrl: `https://github.com/${r.repo}/issues`,
    PackageUrl: "https://arroxy.com",
    License: licence,
    LicenseUrl: `https://github.com/${r.repo}/blob/HEAD/LICENSE`,
    ShortDescription: "Free, open-source downloader for YouTube and thousands of other sites",
    Description:
      "Arroxy downloads videos, music, pictures, galleries and manga from YouTube and thousands of other sites, up to 8K HDR with Dolby audio. Paste a link, or browse inside the app and download the page you're on. Take a playlist or channel whole or in part, with subtitles and SponsorBlock. It has a built-in browser with sign-in, a command line, and MCP for your AI agent. No ads, no account, no paid tier and no usage limits.",
    Tags: [
      "audio-downloader",
      "downloader",
      "gallery-dl",
      "image-downloader",
      "manga-downloader",
      "media-downloader",
      "mp3-downloader",
      "playlist-downloader",
      "subtitle-downloader",
      "video-downloader",
      "youtube",
      "youtube-downloader",
      "yt-dlp",
      "yt-dlp-gui",
    ],
  };
};
