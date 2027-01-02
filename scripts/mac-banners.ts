// What a Chromium that Playwright starts on a Mac is told, so that it puts no
// banner on the screen of whoever uses that Mac.
//
// A Chromium or Chrome, also one without a window, asks macOS for
// notifications as it starts, and the Mac then asks its user in a banner
// whether it may.  `--disable-notifications` leaves that be.  Playwright's
// headless shell, which `chromium.launch()` takes, never asks.

const DISABLED = "--disable-features=";

interface Under {
  readonly defaultArgs: (o: object, persistent: boolean, profile: string) => Promise<string[]>;
}

/**
 * The arguments for a Chromium started by `chromium`, Playwright's own; none
 * off macOS.  Chromium heeds only the last list of disabled features, so this
 * one holds Playwright's own too, and a caller that disables more puts it in
 * the same argument.
 */
export const withoutBanners = async (chromium: object): Promise<ReadonlyArray<string>> => {
  if (process.platform !== "darwin") return [];
  // Playwright's public interface doesn't say what it starts a browser with.
  const { toImpl } = (
    chromium as { readonly _connection: { readonly toImpl: (x: object) => Under } }
  )._connection;
  const own = await toImpl(chromium).defaultArgs({}, true, "");
  const list = own.find((a) => a.startsWith(DISABLED));
  if (list === undefined) throw new Error("Playwright no longer says which features it disables");
  return [`${list},SystemNotifications`];
};
