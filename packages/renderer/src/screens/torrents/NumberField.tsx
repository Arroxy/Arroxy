import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { SavedInput } from "@/components/saved-input";
import { useText } from "@/i18n";
import type { Sharing } from "@/view/torrents";
import { numberTyped } from "@/view/value";

/** A number above zero, saved as the field is left; none for an empty one. */
export function NumberField({
  labelledBy,
  label,
  value,
  placeholder,
  whole = false,
  orZero = false,
  unit,
  disabled = false,
  again,
  set,
}: {
  labelledBy?: string;
  label?: string;
  value: number | undefined;
  placeholder: string;
  whole?: boolean;
  /** Zero says something too. */
  orZero?: boolean;
  /** What it counts, after the field, and taken where it is typed. */
  unit?: string;
  disabled?: boolean;
  /** Each new one shows `value` anew, as after a change the person took back. */
  again?: number;
  set: (to: number | undefined) => void;
}) {
  const x = useText();
  const whyId = useId();
  const [refused, setRefused] = useState(false);
  return (
    <span className="flex flex-col items-end gap-1 text-sm">
      <span className="flex items-center gap-2">
        <SavedInput
          className="field-sizing-content h-8 w-auto max-w-full min-w-24"
          inputMode={whole ? "numeric" : "decimal"}
          disabled={disabled}
          aria-label={label}
          aria-labelledby={labelledBy}
          aria-invalid={refused || undefined}
          aria-describedby={refused ? whyId : undefined}
          shown={value === undefined ? "" : String(value)}
          placeholder={placeholder}
          again={again}
          save={(typed) => {
            const n = numberTyped(typed, unit === undefined ? [] : [unit]);
            const ok =
              n.ok &&
              (n.value === undefined ||
                ((orZero ? n.value >= 0 : n.value > 0) && (!whole || Number.isInteger(n.value))));
            setRefused(!ok);
            if (ok) set(n.value);
          }}
        />
        {unit}
      </span>
      {refused ? (
        <span id={whyId} className="text-xs text-destructive">
          {x.t(
            orZero
              ? "settings.notANumber"
              : whole
                ? "torrents.limits.wholeOnly"
                : "torrents.limits.aboveZero",
          )}
        </span>
      ) : null}
    </span>
  );
}

type Back = Extract<Sharing, { readonly _tag: "share_back" }>;
/**
 * Changes one of the two numbers of a rule that ends by itself.  Both are one
 * write, and the second may be typed before the first has come back.
 */
export function useGoals(
  back: Back | undefined,
  /** Answers false where the person took it back. */
  save: (to: Back) => void | Promise<unknown>,
) {
  const held = useRef(back);
  held.current = back;
  const last: RefObject<Back | undefined> = useRef(back);
  useEffect(() => void (last.current = back), [back]);
  return (to: { readonly ratio?: number | undefined; readonly hours?: number | undefined }) => {
    const { ratio, hours } = { ...last.current, ...to };
    const next: Back = {
      _tag: "share_back",
      ...(ratio === undefined ? {} : { ratio }),
      ...(hours === undefined ? {} : { hours }),
    };
    last.current = next;
    void Promise.resolve(save(next)).then((done) => {
      if (done === false) last.current = held.current;
    });
  };
}
