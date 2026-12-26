// The OS's own notification settings, which the first-start wizard and
// Settings open where a notification needs the user's permission: macOS asks on the first
// one, and its Notifications pane is where a "Don't Allow" is undone.
// Windows and Linux ask no permission, so there is no pane to open.

import * as fs from "node:fs";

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

/** One notification as the OS shows it (Electron's `Notification`). */
export interface Shown {
  on(event: "click", listener: () => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "show", listener: () => void): unknown;
  on(event: "failed", listener: () => void): unknown;
  show(): void;
}

// How many notifications Windows' notifier holds at most; an older one's
// click is lost.
const HELD_ON_WINDOWS = 32;
// How long macOS gets to show a notification: past that, it asks the person
// first whether Arroxy may send any.
const SHOWN_WITHIN = 5_000;

/**
 * Shows a notification whose click calls `clicked`.  Electron hears a
 * click only on a notification it still holds, so each is held until it
 * is clicked or closed.  On Windows a close doesn't let it go, as Windows
 * closes a notification for Electron when its banner times out into the
 * notification centre, where it can still be clicked; there the newest
 * `HELD_ON_WINDOWS` are held.  `unseen` is called once where macOS doesn't
 * show it, as notifications are off for Arroxy or the person hasn't said yet;
 * no other system asks, or says.
 */
export const notifier = (o: {
  readonly platform: string;
  readonly clicked: () => void;
  readonly make: (title: string, body: string) => Shown;
  /** Runs `f` once `ms` have passed; returns its cancel. */
  readonly after: (ms: number, f: () => void) => () => void;
}): {
  readonly notify: (title: string, body: string, unseen?: () => void) => void;
  // Whether `n` is held now, so its click still comes.
  readonly holds: (n: Shown) => boolean;
} => {
  const windows = o.platform === "win32";
  const held = new Set<Shown>();
  const notify = (title: string, body: string, unseen?: () => void) => {
    const n = o.make(title, body);
    held.add(n);
    if (windows)
      for (const old of held) {
        if (held.size <= HELD_ON_WINDOWS) break;
        held.delete(old);
      }
    n.on("click", () => {
      held.delete(n);
      o.clicked();
    });
    n.on("close", () => {
      if (!windows) held.delete(n);
    });
    if (unseen !== undefined && o.platform === "darwin") {
      let told = false;
      const tell = () => {
        if (!told) unseen();
        told = true;
      };
      const cancel = o.after(SHOWN_WITHIN, tell);
      n.on("show", cancel);
      // At once where they are off, or once the person says no.
      n.on("failed", () => {
        cancel();
        tell();
      });
    }
    n.show();
  };
  return { notify, holds: (n) => held.has(n) };
};

/**
 * A thing that has happened on this profile or not, which the presence of
 * `file` remembers over restarts.  Where the file can't be written, each run
 * of the app starts with it not happened.
 */
export const happened = (file: string) => {
  let has = fs.existsSync(file);
  return {
    yet: () => has,
    now: () => {
      if (has) return;
      has = true;
      try {
        fs.writeFileSync(file, "");
      } catch {
        // Unwritable: the next run doesn't know.
      }
    },
  };
};
