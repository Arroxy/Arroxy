// The browsers' logos, in their own colours, as a person knows theirs by them
// (DESIGN.md, Shapes).  The drawings are Gil Barbara's Logos (CC0 1.0,
// github.com/gilbarbara/logos), and LibreWolf's, Floorp's and Zen's are Simple
// Icons' (CC0 1.0, github.com/simple-icons/simple-icons) in the colour it gives
// each; Chromium's is Chrome's in Chromium's blues.  The licences cover the
// drawings, not the browsers' names or trademarks.  Waterfox has none that is
// free to use, so a window stands for it.
import { AppWindow } from "lucide-react";
import brave from "@/assets/browsers/brave.svg";
import chrome from "@/assets/browsers/chrome.svg";
import chromium from "@/assets/browsers/chromium.svg";
import edge from "@/assets/browsers/edge.svg";
import firefox from "@/assets/browsers/firefox.svg";
import floorp from "@/assets/browsers/floorp.svg";
import librewolf from "@/assets/browsers/librewolf.svg";
import opera from "@/assets/browsers/opera.svg";
import vivaldi from "@/assets/browsers/vivaldi.svg";
import zen from "@/assets/browsers/zen.svg";
import { cn } from "@/lib/utils";

const logos: { readonly [browser: string]: string } = {
  brave,
  chrome,
  chromium,
  edge,
  firefox,
  floorp,
  librewolf,
  opera,
  vivaldi,
  zen,
};

/** `browser`: its id in the contract. */
export function BrowserLogo({ browser, className }: { browser: string; className?: string }) {
  const logo = logos[browser];
  return logo === undefined ? (
    <AppWindow className={className} aria-hidden />
  ) : (
    <img src={logo} alt="" className={cn("shrink-0 object-contain", className)} draggable={false} />
  );
}
