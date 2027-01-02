// The desktop app's menu items that show a place in the window (the shell's
// `menu`): About opens Settings' About, Help's What's new the notes in the
// side pane, Help's Feedback the feedback form in the side pane, Settings…
// opens Settings.  And the download another program opened the app at.

import { useEffect } from "react";
import { bridge } from "@/live/bridge";
import type { At, Screen } from "@/view/nav";

export function useMenu(go: (s: Screen, at?: At) => void, feedback: () => void, notes: () => void) {
  useEffect(
    () =>
      bridge()?.menu.on((to) =>
        to === "about"
          ? go("settings", { settings: "about" })
          : to === "feedback"
            ? feedback()
            : to === "notes"
              ? notes()
              : go("settings"),
      ),
    [go, feedback, notes],
  );
  useEffect(() => bridge()?.atDownload.on((task) => go("queue", { task })), [go]);
}
