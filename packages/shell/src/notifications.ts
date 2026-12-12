// The OS's own notification settings, which the first-start wizard opens
// where a notification needs the user's permission: macOS asks on the first
// one, and its Notifications pane is where a "Don't Allow" is undone.
// Windows and Linux ask no permission, so there is no pane to open.

const MAC_PANE = "x-apple.systempreferences:com.apple.Notifications-Settings.extension";

/** Opens the Notifications pane; false where the OS has none for an app to open. */
export const openNotificationSettings = async (
  platform: string,
  open: (url: string) => Promise<void>,
): Promise<boolean> => {
  if (platform !== "darwin") return false;
  await open(MAC_PANE);
  return true;
};
