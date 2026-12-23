// A range choice's two ends, such as a length filter's at least and at most,
// each typed in its unit (`view/range.ts`).
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type EndTyped, endText, endTyped, type Range } from "@/view/range";

type Ends = { readonly [end: string]: number | string | undefined };
const endsOf = (v: unknown): Ends | undefined =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Ends) : undefined;

/**
 * Both ends of a range, side by side. `value`: this layer's own range, which
 * each end typed sets, the other end kept; both emptied, the layer sets
 * none. `inherited`: what the layers beneath give, each end its field's
 * placeholder while this layer sets none.
 */
export function RangeField({
  label,
  describedBy,
  range,
  value,
  inherited,
  set,
}: {
  label: string;
  describedBy: string;
  range: Range;
  value: unknown;
  inherited: unknown;
  set: (v: unknown) => void;
}) {
  const x = useText();
  const own = endsOf(value);
  const below = own === undefined ? endsOf(inherited) : undefined;
  const words = range.unit === "day" || range.unit === "place" ? range.unit : "any";
  const change = (end: string, v: number | string | undefined) => {
    const next = Object.fromEntries(
      Object.entries({ ...own, [end]: v }).filter(([, e]) => e !== undefined),
    );
    set(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label={label}>
      {range.ends.map((end, i) => {
        const word = x.t(`choices.range.${words}.${i === 0 ? "min" : "max"}`);
        const shown = below?.[end];
        return (
          <EndField
            key={end}
            unit={range.unit}
            word={word}
            name={x.t("choices.range.field", { name: label, end: word })}
            describedBy={describedBy}
            value={own?.[end]}
            placeholder={shown === undefined ? x.t("code.choice.any") : endText(range.unit, shown)}
            onValue={(v) => change(end, v)}
          />
        );
      })}
    </div>
  );
}

/**
 * One end: typed text that sets the end once it reads as a value of its
 * unit, and that, while it doesn't, says what to type and leaves the value
 * as it was.
 */
function EndField({
  unit,
  word,
  name,
  describedBy,
  value,
  placeholder,
  onValue,
}: {
  unit: Range["unit"];
  word: string;
  name: string;
  describedBy: string;
  value: number | string | undefined;
  placeholder: string;
  onValue: (v: number | string | undefined) => void;
}) {
  const x = useText();
  const asText = (v: number | string | undefined) => (v === undefined ? "" : endText(unit, v));
  const [text, setText] = useState(() => asText(value));
  const [seen, setSeen] = useState(value);
  let typed: EndTyped = endTyped(unit, text);
  // A value changed elsewhere, such as by Undo or another window, replaces
  // the text, unless the text already reads as it; typing changes the text alone.
  if (seen !== value) {
    setSeen(value);
    if (!(typed.ok && typed.value === value)) {
      setText(asText(value));
      typed = { ok: true, value };
    }
  }
  const errorId = useId();
  return (
    <Label className="flex-col items-start gap-1 text-xs font-normal text-muted-foreground">
      {word}
      <Input
        className={cn(
          "h-8 w-[calc(8rem*var(--words))] text-sm text-foreground",
          unit === "day" && "w-[calc(10rem*var(--words))]",
        )}
        type={unit === "day" ? "date" : "text"}
        inputMode={unit === "count" || unit === "place" ? "numeric" : undefined}
        dir="ltr"
        aria-label={name}
        aria-describedby={
          [describedBy, !typed.ok && errorId].filter(Boolean).join(" ") || undefined
        }
        aria-invalid={typed.ok ? undefined : true}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          const r = endTyped(unit, e.target.value);
          if (r.ok) onValue(r.value);
        }}
      />
      {typed.ok ? null : (
        <span id={errorId} className="text-destructive">
          {x.t(`choices.range.invalid.${unit}`)}
        </span>
      )}
    </Label>
  );
}
