// Where Arroxy's releases are published: the feed the packager names in a
// release's `app-update.yml`, and the feeds Host reads for it (update.ts).
// It imports nothing, since release scripts that run without the install
// read it.

/** GitHub's page of Arroxy's releases, where an install with no updater of its own gets a newer Arroxy. */
export const DOWNLOAD_LINK = "https://github.com/Arroxy/arroxy/releases";

/**
 * The feed a release's packages name when its build is given none, which
 * the release's `feed` step fills (release-build.ts): the app's updates
 * and, under `flatpak/repo/`, the Flatpak's repo.
 */
export const RELEASE_FEED = "https://updates.arroxy.com/";

/**
 * The folders every release publishes the same feed files to, in the order
 * Host reads them for an install whose feed is one of them: GitHub's latest
 * release first, whose bandwidth costs nothing, then the shipping feed, our
 * host, for when GitHub can't serve the release.  A release's
 * `app-update.yml` names the shipping feed alone; this list, not that file,
 * is the order.  An installed build keeps the list it shipped with, so a
 * feed added here, or a new order, reaches only later releases.
 */
export const RELEASE_FEEDS: ReadonlyArray<string> = [
  `${DOWNLOAD_LINK}/latest/download/`,
  RELEASE_FEED,
];
