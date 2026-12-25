import { useEffect, useId, useState } from "react";
import { SavedInput } from "@/components/saved-input";
import { useText } from "@/i18n";
import { numberTyped } from "@/view/value";

// Megabytes per second, as `formatSpeed` shows one.
const MB = 1_000_000;

/**
 * A speed limit typed in MB/s, `value` and what `set` gets in bytes per
 * second: none for an empty field. `set` is called on Enter and as the field
 * is left, only with a number; other text stays, with why under it. `live`:
 * also at each letter that leaves a number, for a field whose popup may close
 * before it is left.
 */
export function SpeedField({
  value,
  placeholder,
  name,
  disabled,
  unsaved,
  focus,
  live,
  set,
}: {
  value: number | undefined;
  placeholder: string | undefined;
  name: string;
  disabled?: boolean;
  /** The id of the line saying why the core didn't save the last change, while it shows. */
  unsaved?: string | undefined;
  /** Each new one brings the focus here. */
  focus?: object | undefined;
  live?: boolean;
  set: (v: number | undefined) => void;
}) {
  const x = useText();
  const refusedId = useId();
  const [refused, setRefused] = useState(false);
  useEffect(() => setRefused(false), [value]);
  const unit = x.t("settings.mbps");
  const read = (typed: string) => numberTyped(typed, [unit, "MB/s"]);
  const send = (n: number | undefined) => set(n === undefined ? undefined : Math.round(n * MB));
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <SavedInput
        // As wide as what it shows, the placeholder's words as long as the language makes them, within its column.
        className="field-sizing-content h-8 w-auto max-w-full min-w-24"
        inputMode="decimal"
        disabled={disabled}
        aria-label={name}
        aria-invalid={refused || unsaved !== undefined || undefined}
        aria-describedby={refused ? refusedId : unsaved}
        shown={value === undefined ? "" : String(value / MB)}
        placeholder={placeholder}
        focus={focus}
        onInput={(e) => {
          const n = live ? read(e.currentTarget.value) : undefined;
          if (n?.ok) send(n.value);
        }}
        save={(typed) => {
          const n = read(typed);
          setRefused(!n.ok);
          if (n.ok) send(n.value);
        }}
      />
      {unit}
      {refused ? (
        <span id={refusedId} className="basis-full text-xs text-destructive">
          {x.t("settings.notANumber")}
        </span>
      ) : null}
    </span>
  );
}
