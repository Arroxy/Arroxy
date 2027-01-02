// Small parts the extension's pages share, in the app's look.

import { File, type LucideIcon, Image, Music, Play } from "lucide-react";
import { type ReactNode, type RefObject, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { downloadsOf, EVERY, originsOf } from "../background/settings.ts";
import { browser, type Permissions } from "../browser.ts";
import { watchPress } from "../frame/press.ts";
import type { Kind, Settings } from "../kinds.ts";
import { time } from "../words.ts";
import { ask } from "./store.ts";

const icons: { readonly [kind in Kind]: LucideIcon } = {
  video: Play,
  sound: Music,
  picture: Image,
  file: File,
};
/** A quiet tile in a picture's place, or the picture, with how long it runs. */
export function Pic({
  kind,
  secs,
  src,
  className,
}: {
  kind: Kind;
  secs?: number | undefined;
  src?: string | undefined;
  className?: string;
}) {
  const Icon = icons[kind];
  return (
    <span
      className={cn(
        "relative flex h-9 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground",
        className,
      )}
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <Icon className={secs ? "size-3" : "size-4"} aria-hidden />
      )}
      {secs ? (
        <span
          className={cn(
            "text-2xs tabular-nums",
            src ? "absolute end-0.5 bottom-0.5 rounded-[3px] bg-black/75 px-1 text-white" : "ms-1",
          )}
        >
          {time(secs)}
        </span>
      ) : null}
    </span>
  );
}

export function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClick}>
      {children}
    </Button>
  );
}

export function Ring({ share, className }: { share: number; className?: string }) {
  const circle = { cx: 10, cy: 10, r: 8, fill: "none", stroke: "currentColor", strokeWidth: 2.5 };
  return (
    <svg viewBox="0 0 20 20" className={cn("size-5 -rotate-90", className)} aria-hidden>
      <circle {...circle} strokeOpacity=".25" />
      <circle
        {...circle}
        strokeLinecap="round"
        pathLength="100"
        strokeDasharray={`${share * 100} 100`}
      />
    </svg>
  );
}

/** A line with an icon, its words, a smaller one under them, and a way on. */
export function Notice({
  icon,
  tone,
  title,
  text,
  children,
}: {
  icon?: ReactNode;
  tone?: "primary" | "warning";
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2 border-b px-3 py-2",
        tone === "primary" && "bg-primary/10",
        tone === "warning" && "bg-warning/10",
      )}
    >
      {icon ? <span className="shrink-0 text-muted-foreground [&>svg]:size-4">{icon}</span> : null}
      <p className="min-w-0 flex-1">
        {title}
        {text ? <span className="block text-xs text-muted-foreground">{text}</span> : null}
      </p>
      {children}
    </div>
  );
}

/**
 * In a frame inside a page, takes only the presses that count
 * (frame/press.ts) and tells the page how high the frame has to be: as high
 * as what it shows, also what a list in it (`data-list`) has out of sight.
 */
export function useFrame(box: RefObject<HTMLElement | null>, below: number): void {
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const counts = watchPress(el);
    const stop = (e: Event) => {
      if (counts(e)) return;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener("click", stop, true);
    const size = () => {
      const list = el.querySelector("[data-list]");
      const r = el.getBoundingClientRect();
      const more = list ? list.scrollHeight - list.clientHeight : 0;
      // Still too low for what it shows, it may have been scrolled.
      ask({ is: "size", height: Math.ceil(r.bottom + window.scrollY + more) + below });
    };
    const seen = new ResizeObserver(size);
    const watch = () => {
      seen.disconnect();
      seen.observe(el);
      for (const x of el.querySelectorAll("[data-list], [data-list] > *")) seen.observe(x);
      // A frame still out of sight is never told of sizes.
      size();
    };
    const grows = new MutationObserver(watch);
    grows.observe(el, { childList: true, subtree: true });
    watch();
    return () => {
      seen.disconnect();
      grows.disconnect();
      el.removeEventListener("click", stop, true);
    };
  }, [box, below]);
}

/**
 * Asks the browser for what `settings` need, straight from the press that
 * wants them, and sets them once it says yes.  The browser may close this
 * window as it asks, so the background hears the yes too.
 */
export const askFor = (
  settings: Partial<Settings>,
  ...sites: ReadonlyArray<string>
): Promise<boolean> =>
  request(settings, { origins: sites.length ? sites.flatMap(originsOf) : EVERY });
/** The same for taking over the browser's big downloads. */
export const askForFiles = (settings: Partial<Settings>): Promise<boolean> =>
  request(settings, downloadsOf(browser));
const request = async (settings: Partial<Settings>, wants: Permissions): Promise<boolean> => {
  ask({ is: "asking", settings, wants });
  let yes = false;
  try {
    yes = await browser.permissions.request(wants);
  } catch {
    yes = false;
  }
  ask(yes ? { is: "set", settings } : { is: "denied" });
  return yes;
};
