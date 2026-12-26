// A list question that asks how many of its entries to download, rather
// than which: a profile's how many set to Ask. All of them or only the
// first N is the answer, and the core decides which entries it keeps, so
// the list's rows aren't shown to pick from. Over a page of lists (an
// artist's albums, a channel's tabs), the number counts each list's
// entries, as a profile's how many does.
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useText } from "@/i18n";
import { useListed } from "@/store";
import type { questionOf } from "@/view/task";

type EntriesPrompt = Extract<
  NonNullable<ReturnType<typeof questionOf>>["prompts"][number],
  { _tag: "entries" }
>;
/**
 * The answer's `howMany` slot's value: all of them, or the first N. With no
 * value, the person chose the first N but typed no number above zero, and
 * `count` 0 says nothing can be sent. How many the answer downloads is the
 * core's count, never N: over a page of lists N counts each list's entries,
 * and a list shorter than N keeps fewer.
 */
export type HowManyPick =
  | { readonly value: "all" | number; readonly count: undefined }
  | { readonly value: undefined; readonly count: 0 };

const firstOf = (text: string): HowManyPick => {
  const k = Number(text);
  return text.trim() !== "" && Number.isInteger(k) && k > 0
    ? { value: k, count: undefined }
    : { value: undefined, count: 0 };
};

export function HowMany({
  p,
  preset,
  start,
  onPick,
}: {
  p: EntriesPrompt;
  /** How many the core's answer keeps as composed: a number, or all. */
  preset: number | "all" | undefined;
  /** What was picked before the details last closed. */
  start: HowManyPick | undefined;
  onPick: (p: HowManyPick) => void;
}) {
  const x = useText();
  const headId = useId();
  const hintId = useId();
  const { listed } = useListed(p.listed.of);
  const lists = (listed ?? []).filter((e) => e.isList).length;
  // Until the person picks, both follow what the core composed, which may
  // change while the details are open.
  const [mode, setMode] = useState<"all" | "first" | undefined>(
    start === undefined ? undefined : start.value === "all" ? "all" : "first",
  );
  const [typed, setTyped] = useState<string | undefined>(
    start === undefined || start.value === "all"
      ? undefined
      : start.value === undefined
        ? ""
        : String(start.value),
  );
  const shownMode = mode ?? (preset === "all" ? "all" : "first");
  const shownTyped = typed ?? (typeof preset === "number" ? String(preset) : "");
  const about = [
    p.total !== undefined
      ? x.t("question.listHas", { count: p.total, entryWord: p.list.entryWord })
      : null,
    p.had ? x.t("question.haveSome", { count: p.had }) : null,
  ].filter((s) => s !== null);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 id={headId} className="text-sm font-semibold">
          {x.t("question.howMany")}
        </h3>
        {about.length ? <p className="text-xs text-muted-foreground">{about.join(" ")}</p> : null}
      </div>
      <div className="flex flex-col gap-1">
        {/* The number box stays outside the radio group: inside it, the
            group's arrow keys would carry focus, and the pick, out of the box. */}
        <div className="flex items-end gap-2">
          <RadioGroup
            value={shownMode}
            aria-labelledby={headId}
            className="w-auto gap-0"
            onValueChange={(v) => {
              setMode(v as "all" | "first");
              onPick(v === "all" ? { value: "all", count: undefined } : firstOf(shownTyped));
            }}
          >
            <Label row className="h-8 cursor-pointer text-sm">
              <RadioGroupItem value="all" />
              {x.t("question.allOfThem")}
            </Label>
            <Label row className="h-8 cursor-pointer text-sm">
              <RadioGroupItem value="first" />
              {x.t("question.keep")}
            </Label>
          </RadioGroup>
          <Input
            value={shownTyped}
            inputMode="numeric"
            className="h-8 w-[calc(5rem*var(--words))] text-center tabular-nums"
            aria-label={x.t("question.howManyLabel")}
            aria-describedby={lists ? hintId : undefined}
            aria-invalid={shownMode === "first" && firstOf(shownTyped).count === 0}
            onChange={(e) => {
              setTyped(e.target.value);
              setMode("first");
              onPick(firstOf(e.target.value));
            }}
          />
        </div>
        {lists ? (
          <p id={hintId} className="ps-6 text-xs text-muted-foreground">
            {x.t("question.eachList", { count: lists })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
