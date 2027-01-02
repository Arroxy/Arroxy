// A drawn video to try the button on, on the first page: the button beside
// it looks and works as at a real one, and downloads nothing.

import { ArrowDownToLine, Check, ChevronDown, MousePointer2, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";
import { percent, t } from "../words.ts";
import { Ring } from "./bits.tsx";

/** A kite over hills: a picture of our own, as no real video is shown. */
export function Scene({ art = 0, className }: { art?: number; className?: string }) {
  const id = useId();
  const [top, low, land] = (
    [
      ["#8fd3e8", "#eaf6ee", "#5f9e6e"],
      ["#f6b98a", "#fbe6cf", "#6d7f58"],
      ["#2b3a67", "#e58f7b", "#26304a"],
    ] as const
  )[art % 3]!;
  return (
    <svg
      viewBox="0 0 320 180"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={top} />
          <stop offset="1" stopColor={low} />
        </linearGradient>
      </defs>
      <rect width="320" height="180" fill={`url(#${id})`} />
      <circle cx={250 - art * 40} cy={48 + art * 14} r="17" fill="#fff" opacity=".8" />
      <path d="M0 128 Q60 98 130 122 T320 108 V180 H0Z" fill={land} opacity=".55" />
      <path d="M0 150 Q90 122 180 146 T320 138 V180 H0Z" fill={land} />
      <g transform={`translate(${168 - art * 30} ${62 + art * 6}) rotate(${12 - art * 14})`}>
        <path d="M0 -30 L20 0 L0 36 L-20 0Z" fill="#e4572e" />
        <path d="M0 -30 L20 0 L0 0Z" fill="#f4a03c" />
        <path d="M0 36 L-20 0 L0 0Z" fill="#b83c1b" />
        <path d="M0 36 q12 14 0 26 t2 26" stroke="#7b3b2a" strokeWidth="1.6" fill="none" />
        <path d="M0 4 Q-60 60 -120 104" stroke="#444" strokeWidth=".7" fill="none" opacity=".7" />
      </g>
    </svg>
  );
}

const part =
  "flex h-full items-center outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset";
export function Practice({ always }: { always: boolean }) {
  const [near, setNear] = useState(false);
  const [found, setFound] = useState(false);
  const [got, setGot] = useState<number>();
  /** What the two small parts would do, said as one is pressed. */
  const [hint, setHint] = useState<"first.moreHint" | "first.hideHint">();
  const goes = got !== undefined && got < 1;
  useEffect(() => {
    if (got === undefined || got >= 1) return;
    const next = setTimeout(() => setGot(Math.min(1, got + 0.04)), 60);
    return () => clearTimeout(next);
  }, [got]);
  const come = () => {
    setNear(true);
    setFound(true);
  };
  return (
    <section
      data-practice
      aria-label={t("first.practice")}
      className="w-full max-w-md rounded-2xl border bg-card px-4 pt-2 pb-4"
    >
      <div
        onPointerEnter={come}
        onPointerMove={come}
        onPointerLeave={() => setNear(false)}
        onFocus={come}
        onBlur={() => setNear(false)}
      >
        <div className="flex h-11 items-center justify-between gap-3">
          <span className="truncate font-medium">{t("first.kite")}</span>
          <span
            className={cn(
              "flex h-8.5 shrink-0 items-center overflow-hidden rounded-full bg-[#2a55cf] text-[13px] font-semibold text-white shadow-md transition-opacity duration-150",
              always || near || goes ? "opacity-100" : "opacity-0",
            )}
          >
            <button
              type="button"
              className={cn(part, "gap-1.5 ps-3 pe-2 tabular-nums")}
              onClick={() => goes || setGot(0)}
            >
              {got === undefined ? (
                <ArrowDownToLine className="size-4" aria-hidden />
              ) : goes ? (
                <Ring share={got} />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              {got === undefined ? t("button.download") : goes ? percent(got) : t("first.got")}
            </button>
            <button
              type="button"
              aria-label={t("first.moreHint")}
              title={t("first.moreHint")}
              className={cn(part, "w-6.5 justify-center border-s border-white/20")}
              onClick={() => setHint("first.moreHint")}
            >
              <ChevronDown className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={t("first.hideHint")}
              title={t("first.hideHint")}
              className={cn(
                part,
                "w-7 justify-center border-s border-white/20 pe-0.5 text-white/80",
              )}
              onClick={() => setHint("first.hideHint")}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        </div>
        <div className="relative overflow-hidden rounded-lg">
          <Scene className="aspect-[9/4] w-full" />
          {always || found ? null : (
            <span className="absolute inset-0 grid place-items-center">
              <span className="flex items-center gap-2 rounded-full bg-black/75 px-4 py-2 font-medium text-white">
                <MousePointer2 className="first-nudge size-4" aria-hidden /> {t("first.pointHere")}
              </span>
            </span>
          )}
        </div>
      </div>
      <p role="status" className="-mb-2 min-h-7 pt-2 text-center text-xs text-muted-foreground">
        {hint ? t(hint) : ""}
      </p>
    </section>
  );
}
