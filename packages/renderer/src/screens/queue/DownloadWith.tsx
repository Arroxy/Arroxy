// When a paste's downloads start and how fast each may go, under its
// Download's ▾: what is set there holds for that paste's next Download or Add
// without starting, whose tile says it.
import { X } from "lucide-react";
import { useId, useRef } from "react";
import { startTimeTyped } from "@arroxy/client/startTime";
import { formatSpeed } from "@arroxy/client/bytes";
import { SpeedField } from "@/components/speed-field";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";

/** `startAt`: the moment its time of day next came as it was typed; `speedLimit`: in bytes per second. */
export type With = { readonly startAt?: string; readonly speedLimit?: number };

/** The start time set, while it is ahead: one gone by since holds nothing. */
export const startAhead = ({ startAt }: With): string | undefined =>
  startAt !== undefined && Date.parse(startAt) > Date.now() ? startAt : undefined;
const two = (n: number) => String(n).padStart(2, "0");
// As its field holds it, such as 02:00.
const clockOf = (at: string) => {
  const on = new Date(at);
  return `${two(on.getHours())}:${two(on.getMinutes())}`;
};

/** What `set` says on the tile, such as "Starts at 02:00 · up to 2 MB/s"; none with nothing set. */
export function useWithText() {
  const x = useText();
  return (set: With): string | undefined => {
    const at = startAhead(set);
    const parts = [
      ...(at === undefined ? [] : [x.t("add.with.starts", { time: x.timeOfDay(at) })]),
      ...(set.speedLimit === undefined
        ? []
        : [x.t("add.with.upTo", { speed: formatSpeed(x.lang, set.speedLimit) })]),
    ];
    return parts.length === 0 ? undefined : x.joined(parts);
  };
}

/** The day a time of day next comes on, in a word beside its field. */
export function NextDay({ at }: { at: string }) {
  const x = useText();
  const today = new Date(at).toDateString() === new Date().toDateString();
  return (
    <span className="text-xs text-muted-foreground">
      {x.t(today ? "add.with.today" : "add.with.tomorrow")}
    </span>
  );
}

export function DownloadWith({ value, set }: { value: With; set: (v: With) => void }) {
  const x = useText();
  const timeId = useId();
  const time = useRef<HTMLInputElement>(null);
  const at = startAhead(value);
  const { startAt: _at, ...noStart } = value;
  const { speedLimit: _limit, ...noLimit } = value;
  return (
    <div className="flex flex-col gap-2 border-t px-2 pt-2 text-sm">
      <div className="flex min-h-8 items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-col">
          <Label htmlFor={timeId} row>
            {x.t("add.with.startAt")}
          </Label>
          {at === undefined ? null : <NextDay at={at} />}
        </span>
        <Input
          ref={time}
          id={timeId}
          type="time"
          className="h-8 w-auto"
          value={value.startAt === undefined ? "" : clockOf(value.startAt)}
          onChange={(e) => {
            const next = startTimeTyped(e.target.value);
            set(next === undefined ? noStart : { ...value, startAt: next });
          }}
        />
        {value.startAt === undefined ? null : (
          <Hinted
            hint={x.t("add.with.startNow")}
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={x.t("add.with.startNow")}
                onClick={() => {
                  set(noStart);
                  time.current?.focus();
                }}
              />
            }
          >
            <X aria-hidden />
          </Hinted>
        )}
      </div>
      <div className="flex min-h-8 items-center gap-2">
        <span className="min-w-0 flex-1">{x.t("details.speedLimit")}</span>
        <SpeedField
          value={value.speedLimit}
          placeholder={x.t("code.value.UnsetMeaning.no_limit")}
          name={x.t("details.speedLimit")}
          live
          // No speed at all is no limit, not a download that never moves.
          set={(v) => set(v === undefined || v <= 0 ? noLimit : { ...value, speedLimit: v })}
        />
      </div>
    </div>
  );
}
