// How fast a torrent went over the last minutes.
import { useState } from "react";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Torrent } from "@/store";
import { H, lineOf, topOf, W } from "@/view/speedLines";
import { OneOf } from "./parts";

const ranges = ["1", "5", "10"] as const;

export function Speed({ t, whole }: { t: Torrent; whole: Torrent }) {
  const x = useText();
  const [range, setRange] = useState<(typeof ranges)[number]>("5");
  const { speeds } = whole;
  const speed = (n: number) => x.t("queue.speed", { speed: x.bytes(n) });
  const count = Math.round((Number(range) * 60_000) / (speeds?.every ?? 2_000));
  const last = (of: "down" | "up") => speeds?.[of].slice(-count) ?? [];
  const most = { down: Math.max(0, ...last("down")), up: Math.max(0, ...last("up")) };
  const top = topOf(Math.max(most.down, most.up));
  const lines = [
    { of: "down", stroke: "stroke-primary", mark: "bg-primary", all: t.received },
    { of: "up", stroke: "stroke-success", mark: "bg-success", all: t.sent },
  ] as const;
  const minutes = (n: string) => x.t("torrents.speed.minutes", { count: Number(n) });
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {lines.map(({ of, mark, all }) => (
          <span key={of} className="flex items-center gap-1.5">
            {/* Up is broken, so the two are told apart without their colours. */}
            <span aria-hidden className={cn("h-0.5 w-3.5", mark, of === "up" && "w-1.5")} />
            {of === "up" ? <span aria-hidden className={cn("-ms-0.5 h-0.5 w-1.5", mark)} /> : null}
            {x.t(`table.${of}`)}
            <span className="text-muted-foreground tabular-nums">
              {x.joined([
                speed(t.now?.[of] ?? 0),
                x.t("torrents.speed.inAll", { size: x.bytes(all) }),
              ])}
            </span>
          </span>
        ))}
        <span className="ms-auto w-32">
          <OneOf
            small
            label={x.t("torrents.speed.range")}
            value={range}
            options={ranges.map((key) => ({ key, label: minutes(key) }))}
            onPick={setRange}
          />
        </span>
      </div>
      {speeds === undefined ? (
        <p className="text-muted-foreground">{x.t("torrents.speed.still")}</p>
      ) : (
        // Time goes to the right in every language, as in other graphs of it.
        <div className="relative" dir="ltr">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={x.t("torrents.speed.graph", {
              time: minutes(range),
              down: speed(most.down),
              up: speed(most.up),
            })}
            className="h-36 w-full rounded-md border"
          >
            {[0.25, 0.5, 0.75].map((y) => (
              <line
                key={y}
                x1={0}
                x2={W}
                y1={H * y}
                y2={H * y}
                className="stroke-border"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {lines.map(({ of, stroke }) => (
              <path
                key={of}
                d={lineOf(speeds[of], count, top)}
                className={cn("fill-none forced-colors:stroke-[CanvasText]", stroke)}
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={of === "up" ? "5 4" : undefined}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          <span
            aria-hidden
            className="absolute start-2 top-1 rounded-sm bg-background/80 px-1 text-2xs text-muted-foreground tabular-nums"
          >
            {speed(top)}
          </span>
        </div>
      )}
    </div>
  );
}
