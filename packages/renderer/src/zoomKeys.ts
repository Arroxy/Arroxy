// The window's one zoom: Ctrl/⌘ with + or − steps `prefs.zoom`, which
// scales the root font size; Ctrl/⌘ 0 puts it back to 100.  Nothing else
// zooms the window: the shell's menu has no zoom role.

import { useEffect } from "react";
import { useStore } from "@/store";
import { zoomKey } from "@/view/zoom";

/** Listens for the zoom keys anywhere in the window. */
export function useZoomKeys() {
  const s = useStore();
  const zoom = s.prefs.zoom;
  const setPrefs = s.setPrefs;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const z = zoomKey(e, zoom);
      if (z === undefined) return;
      e.preventDefault();
      if (z !== zoom) setPrefs({ zoom: z });
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [zoom, setPrefs]);
}
