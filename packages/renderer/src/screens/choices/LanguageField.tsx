import { useMemo, useState } from "react";
import { knownLanguage } from "@arroxy/client/names";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { languageOptions } from "@/view/languages";

const none: ReadonlyArray<string> = [];

/**
 * A choice that holds several languages, such as Languages: a search box
 * over a list of every language the window can name, each with a box, the
 * person's own language and the link's (`site`) first. Each tick sets the
 * whole list in the order picked; unticking the last unsets it, since a list
 * of none would keep no track that has a language.
 */
export function LanguageField({
  label,
  describedBy,
  picked,
  site = none,
  set,
}: {
  label: string;
  describedBy?: string;
  picked: ReadonlyArray<string>;
  /** The languages the link's tracks have. */
  site?: ReadonlyArray<string> | undefined;
  set: (v: ReadonlyArray<string> | undefined) => void;
}) {
  const x = useText();
  const [query, setQuery] = useState("");
  const known = useMemo(() => knownLanguage(x.lang), [x.lang]);
  const options = languageOptions(known, {
    own: x.lang,
    site,
    picked,
    query,
    unnamed: x.name.language,
  });
  const tick = (tag: string, on: boolean) => {
    const next = on ? [...picked, tag] : picked.filter((t) => t !== tag);
    set(next.length === 0 ? undefined : next);
  };
  return (
    <fieldset aria-describedby={describedBy || undefined} className="flex flex-col gap-2">
      <legend className="sr-only">{label}</legend>
      <Input
        type="search"
        className="h-8 w-60 max-w-full text-sm"
        aria-label={x.t("choices.languages.search")}
        placeholder={x.t("choices.languages.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {options.length === 0 ? (
        <p className="text-xs text-muted-foreground">{x.t("choices.languages.noMatch")}</p>
      ) : (
        <div className="grid max-h-48 grid-cols-[repeat(auto-fill,minmax(min(100%,calc(10rem*var(--words))),1fr))] gap-x-4 gap-y-3 overflow-y-auto py-1">
          {options.map((l) => (
            <Label key={l.tag} row className="cursor-pointer gap-2 text-sm">
              <Checkbox
                checked={picked.includes(l.tag)}
                onCheckedChange={(on) => tick(l.tag, on)}
              />
              {l.name}
            </Label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
