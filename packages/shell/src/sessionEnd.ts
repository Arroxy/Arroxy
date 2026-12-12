// The OS ending the session is Quit without its question (ARCHITECTURE.md,
// Daemon, "Lifetime"): the daemon drains before the machine goes, bounded
// (`SESSION_END_BOUND_MS`).  Left alone the shell exits at once, as
// Chromium does on the OS's word, and the OS kills the daemon mid-write
// instead of letting it stop.  So where Electron lets the app wait, by
// `powerMonitor`'s `shutdown`, the shell does: on macOS for a logout,
// restart or shutdown, though one another app then cancels still ends the
// app; on Linux, for a shutdown or reboot only, never a logout, and for as
// long as logind's delay lock allows, 5 s by default (the Flatpak may talk
// to logind for it).  Windows waits, for a shutdown, restart or logout,
// only for an app that refuses its query and gives a reason, which takes
// the shell's native module (`native/`): while it loads, from a hidden
// window's `query-session-end`, Windows shows its "preventing shutdown"
// screen with that reason, and a shutdown the user cancels there still ends
// the app.  Elsewhere, and on Windows without the module, the daemon is
// killed with the session and its downloads resume at the next start; on
// Linux a SIGTERM still drains it.  The wait ends with the app, which exits
// once its session with the drained daemon closes; if the drain outlasts
// the bound, the app exits anyway and the OS has the rest.

/** The longest the app holds the OS's shutdown or logout for the daemon's drain. */
export const SESSION_END_BOUND_MS = 15_000;

/** What `sessionEnd` needs of the app; main.ts gives the real ones, tests script them. */
export interface SessionEndHost {
  /** Quit without its question: the daemon starts to drain. */
  readonly drain: () => void;
  /** Ends the app now, whatever the daemon is doing. */
  readonly exit: () => void;
  /** Runs `f` after `ms`. */
  readonly later: (ms: number, f: () => void) => void;
  /** Gives the OS the reason the app waits, where the OS asks for one (Windows); never throws. */
  readonly block: () => void;
}

/** An event the OS's end of the session can be held on. */
export interface Holdable {
  readonly preventDefault: () => void;
}

export const sessionEnd = (host: SessionEndHost) => {
  let ending = false;
  return {
    /**
     * The OS says the session ends: it waits, and the drain starts, once
     * however often it says so; past the bound the app exits.
     */
    hold: (event: Holdable) => {
      event.preventDefault();
      if (ending) return;
      ending = true;
      host.drain();
      host.later(SESSION_END_BOUND_MS, host.exit);
      host.block();
    },
    /**
     * Whether the app's own quit waits for the drain, as Linux's SIGTERM
     * quit does after the OS said the session ends: not the quit of an
     * update's installer, which has to end the app.
     */
    holdsQuit: (installing: boolean) => ending && !installing,
  };
};
