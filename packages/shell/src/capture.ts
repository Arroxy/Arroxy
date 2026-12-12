// The window's own picture, for a feedback report's screenshot: the
// page of the renderer's window as it shows, taken from its web contents,
// never from the screen, so nothing outside the app can be in it.  The bytes
// are a PNG and stay in memory: the page re-encodes them, and nothing is
// written to disk.  Explore's page, a view of its own, isn't part of it.

/** The part of Electron's window a capture reads. */
export interface Capturable {
  isDestroyed(): boolean;
  readonly webContents: {
    capturePage(): Promise<{ isEmpty(): boolean; toPNG(): Uint8Array }>;
  };
}

/** The window as a PNG; undefined when there is no window or it shows nothing. */
export const captureWindow = async (
  window: Capturable | undefined,
): Promise<Uint8Array | undefined> => {
  if (window === undefined || window.isDestroyed()) return undefined;
  const image = await window.webContents.capturePage();
  return image.isEmpty() ? undefined : image.toPNG();
};
