import { useEffect, useState } from "react";
import type { Shell } from "@/store";

/** Whether the desktop shows Arroxy's icon: undefined until the shell answers; one that can't tell has it. */
export function useTray(shell: Shell): boolean | undefined {
  const [tray, setTray] = useState<boolean>();
  useEffect(() => {
    let shown = true;
    shell.tray().then(
      (t) => shown && setTray(t),
      () => shown && setTray(true),
    );
    return () => void (shown = false);
  }, [shell]);
  return tray;
}
