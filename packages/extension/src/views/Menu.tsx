// What hangs from the button beside a video: the profiles, or where to hide
// the button.

import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { t } from "../words.ts";
import { useFrame } from "./bits.tsx";
import { Choices } from "./Choices.tsx";
import { ask, useSettings, useTold } from "./store.ts";

/** The room the frame leaves below for its shadow (page/hang.ts, `BELOW`). */
const BELOW = 24;
const useEscape = () =>
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && ask({ is: "close" });
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

function Hanging({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useFrame(box, BELOW);
  useEscape();
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  return (
    <div className="px-3 pt-[3px] font-sans">
      <div
        ref={box}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className={cn(
          "ms-auto overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none dark:ring-foreground/20",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function Menu() {
  const thing = useTold("thing");
  if (!thing) return null;
  return (
    <Hanging
      label={t("choose.label", { title: thing.title })}
      className="flex max-h-[calc(100dvh-27px)] w-full flex-col"
    >
      <Choices thing={thing} go={(take) => ask({ is: "take", ...take })} />
    </Hanging>
  );
}

const row =
  "flex min-h-8 w-full items-center rounded-md px-2 text-start text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40";
export function Hide() {
  const thing = useTold("thing");
  const mark = useTold("mark");
  const host = useTold("host") ?? "";
  const { show } = useSettings();
  const privately = useTold("privately");
  const goes = mark && !["new", "done", "had", "there", "failed", "several"].includes(mark.is);
  const hide = (where: "video" | "site" | "all") => () => ask({ is: "hide", where });
  return (
    <Hanging label={t("hide.title")} className="w-60 p-1">
      {goes ? (
        <button
          type="button"
          className={cn(row, "mb-1 border-b")}
          onClick={() => ask({ is: "cancel" })}
        >
          {t("hide.cancel")}
        </button>
      ) : null}
      <p className="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">{t("hide.title")}</p>
      {thing ? (
        <button type="button" className={row} onClick={hide("video")}>
          {t("hide.video")}
        </button>
      ) : null}
      <button type="button" className={row} onClick={hide("site")}>
        {t("hide.site", { site: host })}
      </button>
      <button type="button" className={row} onClick={hide("all")}>
        {t(privately ? "hide.allTab" : "hide.all")}
      </button>
      {show === "always" ? (
        <button
          type="button"
          className={cn(row, "mt-1 border-t")}
          onClick={() => ask({ is: "point" })}
        >
          {t("hide.point")}
        </button>
      ) : null}
    </Hanging>
  );
}
