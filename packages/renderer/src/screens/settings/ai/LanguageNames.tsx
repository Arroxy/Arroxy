// Every language the window can name, to find one by its name: the person's own
// first, then the computer's, then the rest.
import { Fragment, useState } from "react";
import { Check } from "lucide-react";
import { knownLanguage } from "@arroxy/client/names";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useText } from "@/i18n";
import { languageOptions } from "@/view/languages";
import { useYours } from "@/view/yours";
import { walkList } from "../../transcripts/make/listKeys";

/** A heading among a list's languages. */
export function LanguagesHead({ of }: { of: "yours" | "allLanguages" }) {
  const x = useText();
  return (
    <li className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
      {x.t(`text.ask.${of}`)}
    </li>
  );
}

export function LanguageNames({
  now,
  adding = false,
  pick,
}: {
  /** The one it is in. */
  now?: string | undefined;
  /** For one to add to the person's own, which are left out. */
  adding?: boolean;
  pick: (tag: string) => void;
}) {
  const x = useText();
  const yours = useYours();
  const [query, setQuery] = useState("");
  const listed = languageOptions(knownLanguage(x.lang), {
    yours,
    own: x.lang,
    site: navigator.languages.map((l) => l.split("-")[0]!.toLowerCase()),
    picked: now === undefined ? [] : [now],
    query,
    unnamed: x.name.language,
  }).filter((l) => !adding || !yours.includes(l.tag));
  const heads = !adding && yours.length > 0 && query.trim() === "";
  return (
    <div className="contents" onKeyDown={walkList}>
      <Input
        type="search"
        autoFocus
        className="h-8 text-sm"
        aria-label={x.t("choices.languages.search")}
        placeholder={x.t("choices.languages.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || query.trim() === "") return;
          // Nor does the key press what has the focus next.
          e.preventDefault();
          if (listed[0]) pick(listed[0].tag);
        }}
      />
      {listed.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {x.t("text.translate.noLanguage")}
        </p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {listed.map(({ tag, name }, n) => (
            <Fragment key={tag}>
              {heads && n === 0 ? <LanguagesHead of="yours" /> : null}
              {heads && n === yours.length ? <LanguagesHead of="allLanguages" /> : null}
              <li>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-current={tag === now || undefined}
                  className="w-full justify-between font-normal"
                  onClick={() => pick(tag)}
                >
                  <span className="truncate">{name}</span>
                  {tag === now ? <Check aria-hidden /> : null}
                </Button>
              </li>
            </Fragment>
          ))}
        </ul>
      )}
    </div>
  );
}
