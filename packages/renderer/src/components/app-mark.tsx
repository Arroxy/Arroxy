// Arroxy's mark: the app icon (`assets/app-icon.svg`), the source the shell's
// window, dock and installer icons are made from. The tray uses its
// one-colour template, `assets/tray-template.svg`, which the OS tints.
import icon from "@/assets/app-icon.svg";
import { cn } from "@/lib/utils";

export function AppMark({ className }: { className?: string }) {
  return <img src={icon} alt="" className={cn("shrink-0", className)} draggable={false} />;
}
