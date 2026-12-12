// A Quit asked while the app's start waits for its core, before the app's
// own Quit handling exists (main.ts registers it once the start settles):
// held, so the app doesn't end while the daemon its start may be bringing
// up runs on without an app, or stays stuck where no Force stop finds it.
// The wait is a handshake's time, or a minute when the OS translates the
// app (`startSeconds`, contract/handshake.ts).  `settled` stops holding and says whether a
// Quit was asked, which the caller then carries out.

/** The part of Electron's `app` this needs. */
export interface QuitSource {
  readonly on: (event: "before-quit", f: (e: { preventDefault: () => void }) => void) => unknown;
  readonly removeListener: (
    event: "before-quit",
    f: (e: { preventDefault: () => void }) => void,
  ) => unknown;
}

/** Holds every Quit from now until `settled`, which says whether one came. */
export const holdQuitDuringStart = (app: QuitSource): { readonly settled: () => boolean } => {
  let asked = false;
  const hold = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    asked = true;
  };
  app.on("before-quit", hold);
  return {
    settled: () => {
      app.removeListener("before-quit", hold);
      return asked;
    },
  };
};
