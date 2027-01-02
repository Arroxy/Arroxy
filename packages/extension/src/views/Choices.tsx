// What to download of one video: a profile, which starts it at once, and the
// two changes for this download alone.  The same at the button and in the
// toolbar's window.

import { Slider } from "@base-ui/react/slider";
import { Scissors } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { Take, Thing } from "../kinds.ts";
import { t, time } from "../words.ts";
import { Profiles } from "./Profiles.tsx";
import { standingWords } from "./standing.ts";
import { ask, useTold } from "./store.ts";

/** How long a part is offered at first, in seconds. */
const PART = 90;

export function Choices({ thing, go }: { thing: Thing; go: (take: Take) => void }) {
  const said = standingWords(useTold("standing"));
  const at = useTold("moment") ?? 0;
  const secs = thing.secs;
  const [subtitles, setSubtitles] = useState(false);
  const [cut, setCut] = useState(false);
  const [part, setPart] = useState<readonly [number, number]>([0, 0]);
  const offer = (from: number): readonly [number, number] => {
    const end = Math.min(secs ?? 0, from + PART);
    return [Math.max(0, Math.min(from, end - 1)), end];
  };
  // Where the profile that takes subtitles alone finds none, there are none to add.
  const noSubtitles = Object.values(useTold("comes") ?? {}).some(
    (c) => "lacks" in c && c.lacks === "subtitles",
  );
  const closed = said?.opens === true || said?.wrong === true;
  return (
    <div className="flex min-h-0 flex-col text-sm">
      {closed ? (
        <div className="space-y-3 p-4">
          <p>{said.opens ? t("choose.closed") : said.title}</p>
          {said.opens ? (
            <Button variant="outline" onClick={() => ask({ is: "start" })}>
              {t("way.show")}
            </Button>
          ) : null}
        </div>
      ) : (
        <Profiles
          go={(p) =>
            go({
              profile: p.key,
              ...(subtitles && !noSubtitles ? { subtitles: true } : {}),
              ...(cut ? { part: { from: part[0], to: part[1] } } : {}),
            })
          }
        />
      )}
      {closed || thing.kind !== "video" ? null : (
        <div className="shrink-0 border-t px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* A length the page doesn't tell can't be cut from. */}
            {secs === undefined || secs < 2 ? null : (
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={cut}
                  onCheckedChange={(on) => {
                    setCut(on === true);
                    if (on === true) setPart(offer(at));
                  }}
                />
                <Scissors className="size-3.5 text-muted-foreground" aria-hidden />
                {t("choose.part")}
              </label>
            )}
            <label className={cn("flex items-center gap-2 text-xs", noSubtitles && "opacity-60")}>
              <Checkbox
                checked={subtitles && !noSubtitles}
                disabled={noSubtitles}
                onCheckedChange={(on) => setSubtitles(on === true)}
              />
              {t(noSubtitles ? "choose.noSubtitles" : "choose.subtitles")}
            </label>
          </div>
          {cut && secs !== undefined ? (
            <div className="pt-3 pb-1">
              <Slider.Root
                min={0}
                max={secs}
                step={1}
                minStepsBetweenValues={1}
                value={[...part]}
                onValueChange={(v) => Array.isArray(v) && setPart([v[0]!, v[1]!])}
              >
                <Slider.Control className="flex h-5 w-full touch-none items-center select-none">
                  <Slider.Track className="h-1.5 w-full rounded-full bg-field/50">
                    <Slider.Indicator className="rounded-full bg-primary" />
                    {(["start", "end"] as const).map((end, i) => (
                      <Slider.Thumb
                        key={end}
                        index={i}
                        getAriaLabel={() => t(`choose.${end}`)}
                        getAriaValueText={(_, v) => time(v)}
                        className="size-4 rounded-full border border-field bg-white shadow-md outline-none has-focus-visible:ring-4 has-focus-visible:ring-ring/40"
                      />
                    ))}
                  </Slider.Track>
                </Slider.Control>
              </Slider.Root>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs tabular-nums">
                <span>{t("choose.range", { from: time(part[0]), to: time(part[1]) })}</span>
                {at > 0 && at < secs ? (
                  <Button size="xs" variant="outline" onClick={() => setPart(offer(at))}>
                    {t("choose.here", { time: time(at) })}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
