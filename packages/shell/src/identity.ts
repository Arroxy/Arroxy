// The app's names (see docs/adr/0013-own-name-and-data-folder.md).  The OS keeps new Arroxy's things under names of
// its own rather than old Arroxy's `arroxy`, while people read "Arroxy".
// Two places stay shared: release 1's installer reuses the folder old
// Arroxy was installed in, which it finds by the shared id, and the store
// of the sign-ins' key tells the two apart only by case (main.ts).

/**
 * The app's id, as the installers register it: old Arroxy's, so release 1
 * installs over it (ARCHITECTURE.md, Updates, "Packaging").  Windows shows
 * notifications and groups taskbar windows by it (`app.setAppUserModelId`);
 * Linux's launcher and window are matched by it (`desktopName`).
 */
export const APP_ID = "com.arroxy.app";

/**
 * The launch agent a macOS login starts this app hidden by: the property
 * list the bundle ships in `Contents/Library/LaunchAgents`
 * (packages/shell/package/login-agent.plist), which opens the app
 * with `--hidden` and ends.  A main-app login item takes no arguments, and
 * the Apple event that says it launched at login came at only some logins.
 */
export const LOGIN_AGENT = `${APP_ID}.login.plist`;

/**
 * The name the package stages, which Electron and the packager derive the
 * app's own places from: Electron's default profile folder, the updater's
 * cache folder, the uninstaller's app-data folder, the Linux binary, a
 * fresh Windows install's folder.  Old Arroxy's was `arroxy`, so these
 * would be old Arroxy's.
 */
export const APP_NAME = "arroxy-app";

/**
 * The name people read: menus, launchers, notifications, the installer,
 * and the app's `app.name` at run time.  Never a folder's name, nor one
 * derived from `app.name` (such as macOS's `getPath("logs")`): on a
 * case-blind disk `Arroxy` is old Arroxy's `arroxy`.
 */
export const PRODUCT_NAME = "Arroxy";

/**
 * The `arroxy` command inside the macOS app bundle, by its path in
 * `Contents` (package/arroxy.sh), which the Homebrew cask links into its
 * bin folder (scripts/channels.ts).
 */
export const MAC_COMMAND = ["Resources", "arroxy"] as const;
