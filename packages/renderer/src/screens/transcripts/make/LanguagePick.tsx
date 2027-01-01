// Which language is spoken, picked by name from those the speech model was
// measured in, each with what a person should know first: that getting it takes
// so much, that it is weak, or that the model can't be used for it.
import { useMemo, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type TextModel, useTextModels } from "@/store";
import { windowName } from "@/view/language";
import { fold } from "@/view/languages";
import { useYours } from "@/view/yours";
import { walkList } from "./listKeys";

type Known = TextModel["languages"][number];

/** What the speech model has on each language; undefined until it is read. */
export const useSpoken = (): ReadonlyMap<string, Known> | undefined => {
  const speech = useTextModels()?.find((m) => m.does === "speech");
  return useMemo(() => speech && new Map(speech.languages.map((l) => [l.language, l])), [speech]);
};

/** What to know of a language before it is picked; none of one that is good and here. */
export function useSpokenHint() {
  const x = useText();
  return (l: Known | undefined): string | undefined => {
    if (l === undefined) return undefined;
    if (l.mark === "none") return x.t("making.language.none");
    return (
      x.joined([
        l.mark === "good"
          ? undefined
          : l.wrong === undefined
            ? x.t("settings.models.lessExact")
            : x.t("settings.models.wrong", { wrong: x.number(l.wrong) }),
        l.state === "here" ? undefined : x.t("making.language.gets", { size: x.bytes(l.size) }),
      ]) || undefined
    );
  };
}

export function LanguagePick({
  value,
  first = [],
  says,
  label,
  variant = "outline",
  size = "sm",
  onPick,
}: {
  value?: string | undefined;
  /** Those most likely spoken, on top. */
  first?: ReadonlyArray<string>;
  /** The button's words while they aren't the language picked. */
  says?: string;
  /** The button's name, where its words alone don't say what it picks. */
  label?: string;
  variant?: "outline" | "default" | "ghost";
  size?: "sm" | "xs";
  onPick: (language: string) => void;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const shown =
    says ?? (value === undefined ? x.t("making.language.pick") : windowName(value, x.lang));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size={size}
            variant={variant}
            className="min-w-0"
            aria-label={label === undefined ? undefined : `${label}: ${shown}`}
          />
        }
      >
        <span className="truncate">{shown}</span>
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 gap-1 p-1"
        aria-label={x.t("making.language.ask")}
      >
        <Names
          value={value}
          first={first}
          onPick={(l) => {
            setOpen(false);
            onPick(l);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function Names({
  value,
  first,
  onPick,
}: {
  value: string | undefined;
  first: ReadonlyArray<string>;
  onPick: (language: string) => void;
}) {
  const x = useText();
  const hint = useSpokenHint();
  const known = useSpoken();
  const yours = useYours();
  const [query, setQuery] = useState("");
  const listed = useMemo(() => {
    const all = [...(known?.values() ?? [])];
    // The likely ones, then the person's own, then those whose files are here, then the rest;
    // one the model can't do, last.
    const rank = (l: Known) =>
      l.mark === "none"
        ? 4
        : first.includes(l.language)
          ? 0
          : yours.includes(l.language)
            ? 1
            : l.state === "here"
              ? 2
              : 3;
    return all
      .map((l) => ({ l, name: windowName(l.language, x.lang), rank: rank(l) }))
      .toSorted((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, x.lang));
  }, [known, first, yours, x.lang]);
  const q = fold(query.trim());
  const found = listed.filter(({ l, name }) => fold(name).includes(q) || l.language.startsWith(q));
  const top = found.find(({ l }) => l.mark !== "none");
  return (
    <div className="contents" onKeyDown={walkList}>
      <Input
        type="search"
        className="h-8 text-sm"
        aria-label={x.t("choices.languages.search")}
        placeholder={x.t("choices.languages.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || q === "") return;
          // Nor does the key press what has the focus next.
          e.preventDefault();
          if (top !== undefined) onPick(top.l.language);
        }}
      />
      {known !== undefined && found.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {x.t("making.language.noMatch")}
        </p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {found.map(({ l, name }) => {
            const more = hint(l);
            return (
              <li key={l.language}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={l.mark === "none"}
                  aria-current={l.language === value || undefined}
                  className="h-auto w-full justify-between gap-3 py-1.5 text-start font-normal"
                  onClick={() => onPick(l.language)}
                >
                  <span className="min-w-0">
                    {name}
                    {more === undefined ? null : (
                      <span className="block text-xs whitespace-normal text-muted-foreground">
                        {more}
                      </span>
                    )}
                  </span>
                  <Check
                    aria-hidden
                    className={cn("shrink-0", l.language === value ? undefined : "invisible")}
                  />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
